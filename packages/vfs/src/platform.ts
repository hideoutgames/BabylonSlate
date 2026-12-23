import { browserDeviceFacts, type BuildPlatform, type GameEnvironment } from "@haptic/core";
import type {
  DirEntry,
  FileStat,
  ProjectFolderHandle,
} from "@haptic/core";
import type { LibraryFolder } from "./library-folders";
import type { NativeHttpImageUpload } from "./native-http-port";

export type HostPlatform = "ios" | "android" | "electron" | "web";

/**
 * Preload bridges the Electron host installs on `globalThis.haptic`.
 * `userData` persists Engine Settings; `project` is the Node VFS IPC surface;
 * `library` reaches the app-owned user libraries under `userData/libraries`.
 */
export interface ElectronUserDataBridge {
  readSettings(): Promise<string | null>;
  writeSettings(json: string): Promise<void>;
}

/** Structured IPC failures preserve quota and I/O categories across Electron serialization. */
export type SaveGameBridgeResult<T> = { ok: true; value: T } | {
  ok: false; error: { name: string; message: string; code?: string };
};

export interface ElectronSaveGameBridge {
  read(key: string): Promise<SaveGameBridgeResult<string | null>>;
  write(key: string, text: string): Promise<SaveGameBridgeResult<void>>;
  remove(key: string): Promise<SaveGameBridgeResult<void>>;
  list(prefix: string): Promise<SaveGameBridgeResult<string[]>>;
  acquireLock(key: string): Promise<SaveGameBridgeResult<string>>;
  releaseLock(token: string): Promise<SaveGameBridgeResult<void>>;
}

export function getElectronSaveGameBridge(): ElectronSaveGameBridge | null {
  const host = globalThis as { haptic?: { saveGames?: ElectronSaveGameBridge } };
  return host.haptic?.saveGames ?? null;
}

export interface ElectronSecretsBridge {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /**
   * Source control and signing secrets only: false when this computer has no
   * secure OS encryption, so secrets are kept in memory until the app quits.
   */
  persistent?(): Promise<boolean>;
}

/**
 * `lfs:fetch`: a byte body crosses IPC as an `ArrayBuffer`, and a `binary`
 * answer as bytes. The main process never follows a redirect.
 */
export interface ElectronHttpBridge {
  fetch(request: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body?: string | ArrayBuffer;
    upload?: NativeHttpImageUpload;
    responseType?: "text" | "binary";
  }): Promise<{
    status: number;
    bodyText: string;
    bodyBytes?: Uint8Array;
    headers?: Record<string, string>;
  }>;
}

export interface ElectronProjectBridge {
  pickProjectFolder(): Promise<ProjectFolderHandle>;
  /** Choose Folder… for a missing project folder: the picker, keeping the pick in main; the picked folder's project.json text, or null. */
  pickRelocation(): Promise<{ manifest: string | null }>;
  /** Binds the window's project to the folder `pickRelocation` kept (once), restarting the folder watch there. */
  commitRelocation(): Promise<ProjectFolderHandle>;
  openDocumentsProject(name: string): Promise<ProjectFolderHandle>;
  openKnownFolder(handle: ProjectFolderHandle): Promise<ProjectFolderHandle>;
  listProjects(): Promise<ProjectFolderHandle[]>;
  /** The `project.json` text of a Projects Folder project, open or not; main refuses picked folders. */
  readStoredManifest(handle: ProjectFolderHandle): Promise<string>;
  /** Projects Folder projects only; main refuses picked folders. */
  deleteProject(handle: ProjectFolderHandle): Promise<void>;
  releaseFolder(): Promise<void>;
  readBinary(path: string): Promise<ArrayBuffer>;
  readBinaryRange(path: string, offset: number, length: number, expectedRevision?: string): Promise<Omit<import("@haptic/core").StorageRangeRead, "bytes"> & { bytes: ArrayBuffer; error?: string; errorCode?: "source-revision-changed" | "not-found" }>;
  /** `expectedRevision` as `StorageWriteOptions.expectedRevision`; resolves the written revision. */
  writeBinary(path: string, data: ArrayBuffer, expectedRevision: string | null | undefined): Promise<import("@haptic/core").StorageWriteResult>;
  exists(path: string): Promise<boolean>;
  readdir(path: string): Promise<DirEntry[]>;
  /** Staged write files directly in `path` (`NodeStorageAdapter.listStagedWrites`). */
  listStagedWrites(path: string): Promise<DirEntry[]>;
  mkdir(path: string, recursive?: boolean): Promise<void>;
  remove(path: string): Promise<void>;
  stat(path: string): Promise<FileStat>;
}

/**
 * File operations on one app-owned user library (see `library-folders.ts`).
 * The first argument is the library scope; the desktop main process refuses
 * any other folder and offers no picker, listing or reopen for libraries.
 */
export type ElectronLibraryBridge = {
  [K in "readBinary" | "readBinaryRange" | "writeBinary" | "exists" | "readdir" | "mkdir" | "remove" | "stat"]:
    (scope: LibraryFolder, ...args: Parameters<ElectronProjectBridge[K]>) => ReturnType<ElectronProjectBridge[K]>;
};

export function getElectronLibraryBridge(): ElectronLibraryBridge | null {
  const host = globalThis as {
    haptic?: { library?: ElectronLibraryBridge };
  };
  return host.haptic?.library ?? null;
}

export function getElectronUserDataBridge(): ElectronUserDataBridge | null {
  const host = globalThis as {
    haptic?: { userData?: ElectronUserDataBridge };
  };
  return host.haptic?.userData ?? null;
}

export function getElectronProjectBridge(): ElectronProjectBridge | null {
  const host = globalThis as {
    haptic?: { project?: ElectronProjectBridge };
  };
  return host.haptic?.project ?? null;
}

export function getElectronSecretsBridge(): ElectronSecretsBridge | null {
  const host = globalThis as {
    haptic?: { secrets?: ElectronSecretsBridge };
  };
  return host.haptic?.secrets ?? null;
}

/** Separate host store: account credentials must never use plaintext fallback. */
export function getElectronAccountSecretsBridge(): ElectronSecretsBridge | null {
  const host = globalThis as {
    haptic?: { accountSecrets?: ElectronSecretsBridge };
  };
  return host.haptic?.accountSecrets ?? null;
}

/** The desktop save dialog: writes `data` where the user chooses; false when they cancel. */
export interface ElectronFileBridge {
  save(name: string, data: ArrayBuffer): Promise<boolean>;
}

export function getElectronFileBridge(): ElectronFileBridge | null {
  const host = globalThis as { haptic?: { files?: ElectronFileBridge } };
  return host.haptic?.files ?? null;
}

/** A `files:transfer` request: the window's open project's file `path` to or from `url`; see `NativeFileTransferRequest`. */
export interface ElectronFileTransferRequest {
  id: string;
  method: "GET" | "PUT";
  url: string;
  headers: Record<string, string>;
  path: string;
  expected?: { size: number; sha256: string };
}

/** `files:transfer` answers a failure as data, since a rejected invoke carries only its message. */
export type ElectronFileTransferResult =
  | { status: number; bytes: number; sha256: string }
  | { error: string; errorCode?: "transfer-mismatch" | "transfer-cancelled" | "transfer-refused" };

/** The desktop main process's file transfer, confined to the window's open project (`folderId` must be it). */
export interface ElectronFileTransferBridge {
  transfer(folderId: string, request: ElectronFileTransferRequest): Promise<ElectronFileTransferResult>;
  cancel(id: string): Promise<void>;
  /** Progress events of this window's transfers; returns the unsubscribe. */
  onProgress(listener: (id: string, bytes: number) => void): () => void;
}

export function getElectronFileTransferBridge(): ElectronFileTransferBridge | null {
  const host = globalThis as { haptic?: { fileTransfer?: ElectronFileTransferBridge } };
  return host.haptic?.fileTransfer ?? null;
}

export function getElectronHttpBridge(): ElectronHttpBridge | null {
  const host = globalThis as {
    haptic?: { http?: ElectronHttpBridge };
  };
  return host.haptic?.http ?? null;
}

/** The desktop app's own Electron runtime, for packaging games for the OS it runs on. */
export interface ElectronGameShellBridge {
  /** Node's `process.platform` and `process.arch` of the running app. */
  platform: string;
  arch: string;
  /** This app's Electron files named as the release lists them, zipped in that layout; refused unless `electronVersion` is the app's. */
  runtime(files: string[], electronVersion: string): Promise<Uint8Array>;
  /** macOS only: Developer ID Application identities in this Mac's keychain. */
  macIdentities(): Promise<string[]>;
  /** macOS only: packages, signs and (with a profile) notarizes a macOS game; see `apps/desktop/src/mac-game-package.ts`. */
  packageMac(request: ElectronMacGameRequest): Promise<{ fileName: string; bytes: Uint8Array; notarized: boolean }>;
  /**
   * This computer's Android packaging settings and the JDK and Android SDK
   * they find, after one change: a native picker for a folder or keystore
   * (the main process keeps the path), a reset to finding it, or the key alias.
   */
  androidSettings(change: AndroidPackagingChange | null): Promise<AndroidPackagingStatus>;
  /** Builds and signs an Android game with those settings; see `apps/desktop/src/android-game-package.ts`. */
  packageAndroid(request: ElectronAndroidGameRequest): Promise<{ fileName: string; bytes: Uint8Array; debugSigned: boolean }>;
  /** macOS only: this Mac's Xcode version, or why iOS games cannot be built here. */
  iosToolchain(): Promise<{ version: string | null; problems: string[] }>;
  /** macOS only: builds, signs and exports an iOS game with Xcode; see `apps/desktop/src/ios-game-package.ts`. */
  packageIos(request: ElectronIosGameRequest): Promise<{ fileName: string; bytes: Uint8Array }>;
}

export interface ElectronIosGameRequest {
  game: [string, Uint8Array][];
  name: string;
  appId: string;
  version: string;
  buildNumber: number;
  /** App Store: for TestFlight and the App Store. Development: for the team's registered devices. */
  format: "app-store" | "development";
  /** The App Icon as an opaque 1024 px PNG, or null. */
  icon: Uint8Array | null;
  /** The Apple Developer team Xcode signs for (Engine Settings `iosSigning`). */
  teamId: string;
}

export type AndroidPackagingChange =
  | { pick: "java" | "sdk" | "keystore" }
  | { clear: "java" | "sdk" | "keystore" }
  | { alias: string };

export interface AndroidPackagingStatus {
  /** Chosen folders; null finds them. */
  java: string | null;
  sdk: string | null;
  /** Null signs with Android's debug key. */
  keystore: string | null;
  alias: string;
  /** What packaging would use: both found, or why not. */
  toolchain: { javaHome: string | null; javaVersion: number | null; sdk: string | null; problems: string[] };
}

export interface ElectronAndroidGameRequest {
  game: [string, Uint8Array][];
  name: string;
  appId: string;
  version: string;
  buildNumber: number;
  format: "apk" | "aab";
  /** App Icon PNGs at the Android launcher sizes, or null for the system's default icon. */
  icon: [number, Uint8Array][] | null;
}

export interface ElectronMacGameRequest {
  game: [string, Uint8Array][];
  name: string;
  appId: string;
  version: string;
  buildNumber: number;
  gameId: string;
  /** The App Icon as an `.icns`, or null for Electron's. */
  icon: Uint8Array | null;
  identity: string | null;
  notaryProfile: string;
}

export function getElectronGameShellBridge(): ElectronGameShellBridge | null {
  const host = globalThis as {
    haptic?: { gameShell?: ElectronGameShellBridge };
  };
  return host.haptic?.gameShell ?? null;
}

export function isElectronHost(): boolean {
  return getElectronUserDataBridge() !== null;
}

/**
 * The iOS and Android shells inject the Capacitor bridge (`window.Capacitor`, with `getPlatform`) before any page
 * script runs, and `@capacitor/core` installs the same global when it loads. Reading the global keeps this check free
 * of `@capacitor/core`, so a web or desktop game never loads it.
 */
function capacitorPlatform(): string | undefined {
  return (globalThis as { Capacitor?: { getPlatform?: () => string } }).Capacitor?.getPlatform?.();
}

export function getHostPlatform(): HostPlatform {
  const platform = capacitorPlatform();
  if (platform === "ios" || platform === "android") return platform;
  if (isElectronHost()) return "electron";
  return "web";
}

/**
 * The platform this editor plays games as, for platform directives: the iOS or Android app, the desktop app's
 * operating system, or the web.
 */
export function editorBuildPlatform(): BuildPlatform {
  const host = getHostPlatform();
  if (host === "ios" || host === "android") return host;
  if (host === "electron") {
    const platform = getElectronGameShellBridge()?.platform;
    if (platform === "win32") return "windows";
    if (platform === "darwin") return "macos";
    if (platform === "linux") return "linux";
  }
  return "web";
}

export function isMobilePlatform(): boolean {
  const platform = getHostPlatform();
  return platform === "ios" || platform === "android";
}

/**
 * The device facts editor Play reports to its scripts (Get Platform, Is Touch Device). The
 * native apps name their OS directly; a browser's comes from its user agent.
 */
export function deviceEnvironment(): Pick<GameEnvironment, "platform" | "touchDevice"> {
  const facts = browserDeviceFacts(typeof navigator === "undefined" ? undefined : navigator);
  const host = getHostPlatform();
  if (host === "ios") return { ...facts, platform: "iOS" };
  if (host === "android") return { ...facts, platform: "Android" };
  return facts;
}

/** iPhone or iPad, in the iOS app or a browser. iPadOS Safari and WKWebView report a Mac; touch support gives it away. */
export function isAppleMobileOperatingSystem(): boolean {
  if (getHostPlatform() === "ios") return true;
  if (typeof navigator === "undefined") return false;
  const userAgent = navigator.userAgent ?? "";
  if (/iPhone|iPad|iPod/.test(userAgent)) return true;
  return /Macintosh/.test(userAgent) && (navigator.maxTouchPoints ?? 0) > 1;
}
