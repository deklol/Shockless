// Builds a Shockless profile from an Unbobba store revision (a decoded Keystone client), in the
// layout the engine already loads, so nothing downstream needs to know the source was Keystone:
//
//   <profileRoot>/profile.json   a RuntimeProfile (ProfileStore format) plus an `unbobba` block
//   <profileRoot>/runtime-data/  <v>-projectorrays-manifest.json, projectorrays-text-fields.<v>.json,
//                                external-cast-text-fields.<v>.json, external-bitmap-assets.<v>.json,
//                                visual-bitmap-assets.<v>.json, external-cast-visual-layout-index.<v>.json,
//                                external-cast-graph.<v>.json
//   <profileRoot>/client/        config files (Keystone's overrides applied) + a stub per cast file
//                                name, so preloadNetThing("<cast>.cct") succeeds
//   <profileRoot>/scripts/executable/  profile-script-compiler output for this entry movie
//
// Furniture: Keystone doesn't ship its 29 hh_furni_* casts. Its cast-index.json lists each one's
// classes (furniCasts), and the exe assembles the cast from per-class bundles it downloads. Unbobba
// decodes those bundles (`unbobba furni pull`) into ~/.unbobba/furniture/origins/casts/; here each
// hh_furni_* cast is assembled the same way, members renumbered, files left in the furniture
// store (a second assets root). Without a furniture store the casts stay empty, as before.
//
// Assets aren't copied: paths.assets is the store revision's casts/ directory (absolute), and
// pngPath values are relative to it. <v>, the versionId, is "<revision>-<entryMovie>".
// Nothing here writes into the Unbobba store.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { DEFAULT_VERSION_CHECK_BUILD, PROFILE_RUNTIME_DATA_SCHEMA_VERSION } from "../common/types.js";
import type { RuntimeProfile, RuntimeReadiness, UnbobbaStoreState } from "../common/types.js";
import {
  listUnbobbaRevisions,
  readUnbobbaFurniture,
  readUnbobbaRevision,
  readUnbobbaSelection,
  resolveUnbobbaClient,
  unbobbaClientsRoot,
  type UnbobbaClient,
  type UnbobbaFurniture,
} from "./unbobbaClient.js";

/** Where a furniture member's files are: its bundle's directory and member number there. */
type MemberSource = { dir: string; id: number };
const KEYSTONE_IMPORTER_VERSION = 3;
type KeystoneBitmap = {
  source?: MemberSource;
  id: number;
  name: string;
  type: "bitmap";
  files: { png?: string; ink?: Record<string, string>; idx?: string };
  regPoint: [number, number];
  width: number;
  height: number;
  bitDepth?: number;
  paletteName?: string;
  ink8AlphaPolicy?: string;
};
type KeystoneMember = { id: number; name: string; type: string; files?: Record<string, unknown>; kind?: string; source?: MemberSource; text?: string };
type KeystonePalette = { id: number; name: string; colors: [number, number, number][] };
type KeystoneShape = { number: number; name: string; type: string; [k: string]: unknown };
type KeystoneTable = {
  assets: { id: string }[];
  bundle: {
    cast: { key: string };
    members: { bitmaps?: KeystoneBitmap[]; fields?: KeystoneMember[]; scripts?: KeystoneMember[]; palettes?: KeystonePalette[] };
    initialCasts?: Record<string, { members: KeystoneShape[] }>;
  };
};
type MovieJson = {
  stage: { width: number; height: number; backgroundColor?: string };
  score: unknown;
  casts: { number: number; name: string; fileName?: string; definition?: { bundle?: string; id?: string } }[];
};
type ManifestMember = { number: number; name: string; type: string };

export type UnbobbaProfileStage = "resolve" | "runtime-data" | "client" | "scripts" | "done";

export interface BuildUnbobbaProfileOptions {
  /** Store revision; default: selected-client.json's. */
  readonly revision?: string | null;
  /** habbo, habbo-xl, ...; default: the selection's, else the revision's default. */
  readonly entryMovie?: string | null;
  /** Where profiles live (ProfileStore root); the profile goes in <profilesRoot>/<id>. */
  readonly profilesRoot?: string;
  /** Exact profile directory, overriding profilesRoot/<id>. */
  readonly profileRoot?: string;
  /** Runs profile-script-compiler with these arguments (bundled .mjs in the app, tsx in dev). */
  readonly compileScripts: (args: string[]) => Promise<void>;
  readonly onProgress?: (stage: UnbobbaProfileStage, message: string) => void;
}

export interface UnbobbaProfileResult {
  readonly profile: RuntimeProfile;
  readonly profileRoot: string;
  readonly counts: Record<string, number>;
}

/** Profile id for a revision + entry movie, e.g. unbobba-origins-prod-46-habbo-xl. */
export function unbobbaProfileId(revision: string, entryMovie: string): string {
  return `unbobba-${revision}-${entryMovie}`.toLowerCase().replace(/[^a-z0-9.-]/g, "-");
}

export async function buildUnbobbaProfile(options: BuildUnbobbaProfileOptions): Promise<UnbobbaProfileResult> {
  const progress = options.onProgress ?? (() => undefined);
  progress("resolve", "Resolving Unbobba client");
  const client = resolveUnbobbaClient({ revision: options.revision ?? null, entryMovie: options.entryMovie ?? null });
  const entryMovie = client.entryMovie.name;
  const versionId = `${client.revision}-${entryMovie}`.toLowerCase();
  const id = unbobbaProfileId(client.revision, entryMovie);
  const profileRoot = options.profileRoot ?? join(requireRoot(options.profilesRoot), id);
  mkdirSync(profileRoot, { recursive: true });

  progress("runtime-data", `Building runtime data for ${versionId}`);
  const furniture = readUnbobbaFurniture();
  const counts = writeRuntimeData(client, versionId, join(profileRoot, "runtime-data"), furniture);
  progress("client", "Writing client files");
  writeClientFiles(client, join(profileRoot, "client"), furniture !== null);
  progress("scripts", "Compiling scripts from Keystone ASTs");
  await options.compileScripts([
    "--keystone-scripts", client.paths.scripts,
    "--entry-movie", entryMovie,
    "--out-root", join(profileRoot, "scripts", "executable"),
    "--version", versionId,
  ]);
  const scriptManifest = JSON.parse(readFileSync(join(profileRoot, "scripts", "executable", "manifest.json"), "utf8")) as {
    scriptCount: number;
    failureCount: number;
  };

  const now = new Date().toISOString();
  const profile: RuntimeProfile = {
    id,
    profileRoot,
    displayName: `${client.manifest.build ?? client.revision} (${entryMovie})`,
    versionId,
    buildNumber: client.manifest.versionCheck ?? null,
    versionCheckBuild: client.manifest.versionCheck ?? DEFAULT_VERSION_CHECK_BUILD,
    importedAt: now,
    sourceFolderName: client.revision,
    entryMovie,
    alternateEntryMovies: client.manifest.entryMovies.map((m) => m.name).filter((name) => name !== entryMovie),
    status: "imported",
    fixedStage: true,
    resizablePresentation: false,
    paths: {
      client: "client",
      extracted: "",
      runtimeData: "runtime-data",
      assets: client.paths.casts,
      scripts: "scripts",
      report: "import-report.json",
    },
    runtime: {
      ready: scriptManifest.failureCount === 0 && scriptManifest.scriptCount > 0,
      ...(scriptManifest.failureCount ? { reason: `${scriptManifest.failureCount} script compiler failures` } : {}),
      missingFiles: [],
      executableScriptsSupported: true,
      executableScriptVersion: versionId,
      assetReferences: counts.bitmaps,
    },
    importReportPath: join(profileRoot, "import-report.json"),
    runtimeDataSchemaVersion: PROFILE_RUNTIME_DATA_SCHEMA_VERSION,
    sourceFingerprint: `unbobba:${client.manifest.exeSha256}:${entryMovie}`,
    presentation: { width: client.entryMovie.display.width, height: client.entryMovie.display.height },
    unbobba: {
      importerVersion: KEYSTONE_IMPORTER_VERSION,
      revision: client.revision,
      build: client.manifest.build,
      exeSha256: client.manifest.exeSha256,
      unbobbaVersion: client.manifest.unbobbaVersion,
      importedAt: client.manifest.importedAt,
      store: client.dir,
      entryMovie: client.entryMovie,
      ...(furniture
        ? { furniture: { casts: furniture.casts, bundles: counts.furniBundles ?? 0, indexFetchedAt: furniture.manifest.indexFetchedAt, stamp: furnitureStamp(furniture) } }
        : {}),
    },
  };
  writeFileSync(
    join(profileRoot, "import-report.json"),
    `${JSON.stringify({ profileId: id, generatedAt: now, source: "unbobba", versionId, counts, scripts: scriptManifest }, null, 2)}\n`,
    "utf8",
  );
  const { profileRoot: _root, ...persisted } = profile;
  writeFileSync(join(profileRoot, "profile.json"), `${JSON.stringify(persisted, null, 2)}\n`, "utf8");
  progress("done", `Profile ${id} ready`);
  return { profile, profileRoot, counts: { ...counts, scripts: scriptManifest.scriptCount } };
}

/** Readiness for an Unbobba-built profile: its runtime-data, compiled scripts and the store's casts. */
export function validateUnbobbaProfileReadiness(profileRoot: string, profile: RuntimeProfile): RuntimeReadiness {
  const v = profile.versionId;
  const runtimeData = resolve(profileRoot, profile.paths.runtimeData);
  const required = [
    `${v}-projectorrays-manifest.json`,
    `projectorrays-text-fields.${v}.json`,
    `external-cast-text-fields.${v}.json`,
    `external-bitmap-assets.${v}.json`,
    `visual-bitmap-assets.${v}.json`,
    `external-cast-visual-layout-index.${v}.json`,
    `external-cast-graph.${v}.json`,
  ].map((name) => join(runtimeData, name));
  const scriptManifest = join(resolve(profileRoot, profile.paths.scripts), "executable", "manifest.json");
  const assets = resolve(profileRoot, profile.paths.assets);
  const missingFiles = [...required, scriptManifest, assets].filter((file) => !existsSync(file));
  let reason: string | undefined;
  if (missingFiles.length) {
    reason = existsSync(assets)
      ? `${missingFiles.length} profile file(s) missing; rebuild the profile`
      : `Unbobba store revision missing (${assets}); import it again with From Steam`;
  } else {
    const scripts = JSON.parse(readFileSync(scriptManifest, "utf8")) as { scriptCount?: number; failureCount?: number };
    if (!scripts.scriptCount || scripts.failureCount) reason = `scripts: ${scripts.scriptCount ?? 0} compiled, ${scripts.failureCount ?? "?"} failed`;
  }
  const stale = reason ? null : unbobbaProfileStaleness(profile);
  return {
    ready: !reason,
    ...(reason ? { reason } : {}),
    ...(stale ? { stale } : {}),
    missingFiles,
    executableScriptsSupported: true,
    executableScriptVersion: v,
    assetReferences: profile.runtime.assetReferences,
  };
}

/**
 * Why an Unbobba-built profile no longer matches its store revision, or null when it does. A
 * profile goes stale when Unbobba re-imports the revision (a newer decoder, or the same revision
 * name for a different exe) or when this Shockless writes a newer runtime-data schema. A missing
 * store revision isn't staleness: readiness reports that, since rebuilding can't fix it.
 */
export function unbobbaProfileStaleness(profile: RuntimeProfile, home?: string): string | null {
  const source = profile.unbobba;
  // A client pack was built elsewhere and carries its files; the local store doesn't back it.
  if (!source || profile.pack) return null;
  let manifest;
  try {
    manifest = readUnbobbaRevision(source.revision, home);
  } catch {
    return null;
  }
  if (manifest.exeSha256 !== source.exeSha256) return `Unbobba revision ${source.revision} is now a different client exe`;
  if (manifest.importedAt !== source.importedAt) {
    const decoder = manifest.unbobbaVersion === source.unbobbaVersion ? "" : ` (Unbobba ${source.unbobbaVersion} -> ${manifest.unbobbaVersion})`;
    return `Unbobba re-imported ${source.revision} at ${manifest.importedAt}${decoder}`;
  }
  const stamp = furnitureStamp(readUnbobbaFurniture(home));
  if ((source.furniture?.stamp ?? null) !== stamp) {
    return stamp ? "Unbobba furniture changed (unbobba furni pull)" : "Unbobba furniture store is gone";
  }
  if (profile.runtimeDataSchemaVersion !== PROFILE_RUNTIME_DATA_SCHEMA_VERSION) {
    return `runtime-data schema ${profile.runtimeDataSchemaVersion ?? "none"} -> ${PROFILE_RUNTIME_DATA_SCHEMA_VERSION}`;
  }
  if (source.importerVersion !== KEYSTONE_IMPORTER_VERSION) return "Keystone cast importer changed";
  return null;
}

/** Changes whenever `unbobba furni pull` decodes a bundle or a newer revision of one. */
function furnitureStamp(furniture: UnbobbaFurniture | null): string | null {
  if (!furniture) return null;
  const entries = Object.entries(furniture.manifest.bundles).map(([k, b]) => `${k}:${b.sha256}`).sort();
  return createHash("sha256").update("merged-aliases-v1\n").update(entries.join("\n")).digest("hex").slice(0, 16);
}

/** The Unbobba store as the launcher shows it. Never throws: a broken store becomes `error`. */
export function unbobbaStoreState(): UnbobbaStoreState {
  const clientsRoot = unbobbaClientsRoot();
  try {
    const selected = readUnbobbaSelection();
    return {
      clientsRoot,
      revisions: listUnbobbaRevisions().map((m) => ({
        revision: m.revision,
        build: m.build,
        versionCheck: m.versionCheck ?? null,
        importedAt: m.importedAt,
        entryMovies: m.entryMovies.map((e) => ({
          name: e.name,
          displayWidth: e.display?.width ?? e.stage.width,
          displayHeight: e.display?.height ?? e.stage.height,
          default: e.default,
        })),
      })),
      selected: selected ? { revision: selected.revision, entryMovie: selected.entryMovie } : null,
    };
  } catch (error) {
    return { clientsRoot, revisions: [], selected: null, error: error instanceof Error ? error.message : String(error) };
  }
}

function requireRoot(root: string | undefined): string {
  if (!root) throw new Error("buildUnbobbaProfile needs profilesRoot or profileRoot");
  return root;
}

// --- runtime-data --------------------------------------------------------------------------

const INTERNAL = "Internal";
const TYPE_PRIORITY: Record<string, number> = { script: 5, text: 4, field: 4, palette: 3, bitmap: 2, shape: 1 };
const rgbInt = ([r, g, b]: [number, number, number]) => ((r & 0xff) << 16) | ((g & 0xff) << 8) | (b & 0xff);

function readText(file: string): string {
  const bytes = readFileSync(file);
  const utf8 = bytes.toString("utf8");
  // Director text is often Latin-1; a replacement char means it wasn't valid UTF-8
  return utf8.includes("�") ? bytes.toString("latin1") : utf8;
}

function writeRuntimeData(
  client: UnbobbaClient,
  versionId: string,
  outDir: string,
  furniture: UnbobbaFurniture | null,
): Record<string, number> {
  const entryMovie = client.entryMovie.name;
  const tables = new Map<string, { dir: string; root: string; table: KeystoneTable }>();
  for (const dir of readdirSync(client.paths.casts).sort()) {
    const file = join(client.paths.casts, dir, "_table.json");
    if (!existsSync(file)) continue;
    const table = JSON.parse(readFileSync(file, "utf8")) as KeystoneTable;
    tables.set(table.bundle.cast.key.toLowerCase(), { dir, root: client.paths.casts, table });
  }
  const furni = furnitureTables(client.paths.client, furniture, new Set(tables.keys()));
  for (const [key, table] of furni.tables) {
    if (!tables.has(key)) tables.set(key, { dir: "", root: furniture?.casts ?? "", table });
  }
  const shapesByCast = new Map<string, KeystoneShape[]>();
  for (const { table } of tables.values()) {
    for (const [cast, def] of Object.entries(table.bundle.initialCasts ?? {})) {
      const list = shapesByCast.get(cast.toLowerCase()) ?? [];
      list.push(...def.members);
      shapesByCast.set(cast.toLowerCase(), list);
    }
  }
  const paletteDoc = JSON.parse(readFileSync(join(client.paths.runtimePack, "palettes.json"), "utf8")) as {
    palettes: Record<string, [number, number, number][]>;
    members: Record<string, string>;
  };
  const movie = JSON.parse(readFileSync(client.paths.movie, "utf8")) as MovieJson;

  // The other entry movies' internal casts are not part of this profile.
  const otherEntryMovies = new Set(
    client.manifest.entryMovies.map((m) => m.name.toLowerCase()).filter((name) => name !== entryMovie.toLowerCase()),
  );
  // Name a cast goes by in the engine: the entry movie's own cast is "Internal".
  const castNameFor = (key: string): string => (key.toLowerCase() === entryMovie.toLowerCase() ? INTERNAL : key);

  // palettes: "<cast>/<member>" -> palette name; the first slot holding a name is its reference
  const paletteSlotByName = new Map<string, { cast: string; member: number }>();
  const paletteMembersByCast = new Map<string, { member: number; name: string }[]>();
  for (const [slot, name] of Object.entries(paletteDoc.members)) {
    const cut = slot.lastIndexOf("/");
    const cast = slot.slice(0, cut).toLowerCase();
    const member = Number(slot.slice(cut + 1));
    if (otherEntryMovies.has(cast) || !Number.isFinite(member)) continue;
    const list = paletteMembersByCast.get(cast) ?? [];
    list.push({ member, name });
    paletteMembersByCast.set(cast, list);
    if (!paletteSlotByName.has(name.toLowerCase())) paletteSlotByName.set(name.toLowerCase(), { cast, member });
  }
  // Furniture bundles carry their palettes as members; most are the shared named ones.
  for (const [key, table] of furni.tables) {
    for (const p of table.bundle.members.palettes ?? []) {
      const name = p.name.toLowerCase();
      if (!paletteDoc.palettes[name]) paletteDoc.palettes[name] = p.colors;
      const list = paletteMembersByCast.get(key) ?? [];
      list.push({ member: p.id, name: p.name });
      paletteMembersByCast.set(key, list);
      if (!paletteSlotByName.has(name)) paletteSlotByName.set(name, { cast: key, member: p.id });
    }
  }

  const membersOf = (key: string): ManifestMember[] => {
    const byNumber = new Map<number, ManifestMember>();
    const add = (number: number, name: string, type: string) => {
      const prev = byNumber.get(number);
      if (!prev || (TYPE_PRIORITY[type] ?? 0) > (TYPE_PRIORITY[prev.type] ?? 0)) byNumber.set(number, { number, name, type });
    };
    const m = tables.get(key.toLowerCase())?.table.bundle.members;
    for (const b of m?.bitmaps ?? []) add(b.id, b.name, "bitmap");
    for (const f of m?.fields ?? []) add(f.id, f.name, f.type);
    for (const s of m?.scripts ?? []) add(s.id, s.name, "script");
    for (const s of shapesByCast.get(key.toLowerCase()) ?? []) add(s.number, s.name, s.type || "shape");
    for (const p of paletteMembersByCast.get(key.toLowerCase()) ?? []) add(p.member, p.name, "palette");
    return [...byNumber.values()].sort((a, b) => a.number - b.number);
  };

  const manifest = {
    stage: {
      width: client.entryMovie.stage.width,
      height: client.entryMovie.stage.height,
      backgroundColor: movie.stage.backgroundColor ?? "#000000",
    },
    // Director scales the stage into the movie's drawRect: habbo-xl shows 960x540 at 1920x1080.
    presentation: { width: client.entryMovie.display.width, height: client.entryMovie.display.height },
    casts: movie.casts.map((c) => ({ number: c.number, name: c.name, members: c.definition?.id ? membersOf(c.definition.id) : [] })),
    score: movie.score,
  };

  const internalFields: unknown[] = [];
  const externalFields: unknown[] = [];
  const bitmapAssets: unknown[] = [];
  const graphCasts: unknown[] = [];
  let order = 0;
  let unknownPalettes = 0;
  for (const [key, { dir, root, table }] of tables) {
    if (otherEntryMovies.has(key)) continue;
    const castName = castNameFor(table.bundle.cast.key);
    const castOrder = ++order;
    const paletteMembers = new Set<string>();
    for (const f of table.bundle.members.fields ?? []) {
      const file = join(root, f.source?.dir ?? dir, "text", `${f.source?.id ?? f.id}.txt`);
      const record = { castOrder, castName, member: f.id, memberName: f.name, memberType: f.type, text: f.text ?? (existsSync(file) ? readText(file) : "") };
      // Window pieces duplicate the member image and set paletteRef on the
      // copy. Preserve its indices even when the source uses systemMac.
      if (/\.(window|visual)$/i.test(f.name)) {
        for (const match of record.text.matchAll(/#member:\s*"([^"]+)"[^\r\n]*?#palette:\s*"[^"]+"/gi)) {
          paletteMembers.add(match[1]!.toLowerCase());
        }
      }
      (castName === INTERNAL ? internalFields : externalFields).push(record);
    }
    for (const b of table.bundle.members.bitmaps ?? []) {
      if (!b.files.png) continue;                     // placeholder members with no image
      const base = `${b.source?.dir ?? dir}/bitmap/${b.source?.id ?? b.id}`;
      const ink: Record<string, string> = {};
      for (const k of Object.keys(b.files.ink ?? {})) ink[k] = `${base}.ink${k}.png`;
      const palette = b.paletteName ? paletteSlotByName.get(b.paletteName.toLowerCase()) : undefined;
      // Several floor indices share the same RGB value in the export palette
      // but differ in the selected room palette. PNGs lose those distinctions.
      const colors = b.paletteName && (/^floor_/i.test(b.paletteName) || paletteMembers.has(b.name.toLowerCase()))
        ? paletteDoc.palettes[b.paletteName.toLowerCase()] : undefined;
      const indexFile = join(root, `${base}.idx`);
      const indices = colors && b.files.idx && b.bitDepth === 8 && existsSync(indexFile) ? readFileSync(indexFile) : null;
      if (b.paletteName && !palette && !paletteDoc.palettes[b.paletteName.toLowerCase()]) unknownPalettes += 1;
      bitmapAssets.push({
        castOrder,
        castName,
        member: b.id,
        memberName: b.name,
        width: b.width,
        height: b.height,
        regPoint: { x: b.regPoint[0], y: b.regPoint[1] },
        pngPath: `${base}.png`,
        ...(indices && colors && indices.length === b.width * b.height
          ? { paletteIndexData: indices.toString("base64"), paletteColors: colors.map(rgbInt) }
          : {}),
        ...(Object.keys(ink).length ? { inkAssetPaths: ink } : {}),
        ...(b.bitDepth !== undefined ? { bitDepth: b.bitDepth } : {}),
        ...(b.paletteName ? { paletteName: b.paletteName } : {}),
        ...(palette ? { paletteCastName: castNameFor(palette.cast), paletteMember: palette.member } : {}),
        ...(b.ink8AlphaPolicy ? { ink8AlphaPolicy: b.ink8AlphaPolicy } : {}),
      });
    }
    if (castName !== INTERNAL) graphCasts.push({ order: castOrder, name: castName, resolved: true, members: membersOf(key) });
  }
  const palettes: unknown[] = [];
  for (const [cast, list] of paletteMembersByCast) {
    for (const { member, name } of list) {
      const colors = paletteDoc.palettes[name.toLowerCase()];
      if (colors) palettes.push({ castName: castNameFor(cast), member, memberName: name, colors: colors.map(rgbInt) });
    }
  }

  mkdirSync(outDir, { recursive: true });
  const release = (body: Record<string, unknown>) => ({ releases: [{ version: versionId, ...body }] });
  const write = (name: string, value: unknown) => writeFileSync(join(outDir, name), `${JSON.stringify(value)}\n`, "utf8");
  write(`${versionId}-projectorrays-manifest.json`, manifest);
  write(`projectorrays-text-fields.${versionId}.json`, release({ fields: internalFields }));
  write(`external-cast-text-fields.${versionId}.json`, release({ fields: externalFields }));
  write(`external-bitmap-assets.${versionId}.json`, release({ assets: bitmapAssets, palettes }));
  write(`visual-bitmap-assets.${versionId}.json`, release({ assets: [] }));
  write(`external-cast-visual-layout-index.${versionId}.json`, release({ visuals: [] }));
  write(`external-cast-graph.${versionId}.json`, release({ casts: graphCasts }));
  return {
    castLibs: manifest.casts.length,
    externalCasts: graphCasts.length,
    textFields: internalFields.length + externalFields.length,
    bitmaps: bitmapAssets.length,
    palettes: palettes.length,
    bitmapsWithUnknownPalette: unknownPalettes,
    furniCasts: furni.tables.size,
    furniBundles: furni.bundles,
    furniClassesMissing: furni.missing,
  };
}

// --- furniture -----------------------------------------------------------------------------

type CastIndex = { furniCasts?: Record<string, { classes: Record<string, unknown> }> };

/** The client's furniture cast names (cast-index.json furniCasts), assembled from the furniture store. */
export function furnitureTables(
  clientRoot: string,
  furniture: UnbobbaFurniture | null,
  existing: ReadonlySet<string>,
): { tables: Map<string, KeystoneTable>; bundles: number; missing: number } {
  const tables = new Map<string, KeystoneTable>();
  const indexFile = join(clientRoot, "client-data", "cast-index.json");
  if (!furniture || !existsSync(indexFile)) return { tables, bundles: 0, missing: 0 };
  const furniCasts = (JSON.parse(readFileSync(indexFile, "utf8")) as CastIndex).furniCasts ?? {};
  const { classes, bundles } = furniture.manifest;
  const bundleTables = new Map<string, KeystoneTable | null>();
  const bundleTable = (key: string): KeystoneTable | null => {
    if (!bundleTables.has(key)) {
      const file = join(furniture.casts, `hh_furni_xx_${key}`, "_table.json");
      bundleTables.set(key, bundles[key] && existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as KeystoneTable) : null);
    }
    return bundleTables.get(key)!;
  };
  let missing = 0;
  const groups = new Map<string, Set<string>>();
  const assigned = new Set<string>();
  for (const [castName, def] of Object.entries(furniCasts)) {
    // Script-bearing client casts (e.g. hh_farming) must keep their original member numbers.
    if (existing.has(castName.toLowerCase())) continue;
    const keys = new Set<string>();
    for (const cls of Object.keys(def.classes)) {
      const lower = cls.toLowerCase();
      const key = bundles[lower] ? lower : classes[lower];
      if (key) {
        keys.add(key);
        assigned.add(key);
      }
    }
    groups.set(castName, keys);
  }
  // The live furniture catalog can be newer than the installed movie's cast index.
  const extra = Object.keys(bundles).filter(key => !assigned.has(key)).sort();
  groups.set(EXTRA_FURNITURE_CAST, new Set(extra));
  for (const [castName, keys] of groups) {
    const members: Required<Pick<KeystoneTable["bundle"]["members"], "bitmaps" | "fields" | "palettes">> = {
      bitmaps: [],
      fields: [],
      palettes: [],
    };
    let next = 0;
    const aliases: string[] = [];
    let aliasMember: KeystoneMember | undefined;
    for (const key of keys) {
      const table = bundleTable(key);
      if (!table) {
        missing += 1;
        continue;
      }
      const dir = `hh_furni_xx_${key}`;
      const renumber = new Map<number, number>();
      const id = (old: number) => renumber.get(old) ?? (renumber.set(old, ++next), next);
      const m = table.bundle.members;
      for (const b of m.bitmaps ?? []) members.bitmaps.push({ ...b, id: id(b.id), source: { dir, id: b.id } });
      for (const f of m.fields ?? []) {
        // Director looks up one field by name per cast. Keep every bundle's
        // direction and mirroring rules in that field, preserving trailing '*'.
        if (f.name.toLowerCase() === "memberalias.index") {
          const file = join(furniture.casts, dir, "text", `${f.id}.txt`);
          if (existsSync(file)) aliases.push(readText(file).trim());
          if (!aliasMember) {
            aliasMember = { ...f, id: id(f.id), name: "memberalias.index" };
            members.fields.push(aliasMember);
          }
        } else {
          members.fields.push({ ...f, id: id(f.id), source: { dir, id: f.id } });
        }
      }
      for (const p of m.palettes ?? []) members.palettes.push({ ...p, id: id(p.id) });
    }
    if (aliasMember) aliasMember.text = aliases.join("\r");
    tables.set(castName.toLowerCase(), { assets: [], bundle: { cast: { key: castName }, members } });
  }
  return { tables, bundles: [...bundleTables.values()].filter(Boolean).length, missing };
}

// --- client files --------------------------------------------------------------------------

const EXTRA_FURNITURE_CAST = "hh_furni_keystone";

function writeClientFiles(client: UnbobbaClient, clientOut: string, hasFurniture: boolean): void {
  mkdirSync(clientOut, { recursive: true });
  const configDir = join(client.paths.client, "client-data", "config");
  for (const name of existsSync(configDir) ? readdirSync(configDir) : []) {
    if (!name.startsWith(".")) writeFileSync(join(clientOut, name), readFileSync(join(configDir, name)));
  }
  // Keystone applies resources/config/external_variables_overrides.txt on top of the (live)
  // external_variables: each key=value replaces that key or is appended. Do the same offline.
  const overridesFile = join(client.paths.client, "resources", "config", "external_variables_overrides.txt");
  const variablesFile = join(clientOut, "external_variables.txt");
  if (existsSync(overridesFile) && existsSync(variablesFile)) {
    const overrides = new Map<string, string>();
    for (const line of readFileSync(overridesFile, "utf8").split(/\r\n|\r|\n/)) {
      const trimmed = line.trim();
      const eq = trimmed.indexOf("=");
      if (!trimmed || trimmed.startsWith("#") || eq <= 0) continue;
      overrides.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
    }
    const seen = new Set<string>();
    const merged = readFileSync(variablesFile, "utf8").split(/\r\n|\r|\n/).map((line) => {
      const eq = line.indexOf("=");
      const key = eq > 0 ? line.slice(0, eq).trim() : "";
      if (!overrides.has(key)) return line;
      seen.add(key);
      return `${key}=${overrides.get(key)}`;
    });
    while (merged.length && merged[merged.length - 1] === "") merged.pop();
    for (const [key, value] of overrides) if (!seen.has(key)) merged.push(`${key}=${value}`);
    writeFileSync(variablesFile, `${merged.join("\n")}\n`, "utf8");
  }
  // Files Keystone's native layer provides that a plain client folder doesn't have.
  for (const name of ["apple_build.txt", "steam_build.txt"]) {
    if (!existsSync(join(clientOut, name))) writeFileSync(join(clientOut, name), "");
  }
  // preloadNetThing("<cast>.cct") only needs the file to exist; the cast is in runtime-data.
  const others = new Set(client.manifest.entryMovies.map((m) => m.name.toLowerCase()));
  others.delete(client.entryMovie.name.toLowerCase());
  const stubs = new Set<string>();
  for (const dir of readdirSync(client.paths.casts)) {
    const file = join(client.paths.casts, dir, "_table.json");
    if (!existsSync(file)) continue;
    const key = (JSON.parse(readFileSync(file, "utf8")) as KeystoneTable).bundle.cast.key;
    if (!others.has(key.toLowerCase())) stubs.add(`${key}.cct`);
  }
  const movie = JSON.parse(readFileSync(client.paths.movie, "utf8")) as MovieJson;
  for (const c of movie.casts) if (c.fileName) stubs.add(c.fileName);
  const indexFile = join(client.paths.client, "client-data", "cast-index.json");
  if (existsSync(indexFile)) {
    const names = Object.keys((JSON.parse(readFileSync(indexFile, "utf8")) as CastIndex).furniCasts ?? {});
    if (hasFurniture) names.push(EXTRA_FURNITURE_CAST);
    for (const name of names) stubs.add(`${name}.cct`);
    if (hasFurniture && existsSync(variablesFile)) {
      const text = readFileSync(variablesFile, "utf8");
      const entries = [...text.matchAll(/^cast\.entry\.(\d+)=(.+)$/gim)];
      const loaded = new Set(entries.map(m => m[2]!.trim().toLowerCase()));
      let last = Math.max(0, ...entries.map(m => Number(m[1])));
      const additions = names.filter(n => n.startsWith("hh_furni_") && !loaded.has(n.toLowerCase()));
      if (last && additions.length) {
        const lines = additions.map(name => `cast.entry.${++last}=${name}`);
        writeFileSync(variablesFile, [text.trimEnd(), ...lines, ""].join("\n"), "utf8");
      }
    }
  }
  for (const name of stubs) {
    const file = join(clientOut, name);
    if (!existsSync(file)) writeFileSync(file, "unbobba: cast decoded into the profile's runtime-data\n");
  }
}
