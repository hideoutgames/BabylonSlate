import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { isLibraryFolder } from "@haptic/vfs/library-folders";
import { StorageNotFoundError } from "@haptic/core";
import { isValidAppId } from "@haptic/core/app-identity";
import { isRuntimeFileName, MAX_RUNTIME_FILES } from "./game-runtime";
import { ANDROID_ICON_SIZES, MAX_ANDROID_VERSION_CODE } from "@haptic/exporter/native-android";
import { isValidTeamId } from "@haptic/exporter/native-ios";
import thirdPartySourceLinks from "./third-party-source-links.json";

/** Largest payload one project IPC call may move through the main process. */
export const MAX_IPC_BYTES = 512 * 1024 * 1024;
/** The largest App Icon `.icns` a macOS game request carries. */
const MAX_APP_ICON_BYTES = 32 * 1024 * 1024;

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw new Error("Invalid desktop request");
}

/** A file under `root` that `app://<host>/<path>` names; anything that could leave `root` is refused. */
function bundledFile(rawUrl: string, root: string, host: string): string {
  // Check before WHATWG URL normalization can erase dot segments.
  const decoded = decodeURIComponent(rawUrl);
  requireValue(!/[\\%]/.test(decoded) && !decoded.includes("\0"));
  requireValue(!decoded.split(/[/?#]/).some(part => part === ".." || part === "."));
  const url = new URL(rawUrl);
  requireValue(url.protocol === "app:" && url.host === host && !url.username && !url.password);
  const pathname = decodeURIComponent(url.pathname);
  requireValue(!pathname.includes(":"));
  // Win32 drops trailing dots and spaces from each segment, so `.. ` would
  // reach the filesystem as a parent reference. No bundled name ends that way.
  requireValue(!pathname.split("/").some(part => /[. ]$/.test(part)));
  const file = resolve(root, pathname === "/" ? "index.html" : pathname.slice(1));
  const within = relative(resolve(root), file);
  requireValue(within !== ".." && !within.startsWith("..") && !isAbsolute(within));
  return file;
}

/** Where the documentation site is bundled with the editor, under `app://babylonslate/`. */
export const DOCS_PATH = "/docs/";

/**
 * The editor's bundled file for an `app://babylonslate/` URL. The documentation site's clean URLs resolve as its
 * static host resolves them: `guide/` is `guide/index.html` and `guide/intro` is `guide/intro.html`.
 */
export function rendererFile(rawUrl: string, root: string): string {
  const file = bundledFile(rawUrl, root, "babylonslate");
  const { pathname } = new URL(rawUrl);
  if (!pathname.startsWith(DOCS_PATH)) return file;
  if (pathname.endsWith("/")) return resolve(file, "index.html");
  return /\.[A-Za-z0-9]+$/.test(pathname) ? file : `${file}.html`;
}

/** Whether a URL is a page of the bundled documentation site, which the editor's Documentation tab frames. */
export function isDocsUrl(rawUrl: string): boolean {
  const url = bundledUrl(rawUrl);
  return url !== null && url.pathname.startsWith(DOCS_PATH);
}

/** An exported game's file for an `app://game/` URL, under its `resources/game` folder. */
export function gameFile(rawUrl: string, root: string): string {
  return bundledFile(rawUrl, root, GAME_HOST);
}

/**
 * The origin Preview Build's player runs at. It differs from the editor's
 * (`app://babylonslate`), so project code in the Preview frame cannot reach
 * the editor's window, its preload bridge or its storage.
 */
export const PREVIEW_HOST = "preview";
export const EDITOR_ORIGIN = "app://babylonslate";

/** The bundled player's file for an `app://preview/player/` URL; nothing else of the renderer is served there. */
export function previewFile(rawUrl: string, root: string): string {
  const file = bundledFile(rawUrl, root, PREVIEW_HOST);
  const within = relative(resolve(root, "player"), file);
  requireValue(within !== "" && !within.startsWith("..") && !isAbsolute(within));
  return file;
}

/** The origin an exported desktop game runs at. */
export const GAME_HOST = "game";

/** Whether a URL is the exported game's own page or a file beside it. */
export function isGameUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "app:" && url.host === GAME_HOST && !url.username && !url.password;
  } catch { return false; }
}

/** Web permissions an exported game's own page may use: full screen and pointer lock. */
export function allowsGamePermission(permission: string, requestingUrl: string): boolean {
  return (permission === "fullscreen" || permission === "pointerLock") && isGameUrl(requestingUrl);
}

/** Links a game opens leave the game for the system browser over HTTP(S); anything else is denied. */
export function gameExternalUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function bundledUrl(rawUrl: string, host = "babylonslate"): URL | null {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "app:" && url.host === host && !url.username && !url.password ? url : null;
  } catch { return null; }
}

export function isEditorSender(rawUrl: string, mainFrame: boolean): boolean {
  const url = bundledUrl(rawUrl);
  return mainFrame && url !== null && ["/", "/index.html"].includes(url.pathname);
}

/** An IPC event as Electron hands it to `ipcMain.handle`: the sending page and the frame that sent it. */
export interface IpcSenderEvent {
  readonly sender: { readonly id: number; readonly mainFrame: unknown };
  readonly senderFrame: { readonly url: string; readonly parent: unknown } | null;
}

/**
 * Only the editor page's own top frame may call privileged IPC: the sending
 * page must be an editor window, the frame its main frame with no parent, and
 * the frame's document the editor at `app://babylonslate/`. A subframe is
 * refused even when it is same-origin with the editor.
 */
export function isEditorIpcSender(event: IpcSenderEvent, editorWindows: ReadonlySet<number>): boolean {
  const frame = event.senderFrame;
  return editorWindows.has(event.sender.id) && frame !== null && frame === event.sender.mainFrame &&
    frame.parent === null && isEditorSender(frame.url, true);
}

/** A subframe may only host the bundled Preview player, at its own origin. */
export function isPreviewFrameUrl(rawUrl: string): boolean {
  const url = bundledUrl(rawUrl, PREVIEW_HOST);
  return url !== null && ["/player/", "/player/index.html"].includes(url.pathname);
}

/** Whether a URL belongs to the Preview origin, where project code runs. */
export function isPreviewUrl(rawUrl: string): boolean {
  return bundledUrl(rawUrl, PREVIEW_HOST) !== null;
}

/** RevenueCat Web Billing checkout and its Stripe payment frames. */
const BILLING_FRAME_HOSTS = [/(^|\.)stripe\.com$/, /(^|\.)stripe\.network$/, /(^|\.)revenuecat\.com$/, /^pay\.rev\.cat$/];

/** A subframe may host Web Billing checkout over HTTPS. */
export function isBillingFrameUrl(rawUrl: string): boolean {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && BILLING_FRAME_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}

/** Haptic's site, for pricing and plan details. */
const HAPTIC_SITE_HOST = /(^|\.)haptic\.no$/;
/** App Store and Google Play subscription management, for plans bought in the mobile apps. */
const STORE_MANAGEMENT_HOSTS = new Set(["apps.apple.com", "play.google.com"]);
/** GitHub's and gitlab.com's device sign-in pages, where the user enters the code Source Control shows. */
const DEVICE_SIGN_IN_PAGES = new Set(["https://github.com/login/device", "https://gitlab.com/oauth/device"]);
/** The published documentation site, which Open in Browser opens (HAPTIC_DOCS_URL in apps/editor/src/lib/documentation.ts). */
const DOCS_SITE = { origin: "https://hideoutgames.github.io", path: "/BabylonSlate/docs/" };
/** The repository's files and folders, which documentation pages link to (GITHUB_BLOB_BASE in apps/docs/src/rewrite-repo-links.ts). */
const REPOSITORY_PAGES = /^\/hideoutgames\/BabylonSlate\/(blob|tree)\/main\//;
/** The Homepage's Discord invite (HAPTIC_DISCORD_URL in apps/editor/src/components/homepage-discord-badge.tsx). */
const COMMUNITY_LINKS = new Set(["https://discord.gg/7uPR4JK5q3"]);
/** Each bundled package's source link, which Third-Party Notices offers: these exact pages and no others. */
const NOTICE_SOURCE_LINKS = new Set<string>(thirdPartySourceLinks);

/**
 * Links the editor hands to the system browser or mail client: Haptic's site and documentation,
 * its Discord invite, the bundled packages' source pages, Web Billing and store subscription pages and
 * the GitHub and GitLab device sign-in pages over HTTPS, and mailto. Anything else stays denied, so project
 * scripts in the Preview frame cannot open arbitrary sites.
 */
export function externalOpenUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (url.protocol === "mailto:") return safeMailto(url.href);
    if (url.protocol !== "https:" || url.username || url.password) return null;
    return HAPTIC_SITE_HOST.test(url.hostname) ||
      STORE_MANAGEMENT_HOSTS.has(url.hostname) ||
      isBillingFrameUrl(url.href) ||
      (url.origin === DOCS_SITE.origin && url.pathname.startsWith(DOCS_SITE.path)) ||
      (url.origin === "https://github.com" && REPOSITORY_PAGES.test(url.pathname)) ||
      COMMUNITY_LINKS.has(url.href) ||
      NOTICE_SOURCE_LINKS.has(url.href) ||
      (DEVICE_SIGN_IN_PAGES.has(`${url.origin}${url.pathname}`) && !url.search && !url.hash)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** The longest mailto link handed to the mail client; the editor's own are far shorter. */
export const MAX_MAILTO_LENGTH = 2048;
/** C0 controls, DEL and C1 controls. */
function hasControlCharacter(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) return true;
  }
  return false;
}

/** A mailto link within the length limit with no control character, written or percent-encoded (header injection). */
function safeMailto(href: string): string | null {
  if (href.length > MAX_MAILTO_LENGTH || hasControlCharacter(href)) return null;
  let decoded: string;
  try { decoded = decodeURIComponent(href); } catch { return null; }
  return hasControlCharacter(decoded) ? null : href;
}

/**
 * What a `window.open` from an editor window may open outside the app: the
 * {@link externalOpenUrl} allowlist, never for a request the Preview origin
 * made. The Preview iframe's sandbox already withholds popups; this check
 * also refuses one whose referrer names the Preview origin.
 */
export function windowOpenExternalUrl(details: { url: string; referrer?: { url?: string } }): string | null {
  if (isPreviewUrl(details.referrer?.url ?? "")) return null;
  return externalOpenUrl(details.url);
}

/** Where Clerk returns the system browser after a third-party sign-in. */
const AUTH_CALLBACK_URL = "haptic://sso-callback";
/** Sign-in pages of the social providers the editor offers. */
const AUTH_PROVIDER_HOSTS = new Set(["github.com", "discord.com", "accounts.google.com"]);

/** A provider sign-in page the system browser may open, normalized, or null. */
export function authProviderUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && !url.username && !url.password &&
      AUTH_PROVIDER_HOSTS.has(url.hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/** A deep link from the operating system, when it is the sign-in callback. */
export function authCallbackUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "haptic:" && url.host === "sso-callback" ? url.href : null;
  } catch {
    return null;
  }
}

/** A frame and its ancestors, as Electron's `WebFrameMain` exposes them. */
export interface FrameChain {
  readonly url: string;
  readonly parent: FrameChain | null;
}

/** Whether a frame is the Preview player or sits inside it, where project scripts run. */
export function insidePreviewFrame(frame: FrameChain | null | undefined): boolean {
  for (let current = frame ?? null; current; current = current.parent) {
    if (isPreviewFrameUrl(current.url)) return true;
  }
  return false;
}

/**
 * The editor frame may write the clipboard, and it and the Preview player may lock the mouse to the game; every other
 * permission is denied.
 */
export function allowsEditorPermission(permission: string, requestingUrl: string, mainFrame: boolean): boolean {
  if (permission === "pointerLock") return isEditorSender(requestingUrl, mainFrame) || (!mainFrame && isPreviewFrameUrl(requestingUrl));
  return permission === "clipboard-sanitized-write" && isEditorSender(requestingUrl, mainFrame);
}

/**
 * Canonical folder a project id may reopen without the picker: a folder directly
 * inside the canonical `projectsHome`, or one granted through the folder picker.
 * The desktop host only issues `node:` ids, so any other id is refused. Both
 * checks use the canonical path that is then opened, so a link cannot stand in
 * for a project. A folder that is gone has no canonical path: it is refused as
 * not found, so the window can say that the project's files are missing.
 */
export async function knownProjectFolder(
  id: string,
  projectsHome: string,
  grants: () => Promise<readonly string[]>,
): Promise<string> {
  if (id.startsWith("node:")) {
    const folder = id.slice("node:".length);
    const target = await realpath(folder).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "ENOENT" && error.code !== "ENOTDIR") throw error;
      throw new StorageNotFoundError(folder, { cause: error, message: `The project folder ${folder} is missing: it was deleted or moved outside Haptic.` });
    });
    if (dirname(target) === projectsHome || (await grants()).includes(target)) return target;
  }
  throw new Error("Choose this folder using the folder picker first");
}

function text(value: unknown, max = 1024 * 1024): asserts value is string {
  requireValue(typeof value === "string" && value.length <= max && !value.includes("\0"));
}

/** A packaging request's exported game: relative paths inside the game, within the IPC size limit. */
function gameFiles(value: unknown): void {
  requireValue(Array.isArray(value) && value.length <= 20000);
  let bytes = 0;
  for (const file of value as unknown[]) {
    requireValue(Array.isArray(file) && file.length === 2 && file[1] instanceof Uint8Array);
    text(file[0], 1024);
    requireValue(!/^\//.test(file[0]) && !file[0].includes("\\") && file[0].split("/").every((part: string) => part.length > 0 && part !== "." && part !== ".."));
    bytes += (file[1] as Uint8Array).byteLength;
  }
  requireValue(bytes <= MAX_IPC_BYTES);
}

function plainObject(value: unknown): asserts value is Record<string, unknown> {
  requireValue(value !== null && typeof value === "object" && !Array.isArray(value));
}

const ANDROID_PICKS = new Set(["java", "sdk", "keystore"]);

/** One change to the main process's Android packaging settings: a native picker, a reset, or the key alias. */
function androidSettingsChange(value: unknown): void {
  if (value === null) return;
  plainObject(value);
  const keys = Object.keys(value);
  requireValue(keys.length === 1);
  if (keys[0] === "alias") text(value.alias, 256);
  else requireValue((keys[0] === "pick" || keys[0] === "clear") && ANDROID_PICKS.has(value[keys[0]] as string));
}

/** An HTTPS address with no credentials in it. */
function httpsUrl(value: unknown): void {
  text(value, 8192);
  const url = new URL(value);
  requireValue(url.protocol === "https:" && !url.username && !url.password);
}

/** Request headers: token names and single-line values. */
function headerRecord(value: unknown): void {
  plainObject(value);
  for (const [key, header] of Object.entries(value)) {
    requireValue(/^[a-zA-Z0-9-]+$/.test(key));
    text(header, 8192);
    requireValue(!/[\r\n]/.test(header));
  }
}

/** A renderer-chosen transfer id (a UUID). */
function transferId(value: unknown): void {
  text(value, 100);
  requireValue(/^[A-Za-z0-9-]{1,100}$/.test(value));
}

const FILE_TRANSFER_KEYS = new Set(["id", "method", "url", "headers", "path", "expected"]);

/**
 * A native file transfer: the window's open project (a `node:` id, which
 * main checks is still its folder), a file path inside it (never the root),
 * GET or PUT over HTTPS, headers, and the object's size and SHA-256.
 */
function fileTransferRequest(folderId: unknown, value: unknown): void {
  text(folderId, 4096);
  requireValue(folderId.startsWith("node:"));
  plainObject(value);
  requireValue(Object.keys(value).every((key) => FILE_TRANSFER_KEYS.has(key)));
  transferId(value.id);
  requireValue(value.method === "GET" || value.method === "PUT");
  httpsUrl(value.url);
  headerRecord(value.headers);
  projectPath(value.path, false);
  if (value.expected !== undefined) {
    plainObject(value.expected);
    const { size, sha256 } = value.expected;
    requireValue(typeof size === "number" && Number.isSafeInteger(size) && size >= 0);
    requireValue(typeof sha256 === "string" && /^[0-9a-f]{64}$/.test(sha256));
  }
}

function projectPath(value: unknown, allowRoot = true): void {
  text(value, 4096);
  requireValue(!/[\\:]/.test(value) && !value.startsWith("/") && !value.split("/").includes(".."));
  if (!allowRoot) requireValue(value !== "" && value !== ".");
}

/**
 * File operations a user library scope may perform. `library:*` mirrors these
 * `project:*` channels with the scope as an extra first argument; the
 * project-only channels (picker, Documents, reopen, list, delete, release) have no
 * library counterpart, so a library can never be pointed at another folder.
 */
export const LIBRARY_FILE_OPERATIONS = [
  "readBinary", "readBinaryRange", "writeBinary", "exists", "readdir", "listStagedWrites", "mkdir", "remove", "stat",
] as const;

/** Matches `NativeHttpImageType` in `@haptic/vfs`; Clerk accepts exactly these profile picture types. */
const UPLOAD_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
/** 10 MiB of image bytes, base64 encoded, with slack for padding. */
const MAX_UPLOAD_BASE64_LENGTH = 14 * 1024 * 1024;

/** An upload is one POST image part and never a text body: the field and file name end up in a multipart header. */
function validateImageUpload(request: Record<string, unknown>): void {
  requireValue(request.method === "POST" && request.body === undefined);
  requireValue(request.upload && typeof request.upload === "object" && !Array.isArray(request.upload));
  const upload = request.upload as Record<string, unknown>;
  text(upload.field, 64);
  requireValue(/^[A-Za-z][A-Za-z0-9_-]*$/.test(upload.field));
  text(upload.fileName, 128);
  requireValue(/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(upload.fileName));
  requireValue(UPLOAD_IMAGE_TYPES.includes(String(upload.contentType)));
  text(upload.base64, MAX_UPLOAD_BASE64_LENGTH);
  requireValue(/^[A-Za-z0-9+/]+={0,2}$/.test(upload.base64));
}

export function validateIpcArguments(channel: string, args: unknown[]): void {
  const operation = channel.startsWith("library:") ? channel.slice("library:".length) : null;
  if (operation !== null) {
    requireValue((LIBRARY_FILE_OPERATIONS as readonly string[]).includes(operation));
    // Exactly the shared allowlist: no other folder name, path or object.
    requireValue(isLibraryFolder(args[0]));
    validateIpcArguments(`project:${operation}`, args.slice(1));
    return;
  }
  const counts: Record<string, number> = {
    "save-games:read": 1, "save-games:write": 2, "save-games:remove": 1,
    "save-games:list": 1, "save-games:acquire-lock": 1, "save-games:release-lock": 1,
    "memory:stats": 0, "updates:status": 0, "updates:restart": 0, "settings:read": 0, "settings:write": 1, "secrets:get": 1, "secrets:set": 2, "secrets:delete": 1, "secrets:persistent": 0,
    "account-secrets:get": 1, "account-secrets:set": 2, "account-secrets:delete": 1,
    "lfs:fetch": 1, "files:transfer": 2, "files:cancel": 1, "auth:open-browser": 2, "project:pickFolder": 0, "project:pickRelocation": 0, "project:commitRelocation": 0, "project:openDocuments": 1, "project:openKnown": 1,
    "project:list": 0, "project:readStoredManifest": 1, "project:delete": 1, "project:release": 0, "project:readBinary": 1, "project:readBinaryRange": 4,
    "project:writeBinary": 3, "project:exists": 1, "project:readdir": 1, "project:listStagedWrites": 1, "project:mkdir": 2,
    "project:remove": 1, "project:stat": 1, "project:openPath": 1, "file:save": 2, "game-shell:runtime": 2, "game-shell:mac-identities": 0, "game-shell:package-mac": 1,
    "game-shell:android-settings": 1, "game-shell:package-android": 1, "game-shell:ios-toolchain": 0, "game-shell:package-ios": 1,
  };
  requireValue(Object.hasOwn(counts, channel) && args.length === counts[channel]);
  if (channel.startsWith("save-games:")) {
    text(args[0], 4096);
    if (channel === "save-games:release-lock") requireValue(/^[a-zA-Z0-9-]{1,100}$/.test(args[0]));
    else {
      const path = channel === "save-games:list" ? args[0].replace(/\/$/, "") : args[0];
      requireValue(!/[\\:]/.test(path) && !path.startsWith("/") &&
        path.split("/").every(part => part.length > 0 && part !== "." && part !== ".."));
    }
    if (channel === "save-games:write") text(args[1], 32 * 1024 * 1024);
  } else if (channel === "game-shell:package-ios") {
    plainObject(args[0]);
    const request = args[0];
    gameFiles(request.game);
    text(request.name, 200);
    text(request.appId, 155);
    requireValue(isValidAppId(request.appId));
    text(request.version, 64);
    requireValue(typeof request.buildNumber === "number" && Number.isSafeInteger(request.buildNumber) && request.buildNumber >= 1);
    requireValue(request.format === "app-store" || request.format === "development");
    // The App Icon as one PNG.
    if (request.icon !== null) {
      requireValue(request.icon instanceof Uint8Array && request.icon.byteLength <= MAX_APP_ICON_BYTES && request.icon[0] === 0x89
        && String.fromCharCode(...request.icon.subarray(1, 4)) === "PNG");
    }
    text(request.teamId, 10);
    requireValue(isValidTeamId(request.teamId));
  } else if (channel === "game-shell:android-settings") {
    androidSettingsChange(args[0]);
  } else if (channel === "game-shell:package-android") {
    plainObject(args[0]);
    const request = args[0];
    gameFiles(request.game);
    text(request.name, 200);
    text(request.appId, 155);
    requireValue(isValidAppId(request.appId));
    text(request.version, 64);
    requireValue(typeof request.buildNumber === "number" && Number.isSafeInteger(request.buildNumber) && request.buildNumber >= 1 && request.buildNumber <= MAX_ANDROID_VERSION_CODE);
    requireValue(request.format === "apk" || request.format === "aab");
    if (request.icon !== null) {
      // PNGs at the Android launcher sizes, each at most once.
      requireValue(Array.isArray(request.icon) && request.icon.length <= ANDROID_ICON_SIZES.length);
      const sizes = new Set<number>();
      let iconBytes = 0;
      for (const image of request.icon as unknown[]) {
        requireValue(Array.isArray(image) && image.length === 2 && ANDROID_ICON_SIZES.includes(image[0]) && !sizes.has(image[0]) && image[1] instanceof Uint8Array);
        sizes.add(image[0]);
        iconBytes += (image[1] as Uint8Array).byteLength;
        requireValue((image[1] as Uint8Array)[0] === 0x89 && String.fromCharCode(...(image[1] as Uint8Array).subarray(1, 4)) === "PNG");
      }
      requireValue(iconBytes <= MAX_APP_ICON_BYTES);
    }
  } else if (channel === "game-shell:package-mac") {
    plainObject(args[0]);
    const request = args[0];
    gameFiles(request.game);
    text(request.name, 200);
    text(request.appId, 155);
    requireValue(isValidAppId(request.appId));
    text(request.version, 64);
    requireValue(typeof request.buildNumber === "number" && Number.isSafeInteger(request.buildNumber) && request.buildNumber >= 1);
    text(request.gameId, 100);
    requireValue(/^[A-Za-z0-9_-]{1,100}$/.test(request.gameId));
    if (request.icon !== null) {
      // An ICNS: its magic, and no larger than every icon size at 1024 px.
      requireValue(request.icon instanceof Uint8Array && request.icon.byteLength >= 8 && request.icon.byteLength <= MAX_APP_ICON_BYTES);
      requireValue(String.fromCharCode(...(request.icon as Uint8Array).subarray(0, 4)) === "icns");
    }
    if (request.identity !== null) {
      text(request.identity, 256);
      requireValue(request.identity.startsWith("Developer ID Application: "));
    }
    text(request.notaryProfile, 128);
    requireValue(/^[A-Za-z0-9._-]*$/.test(request.notaryProfile));
  } else if (channel === "game-shell:runtime") {
    requireValue(Array.isArray(args[0]) && args[0].length <= MAX_RUNTIME_FILES && args[0].every(isRuntimeFileName));
    text(args[1], 32);
  } else if (channel === "settings:write") {
    text(args[0]);
    const parsed: unknown = JSON.parse(args[0]);
    requireValue(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  } else if (channel === "secrets:persistent") {
    // No arguments.
  } else if (channel.startsWith("secrets:") || channel.startsWith("account-secrets:")) {
    text(args[0], 1024);
    requireValue(args[0].length > 0);
    if (channel.endsWith(":set")) text(args[1]);
  } else if (channel === "project:openDocuments") {
    text(args[0], 200);
    requireValue(args[0].length > 0 && !/[\\/:<>"|?*]/.test(args[0]) && ![".", ".."].includes(args[0]) && !/[. ]$/.test(args[0]));
  } else if (channel === "file:save") {
    // Only a suggested file name: the save dialog picks the folder.
    text(args[0], 255);
    requireValue(args[0].length > 0 && !/[\\/:<>"|?*]/.test(args[0]) && ![".", ".."].includes(args[0]));
    requireValue(![...args[0]].some(character => character.charCodeAt(0) < 32));
    requireValue(args[1] instanceof ArrayBuffer && args[1].byteLength <= MAX_IPC_BYTES);
  } else if (channel === "project:openKnown" || channel === "project:delete" || channel === "project:readStoredManifest") {
    requireValue(args[0] && typeof args[0] === "object");
    const handle = args[0] as Record<string, unknown>;
    text(handle.id, 4096);
    // Only a Projects Folder project can be deleted, or read without opening it; picked folders never are.
    requireValue(handle.tier === "documents" || (channel === "project:openKnown" && handle.tier === "external"));
    // A picked folder is found by its id; its name is the project's display name, which may hold any character.
    if (handle.tier === "external") text(handle.name, 4096);
    else validateIpcArguments("project:openDocuments", [handle.name]);
  } else if (channel === "auth:open-browser") {
    text(args[0], 8192);
    requireValue(authProviderUrl(args[0]) !== null && args[1] === AUTH_CALLBACK_URL);
  } else if (channel === "files:transfer") {
    fileTransferRequest(args[0], args[1]);
  } else if (channel === "files:cancel") {
    transferId(args[0]);
  } else if (channel === "lfs:fetch") {
    requireValue(args[0] && typeof args[0] === "object");
    const request = args[0] as Record<string, unknown>;
    httpsUrl(request.url);
    requireValue(request.method === undefined || ["GET", "POST", "PUT", "DELETE", "HEAD"].includes(String(request.method)));
    // Git packs and LFS objects cross as an exact ArrayBuffer, within the IPC limit, and only as a POST or PUT body.
    if (request.body instanceof ArrayBuffer) {
      requireValue(request.body.byteLength <= MAX_IPC_BYTES && (request.method === "POST" || request.method === "PUT"));
    } else if (request.body !== undefined) text(request.body);
    if (request.upload !== undefined) validateImageUpload(request);
    requireValue(request.responseType === undefined || request.responseType === "text" || request.responseType === "binary");
    if (request.headers !== undefined) headerRecord(request.headers);
  } else if (args.length > 0) {
    projectPath(args[0], channel !== "project:remove" && channel !== "project:writeBinary" && channel !== "project:openPath");
    if (channel === "project:readBinaryRange") {
      const offset = args[1], length = args[2];
      requireValue(typeof offset === "number" && Number.isSafeInteger(offset) && offset >= 0);
      requireValue(typeof length === "number" && Number.isSafeInteger(length) && length >= 0 && length <= MAX_IPC_BYTES);
      requireValue(Number.isSafeInteger(Number(offset) + Number(length)));
      if (args[3] !== undefined) text(args[3], 4096);
    }
    if (channel === "project:writeBinary") {
      requireValue(args[1] instanceof ArrayBuffer && args[1].byteLength <= MAX_IPC_BYTES);
      // The revision a conditional write expects: a range read's, or null for "must not exist".
      if (args[2] !== undefined && args[2] !== null) text(args[2], 4096);
    }
    if (channel === "project:mkdir") requireValue(args[1] === undefined || typeof args[1] === "boolean");
  }
}
