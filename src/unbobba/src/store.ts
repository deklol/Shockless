// Where Unbobba keeps imported clients, on every OS:
//
//   ~/.unbobba/client/origins/
//     selected-client.json          which revision (and entry movie) consumers should use
//     <revision>/                   one imported client build, e.g. origins-prod-46
//       unbobba.json                the revision manifest; written last, so its presence means complete
//
// ~ is os.homedir() (C:\Users\<name> on Windows). UNBOBBA_HOME overrides the ~/.unbobba root.

import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';

export const GAME = 'origins';
export const REVISION_MANIFEST = 'unbobba.json';
export const SELECTED_CLIENT = 'selected-client.json';

export function unbobbaHome(): string {
  return process.env.UNBOBBA_HOME || path.join(homedir(), '.unbobba');
}

/** ~/.unbobba/client/origins */
export function clientsRoot(home = unbobbaHome()): string {
  return path.join(home, 'client', GAME);
}

export function revisionDir(revision: string, home = unbobbaHome()): string {
  return path.join(clientsRoot(home), revision);
}

export interface EntryMovieInfo {
  /** habbo, habbo-xl, ... (the internal cast's bundle id) */
  name: string;
  /** Path of this entry movie's manifest (movie.json with its own Internal cast), relative to the revision. */
  movie: string;
  /** Path of its internal cast, relative to the revision. */
  internalCast: string;
  /** The movie's own (logical) stage size, from movie.json: what Lingo coordinates are in. */
  stage: { width: number; height: number };
  /**
   * The size the movie is drawn at: its last `(the stage).drawRect = rect(l, t, r, b)` in its
   * prepareMovie/startMovie Lingo, else the stage size. Director scales the stage into the
   * drawRect, so habbo-xl is the 960x540 movie shown at 1920x1080 (2x).
   */
  display: { width: number; height: number };
  displaySource: 'lingo' | 'stage';
  /** The one client-data/movie.json boots. */
  default: boolean;
}

export interface RevisionManifest {
  format: 'unbobba-client';
  version: 1;
  game: typeof GAME;
  revision: string;
  build: string | null;
  exeSha256: string;
  steamBuild: string | null;
  /** The build number the client's Lingo sends in VERSIONCHECK (e.g. 1148), if found. */
  versionCheck: number | null;
  castFormats: string[];
  importedAt: string;
  unbobbaVersion: string;
  /** Where the client folder was, and (for a pulled client) the release + Steam depot it came from. */
  source: { path: string; release?: import('./sulek.js').ClientSource };
  entryMovies: EntryMovieInfo[];
  counts: { casts: number; members: number; scripts: number; handlers: number };
  /** runtime-pack entry -> bytes */
  runtimePack: Record<string, number>;
  /** Files Unbobba couldn't decode, with why. Empty on a clean import. */
  failed: Record<string, string>;
  /** Paths inside the revision, so consumers needn't hard-code the layout. */
  layout: {
    casts: string;
    runtimePack: string;
    scripts: string;
    client: string;
    movies: string;
    lingo: string | null;
  };
}

export interface SelectedClient {
  format: 'unbobba-selected-client';
  version: 1;
  game: typeof GAME;
  revision: string;
  entryMovie: string | null;
  selectedAt: string;
}

/** Write JSON via a temp file and rename, so readers never see half a file. */
export async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await rename(tmp, file);
}

async function readJson<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function readRevision(revision: string, home = unbobbaHome()): Promise<RevisionManifest | null> {
  return readJson<RevisionManifest>(path.join(revisionDir(revision, home), REVISION_MANIFEST));
}

/** Complete revisions (those with an unbobba.json), newest import first. */
export async function listRevisions(home = unbobbaHome()): Promise<RevisionManifest[]> {
  let names: string[] = [];
  try {
    names = await readdir(clientsRoot(home));
  } catch {
    return [];
  }
  const out: RevisionManifest[] = [];
  for (const n of names) {
    const m = await readRevision(n, home);
    if (m?.format === 'unbobba-client') out.push(m);
  }
  return out.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

export function readSelected(home = unbobbaHome()): Promise<SelectedClient | null> {
  return readJson<SelectedClient>(path.join(clientsRoot(home), SELECTED_CLIENT));
}

export async function selectClient(revision: string, entryMovie: string | null = null, home = unbobbaHome()): Promise<SelectedClient> {
  const m = await readRevision(revision, home);
  if (!m) throw new Error(`no imported revision ${revision} in ${clientsRoot(home)}`);
  if (entryMovie && !m.entryMovies.some((e) => e.name === entryMovie)) {
    throw new Error(`${revision} has no entry movie ${entryMovie} (has ${m.entryMovies.map((e) => e.name).join(', ')})`);
  }
  const sel: SelectedClient = {
    format: 'unbobba-selected-client', version: 1, game: GAME, revision,
    entryMovie: entryMovie ?? m.entryMovies.find((e) => e.default)?.name ?? m.entryMovies[0]?.name ?? null,
    selectedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(path.join(clientsRoot(home), SELECTED_CLIENT), sel);
  return sel;
}
