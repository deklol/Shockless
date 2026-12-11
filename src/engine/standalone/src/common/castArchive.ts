import { closeSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Pack archives: a client pack (tools/client-pack.ts) groups its many small files (one PNG per
 * cast member, one module per script) into a few dozen archives, as the original client ships a
 * couple of hundred cast files rather than every member separately. Every file is a request to
 * download and a filesystem operation to place, so ~120k loose files cost far more than their
 * bytes.
 *
 * An archive is "SCPK", u32le format version (1), u32le index length, the index as JSON
 * (`{ "<root>/<path>": [offset, length] }`, offsets from the end of the index), then the bytes.
 * `<root>` is the /origins-data/ root a request names (client, runtime-data, scripts, assets),
 * so an entry is found by its URL path whatever directory it would have lived in.
 *
 * A profile using archives lists them, relative to its directory, in `archives.json`:
 * `{ "archives": ["archives/scripts.scpk", ...] }`. Servers look a request up there when no loose
 * file exists, so loose-file profiles are unaffected.
 */

const MAGIC = "SCPK";
const FORMAT_VERSION = 1;
export const ARCHIVE_LIST = "archives.json";

/**
 * Writes an archive of `entries` ([entry name, "<root>/<path>"; the file to read]) to `outFile`.
 * Returns the bytes written.
 */
export function writeArchive(entries: readonly (readonly [string, string])[], outFile: string): number {
  const index: Record<string, [number, number]> = {};
  const parts: Buffer[] = [];
  let offset = 0;
  for (const [name, source] of [...entries].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    const bytes = readFileSync(source);
    index[name] = [offset, bytes.length];
    parts.push(bytes);
    offset += bytes.length;
  }
  const indexBytes = Buffer.from(JSON.stringify(index), "utf8");
  const header = Buffer.alloc(12);
  header.write(MAGIC, 0, "latin1");
  header.writeUInt32LE(FORMAT_VERSION, 4);
  header.writeUInt32LE(indexBytes.length, 8);
  const out = Buffer.concat([header, indexBytes, ...parts]);
  writeFileSync(outFile, out);
  return out.length;
}

type Entry = { file: string; start: number; length: number };
type Opened = { stamp: string; entries: Map<string, Entry> };
const opened = new Map<string, Opened>();

/**
 * The bytes of `<root>/<path>` (e.g. "assets/hh_kiosk_room/bitmap/104.png") from the archives
 * `profileRoot` lists, or null when it lists none or none holds that entry.
 */
export function readFromArchives(profileRoot: string, urlPath: string): Buffer | null {
  const entry = archivesOf(profileRoot)?.entries.get(urlPath);
  if (!entry) return null;
  const out = Buffer.alloc(entry.length);
  const fd = openSync(entry.file, "r");
  try {
    readSync(fd, out, 0, entry.length, entry.start);
  } finally {
    closeSync(fd);
  }
  return out;
}

/** Every archive's index, loaded once per profile and again when its archive list changes. */
function archivesOf(profileRoot: string): Opened | null {
  const listPath = join(profileRoot, ARCHIVE_LIST);
  let stamp: string;
  try {
    const s = statSync(listPath);
    stamp = `${s.size}-${s.mtimeMs}`;
  } catch {
    return null;
  }
  const cached = opened.get(profileRoot);
  if (cached?.stamp === stamp) return cached;
  const list = JSON.parse(readFileSync(listPath, "utf8")) as { archives?: string[] };
  const entries = new Map<string, Entry>();
  for (const relative of list.archives ?? []) {
    const file = join(profileRoot, relative);
    const fd = openSync(file, "r");
    try {
      const header = Buffer.alloc(12);
      readSync(fd, header, 0, 12, 0);
      if (header.toString("latin1", 0, 4) !== MAGIC || header.readUInt32LE(4) !== FORMAT_VERSION) {
        throw new Error(`${file} is not a pack archive`);
      }
      const indexLength = header.readUInt32LE(8);
      const indexBytes = Buffer.alloc(indexLength);
      readSync(fd, indexBytes, 0, indexLength, 12);
      const dataStart = 12 + indexLength;
      const index = JSON.parse(indexBytes.toString("utf8")) as Record<string, [number, number]>;
      for (const [name, [offset, length]] of Object.entries(index)) {
        entries.set(name, { file, start: dataStart + offset, length });
      }
    } finally {
      closeSync(fd);
    }
  }
  const result = { stamp, entries };
  opened.set(profileRoot, result);
  return result;
}
