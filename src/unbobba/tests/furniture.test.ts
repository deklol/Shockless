import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cb1Keystream } from '../src/crypto.js';
import { castMembers } from '../src/formats.js';
import { decodeFurnitureBundle, parseFurnitureIndex } from '../src/furniture.js';

const sha = 'bfb190c138b151dac2e4ac397b96aef5dd2345867ccb72978b98a3b91b58c81e';

function index(bundles: object, classes: object = {}): string {
  return JSON.stringify({ format: 'habbo-furniture-content-index', version: 1, classes, bundles });
}

/** A HABBOCB1 bundle as the CDN serves it: magic, u32 BE header length, header JSON, XORed data. */
function bundle(passphrase: string, assets: { id: string; bytes: Buffer }[]): Buffer {
  const nonce = Buffer.alloc(16, 7);
  let offset = 0;
  const table = {
    format: 'habbo-cast-package', encoding: 'xor-sha256-v1', version: 1, nonce: nonce.toString('hex'),
    assets: assets.map((a) => ({ id: a.id, offset: (offset += a.bytes.length) - a.bytes.length, length: a.bytes.length })),
    bundle: { cast: { key: 'hh_furni_xx_chair' }, members: {} },
  };
  const data = Buffer.concat(assets.map((a) => a.bytes));
  const ks = cb1Keystream(Buffer.from(passphrase), nonce, 0, data.length);
  const header = Buffer.from(JSON.stringify(table));
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length);
  return Buffer.concat([Buffer.from('HABBOCB1'), len, header, Buffer.from(data.map((b, i) => b ^ ks[i]!))]);
}

describe('furniture index', () => {
  it('accepts the exe-shaped records and resolves aliases', () => {
    const doc = parseFurnitureIndex(index(
      { chair: { revision: 6, path: `furniture/chair/6-${sha.slice(0, 12)}.hcb`, sha256: sha, byteLength: 10 } },
      { chair: 'chair', chair_small: 'chair' },
    ));
    assert.equal(doc.classes.chair_small, 'chair');
  });

  it('rejects paths that escape or mismatch, and dangling classes', () => {
    const rec = (key: string, path: string) => index({ [key]: { revision: 6, path, sha256: sha, byteLength: 10 } });
    assert.throws(() => parseFurnitureIndex(rec('chair', `furniture/chair/7-${sha.slice(0, 12)}.hcb`)), /isn't/);
    assert.throws(() => parseFurnitureIndex(rec('../x', `furniture/../x/6-${sha.slice(0, 12)}.hcb`)), /unsafe/);
    assert.throws(() => parseFurnitureIndex(rec('Chair', `furniture/Chair/6-${sha.slice(0, 12)}.hcb`)), /unsafe/);
    assert.throws(() => parseFurnitureIndex(index({}, { chair: 'gone' })), /absent bundle/);
  });
});

describe('furniture bundles', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
  const raw = bundle('right', [
    { id: 'hh_furni_xx_chair/bitmap/1/png', bytes: png },
    { id: 'chair/occluder-mask/chair_a_0_0_0_0_0', bytes: Buffer.from([0xff, 0, 0xff]) },
  ]);

  it('picks the passphrase whose PNGs decode', () => {
    const cast = decodeFurnitureBundle(raw, ['wrong', 'right']);
    assert.deepEqual(castMembers(cast).map((m) => m.path), ['bitmap/1.png', 'occluder-mask/chair_a_0_0_0_0_0.mask']);
    assert.deepEqual([...castMembers(cast)[1]!.bytes], [0xff, 0, 0xff]);
  });

  it('fails when no passphrase opens it', () => {
    assert.throws(() => decodeFurnitureBundle(raw, ['wrong']), /no passphrase opens it/);
  });
});
