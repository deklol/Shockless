/**
 * Packs a built Shockless profile into a self-contained client pack: everything the runtime
 * loads for that build, so a player downloads it instead of importing the client themselves.
 *
 *   npx tsx tools/client-pack.ts --profile DIR --out PACKS_DIR [--timestamp]
 *
 * Each run writes a new build, `PACKS_DIR/<versionId>/`, or with --timestamp
 * `PACKS_DIR/<versionId>--<UTC timestamp>/` to keep several builds of one version. An existing
 * build is never touched, so earlier builds stay to compare against or serve. A hotel names the
 * build it serves (Woodpecker's `client_pack`); the version id is the part before any `--`.
 *
 * DIR is a profile from tools/unbobba-profile.ts (or the standalone importer), which points at
 * the whole Unbobba client store and furniture store. The pack holds just what the runtime loads:
 * the runtime data, and the client files, scripts and referenced cast bitmaps grouped into a few
 * dozen archives (see below); a profile.json whose paths are all relative to the pack; and
 * manifest.json listing every file with its size and sha256, so a launcher fetches just what
 * changed between builds.
 *
 * Serve a pack in dev like any profile: SHOCKLESS_PROFILE=<pack> npx vite.
 */
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { ARCHIVE_LIST, writeArchive } from "../standalone/src/common/castArchive";

type Profile = {
  versionId: string;
  buildNumber?: number;
  versionCheckBuild?: number;
  paths: { client: string; runtimeData: string; assets: string; scripts: string; [key: string]: string };
  unbobba?: { revision?: string; build?: string; exeSha256?: string; store?: string; furniture?: { casts: string } };
  [key: string]: unknown;
};

export type ClientPackManifest = {
  format: "shockless-client-pack";
  version: 1;
  versionId: string;
  build: string | null;
  versionCheck: number | null;
  exeSha256: string | null;
  buildId: string;
  createdAt: string;
  totalBytes: number;
  files: { path: string; size: number; sha256: string }[];
};

const args = parseArgs(process.argv.slice(2));
if (!args.profile || !args.out) throw new Error("usage: client-pack.ts --profile DIR --out PACKS_DIR [--timestamp]");
const profileDir = resolve(args.profile);
const createdAt = new Date().toISOString();
const profile = JSON.parse(readFileSync(join(profileDir, "profile.json"), "utf8")) as Profile;
const from = (key: "client" | "runtimeData" | "assets" | "scripts") => resolve(profileDir, profile.paths[key]);

// origins-prod-46-habbo, or with --timestamp origins-prod-46-habbo--20261019T004126Z
const buildId = args.timestamp
  ? `${profile.versionId}--${createdAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`
  : profile.versionId;
const outDir = join(resolve(args.out), buildId);
if (existsSync(outDir)) {
  throw new Error(`${outDir} already exists; builds are never overwritten (--timestamp builds beside it)`);
}
mkdirSync(outDir, { recursive: true });

// Files are grouped into a few dozen archives (standalone/src/common/castArchive.ts) rather than
// shipped loose: the profile has ~120k small files (a PNG per cast member, a module per script),
// and each costs a request to download and a filesystem operation to place. Loose files: the
// runtime data (a few large JSON files), the client's text configs (servers rewrite
// external_variables.txt) and the script manifest (readiness reads it from disk).
const groups = new Map<string, [string, string][]>(); // archive name -> [entry, source]
const group = (name: string, entry: string, source: string) => {
  if (!groups.has(name)) groups.set(name, []);
  groups.get(name)!.push([entry, source]);
};

copyTree(from("runtimeData"), join(outDir, "runtime-data"));
for (const file of walk(from("client"))) {
  const rel = relative(from("client"), file).split(sep).join("/");
  if (/\.(txt|xml)$/i.test(rel)) copyTo(file, join(outDir, "client", rel));
  else group("client", `client/${rel}`, file);
}
for (const file of walk(from("scripts"))) {
  const rel = relative(from("scripts"), file).split(sep).join("/");
  if (rel === "executable/manifest.json") copyTo(file, join(outDir, "scripts", rel));
  else group("scripts", `scripts/${rel}`, file);
}

// Cast bitmaps: every .png path the runtime data names, relative to an assets root (the client
// store, then the furniture store, in the order the standalone static server tries them). The
// client's casts make one archive; furniture (~1,700 casts the real client downloads one by one)
// is spread over 16 by a hash of the cast name, so a new item only changes one archive.
const assetRoots = [from("assets"), ...(profile.unbobba?.furniture ? [profile.unbobba.furniture.casts] : [])];
const wanted = new Set<string>();
for (const file of walk(join(outDir, "runtime-data"))) {
  if (!file.endsWith(".json")) continue;
  collectPngPaths(JSON.parse(readFileSync(file, "utf8")), wanted);
}
let missing = 0;
for (const asset of wanted) {
  const slash = asset.indexOf("/");
  const rootIndex = assetRoots.findIndex((root) => existsSync(join(root, asset)));
  if (slash <= 0 || rootIndex < 0) {
    missing += 1;
    continue;
  }
  const cast = asset.slice(0, slash);
  const name =
    rootIndex === 0 ? "assets-client" : `assets-furni-${createHash("sha1").update(cast).digest("hex").slice(0, 1)}`;
  group(name, `assets/${asset}`, join(assetRoots[rootIndex]!, asset));
}

mkdirSync(join(outDir, "archives"), { recursive: true });
const archives: string[] = [];
for (const [name, entries] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
  writeArchive(entries, join(outDir, "archives", `${name}.scpk`));
  archives.push(`archives/${name}.scpk`);
}
writeFileSync(join(outDir, ARCHIVE_LIST), `${JSON.stringify({ archives }, null, 2)}\n`);

// The pack carries its assets: it no longer points at the Unbobba stores it was built from, and
// `pack` tells the launcher not to check it against a local store.
const packed: Profile = {
  ...profile,
  paths: { ...profile.paths, client: "client", runtimeData: "runtime-data", scripts: "scripts", assets: "archives", extracted: "" },
  importReportPath: "",
  pack: { versionId: profile.versionId, buildId, createdAt },
};
if (packed.unbobba) {
  const { furniture, ...rest } = packed.unbobba;
  packed.unbobba = { ...rest, store: "", ...(furniture ? { furniture: { ...furniture, casts: "archives" } } : {}) };
}
writeFileSync(join(outDir, "profile.json"), `${JSON.stringify(packed, null, 2)}\n`);

const files = walk(outDir)
  .map((file) => {
    const bytes = readFileSync(file);
    return {
      path: relative(outDir, file).split(sep).join("/"),
      size: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  })
  .sort((a, b) => a.path.localeCompare(b.path));
const manifest: ClientPackManifest = {
  format: "shockless-client-pack",
  version: 1,
  versionId: profile.versionId,
  build: profile.unbobba?.build ?? null,
  versionCheck: profile.versionCheckBuild ?? profile.buildNumber ?? null,
  exeSha256: profile.unbobba?.exeSha256 ?? null,
  buildId,
  createdAt,
  totalBytes: files.reduce((sum, f) => sum + f.size, 0),
  files,
};
writeFileSync(join(outDir, "manifest.json"), `${JSON.stringify(manifest)}\n`);

console.log(
  `pack ${buildId} -> ${outDir}: ${files.length} files, ${(manifest.totalBytes / 1e6).toFixed(1)} MB, ` +
    `${wanted.size} bitmaps and ${archives.length} archives${missing ? `, ${missing} bitmaps missing from the store` : ""}`,
);

function collectPngPaths(value: unknown, into: Set<string>): void {
  if (typeof value === "string") {
    if (value.endsWith(".png") && !value.startsWith("/") && !value.includes("..")) into.add(value);
  } else if (Array.isArray(value)) {
    for (const item of value) collectPngPaths(item, into);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value)) collectPngPaths(item, into);
  }
}

function copyTree(source: string, target: string): void {
  for (const file of walk(source)) copyTo(file, join(target, relative(source, file)));
}

function copyTo(file: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(file, to);
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else out.push(path);
  }
  return out;
}

function parseArgs(raw: string[]): Record<string, string> {
  const parsed: Record<string, string> = {};
  for (let index = 0; index < raw.length; index += 1) {
    const arg = raw[index];
    if (!arg?.startsWith("--")) continue;
    const next = raw[index + 1];
    if (!next || next.startsWith("--")) {
      parsed[arg.slice(2)] = "1";
    } else {
      parsed[arg.slice(2)] = next;
      index += 1;
    }
  }
  return parsed;
}
