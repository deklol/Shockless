// Dev source for Keystone clients: sulek.dev's release tracker, plus DepotDownloader for the bytes.
//
// sulek.dev lists every Keystone build it has seen (variant keystone-windows). When a release has
// mirrored files (cdn.sulek.dev), pull downloads those and checks their sha256. Keystone releases so
// far only carry the Steam depot manifest (the site shows "Download from Steam"), so for those pull
// runs DepotDownloader, which fetches a depot on any OS without a Steam client; it asks for the
// Steam login itself (Unbobba never sees it).
//
//   ~/.unbobba/downloads/origins/keystone-windows/<version>/
//     habbo_client.exe ...       the depot, as DepotDownloader writes it
//     unbobba-source.json        the sulek release record it came from (import reads it)

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { unzipSync } from 'fflate';
import { GAME, unbobbaHome, writeJsonAtomic } from './store.js';

export const SULEK_API = process.env.UNBOBBA_SULEK_API || 'https://api.sulek.dev';
export const KEYSTONE_VARIANT = 'keystone-windows';
/** Written into a downloaded client folder; importClient copies it into unbobba.json. */
export const SOURCE_FILE = 'unbobba-source.json';

export interface SulekReleaseSummary {
  id: number;
  variantPath: string;
  version: string;
  releasedAt: string;
  size: number;
  environments: string[];
}

export interface SteamDepot { depotId: number; manifestId: string }

export interface SulekSteamBuild {
  appId: number;
  buildId: number;
  branch: string;
  release: string;
  branchPassword?: string | null;
  depots: SteamDepot[];
  command?: string;
}

export interface SulekFile {
  name: string;
  size: number;
  /** sha256, hex */
  hash: string;
  url: string;
  encrypted?: boolean;
}

export interface SulekRelease {
  variant: string;
  version: string;
  release: string;
  environments: string[];
  /** Mirrored files on cdn.sulek.dev; empty when the release is Steam-only. */
  files: SulekFile[];
  steamBuilds: SulekSteamBuild[];
}

/** Where a client came from; stored as unbobba-source.json and in the revision manifest. */
export interface ClientSource {
  format: 'unbobba-source';
  version: 1;
  /** sulek: a sulek.dev release; steam: a depot manifest pulled by id (`unbobba steam pull`). */
  from: 'sulek' | 'steam';
  /** sulek only */
  variant?: string;
  release?: string;
  releasedAt?: string;
  environments?: string[];
  steam: { appId: number; buildId: number | null; branch: string; depots: SteamDepot[] } | null;
  /** How the bytes were fetched. */
  via: 'mirror' | 'steam';
  files?: { name: string; sha256: string }[];
  downloadedAt: string;
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'unbobba' } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return (await res.json()) as T;
}

/** Releases of a variant, newest first. */
export async function listSulekReleases(variant = KEYSTONE_VARIANT): Promise<SulekReleaseSummary[]> {
  const list = await getJson<SulekReleaseSummary[]>(`${SULEK_API}/releases?variant=${encodeURIComponent(variant)}`);
  return list.sort((a, b) => b.releasedAt.localeCompare(a.releasedAt));
}

export async function getSulekRelease(version: string, variant = KEYSTONE_VARIANT): Promise<SulekRelease> {
  return getJson<SulekRelease>(`${SULEK_API}/releases/${encodeURIComponent(variant)}/${encodeURIComponent(version)}`);
}

/** ~/.unbobba/downloads/origins/<variant>/<version> */
export function downloadDir(version: string, variant = KEYSTONE_VARIANT, home = unbobbaHome()): string {
  return path.join(home, 'downloads', GAME, variant, version);
}

/** The client folder of a downloaded version (downloadDir, or the subfolder a zip unpacked to). */
export async function downloadedClient(version: string, variant = KEYSTONE_VARIANT, home = unbobbaHome()): Promise<string | null> {
  return clientRoot(downloadDir(version, variant, home)).catch(() => null);
}

export async function readClientSource(client: string): Promise<ClientSource | null> {
  try {
    const doc = JSON.parse(await readFile(path.join(client, SOURCE_FILE), 'utf8')) as ClientSource;
    return doc.format === 'unbobba-source' ? doc : null;
  } catch {
    return null;
  }
}

/** Downloaded versions of a variant (folders holding habbo_client.exe). */
export async function listDownloads(variant = KEYSTONE_VARIANT, home = unbobbaHome()): Promise<string[]> {
  const root = path.dirname(downloadDir('x', variant, home));
  let names: string[] = [];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const n of names) {
    if (await clientRoot(path.join(root, n)).catch(() => null)) out.push(n);
  }
  return out;
}

async function exists(p: string): Promise<boolean> {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
}

/** DepotDownloader: `explicit`, else UNBOBBA_DEPOTDOWNLOADER, else DepotDownloader on PATH. */
export async function findDepotDownloader(explicit?: string): Promise<string | null> {
  const wanted = explicit || process.env.UNBOBBA_DEPOTDOWNLOADER;
  if (wanted) return wanted;
  // Windows: winget/scoop/the release zip give DepotDownloader.exe (PATHEXT covers .cmd shims);
  // macOS/Linux: Homebrew's formula and the release zip both ship DepotDownloader.
  const exts = process.platform === 'win32' ? (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';') : [''];
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    for (const n of ['DepotDownloader', 'depotdownloader']) {
      for (const ext of exts) if (await exists(path.join(dir, n + ext.toLowerCase()))) return path.join(dir, n + ext.toLowerCase());
    }
  }
  return null;
}

/** DepotDownloader arguments for one depot of a sulek Steam build. */
export function depotDownloaderArgs(build: SulekSteamBuild, depot: SteamDepot, dir: string, username?: string): string[] {
  const args = ['-app', String(build.appId), '-depot', String(depot.depotId), '-manifest', depot.manifestId, '-dir', dir];
  if (build.branch && build.branch !== 'public') args.push('-branch', build.branch);
  if (build.branchPassword) args.push('-branchpassword', build.branchPassword);
  if (username) args.push('-username', username, '-remember-password');
  return args;
}

export interface PullOptions {
  /** Needed only for Steam-only releases. */
  depotDownloader?: string | null;
  username?: string;
  home?: string;
  variant?: string;
}

/** Habbo Hotel: Origins (Keystone) on Steam, as sulek.dev records it: app, Windows depot, beta branch. */
export const KEYSTONE_STEAM = {
  appId: 3809900,
  depotId: 3809901,
  branch: 'beta',
  branchPassword: process.env.UNBOBBA_STEAM_BRANCH_PASSWORD || 'habbokeystone',
} as const;

/** ~/.unbobba/downloads/origins/steam/<manifestId> */
export function manifestDir(manifestId: string, home = unbobbaHome()): string {
  return path.join(home, 'downloads', GAME, 'steam', manifestId);
}

/** Manifest ids already downloaded with pullManifest. */
export async function listManifestDownloads(home = unbobbaHome()): Promise<string[]> {
  const root = path.dirname(manifestDir('x', home));
  let names: string[] = [];
  try {
    names = await readdir(root);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const n of names) if (await clientRoot(path.join(root, n)).catch(() => null)) out.push(n);
  return out;
}

/**
 * Downloads one Keystone depot manifest by id (e.g. a build sulek doesn't list yet) with
 * DepotDownloader into manifestDir(id), and writes unbobba-source.json.
 */
export async function pullManifest(
  manifestId: string,
  opts: { depotDownloader: string; username?: string; home?: string; branch?: string; branchPassword?: string; depotId?: number; appId?: number },
): Promise<{ dir: string; source: ClientSource }> {
  if (!/^\d{5,20}$/.test(manifestId)) throw new Error(`not a Steam manifest id: ${manifestId}`);
  const build: SulekSteamBuild = {
    appId: opts.appId ?? KEYSTONE_STEAM.appId, buildId: 0, release: '',
    branch: opts.branch ?? KEYSTONE_STEAM.branch, branchPassword: opts.branchPassword ?? KEYSTONE_STEAM.branchPassword,
    depots: [{ depotId: opts.depotId ?? KEYSTONE_STEAM.depotId, manifestId }],
  };
  const dir = manifestDir(manifestId, opts.home);
  await mkdir(dir, { recursive: true });
  await runDepotDownloader(opts.depotDownloader, depotDownloaderArgs(build, build.depots[0]!, dir, opts.username));
  const root = await clientRoot(dir);
  if (!root) throw new Error(`${dir}: download has no habbo_client.exe`);
  const source: ClientSource = {
    format: 'unbobba-source', version: 1, from: 'steam',
    steam: { appId: build.appId, buildId: null, branch: build.branch, depots: build.depots },
    via: 'steam', downloadedAt: new Date().toISOString(),
  };
  await writeJsonAtomic(path.join(root, SOURCE_FILE), source);
  return { dir: root, source };
}

async function runDepotDownloader(tool: string, args: string[]): Promise<void> {
  const code = await new Promise<number | null>((resolve, reject) => {
    // a .cmd/.bat shim can only be started through cmd.exe; quote args for it
    const shim = process.platform === 'win32' && /\.(cmd|bat)$/i.test(tool);
    const child = shim
      ? spawn(`"${tool}"`, args.map((a) => `"${a}"`), { stdio: 'inherit', shell: true })
      : spawn(tool, args, { stdio: 'inherit' });
    child.on('error', reject);
    child.on('close', resolve);
  });
  const manifest = args[args.indexOf('-manifest') + 1];
  if (code !== 0) throw new Error(`DepotDownloader exited ${code} for manifest ${manifest}`);
}

/** Whether pulling this release needs DepotDownloader (no mirrored files). */
export function needsSteam(release: SulekRelease): boolean {
  return !release.files?.length;
}

/** Downloads sulek's mirrored files into dir, checking each sha256; zips are extracted in place. */
async function pullMirror(release: SulekRelease, dir: string): Promise<{ name: string; sha256: string }[]> {
  const got: { name: string; sha256: string }[] = [];
  for (const f of release.files) {
    const res = await fetch(f.url, { headers: { 'user-agent': 'unbobba' } });
    if (!res.ok) throw new Error(`${f.url}: HTTP ${res.status}`);
    const bytes = Buffer.from(await res.arrayBuffer());
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (f.hash && sha256 !== f.hash.toLowerCase()) throw new Error(`${f.url}: sha256 ${sha256} != sulek's ${f.hash}`);
    got.push({ name: f.name, sha256 });
    if (/\.zip$/i.test(f.name)) await unzipInto(bytes, dir);
    else await writeFile(path.join(dir, path.basename(f.name)), bytes);
  }
  return got;
}

/** Extracts a zip in JS (GNU tar can't read zips, so no external tool), refusing paths outside dir. */
export async function unzipInto(zip: Uint8Array, dir: string): Promise<number> {
  const root = path.resolve(dir);
  let n = 0;
  for (const [name, data] of Object.entries(unzipSync(zip))) {
    const rel = name.replace(/\\/g, '/');
    const dest = path.resolve(root, ...rel.split('/'));
    if (dest !== root && !dest.startsWith(root + path.sep)) throw new Error(`zip entry outside the folder: ${name}`);
    if (rel.endsWith('/')) {
      await mkdir(dest, { recursive: true });
      continue;
    }
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, data);
    n++;
  }
  return n;
}

/** Folder under dir holding habbo_client.exe (a zip may wrap the client in a subfolder). */
async function clientRoot(dir: string): Promise<string | null> {
  if (await exists(path.join(dir, 'habbo_client.exe'))) return dir;
  for (const n of await readdir(dir)) {
    if (await exists(path.join(dir, n, 'habbo_client.exe'))) return path.join(dir, n);
  }
  return null;
}

/**
 * Downloads one sulek release into downloadDir(version): from sulek's mirror when it has files,
 * else the Steam depot with DepotDownloader (interactive: it may prompt for the password and Steam
 * Guard code on this terminal). Writes unbobba-source.json next to habbo_client.exe.
 */
export async function pullRelease(version: string, opts: PullOptions): Promise<{ dir: string; source: ClientSource }> {
  const variant = opts.variant ?? KEYSTONE_VARIANT;
  const release = await getSulekRelease(version, variant);
  const build = release.steamBuilds[0] ?? null;
  const steam = build ? { appId: build.appId, buildId: build.buildId, branch: build.branch, depots: build.depots } : null;
  const dir = downloadDir(version, variant, opts.home);
  await mkdir(dir, { recursive: true });
  const finish = async (via: ClientSource['via'], files?: ClientSource['files']) => {
    const root = await clientRoot(dir);
    if (!root) throw new Error(`${dir}: download has no habbo_client.exe`);
    const source: ClientSource = {
      format: 'unbobba-source', version: 1, from: 'sulek', variant,
      release: release.version, releasedAt: release.release, environments: release.environments,
      steam, via, ...(files ? { files } : {}), downloadedAt: new Date().toISOString(),
    };
    await writeJsonAtomic(path.join(root, SOURCE_FILE), source);
    return { dir: root, source };
  };
  if (!needsSteam(release)) return finish('mirror', await pullMirror(release, dir));
  if (!build?.depots.length) throw new Error(`sulek ${variant} ${version} has neither mirrored files nor a Steam depot`);
  if (!opts.depotDownloader) {
    throw new Error(`sulek has no mirrored files for ${variant} ${version} (Steam only); DepotDownloader is needed`);
  }
  for (const depot of build.depots) {
    await runDepotDownloader(opts.depotDownloader, depotDownloaderArgs(build, depot, dir, opts.username));
  }
  return finish('steam');
}
