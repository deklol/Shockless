// Locates Keystone clients decoded by Unbobba (a separate project). Shockless doesn't depend on
// Unbobba's code, only on the files it leaves, on every OS:
//
//   ~/.unbobba/client/origins/selected-client.json   { revision, entryMovie, ... }
//   ~/.unbobba/client/origins/<revision>/unbobba.json the revision manifest (written last)
//   ~/.unbobba/furniture/origins/furniture.json       furniture bundles decoded (`unbobba furni pull`)
//   ~/.unbobba/furniture/origins/casts/hh_furni_xx_<key>/  one per bundle, same layout as a cast
//
// ~ is os.homedir(); UNBOBBA_HOME overrides ~/.unbobba. The types below mirror Unbobba's
// store.ts and are checked by format/version, so a newer, incompatible layout fails clearly.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const UNBOBBA_GAME = "origins";
const REVISION_FORMAT = "unbobba-client";
const SELECTED_FORMAT = "unbobba-selected-client";
const SUPPORTED_VERSION = 1;

export interface UnbobbaEntryMovie {
  readonly name: string;
  readonly movie: string;
  readonly internalCast: string;
  /** Logical stage size (Lingo coordinates). */
  readonly stage: { readonly width: number; readonly height: number };
  /** Size the stage is drawn at (its drawRect); habbo-xl shows the 960x540 stage at 1920x1080. */
  readonly display: { readonly width: number; readonly height: number };
  readonly displaySource: "lingo" | "stage";
  readonly default: boolean;
}

export interface UnbobbaRevisionManifest {
  readonly format: typeof REVISION_FORMAT;
  readonly version: number;
  readonly game: string;
  readonly revision: string;
  readonly build: string | null;
  readonly exeSha256: string;
  readonly steamBuild: string | null;
  /** The build number the client's Lingo sends in VERSIONCHECK (e.g. 1148), if found. */
  readonly versionCheck?: number | null;
  readonly importedAt: string;
  readonly unbobbaVersion: string;
  readonly entryMovies: readonly UnbobbaEntryMovie[];
  readonly counts: { readonly casts: number; readonly members: number; readonly scripts: number; readonly handlers: number };
  readonly failed: Readonly<Record<string, string>>;
  readonly layout: {
    readonly casts: string;
    readonly runtimePack: string;
    readonly scripts: string;
    readonly client: string;
    readonly movies: string;
    readonly lingo: string | null;
  };
}

export interface UnbobbaSelectedClient {
  readonly format: typeof SELECTED_FORMAT;
  readonly version: number;
  readonly game: string;
  readonly revision: string;
  readonly entryMovie: string | null;
}

/** Absolute paths into one revision, for the chosen entry movie. */
export interface UnbobbaClient {
  readonly revision: string;
  readonly dir: string;
  readonly manifest: UnbobbaRevisionManifest;
  readonly entryMovie: UnbobbaEntryMovie;
  readonly paths: {
    /** runtime.pack scripts (Lingo ASTs), for profile-script-compiler --keystone-scripts. */
    readonly scripts: string;
    readonly runtimePack: string;
    readonly casts: string;
    /** This entry movie's movie.json (its own Internal cast and stage size). */
    readonly movie: string;
    readonly internalCast: string;
    /** The client's plain files: client-data/{movie.json,cast-index.json,config,media}, resources/. */
    readonly client: string;
  };
}

export function unbobbaHome(): string {
  return process.env.UNBOBBA_HOME || join(homedir(), ".unbobba");
}

export function unbobbaClientsRoot(home = unbobbaHome()): string {
  return join(home, "client", UNBOBBA_GAME);
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8").replace(/^﻿/, ""));
}

function checkVersion(kind: string, file: string, doc: { format?: unknown; version?: unknown }, format: string): void {
  if (doc.format !== format) throw new Error(`${file} is not an Unbobba ${kind} (format ${String(doc.format)})`);
  if (doc.version !== SUPPORTED_VERSION) {
    throw new Error(`${file} is Unbobba ${kind} version ${String(doc.version)}; this Shockless reads version ${SUPPORTED_VERSION}`);
  }
}

export function readUnbobbaRevision(revision: string, home = unbobbaHome()): UnbobbaRevisionManifest {
  const file = join(unbobbaClientsRoot(home), revision, "unbobba.json");
  let doc: UnbobbaRevisionManifest;
  try {
    doc = readJson(file) as UnbobbaRevisionManifest;
  } catch (error) {
    throw new Error(`Unbobba revision ${revision} is missing or incomplete (${file}): ${error instanceof Error ? error.message : error}`);
  }
  checkVersion("client", file, doc, REVISION_FORMAT);
  return doc;
}

/** Imported revisions with a readable manifest, newest import first. */
export function listUnbobbaRevisions(home = unbobbaHome()): UnbobbaRevisionManifest[] {
  let names: string[];
  try {
    names = readdirSync(unbobbaClientsRoot(home)).filter((name) => {
      try {
        return statSync(join(unbobbaClientsRoot(home), name, "unbobba.json")).isFile();
      } catch {
        return false;
      }
    });
  } catch {
    return [];
  }
  const out: UnbobbaRevisionManifest[] = [];
  for (const name of names) {
    try {
      out.push(readUnbobbaRevision(name, home));
    } catch {
      // unreadable or a newer format: skipped from the listing
    }
  }
  return out.sort((a, b) => b.importedAt.localeCompare(a.importedAt));
}

export function readUnbobbaSelection(home = unbobbaHome()): UnbobbaSelectedClient | null {
  const file = join(unbobbaClientsRoot(home), "selected-client.json");
  let doc: UnbobbaSelectedClient;
  try {
    doc = readJson(file) as UnbobbaSelectedClient;
  } catch {
    return null;
  }
  checkVersion("selection", file, doc, SELECTED_FORMAT);
  return doc;
}

/**
 * The client to use: `revision` if given, else selected-client.json's. `entryMovie` overrides the
 * selection's; otherwise the selection's, else the revision's default (the one movie.json boots).
 */
export function resolveUnbobbaClient(
  options: { revision?: string | null; entryMovie?: string | null; home?: string } = {},
): UnbobbaClient {
  const home = options.home ?? unbobbaHome();
  const selection = readUnbobbaSelection(home);
  const revision = options.revision || selection?.revision;
  if (!revision) {
    throw new Error(
      `No Unbobba client selected: ${join(unbobbaClientsRoot(home), "selected-client.json")} not found. ` +
        "Run `unbobba import` on a Keystone client (e.g. the Steam install), or `unbobba select <revision>`.",
    );
  }
  const manifest = readUnbobbaRevision(revision, home);
  const wanted =
    options.entryMovie ||
    (selection?.revision === revision ? selection.entryMovie : null) ||
    manifest.entryMovies.find((movie) => movie.default)?.name ||
    manifest.entryMovies[0]?.name;
  const entryMovie = manifest.entryMovies.find((movie) => movie.name.toLowerCase() === wanted?.toLowerCase());
  if (!entryMovie) {
    throw new Error(
      `Unbobba revision ${revision} has no entry movie ${wanted} (has ${manifest.entryMovies.map((m) => m.name).join(", ")})`,
    );
  }
  const dir = join(unbobbaClientsRoot(home), revision);
  const at = (rel: string) => join(dir, ...rel.split("/"));
  return {
    revision,
    dir,
    manifest,
    entryMovie,
    paths: {
      scripts: at(manifest.layout.scripts),
      runtimePack: at(manifest.layout.runtimePack),
      casts: at(manifest.layout.casts),
      movie: at(entryMovie.movie),
      internalCast: at(entryMovie.internalCast),
      client: at(manifest.layout.client),
    },
  };
}

/** What `unbobba furni pull` has decoded. Shared by every revision. */
export interface UnbobbaFurnitureManifest {
  readonly format: "unbobba-furniture";
  readonly version: number;
  readonly game: string;
  readonly indexFetchedAt: string | null;
  /** Every class in Keystone's furniture index, lowercased: class (or alias) -> bundle key. */
  readonly classes: Readonly<Record<string, string>>;
  readonly bundles: Readonly<
    Record<string, { readonly revision: number; readonly sha256: string; readonly cast: string; readonly members: number }>
  >;
}

export interface UnbobbaFurniture {
  readonly manifest: UnbobbaFurnitureManifest;
  /** Directory holding hh_furni_xx_<key>/ cast directories. */
  readonly casts: string;
}

export function unbobbaFurnitureRoot(home = unbobbaHome()): string {
  return join(home, "furniture", UNBOBBA_GAME);
}

/** The furniture store, or null when nothing has been pulled (furni then stays empty). */
export function readUnbobbaFurniture(home = unbobbaHome()): UnbobbaFurniture | null {
  const root = unbobbaFurnitureRoot(home);
  let doc: UnbobbaFurnitureManifest;
  try {
    doc = readJson(join(root, "furniture.json")) as UnbobbaFurnitureManifest;
  } catch {
    return null;
  }
  if (doc.format !== "unbobba-furniture" || doc.version !== 1) {
    throw new Error(`${join(root, "furniture.json")} is Unbobba furniture ${String(doc.format)} v${String(doc.version)}; this Shockless reads v1`);
  }
  return { manifest: doc, casts: join(root, "casts") };
}
