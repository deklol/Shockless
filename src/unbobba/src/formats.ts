// In-memory decoders for Keystone's file formats. No file IO here, so the Electron importer can
// use these directly; extract.ts writes the results to disk.
//
// HABBOCB2 cast (build 1148+):
//   "HABBOCB2", u8 keyId, 3 bytes, 12-byte nonce, u32 BE stored size, u32 BE unpacked size,
//   then from byte 32 one ChaCha20 stream (position = file offset):
//   "HCH2" + zstd(JSON table) [stored bytes], then the member data.
// HABBOCB1 cast (older builds):
//   "HABBOCB1", u32 BE header length, header JSON {nonce (hex), assets, bundle}, then member data
//   XORed with SHA-256(passphrase || nonce || u64 BE i).
// HPAK runtime.pack: "HPAK", u32 LE version, u32, u32 LE count; v2 adds u32 LE keyId + 12-byte
//   nonce and is ChaCha20 at file offset; v1 is plain. Entries: u16 name length, name,
//   u64 offset, u64 stored, u64 unpacked, u64 codec (1 = zstd, 2 = zstd of a
//   Lingo script image, lingo/image.ts; used for `scripts` from origins-prod-117).

import { cb1Keystream, chacha20Xor, unzstd, xor } from './crypto.js';
import { decodeScriptImage } from './lingo/image.js';

export type Keys = ReadonlyMap<number, Uint8Array>;

export const CB2_MAGIC = 'HABBOCB2';
export const CB1_MAGIC = 'HABBOCB1';
export const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd]);
export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type CastFormat = 'HABBOCB2' | 'HABBOCB1';

export function castFormat(head: Uint8Array): CastFormat | null {
  const m = Buffer.from(head.subarray(0, 8)).toString('latin1');
  return m === CB2_MAGIC || m === CB1_MAGIC ? m : null;
}

/** One entry of a cast table's `assets`: `<cast>/<kind>/<member>/<file>`, a slice of the data. */
export interface CastAsset {
  id: string;
  offset: number;
  length: number;
  [extra: string]: unknown;
}

/** The cast table (`habbo-cast-package`). `bundle` holds members, initialCasts and the rest. */
export interface CastTable {
  assets: CastAsset[];
  bundle?: unknown;
  [extra: string]: unknown;
}

export interface DecodedCast {
  format: CastFormat;
  table: CastTable;
  /** Member data; each asset is data[offset, offset + length). */
  data: Buffer;
}

export function decodeCastCb2(raw: Uint8Array, keys: Keys): DecodedCast {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (buf.toString('latin1', 0, 8) !== CB2_MAGIC) throw new Error('not a HABBOCB2 cast');
  const kid = buf[8]!;
  const key = keys.get(kid);
  if (!key) throw new Error(`no key for key ID ${kid}`);
  const nonce = buf.subarray(12, 24);
  const stored = buf.readUInt32BE(24);
  const unpacked = buf.readUInt32BE(28);
  const pt = chacha20Xor(key, nonce, buf.subarray(32), 32);
  if (pt.toString('latin1', 0, 4) !== 'HCH2') throw new Error('bad table magic');
  const tableRaw = unzstd(pt.subarray(4, stored));
  if (tableRaw.length !== unpacked) throw new Error(`table size ${tableRaw.length} != ${unpacked}`);
  const table = JSON.parse(tableRaw.toString('utf8')) as CastTable;
  return { format: 'HABBOCB2', table, data: pt.subarray(stored) };
}

export interface Cb1Header {
  headerLength: number;
  table: CastTable & { nonce: string };
}

export function readCb1Header(raw: Uint8Array): Cb1Header {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (buf.toString('latin1', 0, 8) !== CB1_MAGIC) throw new Error('not a HABBOCB1 cast');
  const hl = buf.readUInt32BE(8);
  return { headerLength: hl, table: JSON.parse(buf.toString('utf8', 12, 12 + hl)) };
}

export function decodeCastCb1(raw: Uint8Array, passphrase: string): DecodedCast {
  const { headerLength, table } = readCb1Header(raw);
  const enc = raw.subarray(12 + headerLength);
  const ks = cb1Keystream(Buffer.from(passphrase), Buffer.from(table.nonce, 'hex'), 0, enc.length);
  return { format: 'HABBOCB1', table, data: xor(enc, ks) };
}

export interface KeyMaterial {
  keys: Keys;
  cb1Passphrase?: string | null;
}

export function decodeCast(raw: Uint8Array, km: KeyMaterial): DecodedCast {
  const f = castFormat(raw);
  if (f === 'HABBOCB2') return decodeCastCb2(raw, km.keys);
  if (f === 'HABBOCB1') {
    if (!km.cb1Passphrase) throw new Error('HABBOCB1 cast but no passphrase');
    return decodeCastCb1(raw, km.cb1Passphrase);
  }
  throw new Error('not a Keystone cast');
}

/** Extension per asset file name, as the Python extractor writes them. */
export const MEMBER_EXT: Readonly<Record<string, string>> = {
  png: '.png', ink8: '.ink8.png', ink36: '.ink36.png', text: '.txt', idx: '.idx',
  ls: '.ls',                                          // Lingo source, in HABBOCB1 casts
};

export interface CastMember {
  id: string;
  /** Path inside the cast's folder, '/'-separated: `<kind>/<member><ext>`. */
  path: string;
  bytes: Buffer;
}

/** The member files of a decoded cast. Checks the assets cover the data exactly. */
export function castMembers(cast: DecodedCast): CastMember[] {
  let end = 0;
  const out: CastMember[] = [];
  for (const a of cast.table.assets) {
    const parts = a.id.split('/');                    // <cast>/<kind>/<member>/<file>
    let path: string;
    if (parts.length === 3) {
      // Furniture bundles: <class>/occluder-mask/<member>, one byte per pixel of the member's crop.
      path = `${parts[1]}/${parts[2]}.mask`;
    } else {
      const file = parts[parts.length - 1]!;
      const ext = MEMBER_EXT[file] ?? '.' + file;
      path = [...parts.slice(1, -2), parts[parts.length - 2]! + ext].join('/');
    }
    out.push({ id: a.id, path, bytes: cast.data.subarray(a.offset, a.offset + a.length) });
    end = Math.max(end, a.offset + a.length);
  }
  if (end !== cast.data.length) throw new Error(`assets cover ${end} of ${cast.data.length} data bytes`);
  return out;
}

export interface PackEntry {
  name: string;
  offset: number;
  stored: number;
  unpacked: number;
  codec: number;
}

export interface RuntimePackInfo {
  version: 1 | 2;
  keyId: number | null;
  nonce: Buffer | null;
  entries: PackEntry[];
}

export function readRuntimePackHeader(raw: Uint8Array): RuntimePackInfo {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  const magic = buf.toString('latin1', 0, 4);
  const ver = buf.readUInt32LE(4);
  const count = buf.readUInt32LE(12);
  if (magic !== 'HPAK' || (ver !== 1 && ver !== 2)) throw new Error(`unknown pack ${JSON.stringify(magic)} v${ver}`);
  let p = 16, keyId: number | null = null, nonce: Buffer | null = null;
  if (ver === 2) {
    keyId = buf.readUInt32LE(16);
    nonce = buf.subarray(20, 32);
    p = 32;
  }
  const entries: PackEntry[] = [];
  for (let i = 0; i < count; i++) {
    const n = buf.readUInt16LE(p);
    const name = buf.toString('utf8', p + 2, p + 2 + n);
    p += 2 + n;
    const [offset, stored, unpacked, codec] = [0, 8, 16, 24].map((o) => Number(buf.readBigUInt64LE(p + o)));
    p += 32;
    entries.push({ name, offset: offset!, stored: stored!, unpacked: unpacked!, codec: codec! });
  }
  return { version: ver, keyId, nonce, entries };
}

/** Every entry of runtime.pack, decompressed: name -> JSON bytes (scripts, palettes, ...). */
export function decodeRuntimePack(raw: Uint8Array, keys: Keys): Map<string, Buffer> {
  const info = readRuntimePackHeader(raw);
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  let key: Uint8Array | undefined;
  if (info.version === 2) {
    key = keys.get(info.keyId!);
    if (!key) throw new Error(`no key for runtime.pack key ID ${info.keyId}`);
  }
  const out = new Map<string, Buffer>();
  for (const e of info.entries) {
    if (e.codec !== 1 && e.codec !== 2) throw new Error(`${e.name}: unknown codec ${e.codec}`);
    const slice = buf.subarray(e.offset, e.offset + e.stored);
    const body = unzstd(key ? chacha20Xor(key, info.nonce!, slice, e.offset) : slice);
    if (body.length !== e.unpacked) throw new Error(`${e.name}: ${body.length} != ${e.unpacked}`);
    out.set(e.name, e.codec === 2 ? Buffer.from(JSON.stringify(decodeScriptImage(body))) : body);
  }
  return out;
}

/** Quick key check for a HABBOCB2 cast: the first 8 plaintext bytes are "HCH2" + zstd magic. */
export function cb2Opens(key: Uint8Array, nonce: Uint8Array, head: Uint8Array): boolean {
  const pt = chacha20Xor(key, nonce, head.subarray(0, 8), 32, 'js');
  return pt.toString('latin1', 0, 4) === 'HCH2' && pt.subarray(4, 8).equals(ZSTD_MAGIC);
}
