import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import * as zlib from 'node:zlib';
import { decompress as fzstd } from 'fzstd';
import { cb1Keystream, chacha20Xor, xor } from '../src/crypto.js';
import { castMembers, decodeCast, decodeRuntimePack } from '../src/formats.js';
import { expr, pyFloat, scriptSource } from '../src/lingo/print.js';

const zstdCompress = (zlib as unknown as { zstdCompressSync?: (b: Uint8Array) => Buffer }).zstdCompressSync;
const needsZstd = { skip: zstdCompress ? false : 'needs Node >= 22.15 to make zstd test data' };

test('ChaCha20 matches RFC 8439 2.4.2', () => {
  const key = Buffer.from('000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f', 'hex');
  const nonce = Buffer.from('000000000000004a00000000', 'hex');
  const pt = Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
  const want = '6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0bf91b65c5524733ab8f593dabcd62b357' +
    '1639d624e65152ab8f530c359f0861d807ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab77937365af90bbf74a35be6b40b8eedf2785e42874d';
  for (const backend of ['auto', 'js'] as const) {
    assert.equal(chacha20Xor(key, nonce, pt, 64, backend).toString('hex'), want, backend);   // counter 1 = position 64
  }
});

test('JS ChaCha20 agrees with the native one at odd positions and lengths', () => {
  const key = randomBytes(32), nonce = randomBytes(12);
  for (const [pos, len] of [[0, 1], [32, 8], [33, 200], [63, 64], [100, 4096 + 3], [1 << 20, 777]] as const) {
    const data = randomBytes(len + 1).subarray(1);    // unaligned view
    assert.deepEqual(chacha20Xor(key, nonce, data, pos, 'js'), chacha20Xor(key, nonce, data, pos), `${pos}+${len}`);
  }
});

test('HABBOCB2 cast round trip', needsZstd, () => {
  const key = randomBytes(32), nonce = randomBytes(12);
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), randomBytes(20)]);
  const txt = Buffer.from('hello\rworld');
  const table = { format: 'habbo-cast-package', version: 2,
    assets: [{ id: 'demo/bitmap/1/png', offset: 0, length: png.length }, { id: 'demo/text/2/text', offset: png.length, length: txt.length }] };
  const tableRaw = Buffer.from(JSON.stringify(table));
  const body = Buffer.concat([Buffer.from('HCH2'), zstdCompress!(tableRaw)]);
  const head = Buffer.alloc(32);
  head.write('HABBOCB2', 0, 'latin1');
  head[8] = 4;
  nonce.copy(head, 12);
  head.writeUInt32BE(body.length, 24);
  head.writeUInt32BE(tableRaw.length, 28);
  const file = Buffer.concat([head, chacha20Xor(key, nonce, Buffer.concat([body, png, txt]), 32)]);
  const cast = decodeCast(file, { keys: new Map([[4, key]]) });
  assert.deepEqual(cast.table, table);
  assert.deepEqual(castMembers(cast).map((m) => [m.path, m.bytes.toString('hex')]),
                   [['bitmap/1.png', png.toString('hex')], ['text/2.txt', txt.toString('hex')]]);
});

test('HABBOCB1 cast round trip', () => {
  const pass = 'habbo-origins-local-packed-cast-key-v1', nonce = randomBytes(16);
  const data = Buffer.from('on startMovie\r  put 1\rend\r');
  const hdr = Buffer.from(JSON.stringify({ format: 'habbo-cast-package', encoding: 'xor-sha256-v1', nonce: nonce.toString('hex'),
    assets: [{ id: 'demo/script/3/ls', offset: 0, length: data.length }], bundle: {} }));
  const pre = Buffer.alloc(12);
  pre.write('HABBOCB1', 0, 'latin1');
  pre.writeUInt32BE(hdr.length, 8);
  // block i = SHA-256(passphrase || nonce || u64 BE i)
  const blk0 = createHash('sha256').update(Buffer.concat([Buffer.from(pass), nonce, Buffer.alloc(8)])).digest();
  assert.deepEqual(cb1Keystream(Buffer.from(pass), nonce, 0, 32), blk0);
  const file = Buffer.concat([pre, hdr, xor(data, cb1Keystream(Buffer.from(pass), nonce, 0, data.length))]);
  const [m] = castMembers(decodeCast(file, { keys: new Map(), cb1Passphrase: pass }));
  assert.equal(m!.path, 'script/3.ls');
  assert.equal(m!.bytes.toString(), data.toString());
});

test('HPAK v2 runtime.pack round trip', needsZstd, () => {
  const key = randomBytes(32), nonce = randomBytes(12);
  const bodies = new Map([['scripts', Buffer.from('{"scripts":[]}')], ['palettes', Buffer.from('{"p":1}')]]);
  const comp = [...bodies].map(([n, b]) => [n, zstdCompress!(b), b.length] as const);
  const tableLen = comp.reduce((s, [n]) => s + 2 + Buffer.byteLength(n) + 32, 0);
  const head = Buffer.alloc(32 + tableLen);
  head.write('HPAK', 0, 'latin1');
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(comp.length, 12);
  head.writeUInt32LE(4, 16);
  nonce.copy(head, 20);
  let p = 32, off = head.length;
  for (const [n, c, u] of comp) {
    head.writeUInt16LE(Buffer.byteLength(n), p);
    head.write(n, p + 2);
    p += 2 + Buffer.byteLength(n);
    [off, c.length, u, 1].forEach((v, i) => head.writeBigUInt64LE(BigInt(v), p + 8 * i));
    p += 32;
    off += c.length;
  }
  const data = Buffer.concat(comp.map(([, c]) => c));
  const file = Buffer.concat([head, chacha20Xor(key, nonce, data, head.length)]);
  assert.deepEqual(decodeRuntimePack(file, new Map([[4, key]])), bodies);
});

test('fzstd fallback decodes what node:zlib writes', needsZstd, () => {
  const b = Buffer.from(JSON.stringify({ x: 'y'.repeat(5000), n: [1, 2, 3] }));
  assert.deepEqual(Buffer.from(fzstd(zstdCompress!(b))), b);
});

test('pyFloat matches Python repr', () => {
  const cases: [number, string][] = [[0, '0.0'], [1, '1.0'], [-2, '-2.0'], [0.5, '0.5'], [1.25, '1.25'], [100.5, '100.5'],
    [0.0001, '0.0001'], [0.00001, '1e-05'], [1e16, '1e+16'], [1234567890123456, '1234567890123456.0'], [0.1 + 0.2, '0.30000000000000004']];
  for (const [v, want] of cases) assert.equal(pyFloat(v), want, String(v));
});

test('Lingo printer basics', () => {
  assert.equal(expr({ kind: 'string', value: 'say "hi"' }), '"say " & QUOTE & "hi" & QUOTE & ""');
  assert.equal(expr({ kind: 'float', value: 0 }), '0.0');
  assert.equal(expr({ kind: 'objectRef', refType: 'member', id: { kind: 'string', value: 'x' }, castLib: { kind: 'integer', value: 2 } }), 'member("x", 2)');
  assert.equal(expr({ kind: 'nope' }), '«?nope»');
  const src = scriptSource({ key: 'k', movie: 'm', name: 'S', type: 'parent', memberNumber: null, properties: ['pA'], handlers: [
    { name: 'new', parameters: ['me'], body: [
      { kind: 'if', condition: { kind: 'identifier', name: 'a' }, thenBranch: [{ kind: 'exit' }],
        elseBranch: [{ kind: 'if', condition: { kind: 'identifier', name: 'b' }, thenBranch: [{ kind: 'nextRepeat' }], elseBranch: [] }] },
      { kind: 'return', value: { kind: 'identifier', name: 'me' } }] }] });
  assert.equal(src, '-- m / S  (parent, member None)\nproperty pA\n\non new me\n  if a then\n    exit\n  else if b then\n    next repeat\n  end if\n  return me\nend');
});
