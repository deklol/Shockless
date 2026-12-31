export type StageState = "pending" | "running" | "done" | "warning" | "failed" | "skipped";

export type ProfileImportStage =
  | "validate"
  | "sanitize"
  | "projectorrays"
  | "index-casts"
  | "text-fields"
  | "materialize-bitmaps"
  | "generate-scripts"
  | "validate-profile";

export interface ImportProgress {
  readonly stage: ProfileImportStage;
  readonly state: StageState;
  readonly message: string;
  readonly detail?: string;
  readonly percent: number;
  readonly current?: number;
  readonly total?: number;
  readonly elapsedMs?: number;
  readonly bytesProcessed?: number;
  readonly bytesTotal?: number;
  readonly workers?: number;
  readonly cacheHits?: number;
  readonly cacheMisses?: number;
  readonly reusedBytes?: number;
  readonly etaMs?: number;
}

export interface RuntimeProfilePaths {
  readonly client: string;
  readonly extracted: string;
  readonly runtimeData: string;
  readonly assets: string;
  readonly scripts: string;
  readonly report: string;
}

export interface RuntimeReadiness {
  readonly ready: boolean;
  readonly reason?: string;
  readonly missingFiles: string[];
  readonly executableScriptsSupported?: boolean;
  readonly executableScriptVersion?: string;
  readonly assetReferences?: number;
  readonly assetFilesReady?: number;
  readonly assetFilesMissing?: number;
  readonly assetFilesInvalid?: number;
  readonly validation?: ProfileValidationSummary;
  /** Unbobba profiles only: why the profile no longer matches its store revision (rebuilt at launch). */
  readonly stale?: string;
}

export interface ProfileValidationSummary {
  readonly ready: boolean;
  readonly launchable: boolean;
  readonly materializedReferenceComplete: boolean;
  readonly sourceExtractionComplete: boolean;
  readonly fidelityComplete: boolean;
  readonly errorCount: number;
  readonly warningCount: number;
  readonly checkCount: number;
}

export interface RuntimeProfile {
  readonly id: string;
  readonly profileRoot?: string;
  readonly displayName: string;
  readonly versionId: string;
  readonly buildNumber: number | null;
  readonly versionCheckBuild: number;
  readonly importedAt: string;
  readonly sourceFolderName: string;
  readonly entryMovie: string;
  readonly alternateEntryMovies: string[];
  readonly status: "imported" | "failed";
  readonly fixedStage: boolean;
  readonly resizablePresentation: boolean;
  readonly paths: RuntimeProfilePaths;
  readonly runtime: RuntimeReadiness;
  readonly importReportPath: string;
  readonly runtimeDataSchemaVersion?: number;
  readonly sourceFingerprint?: string;
  readonly pipelineFingerprint?: string;
  readonly artifactCacheKey?: string;
  /** Size the stage is shown at when it isn't 960x540 (Keystone habbo-xl: 1920x1080). */
  readonly presentation?: { readonly width: number; readonly height: number };
  /** Set for profiles built from an Unbobba store revision (a decoded Keystone client). */
  readonly unbobba?: UnbobbaProfileSource;
  /** Set for profiles that are a client pack (tools/client-pack.ts), not built here. */
  readonly pack?: ClientPackSource;
}

/** Where a client pack came from. A pack carries all its files, so no local store backs it. */
export interface ClientPackSource {
  readonly versionId: string;
  /** Which build of that version (tools/client-pack.ts writes each to its own directory). */
  readonly buildId?: string;
  readonly createdAt: string;
  /** The hotel's client.json the pack was downloaded from, when it was. */
  readonly source?: string;
  readonly downloadedAt?: string;
}

export interface UnbobbaProfileSource {
  readonly importerVersion?: number;
  readonly revision: string;
  readonly build: string | null;
  readonly exeSha256: string;
  readonly unbobbaVersion: string;
  readonly importedAt: string;
  readonly store: string;
  readonly entryMovie: { readonly name: string };
  /** Set when the profile's hh_furni_* casts were assembled from Unbobba's furniture store. */
  readonly furniture?: {
    readonly casts: string;
    readonly bundles: number;
    readonly indexFetchedAt: string | null;
    readonly stamp: string | null;
  };
}

/** One imported revision in the Unbobba store (~/.unbobba/client/origins). */
export interface UnbobbaRevisionSummary {
  readonly revision: string;
  readonly build: string | null;
  readonly versionCheck: number | null;
  readonly importedAt: string;
  readonly entryMovies: readonly {
    readonly name: string;
    readonly displayWidth: number;
    readonly displayHeight: number;
    readonly default: boolean;
  }[];
}

export interface UnbobbaStoreState {
  readonly clientsRoot: string;
  readonly revisions: readonly UnbobbaRevisionSummary[];
  readonly selected: { readonly revision: string; readonly entryMovie: string | null } | null;
  readonly error?: string;
}

/** A hotel's client.json (see main/clientPack.ts): download the client pack it announces. */
export interface SyncClientPackRequest {
  readonly clientUrl: string;
}

export interface ImportUnbobbaRequest {
  readonly revision: string | null;
  readonly entryMovie: string | null;
}

export interface ImportReport {
  readonly profileId: string;
  readonly generatedAt: string;
  readonly runtimeDataSchemaVersion?: number;
  readonly sourceFolderName: string;
  readonly versionCheckBuild: number;
  readonly entryMovie: string;
  readonly alternateEntryMovies: string[];
  readonly skippedZeroByteFiles: string[];
  readonly warnings: string[];
  readonly source?: {
    readonly fingerprint: string;
    readonly fileCount: number;
    readonly byteCount: number;
  };
  readonly pipelineFingerprint?: string;
  readonly performance?: {
    readonly totalMs: number;
    readonly cacheHit: boolean;
  };
  readonly stages: ImportProgress[];
  readonly projectorrays: {
    readonly executable: string;
    readonly exitCode: number | null;
    readonly logPath: string;
    readonly versionOutput: string;
  };
  readonly runtime: RuntimeReadiness;
  readonly profileValidation?: ProfileValidationSummary;
  readonly assets?: {
    readonly referenced: number;
    readonly copied: number;
    readonly reused: number;
    readonly missing: number;
    readonly invalid: number;
  };
}

export interface LauncherSettings {
  readonly activeProfileId: string | null;
  readonly fixedStage: boolean;
  readonly resizablePresentation: boolean;
  readonly customHotelView: boolean;
  /** Offer Steam login in the client, with tickets from the local Steam client. */
  readonly steamLogin: boolean;
  readonly rememberCredentials: boolean;
  readonly versionCheckBuild: number | null;
  /** Game server the relay connects to (e.g. an emulator); null uses the relay's default. */
  readonly serverHost: string | null;
  readonly serverPort: number | null;
  /**
   * mTLS for the relay upstream (private archival servers).
   * Keystone presents a PKCS#12 client identity; PEM cert/key is an optional fallback.
   */
  readonly upstreamTls: boolean;
  readonly upstreamTlsPfxPath: string | null;
  /** PKCS#12 container password (same role as Keystone's client identity unlock). */
  readonly upstreamTlsPfxPassword: string | null;
  /** PEM trust anchor bundle for server verification (Keystone embeds these). */
  readonly upstreamTlsTrustPath: string | null;
  readonly upstreamTlsCertPath: string | null;
  readonly upstreamTlsKeyPath: string | null;
}

/** TLS material passed from launcher settings into the origins relay. */
export type RelayUpstreamTls =
  | {
      readonly enabled: true;
      readonly kind: "pkcs12";
      readonly pfxPath: string;
      readonly pfxPassword: string;
      readonly trustPath: string | null;
    }
  | {
      readonly enabled: true;
      readonly kind: "pem";
      readonly certPath: string;
      readonly keyPath: string;
      readonly trustPath: string | null;
    };

/** Where the relay's TCP upstream points, and which source chose it. */
export interface RelayUpstream {
  readonly host: string;
  readonly port: number;
  readonly source: "env" | "settings" | "profile" | "default";
}

export interface LauncherState {
  readonly cacheRoot: string;
  readonly clientsRoot?: string;
  readonly profiles: RuntimeProfile[];
  readonly settings: LauncherSettings;
  readonly credentialsSaved: boolean;
  /** Keystone clients decoded by Unbobba, available to build profiles from. */
  readonly unbobba?: UnbobbaStoreState;
  readonly upstream?: RelayUpstream;
}

export interface ImportProfileRequest {
  readonly clientRoot: string;
  readonly fixedStage: boolean;
  readonly resizablePresentation: boolean;
  readonly customHotelView?: boolean;
  readonly versionCheckBuild?: number | null;
}

export interface UpdateLauncherSettingsRequest {
  readonly fixedStage?: boolean;
  readonly resizablePresentation?: boolean;
  readonly customHotelView?: boolean;
  readonly steamLogin?: boolean;
  readonly versionCheckBuild?: number | null;
  readonly serverHost?: string | null;
  readonly serverPort?: number | null;
  readonly upstreamTls?: boolean;
  readonly upstreamTlsPfxPath?: string | null;
  readonly upstreamTlsPfxPassword?: string | null;
  readonly upstreamTlsTrustPath?: string | null;
  readonly upstreamTlsCertPath?: string | null;
  readonly upstreamTlsKeyPath?: string | null;
}

export interface CredentialsInput {
  readonly email: string;
  readonly password: string;
}

export const DEFAULT_VERSION_CHECK_BUILD = 1128;
/** The relay's built-in upstream (Sulake's server), used when nothing else is set. */
export const DEFAULT_RELAY_UPSTREAM_HOST = "game-ous.habbo.com";
export const DEFAULT_RELAY_UPSTREAM_PORT = 40001;
export const ORIGINS_MINIMUM_BUILD_NUMBER = 306;
export const PROFILE_RUNTIME_DATA_SCHEMA_VERSION = 4;
