import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { ensureFurniture, furnitureNeedsPull } from "../src/main/furnitureSync.js";
import { unbobbaFurnitureRoot } from "../src/main/unbobbaClient.js";

test("first launch pulls all bundles and reports progress, then reuses the store offline", async t => {
  const home = mkdtempSync(join(tmpdir(), "shockless-furni-"));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const root = unbobbaFurnitureRoot(home);
  const progress: number[] = [];
  await ensureFurniture(done => progress.push(done), home, async options => {
    assert.equal(options.home, home);
    assert.equal(options.all, true);
    mkdirSync(join(root, "casts", "hh_furni_xx_sofa"), { recursive: true });
    writeFileSync(join(root, "furniture.json"), JSON.stringify({
      format: "unbobba-furniture", version: 1, game: "origins",
      classes: { sofa_small: "sofa" }, bundles: { sofa: { cast: "hh_furni_xx_sofa", sha256: "abc" } },
    }));
    options.onProgress({ done: 1, total: 1 });
    return { failed: {} };
  });
  assert.deepEqual(progress, [0, 1]);
  await ensureFurniture(() => assert.fail(), home, async () => assert.fail());
  const index = join(root, "furniture-index.json");
  writeFileSync(index, JSON.stringify({ bundles: { sofa: { sha256: "abc" }, lamp: {} } }));
  assert.equal(furnitureNeedsPull(home), true);
  await assert.rejects(ensureFurniture(() => {}, home, async () => ({ failed: { lamp: "offline" } })), /lamp: offline/);
  writeFileSync(index, JSON.stringify({ bundles: { sofa: { sha256: "def" } } }));
  assert.equal(furnitureNeedsPull(home), true);
  writeFileSync(index, JSON.stringify({ bundles: { sofa: { sha256: "abc" } } }));
  assert.equal(furnitureNeedsPull(home), false);
  rmSync(join(root, "casts", "hh_furni_xx_sofa"), { recursive: true });
  assert.equal(furnitureNeedsPull(home), true);
});
