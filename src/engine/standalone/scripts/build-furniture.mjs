// Bundles the parts of Unbobba (src/unbobba) Shockless uses, so a packaged build needs no CLI,
// installed Node or Unbobba checkout:
//   unbobba-furniture.mjs  the furniture downloader, imported by furnitureSync.ts
//   unbobba-import.mjs     the Steam client importer, run as a child process by unbobbaImport.ts
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const unbobba = resolve(process.env.UNBOBBA_SOURCE || resolve(root, "../../unbobba"), "src");
if (!existsSync(resolve(unbobba, "index.ts"))) throw new Error(`Unbobba source not found: ${unbobba}`);

const bundle = (entry, name) => build({
  entryPoints: [entry], outfile: resolve(root, "resources/compiler", name),
  platform: "node", format: "esm", target: "node20", bundle: true, treeShaking: true,
  alias: { unbobba: resolve(unbobba, "index.ts") },
  // Unbobba's two dependencies (fflate, fzstd) come from this package, so src/unbobba needs no install.
  nodePaths: [resolve(root, "node_modules")],
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});

await bundle(resolve(unbobba, "furniture.ts"), "unbobba-furniture.mjs");
await bundle(resolve(root, "scripts/unbobba-import.mjs"), "unbobba-import.mjs");
