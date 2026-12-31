#!/usr/bin/env node
// unbobba: turns Keystone (Habbo Origins) clients back into plain files.
//
//   unbobba import  [CLIENT...] [--select] [--lingo]   decode into ~/.unbobba/client/origins/<revision>/
//   unbobba list                                       imported revisions (* = selected)
//   unbobba select  REVISION [--entry-movie NAME]      write selected-client.json
//   unbobba where                                      print the store and selected revision paths
//   unbobba keys    [CLIENT...] [--json OUT|-]         find and check keys only
//   unbobba extract [CLIENT...] --out DIR [--only NAME]  decode to DIR/<build>/ (keystone-keys.py layout)
//   unbobba lingo   SCRIPTS_JSON [NAME] [--handler TEXT] [--grep TEXT] [--all DIR]
//   unbobba sulek list                                 Keystone releases on sulek.dev: downloaded? imported?
//   unbobba sulek pull VERSION...|--all [--username U] [--import] [--depotdownloader PATH]
//   unbobba sulek check                                import every downloaded release + manifest, report each
//   unbobba steam pull MANIFEST... [--username U] [--import] [--branch B] [--depotdownloader PATH]
//                                                      a Keystone depot manifest by id (builds sulek doesn't list)
//   unbobba furni pull CLASS...|--all [--offline] [--force] [--concurrency N]
//                                                      download + decode furniture bundles to ~/.unbobba/furniture
//   unbobba furni list                                 the furniture index vs what's decoded
//
// CLIENT is a folder with habbo_client.exe (e.g. in Steam's "Habbo Hotel Origins"), or a parent folder to
// search. Default: Origins in any Steam library on this machine (libraryfolders.vdf and the app
// manifest), else the current folder.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { parseArgs } from 'node:util';
import { chachaBackend, zstdBackend } from './crypto.js';
import { findClients, steamGameFolders } from './client.js';
import { extractClient } from './extract.js';
import { furnitureIndex, furnitureRoot, pullFurniture, readFurnitureManifest } from './furniture.js';
import { importClient } from './import.js';
import { analyzeClient, type ClientKeys } from './keys.js';
import { block, scriptFiles, scriptSource, type KeystoneScripts } from './lingo/print.js';
import {
  downloadDir, downloadedClient, findDepotDownloader, getSulekRelease, listDownloads, listSulekReleases, needsSteam,
  listManifestDownloads, manifestDir, pullManifest, pullRelease, KEYSTONE_STEAM, KEYSTONE_VARIANT, SULEK_API,
} from './sulek.js';
import { clientsRoot, listRevisions, readSelected, revisionDir, selectClient, unbobbaHome } from './store.js';

const USAGE = `usage:
  unbobba import  [CLIENT...] [--select] [--lingo]
  unbobba list
  unbobba select  REVISION [--entry-movie NAME]
  unbobba where
  unbobba keys    [CLIENT...] [--json OUT|-]
  unbobba extract [CLIENT...] --out DIR [--only NAME]... [--json OUT|-]
  unbobba lingo   SCRIPTS_JSON [NAME] [--handler TEXT] [--grep TEXT] [--all DIR]
  unbobba sulek list
  unbobba sulek pull VERSION...|--all [--username U] [--import] [--depotdownloader PATH]
  unbobba sulek check
  unbobba steam pull MANIFEST... [--username U] [--import] [--branch B] [--depotdownloader PATH]
  unbobba furni pull CLASS...|--all [--offline] [--force] [--concurrency N]
  unbobba furni list
store: ${clientsRoot()}  (set UNBOBBA_HOME to move ~/.unbobba)`;

function fail(msg: string): never {
  console.error(msg);
  process.exit(1);
}

async function defaultPaths(positionals: string[]): Promise<string[]> {
  if (positionals.length) return positionals;
  for (const p of await steamGameFolders()) {
    if ((await findClients([p])).length) return [p];
  }
  return ['.'];
}

function printKeys(r: ClientKeys): void {
  console.log(`${r.client}  [${r.build ?? '?'}]  ${r.castCount} casts ${r.castFormats.join('/')}: ${r.status}`);
  for (const [kid, e] of Object.entries(r.keys ?? {})) {
    if (e.key) console.log(`  id ${kid}: ${e.key}  (${e.castsVerified} casts verified${e.castsFailed?.length ? ', FAILED ' + e.castsFailed.length : ''})`);
    else if (e.passphrase) console.log(`  id ${kid}: passphrase '${e.passphrase}' (unverified)`);
    else console.log(`  id ${kid}: ${e.error ?? e.note}`);
  }
  if (r.cb1) {
    const e = r.cb1;
    console.log(e.passphrase
      ? `  HABBOCB1: passphrase '${e.passphrase}'  (${e.castsVerified} casts verified, ${e.castsUnverifiable} without a PNG to check${e.castsFailed?.length ? ', FAILED ' + e.castsFailed.length : ''})`
      : `  HABBOCB1: ${e.error}`);
  }
}

const tty = process.stdout.isTTY;
const progress = (text: string) => { if (tty) process.stdout.write(`\r  ${text}\x1b[K`); };
const clearProgress = () => { if (tty) process.stdout.write('\r\x1b[K'); };

async function importCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { select: { type: 'boolean' }, lingo: { type: 'boolean' } },
  });
  const paths = await defaultPaths(positionals);
  const clients = await findClients(paths);
  if (!clients.length) fail('no habbo_client.exe found under: ' + paths.join(', '));
  if (!(await importClients(clients, values))) process.exitCode = 1;
}

/** Imports each client, printing a line per client; false if any failed. */
async function importClients(clients: string[], values: { select?: boolean; lingo?: boolean }): Promise<boolean> {
  console.log(`store ${clientsRoot()}  (chacha20: ${chachaBackend}, zstd: ${zstdBackend})`);
  const learned: string[] = [];
  let failed = false;
  for (const c of clients) {
    const t0 = Date.now();
    try {
      const r = await importClient(c, {
        learned, lingo: values.lingo, select: values.select,
        onProgress: (p) => progress(p.stage === 'cast' ? `${p.index + 1}/${p.total} ${path.basename(p.file)}` : p.stage),
      });
      clearProgress();
      const m = r.manifest;
      console.log(`${c}\n  -> ${m.revision}: ${m.counts.casts} casts / ${m.counts.members} members, ${m.counts.scripts} scripts, ` +
                  `entry movies ${m.entryMovies.map((e) => `${e.name} ${e.display.width}x${e.display.height}${e.default ? '*' : ''}`).join(', ')}` +
                  `  (${((Date.now() - t0) / 1000).toFixed(1)}s)${r.selected ? '  [selected]' : ''}`);
      for (const [f, err] of Object.entries(m.failed)) {
        failed = true;
        console.log(`  FAILED ${f}: ${err}`);
      }
    } catch (e) {
      clearProgress();
      failed = true;
      console.log(`${c}\n  FAILED: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return !failed;
}

async function steamCommand(argv: string[]): Promise<void> {
  const [sub, ...args] = argv;
  const { values, positionals } = parseArgs({
    args, allowPositionals: true,
    options: {
      username: { type: 'string' }, import: { type: 'boolean' }, branch: { type: 'string' },
      'branch-password': { type: 'string' }, depotdownloader: { type: 'string' },
    },
  });
  if (sub !== 'pull' || !positionals.length) fail('usage: unbobba steam pull MANIFEST... [--username U] [--import] [--branch B]');
  const tool = await findDepotDownloader(values.depotdownloader);
  if (!tool) fail('DepotDownloader not found: `brew install depotdownloader`, or pass --depotdownloader PATH');
  const have = await listManifestDownloads();
  const pulled: string[] = [];
  for (const m of positionals) {
    if (!have.includes(m)) {
      console.log(`${m}: downloading app ${KEYSTONE_STEAM.appId} depot ${KEYSTONE_STEAM.depotId} ` +
                  `(${values.branch ?? KEYSTONE_STEAM.branch}) to ${manifestDir(m)}`);
      await pullManifest(m, { depotDownloader: tool, username: values.username, branch: values.branch, branchPassword: values['branch-password'] });
    }
    console.log(`${m}: ${manifestDir(m)}`);
    pulled.push(manifestDir(m));
  }
  if (values.import && !(await importClients(pulled, {}))) process.exitCode = 1;
}

async function sulekCommand(argv: string[]): Promise<void> {
  const [sub, ...args] = argv;
  if (sub === 'list') {
    const [releases, downloaded, revisions] = await Promise.all([listSulekReleases(), listDownloads(), listRevisions()]);
    console.log(`${SULEK_API} ${KEYSTONE_VARIANT}: ${releases.length} releases`);
    for (const r of releases) {
      const mirrored = !needsSteam(await getSulekRelease(r.version));
      const imported = revisions.filter((m) => m.source.release?.release === r.version).map((m) => m.revision);
      console.log(`  ${r.version.padEnd(10)} ${r.releasedAt.slice(0, 19)}  ${(r.size / 1e6).toFixed(0).padStart(4)} MB  ` +
                  `${r.environments.join(',').padEnd(12)} ${(mirrored ? 'mirror' : 'steam-only').padEnd(10)} ${downloaded.includes(r.version) ? 'downloaded' : '-'.padEnd(10)}  ` +
                  `${imported.length ? 'imported as ' + imported.join(', ') : ''}`);
    }
    return;
  }
  if (sub === 'pull') {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true,
      options: { all: { type: 'boolean' }, username: { type: 'string' }, import: { type: 'boolean' }, depotdownloader: { type: 'string' } },
    });
    const versions = values.all ? (await listSulekReleases()).map((r) => r.version) : positionals;
    if (!versions.length) fail('usage: unbobba sulek pull VERSION...|--all [--username U] [--import]');
    const tool = await findDepotDownloader(values.depotdownloader);
    const have = await listDownloads();
    const pulled: string[] = [];
    for (const v of versions) {
      if (!have.includes(v)) {
        const steamOnly = needsSteam(await getSulekRelease(v));
        if (steamOnly && !tool) {
          console.log(`${v}: sulek has no mirrored files (Steam only) and DepotDownloader isn't installed ` +
                      '(`brew install depotdownloader`, or --depotdownloader PATH); skipped');
          process.exitCode = 1;
          continue;
        }
        console.log(`${v}: downloading ${steamOnly ? 'the Steam depot' : "sulek's mirror"} to ${downloadDir(v)}`);
        await pullRelease(v, { depotDownloader: tool, username: values.username });
      }
      const dir = await downloadedClient(v);
      console.log(`${v}: ${dir}`);
      if (dir) pulled.push(dir);
    }
    if (values.import && !(await importClients(pulled, {}))) process.exitCode = 1;
    return;
  }
  if (sub === 'check') {
    const versions = await listDownloads();
    const manifests = await listManifestDownloads();
    if (!versions.length && !manifests.length) fail('nothing downloaded; run `unbobba sulek pull` or `unbobba steam pull`');
    const dirs = [
      ...(await Promise.all(versions.map((v) => downloadedClient(v)))).filter((d): d is string => !!d),
      ...manifests.map((m) => manifestDir(m)),
    ];
    if (!(await importClients(dirs, {}))) process.exitCode = 1;
    return;
  }
  fail('usage: unbobba sulek list | pull VERSION...|--all [--username U] [--import] | check');
}

async function listCommand(): Promise<void> {
  const sel = await readSelected();
  const revs = await listRevisions();
  if (!revs.length) return console.log(`no imported clients in ${clientsRoot()}`);
  for (const m of revs) {
    const mark = sel?.revision === m.revision ? '*' : ' ';
    console.log(`${mark} ${m.revision.padEnd(24)} ${m.importedAt.slice(0, 19)}  ${m.counts.scripts} scripts  ` +
                `entry movies: ${m.entryMovies.map((e) => e.name + (sel?.revision === m.revision && sel.entryMovie === e.name ? '*' : '')).join(', ')}`);
  }
}

async function selectCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { 'entry-movie': { type: 'string' } } });
  if (!positionals[0]) fail('usage: unbobba select REVISION [--entry-movie NAME]');
  const sel = await selectClient(positionals[0], values['entry-movie'] ?? null);
  console.log(`selected ${sel.revision} (entry movie ${sel.entryMovie})`);
}

async function whereCommand(): Promise<void> {
  const sel = await readSelected();
  console.log(`home      ${unbobbaHome()}`);
  console.log(`clients   ${clientsRoot()}`);
  console.log(`selected  ${sel ? `${sel.revision} (${sel.entryMovie}) -> ${revisionDir(sel.revision)}` : 'none'}`);
}

async function keysCommand(argv: string[], extract: boolean): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { json: { type: 'string', default: 'keystone-keys.json' }, out: { type: 'string' }, only: { type: 'string', multiple: true } },
  });
  if (extract && !values.out) fail('extract needs --out DIR');
  const paths = await defaultPaths(positionals);
  const clients = await findClients(paths);
  if (!clients.length) fail('no habbo_client.exe found under: ' + paths.join(', '));
  if (extract) console.log(`chacha20: ${chachaBackend}, zstd: ${zstdBackend}`);
  const learned: string[] = [];
  const results: ClientKeys[] = [];
  for (const c of clients) {
    const r = await analyzeClient(c, { learned });
    results.push(r);
    printKeys(r);
    if (extract && (r.keys || r.cb1?.passphrase)) {
      const t0 = Date.now();
      const x = await extractClient(c, r, values.out!, {
        only: values.only,
        onProgress: (p) => { if (p.stage === 'cast') progress(`${p.index + 1}/${p.total} ${path.basename(p.file)}`); },
      });
      clearProgress();
      r.extract = x;
      if (x.error) {
        console.log('  extract:', x.error);
      } else {
        const rp = x.runtimePack;
        console.log(`  extracted ${x.casts} casts / ${x.members} members${rp ? ', runtime.pack ' + Object.keys(rp).length + ' entries' : ''}` +
                    ` -> ${x.dir}  (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
        for (const [f, err] of Object.entries(x.failed)) console.log(`  FAILED ${f}: ${err}`);
      }
    }
  }
  if (values.json === '-') {
    console.log(JSON.stringify(results, null, 1));
    return;
  }
  // merge with earlier runs so checking one client doesn't drop the others
  let old: ClientKeys[] = [];
  try {
    old = JSON.parse(await readFile(values.json!, 'utf8'));
  } catch {
    // none yet
  }
  const fresh = new Set(results.map((r) => r.exeSha256));
  await writeFile(values.json!, JSON.stringify([...old.filter((r) => !fresh.has(r.exeSha256)), ...results], null, 1) + '\n', 'utf8');
  console.log('wrote', values.json);
}

async function lingoCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv, allowPositionals: true,
    options: { handler: { type: 'string' }, grep: { type: 'string' }, all: { type: 'string' } },
  });
  const [file, name] = positionals;
  if (!file) fail(USAGE);
  const { scripts } = JSON.parse(await readFile(file, 'utf8')) as KeystoneScripts;
  if (values.all) {
    const files = scriptFiles(scripts);
    for (const [rel, text] of files) {
      const dest = path.join(values.all, ...rel.split('/'));
      await mkdir(path.dirname(dest), { recursive: true });
      await writeFile(dest, text, 'utf8');
    }
    console.log(`wrote ${scripts.length} scripts to ${files.size} files in ${values.all}`);
  } else if (values.grep) {
    const g = values.grep.toLowerCase();
    for (const s of scripts) {
      for (const h of s.handlers) {
        const src = block(h.body, 1).join('\n');
        if (!src.toLowerCase().includes(g)) continue;
        console.log(`== ${s.movie} / ${s.name} :: ${h.name}`);
        console.log(src.split('\n').filter((l) => l.toLowerCase().includes(g)).join('\n'));
      }
    }
  } else if (name) {
    for (const s of scripts) if ((s.name ?? '').toLowerCase().includes(name.toLowerCase())) console.log(scriptSource(s, values.handler) + '\n');
  } else {
    for (const s of scripts) console.log(`${s.movie.padEnd(24)} ${(s.name ?? '').padEnd(48)} ${s.handlers.length}`);
  }
}

async function furniCommand(argv: string[]): Promise<void> {
  const [sub, ...args] = argv;
  if (sub === 'list') {
    const [{ index }, manifest] = await Promise.all([furnitureIndex({ offline: true }).catch(() => furnitureIndex()), readFurnitureManifest()]);
    const bundles = Object.entries(index.bundles);
    const decoded = bundles.filter(([k, b]) => manifest?.bundles[k]?.sha256 === b.sha256).length;
    const outdated = bundles.filter(([k, b]) => manifest?.bundles[k] && manifest.bundles[k]!.sha256 !== b.sha256).length;
    const mb = bundles.reduce((n, [, b]) => n + b.byteLength, 0) / 1e6;
    console.log(`${furnitureRoot()}`);
    console.log(`index: ${Object.keys(index.classes).length} classes, ${bundles.length} bundles (${mb.toFixed(0)} MB)` +
                `${manifest?.indexFetchedAt ? `, fetched ${manifest.indexFetchedAt}` : ''}`);
    console.log(`decoded: ${decoded}, outdated: ${outdated}, failed: ${Object.keys(manifest?.failed ?? {}).length}`);
    for (const [k, e] of Object.entries(manifest?.failed ?? {}).slice(0, 20)) console.log(`  FAILED ${k}: ${e}`);
    return;
  }
  if (sub === 'pull') {
    const { values, positionals } = parseArgs({
      args, allowPositionals: true,
      options: { all: { type: 'boolean' }, offline: { type: 'boolean' }, force: { type: 'boolean' }, concurrency: { type: 'string' } },
    });
    if (!values.all && !positionals.length) fail('usage: unbobba furni pull CLASS...|--all [--offline] [--force] [--concurrency N]');
    let last = 0;
    const r = await pullFurniture({
      classes: positionals, all: values.all, offline: values.offline, force: values.force,
      concurrency: values.concurrency ? Number(values.concurrency) : undefined,
      onProgress: (p) => {
        if (p.status === 'failed') console.log(`  FAILED ${p.key}: ${p.error}`);
        else if (positionals.length || p.done === p.total || Date.now() - last > 2000) {
          last = Date.now();
          console.log(`  ${p.done}/${p.total} ${p.key} ${p.status}`);
        }
      },
    });
    for (const u of r.unknown) console.log(`  UNKNOWN ${u}: not a class or bundle in the index`);
    console.log(`decoded ${r.pulled.length}, already current ${r.cached.length}, failed ${Object.keys(r.failed).length}` +
                ` -> ${furnitureRoot()}`);
    if (Object.keys(r.failed).length || r.unknown.length) process.exitCode = 1;
    return;
  }
  fail('usage: unbobba furni list | pull CLASS...|--all [--offline] [--concurrency N]');
}

const [cmd, ...rest] = process.argv.slice(2);
const commands: Record<string, () => Promise<void>> = {
  import: () => importCommand(rest),
  list: listCommand,
  select: () => selectCommand(rest),
  where: whereCommand,
  keys: () => keysCommand(rest, false),
  extract: () => keysCommand(rest, true),
  lingo: () => lingoCommand(rest),
  sulek: () => sulekCommand(rest),
  steam: () => steamCommand(rest),
  furni: () => furniCommand(rest),
};
const run = cmd ? commands[cmd] : undefined;
if (!run) fail(USAGE);
run().catch((e) => fail(e instanceof Error ? e.stack ?? e.message : String(e)));
