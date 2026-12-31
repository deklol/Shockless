import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { PROFILE_RUNTIME_DATA_SCHEMA_VERSION, type RuntimeProfile } from "../src/common/types.js";
import { furnitureTables, unbobbaProfileStaleness } from "../src/main/unbobbaProfile.js";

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
        importerVersion: 3,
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
    assert.match(unbobbaProfileStaleness({ ...profile, unbobba: { ...profile.unbobba!, importerVersion: 1 } }, home) ?? "", /importer changed/);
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

it("combines furniture aliases per cast and retains new and shadowed bundles", t => {
  const root = join(tmpdir(), `shockless-casts-${process.pid}-${Date.now()}`);
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "client-data"), { recursive: true });
  const furniCasts = {
    hh_furni_armas: { classes: { bench: {}, chair: {} } },
    hh_farming: { classes: { pot: {} } },
  };
  writeFileSync(join(root, "client-data", "cast-index.json"), JSON.stringify({ furniCasts }));
  const bundles = Object.fromEntries(["bench", "chair", "pot", "new"].map(key => {
    const cast = "hh_furni_xx_" + key;
    const dir = join(root, cast);
    mkdirSync(join(dir, "text"), { recursive: true });
    const fields = [{ id: 4, name: "memberalias.index", type: "text" }];
    writeFileSync(join(dir, "_table.json"), JSON.stringify({ bundle: { members: { fields } } }));
    writeFileSync(join(dir, "text", "4.txt"), `${key}_2=${key}_0*\r`);
    return [key, { cast, revision: 1, sha256: key, members: 1 }];
  }));
  const manifest = { format: "unbobba-furniture" as const, version: 1 as const, game: "origins", indexFetchedAt: null, classes: {}, bundles };
  const result = furnitureTables(root, { manifest, casts: root }, new Set(["hh_farming"]));
  assert.equal(result.bundles, 4);
  assert.equal(result.tables.has("hh_farming"), false);
  const aliases = (cast: string) => result.tables.get(cast)?.bundle.members.fields?.map(f => f.text);
  assert.deepEqual(aliases("hh_furni_armas"), ["bench_2=bench_0*\rchair_2=chair_0*"]);
  assert.deepEqual(aliases("hh_furni_keystone"), ["new_2=new_0*\rpot_2=pot_0*"]);
});
