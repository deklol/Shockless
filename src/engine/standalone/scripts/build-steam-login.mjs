// Bundles shockless-app's Steam bridge into resources/steam for the standalone launcher:
// the manager, the game window's preload, and the helper executables (Windows only).
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const standaloneRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const appRoot = join(standaloneRoot, "..", "..", "shockless-app");
const outDir = join(standaloneRoot, "resources", "steam");
mkdirSync(outDir, { recursive: true });

if (process.platform !== "win32" || !existsSync(join(appRoot, "src", "main", "steam"))) {
  console.log("Steam login skipped: it needs Windows and the shockless-app source.");
  process.exit(0);
}

const helpers = spawnSync(process.execPath, [join(appRoot, "scripts", "build-steam-bridge.mjs")], { stdio: "inherit" });
if (helpers.status !== 0) throw new Error("Steam bridge helpers failed to build.");
for (const name of ["SteamBridge.exe", "SteamBridge64.exe"]) {
  cpSync(join(appRoot, "native", "steam-bridge", "bin", name), join(outDir, name));
}

const common = { bundle: true, platform: "node", target: "node20", external: ["electron"] };
await build({
  ...common,
  stdin: {
    contents: 'export * from "./main/steam/SteamBridgeManager.ts";\nexport * from "./shared/steam.ts";',
    resolveDir: join(appRoot, "src"),
    loader: "ts",
  },
  outfile: join(outDir, "steam-bridge.mjs"),
  format: "esm",
});
await build({
  ...common,
  entryPoints: [join(appRoot, "src", "preload", "steam-guest-preload.cts")],
  outfile: join(outDir, "steam-guest-preload.cjs"),
  format: "cjs",
});
console.log("Steam login bundled.");
