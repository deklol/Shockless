import { appendFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, type OpenDialogOptions } from "electron";
import type {
  CredentialsInput,
  ImportProfileRequest,
  LauncherState,
  RuntimeProfile,
  UpdateLauncherSettingsRequest,
  ImportUnbobbaRequest,
  SyncClientPackRequest,
  ImportProgress,
  RelayUpstream,
} from "../common/types.js";
import { appCacheRoot, engineRootForRuntime, portableClientsRoot, standaloneRoot } from "./profilePaths.js";
import { normalizeHost, normalizePort, relayUpstreamTlsFromSettings, SettingsStore } from "./settingsStore.js";
import { CredentialStore } from "./credentials.js";
import { ProfileStore } from "./profileStore.js";
import { ProfileImporter, validateRuntimeReadiness } from "./profileImporter.js";
import { StandaloneStaticServer } from "./staticServer.js";
import { OriginsRelayController } from "./relay.js";
import { detectEngineExecutableScriptVersions } from "./originsRuntimeAdapter.js";
import { detectAcceptedVersionCheckBuild } from "./versionCheckBuild.js";
import { buildUnbobbaProfile, unbobbaStoreState, validateUnbobbaProfileReadiness } from "./unbobbaProfile.js";
import { defaultProfileScriptCompiler } from "./profilePaths.js";
import { syncClientPack } from "./clientPack.js";
import { ensureFurniture } from "./furnitureSync.js";
import { resolveUnbobbaClient } from "./unbobbaClient.js";
import { importSteamClient } from "./unbobbaImport.js";
import { SteamLogin } from "./steamLogin.js";
import {
  applyEngineHandshakeLaunchParams,
  defaultRelayUpstreamFromEnvAndSettings,
  relayUpstreamForProfile,
} from "./profileLaunch.js";
import { spawn } from "node:child_process";

app.setName("ShocklessEngine");
app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");
app.commandLine.appendSwitch("disable-backgrounding-occluded-windows");

let launcherWindow: BrowserWindow | null = null;
let gameWindow: BrowserWindow | null = null;
let gameWindowUsesSteamPreload = false;
let staticServer: StandaloneStaticServer | null = null;
const relay = new OriginsRelayController(cacheRoot);
const steamLogin = new SteamLogin((sender) => sender === gameWindow?.webContents);

function cacheRoot(): string {
  return appCacheRoot(app.getPath("appData"));
}

function standaloneDataRoot(): string {
  return app.isPackaged ? dirname(app.getPath("exe")) : standaloneRoot();
}

function clientsRoot(): string {
  return portableClientsRoot(standaloneDataRoot());
}

function legacyProfilesRoot(): string {
  return join(cacheRoot(), "profiles");
}

function settingsStore(): SettingsStore {
  return new SettingsStore(cacheRoot());
}

function profileStore(): ProfileStore {
  return new ProfileStore(cacheRoot(), {
    profilesRoot: clientsRoot(),
    legacyProfilesRoot: legacyProfilesRoot(),
  });
}

function credentialStore(): CredentialStore {
  return new CredentialStore(cacheRoot());
}

function launcherState(options: { readonly refreshRuntime?: boolean } = {}): LauncherState {
  const store = profileStore();
  const profiles = store.list();
  return {
    cacheRoot: cacheRoot(),
    clientsRoot: clientsRoot(),
    profiles: options.refreshRuntime ? profiles.map((profile) => refreshProfileRuntime(store, profile)) : profiles,
    settings: settingsStore().read(),
    credentialsSaved: credentialStore().hasCredentials(),
    unbobba: unbobbaStoreState(),
    upstream: launcherUpstreamHint(),
  };
}

function launcherUpstreamHint(): RelayUpstream {
  const base = relayUpstream();
  const activeId = settingsStore().read().activeProfileId;
  if (!activeId) return base;
  const profile = profileStore().read(activeId);
  if (!profile) return base;
  return relayUpstreamForProfile(profile, clientsRoot(), base);
}

// The relay's game server: ORIGINS_TCP_HOST/PORT win (dev and smoke runs), then the launcher's
// Server setting, then the relay's built-in default (Sulake's server).
function relayUpstream(): RelayUpstream {
  return defaultRelayUpstreamFromEnvAndSettings(settingsStore().read(), normalizeHost, normalizePort);
}

function refreshProfileRuntime(
  store: ProfileStore,
  profile: RuntimeProfile,
  options: { readonly fullValidation?: boolean } = {},
): RuntimeProfile {
  const profileRoot = store.profileRoot(profile.id) ?? profile.profileRoot ?? join(store.profilesRoot, profile.id);
  if (profile.unbobba) {
    const runtime = validateUnbobbaProfileReadiness(profileRoot, profile);
    if (JSON.stringify(runtime) === JSON.stringify(profile.runtime)) return profile;
    const updated = { ...profile, runtime };
    store.write(profileRoot, updated);
    return updated;
  }
  const runtime = validateRuntimeReadiness(
    join(profileRoot, profile.paths.runtimeData),
    profile.versionId,
    join(profileRoot, profile.paths.assets),
    join(profileRoot, profile.paths.extracted),
    {
      storedRuntime: profile.runtime,
      runtimeDataSchemaVersion: profile.runtimeDataSchemaVersion,
      executableScriptVersions: detectEngineExecutableScriptVersions(engineRootForRuntime()),
      skipProfileValidation: options.fullValidation !== true,
      validateAssetContents: options.fullValidation === true,
    },
  );
  if (JSON.stringify(runtime) === JSON.stringify(profile.runtime)) return profile;
  const updated = { ...profile, runtime };
  store.write(profileRoot, updated);
  return updated;
}

async function createLauncherWindow(): Promise<void> {
  launcherWindow = new BrowserWindow({
    width: 723,
    height: 449,
    minWidth: 723,
    minHeight: 449,
    maxWidth: 723,
    maxHeight: 449,
    useContentSize: true,
    resizable: false,
    maximizable: false,
    show: !standaloneHeadlessEnabled(),
    title: "Shockless Engine",
    webPreferences: {
      preload: join(import.meta.dirname, "..", "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  launcherWindow.on("closed", () => {
    launcherWindow = null;
  });

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  if (devUrl) {
    await launcherWindow.loadURL(devUrl);
  } else {
    await launcherWindow.loadFile(join(import.meta.dirname, "..", "..", "renderer", "index.html"));
  }
}

ipcMain.handle("launcher:get-state", () => launcherState({ refreshRuntime: true }));

ipcMain.handle("launcher:select-folder", async () => {
  const options: OpenDialogOptions = {
    title: "Select compiled Habbo Origins folder",
    properties: ["openDirectory"],
  };
  const result = launcherWindow
    ? await dialog.showOpenDialog(launcherWindow, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
});

ipcMain.handle("launcher:pick-tls-file", async () => {
  const options: OpenDialogOptions = {
    title: "Select PEM certificate or key",
    properties: ["openFile"],
    filters: [
      { name: "PKCS#12 / PEM", extensions: ["pfx", "p12", "pem", "crt", "cer", "key"] },
      { name: "All files", extensions: ["*"] },
    ],
  };
  const result = launcherWindow
    ? await dialog.showOpenDialog(launcherWindow, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
});

ipcMain.handle("launcher:import-profile", async (_event, request: ImportProfileRequest) => {
  const importer = new ProfileImporter({
    cacheRoot: cacheRoot(),
    profilesRoot: clientsRoot(),
    legacyProfilesRoot: legacyProfilesRoot(),
    engineRoot: engineRootForRuntime(),
    upstream: relayUpstream(),
  });
  const profile = await importer.importProfile(request, (progress) => {
    launcherWindow?.webContents.send("launcher:import-progress", progress);
  });
  const settings = settingsStore().read();
  if (!settings.activeProfileId || profile.runtime.ready) {
    settingsStore().update({
      activeProfileId: profile.id,
      fixedStage: request.fixedStage,
      resizablePresentation: request.resizablePresentation,
      customHotelView: request.customHotelView,
      versionCheckBuild: request.versionCheckBuild ?? null,
    });
  }
  return launcherState();
});

// Builds a profile from a Keystone client decoded by Unbobba (~/.unbobba/client/origins/<revision>).
async function prepareFurniture(): Promise<void> {
  const started = Date.now();
  try {
    await ensureFurniture((done, total) => {
      launcherWindow?.webContents.send("launcher:import-progress", {
        stage: "materialize-bitmaps",
        state: total && done === total ? "done" : "running",
        message: total ? `Preparing furniture (${done}/${total})` : "Downloading Keystone furniture index",
        percent: total ? Math.round(100 * done / total) : 0,
        elapsedMs: Date.now() - started,
      } satisfies ImportProgress);
    });
  } catch (error) {
    const choice = await dialog.showMessageBox({
      type: "warning",
      message: "Keystone furniture is incomplete. Some items may appear as boxes.",
      detail: String(error),
      buttons: ["Continue with cached furniture", "Cancel"],
      cancelId: 1,
    });
    if (choice.response !== 0) throw error;
  }
}

ipcMain.handle("launcher:import-unbobba", async (_event, request: ImportUnbobbaRequest) => {
  return buildAndActivateUnbobba(request);
});

// Decodes the Steam install into the Unbobba store, then builds its profile.
ipcMain.handle("launcher:import-steam-client", async () => {
  const started = Date.now();
  const send = (state: ImportProgress["state"], message: string, percent: number, detail?: string) =>
    launcherWindow?.webContents.send("launcher:import-progress", {
      stage: "validate",
      state,
      message,
      percent,
      ...(detail ? { detail } : {}),
      elapsedMs: Date.now() - started,
    } satisfies ImportProgress);
  const client = await importSteamClient((text, percent) => send("running", text, percent));
  const failures = Object.entries(client.failed);
  if (failures.length) {
    send("warning", `${client.revision}: ${failures.length} files could not be decoded`, 100, failures[0]!.join(": "));
  } else {
    send("done", `${client.revision} ${client.reused ? "is already decoded" : "decoded"}`, 100);
  }
  return buildAndActivateUnbobba({ revision: client.revision, entryMovie: null });
});

async function buildAndActivateUnbobba(request: ImportUnbobbaRequest): Promise<LauncherState> {
  resolveUnbobbaClient(request);
  await prepareFurniture();
  const profile = await importUnbobba(request);
  if (!profile.runtime.ready) throw new Error(profile.runtime.reason ?? "Profile is not ready");
  settingsStore().update({ activeProfileId: profile.id });
  return launcherState();
}

async function importUnbobba(request: ImportUnbobbaRequest): Promise<RuntimeProfile> {
  const started = Date.now();
  const send = (stage: ImportProgress["stage"], state: ImportProgress["state"], message: string, percent: number) =>
    launcherWindow?.webContents.send("launcher:import-progress", {
      stage,
      state,
      message,
      percent,
      elapsedMs: Date.now() - started,
    } satisfies ImportProgress);
  const stageFor = { resolve: "validate", client: "sanitize", "runtime-data": "index-casts", scripts: "generate-scripts", done: "validate-profile" } as const;
  const percentFor = { resolve: 5, client: 20, "runtime-data": 40, scripts: 70, done: 100 } as const;
  let previous: ImportProgress["stage"] | null = null;
  for (const skipped of ["projectorrays", "text-fields"] as const) {
    send(skipped, "skipped", "Not needed: Unbobba already decoded the client", 0);
  }
  const { profile } = await buildUnbobbaProfile({
    revision: request.revision,
    entryMovie: request.entryMovie,
    profilesRoot: clientsRoot(),
    compileScripts: (args) => runCompiler(args),
    onProgress: (stage, message) => {
      if (previous) send(previous, "done", "Done", percentFor[stage]);
      previous = stageFor[stage];
      send(stageFor[stage], stage === "done" ? "done" : "running", message, percentFor[stage]);
    },
  });
  return profile;
}

// Downloads the client pack a hotel announces (its client.json) instead of importing a client.
// Progress reuses the import stages; only files the profiles on disk lack come down.
ipcMain.handle("launcher:sync-client-pack", async (_event, request: SyncClientPackRequest) => {
  const started = Date.now();
  const send = (stage: ImportProgress["stage"], state: ImportProgress["state"], message: string, percent: number) =>
    launcherWindow?.webContents.send("launcher:import-progress", {
      stage,
      state,
      message,
      percent,
      elapsedMs: Date.now() - started,
    } satisfies ImportProgress);
  for (const skipped of ["projectorrays", "text-fields", "index-casts", "generate-scripts"] as const) {
    send(skipped, "skipped", "Not needed: the hotel serves this client prebuilt", 0);
  }
  send("validate", "running", `Asking ${request.clientUrl} for its client`, 2);
  const result = await syncClientPack(request.clientUrl, clientsRoot(), (p) => {
    if (p.phase === "manifest") {
      send("validate", "done", `Hotel runs ${p.versionId}`, 5);
      send("materialize-bitmaps", "running", "Reading the pack manifest", 5);
    } else if (p.phase === "files" && p.filesTotal) {
      const mb = (n = 0) => (n / 1e6).toFixed(1);
      const percent = 5 + Math.round((90 * (p.filesDone ?? 0)) / p.filesTotal);
      send("materialize-bitmaps", "running", `${p.filesDone}/${p.filesTotal} files, ${mb(p.bytesDownloaded)}/${mb(p.bytesToDownload)} MB`, percent);
    }
  });
  send("materialize-bitmaps", "done", result.updated ? `${result.filesDownloaded} downloaded, ${result.filesReused} reused` : "Already up to date", 95);
  const profile = profileStore().read(result.profileId);
  if (!profile) throw new Error(`downloaded ${result.versionId}, but it doesn't read as a profile`);
  send("validate-profile", "done", `Ready: ${profile.displayName ?? result.versionId}`, 100);
  settingsStore().update({ activeProfileId: profile.id });
  return launcherState();
});

function runCompiler(args: string[]): Promise<void> {
  // The bundled compiler runs on Electron's own Node, as the import pipeline's tools do.
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [defaultProfileScriptCompiler(), ...args], {
      env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0 ? resolvePromise() : reject(new Error(`profile-script-compiler failed (${code})\n${output.trim()}`)),
    );
  });
}

ipcMain.handle("launcher:update-settings", (_event, request: UpdateLauncherSettingsRequest) => {
  settingsStore().update({
    fixedStage: request.fixedStage,
    resizablePresentation: request.resizablePresentation,
    customHotelView: request.customHotelView,
    steamLogin: request.steamLogin,
    versionCheckBuild: request.versionCheckBuild,
    serverHost: request.serverHost,
    serverPort: request.serverPort,
    upstreamTls: request.upstreamTls,
    upstreamTlsPfxPath: request.upstreamTlsPfxPath,
    upstreamTlsPfxPassword: request.upstreamTlsPfxPassword,
    upstreamTlsTrustPath: request.upstreamTlsTrustPath,
    upstreamTlsCertPath: request.upstreamTlsCertPath,
    upstreamTlsKeyPath: request.upstreamTlsKeyPath,
  });
  return launcherState();
});

ipcMain.handle("launcher:set-active-profile", (_event, profileId: string) => {
  if (!profileStore().read(profileId)) throw new Error(`Unknown profile: ${profileId}`);
  settingsStore().update({ activeProfileId: profileId });
  return launcherState();
});

ipcMain.handle("launcher:save-credentials", (_event, credentials: CredentialsInput | null) => {
  if (!credentials) {
    credentialStore().clear();
    settingsStore().update({ rememberCredentials: false });
  } else {
    credentialStore().save(credentials);
    settingsStore().update({ rememberCredentials: true });
  }
  return launcherState();
});

ipcMain.handle("launcher:clear-credentials", () => {
  credentialStore().clear();
  settingsStore().update({ rememberCredentials: false });
  return launcherState();
});

ipcMain.handle("launcher:clear-cache", () => {
  closeGameRuntime();
  const root = cacheRoot();
  assertSafeCacheRoot(root, app.getPath("appData"));
  const portableRoot = clientsRoot();
  assertSafeClientsRoot(portableRoot);
  rmSync(root, { recursive: true, force: true });
  rmSync(portableRoot, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  mkdirSync(portableRoot, { recursive: true });
  return launcherState();
});

ipcMain.handle("launcher:play-profile", async (_event, profileId: string) => {
  const store = profileStore();
  const rawProfile = store.read(profileId);
  if (rawProfile?.unbobba && !rawProfile.pack) await prepareFurniture();
  let profile = rawProfile ? refreshProfileRuntime(store, rawProfile) : null;
  if (!profile) throw new Error(`Unknown profile: ${profileId}`);
  if (profile.unbobba && profile.runtime.stale) {
    // The store revision changed under this profile (Unbobba re-imported it): rebuild from it,
    // same revision and entry movie, so the launch never runs casts against stale scripts.
    console.log(`[launcher] rebuilding ${profile.id}: ${profile.runtime.stale}`);
    profile = await importUnbobba({ revision: profile.unbobba.revision, entryMovie: profile.entryMovie });
  }
  if (!profile.runtime.ready) throw new Error(profile.runtime.reason ?? "Profile is not ready to launch");
  await playProfile(profile);
  settingsStore().update({ activeProfileId: profile.id });
  return launcherState();
});

async function playProfile(profile: RuntimeProfile): Promise<void> {
  const settings = settingsStore().read();
  const useSteam = settings.steamLogin;
  if (useSteam) {
    if (!steamLogin.preload) {
      throw new Error("Steam Login is enabled but the Steam bridge is missing. Run npm run compile in src/engine/standalone.");
    }
    await steamLogin.start();
  } else steamLogin.stop();
  const baseUpstream = relayUpstream();
  const upstream = relayUpstreamForProfile(profile, clientsRoot(), baseUpstream);
  const upstreamTls = relayUpstreamTlsFromSettings(settings);
  await relay.start(upstream, upstreamTls);
  staticServer ??= new StandaloneStaticServer(cacheRoot(), {
    engineRoot: engineRootForRuntime(),
    profilesRoot: clientsRoot(),
  });
  staticServer.steamLogin = useSteam;
  const url = await staticServer.start(profile);
  const forceResizable = process.env.ORIGINS_STANDALONE_FORCE_RESIZABLE === "1";
  const manualVersionCheck = settings.versionCheckBuild;
  const versionCheckBuild =
    manualVersionCheck !== null
      ? manualVersionCheck
      : profile.unbobba
        ? null
        : await launchVersionCheckBuild(profile, null);
  const params = new URLSearchParams({
    profile: profile.id,
    profileVersion: profile.versionId,
    standalone: "1",
  });
  applyEngineHandshakeLaunchParams(params, {
    profile,
    settings,
    profilesRoot: clientsRoot(),
    versionCheckBuild,
    useDefaultRelay: baseUpstream.source === "default",
  });
  if (forceResizable || settings.resizablePresentation) {
    params.set("resizablePresentation", "1");
  }
  if (settings.customHotelView) {
    params.set("customHotelView", "1");
  }
  if (standaloneTraceEnabled()) {
    params.set("tracePackets", "1");
    params.set("capture", "1");
  }
  const traceHandlers = process.env.ORIGINS_STANDALONE_TRACE_HANDLERS?.trim();
  if (traceHandlers) {
    params.set("trace", traceHandlers);
  }
  applyStandaloneExtraLaunchParams(params);
  const launchUrl = `${url.split("?")[0]}?${params.toString()}`;
  const fixedStage = !forceResizable && settings.fixedStage !== false && settings.resizablePresentation !== true;
  const resizable = !fixedStage;
  const title = `Shockless Engine - ${profileWindowTitle(profile)}`;
  // habbo-xl (and any drawRect-scaled entry movie) opens at its presentation size
  const windowSize = fixedStage && profile.presentation ? profile.presentation : { width: 960, height: 540 };

  const wantSteamPreload = Boolean(useSteam && steamLogin.preload);
  if (gameWindow && !gameWindow.isDestroyed() && gameWindowUsesSteamPreload !== wantSteamPreload) {
    gameWindow.destroy();
    gameWindow = null;
  }
  if (gameWindow && !gameWindow.isDestroyed()) {
    gameWindow.setTitle(title);
    gameWindow.setResizable(resizable);
    gameWindow.setMinimumSize(resizable ? 960 : 1, resizable ? 540 : 1);
    gameWindow.setContentSize(windowSize.width, windowSize.height);
    await gameWindow.loadURL(launchUrl);
    if (!standaloneHeadlessEnabled()) gameWindow.show();
  } else {
    gameWindow = new BrowserWindow({
      width: windowSize.width,
      height: windowSize.height,
      useContentSize: true,
      resizable,
      minWidth: resizable ? 960 : undefined,
      minHeight: resizable ? 540 : undefined,
      show: !standaloneHeadlessEnabled(),
      title,
      webPreferences: {
        backgroundThrottling: false,
        contextIsolation: true,
        nodeIntegration: false,
        ...(steamLogin.preload ? { preload: steamLogin.preload } : {}),
      },
    });
    gameWindowUsesSteamPreload = wantSteamPreload;
    if (params.get("tracePlacement") === "1") {
      const logs = join(cacheRoot(), "logs");
      mkdirSync(logs, { recursive: true });
      gameWindow.webContents.on("console-message", (_event, _level, message) => {
        if (/^\[placement\] [a-z]+ (?:zero|one|returned|error [a-z]+)$/i.test(message)) {
          appendFileSync(join(logs, "placement.log"), `${new Date().toISOString()} ${message}\n`);
        }
      });
    }
    gameWindow.on("closed", () => {
      gameWindow = null;
      gameWindowUsesSteamPreload = false;
      steamLogin.stop();
    });
    await gameWindow.loadURL(launchUrl);
  }

  if (!useSteam && settings.rememberCredentials && credentialStore().hasCredentials()) {
    void injectFastLoginWhenReady(gameWindow, credentialStore().read());
  }
}

async function launchVersionCheckBuild(profile: RuntimeProfile, manualOverride: number | null): Promise<number> {
  if (manualOverride !== null) return manualOverride;
  // A Keystone client's build comes from its own Lingo (Unbobba reads it from the Login Handler's
  // VERSIONCHECK); the server is expected to accept what the client sends, so don't probe for it.
  if (profile.unbobba && profile.versionCheckBuild) return profile.versionCheckBuild;
  const upstream = relayUpstream();
  const detected = await detectAcceptedVersionCheckBuild({ preferredBuilds: [profile.versionCheckBuild], upstream });
  const build = detected.build ?? profile.versionCheckBuild;
  if (build !== profile.versionCheckBuild) {
    const store = profileStore();
    const profileRoot = store.profileRoot(profile.id) ?? profile.profileRoot ?? join(store.profilesRoot, profile.id);
    store.write(profileRoot, { ...profile, versionCheckBuild: build });
  }
  return build;
}

function standaloneTraceEnabled(): boolean {
  return process.env.ORIGINS_STANDALONE_TRACE === "1";
}

function standaloneHeadlessEnabled(): boolean {
  return process.env.ORIGINS_STANDALONE_HEADLESS === "1";
}

function applyStandaloneExtraLaunchParams(params: URLSearchParams): void {
  const raw = process.env.ORIGINS_STANDALONE_EXTRA_QUERY?.trim();
  if (!raw) return;
  const extra = new URLSearchParams(raw.startsWith("?") ? raw.slice(1) : raw);
  for (const [key, value] of extra) {
    if (!key) continue;
    params.set(key, value);
  }
}

function profileWindowTitle(profile: RuntimeProfile): string {
  if (profile.buildNumber) return `Origins build ${profile.buildNumber}`;
  const match = /^release(\d+)$/i.exec(profile.versionId);
  return match?.[1] ? `Origins build ${match[1]}` : "Origins profile";
}

async function injectFastLoginWhenReady(window: BrowserWindow | null, credentials: CredentialsInput | null): Promise<void> {
  if (!window || !credentials) return;
  const email = JSON.stringify(credentials.email);
  const password = JSON.stringify(credentials.password);
  const timeoutMs = positiveIntegerEnv("ORIGINS_STANDALONE_FAST_LOGIN_TIMEOUT_MS", 300000);
  const pollMs = positiveIntegerEnv("ORIGINS_STANDALONE_FAST_LOGIN_POLL_MS", 1000);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (window.isDestroyed()) return;
    const sent = await window.webContents.executeJavaScript(`
      (async () => {
        const dev = window.__engine?.dev;
        const login = dev?.login;
        if (typeof login !== "function") return false;
        if (typeof dev.editableFields === "function" && dev.editableFields().length < 2) return false;
        try {
          await login(${email}, ${password}, 10);
          return true;
        } catch {
          return false;
        }
      })()
    `).catch(() => false) as boolean;
    if (sent) return;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
}

function positiveIntegerEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value > 0 ? value : fallback;
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  await createLauncherWindow();
  if (!existsSync(engineRootForRuntime())) {
    launcherWindow?.webContents.send("launcher:import-progress", {
      stage: "validate",
      state: "warning",
      message: "Engine root was not found beside standalone folder",
      percent: 0,
    });
  }
});

app.on("before-quit", () => {
  closeGameRuntime();
});

app.on("window-all-closed", () => {
  closeGameRuntime();
  app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) {
    void createLauncherWindow();
  }
});

function closeGameRuntime(): void {
  if (gameWindow && !gameWindow.isDestroyed()) {
    gameWindow.close();
  }
  gameWindow = null;
  steamLogin.stop();
  relay.stop();
  staticServer?.stop();
  staticServer = null;
}

function assertSafeCacheRoot(root: string, appDataPath: string): void {
  const resolvedRoot = resolve(root);
  const resolvedAppData = resolve(appDataPath);
  const expected = resolve(appCacheRoot(appDataPath));
  if (resolvedRoot !== expected) {
    throw new Error(`Refusing to clear unexpected cache root: ${resolvedRoot}`);
  }
  if (resolvedRoot === resolvedAppData || !resolvedRoot.startsWith(`${resolvedAppData}\\`)) {
    throw new Error(`Refusing to clear cache outside appData: ${resolvedRoot}`);
  }
}

function assertSafeClientsRoot(root: string): void {
  const resolvedRoot = resolve(root);
  const resolvedBase = resolve(standaloneDataRoot());
  const expected = resolve(portableClientsRoot(resolvedBase));
  if (resolvedRoot !== expected) {
    throw new Error(`Refusing to clear unexpected clients root: ${resolvedRoot}`);
  }
  if (resolvedRoot === resolvedBase || !resolvedRoot.startsWith(`${resolvedBase}\\`)) {
    throw new Error(`Refusing to clear clients outside standalone folder: ${resolvedRoot}`);
  }
}
