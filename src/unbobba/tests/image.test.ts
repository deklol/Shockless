import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { decodeScriptImage, isScriptImage } from '../src/lingo/image.js';
import { scriptSource } from '../src/lingo/print.js';

const uint = (n: number): number[] => (n < 128 ? [n] : [(n % 128) | 128, ...uint(Math.floor(n / 128))]);
const section = (body: number[]) => {
  const len = Buffer.alloc(4);
  len.writeUInt32LE(body.length);
  return Buffer.concat([len, Buffer.from(body)]);
};
const STRINGS = ['Test Class', 'parent', 'fuse', 'External', 'pItems', 'run', 'arg2', 'add', 'count', 'gLast'];
const s = (name: string) => STRINGS.indexOf(name);

/** One parent script, property pItems, with handler run(me, x) and the given locals and code. */
function image(code: number[], slots = 4): Buffer {
  const float = Buffer.alloc(8);
  float.writeDoubleLE(0.5);
  const body = Buffer.concat([
    section([STRINGS.length, ...STRINGS.flatMap((x) => [x.length, ...Buffer.from(x)])]),
    section([1, ...float]),
    section([1, s('Test Class'), s('parent'), s('fuse'), s('External'), 14, 0, 1, s('pItems'), 0, 1, s('run'), 4, slots, ...uint(code.length)]),
    section(code),
  ]);
  const head = Buffer.alloc(56);
  head.write('HLSI', 0, 'latin1');
  head.writeUInt32LE(1, 4);
  head.writeUInt32LE(56 + body.length, 8);
  return Buffer.concat([head, body]);
}
const bodyOf = (code: number[]) => decodeScriptImage(image(code)).scripts[0]!.handlers[0]!.body;

describe('Lingo script image', () => {
  it('decodes the script index and names slots without clashing with client names', () => {
    const [script] = decodeScriptImage(image([1, 0x0d, 1, 0x05, 1])).scripts;
    assert.equal(script!.key, 'fuse__External__parent_7');
    assert.deepEqual(script!.properties, ['pItems']);
    assert.deepEqual(script!.handlers[0]!.parameters, ['me', 'arg2_']);       // the client uses "arg2"
    assert.equal(script!.handlers[0]!.body[0].value.name, 'arg2_');
  });

  it('decodes integers, floats and operators', () => {
    const value = (expr: number[]) => bodyOf([1, 0x0d, 1, ...expr])[0].value;
    assert.equal(value([0xff]).value, 127);
    assert.equal(value([0x01, ...uint(400)]).value, 200);
    assert.equal(value([0x01, 3]).value, -2);
    assert.deepEqual([value([0x02, 0]).kind, value([0x02, 0]).value], ['float', 0.5]);
    const sum = value([0x20, 0x05, 1, 0x81]);
    assert.deepEqual([sum.operator, sum.left.name, sum.right.value], ['+', 'arg2_', 1]);
  });

  it('decodes nested loops, with a different line for each statement', () => {
    // repeat with loc1 = 1 to 3 / repeat with loc2 in pItems / pItems.add(loc2)
    const [outer] = bodyOf([1, 0x06, 5, 0x81, 0x83, 1, 0x08, 7, 0x06, s('pItems'), 1, 0x02, 0x0b, s('add'), 0x06, s('pItems'), 1, 0x05, 3]);
    const inner = outer.body[0], call = inner.body[0];
    assert.deepEqual([outer.variable, outer.descending, inner.variable], ['loc1', false, 'loc2']);
    assert.deepEqual([call.expression.method, call.expression.arguments[0].name], ['add', 'loc2']);
    assert.equal(new Set([outer.line, inner.line, call.line]).size, 3);
    assert.equal(bodyOf([1, 0x07, s('gLast') * 2, 0x83, 0x81, 0])[0].variable, 'gLast');
  });

  it('decodes if/else, case and put', () => {
    const [branch, choice, into, before] = bodyOf([4,
      0x04, 0x05, 1, 1, 0x11, 1, 0x12,
      0x0b, 0x05, 1, 1, 2, 0x81, 0x82, 1, 0x10, 0,
      0x0c, 5, 1, 0x81, 0x05, 2,
      0x0c, 7, 1, 0x81, 0x05, 2]);
    assert.deepEqual([branch.thenBranch[0].kind, branch.elseBranch[0].kind], ['exitRepeat', 'nextRepeat']);
    assert.deepEqual([choice.branches[0].labels.length, choice.branches[0].body[0].kind, choice.otherwise], [2, 'exit', []]);
    assert.deepEqual([into.mode, into.target.name, before.mode], ['into', 'loc1', 'before']);
  });

  it('prints as Lingo', () => {
    const [script] = decodeScriptImage(image([1, 0x0d, 1, 0x0c, s('count'), 0x06, s('pItems')])).scripts;
    assert.match(scriptSource(script!), /on run me, arg2_[\s\S]*return pItems\.count/);
  });

  it('rejects anything it does not know', () => {
    assert.throws(() => bodyOf([1, 0x7f]), /run: .*unknown statement tag 0x7f/);
    assert.throws(() => bodyOf([1, 0x0d, 1, 0x7f]), /unknown expression tag 0x7f/);
    assert.throws(() => bodyOf([1, 0x0c, 1, 1, 0x81]), /unknown put mode 1/);
    assert.throws(() => bodyOf([1, 0x0d, 1, 0x05, 9]), /local slot out of range/);
    assert.throws(() => bodyOf([1, 0x0d, 1, 0x03, 99]), /string index out of range/);
    assert.throws(() => bodyOf([1, 0x10, 0x10]), /bytes left in the handler/);
    assert.throws(() => bodyOf([2, 0x10]), /bad count|past the end/);
    const good = image([1, 0x10]);
    assert.throws(() => decodeScriptImage(good.subarray(0, good.length - 1)), /size/);
    const v2 = Buffer.from(good);
    v2.writeUInt32LE(2, 4);
    assert.throws(() => decodeScriptImage(v2), /unknown version 2/);
    assert.equal(isScriptImage(Buffer.from('{"scripts":[]}')), false);
  });
});
