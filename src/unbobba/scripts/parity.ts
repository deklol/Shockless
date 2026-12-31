// Compares two extraction trees (e.g. keystone-keys.py's and this package's), casts and
// runtime-pack. Member and pack files must be byte-identical; _table.json files must parse equal
// (Python and JS format JSON differently). Also checks the Lingo printer against a lingo/ tree:
// lingo-print.py prints whole floats as integers ("0" for a float 0), this printer as "0.0", so
// files differing only in that are counted separately rather than as problems.
//
//   tsx scripts/parity.ts PY_BUILD_DIR TS_BUILD_DIR

import { readdir, readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import * as path from 'node:path';
import { scriptFiles, type KeystoneScripts } from '../src/lingo/print.js';

const [a, b] = process.argv.slice(2);
if (!a || !b) throw new Error('usage: parity.ts PY_BUILD_DIR TS_BUILD_DIR');

async function list(root: string): Promise<string[]> {
  try {
    return (await readdir(root, { recursive: true, withFileTypes: true }))
      .filter((d) => d.isFile() && !d.name.startsWith('.'))        // skips .DS_Store and the like
      .map((d) => path.relative(root, path.join(d.parentPath, d.name)))
      .sort();
  } catch {
    return [];
  }
}

let problems = 0;
const report = (msg: string) => { problems++; if (problems <= 40) console.log('  ' + msg); };

for (const sub of ['casts', 'runtime-pack']) {
  const [fa, fb] = [await list(path.join(a, sub)), await list(path.join(b, sub))];
  const sb = new Set(fb);
  let same = 0;
  for (const f of fa) {
    if (!sb.has(f)) { report(`missing in TS: ${sub}/${f}`); continue; }
    const [x, y] = [await readFile(path.join(a, sub, f)), await readFile(path.join(b, sub, f))];
    const ok = f.endsWith('_table.json')
      ? isDeepStrictEqual(JSON.parse(x.toString('utf8')), JSON.parse(y.toString('utf8')))
      : x.equals(y);
    if (ok) same++; else report(`differs: ${sub}/${f} (${x.length} vs ${y.length} bytes)`);
  }
  for (const f of fb) if (!fa.includes(f)) report(`extra in TS: ${sub}/${f}`);
  console.log(`${sub}: ${same}/${fa.length} files match (${fb.length} in TS tree)`);
}

const scriptsJson = path.join(b, 'runtime-pack', 'scripts.json');
const lingoDir = path.join(a, 'lingo');
const pyLingo = await list(lingoDir);
if (pyLingo.length) {
  const { scripts } = JSON.parse(await readFile(scriptsJson, 'utf8')) as KeystoneScripts;
  const files = scriptFiles(scripts);
  const want = new Map([...files].map(([p, t]) => [p.split('/').join(path.sep).toLowerCase(), t]));
  const wholeFloats = (t: string) => t.replace(/(?<![\w.])(-?\d+)\.0(?![\w])/g, '$1');
  let same = 0, floatsOnly = 0;
  for (const f of pyLingo) {
    const t = want.get(f.toLowerCase());
    const py = await readFile(path.join(lingoDir, f), 'utf8');
    if (t === py) same++;
    else if (t !== undefined && wholeFloats(t) === py) floatsOnly++;
    else report(`lingo differs: ${f}`);
  }
  console.log(`lingo: ${same}/${pyLingo.length} files match, ${floatsOnly} differ only in whole floats (0 vs 0.0); ${files.size} printed`);
}

console.log(problems ? `${problems} problems` : 'all match');
process.exitCode = problems ? 1 : 0;
