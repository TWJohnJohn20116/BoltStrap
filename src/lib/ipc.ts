import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

// ---------------------------------------------------------------------------
// Unified error contract (`src-tauri/src/error.rs`)
// ---------------------------------------------------------------------------

export const ERROR_CODES = [
  "CONFIG_READ_FAILED",
  "CONFIG_WRITE_FAILED",
  "DPAPI_ENCRYPT_FAILED",
  "DPAPI_DECRYPT_FAILED",
  "ACCOUNT_COOKIE_INVALID",
  "QUICK_LOGIN_EXPIRED",
  "AUTH_TICKET_FAILED",
  "ROBLOX_UPDATE_FAILED",
  "HARDLINK_FAILED",
  "MODPACK_INVALID_FORMAT",
  "FFLAG_NOT_ALLOWLISTED",
  "DIAGNOSTIC_PARSE_FAILED",
  "PROCESS_LAUNCH_FAILED",
  "NETWORK_ERROR",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

const ERROR_CODE_SET: ReadonlySet<string> = new Set<string>(ERROR_CODES);

export interface AppError {
  code: ErrorCode;
  details: string | null;
}

/**
 * Type guard that checks whether an unknown rejection from `invoke()` matches
 * the backend `AppError` envelope (`{ code, details }`).
 */
export function isAppError(err: unknown): err is AppError {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const candidate = err as Record<string, unknown>;
  if (typeof candidate.code !== "string" || !ERROR_CODE_SET.has(candidate.code)) {
    return false;
  }
  if (
    "details" in candidate &&
    candidate.details !== null &&
    candidate.details !== undefined &&
    typeof candidate.details !== "string"
  ) {
    return false;
  }
  return true;
}

// ---------------------------------------------------------------------------
// JSON value helper (`serde_json::Value`)
// ---------------------------------------------------------------------------

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

// ---------------------------------------------------------------------------
// Domain models (`src-tauri/src/models/*.rs`)
// ---------------------------------------------------------------------------

export type LanguageCode = "zh-TW" | "zh-CN" | "en";

export type SplashMode = "default" | "custom" | "silent";
export type SplashMediaType = "image" | "gif" | "video";
export type SplashProgressStyle = "bar" | "ring" | "hidden";

export interface AccountInfo {
  userId: string;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  isValid: boolean;
  lastUsedTs: number;
}

export interface QuickLoginSession {
  code: string;
  privateKey: string;
  expiresAtTs: number;
  createdAtTs: number;
}

export interface GameProfile {
  /** `null` = Global profile; non-null string = per-game override. */
  placeId: string | null;
  displayName: string;
  /** `null` = inherit global mod set; `[]` = explicitly mount nothing. */
  enabledModIds: string[] | null;
  fflags: Record<string, JsonValue>;
}

export interface FFlagOverride {
  name: string;
  value: JsonValue;
  enabled: boolean;
  source: "global" | "profile" | "modpack" | (string & {});
  description: string | null;
}

export interface SplashConfig {
  mode: SplashMode;
  mediaPath: string | null;
  mediaType: SplashMediaType | null;
  showLogo: boolean;
  progressStyle: SplashProgressStyle;
  blurPx: number;
  accentColor: string;
  customCss: string;
}

export interface OverlayConfig {
  enabled: boolean;
  toggleHotkey: string;
  /** `0.2` ~ `1.0`. */
  opacity: number;
  showRegion: boolean;
  showPing: boolean;
  showProfile: boolean;
  showPlaytime: boolean;
  showAccount: boolean;
  positionX: number;
  positionY: number;
}

export interface AppConfig {
  language: LanguageCode;
  minimizeToTray: boolean;
  skipPickerIfSingleAccount: boolean;
  multiInstanceEnabled: boolean;
  checkUpdatesOnStart: boolean;
  globalProfile: GameProfile;
  splash: SplashConfig;
  overlay: OverlayConfig;
}

export type FFlagValueType = "bool" | "int" | "float" | "string" | (string & {});

export interface FFlagDefinition {
  name: string;
  valueType: FFlagValueType;
  defaultValue: JsonValue;
  description: string;
  descriptionEn: string | null;
  category: string;
  allowlisted: boolean;
  minLauncherVersion: string | null;
  lastSyncedTs: number | null;
}

export type DiagnosticSeverity = "info" | "warning" | "error";

export interface DiagnosticIssue {
  id: string;
  severity: DiagnosticSeverity;
  titleKey: string;
  /** i18n key for the plain-language explanation, when the backend has one. */
  descriptionKey: string | null;
  detail: string;
  fixable: boolean;
  relatedPath: string | null;
}

export type ModCategory = "cursor" | "font" | "sound" | "skybox" | "bundle" | (string & {});

export interface ModPack {
  id: string;
  name: string;
  author: string;
  version: string;
  category: ModCategory;
  enabled: boolean;
  /** Lower number wins (`0` = highest priority). */
  priority: number;
  previewImage: string | null;
  fileCount: number;
}

export interface ModConflict {
  relativePath: string;
  winnerModId: string;
  shadowedModIds: string[];
}

export interface BoltPackFile {
  path: string;
  blake3: string | null;
  size: number | null;
}

export interface BoltPackManifest {
  schemaVersion: number;
  id: string;
  name: string;
  author: string;
  version: string;
  description: string | null;
  category: ModCategory;
  previewImage: string | null;
  homepage: string | null;
  minLauncherVersion: string | null;
  files: BoltPackFile[];
  createdAtTs: number | null;
}

export interface ActiveGameSession {
  pid: number;
  accountUsername: string;
  placeId: string;
  jobId: string | null;
  profileName: string;
  serverRegion: string | null;
  estimatedPingMs: number | null;
  startedAtTs: number;
}

export interface ServerInfo {
  jobId: string;
  region: string | null;
  estimatedPingMs: number | null;
  playerCount: number | null;
  maxPlayers: number | null;
}

export interface RecentGame {
  placeId: string;
  name: string;
  iconUrl: string | null;
  lastPlayedTs: number;
  lastAccountUsername: string | null;
  playtimeSeconds: number;
  isFavorite: boolean;
}

export interface SystemHealth {
  protocolHandlerOk: boolean;
  robloxInstalled: boolean;
  robloxVersion: string | null;
  latestRobloxVersion: string | null;
  updateAvailable: boolean;
  lockedFpsIssues: number;
  modConflictCount: number;
  accountsCount: number;
  multiInstanceHolderPid: number | null;
  lastCheckedTs: number;
}

// ---------------------------------------------------------------------------
// Events (`src-tauri/src/models/events.rs`)
// ---------------------------------------------------------------------------

export const EVENT_NAMES = {
  uriAccountPickerRequested: "uri-account-picker-requested",
  launchProgress: "launch-progress",
  focusedSessionChanged: "focused-session-changed",
  overlayInteractiveToggled: "overlay-interactive-toggled",
} as const;

export interface UriAccountPickerRequestedPayload {
  rawUri: string;
  placeId: string;
  shiftSafeMode: boolean;
}

export interface LaunchProgressPayload {
  stage: string;
  percent: number;
  messageKey: string;
}

export type FocusedSessionChangedPayload = ActiveGameSession | null;

export interface OverlayInteractiveToggledPayload {
  interactive: boolean;
}

export const ipcEvents = {
  onUriAccountPickerRequested(
    handler: (payload: UriAccountPickerRequestedPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<UriAccountPickerRequestedPayload>(
      EVENT_NAMES.uriAccountPickerRequested,
      (event) => handler(event.payload),
    );
  },

  onLaunchProgress(
    handler: (payload: LaunchProgressPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<LaunchProgressPayload>(EVENT_NAMES.launchProgress, (event) =>
      handler(event.payload),
    );
  },

  onFocusedSessionChanged(
    handler: (payload: FocusedSessionChangedPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<FocusedSessionChangedPayload>(
      EVENT_NAMES.focusedSessionChanged,
      (event) => handler(event.payload),
    );
  },

  onOverlayInteractiveToggled(
    handler: (payload: OverlayInteractiveToggledPayload) => void,
  ): Promise<UnlistenFn> {
    return listen<OverlayInteractiveToggledPayload>(
      EVENT_NAMES.overlayInteractiveToggled,
      (event) => handler(event.payload),
    );
  },
};

// ---------------------------------------------------------------------------
// Command parameter interfaces
// ---------------------------------------------------------------------------

export interface LaunchGameParams {
  placeId: string;
  jobId: string | null;
  accountIds: string[];
  safeMode: boolean;
}

export interface LaunchFromUriSelectionParams {
  rawUri: string;
  accountIds: string[];
}

export interface ExportBoltpackParams {
  modIds: string[];
  outputPath: string;
  meta: BoltPackManifest;
}

// ---------------------------------------------------------------------------
// 28 Type-safe Tauri IPC command wrappers (`src-tauri/src/commands/*.rs`)
// ---------------------------------------------------------------------------

export const ipc = {
  // Home / core (4)
  getRecentGames(): Promise<RecentGame[]> {
    return invoke<RecentGame[]>("get_recent_games");
  },

  launchGame(params: LaunchGameParams): Promise<number[]> {
    return invoke<number[]>("launch_game", {
      placeId: params.placeId,
      jobId: params.jobId,
      accountIds: params.accountIds,
      safeMode: params.safeMode,
    });
  },

  launchFromUriSelection(params: LaunchFromUriSelectionParams): Promise<number[]> {
    return invoke<number[]>("launch_from_uri_selection", {
      rawUri: params.rawUri,
      accountIds: params.accountIds,
    });
  },

  getSystemHealth(): Promise<SystemHealth> {
    return invoke<SystemHealth>("get_system_health");
  },

  // Accounts (5)
  listAccounts(): Promise<AccountInfo[]> {
    return invoke<AccountInfo[]>("list_accounts");
  },

  openWebviewLogin(): Promise<AccountInfo> {
    return invoke<AccountInfo>("open_webview_login");
  },

  startQuickLogin(): Promise<QuickLoginSession> {
    return invoke<QuickLoginSession>("start_quick_login");
  },

  pollQuickLogin(code: string, privateKey: string): Promise<AccountInfo | null> {
    return invoke<AccountInfo | null>("poll_quick_login", {
      code,
      privateKey,
    });
  },

  removeAccount(userId: string): Promise<void> {
    return invoke<void>("remove_account", { userId });
  },

  // Profiles (3)
  listProfiles(): Promise<GameProfile[]> {
    return invoke<GameProfile[]>("list_profiles");
  },

  saveProfile(profile: GameProfile): Promise<void> {
    return invoke<void>("save_profile", { profile });
  },

  deleteProfile(placeId: string): Promise<void> {
    return invoke<void>("delete_profile", { placeId });
  },

  // Mods (6)
  listMods(): Promise<ModPack[]> {
    return invoke<ModPack[]>("list_mods");
  },

  toggleMod(modId: string, enabled: boolean): Promise<ModConflict[]> {
    return invoke<ModConflict[]>("toggle_mod", { modId, enabled });
  },

  reorderMods(orderedModIds: string[]): Promise<ModConflict[]> {
    return invoke<ModConflict[]>("reorder_mods", { orderedModIds });
  },

  importModPackage(path: string): Promise<ModPack> {
    return invoke<ModPack>("import_mod_package", { path });
  },

  exportBoltpack(params: ExportBoltpackParams): Promise<void> {
    return invoke<void>("export_boltpack", {
      modIds: params.modIds,
      outputPath: params.outputPath,
      meta: params.meta,
    });
  },

  deleteMod(modId: string): Promise<void> {
    return invoke<void>("delete_mod", { modId });
  },

  // Engine / diagnostics (3)
  syncFflagAllowlist(): Promise<FFlagDefinition[]> {
    return invoke<FFlagDefinition[]>("sync_fflag_allowlist");
  },

  runDiagnostics(): Promise<DiagnosticIssue[]> {
    return invoke<DiagnosticIssue[]>("run_diagnostics");
  },

  fixDiagnosticIssue(issueId: string): Promise<void> {
    return invoke<void>("fix_diagnostic_issue", { issueId });
  },

  // Appearance / settings (3)
  getAppConfig(): Promise<AppConfig> {
    return invoke<AppConfig>("get_app_config");
  },

  saveAppConfig(config: AppConfig): Promise<void> {
    return invoke<void>("save_app_config", { config });
  },

  restoreCleanRoblox(): Promise<void> {
    return invoke<void>("restore_clean_roblox");
  },

  // Overlay (4)
  getFocusedSession(): Promise<ActiveGameSession | null> {
    return invoke<ActiveGameSession | null>("get_focused_session");
  },

  setOverlayInteractive(interactive: boolean): Promise<void> {
    return invoke<void>("set_overlay_interactive", { interactive });
  },

  overlayReconnect(pid: number): Promise<void> {
    return invoke<void>("overlay_reconnect", { pid });
  },

  overlayServerHop(pid: number): Promise<void> {
    return invoke<void>("overlay_server_hop", { pid });
  },
};
