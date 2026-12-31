import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { importSteamClient } from "../src/main/unbobbaImport.js";

async function withWorker(source: string, run: (file: string) => Promise<void>) {
  const dir = mkdtempSync(join(tmpdir(), "unbobba-import-"));
  try {
    const file = join(dir, "worker.mjs");
    writeFileSync(file, source);
    await run(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

it("relays progress and returns the revision the Steam importer decoded", () =>
  withWorker(
    `console.log(JSON.stringify({ type: "progress", message: "Decoding", percent: 40 }));
     console.log(JSON.stringify({ type: "done", revision: "origins-prod-1", reused: false, failed: {} }));`,
    async (file) => {
      const seen: [string, number][] = [];
      const result = await importSteamClient((message, percent) => seen.push([message, percent]), { worker: file });
      assert.deepEqual(seen, [["Decoding", 40]]);
      assert.deepEqual(result, { revision: "origins-prod-1", reused: false, failed: {} });
    },
  ));

it("reports why the Steam import failed, including a crash", async () => {
  await withWorker(`console.log(JSON.stringify({ type: "error", message: "not in Steam" })); process.exitCode = 1;`, (file) =>
    assert.rejects(importSteamClient(() => {}, { worker: file }), /^Error: not in Steam$/));
  await withWorker(`throw new Error("boom")`, (file) => assert.rejects(importSteamClient(() => {}, { worker: file }), /boom/));
});
