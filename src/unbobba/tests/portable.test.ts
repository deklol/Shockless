import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { describe, it } from 'node:test';
import { zipSync, strToU8 } from 'fflate';
import { findClients, parseInstallDir, parseLibraryFolders, steamGameFolders } from '../src/client.js';
import { scriptFiles } from '../src/lingo/print.js';
import { portabilityProblems, segmentProblem } from '../src/portable.js';
import { unzipInto } from '../src/sulek.js';

describe('portable names', () => {
  it('flags names Windows rejects', () => {
    for (const bad of ['a:b', 'q?', 'x*', 'trail.', 'trail ', 'CON', 'nul.png', 'com1.txt', 'a\\b']) {
      assert.ok(segmentProblem(bad), bad);
    }
    for (const ok of ['hh_room_bar', 'login_a_1.png', 'Habbo Origins', 'console.ls', 'ünïcode']) {
      assert.equal(segmentProblem(ok), null, ok);
    }
  });

  it('flags paths that collide when case is ignored', () => {
    assert.deepEqual(portabilityProblems(['c/bitmaps/A.png', 'c/bitmaps/b.png']), []);
    assert.equal(portabilityProblems(['c/bitmaps/A.png', 'c/bitmaps/a.png']).length, 1);
  });

  it('keeps script file names off Windows device names', () => {
    const files = scriptFiles([{ key: 'k', name: 'con', type: 'movie', movie: 'm', properties: [], globals: [], handlers: [] }]);
    assert.deepEqual([...files.keys()], ['m/_con.ls']);
  });
});

describe('steam libraries', () => {
  it('reads library paths from libraryfolders.vdf, Windows escapes included', () => {
    const vdf = `"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t}\n` +
                `\t"1"\n\t{\n\t\t"path"\t\t"/mnt/games/SteamLibrary"\n\t}\n}\n`;
    assert.deepEqual(parseLibraryFolders(vdf), ['C:\\Program Files (x86)\\Steam', '/mnt/games/SteamLibrary']);
  });

  it('reads the install folder from an app manifest, refusing anything but a plain name', () => {
    assert.equal(parseInstallDir('"AppState"\n{\n\t"installdir"\t\t"Habbo Hotel Origins"\n}\n'), 'Habbo Hotel Origins');
    for (const bad of ['"installdir" ".."', '"installdir" "../x"', '"installdir" "a\\\\b"', '"installdir" ""', '"name" "x"']) {
      assert.equal(parseInstallDir(bad), null, bad);
    }
  });

  it('finds a client in a subfolder of the folder the manifest names, and by known name without one', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'unbobba-steam-'));
    try {
      const common = path.join(root, 'steamapps', 'common');
      const renamed = path.join(common, 'Renamed Origins', 'habbo-origins-windows-x86_64');
      const known = path.join(common, 'Habbo Hotel Origins', 'habbo-origins-windows-x86_64');
      for (const dir of [renamed, known]) {
        await mkdir(dir, { recursive: true });
        await writeFile(path.join(dir, 'habbo_client.exe'), 'MZ');
      }
      assert.deepEqual(await findClients(await steamGameFolders([root])), [known]);
      await writeFile(path.join(root, 'steamapps', 'appmanifest_3809900.acf'), '"AppState" { "installdir" "Renamed Origins" }');
      assert.deepEqual(await findClients(await steamGameFolders([root])), [renamed, known]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});

describe('mirror zips', () => {
  it('extracts nested folders and refuses entries outside the target', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'unbobba-zip-'));
    try {
      const n = await unzipInto(zipSync({ 'Habbo Origins/habbo_client.exe': strToU8('MZ'), 'Habbo Origins/client-data/x.txt': strToU8('x') }), dir);
      assert.equal(n, 2);
      assert.equal(await readFile(path.join(dir, 'Habbo Origins', 'habbo_client.exe'), 'utf8'), 'MZ');
      await assert.rejects(unzipInto(zipSync({ '../evil.txt': strToU8('no') }), dir), /outside/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
