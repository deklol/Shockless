// Decodes a Lingo script image ("HLSI"), the binary form of runtime.pack `scripts` in newer builds
// (pack codec 2, seen from origins-prod-117), into the syntax trees older builds ship as JSON.
//
//   "HLSI", u32 LE version (1), u32 LE file size, u32 LE, u64 LE, 32-byte hash, then four sections,
//   each u32 LE byte length + body. Counts, indexes and sizes are LEB128 varints:
//     strings   count, then length + UTF-8
//     floats    count, then f64 LE
//     scripts   count, then name, type, movie, castType (strings), member number (zigzag), flags (0),
//               properties, globals (counted strings), handlers: name, parameter count (zigzag),
//               local slots (parameters first), code size
//     code      every handler's statements in script order, a counted list each; tags below
//
// The image has no parameter/local names and no line numbers. Names are made up here (`me`, arg1..,
// loc1.., never one the client uses), and `line` numbers the statements of a handler from 1:
// Shockless names loop temporaries after it, so it has to be unique.
// Anything unknown throws, so a changed format can't decode to wrong scripts.

import type { KeystoneHandler, KeystoneScript, KeystoneScripts } from './print.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Node = any;

export const IMAGE_MAGIC = 'HLSI';
const HEADER_SIZE = 56;

const BINARY: Readonly<Record<number, string>> = {
  0x20: '+', 0x21: '-', 0x22: '*', 0x23: '/', 0x24: 'mod', 0x25: '&', 0x26: '&&', 0x27: '=', 0x28: '<>',
  0x29: '<', 0x2a: '<=', 0x2b: '>', 0x2c: '>=', 0x2d: 'and', 0x2e: 'or', 0x2f: 'contains', 0x30: 'starts',
};
const PUT_MODES: Readonly<Record<number, string | null>> = { 0: null, 5: 'into', 6: 'after', 7: 'before' };

export function isScriptImage(raw: Uint8Array): boolean {
  return raw.length >= HEADER_SIZE && Buffer.from(raw.subarray(0, 4)).toString('latin1') === IMAGE_MAGIC;
}

class Reader {
  constructor(readonly buf: Buffer, public pos: number, public end: number) {}

  fail(what: string): never {
    throw new Error(`script image: ${what} at ${this.pos}`);
  }

  byte(): number {
    if (this.pos >= this.end) this.fail('read past the end');
    return this.buf[this.pos++]!;
  }

  uint(): number {
    let n = 0, scale = 1;
    for (let i = 0; i < 7; i++) {
      const b = this.byte();
      n += (b & 0x7f) * scale;
      if (b < 0x80) return n;
      scale *= 128;
    }
    return this.fail('bad varint');
  }

  int(): number {
    const z = this.uint();
    return z % 2 ? -(z + 1) / 2 : z / 2;
  }

  take(n: number): Buffer {
    if (this.pos + n > this.end) this.fail('read past the end');
    return this.buf.subarray(this.pos, (this.pos += n));
  }

  list<T>(read: () => T): T[] {
    const n = this.uint();
    if (n > this.end - this.pos) this.fail(`bad count ${n}`);   // every item takes at least a byte
    return Array.from({ length: n }, read);
  }

  section(): Reader {
    const n = this.take(4).readUInt32LE(0);
    const start = this.pos;
    this.take(n);
    return new Reader(this.buf, start, start + n);
  }

  done(what: string): void {
    if (this.pos !== this.end) this.fail(`${this.end - this.pos} bytes left in ${what}`);
  }
}

class CodeReader {
  private line = 0;

  constructor(private readonly r: Reader, private readonly strings: string[], private readonly floats: number[],
              private readonly locals: string[]) {}

  private str(): string {
    return this.strings[this.r.uint()] ?? this.r.fail('string index out of range');
  }

  private local(): string {
    return this.locals[this.r.uint()] ?? this.r.fail('local slot out of range');
  }

  /** A loop variable: slot * 2 + 1, or string index * 2 for a property or global. */
  private variable(): string {
    const n = this.r.uint();
    return (n % 2 ? this.locals[(n - 1) / 2] : this.strings[n / 2]) ?? this.r.fail('loop variable out of range');
  }

  private exprs = (): Node[] => this.r.list(this.expr);

  body = (): Node[] => this.r.list(this.stmt);

  private stmt = (): Node => {
    const line = ++this.line;
    const { r, expr, exprs, body } = this;
    const tag = r.byte();
    switch (tag) {
      case 0x01: return { kind: 'assignment', target: expr(), value: expr(), line };
      case 0x02: return { kind: 'call', expression: expr(), line };
      case 0x03: return { kind: 'if', condition: expr(), thenBranch: body(), elseBranch: null, line };
      case 0x04: return { kind: 'if', condition: expr(), thenBranch: body(), elseBranch: body(), line };
      case 0x05: return { kind: 'repeatWhile', condition: expr(), body: body(), line };
      case 0x06:
      case 0x07:
        return { kind: 'repeatWith', variable: this.variable(), start: expr(), end: expr(), descending: tag === 0x07, body: body(), line };
      case 0x08: return { kind: 'repeatWithIn', variable: this.variable(), list: expr(), body: body(), line };
      case 0x0a:
      case 0x0b: {
        const subject = expr();
        const branches = r.list(() => ({ labels: exprs(), body: body(), line }));
        return { kind: 'case', subject, branches, otherwise: tag === 0x0b ? body() : null, line };
      }
      case 0x0c: {
        const m = r.byte();
        const mode = PUT_MODES[m];
        if (mode === undefined) r.fail(`unknown put mode ${m}`);
        return { kind: 'put', values: exprs(), mode, target: mode ? expr() : null, line };
      }
      case 0x0d: {
        const [value = null, ...extra] = exprs();
        return { kind: 'return', value, extra, line };
      }
      case 0x10: return { kind: 'exit', line };
      case 0x11: return { kind: 'exitRepeat', line };
      case 0x12: return { kind: 'nextRepeat', line };
      case 0x13: return { kind: 'global', names: r.list(() => this.str()), line };
      default: return r.fail(`unknown statement tag 0x${tag.toString(16)}`);
    }
  };

  private expr = (): Node => {
    const line = this.line;
    const { r, expr, exprs } = this;
    const tag = r.byte();
    if (tag >= 0x80) return { kind: 'integer', value: tag & 0x7f, line };
    const operator = BINARY[tag];
    if (operator) return { kind: 'binary', operator, left: expr(), right: expr(), line };
    switch (tag) {
      case 0x01: return { kind: 'integer', value: r.int(), line };
      case 0x02: return { kind: 'float', value: this.floats[r.uint()] ?? r.fail('float index out of range'), line };
      case 0x03: return { kind: 'string', value: this.str(), line };
      case 0x04: return { kind: 'symbol', name: this.str(), line };
      case 0x05: return { kind: 'identifier', name: this.local(), line };
      case 0x06: return { kind: 'identifier', name: this.str(), line };
      case 0x07: return { kind: 'list', elements: exprs(), line };
      case 0x08: return { kind: 'propertyList', entries: r.list(() => ({ key: expr(), value: expr() })), line };
      case 0x09: return { kind: 'paren', expression: expr(), line };
      case 0x0a: return { kind: 'callExpression', callee: this.str(), arguments: exprs(), line };
      case 0x0b: {
        const method = this.str();
        return { kind: 'methodCall', receiver: expr(), method, arguments: exprs(), line };
      }
      case 0x0c: {
        const property = this.str();
        return { kind: 'propertyAccess', receiver: expr(), property, line };
      }
      case 0x0d: return { kind: 'index', receiver: expr(), indices: exprs(), rangeEnd: null, line };
      case 0x0e: return { kind: 'index', receiver: expr(), indices: [expr()], rangeEnd: expr(), line };
      case 0x0f: return { kind: 'the', property: this.str(), line };
      case 0x10: return { kind: 'theOf', property: this.str(), object: expr(), line };
      case 0x11: return { kind: 'objectRef', refType: this.str(), id: expr(), castLib: null, line };
      case 0x13: return { kind: 'chunk', chunkType: this.str(), start: expr(), end: null, source: expr(), line };
      case 0x14: return { kind: 'chunk', chunkType: this.str(), start: expr(), end: expr(), source: expr(), line };
      case 0x15: return { kind: 'countOf', chunkType: this.str(), source: null, line };
      case 0x16: return { kind: 'countOf', chunkType: this.str(), source: expr(), line };
      case 0x17: return { kind: 'lastChunk', chunkType: this.str(), source: expr(), line };
      case 0x1a: return { kind: 'unary', operator: 'not', operand: expr(), line };
      case 0x1b: return { kind: 'unary', operator: '-', operand: expr(), line };
      default: return r.fail(`unknown expression tag 0x${tag.toString(16)}`);
    }
  };
}

/** Names for a handler's slots: parameters, then locals. `taken` holds the client's own names, lowercased. */
function slotNames(type: string, parameters: number, slots: number, taken: ReadonlySet<string>): string[] {
  const free = (name: string): string => (taken.has(name) ? free(`${name}_`) : name);
  return Array.from({ length: slots }, (_, i) =>
    i === 0 && parameters > 0 && type !== 'movie' ? 'me' : free(i < parameters ? `arg${i + 1}` : `loc${i - parameters + 1}`));
}

export function decodeScriptImage(raw: Uint8Array): KeystoneScripts {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (!isScriptImage(buf)) throw new Error('not a script image');
  const version = buf.readUInt32LE(4);
  if (version !== 1) throw new Error(`script image: unknown version ${version}`);
  if (buf.readUInt32LE(8) !== buf.length) throw new Error(`script image: size ${buf.length} != ${buf.readUInt32LE(8)}`);
  const file = new Reader(buf, HEADER_SIZE, buf.length);

  const s = file.section();
  const strings = s.list(() => s.take(s.uint()).toString('utf8'));
  s.done('strings');
  const f = file.section();
  const floats = f.list(() => f.take(8).readDoubleLE(0));
  f.done('floats');

  const x = file.section();
  const str = () => strings[x.uint()] ?? x.fail('string index out of range');
  const index = x.list(() => {
    const script = { name: str(), type: str(), movie: str(), castType: str(), memberNumber: x.int() };
    const flags = x.uint();
    if (flags) x.fail(`unknown script flags ${flags}`);
    return {
      ...script, properties: x.list(str), globals: x.list(str),
      handlers: x.list(() => ({ name: str(), parameters: x.int(), slots: x.uint(), size: x.uint() })),
    };
  });
  x.done('scripts');

  const code = file.section();
  file.done('the image');
  const taken = new Set(strings.map((n) => n.toLowerCase()));
  const scripts = index.map(({ handlers, ...script }): KeystoneScript => ({
    key: `${script.movie}__${script.castType}__${script.type}_${script.memberNumber}`,
    ...script,
    handlers: handlers.map((h): KeystoneHandler => {
      if (h.parameters < 0 || h.parameters > h.slots || h.slots > 0xffff) code.fail(`bad slots for ${script.name}.${h.name}`);
      const start = code.pos;
      code.take(h.size);
      const r = new Reader(buf, start, start + h.size);
      const names = slotNames(script.type, h.parameters, h.slots, taken);
      try {
        const body = new CodeReader(r, strings, floats, names).body();
        r.done('the handler');
        return { kind: 'handler', name: h.name, parameters: names.slice(0, h.parameters), body, line: 0 };
      } catch (e) {
        throw new Error(`${script.name}.${h.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }),
  }));
  code.done('code');
  return { version: 1, sourceHash: buf.toString('hex', 24, 56), scripts };
}
