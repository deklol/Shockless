// Decodes every cast and runtime.pack of a client in memory and prints one SHA-256 over all the
// output, plus timing. Run it normally and with UNBOBBA_PORTABLE=1 (the backends
// Electron 32 has) and compare the digests.
//
//   tsx scripts/digest.ts CLIENT_DIR

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import * as path from 'node:path';
import { analyzeClient, castFiles, castMembers, chachaBackend, decodeCast, decodeRuntimePack, keyMaterial, zstdBackend } from '../src/index.js';

const client = process.argv[2];
if (!client) throw new Error('usage: digest.ts CLIENT_DIR');
const t0 = Date.now();
const km = keyMaterial(await analyzeClient(client));
const t1 = Date.now();
const h = createHash('sha256');
let members = 0, bytes = 0;
for (const f of await castFiles(client)) {
  for (const m of castMembers(decodeCast(await readFile(f), km))) {
    h.update(m.id).update(m.bytes);
    members++;
    bytes += m.bytes.length;
  }
}
for (const [n, b] of decodeRuntimePack(await readFile(path.join(client, 'runtime.pack')), km.keys)) h.update(n).update(b);
console.log(`${chachaBackend}/${zstdBackend}: ${members} members, ${(bytes / 1e6).toFixed(0)} MB, ` +
            `keys ${((t1 - t0) / 1000).toFixed(1)}s, decode ${((Date.now() - t1) / 1000).toFixed(1)}s, sha256 ${h.digest('hex')}`);
