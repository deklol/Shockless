import { readFileSync, existsSync } from "node:fs";
import { join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, Plugin } from "vite";
import { readFromArchives } from "./standalone/src/common/castArchive";

const repoRoot = fileURLToPath(new URL(".", import.meta.url));
const engineConfig = JSON.parse(readFileSync(join(repoRoot, "engine.config.json"), "utf8")) as {
  originsSourceRoot: string;
  originsClientRoot: string;
  runtimeDataRoot: string;
  decodedAssetsRoot: string;
};

/**
 * Serves the read-only donor data trees under /origins-data/ so the browser
 * runtime can fetch manifests, source casts, and decoded bitmaps without
 * copying gigabytes into this repo.
 */
/**
 * SHOCKLESS_PROFILE=<dir> serves a standalone profile directory instead (e.g. one built by
 * tools/unbobba-profile.ts): the roots come from its profile.json paths, resolved against the
 * directory (Unbobba profiles' assets path is absolute, into the Unbobba store).
 */
function profileRoots(): Record<string, string[]> | null {
  const dir = process.env.SHOCKLESS_PROFILE;
  if (!dir) return null;
  const profile = JSON.parse(readFileSync(join(dir, "profile.json"), "utf8")) as {
    versionId: string;
    paths: { client: string; runtimeData: string; assets: string; scripts: string };
  };
  console.log(`origins-data: profile ${profile.versionId} from ${dir} (open with ?profileVersion=${profile.versionId})`);
  return {
    "runtime-data": [resolve(dir, profile.paths.runtimeData)],
    client: [resolve(dir, profile.paths.client)],
    scripts: [resolve(dir, profile.paths.scripts)],
    assets: [resolve(dir, profile.paths.assets)],
    source: [],
  };
}

function originsDataPlugin(): Plugin {
  const profileDir = process.env.SHOCKLESS_PROFILE ? resolve(process.env.SHOCKLESS_PROFILE) : null;
  const roots: Record<string, string[]> = profileRoots() ?? {
    "runtime-data": [join(repoRoot, "generated/runtime-data"), engineConfig.runtimeDataRoot],
    source: [engineConfig.originsSourceRoot],
    client: [engineConfig.originsClientRoot],
    assets: [join(repoRoot, "generated/assets"), engineConfig.decodedAssetsRoot],
  };
  return {
    name: "origins-data",
    configureServer(server) {
      server.middlewares.use("/origins-data", (req, res, next) => {
        const url = decodeURIComponent((req.url ?? "").split("?")[0]!);
        const [, rootKey, ...rest] = url.split("/");
        const candidates = rootKey ? roots[rootKey] : undefined;
        if (!candidates || rest.length === 0) {
          next();
          return;
        }
        const match = candidates
          .map((root) => ({ root, filePath: normalize(join(root, ...rest)) }))
          .find(({ root, filePath }) => filePath.startsWith(normalize(root)) && existsSync(filePath));
        if (!match) {
          // Client packs group their files into archives (standalone/src/common/castArchive.ts).
          const packed = profileDir ? readFromArchives(profileDir, `${rootKey}/${rest.join("/")}`) : null;
          if (packed) {
            res.setHeader("content-type", contentType(url));
            res.end(packed);
            return;
          }
          res.statusCode = 404;
          res.end("not found");
          return;
        }
        const filePath = match.filePath;
        res.setHeader("content-type", contentType(filePath));
        res.end(readFileSync(filePath));
      });
    },
  };
}

function contentType(filePath: string): string {
  if (filePath.endsWith(".json")) return "application/json";
  if (filePath.endsWith(".png")) return "image/png";
  if (filePath.endsWith(".js")) return "text/javascript";
  if (filePath.endsWith(".txt") || filePath.endsWith(".xml")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

function executableScriptManifestPlugin(): Plugin {
  return {
    name: "origins-executable-script-manifest",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "origins-executable-scripts.json",
        source: `${JSON.stringify({ generatedAt: new Date().toISOString(), versions: discoverExecutableScriptVersions() }, null, 2)}\n`,
      });
    },
  };
}

function discoverExecutableScriptVersions(): string[] {
  const versions = new Set<string>();
  if (existsSync(join(repoRoot, "generated", "scripts", "registry.ts"))) {
    versions.add("release306");
  }
  return [...versions].sort(compareReleaseVersions);
}

function compareReleaseVersions(left: string, right: string): number {
  const leftBuild = Number(/^release(\d+)$/i.exec(left)?.[1] ?? 0);
  const rightBuild = Number(/^release(\d+)$/i.exec(right)?.[1] ?? 0);
  if (leftBuild !== rightBuild) return leftBuild - rightBuild;
  return left.localeCompare(right);
}

export default defineConfig({
  plugins: [originsDataPlugin(), executableScriptManifestPlugin()],
  resolve: {
    alias: {
      "@director": join(repoRoot, "src/director"),
    },
  },
  server: {
    port: 5180,
    strictPort: true,
    watch: {
      ignored: [
        "**/.git/**",
        "**/ref/**",
        "**/tmp/**",
        "**/standalone/release/**",
        "**/standalone/dist/**",
        "**/standalone/.vite/**",
      ],
    },
  },
});
