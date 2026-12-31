// Locating Keystone clients and their files.

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';

async function exists(p: string): Promise<boolean> {
  try {
    await stat(p);
    return true;
  } catch {
    return false;
  }
}

async function walk(dir: string, accept: (name: string) => boolean): Promise<string[]> {
  let names: string[];
  try {
    names = await readdir(dir, { recursive: true });
  } catch {
    return [];
  }
  return names.filter((n) => accept(path.basename(n))).map((n) => path.join(dir, n)).sort();
}

/** A client's casts: every `client-data/casts/**\/*.hcb`, sorted. */
export function castFiles(client: string): Promise<string[]> {
  return walk(path.join(client, 'client-data', 'casts'), (n) => n.endsWith('.hcb'));
}

/** The build name (e.g. `origins-prod-46`) from embedded_tls_identity_manifest.json, if present. */
export async function buildName(client: string): Promise<string | null> {
  try {
    const text = await readFile(path.join(client, 'embedded_tls_identity_manifest.json'), 'utf8');
    return /build-([a-z0-9-]+)/.exec(text)?.[1] ?? null;
  } catch {
    return null;
  }
}

/** Client folders (each holding habbo_client.exe): each path itself, or every one beneath it. */
export async function findClients(paths: string[]): Promise<string[]> {
  const seen: string[] = [];
  for (const raw of paths) {
    const p = path.resolve(raw);
    const hits = (await exists(path.join(p, 'habbo_client.exe')))
      ? [p]
      : (await walk(p, (n) => n === 'habbo_client.exe')).map((x) => path.dirname(x)).sort();
    for (const h of hits) if (!seen.includes(h)) seen.push(h);
  }
  return seen;
}

// --- Steam -----------------------------------------------------------------------------------

/** Steam's own folder on this OS (where steamapps/libraryfolders.vdf lives), most likely first. */
export function steamRoots(): string[] {
  const home = homedir();
  if (process.platform === 'win32') {
    return [process.env['ProgramFiles(x86)'], process.env.ProgramFiles]
      .filter((p): p is string => !!p).map((p) => path.join(p, 'Steam'));
  }
  if (process.platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Steam')];
  return [
    path.join(home, '.steam', 'steam'),
    path.join(home, '.local', 'share', 'Steam'),
    path.join(home, '.var', 'app', 'com.valvesoftware.Steam', '.local', 'share', 'Steam'),   // Flatpak
    path.join(home, 'snap', 'steam', 'common', '.local', 'share', 'Steam'),
  ];
}

/** Library folders listed in a libraryfolders.vdf ("path" "D:\\SteamLibrary" lines). */
export function parseLibraryFolders(vdf: string): string[] {
  return [...vdf.matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1]!.replace(/\\(.)/g, '$1'));
}

const ORIGINS_APP_ID = 3809900;
/** Install folder names Origins has used, for libraries whose app manifest can't be read. */
const ORIGINS_FOLDERS = ['Habbo Hotel Origins', 'Habbo Origins'];

/** The install folder name in an appmanifest_<id>.acf; null if missing or not a plain folder name. */
export function parseInstallDir(acf: string): string | null {
  const name = /"installdir"\s+"((?:[^"\\]|\\.)*)"/i.exec(acf)?.[1]?.replace(/\\(.)/g, '$1').trim();
  return name && name !== '.' && name !== '..' && !/[\\/:]/.test(name) ? name : null;
}

/**
 * Candidate Origins install folders across every Steam library on this machine: the folder each
 * library's app manifest names, then the known names. The client may be in a subfolder (findClients).
 */
export async function steamGameFolders(roots = steamRoots()): Promise<string[]> {
  const libraries: string[] = [];
  for (const root of roots) {
    libraries.push(root);
    try {
      libraries.push(...parseLibraryFolders(await readFile(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8')));
    } catch {
      // no Steam here
    }
  }
  const folders = new Set<string>();
  for (const library of new Set(libraries.map((l) => path.resolve(l)))) {
    const steamapps = path.join(library, 'steamapps');
    let installDir: string | null = null;
    try {
      installDir = parseInstallDir(await readFile(path.join(steamapps, `appmanifest_${ORIGINS_APP_ID}.acf`), 'utf8'));
    } catch {
      // not installed in this library, or no manifest: fall back to the known names
    }
    for (const name of [...(installDir ? [installDir] : []), ...ORIGINS_FOLDERS]) folders.add(path.join(steamapps, 'common', name));
  }
  return [...folders];
}
