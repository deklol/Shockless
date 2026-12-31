import { syncClientPack } from "../main/clientPack.js";
import { portableClientsRoot } from "../main/profilePaths.js";

// Downloads the client pack a hotel announces into the clients folder, as the launcher does:
//   npm run pack:sync -- --client-url http://127.0.0.1:40080/client.json [--clients-root <path>]
const args = parseArgs(process.argv.slice(2));
const clientUrl = args["client-url"];
if (!clientUrl) throw new Error("Usage: npm run pack:sync -- --client-url <hotel client.json> [--clients-root <path>]");
const clientsRoot = args["clients-root"] ?? portableClientsRoot();

const started = Date.now();
let lastLine = 0;
const result = await syncClientPack(clientUrl, clientsRoot, (p) => {
  if (p.phase !== "files" || Date.now() - lastLine > 1000) {
    lastLine = Date.now();
    const files = p.filesTotal ? ` ${p.filesDone}/${p.filesTotal} files` : "";
    const bytes = p.bytesToDownload ? ` ${((p.bytesDownloaded ?? 0) / 1e6).toFixed(1)}/${(p.bytesToDownload / 1e6).toFixed(1)} MB` : "";
    console.log(`${p.phase}${p.versionId ? ` ${p.versionId}` : ""}${files}${bytes}`);
  }
});
console.log(
  `${result.updated ? "synced" : "up to date"} ${result.versionId} -> ${result.profileRoot} in ${((Date.now() - started) / 1000).toFixed(1)}s: ` +
    `${result.filesDownloaded} downloaded (${(result.bytesDownloaded / 1e6).toFixed(1)} MB), ${result.filesReused} reused`,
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
