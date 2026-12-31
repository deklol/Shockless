import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { resourcePath } from "./profilePaths.js";
import { readUnbobbaFurniture, unbobbaFurnitureRoot, unbobbaHome } from "./unbobbaClient.js";

type Progress = (done: number, total: number) => void;
type Pull = (options: {
  home: string;
  all: true;
  onProgress: (event: { done: number; total: number }) => void;
}) => Promise<{ failed: Record<string, string> }>;

export function furnitureNeedsPull(home = unbobbaHome()): boolean {
  const store = readUnbobbaFurniture(home);
  if (!store) return true;
  const index = join(unbobbaFurnitureRoot(home), "furniture-index.json");
  // An interrupted pull writes a partial manifest, but the cached index lists every bundle.
  const decoded = store.manifest.bundles;
  if (!Object.keys(decoded).length) return true;
  if (existsSync(index)) {
    try {
      const expected: Record<string, { sha256: string }> = JSON.parse(readFileSync(index, "utf8")).bundles;
      if (Object.entries(expected).some(([key, bundle]) => !decoded[key] || decoded[key].sha256 !== bundle.sha256)) return true;
    } catch {
      return true;
    }
  } else if (Object.values(store.manifest.classes).some(key => !Object.hasOwn(decoded, key))) return true;
  if (!existsSync(store.casts)) return true;
  const dirs = new Set(readdirSync(store.casts));
  return Object.keys(decoded).some(key => !dirs.has(`hh_furni_xx_${key}`));
}

async function bundledPull(options: Parameters<Pull>[0]) {
  const file = resourcePath("compiler", "unbobba-furniture.mjs");
  if (!existsSync(file)) throw new Error("This build lacks the furniture downloader. Rebuild it with npm run build:furniture.");
  const api = await import(pathToFileURL(file).href) as { pullFurniture: Pull };
  return api.pullFurniture(options);
}

export async function ensureFurniture(progress: Progress, home = unbobbaHome(), pull: Pull = bundledPull): Promise<void> {
  if (!furnitureNeedsPull(home)) return;
  progress(0, 0);
  const result = await pull({
    home, all: true,
    onProgress: ({ done, total }) => {
      if (done % 25 === 0 || done === total) progress(done, total);
    },
  });
  const failures = Object.entries(result.failed);
  if (failures.length) throw new Error(`${failures.length} furniture downloads failed. ${failures[0]!.join(": ")}`);
}
