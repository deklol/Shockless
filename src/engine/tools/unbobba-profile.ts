/**
 * Builds a Shockless profile from an Unbobba store revision (dev CLI; the standalone app calls
 * the same builder, standalone/src/main/unbobbaProfile.ts, with its bundled compiler):
 *
 *   npx tsx tools/unbobba-profile.ts --out DIR [--unbobba REVISION] [--entry-movie habbo|habbo-xl]
 *
 * Without --unbobba it uses ~/.unbobba/client/origins/selected-client.json. Serve the result in
 * dev with SHOCKLESS_PROFILE=DIR npx vite, and open ?profileVersion=<revision>-<entryMovie>.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildUnbobbaProfile } from "../standalone/src/main/unbobbaProfile";

const engineRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = parseArgs(process.argv.slice(2));
if (!args.out) throw new Error("Missing --out DIR");
const require = createRequire(import.meta.url);

const result = await buildUnbobbaProfile({
  revision: args.unbobba && args.unbobba !== "1" ? args.unbobba : null,
  entryMovie: args["entry-movie"] ?? null,
  profileRoot: resolve(args.out),
  compileScripts: async (compilerArgs) => {
    const run = spawnSync(
      process.execPath,
      [require.resolve("tsx/cli"), join(engineRoot, "tools", "profile-script-compiler.ts"), ...compilerArgs],
      { stdio: "inherit" },
    );
    if (run.status !== 0) throw new Error(`profile-script-compiler failed (exit ${run.status})`);
  },
});
const c = result.counts;
console.log(
  `profile ${result.profile.versionId} -> ${result.profileRoot}: ${c.castLibs} castLibs, ${c.externalCasts} external casts, ` +
    `${c.textFields} text fields, ${c.bitmaps} bitmaps, ${c.palettes} palettes, ${c.scripts} scripts` +
    (c.bitmapsWithUnknownPalette ? `, ${c.bitmapsWithUnknownPalette} bitmaps name an unknown palette` : ""),
);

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
