// Usage: unbobba-import.mjs [CLIENT_FOLDER]
// Decodes that client, or the Steam install of Origins, into the Unbobba store and selects it. Runs as a child
// process (decoding takes about a minute) and prints one JSON object per line:
//   {type:"progress", message, percent}, then {type:"done", revision, reused, failed} or {type:"error", message}
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import {
  findClients, importClient, listRevisions, readSelected, revisionDir, selectClient, steamGameFolders, UNBOBBA_VERSION,
} from "unbobba";

const send = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
const exeOf = (client) => join(client, "habbo_client.exe");

async function newestClient(clients) {
  const dated = await Promise.all(clients.map(async (client) => ({ client, at: (await stat(exeOf(client))).mtimeMs })));
  return dated.sort((a, b) => b.at - a.at)[0]?.client;
}

/** The complete revision already decoded from this exact exe by this Unbobba version, if any. */
async function decodedRevision(client) {
  const exeSha256 = createHash("sha256").update(await readFile(exeOf(client))).digest("hex");
  return (await listRevisions()).find((m) =>
    m.exeSha256 === exeSha256 && m.unbobbaVersion === UNBOBBA_VERSION && !Object.keys(m.failed).length &&
    [m.layout.scripts, m.layout.casts, m.layout.client].every((rel) => existsSync(join(revisionDir(m.revision), rel))));
}

try {
  send({ type: "progress", message: "Looking for Habbo Origins in your Steam libraries", percent: 1 });
  const given = process.argv[2];
  const client = await newestClient(await findClients(given ? [given] : await steamGameFolders()));
  if (!client && given) throw new Error(`No habbo_client.exe under ${given}`);
  if (!client) throw new Error("Habbo Origins was not found in any Steam library on this PC. Install it in Steam, then try again.");

  const existing = await decodedRevision(client);
  if (existing) {
    // Keep the entry movie chosen for this revision; decoding it again would only rebuild its profiles.
    if ((await readSelected())?.revision !== existing.revision) await selectClient(existing.revision);
    send({ type: "done", revision: existing.revision, reused: true, failed: {} });
  } else {
    let last = 0;
    const { manifest } = await importClient(client, {
      select: true,
      onProgress: (p) => {
        if (p.stage !== "cast") return send({ type: "progress", message: `Decoding Steam client: ${p.stage}`, percent: Math.max(2, last) });
        const percent = 2 + Math.round((90 * (p.index + 1)) / p.total);
        if (percent === last) return;
        last = percent;
        send({ type: "progress", message: `Decoding Steam client (${p.index + 1}/${p.total}) ${basename(p.file)}`, percent });
      },
    });
    send({ type: "done", revision: manifest.revision, reused: false, failed: manifest.failed });
  }
} catch (error) {
  send({ type: "error", message: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
}
