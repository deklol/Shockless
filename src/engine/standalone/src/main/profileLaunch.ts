import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { LauncherSettings, RelayUpstream, RuntimeProfile } from "../common/types.js";
import { DEFAULT_RELAY_UPSTREAM_HOST, DEFAULT_RELAY_UPSTREAM_PORT } from "../common/types.js";
import { gameConnectionFromExternalVariables } from "./originsGamedata.js";

export function profileRootPath(profile: RuntimeProfile, profilesRoot: string): string {
  return profile.profileRoot ?? join(profilesRoot, profile.id);
}

export function readProfileExternalVariables(profile: RuntimeProfile, profilesRoot: string): string | null {
  const file = join(profileRootPath(profile, profilesRoot), profile.paths.client, "external_variables.txt");
  if (!existsSync(file)) return null;
  return readFileSync(file, "utf8");
}

export function relayUpstreamForProfile(
  profile: RuntimeProfile,
  profilesRoot: string,
  baseUpstream: RelayUpstream,
): RelayUpstream {
  if (baseUpstream.source !== "default") return baseUpstream;
  const text = readProfileExternalVariables(profile, profilesRoot);
  if (!text) return baseUpstream;
  const game = gameConnectionFromExternalVariables(text);
  if (!game) return baseUpstream;
  return { host: game.host, port: game.port, source: "profile" };
}

export function applyEngineHandshakeLaunchParams(
  params: URLSearchParams,
  options: {
    readonly profile: RuntimeProfile;
    readonly settings: LauncherSettings;
    readonly profilesRoot: string;
    readonly versionCheckBuild: number | null;
    readonly useDefaultRelay: boolean;
  },
): void {
  const { profile, settings, profilesRoot, versionCheckBuild, useDefaultRelay } = options;
  if (profile.unbobba) params.set("keystoneProfile", "1");
  if (versionCheckBuild !== null) {
    params.set("versionCheckBuild", String(versionCheckBuild));
  }

  if (!useDefaultRelay || settings.serverHost) return;
  const text = readProfileExternalVariables(profile, profilesRoot);
  const game = text ? gameConnectionFromExternalVariables(text) : null;
  if (!game) return;
  params.set("connection.info.host", game.host);
  params.set("connection.info.port", String(game.port));
}

export function defaultRelayUpstreamFromEnvAndSettings(
  settings: LauncherSettings,
  normalizeHost: (value: unknown) => string | null,
  normalizePort: (value: unknown) => number | null,
): RelayUpstream {
  const envHost = normalizeHost(process.env.ORIGINS_TCP_HOST ?? process.env.BRIDGE_TCP_HOST);
  const envPort = normalizePort(process.env.ORIGINS_TCP_PORT ?? process.env.BRIDGE_TCP_PORT);
  if (envHost || envPort) {
    return { host: envHost ?? DEFAULT_RELAY_UPSTREAM_HOST, port: envPort ?? DEFAULT_RELAY_UPSTREAM_PORT, source: "env" };
  }
  if (settings.serverHost) {
    return { host: settings.serverHost, port: settings.serverPort ?? DEFAULT_RELAY_UPSTREAM_PORT, source: "settings" };
  }
  return { host: DEFAULT_RELAY_UPSTREAM_HOST, port: DEFAULT_RELAY_UPSTREAM_PORT, source: "default" };
}