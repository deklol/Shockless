// ChaCha20, the keyring derivation, the HABBOCB1 SHA-256 stream, and zstd.
//
// Electron's Node is built on BoringSSL, which has no plain `chacha20` cipher, so a JS ChaCha20 is
// always available and node:crypto's is used only when the runtime has it. Likewise zstd: Node
// >= 22.15 has zlib.zstdDecompressSync; Electron 32 (Node 20) doesn't, so fzstd is the fallback.
// UNBOBBA_PORTABLE=1 forces both fallbacks, to test what Electron will run.

import { createCipheriv, createHash, createHmac, getCiphers } from 'node:crypto';
import * as zlib from 'node:zlib';
import { decompress as fzstdDecompress } from 'fzstd';

if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
  throw new Error('unbobba assumes a little-endian host');
}

// --- ChaCha20 (RFC 8439, 32-bit block counter) ------------------------------------------------

const SIGMA = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];

function initState(key: Uint8Array, nonce: Uint8Array): Uint32Array {
  if (key.length !== 32) throw new Error('ChaCha20 key must be 32 bytes');
  if (nonce.length !== 12) throw new Error('ChaCha20 nonce must be 12 bytes');
  const s = new Uint32Array(16);
  const kv = new DataView(key.buffer, key.byteOffset, 32);
  const nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  s.set(SIGMA, 0);
  for (let i = 0; i < 8; i++) s[4 + i] = kv.getUint32(i * 4, true);
  for (let i = 0; i < 3; i++) s[13 + i] = nv.getUint32(i * 4, true);
  return s;
}

/** One 64-byte keystream block for `counter`, written into `out` (16 words). */
function block(s: Uint32Array, counter: number, out: Uint32Array): void {
  let x0 = s[0]!, x1 = s[1]!, x2 = s[2]!, x3 = s[3]!, x4 = s[4]!, x5 = s[5]!, x6 = s[6]!, x7 = s[7]!;
  let x8 = s[8]!, x9 = s[9]!, x10 = s[10]!, x11 = s[11]!, x12 = counter >>> 0, x13 = s[13]!, x14 = s[14]!, x15 = s[15]!;
  for (let r = 0; r < 10; r++) {
    // columns
    x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 16) | (x12 >>> 16);
    x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 12) | (x4 >>> 20);
    x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 8) | (x12 >>> 24);
    x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 7) | (x4 >>> 25);
    x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 16) | (x13 >>> 16);
    x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 12) | (x5 >>> 20);
    x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 8) | (x13 >>> 24);
    x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 7) | (x5 >>> 25);
    x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 16) | (x14 >>> 16);
    x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 12) | (x6 >>> 20);
    x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 8) | (x14 >>> 24);
    x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 7) | (x6 >>> 25);
    x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 16) | (x15 >>> 16);
    x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 12) | (x7 >>> 20);
    x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 8) | (x15 >>> 24);
    x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 7) | (x7 >>> 25);
    // diagonals
    x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 16) | (x15 >>> 16);
    x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 12) | (x5 >>> 20);
    x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 8) | (x15 >>> 24);
    x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 7) | (x5 >>> 25);
    x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 16) | (x12 >>> 16);
    x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 12) | (x6 >>> 20);
    x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 8) | (x12 >>> 24);
    x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 7) | (x6 >>> 25);
    x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 16) | (x13 >>> 16);
    x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 12) | (x7 >>> 20);
    x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 8) | (x13 >>> 24);
    x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 7) | (x7 >>> 25);
    x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 16) | (x14 >>> 16);
    x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 12) | (x4 >>> 20);
    x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 8) | (x14 >>> 24);
    x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 7) | (x4 >>> 25);
  }
  out[0] = x0 + s[0]!; out[1] = x1 + s[1]!; out[2] = x2 + s[2]!; out[3] = x3 + s[3]!;
  out[4] = x4 + s[4]!; out[5] = x5 + s[5]!; out[6] = x6 + s[6]!; out[7] = x7 + s[7]!;
  out[8] = x8 + s[8]!; out[9] = x9 + s[9]!; out[10] = x10 + s[10]!; out[11] = x11 + s[11]!;
  out[12] = x12 + counter; out[13] = x13 + s[13]!; out[14] = x14 + s[14]!; out[15] = x15 + s[15]!;
}

const PORTABLE = process.env.UNBOBBA_PORTABLE === '1';
const NATIVE_CHACHA = !PORTABLE && getCiphers().includes('chacha20');

/** Which ChaCha20 implementation chacha20Xor uses in this runtime. */
export const chachaBackend: 'node:crypto' | 'js' = NATIVE_CHACHA ? 'node:crypto' : 'js';

/**
 * XOR `data` with the ChaCha20 keystream, where data[0] sits at stream byte `position`
 * (Keystone files use stream position = file offset). Returns a new buffer.
 */
export function chacha20Xor(key: Uint8Array, nonce: Uint8Array, data: Uint8Array, position = 0,
                            backend: 'auto' | 'js' = 'auto'): Buffer {
  const first = Math.floor(position / 64);
  const skip = position % 64;
  if (NATIVE_CHACHA && backend === 'auto') {
    const iv = Buffer.alloc(16);
    iv.writeUInt32LE(first, 0);                       // OpenSSL chacha20 IV = u32 LE counter || nonce
    Buffer.from(nonce).copy(iv, 4);
    const c = createCipheriv('chacha20', key, iv);
    if (skip) c.update(Buffer.alloc(skip));
    return c.update(data);
  }
  const s = initState(key, nonce);
  const ks = new Uint32Array(16);
  const ksBytes = new Uint8Array(ks.buffer);
  const out = Buffer.allocUnsafe(data.length);
  let ctr = first, i = 0, k = skip;
  block(s, ctr++, ks);
  // until the next block boundary, bytewise; then whole blocks a word at a time where aligned
  for (; i < data.length && k < 64; i++, k++) out[i] = data[i]! ^ ksBytes[k]!;
  const aligned = ((data.byteOffset + i) & 3) === 0 && ((out.byteOffset + i) & 3) === 0;
  const din = aligned ? new Uint32Array(data.buffer, data.byteOffset + i, (data.length - i) >>> 2) : null;
  const dout = aligned ? new Uint32Array(out.buffer, out.byteOffset + i, (data.length - i) >>> 2) : null;
  let w = 0;
  while (data.length - i >= 64) {
    block(s, ctr++, ks);
    if (din && dout) {
      for (let j = 0; j < 16; j++, w++) dout[w] = din[w]! ^ ks[j]!;
    } else {
      for (let j = 0; j < 64; j++) out[i + j] = data[i + j]! ^ ksBytes[j]!;
    }
    i += 64;
  }
  if (i < data.length) {
    block(s, ctr++, ks);
    for (let j = 0; i < data.length; i++, j++) out[i] = data[i]! ^ ksBytes[j]!;
  }
  return out;
}

// --- keyring ------------------------------------------------------------------------------

export function xor(a: Uint8Array, b: Uint8Array): Buffer {
  const n = Math.min(a.length, b.length);
  const out = Buffer.allocUnsafe(n);
  for (let i = 0; i < n; i++) out[i] = a[i]! ^ b[i]!;
  return out;
}

export function hmacSha256(key: Uint8Array, msg: Uint8Array): Buffer {
  return createHmac('sha256', key).update(msg).digest();
}

/** HMAC-SHA256(blobA[:32], label || u8 counter) per 32-byte block, XOR blobB. */
export function derive(blobA: Uint8Array, blobB: Uint8Array, label: Uint8Array, n: number): Buffer {
  const parts: Buffer[] = [];
  for (let i = 0; i < Math.ceil(n / 32); i++) {
    parts.push(hmacSha256(blobA.subarray(0, 32), Buffer.concat([label, Buffer.from([i])])));
  }
  return xor(Buffer.concat(parts).subarray(0, n), blobB.subarray(0, n));
}

// --- HABBOCB1 stream: block i = SHA-256(passphrase || nonce || u64 BE i) ---------------------

export function cb1Keystream(passphrase: Uint8Array, nonce: Uint8Array, start: number, n: number): Buffer {
  if (n <= 0) return Buffer.alloc(0);
  const first = Math.floor(start / 32), last = Math.floor((start + n - 1) / 32);
  const msg = Buffer.alloc(passphrase.length + nonce.length + 8);
  Buffer.from(passphrase).copy(msg, 0);
  Buffer.from(nonce).copy(msg, passphrase.length);
  const at = passphrase.length + nonce.length;
  const ks = Buffer.allocUnsafe((last - first + 1) * 32);
  for (let i = first; i <= last; i++) {
    msg.writeBigUInt64BE(BigInt(i), at);
    createHash('sha256').update(msg).digest().copy(ks, (i - first) * 32);
  }
  const from = start - first * 32;
  return ks.subarray(from, from + n);
}

// --- zstd ---------------------------------------------------------------------------------

type ZstdSync = (buf: Uint8Array) => Buffer;
const nativeZstd = PORTABLE ? undefined : (zlib as unknown as { zstdDecompressSync?: ZstdSync }).zstdDecompressSync;

/** Which zstd implementation unzstd uses in this runtime. */
export const zstdBackend: 'node:zlib' | 'fzstd' = nativeZstd ? 'node:zlib' : 'fzstd';

export function unzstd(data: Uint8Array): Buffer {
  if (nativeZstd) return nativeZstd(data);
  const out = fzstdDecompress(data);
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}
