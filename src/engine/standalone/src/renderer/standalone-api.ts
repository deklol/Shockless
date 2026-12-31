import type {
  CredentialsInput,
  ImportProgress,
  ImportProfileRequest,
  ImportUnbobbaRequest,
  SyncClientPackRequest,
  LauncherState,
  UpdateLauncherSettingsRequest,
} from "../common/types";

export interface StandaloneApi {
  getState(): Promise<LauncherState>;
  selectFolder(): Promise<string | null>;
  pickTlsFile(): Promise<string | null>;
  importProfile(request: ImportProfileRequest): Promise<LauncherState>;
  /** Decode the Steam install of Origins and build a profile from it. */
  importSteamClient(): Promise<LauncherState>;
  /** Build a profile from a Keystone client decoded by Unbobba (~/.unbobba/client/origins). */
  importUnbobba(request: ImportUnbobbaRequest): Promise<LauncherState>;
  syncClientPack(request: SyncClientPackRequest): Promise<LauncherState>;
  updateSettings(request: UpdateLauncherSettingsRequest): Promise<LauncherState>;
  setActiveProfile(profileId: string): Promise<LauncherState>;
  playProfile(profileId: string): Promise<LauncherState>;
  clearCache(): Promise<LauncherState>;
  saveCredentials(credentials: CredentialsInput | null): Promise<LauncherState>;
  clearCredentials(): Promise<LauncherState>;
  onImportProgress(listener: (progress: ImportProgress) => void): () => void;
}

declare global {
  interface Window {
    standalone?: StandaloneApi;
  }
}
