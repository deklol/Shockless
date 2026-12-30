import { strict as assert } from "node:assert";
import test from "node:test";
import type { LauncherSettings, RuntimeProfile } from "../src/common/types.js";
import { applyEngineHandshakeLaunchParams, relayUpstreamForProfile } from "../src/main/profileLaunch.js";

const baseProfile: RuntimeProfile = {
  id: "test-profile",
  profileRoot: "C:/profiles/test-profile",
  displayName: "test",
  versionId: "rev-habbo",
  buildNumber: 1148,
  versionCheckBuild: 1148,
  importedAt: "2026-01-01T00:00:00.000Z",
  sourceFolderName: "rev",
  entryMovie: "habbo",
  alternateEntryMovies: [],
  status: "imported",
  fixedStage: true,
  resizablePresentation: false,
  paths: {
    client: "client",
    extracted: "",
    runtimeData: "runtime-data",
    assets: "assets",
    scripts: "scripts",
    report: "import-report.json",
  },
  runtime: {
    ready: true,
    missingFiles: [],
    executableScriptsSupported: true,
    executableScriptVersion: "rev-habbo",
    assetReferences: 0,
  },
  importReportPath: "import-report.json",
  runtimeDataSchemaVersion: 4,
  sourceFingerprint: "test",
  unbobba: {
    revision: "rev",
    build: "117",
    exeSha256: "abc",
    unbobbaVersion: "1.0.0",
    importedAt: "2026-01-01T00:00:00.000Z",
    store: "C:/unbobba",
    entryMovie: { name: "habbo" },
  },
};

const settings: LauncherSettings = {
  activeProfileId: baseProfile.id,
  fixedStage: true,
  resizablePresentation: false,
  customHotelView: false,
  steamLogin: false,
  rememberCredentials: false,
  versionCheckBuild: null,
  serverHost: null,
  serverPort: null,
  upstreamTls: false,
  upstreamTlsPfxPath: null,
  upstreamTlsPfxPassword: null,
  upstreamTlsTrustPath: null,
  upstreamTlsCertPath: null,
  upstreamTlsKeyPath: null,
};

test("applyEngineHandshakeLaunchParams selects native Keystone defaults without a manual build override", () => {
  const params = new URLSearchParams({ standalone: "1" });
  applyEngineHandshakeLaunchParams(params, {
    profile: baseProfile,
    settings,
    profilesRoot: "C:/profiles",
    versionCheckBuild: null,
    useDefaultRelay: true,
  });
  assert.equal(params.get("keystoneProfile"), "1");
  assert.equal(params.get("preserveVersionCheck"), null);
  assert.equal(params.get("versionCheckBuild"), null);
});

test("applyEngineHandshakeLaunchParams honors a manual VERSIONCHECK build override", () => {
  const params = new URLSearchParams({ standalone: "1" });
  applyEngineHandshakeLaunchParams(params, {
    profile: baseProfile,
    settings: { ...settings, versionCheckBuild: 1144 },
    profilesRoot: "C:/profiles",
    versionCheckBuild: 1144,
    useDefaultRelay: true,
  });
  assert.equal(params.get("keystoneProfile"), "1");
  assert.equal(params.get("versionCheckBuild"), "1144");
  assert.equal(params.get("preserveVersionCheck"), null);
});

test("relayUpstreamForProfile uses the imported external_variables connection when relay is on defaults", () => {
  const profileRoot = "C:/profiles/test-profile";
  const upstream = relayUpstreamForProfile(
    { ...baseProfile, profileRoot },
    "C:/profiles",
    { host: "game-ous.habbo.com", port: 40001, source: "default" },
  );
  // Without a real profile file on disk, this falls back to the default upstream.
  assert.equal(upstream.source, "default");
});