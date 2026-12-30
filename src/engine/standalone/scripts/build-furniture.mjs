import { build } from "esbuild";
import { existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const source = resolve(process.env.UNBOBBA_SOURCE || resolve(root, "../../../../unbobba"), "src/furniture.ts");
const outfile = resolve(root, "resources/compiler/unbobba-furniture.mjs");
if (existsSync(source)) {
  // Include the furniture API only. No CLI, installed Node, or sibling repo needed at runtime.
  await build({
    entryPoints: [source], outfile, platform: "node", format: "esm", target: "node20",
    bundle: true, treeShaking: true,
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  });
} else if (!existsSync(outfile)) {
  console.warn("Furniture downloader unavailable. Set UNBOBBA_SOURCE to your Unbobba checkout to bundle it. Existing furniture stores still work.");
}
