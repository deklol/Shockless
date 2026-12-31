// Keystone furniture: the client doesn't ship its furni casts. habbo_client.exe downloads them per
// class from HABBO_FURNITURE_CONTENT_BASE (https://images.habbo.com/habbo-origins/keystone/):
//
//   <base>furniture-index.json   { format: habbo-furniture-content-index, version: 1,
//                                  classes: { <class>: <bundle key> },          (aliases: x_small -> x)
//                                  bundles: { <key>: { revision, path, sha256, byteLength } } }
//   <base><path>                 path = furniture/<key>/<revision>-<sha256[0..12]>.hcb, a HABBOCB1 cast
//                                whose inner cast key is hh_furni_xx_<key>
//
// The bundles use the HABBOCB1 passphrase (keyring:0 in newer exes), so any imported revision's
// keys.json can open them. They're shared by every client revision, so they live outside the
// revisions:
//
//   ~/.unbobba/furniture/origins/furniture-index.json   the index as last fetched
//   ~/.unbobba/furniture/origins/bundles/<path>          the downloaded .hcb files, as served
//   ~/.unbobba/furniture/origins/casts/hh_furni_xx_<key>/_table.json, <kind>/<member><ext>
//   ~/.unbobba/furniture/origins/furniture.json          what's decoded (written after each pull)
//
// Nothing is deleted; a newer bundle revision overwrites its cast directory's files.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { castMembers, decodeCastCb1, type DecodedCast } from './formats.js';
import { writeCast } from './extract.js';
import { clientsRoot, GAME, unbobbaHome } from './store.js';
import { UNBOBBA_VERSION } from './version.js';

export const FURNITURE_BASE =
  process.env.UNBOBBA_FURNITURE_BASE || 'https://images.habbo.com/habbo-origins/keystone/';
export const FURNITURE_INDEX = 'furniture-index.json';
export const FURNITURE_MANIFEST = 'furniture.json';
const INDEX_FORMAT = 'habbo-furniture-content-index';
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

export interface FurnitureBundle {
  revision: number;
  path: string;
  sha256: string;
  byteLength: number;
}

export interface FurnitureIndex {
  format: typeof INDEX_FORMAT;
  version: 1;
  classes: Record<string, string>;
  bundles: Record<string, FurnitureBundle>;
}

export interface FurnitureManifest {
  format: 'unbobba-furniture';
  version: 1;
  game: string;
  base: string;
  indexFetchedAt: string | null;
  unbobbaVersion: string;
  /** Every class in the index, alias -> bundle key, so a reader can resolve any class Lingo asks for. */
  classes: Record<string, string>;
  /** Decoded bundles: cast is the directory under casts/ (the bundle's inner cast key). */
  bundles: Record<string, { revision: number; sha256: string; cast: string; members: number; decodedAt: string }>;
  failed: Record<string, string>;
}

export function furnitureRoot(home = unbobbaHome()): string {
  return path.join(home, 'furniture', GAME);
}

/** Bundle keys and paths must look like the exe's ("lowercase dot-safe"), and stay inside root. */
function checkBundle(key: string, b: FurnitureBundle): void {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(key) || key.includes('..')) throw new Error(`unsafe bundle key ${JSON.stringify(key)}`);
  const want = `furniture/${key}/${b.revision}-${b.sha256.slice(0, 12)}.hcb`;
  if (b.path !== want) throw new Error(`bundle ${key}: path ${b.path} isn't ${want}`);
  if (!/^[0-9a-f]{64}$/.test(b.sha256) || !(b.byteLength > 0)) throw new Error(`bundle ${key}: bad sha256 or byteLength`);
}

export function parseFurnitureIndex(text: string): FurnitureIndex {
  const doc = JSON.parse(text) as FurnitureIndex;
  if (doc.format !== INDEX_FORMAT || doc.version !== 1) throw new Error(`not a ${INDEX_FORMAT} v1 (${doc.format} v${doc.version})`);
  for (const [k, b] of Object.entries(doc.bundles)) checkBundle(k, b);
  for (const [c, k] of Object.entries(doc.classes)) {
    if (!doc.bundles[k]) throw new Error(`class ${c} references absent bundle ${k}`);
  }
  return doc;
}

/** Fetches the index (and keeps a copy), or reads the kept copy when offline is set. */
export async function furnitureIndex(opts: { offline?: boolean; home?: string } = {}): Promise<{ index: FurnitureIndex; fetchedAt: string | null }> {
  const file = path.join(furnitureRoot(opts.home), FURNITURE_INDEX);
  if (!opts.offline) {
    const res = await fetch(new URL(FURNITURE_INDEX, FURNITURE_BASE));
    if (!res.ok) throw new Error(`${FURNITURE_INDEX}: HTTP ${res.status}`);
    const text = await res.text();
    const index = parseFurnitureIndex(text);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, text, 'utf8');
    return { index, fetchedAt: new Date().toISOString() };
  }
  if (!existsSync(file)) throw new Error(`no ${FURNITURE_INDEX} yet; run without --offline first`);
  return { index: parseFurnitureIndex(await readFile(file, 'utf8')), fetchedAt: null };
}

/** HABBOCB1 passphrases from the imported revisions' keys.json (cb1, or keyring:0 decoded as text). */
export async function furniturePassphrases(home = unbobbaHome()): Promise<string[]> {
  const out = new Set<string>();
  if (process.env.UNBOBBA_CB1_PASSPHRASE) out.add(process.env.UNBOBBA_CB1_PASSPHRASE);
  let names: string[] = [];
  try {
    names = await readdir(clientsRoot(home));
  } catch {
    return [...out];
  }
  for (const name of names) {
    try {
      const keys = JSON.parse(await readFile(path.join(clientsRoot(home), name, 'keys.json'), 'utf8')) as {
        cb1?: { passphrase?: string };
        keys?: Record<string, { passphrase?: string }>;
      };
      if (keys.cb1?.passphrase) out.add(keys.cb1.passphrase);
      for (const e of Object.values(keys.keys ?? {})) if (e.passphrase) out.add(e.passphrase);
    } catch {
      // not a revision
    }
  }
  return [...out];
}

/** Decodes a bundle with the first passphrase whose PNG members come out as PNGs. */
export function decodeFurnitureBundle(raw: Uint8Array, passphrases: string[]): DecodedCast {
  for (const pp of passphrases) {
    let cast: DecodedCast;
    try {
      cast = decodeCastCb1(raw, pp);
      const pngs = castMembers(cast).filter((m) => m.path.endsWith('.png'));
      if (pngs.length && pngs.every((m) => Buffer.from(m.bytes.subarray(0, 4)).equals(PNG))) return cast;
      if (!pngs.length) return cast;
    } catch {
      // wrong passphrase garbles the table offsets; try the next
    }
  }
  throw new Error(`no passphrase opens it (tried ${passphrases.length}; import a client first)`);
}

export async function readFurnitureManifest(home = unbobbaHome()): Promise<FurnitureManifest | null> {
  try {
    return JSON.parse(await readFile(path.join(furnitureRoot(home), FURNITURE_MANIFEST), 'utf8')) as FurnitureManifest;
  } catch {
    return null;
  }
}

export interface FurniturePullOptions {
  /** Classes or bundle keys; empty with all unset pulls nothing but still refreshes the index. */
  classes?: string[];
  all?: boolean;
  offline?: boolean;
  /** Decode again even when the manifest says the bundle is current. */
  force?: boolean;
  concurrency?: number;
  home?: string;
  onProgress?: (p: { key: string; done: number; total: number; status: 'decoded' | 'cached' | 'failed'; error?: string }) => void;
}

export interface FurniturePullResult {
  manifest: FurnitureManifest;
  pulled: string[];
  cached: string[];
  failed: Record<string, string>;
  unknown: string[];
}

export async function pullFurniture(opts: FurniturePullOptions = {}): Promise<FurniturePullResult> {
  const home = opts.home ?? unbobbaHome();
  const root = furnitureRoot(home);
  const { index, fetchedAt } = await furnitureIndex({ offline: opts.offline, home });
  const previous = await readFurnitureManifest(home);
  const manifest: FurnitureManifest = {
    format: 'unbobba-furniture',
    version: 1,
    game: GAME,
    base: FURNITURE_BASE,
    indexFetchedAt: fetchedAt ?? previous?.indexFetchedAt ?? null,
    unbobbaVersion: UNBOBBA_VERSION,
    classes: index.classes,
    bundles: { ...(previous?.bundles ?? {}) },
    failed: { ...(previous?.failed ?? {}) },
  };

  const unknown: string[] = [];
  const keys = new Set<string>();
  for (const name of opts.all ? Object.keys(index.bundles) : opts.classes ?? []) {
    const key = index.bundles[name] ? name : index.classes[name.toLowerCase()];
    if (key) keys.add(key);
    else unknown.push(name);
  }
  const passphrases = keys.size ? await furniturePassphrases(home) : [];
  const todo = [...keys].sort();
  const pulled: string[] = [];
  const cached: string[] = [];
  const failed: Record<string, string> = {};
  let done = 0;

  const saveManifest = async () => {
    await mkdir(root, { recursive: true });
    await writeFile(path.join(root, FURNITURE_MANIFEST), JSON.stringify(manifest, null, 1), 'utf8');
  };

  const one = async (key: string) => {
    const b = index.bundles[key]!;
    const have = manifest.bundles[key];
    const castDir = path.join(root, 'casts', `hh_furni_xx_${key}`);
    if (!opts.force && have && have.revision === b.revision && have.sha256 === b.sha256 && existsSync(castDir)) {
      cached.push(key);
      opts.onProgress?.({ key, done: ++done, total: todo.length, status: 'cached' });
      return;
    }
    try {
      const file = path.join(root, 'bundles', ...b.path.split('/'));
      let raw: Buffer | null = existsSync(file) ? await readFile(file) : null;
      if (!raw || sha256(raw) !== b.sha256) {
        if (opts.offline) throw new Error('not downloaded (offline)');
        const res = await fetch(new URL(b.path, FURNITURE_BASE));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        raw = Buffer.from(await res.arrayBuffer());
        if (raw.length !== b.byteLength || sha256(raw) !== b.sha256) throw new Error('length or SHA-256 mismatch');
        await mkdir(path.dirname(file), { recursive: true });
        await writeFile(file, raw);
      }
      const cast = decodeFurnitureBundle(raw, passphrases);
      const inner = (cast.table as { bundle?: { cast?: { key?: string } } }).bundle?.cast?.key;
      if (inner && inner !== `hh_furni_xx_${key}`) throw new Error(`inner cast key ${inner} isn't hh_furni_xx_${key}`);
      const members = await writeCast(`hh_furni_xx_${key}.hcb`, cast, path.join(root, 'casts'));
      manifest.bundles[key] = { revision: b.revision, sha256: b.sha256, cast: `hh_furni_xx_${key}`, members, decodedAt: new Date().toISOString() };
      delete manifest.failed[key];
      pulled.push(key);
      opts.onProgress?.({ key, done: ++done, total: todo.length, status: 'decoded' });
      if (pulled.length % 100 === 0) await saveManifest();     // so an interrupted --all keeps its progress
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      failed[key] = manifest.failed[key] = msg;
      opts.onProgress?.({ key, done: ++done, total: todo.length, status: 'failed', error: msg });
    }
  };

  const queue = [...todo];
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 8, queue.length)) }, async () => {
    for (let key = queue.shift(); key !== undefined; key = queue.shift()) await one(key);
  });
  await Promise.all(workers);

  await saveManifest();
  return { manifest, pulled, cached, failed, unknown };
}

function sha256(b: Uint8Array): string {
  return createHash('sha256').update(b).digest('hex');
}
