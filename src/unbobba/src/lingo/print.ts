// Prints runtime.pack `scripts` (Lingo syntax trees) back as Lingo source. Same output as
// lingo-print.py, byte for byte. Node kinds it doesn't know come out as «?kind», so gaps show.

import { segmentProblem } from '../portable.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Node = any;

export interface KeystoneHandler {
  name: string;
  parameters: string[];
  body: Node[];
  [extra: string]: unknown;
}

export interface KeystoneScript {
  key: string;
  movie: string;
  name: string | null;
  type: string;
  /** "External" (a .cct cast) or "Internal" (an entry movie's own cast). */
  castType?: string;
  memberNumber?: number | null;
  properties?: string[];
  globals?: string[];
  handlers: KeystoneHandler[];
  [extra: string]: unknown;
}

export interface KeystoneScripts {
  scripts: KeystoneScript[];
  [extra: string]: unknown;
}

/** A float as Python's repr writes it (1.0, 0.5, 1e-05, 1e+16). */
export function pyFloat(v: number): string {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  const [mant, expStr] = v.toExponential().split('e') as [string, string];
  const exp = Number(expStr);
  if (exp < -4 || exp >= 16) {
    return `${mant}e${exp < 0 ? '-' : '+'}${String(Math.abs(exp)).padStart(2, '0')}`;
  }
  const neg = mant.startsWith('-');
  const digits = mant.replace('-', '').replace('.', '');
  let s: string;
  if (exp >= 0) {
    s = digits.length > exp + 1 ? `${digits.slice(0, exp + 1)}.${digits.slice(exp + 1)}` : digits.padEnd(exp + 1, '0') + '.0';
  } else {
    s = '0.' + '0'.repeat(-exp - 1) + digits;
  }
  return (neg ? '-' : '') + s;
}

/** Python's str() of a JSON value, for the few places the printer falls back to it. */
function pyStr(v: unknown): string {
  if (v === null || v === undefined) return 'None';
  if (v === true) return 'True';
  if (v === false) return 'False';
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : pyFloat(v);
  return String(v);
}

const truthy = (v: unknown) =>
  !(v === null || v === undefined || v === false || v === 0 || v === '' ||
    (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && Object.keys(v as object).length === 0));

function litStr(s: string): string {
  const parts = s.split('"');
  return parts.length > 1 ? parts.map((p) => `"${p}"`).join(' & QUOTE & ') : `"${s}"`;
}

function args(a: Node[] | null | undefined): string {
  return (a ?? []).map(expr).join(', ');
}

export function expr(n: Node): string {
  if (n === null || n === undefined) return 'VOID';
  if (typeof n !== 'object' || Array.isArray(n)) return pyStr(n);
  switch (n.kind) {
    case 'identifier': return n.name;
    case 'integer': return pyStr(n.value);
    case 'float': return typeof n.value === 'number' ? pyFloat(n.value) : pyStr(n.value);
    case 'string': return litStr(n.value);
    case 'symbol': return '#' + n.name;
    case 'paren': return '(' + expr(n.expression) + ')';
    case 'unary': return (n.operator === 'not' ? 'not ' : n.operator) + expr(n.operand);
    case 'binary': return `${expr(n.left)} ${n.operator} ${expr(n.right)}`;
    case 'callExpression': return `${n.callee}(${args(n.arguments)})`;
    case 'methodCall': return `${expr(n.receiver)}.${n.method}(${args(n.arguments)})`;
    case 'propertyAccess': return `${expr(n.receiver)}.${n.property}`;
    case 'index': {
      const r = expr(n.receiver) + '[' + n.indices.map(expr).join(', ');
      return r + (truthy(n.rangeEnd) ? '..' + expr(n.rangeEnd) : '') + ']';
    }
    case 'list': return '[' + args(n.elements) + ']';
    case 'propertyList': {
      if (!n.entries.length) return '[:]';
      const out = n.entries.map((e: Node) => {
        if (e && typeof e === 'object' && !Array.isArray(e) && ('key' in e || 'value' in e)) return `${expr(e.key)}: ${expr(e.value)}`;
        if (Array.isArray(e) && e.length === 2) return `${expr(e[0])}: ${expr(e[1])}`;
        return '«?entry»';
      });
      return '[' + out.join(', ') + ']';
    }
    case 'the': return 'the ' + n.property;
    case 'theOf': return `the ${n.property} of ${expr(n.object)}`;
    case 'objectRef': {
      const s = `${n.refType}(${expr(n.id)}`;
      return s + (truthy(n.castLib) ? `, ${expr(n.castLib)})` : ')');
    }
    case 'chunk': {
      let s = `${n.chunkType} ${expr(n.start)}`;
      if (truthy(n.end)) s += ` to ${expr(n.end)}`;
      return s + ` of ${expr(n.source)}`;
    }
    case 'countOf': return `the number of ${n.chunkType}s` + (truthy(n.source) ? ` in ${expr(n.source)}` : '');
    case 'lastChunk': return `the last ${n.chunkType} of ${expr(n.source)}`;
    default: return `«?${pyStr(n.kind)}»`;
  }
}

export function block(stmts: Node[] | null | undefined, ind: number): string[] {
  const out: string[] = [];
  for (const s of stmts ?? []) out.push(...stmt(s, ind));
  return out;
}

export function stmt(n: Node, ind: number): string[] {
  const p = '  '.repeat(ind);
  switch (n.kind) {
    case 'assignment': return [`${p}${expr(n.target)} = ${expr(n.value)}`];
    case 'call': return [p + expr(n.expression)];
    case 'return': return [p + 'return' + (truthy(n.value) ? ' ' + expr(n.value) : '')];
    case 'if': {
      const out = [`${p}if ${expr(n.condition)} then`, ...block(n.thenBranch, ind + 1)];
      let eb = n.elseBranch;
      while (truthy(eb) && eb.length === 1 && eb[0]?.kind === 'if') {
        const e = eb[0];
        out.push(`${p}else if ${expr(e.condition)} then`, ...block(e.thenBranch, ind + 1));
        eb = e.elseBranch;
      }
      if (truthy(eb)) out.push(p + 'else', ...block(eb, ind + 1));
      return [...out, p + 'end if'];
    }
    case 'case': {
      const out = [`${p}case ${expr(n.subject)} of`];
      for (const b of n.branches) out.push(`${p}  ${b.labels.map(expr).join(', ')}:`, ...block(b.body, ind + 2));
      if (truthy(n.otherwise)) out.push(p + '  otherwise:', ...block(n.otherwise, ind + 2));
      return [...out, p + 'end case'];
    }
    case 'repeatWith': {
      const d = truthy(n.descending) ? ' down' : '';
      return [`${p}repeat with ${n.variable} = ${expr(n.start)}${d} to ${expr(n.end)}`, ...block(n.body, ind + 1), p + 'end repeat'];
    }
    case 'repeatWithIn':
      return [`${p}repeat with ${n.variable} in ${expr(n.list)}`, ...block(n.body, ind + 1), p + 'end repeat'];
    case 'repeatWhile':
      return [`${p}repeat while ${expr(n.condition)}`, ...block(n.body, ind + 1), p + 'end repeat'];
    case 'nextRepeat': return [p + 'next repeat'];
    case 'exitRepeat': return [p + 'exit repeat'];
    case 'exit': return [p + 'exit'];
    case 'global': return [p + 'global ' + n.names.join(', ')];
    case 'put': {
      let s = p + 'put ' + args(n.values);
      if (truthy(n.mode)) s += ` ${n.mode} ${expr(n.target)}`;
      return [s];
    }
    default: return [p + expr(n)];
  }
}

export function scriptSource(s: KeystoneScript, handlerFilter?: string): string {
  const out = [`-- ${s.movie} / ${pyStr(s.name)}  (${s.type}, member ${pyStr(s.memberNumber)})`];
  if (s.properties?.length) out.push('property ' + s.properties.join(', '));
  if (s.globals?.length) out.push('global ' + s.globals.join(', '));
  for (const h of s.handlers) {
    if (handlerFilter && !h.name.toLowerCase().includes(handlerFilter.toLowerCase())) continue;
    out.push('', `on ${h.name} ${h.parameters.join(', ')}`.trimEnd(), ...block(h.body, 1), 'end');
  }
  return out.join('\n');
}

/**
 * Every script as files: relative path `<movie>/<name>.ls` -> contents. Same-named scripts in
 * one cast share a file; paths are compared case-insensitively, since on Windows and macOS
 * "Foo.ls" and "foo.ls" are the same file.
 */
export function scriptFiles(scripts: KeystoneScript[]): Map<string, string> {
  const files = new Map<string, { path: string; sources: string[] }>();
  for (const s of scripts) {
    let fn = (s.name || s.key).replace(/[^\p{L}\p{N}_ .-]/gu, '_').replace(/^[ .]+|[ .]+$/g, '') || s.key;
    if (segmentProblem(`${fn}.ls`)) fn = `_${fn}`;      // e.g. a script named "con": a Windows device name
    const p = `${s.movie}/${fn}.ls`;
    const k = p.toLowerCase();
    if (!files.has(k)) files.set(k, { path: p, sources: [] });
    files.get(k)!.sources.push(scriptSource(s));
  }
  return new Map([...files.values()].map((f) => [f.path, f.sources.join('\n\n') + '\n']));
}
