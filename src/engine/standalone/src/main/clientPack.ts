import { createHash } from "node:crypto";
import { copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

/**
 * Client packs (tools/client-pack.ts) downloaded from a hotel instead of imported locally.
 *
 * A hotel announces the pack its Origins clients run at `<base>/client.json`:
 * `{ versionId, build, manifest, stamp }`. The pack lands in `<clientsRoot>/pack-<versionId>/` as an
 * ordinary profile with that id (profiles live in a directory named by their id), beside any
 * profile imported locally from the same build. Downloads are verified by sha256; files any pack on disk already has (a new build
 * mostly shares files with the last) are hard-linked from it, trusting that pack's manifest since
 * its files were verified when they came down. The new pack replaces the old one once complete.
 */

export interface ClientAnnouncement {
  readonly versionId: string;
  /** The pack build (its directory on the hotel), `<versionId>--<timestamp>`. */
  readonly build?: string;
  readonly manifest: string;
  readonly stamp: string | null;
}

export interface ClientPackManifest {
  readonly format: "shockless-client-pack";
  readonly version: 1;
  readonly versionId: string;
  readonly buildId?: string;
  readonly createdAt: string;
  readonly totalBytes: number;
  readonly files: readonly { readonly path: string; readonly size: number; readonly sha256: string }[];
}

export interface ClientPackProgress {
  readonly phase: "checking" | "manifest" | "files" | "done";
  readonly versionId?: string;
  readonly filesDone?: number;
  readonly filesTotal?: number;
  readonly bytesDownloaded?: number;
  readonly bytesToDownload?: number;
}

export interface ClientPackResult {
  readonly versionId: string;
  readonly profileId: string;
  readonly profileRoot: string;
  /** False when the pack on disk was already the hotel's. */
  readonly updated: boolean;
  readonly filesDownloaded: number;
  readonly filesReused: number;
  readonly bytesDownloaded: number;
}

/** Recorded beside the pack: which announcement it matches. */
const SYNC_RECORD = "pack-sync.json";

export async function syncClientPack(
  clientUrl: string,
  clientsRoot: string,
  onProgress: (progress: ClientPackProgress) => void = () => {},
  fetchImpl: typeof fetch = fetch,
): Promise<ClientPackResult> {
  onProgress({ phase: "checking" });
  const announcementUrl = new URL(clientUrl);
  const announcement = (await fetchJson(fetchImpl, announcementUrl)) as ClientAnnouncement;
  const versionId = announcement.versionId;
  if (!isSafeName(versionId)) throw new Error(`hotel announced an invalid client version: ${JSON.stringify(versionId)}`);
  const profileId = clientPackProfileId(versionId);
  const target = join(resolve(clientsRoot), profileId);

  const record = readJson<{ source: string; stamp: string | null }>(join(target, SYNC_RECORD));
  if (
    record &&
    announcement.stamp !== null &&
    record.stamp === announcement.stamp &&
    record.source === announcementUrl.href &&
    existsSync(join(target, "profile.json"))
  ) {
    onProgress({ phase: "done", versionId });
    return { versionId, profileId, profileRoot: target, updated: false, filesDownloaded: 0, filesReused: 0, bytesDownloaded: 0 };
  }

  onProgress({ phase: "manifest", versionId });
  const manifestUrl = new URL(announcement.manifest, announcementUrl);
  const manifestBytes = await fetchBytes(fetchImpl, manifestUrl);
  const manifest = JSON.parse(manifestBytes.toString("utf8")) as ClientPackManifest;
  if (manifest.format !== "shockless-client-pack" || manifest.version !== 1 || manifest.versionId !== versionId) {
    throw new Error(`${manifestUrl.href} is not the client pack for ${versionId}`);
  }
  for (const file of manifest.files) {
    if (!isSafePath(file.path) || !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error(`bad manifest entry ${file.path}`);
  }

  // Old copies a previous sync couldn't finish removing.
  for (const entry of existsSync(clientsRoot) ? readdirSync(clientsRoot) : []) {
    if (entry.startsWith(".replaced-")) removeQuietly(join(clientsRoot, entry));
  }
  const reusable = indexPacksOnDisk(clientsRoot);
  const staging = join(resolve(clientsRoot), `.importing-pack-${versionId}`);
  rmSync(staging, { recursive: true, force: true });
  mkdirSync(staging, { recursive: true });

  const toDownload: ClientPackManifest["files"][number][] = [];
  let filesReused = 0;
  for (const file of manifest.files) {
    const local = reusable.get(file.sha256);
    if (local) {
      place(staging, file.path, () => linkOrCopy(local, join(staging, file.path)));
      filesReused += 1;
    } else {
      toDownload.push(file);
    }
  }

  const bytesToDownload = toDownload.reduce((sum, f) => sum + f.size, 0);
  let filesDone = filesReused;
  let bytesDownloaded = 0;
  const report = () =>
    onProgress({ phase: "files", versionId, filesDone, filesTotal: manifest.files.length, bytesDownloaded, bytesToDownload });
  report();
  const base = new URL("./", manifestUrl);
  await runPool(toDownload, 16, async (file) => {
    const url = new URL(file.path.split("/").map(encodeURIComponent).join("/"), base);
    const bytes = await fetchBytes(fetchImpl, url);
    const hash = createHash("sha256").update(bytes).digest("hex");
    if (bytes.length !== file.size || hash !== file.sha256) throw new Error(`${file.path}: download doesn't match the manifest`);
    place(staging, file.path, () => writeFileSync(join(staging, file.path), bytes));
    filesDone += 1;
    bytesDownloaded += bytes.length;
    if (filesDone % 200 === 0) report();
  });

  // The manifest is what the next sync reuses files by.
  writeFileSync(join(staging, "manifest.json"), manifestBytes);
  const profilePath = join(staging, "profile.json");
  const profile = readJson<Record<string, unknown>>(profilePath);
  if (!profile) throw new Error("the pack has no profile.json");
  const pack = (profile.pack ?? {}) as Record<string, unknown>;
  profile.id = profileId;
  profile.pack = { ...pack, versionId, source: announcementUrl.href, downloadedAt: new Date().toISOString() };
  writeFileSync(profilePath, `${JSON.stringify(profile, null, 2)}\n`);
  writeFileSync(join(staging, SYNC_RECORD), `${JSON.stringify({ source: announcementUrl.href, stamp: announcement.stamp })}\n`);

  // Swap in: the old copy of this version moves aside first, so a failed rename leaves it intact.
  if (existsSync(target)) {
    const aside = join(resolve(clientsRoot), `.replaced-${versionId}-${Date.now()}`);
    renameSync(target, aside);
    renameSync(staging, target);
    removeQuietly(aside);
  } else {
    renameSync(staging, target);
  }
  onProgress({ phase: "done", versionId, filesDone, filesTotal: manifest.files.length, bytesDownloaded, bytesToDownload });
  return { versionId, profileId, profileRoot: target, updated: true, filesDownloaded: toDownload.length, filesReused, bytesDownloaded };
}

export function clientPackProfileId(versionId: string): string {
  return `pack-${versionId}`;
}

/** sha256 -> a file with that content, from every pack on disk with a manifest. */
function indexPacksOnDisk(clientsRoot: string): Map<string, string> {
  const index = new Map<string, string>();
  if (!existsSync(clientsRoot)) return index;
  for (const entry of readdirSync(clientsRoot, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const root = join(clientsRoot, entry.name);
    const manifest = readJson<ClientPackManifest>(join(root, "manifest.json"));
    if (manifest?.format !== "shockless-client-pack") continue;
    for (const file of manifest.files) {
      if (!isSafePath(file.path) || index.has(file.sha256)) continue;
      // Trusted: the files were verified against this manifest when they came down. A file that
      // has since gone missing fails its link and is copied, which then fails the sync loudly.
      index.set(file.sha256, join(root, file.path));
    }
  }
  return index;
}

/** Directories this process has created, so 100k files don't each pay a recursive mkdir. */
const madeDirs = new Set<string>();

function place(root: string, path: string, write: () => void): void {
  const dir = dirname(join(root, path));
  if (!madeDirs.has(dir)) {
    mkdirSync(dir, { recursive: true });
    madeDirs.add(dir);
  }
  write();
}

async function runPool<T>(items: readonly T[], size: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next];
      next += 1;
      await work(item!);
    }
  });
  await Promise.all(workers);
}

async function fetchBytes(fetchImpl: typeof fetch, url: URL): Promise<Buffer> {
  const response = await fetchImpl(url);
  if (!response.ok) throw new Error(`${url.href}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function fetchJson(fetchImpl: typeof fetch, url: URL): Promise<unknown> {
  return JSON.parse((await fetchBytes(fetchImpl, url)).toString("utf8"));
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Housekeeping only: a copy that won't go away now is swept by the next sync. */
function removeQuietly(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    // Left for the next sync.
  }
}

/** A hard link shares the file with the old pack until that is removed; a copy where links fail. */
function linkOrCopy(from: string, to: string): void {
  try {
    linkSync(from, to);
  } catch {
    copyFileSync(from, to);
  }
}

function isSafeName(name: unknown): name is string {
  return typeof name === "string" && /^[A-Za-z0-9._-]+$/.test(name) && name !== "." && name !== "..";
}

function isSafePath(path: string): boolean {
  return (
    typeof path === "string" &&
    path.length > 0 &&
    !path.includes("\\") &&
    !path.includes(sep === "\\" ? ":" : "\0") &&
    path.split("/").every((segment) => segment !== "" && segment !== "." && segment !== "..")
  );
}
