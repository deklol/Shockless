import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { ipcMain, type WebContents } from "electron";
import { steamLoginBundle } from "./profilePaths.js";

// Steam login for the game window. The Steam code is shockless-app's: scripts/build-steam-login.mjs
// bundles it into resources/steam (with the helper executables and the game window's preload),
// the same way the profile compiler gets into resources/compiler.

interface SteamBridge {
  readonly ready: boolean;
  start(): Promise<void>;
  stop(): void;
  call(method: string): number | string;
}

interface SteamBundle {
  readonly STEAM_GUEST_IPC_CHANNEL: string;
  readonly SteamBridgeManager: new (helperDirectory: string) => SteamBridge;
  isSteamGuestMethod(value: unknown): value is string;
  unavailableSteamGuestResult(method: string): number | string;
}

export class SteamLogin {
  private bridge: SteamBridge | null = null;

  /** isGame: whether a sender is the game window, the only page that may ask for a ticket. */
  constructor(private readonly isGame: (sender: WebContents) => boolean) {}

  /** The game window's preload, or null when Steam login wasn't built (non-Windows). */
  get preload(): string | null {
    const file = join(dirname(steamLoginBundle()), "steam-guest-preload.cjs");
    return existsSync(file) ? file : null;
  }

  /** Connects to the running Steam client; rejects with a message for the user if it can't. */
  async start(): Promise<void> {
    this.bridge ??= await this.load();
    await this.bridge.start();
  }

  stop(): void {
    this.bridge?.stop();
  }

  private async load(): Promise<SteamBridge> {
    const file = steamLoginBundle();
    if (!existsSync(file)) throw new Error("Steam login isn't built: run npm run compile in src/engine/standalone.");
    const bundle = (await import(pathToFileURL(file).href)) as SteamBundle;
    const bridge = new bundle.SteamBridgeManager(dirname(file));
    ipcMain.on(bundle.STEAM_GUEST_IPC_CHANNEL, (event, method: unknown) => {
      if (!bundle.isSteamGuestMethod(method)) event.returnValue = 0;
      else if (!this.isGame(event.sender) || !bridge.ready) event.returnValue = bundle.unavailableSteamGuestResult(method);
      else event.returnValue = bridge.call(method);
    });
    return bridge;
  }
}
