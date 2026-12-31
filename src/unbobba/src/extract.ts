// Writing a client's decrypted casts and runtime.pack to disk, in the same layout as
// keystone-keys.py --extract:
//
//   <out>/<build>/casts/<cast>/_table.json, <kind>/<member><ext>
//   <out>/<build>/runtime-pack/<entry>.json
//
// Nothing is deleted; files are only added or overwritten.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { castFiles } from './client.js';
import { castFormat, castMembers, decodeCast, decodeRuntimePack, type DecodedCast } from './formats.js';
import { keyMaterial, type ClientKeys } from './keys.js';
import { portabilityProblems } from './portable.js';

export type ExtractProgress =
  | { stage: 'cast'; file: string; index: number; total: number }
  | { stage: 'runtime-pack' };

export interface ExtractOptions {
  /** Write here instead of <outRoot>/<build>. */
  dir?: string;
  /** Only casts whose file name contains one of these. Skips runtime.pack when set. */
  only?: string[];
  onProgress?: (p: ExtractProgress) => void;
}

export interface ExtractSummary {
  dir: string;
  casts: number;
  members: number;
  failed: Record<string, string>;
  /** Member paths that would break or collide on another OS (portable.ts); written anyway. */
  nonPortable?: Record<string, string[]>;
  runtimePack?: Record<string, number>;
  error?: string;
}

export async function writeCast(castPath: string, cast: DecodedCast, outDir: string,
                                problems?: (list: string[]) => void): Promise<number> {
  const name = path.basename(castPath).replace(/\.[^.]*$/, '');
  const castDir = path.join(outDir, name);
  const members = castMembers(cast);                  // validates before anything is written
  const bad = portabilityProblems([name, ...members.map((m) => `${name}/${m.path}`)]);
  if (bad.length) problems?.(bad);
  await mkdir(castDir, { recursive: true });
  await writeFile(path.join(castDir, '_table.json'), JSON.stringify(cast.table, null, 1), 'utf8');
  for (const m of members) {
    const dest = path.join(castDir, ...m.path.split('/'));
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, m.bytes);
  }
  return members.length;
}

export async function writeRuntimePack(entries: Map<string, Buffer>, outDir: string): Promise<Record<string, number>> {
  await mkdir(outDir, { recursive: true });
  const result: Record<string, number> = {};
  for (const [name, body] of entries) {
    await writeFile(path.join(outDir, name + '.json'), body);
    result[name] = body.length;
  }
  return result;
}

export async function extractClient(client: string, res: ClientKeys, outRoot: string,
                                    opts: ExtractOptions = {}): Promise<ExtractSummary> {
  const km = keyMaterial(res);
  const out = opts.dir ?? path.join(outRoot, res.build ?? path.basename(client));
  if (!km.keys.size && !km.cb1Passphrase) return { dir: out, casts: 0, members: 0, failed: {}, error: 'no keys' };
  const only = opts.only ?? [];
  const summary: ExtractSummary = { dir: out, casts: 0, members: 0, failed: {} };
  const files = (await castFiles(client)).filter((p) => !only.length || only.some((o) => path.basename(p).includes(o)));
  for (const [i, p] of files.entries()) {
    opts.onProgress?.({ stage: 'cast', file: p, index: i, total: files.length });
    try {
      const raw = await readFile(p);
      const f = castFormat(raw);
      if (!(f === 'HABBOCB2' && km.keys.size) && !(f === 'HABBOCB1' && km.cb1Passphrase)) continue;
      summary.members += await writeCast(p, decodeCast(raw, km), path.join(out, 'casts'), (bad) => {
        (summary.nonPortable ??= {})[path.relative(client, p)] = bad;
      });
      summary.casts++;
    } catch (e) {
      summary.failed[path.relative(client, p)] = e instanceof Error ? e.message : String(e);
    }
  }
  if (!only.length) {
    let raw: Buffer | null = null;
    try {
      raw = await readFile(path.join(client, 'runtime.pack'));
    } catch {
      // no runtime.pack in this client
    }
    if (raw) {
      opts.onProgress?.({ stage: 'runtime-pack' });
      try {
        summary.runtimePack = await writeRuntimePack(decodeRuntimePack(raw, km.keys), path.join(out, 'runtime-pack'));
      } catch (e) {
        summary.failed['runtime.pack'] = e instanceof Error ? e.message : String(e);
      }
    }
  }
  return summary;
}
