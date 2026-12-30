import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { LauncherSettings, RelayUpstreamTls } from "../common/types.js";

const DEFAULT_SETTINGS: LauncherSettings = {
  activeProfileId: null,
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
const STALE_VERSION_CHECK_BUILDS = new Set([401, 1124, 1125, 1126, 1127, 1128]);

export class SettingsStore {
  private readonly filePath: string;

  constructor(root: string) {
    this.filePath = join(root, "settings.json");
  }

  read(): LauncherSettings {
    if (!existsSync(this.filePath)) return DEFAULT_SETTINGS;
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as Partial<LauncherSettings> & {
        readonly "custom-hotelview"?: unknown;
      };
      return {
        ...DEFAULT_SETTINGS,
        ...parsed,
        activeProfileId: typeof parsed.activeProfileId === "string" ? parsed.activeProfileId : null,
        fixedStage: parsed.fixedStage !== false,
        resizablePresentation: parsed.resizablePresentation === true,
        customHotelView: parsed.customHotelView === true || parsed["custom-hotelview"] === true,
        steamLogin: parsed.steamLogin === true,
        rememberCredentials: parsed.rememberCredentials === true,
        versionCheckBuild: normalizeBuild(parsed.versionCheckBuild),
        serverHost: normalizeHost(parsed.serverHost),
        serverPort: normalizePort(parsed.serverPort),
        upstreamTls: parsed.upstreamTls === true,
        upstreamTlsPfxPath: normalizeTlsPath(parsed.upstreamTlsPfxPath),
        upstreamTlsPfxPassword: normalizePfxPassword(parsed.upstreamTlsPfxPassword),
        upstreamTlsTrustPath: normalizeTlsPath(
          parsed.upstreamTlsTrustPath ?? (parsed as { upstreamTlsCaPath?: string }).upstreamTlsCaPath,
        ),
        upstreamTlsCertPath: normalizeTlsPath(parsed.upstreamTlsCertPath),
        upstreamTlsKeyPath: normalizeTlsPath(parsed.upstreamTlsKeyPath),
      };
    } catch {
      return DEFAULT_SETTINGS;
    }
  }

  update(patch: Partial<LauncherSettings>): LauncherSettings {
    const current = this.read();
    const next = {
      ...current,
      ...patch,
      versionCheckBuild: normalizeBuild(patch.versionCheckBuild === undefined ? current.versionCheckBuild : patch.versionCheckBuild),
      serverHost: normalizeHost(patch.serverHost === undefined ? current.serverHost : patch.serverHost),
      serverPort: normalizePort(patch.serverPort === undefined ? current.serverPort : patch.serverPort),
      upstreamTls: patch.upstreamTls === undefined ? current.upstreamTls : patch.upstreamTls === true,
      upstreamTlsPfxPath: normalizeTlsPath(
        patch.upstreamTlsPfxPath === undefined ? current.upstreamTlsPfxPath : patch.upstreamTlsPfxPath,
      ),
      upstreamTlsPfxPassword:
        patch.upstreamTlsPfxPassword === undefined ? current.upstreamTlsPfxPassword : normalizePfxPassword(patch.upstreamTlsPfxPassword),
      upstreamTlsTrustPath: normalizeTlsPath(
        patch.upstreamTlsTrustPath === undefined ? current.upstreamTlsTrustPath : patch.upstreamTlsTrustPath,
      ),
      upstreamTlsCertPath: normalizeTlsPath(
        patch.upstreamTlsCertPath === undefined ? current.upstreamTlsCertPath : patch.upstreamTlsCertPath,
      ),
      upstreamTlsKeyPath: normalizeTlsPath(
        patch.upstreamTlsKeyPath === undefined ? current.upstreamTlsKeyPath : patch.upstreamTlsKeyPath,
      ),
    };
    mkdirSync(dirname(this.filePath), { recursive: true });
    writeFileSync(this.filePath, `${JSON.stringify(next, null, 2)}\n`, "utf8");
    return next;
  }
}

function normalizeBuild(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return STALE_VERSION_CHECK_BUILDS.has(parsed) ? null : parsed;
}

export function normalizeHost(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const host = value.trim();
  // hostname, IPv4 or bracketless IPv6; no scheme, path or port
  return /^[a-z0-9._:-]{1,253}$/i.test(host) ? host : null;
}

export function normalizePort(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed < 65536 ? parsed : null;
}

export function normalizeTlsPath(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const path = value.trim();
  return path.length > 0 ? path : null;
}

export function normalizePfxPassword(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return null;
  return value;
}

function assertTlsFile(label: string, filePath: string): void {
  if (!existsSync(filePath)) {
    throw new Error(`Upstream TLS ${label} file not found: ${filePath}`);
  }
}

export function relayUpstreamTlsFromSettings(settings: LauncherSettings): RelayUpstreamTls | null {
  if (!settings.upstreamTls) return null;
  const trustPath = settings.upstreamTlsTrustPath;

  const pfxPath = settings.upstreamTlsPfxPath;
  if (pfxPath) {
    assertTlsFile("PKCS#12 client identity", pfxPath);
    if (trustPath) assertTlsFile("trust anchor bundle", trustPath);
    return {
      enabled: true,
      kind: "pkcs12",
      pfxPath,
      pfxPassword: settings.upstreamTlsPfxPassword ?? "",
      trustPath,
    };
  }

  const certPath = settings.upstreamTlsCertPath;
  const keyPath = settings.upstreamTlsKeyPath;
  if (certPath && keyPath) {
    assertTlsFile("certificate", certPath);
    assertTlsFile("private key", keyPath);
    if (trustPath) assertTlsFile("trust anchor bundle", trustPath);
    return {
      enabled: true,
      kind: "pem",
      certPath,
      keyPath,
      trustPath,
    };
  }

  throw new Error(
    "Upstream TLS is enabled. Set a PKCS#12 client identity (.pfx/.p12) like Keystone, or PEM certificate + private key paths.",
  );
}
