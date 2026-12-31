// Finds a client's cast keys statically. habbo_client.exe builds a keyring at startup:
//
//   key[id] = HMAC-SHA256(key = blobA, msg = "habbo-asset-keyring:<id>" || u8 0) XOR blobB
//
// where blobA/blobB are 32-byte constants in .rdata, reached through pointer slots. Each cast's
// plaintext starts with "HCH2" + a zstd frame, so every candidate key can be checked without
// running anything. Labels, blobs and key IDs are all found per client; nothing is tied to one build.
// Older builds (HABBOCB1) use a passphrase instead, checked against a PNG member's signature.

import { createHash } from 'node:crypto';
import { open, readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { cb1Keystream, derive, hmacSha256, xor } from './crypto.js';
import { castFiles, buildName } from './client.js';
import { cb2Opens, readCb1Header, PNG_SIGNATURE, type CastFormat } from './formats.js';
import { PE } from './pe.js';

const LABEL_RE = /habbo-asset-keyring:(\d+)\0/g;
export const CB1_PREFIX = 'habbo-origins-local-packed-cast-key-v';

// --- result shape (same as keystone-keys.py's keystone-keys.json) ----------------------------

export interface KeyEntry {
  label: string;
  labelVa: string | null;
  key?: string;
  blobA?: string;
  blobB?: string;
  castsVerified?: number;
  castsFailed?: string[];
  passphrase?: string;
  note?: string;
  error?: string;
  casts?: number;
}

export interface Cb1Entry {
  passphrase?: string;
  encoding?: 'xor-sha256-v1';
  castsVerified?: number;
  castsUnverifiable?: number;
  castsFailed?: string[];
  error?: string;
  casts?: number;
}

export interface ClientKeys {
  client: string;
  build: string | null;
  exeSha256: string;
  castFormats: CastFormat[];
  castCount: number;
  status: string;
  keys?: Record<string, KeyEntry>;
  cb1?: Cb1Entry;
  extract?: unknown;
}

/** Passphrases decoded from newer builds (keyring:0), tried first on older builds. */
export type LearnedPassphrases = string[];

// --- cast probes -----------------------------------------------------------------------------

interface Cb2Probe { format: 'HABBOCB2'; keyId: number; nonce: Buffer; head: Buffer }
interface Cb1Probe { format: 'HABBOCB1'; nonce: Buffer; probe: { offset: number; bytes: Buffer } | null }
type Probe = Cb2Probe | Cb1Probe;

async function readCastProbe(file: string): Promise<Probe | null> {
  const fh = await open(file, 'r');
  try {
    const head = Buffer.alloc(40);
    const { bytesRead } = await fh.read(head, 0, 40, 0);
    const magic = head.toString('latin1', 0, 8);
    if (magic === 'HABBOCB2' && bytesRead >= 40) {
      return { format: 'HABBOCB2', keyId: head[8]!, nonce: Buffer.from(head.subarray(12, 24)), head: Buffer.from(head.subarray(32, 40)) };
    }
    if (magic === 'HABBOCB1') {
      const hl = head.readUInt32BE(8);
      const hdrBuf = Buffer.alloc(12 + hl);
      await fh.read(hdrBuf, 0, hdrBuf.length, 0);
      const { table } = readCb1Header(hdrBuf);
      const c: Cb1Probe = { format: 'HABBOCB1', nonce: Buffer.from(table.nonce, 'hex'), probe: null };
      for (const a of table.assets) {                 // a PNG member gives 8 bytes of known plaintext
        if (a.id.endsWith('/png') && a.length >= 8) {
          const b = Buffer.alloc(8);
          await fh.read(b, 0, 8, 12 + hl + a.offset);
          c.probe = { offset: a.offset, bytes: b };
          break;
        }
      }
      return c;
    }
    return null;
  } finally {
    await fh.close();
  }
}

function cb1Opens(passphrase: string, c: Cb1Probe): boolean | null {
  if (!c.probe) return null;                          // nothing to check against
  const ks = cb1Keystream(Buffer.from(passphrase), c.nonce, c.probe.offset, 8);
  return xor(c.probe.bytes, ks).equals(PNG_SIGNATURE);
}

function findCb1Passphrase(probes: Cb1Probe[], learned: LearnedPassphrases): string | null {
  const first = probes.find((c) => c.probe);
  if (!first) return null;
  const cands = [...learned, ...Array.from({ length: 9 }, (_, i) => CB1_PREFIX + (i + 1))];
  return cands.find((p) => cb1Opens(p, first)) ?? null;
}

// --- key search ------------------------------------------------------------------------------

function findLabels(pe: PE): Map<number, number> {
  const { va, bytes } = pe.section('.rdata');
  const text = bytes.toString('latin1');
  const out = new Map<number, number>();
  for (const m of text.matchAll(LABEL_RE)) out.set(Number(m[1]), va + m.index!);
  return out;
}

/** Blob VAs: targets of pointer slots aimed near the labels, plus aligned windows near them. */
function candidateBlobs(pe: PE, labels: Map<number, number>, radius = 0x400): Map<number, Buffer> {
  const vas = [...labels.values()];
  const lo = Math.min(...vas) - radius, hi = Math.max(...vas) + radius;
  const cands = new Set<number>();
  for (const name of ['.rdata', '.data']) {
    if (!pe.sections.has(name)) continue;
    const { bytes } = pe.section(name);
    for (let o = 0; o + 8 <= bytes.length; o += 8) {
      const ptr = bytes.readUInt32LE(o + 4) * 0x100000000 + bytes.readUInt32LE(o);
      if (lo <= ptr && ptr < hi) cands.add(ptr);
    }
  }
  for (let va = Math.floor(lo / 16) * 16; va < hi; va += 0x10) cands.add(va);
  const out = new Map<number, Buffer>();
  for (const va of [...cands].sort((a, b) => a - b)) {
    const b = pe.read(va, 64);
    if (b && new Set(b.subarray(0, 32)).size >= 20) out.set(va, b);   // key material is high-entropy
  }
  return out;
}

function findKey(label: Buffer, probe: Cb2Probe, blobs: Map<number, Buffer>): [Buffer, number, number] | null {
  for (const [vaA, a] of blobs) {
    const mac = hmacSha256(a.subarray(0, 32), Buffer.concat([label, Buffer.from([0])]));
    for (const [vaB, b] of blobs) {
      if (vaA === vaB) continue;
      const key = xor(mac, b.subarray(0, 32));
      if (cb2Opens(key, probe.nonce, probe.head)) return [key, vaA, vaB];
    }
  }
  return null;
}

/** Labels with no casts (e.g. keyring:0) hold text; keep the longest printable result. */
function decodePassphrase(label: Buffer, blobs: Map<number, Buffer>, minLen = 16): [string, number, number] | null {
  let best: [string, number, number] | null = null;
  for (const [vaA, a] of blobs) {
    for (const [vaB, b] of blobs) {
      if (vaA === vaB) continue;
      // blobB is the masked text, zero-padded in .rdata: past its end the output is raw HMAC
      let limit = Math.min(b.length, 64);
      while (limit > 0 && b[limit - 1] === 0) limit--;
      const out = derive(a, b, label, limit);
      let n = 0;
      while (n < out.length && out[n]! >= 32 && out[n]! < 127) n++;
      if (n >= minLen && (best === null || n > best[0].length)) best = [out.toString('latin1', 0, n), vaA, vaB];
    }
  }
  return best;
}

const hex = (n: number) => '0x' + n.toString(16);

// --- per client ------------------------------------------------------------------------------

export interface AnalyzeOptions {
  /** Shared across clients so a newer build's keyring:0 passphrase helps an older build. */
  learned?: LearnedPassphrases;
  /** What `client` in the result is relative to (default: the process cwd). */
  relativeTo?: string;
}

export async function analyzeClient(client: string, opts: AnalyzeOptions = {}): Promise<ClientKeys> {
  const learned = opts.learned ?? [];
  const exe = path.join(client, 'habbo_client.exe');
  const exeData = await readFile(exe);
  const res: ClientKeys = {
    client: path.relative(opts.relativeTo ?? process.cwd(), client) || '.',
    build: await buildName(client),
    exeSha256: createHash('sha256').update(exeData).digest('hex'),
    castFormats: [], castCount: 0, status: '',
  };
  const casts = new Map<string, Probe>();
  for (const f of await castFiles(client)) {
    const p = await readCastProbe(f);
    if (p) casts.set(path.relative(client, f), p);
  }
  const formats = [...new Set([...casts.values()].map((c) => c.format))].sort();
  res.castFormats = formats;
  res.castCount = casts.size;
  if (!formats.length) {
    res.status = 'no casts found';
    return res;
  }
  const problems: string[] = [];
  if (formats.includes('HABBOCB1')) {
    const cb1 = [...casts].filter((e): e is [string, Cb1Probe] => e[1].format === 'HABBOCB1');
    const pp = findCb1Passphrase(cb1.map((e) => e[1]), learned);
    if (pp) {
      const checks = cb1.map(([p, c]) => [p, cb1Opens(pp, c)] as const);
      res.cb1 = {
        passphrase: pp, encoding: 'xor-sha256-v1',
        castsVerified: checks.filter(([, v]) => v === true).length,
        castsUnverifiable: checks.filter(([, v]) => v === null).length,
        castsFailed: checks.filter(([, v]) => v === false).map(([p]) => p),
      };
      if (res.cb1.castsFailed!.length) problems.push('HABBOCB1 casts');
    } else {
      res.cb1 = { error: 'no passphrase found', casts: cb1.length };
      problems.push('HABBOCB1 key');
    }
  }
  if (!formats.includes('HABBOCB2')) {
    res.status = problems.length ? 'partial: ' + problems.join(', ') : 'ok';
    return res;
  }
  const pe = new PE(exeData);
  const labels = findLabels(pe);
  if (!labels.size) {
    res.status = 'no habbo-asset-keyring labels in exe; scheme changed';
    return res;
  }
  const blobs = candidateBlobs(pe, labels);
  const byId = new Map<number, [string, Cb2Probe][]>();
  for (const [p, c] of casts) {
    if (c.format !== 'HABBOCB2') continue;
    if (!byId.has(c.keyId)) byId.set(c.keyId, []);
    byId.get(c.keyId)!.push([p, c]);
  }
  res.keys = {};
  for (const kid of [...new Set([...byId.keys(), ...labels.keys()])].sort((a, b) => a - b)) {
    const label = Buffer.from(`habbo-asset-keyring:${kid}`, 'latin1');
    const entry: KeyEntry = { label: label.toString('latin1'), labelVa: labels.has(kid) ? hex(labels.get(kid)!) : null };
    const users = byId.get(kid);
    if (users) {
      const found = labels.has(kid) ? findKey(label, users[0]![1], blobs) : null;
      if (found) {
        const [key, vaA, vaB] = found;
        const ok = users.filter(([, c]) => cb2Opens(key, c.nonce, c.head));
        const bad = users.filter(([, c]) => !cb2Opens(key, c.nonce, c.head)).map(([p]) => p);
        Object.assign(entry, { key: key.toString('hex'), blobA: hex(vaA), blobB: hex(vaB), castsVerified: ok.length, castsFailed: bad });
      } else {
        entry.error = 'no key found' + (labels.has(kid) ? '' : ' (label missing from exe)');
        entry.casts = users.length;
      }
    } else {
      const pp = decodePassphrase(label, blobs);
      if (pp) {
        Object.assign(entry, { passphrase: pp[0], blobA: hex(pp[1]), blobB: hex(pp[2]),
                               note: 'no casts use this ID; decoded as printable text, unverified' });
        if (!learned.includes(pp[0])) learned.push(pp[0]);
      } else {
        entry.note = 'no casts use this ID and it does not decode to text';
      }
    }
    res.keys[String(kid)] = entry;
  }
  const failed = Object.entries(res.keys).filter(([, e]) => e.error || e.castsFailed?.length).map(([k]) => k);
  if (failed.length) problems.push('key IDs ' + failed.join(', '));
  res.status = problems.length ? 'partial: ' + problems.join(', ') : 'ok';
  return res;
}

/** The key material in an analysis result, in the form the decoders take. */
export function keyMaterial(res: ClientKeys): { keys: Map<number, Buffer>; cb1Passphrase: string | null } {
  const keys = new Map<number, Buffer>();
  for (const [k, e] of Object.entries(res.keys ?? {})) if (e.key) keys.set(Number(k), Buffer.from(e.key, 'hex'));
  return { keys, cb1Passphrase: res.cb1?.passphrase ?? null };
}
