import { createHash } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { listUnbobbaRevisions } from "../../engine/standalone/dist/main/main/unbobbaClient.js";
import { importSteamClient } from "../../engine/standalone/dist/main/main/unbobbaImport.js";
import { buildUnbobbaProfile, unbobbaProfileId, validateUnbobbaProfileReadiness } from "../../engine/standalone/dist/main/main/unbobbaProfile.js";

const app = resolve(import.meta.dirname, "..");
const engine = resolve(app, "../engine");
const standalone = join(engine, "standalone");
const profilesRoot = join(standalone, "clients");
const electron = join(app, "node_modules/electron/dist/electron.exe");
const steam = process.env.SHOCKLESS_KEYSTONE_DIR || join(process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)",
  "Steam/steamapps/common/Habbo Hotel Origins/habbo-origins-windows-x86_64");
const exe = join(steam, "habbo_client.exe");
const checkOnly = process.argv.includes("--check");
if (!checkOnly) {
  const running = execFileSync("powershell.exe", ["-NoProfile", "-Command",
    "Get-Process electron -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $env:SHOCKLESS_EXE -and $_.MainWindowHandle -ne 0 } | Select-Object -ExpandProperty Id; exit 0"],
    { encoding: "utf8", env: { ...process.env, SHOCKLESS_EXE: electron } }).trim();
  if (running) {
    console.log("Shockless is already open.");
    process.exit(0);
  }
}

function newest() {
  return listUnbobbaRevisions()
    .filter(m => /^origins-prod-\d+$/.test(m.revision) && m.counts.scripts && !Object.keys(m.failed).length)
    .sort((a, b) => b.revision.localeCompare(a.revision, "en", { numeric: true }))[0];
}

let latest = newest();
if (existsSync(exe)) {
  const hash = createHash("sha256").update(readFileSync(exe)).digest("hex");
  if (!listUnbobbaRevisions().some(m => m.exeSha256 === hash && m.counts.scripts && !Object.keys(m.failed).length)) {
    console.log("Preparing the updated Steam client with Unbobba...");
    let shown = -10;
    await importSteamClient((message, percent) => {
      if (percent < shown + 10) return;
      shown = percent;
      console.log(`  ${percent}% ${message}`);
    }, { client: steam });
    latest = newest();
    if (!latest || latest.exeSha256 !== hash) throw Error("No complete new import found for the Steam client.");
  }
}

if (latest) {
  const revision = latest.revision;
  const entryMovie = "habbo";
  const root = join(profilesRoot, unbobbaProfileId(revision, entryMovie));
  const validate = () => validateUnbobbaProfileReadiness(root, JSON.parse(readFileSync(join(root, "profile.json"), "utf8")));
  let check;
  try { check = validate(); } catch { /* First launch or incomplete profile. */ }
  if (!check?.ready || check.stale) {
    console.log("Building", revision);
    await buildUnbobbaProfile({ profilesRoot, revision, entryMovie, compileScripts: async args => {
      execFileSync(process.execPath, ["resources/compiler/profile-script-compiler.mjs", ...args], { cwd: standalone, stdio: "inherit" });
    } });
    check = validate();
    if (!check.ready || check.stale) throw Error(check.reason || check.stale);
  }
  console.log("Ready:", revision);
}
if (!checkOnly) {
  const child = spawn(electron, ["dist/main/main/main.js"], {
    cwd: app, detached: true, stdio: "ignore",
    env: { ...process.env, SHOCKLESS_ENGINE_ROOT: engine,
      SHOCKLESS_RENDERER_URL: pathToFileURL(join(app, "dist/renderer/index.html")).href },
  });
  child.unref();
}
