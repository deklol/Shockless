// Imports a Keystone client (e.g. the Steam install) into ~/.unbobba/client/origins/<revision>/:
//
//   unbobba.json          revision manifest (store.ts); written last
//   keys.json             the key analysis (same shape as keystone-keys.json entries)
//   casts/<cast>/         decrypted members + _table.json (extract.ts layout)
//   runtime-pack/         scripts.json (Lingo ASTs), palettes, furniture-inks, ...
//   movies/<entry>.json   movie.json per entry movie (habbo, habbo-xl): its own Internal cast, plus
//                         "display", the size its drawRect shows the stage at
//   client/               the client's plain files, as shipped: client-data/{movie.json,
//                         cast-index.json,config,media}, resources/{audio,fonts,config}
//   lingo/                (with lingo: true) every script printed as .ls
//
// Re-importing the same build overwrites files in place; nothing is deleted.

import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { extractClient, type ExtractProgress } from './extract.js';
import { analyzeClient, type ClientKeys } from './keys.js';
import { scriptFiles, type KeystoneScript, type KeystoneScripts } from './lingo/print.js';
import {
  readRevision, readSelected, revisionDir, selectClient, unbobbaHome, writeJsonAtomic, GAME, REVISION_MANIFEST,
  type EntryMovieInfo, type RevisionManifest,
} from './store.js';
import { readClientSource } from './sulek.js';
import { UNBOBBA_VERSION } from './version.js';

export type ImportProgress = ExtractProgress | { stage: 'keys' } | { stage: 'client-files' } | { stage: 'movies' } | { stage: 'lingo' };

export interface ImportOptions {
  home?: string;
  /** Also print every script as .ls under lingo/. */
  lingo?: boolean;
  /** Make this the selected client. Default: only when nothing is selected yet. */
  select?: boolean;
  learned?: string[];
  onProgress?: (p: ImportProgress) => void;
}

export interface ImportResult {
  dir: string;
  manifest: RevisionManifest;
  keys: ClientKeys;
  selected: boolean;
}

async function steamBuild(client: string): Promise<string | null> {
  try {
    return (await readFile(path.join(client, 'client-data', 'config', 'steam_build.txt'), 'utf8')).trim() || null;
  } catch {
    return null;
  }
}

/** The build name, unless that name is already taken by a different exe (then suffixed). */
async function chooseRevision(keys: ClientKeys, home: string): Promise<string> {
  const base = keys.build ?? `exe-${keys.exeSha256.slice(0, 12)}`;
  const existing = await readRevision(base, home);
  return !existing || existing.exeSha256 === keys.exeSha256 ? base : `${base}-${keys.exeSha256.slice(0, 8)}`;
}

const SKIP = (src: string) => {
  const b = path.basename(src);
  return !b.startsWith('.') && !b.endsWith('.hcb');
};

async function copyClientFiles(client: string, dest: string): Promise<void> {
  for (const rel of ['client-data/movie.json', 'client-data/cast-index.json', 'client-data/config', 'client-data/media', 'resources']) {
    const from = path.join(client, ...rel.split('/'));
    try {
      await cp(from, path.join(dest, ...rel.split('/')), { recursive: true, filter: SKIP, force: true });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    }
  }
}

// --- entry movies ----------------------------------------------------------------------------

/* eslint-disable @typescript-eslint/no-explicit-any */
function* walk(node: any): Generator<any> {
  if (Array.isArray(node)) {
    for (const n of node) yield* walk(n);
  } else if (node && typeof node === 'object') {
    yield node;
    for (const v of Object.values(node)) if (v && typeof v === 'object') yield* walk(v);
  }
}

const isStage = (n: any) => n?.kind === 'the' && String(n.property).toLowerCase() === 'stage';
const intArg = (n: any) => (n?.kind === 'integer' ? (n.value as number) : null);

/** The size an entry movie draws its stage at: its last `(the stage).drawRect = rect(l, t, r, b)`. */
export function stageFromLingo(scripts: KeystoneScript[]): { width: number; height: number } | null {
  let found: { width: number; height: number } | null = null;
  for (const s of scripts) {
    for (const n of walk(s.handlers)) {
      if (n.kind !== 'assignment' || n.target?.kind !== 'propertyAccess') continue;
      if (String(n.target.property).toLowerCase() !== 'drawrect') continue;
      const recv = n.target.receiver?.kind === 'paren' ? n.target.receiver.expression : n.target.receiver;
      if (!isStage(recv) || n.value?.kind !== 'callExpression' || String(n.value.callee).toLowerCase() !== 'rect') continue;
      const [l, t, r, b] = (n.value.arguments ?? []).map(intArg);
      if (l != null && t != null && r != null && b != null && r > l && b > t) found = { width: r - l, height: b - t };
    }
  }
  return found;
}

/**
 * The client build number the Lingo reports to the server: the integer in
 * `send("VERSIONCHECK", [#integer: N, ...])` (Login Handler). null when not found.
 */
export function versionCheckFromLingo(scripts: KeystoneScript[]): number | null {
  for (const s of scripts) {
    for (const n of walk(s.handlers)) {
      if (n.kind !== 'methodCall' && n.kind !== 'callExpression') continue;
      const name = String(n.kind === 'methodCall' ? n.method : n.callee).toLowerCase();
      const [first, second] = n.arguments ?? [];
      if (name !== 'send' || first?.kind !== 'string' || first.value !== 'VERSIONCHECK') continue;
      for (const e of second?.kind === 'propertyList' ? second.entries : []) {
        if (e?.key?.kind === 'symbol' && String(e.key.name).toLowerCase() === 'integer' && e.value?.kind === 'integer') {
          return e.value.value as number;
        }
      }
    }
  }
  return null;
}

interface MovieJson {
  stage?: { width?: number; height?: number; [k: string]: unknown };
  casts: { number: number; name: string; definition?: { bundle?: string; id?: string } }[];
  [k: string]: unknown;
}

async function writeEntryMovies(dir: string, scripts: KeystoneScript[]): Promise<EntryMovieInfo[]> {
  const movie = JSON.parse(await readFile(path.join(dir, 'client', 'client-data', 'movie.json'), 'utf8')) as MovieJson;
  const internal = movie.casts.find((c) => c.name.toLowerCase() === 'internal');
  const defaultName = internal?.definition?.id ?? null;
  const names = [...new Set([
    ...(defaultName ? [defaultName] : []),
    ...scripts.filter((s) => s.castType === 'Internal').map((s) => s.movie),
  ])];
  const out: EntryMovieInfo[] = [];
  await mkdir(path.join(dir, 'movies'), { recursive: true });
  for (const name of names) {
    const fromLingo = stageFromLingo(scripts.filter((s) => s.castType === 'Internal' && s.movie === name));
    const stage = { width: movie.stage?.width ?? 0, height: movie.stage?.height ?? 0 };
    const display = fromLingo ?? stage;
    const variant: MovieJson & { display?: unknown } = structuredClone(movie);
    variant.display = { width: display.width, height: display.height };
    for (const c of variant.casts) {
      if (c.name.toLowerCase() === 'internal') c.definition = { ...c.definition, bundle: `casts/${name}.hcb`, id: name };
    }
    const rel = `movies/${name}.json`;
    await writeFile(path.join(dir, ...rel.split('/')), JSON.stringify(variant, null, 1) + '\n', 'utf8');
    out.push({ name, movie: rel, internalCast: `casts/${name}`, stage, display, displaySource: fromLingo ? 'lingo' : 'stage',
               default: name === defaultName });
  }
  return out;
}

// --- import ----------------------------------------------------------------------------------

export async function importClient(client: string, opts: ImportOptions = {}): Promise<ImportResult> {
  const home = opts.home ?? unbobbaHome();
  opts.onProgress?.({ stage: 'keys' });
  const keys = await analyzeClient(path.resolve(client), { learned: opts.learned, relativeTo: path.resolve(client, '..') });
  if (!keys.keys && !keys.cb1?.passphrase) throw new Error(`${client}: ${keys.status}`);
  const revision = await chooseRevision(keys, home);
  const dir = revisionDir(revision, home);
  await mkdir(dir, { recursive: true });

  const x = await extractClient(client, keys, dir, { dir, onProgress: opts.onProgress });
  if (x.error) throw new Error(`${client}: ${x.error}`);
  if (x.failed['runtime.pack']) throw new Error(`${client}: runtime.pack: ${x.failed['runtime.pack']}`);
  opts.onProgress?.({ stage: 'client-files' });
  await copyClientFiles(client, path.join(dir, 'client'));

  const scriptsDoc = JSON.parse(await readFile(path.join(dir, 'runtime-pack', 'scripts.json'), 'utf8')) as KeystoneScripts;
  opts.onProgress?.({ stage: 'movies' });
  const entryMovies = await writeEntryMovies(dir, scriptsDoc.scripts);

  if (opts.lingo) {
    opts.onProgress?.({ stage: 'lingo' });
    for (const [rel, text] of scriptFiles(scriptsDoc.scripts)) {
      const dest = path.join(dir, 'lingo', ...rel.split('/'));
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, text, 'utf8');
    }
  }

  await writeJsonAtomic(path.join(dir, 'keys.json'), { ...keys, extract: x });
  const release = await readClientSource(client);
  const manifest: RevisionManifest = {
    format: 'unbobba-client', version: 1, game: GAME, revision,
    build: keys.build, exeSha256: keys.exeSha256,
    steamBuild: (await steamBuild(client)) ?? (release?.steam ? String(release.steam.buildId) : null),
    versionCheck: versionCheckFromLingo(scriptsDoc.scripts),
    castFormats: keys.castFormats,
    importedAt: new Date().toISOString(), unbobbaVersion: UNBOBBA_VERSION,
    source: { path: path.resolve(client), ...(release ? { release } : {}) },
    entryMovies,
    counts: {
      casts: x.casts, members: x.members, scripts: scriptsDoc.scripts.length,
      handlers: scriptsDoc.scripts.reduce((n, s) => n + s.handlers.length, 0),
    },
    runtimePack: x.runtimePack ?? {},
    failed: x.failed,
    layout: {
      casts: 'casts', runtimePack: 'runtime-pack', scripts: 'runtime-pack/scripts.json', client: 'client',
      movies: 'movies', lingo: opts.lingo ? 'lingo' : null,
    },
  };
  await writeJsonAtomic(path.join(dir, REVISION_MANIFEST), manifest);

  const shouldSelect = opts.select ?? !(await readSelected(home));
  if (shouldSelect) await selectClient(revision, null, home);
  return { dir, manifest, keys, selected: shouldSelect };
}
