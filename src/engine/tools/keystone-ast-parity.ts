/**
 * Checks that Keystone's script ASTs (runtime.pack scripts.json) generate the same code as
 * parsing the Lingo source with Shockless's own parser. Needs a build that ships both: older
 * Keystone builds (HABBOCB1 casts, e.g. origins-prod-39) include each script's .ls source as
 * casts/<cast>/script/<member>.ls.
 *
 * Usage: npx tsx tools/keystone-ast-parity.ts <extracted build dir> [report.json]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Handler, LingoScript } from "../src/lingo/ast";
import { generateScript } from "../src/lingo/codegen/generate";
import { parseLingoScript } from "../src/lingo/parser";

type KeystoneScriptRecord = {
  key: string;
  name: string | null;
  type: string;
  movie: string;
  memberNumber: number | null;
  properties: string[];
  globals: string[];
  handlers: Handler[];
};

const [buildDir, reportPath] = process.argv.slice(2);
if (!buildDir) throw new Error("usage: keystone-ast-parity.ts <extracted build dir> [report.json]");

const { scripts } = JSON.parse(readFileSync(join(buildDir, "runtime-pack", "scripts.json"), "utf8")) as {
  scripts: KeystoneScriptRecord[];
};

const options = (record: KeystoneScriptRecord) => ({
  scriptName: record.name,
  scriptType: record.type,
  runtimeImport: "/origins-data/scripts/executable/director",
  runtimeImportExtension: ".js",
});
// The first line names the source path, which differs by construction.
const body = (code: string) => code.split("\n").slice(1).join("\n");

let same = 0;
let noSource = 0;
const differ: { key: string; firstDiffLine: number; ast: string; parsed: string }[] = [];
const parseFailures: { key: string; error: string }[] = [];

for (const record of scripts) {
  const file = join(buildDir, "casts", record.movie, "script", `${record.memberNumber}.ls`);
  if (!existsSync(file)) {
    noSource += 1;
    continue;
  }
  const fromAst: LingoScript = {
    path: record.key,
    properties: record.properties ?? [],
    globals: record.globals ?? [],
    handlers: record.handlers ?? [],
  };
  let parsed: LingoScript;
  try {
    parsed = parseLingoScript(readFileSync(file, "utf8").replace(/^﻿/, ""), record.key);
  } catch (error) {
    parseFailures.push({ key: record.key, error: error instanceof Error ? error.message : String(error) });
    continue;
  }
  const a = body(generateScript(fromAst, options(record)).code);
  const b = body(generateScript(parsed, options(record)).code);
  if (a === b) {
    same += 1;
    continue;
  }
  const al = a.split("\n");
  const bl = b.split("\n");
  const i = al.findIndex((line, n) => line !== bl[n]);
  differ.push({ key: record.key, firstDiffLine: i + 2, ast: al[i] ?? "<end>", parsed: bl[i] ?? "<end>" });
}

const compared = same + differ.length;
console.log(
  `${scripts.length} scripts: ${compared} with source compared, ${same} identical, ${differ.length} differ, ` +
    `${parseFailures.length} source parse failures, ${noSource} without source`,
);
for (const d of differ.slice(0, 15)) {
  console.log(`  ${d.key} line ${d.firstDiffLine}\n    ast:    ${d.ast.trim()}\n    parsed: ${d.parsed.trim()}`);
}
for (const f of parseFailures.slice(0, 10)) console.log(`  PARSE FAIL ${f.key}: ${f.error}`);
if (reportPath) {
  writeFileSync(reportPath, `${JSON.stringify({ buildDir, total: scripts.length, same, noSource, differ, parseFailures }, null, 2)}\n`);
  console.log(`wrote ${reportPath}`);
}
process.exitCode = differ.length || parseFailures.length ? 1 : 0;
