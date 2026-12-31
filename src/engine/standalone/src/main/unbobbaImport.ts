// Decodes the Steam install with the bundled Unbobba (scripts/unbobba-import.mjs) in a child process.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import { resourcePath } from "./profilePaths.js";

export interface SteamClientImport {
  readonly revision: string;
  /** This exact client was already decoded. */
  readonly reused: boolean;
  /** Files that couldn't be decoded, with why. */
  readonly failed: Record<string, string>;
}

type WorkerEvent =
  | { readonly type: "progress"; readonly message: string; readonly percent: number }
  | ({ readonly type: "done" } & SteamClientImport)
  | { readonly type: "error"; readonly message: string };

export function importSteamClient(
  onProgress: (message: string, percent: number) => void,
  { client, worker = resourcePath("compiler", "unbobba-import.mjs") }: {
    /** Client folder to decode; default: find it in the Steam libraries. */
    readonly client?: string;
    readonly worker?: string;
  } = {},
): Promise<SteamClientImport> {
  if (!existsSync(worker)) return Promise.reject(new Error(`This build lacks the Steam client importer (${worker}).`));
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [worker, ...(client ? [client] : [])], {
      env: { ...process.env, ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let result: SteamClientImport | null = null;
    let failure = "";
    let stderr = "";
    createInterface({ input: child.stdout }).on("line", (line) => {
      let event: WorkerEvent;
      try {
        event = JSON.parse(line) as WorkerEvent;
      } catch {
        return;
      }
      if (event.type === "progress") onProgress(event.message, event.percent);
      else if (event.type === "error") failure = event.message;
      else result = { revision: event.revision, reused: event.reused, failed: event.failed };
    });
    child.stderr.on("data", (chunk) => (stderr = (stderr + String(chunk)).slice(-4000)));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0 && result) resolvePromise(result);
      else reject(new Error(failure || `Steam client import failed (${code})\n${stderr.trim()}`));
    });
  });
}
