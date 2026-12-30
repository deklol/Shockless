import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);

// ../../../../unbobba/src/furniture.ts
import { createHash as createHash2 } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir as mkdir2, readFile as readFile2, readdir, writeFile as writeFile2 } from "node:fs/promises";
import * as path3 from "node:path";

// ../../../../unbobba/src/crypto.ts
import { createCipheriv, createHash, createHmac, getCiphers } from "node:crypto";
if (new Uint8Array(new Uint32Array([1]).buffer)[0] !== 1) {
  throw new Error("unbobba assumes a little-endian host");
}
var PORTABLE = process.env.UNBOBBA_PORTABLE === "1";
var NATIVE_CHACHA = !PORTABLE && getCiphers().includes("chacha20");
function xor(a, b) {
  const n = Math.min(a.length, b.length);
  const out = Buffer.allocUnsafe(n);
  for (let i = 0; i < n; i++) out[i] = a[i] ^ b[i];
  return out;
}
function cb1Keystream(passphrase, nonce, start, n) {
  if (n <= 0) return Buffer.alloc(0);
  const first = Math.floor(start / 32), last = Math.floor((start + n - 1) / 32);
  const msg = Buffer.alloc(passphrase.length + nonce.length + 8);
  Buffer.from(passphrase).copy(msg, 0);
  Buffer.from(nonce).copy(msg, passphrase.length);
  const at = passphrase.length + nonce.length;
  const ks = Buffer.allocUnsafe((last - first + 1) * 32);
  for (let i = first; i <= last; i++) {
    msg.writeBigUInt64BE(BigInt(i), at);
    createHash("sha256").update(msg).digest().copy(ks, (i - first) * 32);
  }
  const from = start - first * 32;
  return ks.subarray(from, from + n);
}

// ../../../../unbobba/src/formats.ts
var CB1_MAGIC = "HABBOCB1";
var ZSTD_MAGIC = Buffer.from([40, 181, 47, 253]);
var PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
function readCb1Header(raw) {
  const buf = Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength);
  if (buf.toString("latin1", 0, 8) !== CB1_MAGIC) throw new Error("not a HABBOCB1 cast");
  const hl = buf.readUInt32BE(8);
  return { headerLength: hl, table: JSON.parse(buf.toString("utf8", 12, 12 + hl)) };
}
function decodeCastCb1(raw, passphrase) {
  const { headerLength, table } = readCb1Header(raw);
  const enc = raw.subarray(12 + headerLength);
  const ks = cb1Keystream(Buffer.from(passphrase), Buffer.from(table.nonce, "hex"), 0, enc.length);
  return { format: "HABBOCB1", table, data: xor(enc, ks) };
}
var MEMBER_EXT = {
  png: ".png",
  ink8: ".ink8.png",
  ink36: ".ink36.png",
  text: ".txt",
  idx: ".idx",
  ls: ".ls"
  // Lingo source, in HABBOCB1 casts
};
function castMembers(cast) {
  let end = 0;
  const out = [];
  for (const a of cast.table.assets) {
    const parts = a.id.split("/");
    let path4;
    if (parts.length === 3) {
      path4 = `${parts[1]}/${parts[2]}.mask`;
    } else {
      const file = parts[parts.length - 1];
      const ext = MEMBER_EXT[file] ?? "." + file;
      path4 = [...parts.slice(1, -2), parts[parts.length - 2] + ext].join("/");
    }
    out.push({ id: a.id, path: path4, bytes: cast.data.subarray(a.offset, a.offset + a.length) });
    end = Math.max(end, a.offset + a.length);
  }
  if (end !== cast.data.length) throw new Error(`assets cover ${end} of ${cast.data.length} data bytes`);
  return out;
}

// ../../../../unbobba/src/extract.ts
import { mkdir, readFile, writeFile } from "node:fs/promises";
import * as path from "node:path";

// ../../../../unbobba/src/portable.ts
var ILLEGAL = /[<>:"|?*\\\x00-\x1f]/;
var DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;
function segmentProblem(name) {
  if (!name) return "empty name";
  if (ILLEGAL.test(name)) return "character not allowed on Windows";
  if (/[. ]$/.test(name)) return "ends in a dot or space (Windows drops it)";
  if (DEVICE.test(name)) return "Windows device name";
  if (Buffer.byteLength(name) > 255) return "longer than 255 bytes";
  return null;
}
function portabilityProblems(paths) {
  const out = [];
  const seen = /* @__PURE__ */ new Map();
  for (const p of paths) {
    for (const seg of p.split("/")) {
      const why = segmentProblem(seg);
      if (why) out.push(`${p}: ${why}`);
    }
    const k = p.toLowerCase();
    const prev = seen.get(k);
    if (prev !== void 0 && prev !== p) out.push(`${p}: same name as ${prev} on case-insensitive filesystems`);
    else if (prev === p) out.push(`${p}: written twice`);
    seen.set(k, p);
  }
  return out;
}

// ../../../../unbobba/src/extract.ts
async function writeCast(castPath, cast, outDir, problems) {
  const name = path.basename(castPath).replace(/\.[^.]*$/, "");
  const castDir = path.join(outDir, name);
  const members = castMembers(cast);
  const bad = portabilityProblems([name, ...members.map((m) => `${name}/${m.path}`)]);
  if (bad.length) problems?.(bad);
  await mkdir(castDir, { recursive: true });
  await writeFile(path.join(castDir, "_table.json"), JSON.stringify(cast.table, null, 1), "utf8");
  for (const m of members) {
    const dest = path.join(castDir, ...m.path.split("/"));
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, m.bytes);
  }
  return members.length;
}

// ../../../../unbobba/src/store.ts
import { homedir } from "node:os";
import * as path2 from "node:path";
var GAME = "origins";
function unbobbaHome() {
  return process.env.UNBOBBA_HOME || path2.join(homedir(), ".unbobba");
}
function clientsRoot(home = unbobbaHome()) {
  return path2.join(home, "client", GAME);
}

// ../../../../unbobba/src/version.ts
var UNBOBBA_VERSION = "0.2.0";

// ../../../../unbobba/src/furniture.ts
var FURNITURE_BASE = process.env.UNBOBBA_FURNITURE_BASE || "https://images.habbo.com/habbo-origins/keystone/";
var FURNITURE_INDEX = "furniture-index.json";
var FURNITURE_MANIFEST = "furniture.json";
var INDEX_FORMAT = "habbo-furniture-content-index";
var PNG = Buffer.from([137, 80, 78, 71]);
function furnitureRoot(home = unbobbaHome()) {
  return path3.join(home, "furniture", GAME);
}
function checkBundle(key, b) {
  if (!/^[a-z0-9][a-z0-9._-]*$/.test(key) || key.includes("..")) throw new Error(`unsafe bundle key ${JSON.stringify(key)}`);
  const want = `furniture/${key}/${b.revision}-${b.sha256.slice(0, 12)}.hcb`;
  if (b.path !== want) throw new Error(`bundle ${key}: path ${b.path} isn't ${want}`);
  if (!/^[0-9a-f]{64}$/.test(b.sha256) || !(b.byteLength > 0)) throw new Error(`bundle ${key}: bad sha256 or byteLength`);
}
function parseFurnitureIndex(text) {
  const doc = JSON.parse(text);
  if (doc.format !== INDEX_FORMAT || doc.version !== 1) throw new Error(`not a ${INDEX_FORMAT} v1 (${doc.format} v${doc.version})`);
  for (const [k, b] of Object.entries(doc.bundles)) checkBundle(k, b);
  for (const [c, k] of Object.entries(doc.classes)) {
    if (!doc.bundles[k]) throw new Error(`class ${c} references absent bundle ${k}`);
  }
  return doc;
}
async function furnitureIndex(opts = {}) {
  const file = path3.join(furnitureRoot(opts.home), FURNITURE_INDEX);
  if (!opts.offline) {
    const res = await fetch(new URL(FURNITURE_INDEX, FURNITURE_BASE));
    if (!res.ok) throw new Error(`${FURNITURE_INDEX}: HTTP ${res.status}`);
    const text = await res.text();
    const index = parseFurnitureIndex(text);
    await mkdir2(path3.dirname(file), { recursive: true });
    await writeFile2(file, text, "utf8");
    return { index, fetchedAt: (/* @__PURE__ */ new Date()).toISOString() };
  }
  if (!existsSync(file)) throw new Error(`no ${FURNITURE_INDEX} yet; run without --offline first`);
  return { index: parseFurnitureIndex(await readFile2(file, "utf8")), fetchedAt: null };
}
async function furniturePassphrases(home = unbobbaHome()) {
  const out = /* @__PURE__ */ new Set();
  if (process.env.UNBOBBA_CB1_PASSPHRASE) out.add(process.env.UNBOBBA_CB1_PASSPHRASE);
  let names = [];
  try {
    names = await readdir(clientsRoot(home));
  } catch {
    return [...out];
  }
  for (const name of names) {
    try {
      const keys = JSON.parse(await readFile2(path3.join(clientsRoot(home), name, "keys.json"), "utf8"));
      if (keys.cb1?.passphrase) out.add(keys.cb1.passphrase);
      for (const e of Object.values(keys.keys ?? {})) if (e.passphrase) out.add(e.passphrase);
    } catch {
    }
  }
  return [...out];
}
function decodeFurnitureBundle(raw, passphrases) {
  for (const pp of passphrases) {
    let cast;
    try {
      cast = decodeCastCb1(raw, pp);
      const pngs = castMembers(cast).filter((m) => m.path.endsWith(".png"));
      if (pngs.length && pngs.every((m) => Buffer.from(m.bytes.subarray(0, 4)).equals(PNG))) return cast;
      if (!pngs.length) return cast;
    } catch {
    }
  }
  throw new Error(`no passphrase opens it (tried ${passphrases.length}; import a client first)`);
}
async function readFurnitureManifest(home = unbobbaHome()) {
  try {
    return JSON.parse(await readFile2(path3.join(furnitureRoot(home), FURNITURE_MANIFEST), "utf8"));
  } catch {
    return null;
  }
}
async function pullFurniture(opts = {}) {
  const home = opts.home ?? unbobbaHome();
  const root = furnitureRoot(home);
  const { index, fetchedAt } = await furnitureIndex({ offline: opts.offline, home });
  const previous = await readFurnitureManifest(home);
  const manifest = {
    format: "unbobba-furniture",
    version: 1,
    game: GAME,
    base: FURNITURE_BASE,
    indexFetchedAt: fetchedAt ?? previous?.indexFetchedAt ?? null,
    unbobbaVersion: UNBOBBA_VERSION,
    classes: index.classes,
    bundles: { ...previous?.bundles ?? {} },
    failed: { ...previous?.failed ?? {} }
  };
  const unknown = [];
  const keys = /* @__PURE__ */ new Set();
  for (const name of opts.all ? Object.keys(index.bundles) : opts.classes ?? []) {
    const key = index.bundles[name] ? name : index.classes[name.toLowerCase()];
    if (key) keys.add(key);
    else unknown.push(name);
  }
  const passphrases = keys.size ? await furniturePassphrases(home) : [];
  const todo = [...keys].sort();
  const pulled = [];
  const cached = [];
  const failed = {};
  let done = 0;
  const saveManifest = async () => {
    await mkdir2(root, { recursive: true });
    await writeFile2(path3.join(root, FURNITURE_MANIFEST), JSON.stringify(manifest, null, 1), "utf8");
  };
  const one = async (key) => {
    const b = index.bundles[key];
    const have = manifest.bundles[key];
    const castDir = path3.join(root, "casts", `hh_furni_xx_${key}`);
    if (!opts.force && have && have.revision === b.revision && have.sha256 === b.sha256 && existsSync(castDir)) {
      cached.push(key);
      opts.onProgress?.({ key, done: ++done, total: todo.length, status: "cached" });
      return;
    }
    try {
      const file = path3.join(root, "bundles", ...b.path.split("/"));
      let raw = existsSync(file) ? await readFile2(file) : null;
      if (!raw || sha256(raw) !== b.sha256) {
        if (opts.offline) throw new Error("not downloaded (offline)");
        const res = await fetch(new URL(b.path, FURNITURE_BASE));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        raw = Buffer.from(await res.arrayBuffer());
        if (raw.length !== b.byteLength || sha256(raw) !== b.sha256) throw new Error("length or SHA-256 mismatch");
        await mkdir2(path3.dirname(file), { recursive: true });
        await writeFile2(file, raw);
      }
      const cast = decodeFurnitureBundle(raw, passphrases);
      const inner = cast.table.bundle?.cast?.key;
      if (inner && inner !== `hh_furni_xx_${key}`) throw new Error(`inner cast key ${inner} isn't hh_furni_xx_${key}`);
      const members = await writeCast(`hh_furni_xx_${key}.hcb`, cast, path3.join(root, "casts"));
      manifest.bundles[key] = { revision: b.revision, sha256: b.sha256, cast: `hh_furni_xx_${key}`, members, decodedAt: (/* @__PURE__ */ new Date()).toISOString() };
      delete manifest.failed[key];
      pulled.push(key);
      opts.onProgress?.({ key, done: ++done, total: todo.length, status: "decoded" });
      if (pulled.length % 100 === 0) await saveManifest();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      failed[key] = manifest.failed[key] = msg;
      opts.onProgress?.({ key, done: ++done, total: todo.length, status: "failed", error: msg });
    }
  };
  const queue = [...todo];
  const workers = Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 8, queue.length)) }, async () => {
    for (let key = queue.shift(); key !== void 0; key = queue.shift()) await one(key);
  });
  await Promise.all(workers);
  await saveManifest();
  return { manifest, pulled, cached, failed, unknown };
}
function sha256(b) {
  return createHash2("sha256").update(b).digest("hex");
}
export {
  FURNITURE_BASE,
  FURNITURE_INDEX,
  FURNITURE_MANIFEST,
  decodeFurnitureBundle,
  furnitureIndex,
  furniturePassphrases,
  furnitureRoot,
  parseFurnitureIndex,
  pullFurniture,
  readFurnitureManifest
};
