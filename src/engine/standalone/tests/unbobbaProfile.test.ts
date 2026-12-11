import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PROFILE_RUNTIME_DATA_SCHEMA_VERSION, type RuntimeProfile } from "../src/common/types.js";
import { unbobbaProfileStaleness } from "../src/main/unbobbaProfile.js";

describe("unbobba profile staleness", () => {
  it("matches until the store revision is re-imported or the exe changes", () => {
    const home = join(tmpdir(), `hoe-unbobba-${process.pid}-${Date.now()}`);
    const manifest = {
      format: "unbobba-client",
      version: 1,
      game: "origins",
      revision: "origins-prod-46",
      build: "origins-prod-46",
      exeSha256: "aa",
      steamBuild: null,
      importedAt: "2026-10-01T00:00:00.000Z",
      unbobbaVersion: "0.2.0",
      entryMovies: [],
    };
    const write = (doc: object) => {
      mkdirSync(join(home, "client", "origins", "origins-prod-46"), { recursive: true });
      writeFileSync(join(home, "client", "origins", "origins-prod-46", "unbobba.json"), JSON.stringify(doc));
    };
    const profile = {
      runtimeDataSchemaVersion: PROFILE_RUNTIME_DATA_SCHEMA_VERSION,
      unbobba: {
        revision: "origins-prod-46",
        build: "origins-prod-46",
        exeSha256: "aa",
        unbobbaVersion: "0.2.0",
        importedAt: manifest.importedAt,
        store: "",
        entryMovie: { name: "habbo" },
      },
    } as unknown as RuntimeProfile;

    assert.equal(unbobbaProfileStaleness(profile, home), null, "a missing revision is readiness's problem, not staleness");
    write(manifest);
    assert.equal(unbobbaProfileStaleness(profile, home), null);
    assert.equal(unbobbaProfileStaleness({ ...profile, unbobba: undefined } as RuntimeProfile, home), null);

    write({ ...manifest, importedAt: "2026-10-02T00:00:00.000Z", unbobbaVersion: "0.3.0" });
    assert.match(unbobbaProfileStaleness(profile, home) ?? "", /re-imported origins-prod-46 .*0\.2\.0 -> 0\.3\.0/);
    write({ ...manifest, exeSha256: "bb" });
    assert.match(unbobbaProfileStaleness(profile, home) ?? "", /different client exe/);
    write(manifest);
    assert.match(unbobbaProfileStaleness({ ...profile, runtimeDataSchemaVersion: 0 } as RuntimeProfile, home) ?? "", /schema/);

    // `unbobba furni pull` after the profile was built: rebuild to pick the furniture up.
    mkdirSync(join(home, "furniture", "origins"), { recursive: true });
    const furniture = (bundles: object) =>
      writeFileSync(
        join(home, "furniture", "origins", "furniture.json"),
        JSON.stringify({ format: "unbobba-furniture", version: 1, game: "origins", indexFetchedAt: null, classes: {}, bundles }),
      );
    furniture({ chair: { revision: 6, sha256: "aa", cast: "hh_furni_xx_chair", members: 3 } });
    assert.match(unbobbaProfileStaleness(profile, home) ?? "", /furniture changed/);
    const stamped = (stamp: string | null) =>
      ({ ...profile, unbobba: { ...profile.unbobba!, furniture: { casts: "", bundles: 1, indexFetchedAt: null, stamp } } }) as RuntimeProfile;
    furniture({ chair: { revision: 7, sha256: "bb", cast: "hh_furni_xx_chair", members: 3 } });
    assert.match(unbobbaProfileStaleness(stamped("old"), home) ?? "", /furniture changed/);
    rmSync(join(home, "furniture"), { recursive: true, force: true });
    assert.match(unbobbaProfileStaleness(stamped("old"), home) ?? "", /furniture store is gone/);
    assert.equal(unbobbaProfileStaleness(stamped(null), home), null);

    rmSync(home, { recursive: true, force: true });
  });
});
