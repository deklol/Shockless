import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, writeFileSync, type WriteStream } from "node:fs";
import net from "node:net";
import { join } from "node:path";
import type { RelayUpstream, RelayUpstreamTls } from "../common/types.js";
import { defaultRelayScript } from "./profilePaths.js";

export class OriginsRelayController {
  private child: ChildProcess | null = null;
  private logStream: WriteStream | null = null;
  private upstream: RelayUpstream | null = null;
  private upstreamTls: RelayUpstreamTls | null = null;

  constructor(private readonly cacheRoot: () => string) {}

  /** Starts the relay towards `upstream`, restarting our own relay if it points elsewhere. */
  async start(upstream: RelayUpstream, upstreamTls: RelayUpstreamTls | null = null): Promise<void> {
    const running = this.child && !this.child.killed && this.child.exitCode === null;
    if (running && this.upstream && (!sameUpstream(this.upstream, upstream) || !sameUpstreamTls(this.upstreamTls, upstreamTls))) {
      await this.stopAndWait();
    } else if (running) {
      return;
    }
    // Someone else's relay (e.g. a dev relay) already owns the port; it keeps its own upstream.
    if (await isTcpOpen("127.0.0.1", 12326, 150)) return;
    const script = defaultRelayScript();
    if (!existsSync(script)) {
      throw new Error(`Origins relay script not found: ${script}`);
    }
    const logPath = this.logPath();
    mkdirSync(join(this.cacheRoot(), "logs"), { recursive: true });
    const tlsNote = upstreamTls ? " tls=client-cert" : "";
    writeFileSync(
      logPath,
      `\n[${new Date().toISOString()}] starting relay: ${script} upstream=${upstream.host}:${upstream.port} (${upstream.source})${tlsNote}\n`,
      { flag: "a" },
    );
    this.logStream?.end();
    this.logStream = createWriteStream(logPath, { flags: "a" });
    const electronRunAsNode = process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {};
    const relayTrace = process.env.ORIGINS_STANDALONE_TRACE === "1" || process.env.ORIGINS_LOG_PACKETS === "1";
    this.child = spawn(process.execPath, [script], {
      env: {
        ...process.env,
        ...electronRunAsNode,
        ORIGINS_WS_HOST: "127.0.0.1",
        ORIGINS_WS_PORT: "12326",
        ORIGINS_TCP_HOST: upstream.host,
        ORIGINS_TCP_PORT: String(upstream.port),
        ...(upstreamTls ? relayTlsEnv(upstreamTls) : {}),
        ...(relayTrace ? { ORIGINS_LOG_PACKETS: "1" } : {}),
      },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.upstream = upstream;
    this.upstreamTls = upstreamTls;
    this.child.stdout?.pipe(this.logStream, { end: false });
    this.child.stderr?.pipe(this.logStream, { end: false });
    this.child.on("exit", (code, signal) => {
      this.logStream?.write(`[${new Date().toISOString()}] relay exited code=${code ?? "null"} signal=${signal ?? "null"}\n`);
    });

    const ready = await waitForTcp("127.0.0.1", 12326, 5000);
    if (!ready) {
      throw new Error(`Origins relay did not open ws://127.0.0.1:12326. See ${logPath}`);
    }
  }

  stop(): void {
    this.child?.kill();
    this.child = null;
    this.upstream = null;
    this.upstreamTls = null;
    this.logStream?.end();
    this.logStream = null;
  }

  private async stopAndWait(): Promise<void> {
    const child = this.child;
    const exited = child && child.exitCode === null ? new Promise((resolve) => child.once("exit", resolve)) : null;
    this.stop();
    await exited;
    const deadline = Date.now() + 3000;
    while (Date.now() < deadline && (await isTcpOpen("127.0.0.1", 12326, 150))) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  logPath(): string {
    return join(this.cacheRoot(), "logs", "origins-relay.log");
  }
}

function sameUpstream(a: RelayUpstream, b: RelayUpstream): boolean {
  return a.host === b.host && a.port === b.port;
}

function sameUpstreamTls(a: RelayUpstreamTls | null, b: RelayUpstreamTls | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  if (a.kind !== b.kind) return false;
  if (a.trustPath !== b.trustPath) return false;
  if (a.kind === "pkcs12" && b.kind === "pkcs12") {
    return a.pfxPath === b.pfxPath && a.pfxPassword === b.pfxPassword;
  }
  if (a.kind === "pem" && b.kind === "pem") {
    return a.certPath === b.certPath && a.keyPath === b.keyPath;
  }
  return false;
}

function relayTlsEnv(upstreamTls: RelayUpstreamTls): Record<string, string> {
  const env: Record<string, string> = { ORIGINS_TLS: "1" };
  if (upstreamTls.trustPath) env.ORIGINS_TLS_TRUST = upstreamTls.trustPath;
  if (upstreamTls.kind === "pkcs12") {
    env.ORIGINS_TLS_PFX = upstreamTls.pfxPath;
    env.ORIGINS_TLS_PFX_PASSWORD = upstreamTls.pfxPassword;
    return env;
  }
  env.ORIGINS_TLS_CERT = upstreamTls.certPath;
  env.ORIGINS_TLS_KEY = upstreamTls.keyPath;
  return env;
}

async function waitForTcp(host: string, port: number, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isTcpOpen(host, port, 250)) return true;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  return false;
}

function isTcpOpen(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port });
    const done = (open: boolean): void => {
      socket.removeAllListeners();
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(timeoutMs, () => done(false));
    socket.once("connect", () => done(true));
    socket.once("error", () => done(false));
  });
}
