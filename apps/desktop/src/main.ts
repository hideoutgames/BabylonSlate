import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  safeStorage,
  session,
  shell,
  systemPreferences,
  webContents,
  type IpcMainInvokeEvent,
} from "electron";
import { NodeStorageAdapter } from "@haptic/vfs/node";
import { NodeSaveGameStorage } from "@haptic/vfs/save-game-node";
import { DesktopSaveGames } from "./desktop-save-games";
import type { ProjectFolderHandle } from "@haptic/core";
import { DesktopSecretStore, isMissingFile } from "./desktop-secret-store";
import { DesktopAccountSecretStore } from "./desktop-account-secrets";
import { fetchDesktopHttp, type DesktopHttpRequest } from "./desktop-http";
import { DesktopFileTransfers, type DesktopTransferRequest } from "./desktop-file-transfer";
import { desktopMemoryStats } from "./desktop-memory";
import { createAuthBrowserSessions } from "./desktop-auth-browser";
import { createDiscordPresence, DISCORD_PRESENCE_PATH, handleDiscordPresenceRequest, type DiscordPresence } from "./discord-presence";
import { ownRuntimeZip, readBundledShell } from "./game-runtime";
import { macSigningIdentities, packageMacGame, type MacGamePackageRequest } from "./mac-game-package";
import {
  findAndroidToolchain, normalizeAndroidPackaging, packageAndroidGame,
  type AndroidGamePackageRequest, type AndroidPackagingSettings,
} from "./android-game-package";
import { ANDROID_SIGNING_SECRETS } from "@haptic/exporter/native-android";
import { findXcode, packageIosGame, type IosGamePackageRequest } from "./ios-game-package";
import {
  allowsEditorPermission,
  authProviderUrl,
  EDITOR_ORIGIN,
  isBillingFrameUrl,
  isDocsUrl,
  insidePreviewFrame,
  isEditorIpcSender,
  isEditorSender,
  isPreviewFrameUrl,
  knownProjectFolder,
  PREVIEW_HOST,
  previewFile,
  rendererFile,
  validateIpcArguments,
  windowOpenExternalUrl,
} from "./packaged-security";
import { docsContentSecurityPolicy, editorContentSecurityPolicy, inlineScriptHashes, playerContentSecurityPolicy } from "./content-security-policy";
import { automaticUpdatesEnabled, createDesktopUpdates, updatesSupported, type DesktopUpdateStatus } from "./desktop-updates";
import { DesktopProjectWatcher } from "./desktop-project-watch";
import { confirmsDiscardingChanges } from "./desktop-unsaved-changes";
import { deleteDesktopProject, DesktopLibraries, DesktopProjectRelocation, libraryIpcHandlers, MAX_RELOCATION_MANIFEST_BYTES, OPEN_IN_OTHER_WINDOW_MESSAGE, STORAGE_OPERATIONS, windowWithProject } from "./desktop-storage-ipc";
import { editorMenuTemplate, hostIdentity } from "./desktop-shell";

/** Staged beside the host bundle by `scripts/build-host.mjs`, for unpackaged runs. */
const hostIcon = join(__dirname, "icon.png");
const identity = hostIdentity({ isPackaged: app.isPackaged, platform: process.platform, iconPath: hostIcon, iconExists: existsSync(hostIcon) });
const unpackagedName = identity.name;
if (unpackagedName) {
  // Electron names the userData folder and, on macOS, the Safe Storage keychain item ("<name> Safe Storage",
  // fixed once this script has run) after app.name. Keep both where Electron put them for this run's package.json
  // (`dev` uses "Haptic Development", apart from an installed Haptic) and only show the new name.
  app.setPath("userData", app.getPath("userData"));
  app.once("will-finish-launching", () => app.setName(unpackagedName));
}
// View's Toggle Full Screen is the only one: AppKit would add its own Enter Full Screen item.
if (process.platform === "darwin") systemPreferences.registerDefaults({ NSFullScreenMenuItemEverywhere: false });
const rootDir = join(app.getAppPath(), "host");
const rendererRoot = join(app.getAppPath(), "renderer");
const editorWindows = new Set<number>();
/** Each editor document owns the project folder it opened. */
const projectStorage = new Map<number, NodeStorageAdapter>();
/** Each window's open project folder, watched for changes made outside the editor (an IDE's saves). */
const projectWatcher = new DesktopProjectWatcher();
const relocation = new DesktopProjectRelocation();

/** A picked folder's `project.json` text for the window's same-project check; null when it has none. */
async function readRelocationManifest(folder: string): Promise<string | null> {
  const file = join(folder, "project.json");
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return null;
  if (info.size > MAX_RELOCATION_MANIFEST_BYTES) throw new Error("That folder's project.json is too large to be a Haptic project.");
  return readFile(file, "utf8");
}
/**
 * Git LFS objects streamed between the network and each document's project
 * folder through Chromium's network stack (`net.request`: the session's
 * proxy and certificates, no session cookies or credentials). Left
 * non-chunked, an upload goes with its length, which Electron sets itself.
 */
const fileTransfers = new DesktopFileTransfers((options) => net.request({ ...options, useSessionCookies: false }));
let updates: ReturnType<typeof createDesktopUpdates> | undefined;
let saveGames: DesktopSaveGames | undefined;
/** Each editor document's user library folders, keyed by allowlisted scope. */
let libraries: DesktopLibraries | undefined;
/** Set once the primary instance has registered IPC and may open editor windows. */
let windowsAllowed = false;
/** Discord Rich Presence for Play, connected the first time a game sets it. */
let presence: DiscordPresence | null = null;
const primaryInstance = app.requestSingleInstanceLock();
if (!primaryInstance) app.quit();
/** Third-party sign-in returns through the `haptic://sso-callback` deep link. */
const authBrowser = createAuthBrowserSessions({ openExternal: url => shell.openExternal(url) });
function focusEditorWindow(): void {
  const window = BrowserWindow.getAllWindows()[0];
  if (window?.isMinimized()) window.restore();
  window?.focus();
}
// Windows and Linux start a second copy with the deep link as an argument.
app.on("second-instance", (_event, argv) => {
  for (const arg of argv) authBrowser.deliver(arg);
  focusEditorWindow();
});
// macOS hands the deep link to the running app.
app.on("open-url", (event, url) => {
  event.preventDefault();
  if (authBrowser.deliver(url)) focusEditorWindow();
});
// macOS and Linux read the scheme from the packaged app's Info.plist and desktop entry.
if (app.isPackaged) app.setAsDefaultProtocolClient("haptic");
protocol.registerSchemesAsPrivileged([{ scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true, codeCache: true } }]);

function handle(channel: string, listener: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown): void {
  ipcMain.handle(channel, (event, ...args: unknown[]) => {
    if (!isEditorIpcSender(event, editorWindows)) throw new Error("Untrusted IPC sender");
    validateIpcArguments(channel, args);
    return listener(event, ...args);
  });
}

function userDataFile(name: string): string {
  return join(app.getPath("userData"), name);
}

/** Replace a host file in one rename, so a crash or a reader never sees a partial write. */
async function replaceFile(path: string, contents: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, contents, { mode: 0o600 });
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Run read-modify-write tasks on one host file in call order. */
function serialized(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return task => {
    const run = tail.then(task);
    tail = run.catch(() => undefined);
    return run;
  };
}

/** A gone document's project folder, library binds and save leases end with it. */
function releaseOwner(owner: number): void {
  fileTransfers.releaseOwner(owner);
  projectWatcher.release(owner);
  relocation.release(owner);
  projectStorage.delete(owner);
  libraries?.releaseOwner(owner);
  void saveGames?.releaseOwner(owner);
}

async function createWindow(): Promise<void> {
  const window = new BrowserWindow({
    width: 1440,
    height: 900,
    ...(identity.windowIcon ? { icon: identity.windowIcon } : {}),
    webPreferences: {
      preload: join(rootDir, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const contentsId = window.webContents.id;
  editorWindows.add(contentsId);
  window.on("closed", () => { editorWindows.delete(contentsId); releaseOwner(contentsId); });
  window.webContents.on("render-process-gone", () => releaseOwner(contentsId));
  // Fires once a new main-frame document commits; same-document navigations
  // and navigations that never commit keep the current page's state.
  window.webContents.on("did-navigate", () => releaseOwner(contentsId));
  window.webContents.on("will-prevent-unload", event => {
    if (confirmsDiscardingChanges(options => dialog.showMessageBoxSync(window, options))) event.preventDefault();
  });
  // Windows can terminate an installer during shutdown/logoff. Keep it cached
  // for a subsequent normal exit instead.
  window.on("session-end", () => updates?.setEnabled(false));
  // Pricing, billing management and mail links open outside the app; the Preview frame opens nothing.
  window.webContents.setWindowOpenHandler(details => {
    const external = windowOpenExternalUrl(details);
    if (external) void shell.openExternal(external);
    return { action: "deny" };
  });
  window.webContents.on("will-navigate", (event, url) => {
    if (!isEditorSender(url, true)) event.preventDefault();
  });
  // Subframes may load the Preview player (at its own origin), the bundled documentation (the Documentation tab), or
  // Web Billing checkout outside the Preview player.
  window.webContents.on("will-frame-navigate", event => {
    if (event.isMainFrame || isPreviewFrameUrl(event.url)) return;
    if (isDocsUrl(event.url) && !insidePreviewFrame(event.frame)) return;
    if (isBillingFrameUrl(event.url) && !insidePreviewFrame(event.frame)) return;
    event.preventDefault();
  });
  window.webContents.on("will-attach-webview", event => event.preventDefault());
  await window.loadURL("app://babylonslate/index.html");
}

async function registerIpc(): Promise<void> {
  // Listed, Documents and reopened project ids all use the canonical home, so a
  // userData path reached through a link still gives each project one id.
  const projectsRoot = join(app.getPath("userData"), "projects");
  await mkdir(projectsRoot, { recursive: true });
  const projectsHome = await realpath(projectsRoot);
  function projects(event: IpcMainInvokeEvent): NodeStorageAdapter {
    let storage = projectStorage.get(event.sender.id);
    if (!storage) {
      storage = new NodeStorageAdapter(projectsHome);
      projectStorage.set(event.sender.id, storage);
    }
    return storage;
  }
  saveGames = new DesktopSaveGames(new NodeSaveGameStorage(userDataFile("game-saves")));
  const saves = saveGames;
  handle("save-games:read", (event, key) => saves.result(() => saves.read(event.sender.id, String(key))));
  handle("save-games:write", (event, key, text) => saves.result(() => saves.write(event.sender.id, String(key), String(text))));
  handle("save-games:remove", (event, key) => saves.result(() => saves.remove(event.sender.id, String(key))));
  handle("save-games:list", (event, key) => saves.result(() => saves.list(event.sender.id, String(key))));
  handle("save-games:acquire-lock", (event, key) => saves.result(() => saves.acquire(event.sender.id, String(key))));
  handle("save-games:release-lock", (event, token) => saves.result(() => saves.release(event.sender.id, String(token))));
  const settingsPath = userDataFile("engine-settings.json");
  const grantsPath = userDataFile("project-folder-grants.json");
  const grantUpdates = serialized();
  async function grantedFolders(): Promise<string[]> {
    let json: string;
    try { json = await readFile(grantsPath, "utf8"); }
    catch (error) {
      if (isMissingFile(error)) return [];
      throw error;
    }
    let grants: unknown;
    try { grants = JSON.parse(json); }
    catch { return []; }
    return Array.isArray(grants) ? grants.filter((grant): grant is string => typeof grant === "string") : [];
  }

  handle("memory:stats", (event) => desktopMemoryStats(app.getAppMetrics(), event.sender.getOSProcessId()));
  // The launcher's update badge: current state, pushed changes and Restart to Update.
  handle("updates:status", (): DesktopUpdateStatus => updates?.status() ?? { state: "idle" });
  handle("updates:restart", () => updates?.restart() ?? false);
  // Packaging a game for this computer's OS reuses this app's Electron runtime, laid out as Electron's release.
  handle("game-shell:runtime", async (_event, files, electronVersion) => {
    if (electronVersion !== process.versions.electron) throw new Error("This desktop app's Electron version does not match the game player's.");
    return ownRuntimeZip({ installDir: dirname(process.execPath), executablePath: process.execPath, files: files as string[], platform: process.platform });
  });
  // macOS games: signed with Apple's tools, so only the app on a Mac packages them.
  handle("game-shell:mac-identities", async () => process.platform === "darwin" ? macSigningIdentities() : []);
  handle("game-shell:package-mac", async (_event, request) => {
    if (process.platform !== "darwin") throw new Error("macOS games are packaged in the Haptic desktop app on a Mac.");
    return packageMacGame({ request: request as MacGamePackageRequest, ...await readBundledShell(rendererRoot, "macos-arm64") });
  });
  // iOS games: built and signed with Xcode on a Mac, by the Apple account signed into it.
  handle("game-shell:ios-toolchain", async () => process.platform === "darwin"
    ? findXcode()
    : { version: null, problems: ["iOS games are packaged in the Haptic desktop app on a Mac."] });
  handle("game-shell:package-ios", async (_event, request) => {
    if (process.platform !== "darwin") throw new Error("iOS games are packaged in the Haptic desktop app on a Mac.");
    return packageIosGame({ request: request as IosGamePackageRequest, templateRoot: join(rootDir, "ios-game") });
  });
  handle("settings:read", async () => {
    try {
      return await readFile(settingsPath, "utf8");
    } catch {
      return null;
    }
  });
  const settingsWrites = serialized();
  handle("settings:write", (_event, json) => settingsWrites(async () => {
    await replaceFile(settingsPath, String(json));
    updates?.setEnabled(automaticUpdatesEnabled(String(json)));
  }));

  const secretsPath = userDataFile("source-control-secrets.json");
  const secrets = new DesktopSecretStore(
    {
      read: () => readFile(secretsPath, "utf8"),
      write: contents => replaceFile(secretsPath, contents),
    },
    safeStorage,
  );

  handle("secrets:get", async (_event, key) => {
    return secrets.get(String(key));
  });
  handle("secrets:set", async (_event, key, value) => {
    await secrets.set(String(key), String(value));
  });
  handle("secrets:delete", async (_event, key) => {
    await secrets.delete(String(key));
  });
  // False when this computer has no secure OS encryption: secrets then last until the app quits.
  handle("secrets:persistent", () => secrets.persistent);

  // Android games: built with Gradle from the user's JDK and Android SDK, signed with their keystore.
  // The JDK, SDK and keystore are chosen here in native pickers, so the page never names a program to run.
  const androidPackagingPath = userDataFile("android-packaging.json");
  const androidPackagingWrites = serialized();
  const readAndroidPackaging = async (): Promise<AndroidPackagingSettings> => {
    try { return normalizeAndroidPackaging(JSON.parse(await readFile(androidPackagingPath, "utf8"))); }
    catch { return normalizeAndroidPackaging(null); }
  };
  const pickers = {
    java: { title: "Choose the JDK Folder", properties: ["openDirectory", "treatPackageAsDirectory"] as const },
    sdk: { title: "Choose the Android SDK Folder", properties: ["openDirectory"] as const },
    keystore: { title: "Choose the Keystore", properties: ["openFile"] as const,
      filters: [{ name: "Keystores", extensions: ["jks", "keystore", "p12", "pfx"] }, { name: "All Files", extensions: ["*"] }] },
  };
  handle("game-shell:android-settings", async (event, change) => {
    const update = change as { pick?: keyof typeof pickers; clear?: keyof typeof pickers; alias?: string } | null;
    const settings = await androidPackagingWrites(async () => {
      const current = await readAndroidPackaging();
      let next = current;
      if (update?.pick) {
        const options = { ...pickers[update.pick], properties: [...pickers[update.pick].properties] };
        const window = BrowserWindow.fromWebContents(event.sender);
        const picked = window ? await dialog.showOpenDialog(window, options) : await dialog.showOpenDialog(options);
        if (!picked.canceled && picked.filePaths[0]) next = { ...current, [update.pick]: picked.filePaths[0] };
      } else if (update?.clear) {
        next = { ...current, [update.clear]: null };
      } else if (update?.alias !== undefined) {
        next = normalizeAndroidPackaging({ ...current, alias: update.alias });
      }
      if (next !== current) await replaceFile(androidPackagingPath, JSON.stringify(next));
      return next;
    });
    const { toolchain, problems } = await findAndroidToolchain(settings);
    return { ...settings, toolchain: { javaHome: toolchain?.javaHome ?? null, javaVersion: toolchain?.javaVersion ?? null, sdk: toolchain?.sdk ?? null, problems } };
  });
  handle("game-shell:package-android", async (_event, request) => packageAndroidGame({
    request: request as AndroidGamePackageRequest,
    settings: await readAndroidPackaging(),
    templateRoot: join(rootDir, "android-game"),
    passwords: async () => ({
      store: await secrets.get(ANDROID_SIGNING_SECRETS.store) ?? "",
      key: await secrets.get(ANDROID_SIGNING_SECRETS.key) ?? "",
    }),
  }));

  const accountSecretsPath = userDataFile("account-secrets.json");
  const accountSecrets = new DesktopAccountSecretStore({
    read: () => readFile(accountSecretsPath, "utf8"),
    write: contents => replaceFile(accountSecretsPath, contents),
  }, safeStorage);
  handle("account-secrets:get", async (_event, key) => accountSecrets.get(String(key)));
  handle("account-secrets:set", async (_event, key, value) => accountSecrets.set(String(key), String(value)));
  handle("account-secrets:delete", async (_event, key) => accountSecrets.delete(String(key)));

  handle("lfs:fetch", async (_event, request) => {
    return fetchDesktopHttp(request as DesktopHttpRequest, (url, init) => net.fetch(url, init));
  });
  // Git LFS objects stream between the network and the window's open project here, never through IPC.
  handle("files:transfer", (event, folderId, request) =>
    fileTransfers.transfer(event.sender.id, projects(event), String(folderId), request as DesktopTransferRequest, (id, bytes) => {
      if (!event.sender.isDestroyed()) event.sender.send("files:progress", id, bytes);
    }));
  handle("files:cancel", (event, id) => fileTransfers.cancel(event.sender.id, String(id)));
  // Arguments are validated: a provider sign-in page and the sign-in callback.
  handle("auth:open-browser", (_event, url) => authBrowser.open(authProviderUrl(String(url))!));

  // Exports (themes, backups, packages, saves) ask where to save, starting in
  // Downloads, and resolve false when the user cancels.
  handle("file:save", async (event, name, data) => {
    const options = { defaultPath: join(app.getPath("downloads"), String(name)) };
    const window = BrowserWindow.fromWebContents(event.sender);
    const picked = window ? await dialog.showSaveDialog(window, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return false;
    await writeFile(picked.filePath, Buffer.from(data as ArrayBuffer));
    return true;
  });

  /** Watch the folder a window just opened; it is told (`project:changed`) when files change outside the editor. */
  const watchOpened = <T,>(event: IpcMainInvokeEvent, opened: T): T => {
    const root = projects(event).rootPath();
    const sender = event.sender;
    if (root) projectWatcher.start(sender.id, root, () => { if (!sender.isDestroyed()) sender.send("project:changed"); });
    return opened;
  };
  // Open in External Editor: a Code asset's `.ts` source in the computer's default app for it. Only
  // `.ts` files of the window's project open, so a project file can never start a program.
  handle("project:openPath", async (event, path) => {
    const file = String(path);
    if (!file.endsWith(".ts")) throw new Error("Only a Code source (.ts) opens in an external editor.");
    const absolute = await projects(event).filePath(file);
    const error = await shell.openPath(absolute);
    if (error) throw new Error(error);
  });
  /** A project another window has open is never opened twice: that window comes to the front, and this open fails. */
  const focusWindowWith = async (event: IpcMainInvokeEvent, folder: string): Promise<void> => {
    const other = await windowWithProject(projectStorage, event.sender.id, folder);
    if (other === null) return;
    const contents = webContents.fromId(other);
    const window = contents ? BrowserWindow.fromWebContents(contents) : null;
    if (window?.isMinimized()) window.restore();
    window?.focus();
    throw new Error(OPEN_IN_OTHER_WINDOW_MESSAGE);
  };
  handle("project:pickFolder", async event => {
    const storage = projects(event);
    const picked = await dialog.showOpenDialog({
      properties: ["openDirectory", "createDirectory"],
    });
    if (picked.canceled || !picked.filePaths[0]) {
      throw new Error("Folder picker cancelled");
    }
    const selected = await realpath(picked.filePaths[0]);
    await focusWindowWith(event, selected);
    await grantUpdates(async () => {
      const grants = new Set(await grantedFolders());
      grants.add(selected);
      await replaceFile(grantsPath, JSON.stringify([...grants]));
    });
    return watchOpened(event, await storage.openAbsoluteFolder(selected));
  });
  // Choose Folder… for a missing project folder: the picker here, the same-project check in the window, then the bind.
  handle("project:pickRelocation", async event => relocation.pick(event.sender.id, async () => {
    const picked = await dialog.showOpenDialog({ properties: ["openDirectory"] });
    if (picked.canceled || !picked.filePaths[0]) return null;
    const selected = await realpath(picked.filePaths[0]);
    await focusWindowWith(event, selected);
    return selected;
  }, readRelocationManifest));
  handle("project:commitRelocation", async event => {
    const selected = relocation.take(event.sender.id);
    await focusWindowWith(event, selected);
    await grantUpdates(async () => {
      const grants = new Set(await grantedFolders());
      grants.add(selected);
      await replaceFile(grantsPath, JSON.stringify([...grants]));
    });
    // Bound in place: the window keeps its documents, and the folder watch moves to the new location.
    const current = projects(event).getCurrentFolder();
    return watchOpened(event, await projects(event).openAbsoluteFolder(selected, current?.name));
  });
  handle("project:openDocuments", async (event, name) => {
    await focusWindowWith(event, join(projectsHome, String(name)));
    return watchOpened(event, await projects(event).openDocumentsProject(String(name)));
  });
  handle("project:openKnown", async (event, handle) => {
    const storage = projects(event);
    const folder = handle as ProjectFolderHandle;
    const target = await knownProjectFolder(folder.id, projectsHome, grantedFolders);
    await focusWindowWith(event, target);
    return watchOpened(event, await storage.openAbsoluteFolder(target, folder.name, folder.tier));
  });
  handle("project:list", async event => projects(event).listProjects());
  handle("project:readStoredManifest", async (event, handle) =>
    projects(event).readStoredManifest(handle as ProjectFolderHandle));
  handle("project:delete", async (event, handle) =>
    deleteDesktopProject(projectStorage, event.sender.id, projects(event), handle as ProjectFolderHandle));
  handle("project:release", async event => {
    projectWatcher.release(event.sender.id);
    relocation.release(event.sender.id);
    return projects(event).releaseFolder();
  });
  for (const [operation, run] of Object.entries(STORAGE_OPERATIONS)) {
    handle(`project:${operation}`, async (event, ...args) => {
      // The window's own writes are not changes made outside the editor.
      const own = operation === "writeBinary" || operation === "remove" ? String(args[0]) : null;
      if (own) projectWatcher.noteOwnWrite(event.sender.id, own);
      try {
        return await run(projects(event), ...args);
      } finally {
        if (own) projectWatcher.noteOwnWrite(event.sender.id, own);
      }
    });
  }

  // User libraries are real folders beside `projects`, never inside it, so the
  // project list and project reopen checks never reach them.
  const librariesRoot = join(app.getPath("userData"), "libraries");
  await mkdir(librariesRoot, { recursive: true });
  libraries = new DesktopLibraries(await realpath(librariesRoot));
  for (const [channel, listener] of Object.entries(libraryIpcHandlers(libraries))) {
    handle(channel, (event, scope, ...args) => listener(event.sender.id, scope, ...args));
  }
}

void app.whenReady().then(async () => {
  if (!primaryInstance) return;
  // Packaged builds have no Reload or Developer Tools, so no menu item or accelerator reaches them.
  Menu.setApplicationMenu(Menu.buildFromTemplate(editorMenuTemplate({ platform: process.platform, isPackaged: app.isPackaged, appName: app.name })));
  if (identity.dockIcon) app.dock?.setIcon(identity.dockIcon);
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(editorWindows.has(contents.id) && allowsEditorPermission(permission, details.requestingUrl, details.isMainFrame)));
  session.defaultSession.setPermissionCheckHandler((contents, permission, _origin, details) =>
    contents !== null && editorWindows.has(contents.id) && allowsEditorPermission(permission, details.requestingUrl ?? "", details.isMainFrame));
  // Built once: the editor's inline boot scripts are allowed by their hashes.
  const editorPolicy = editorContentSecurityPolicy(inlineScriptHashes(
    await readFile(join(rendererRoot, "index.html"), "utf8").catch(() => "")));
  const previewPolicy = playerContentSecurityPolicy(EDITOR_ORIGIN);
  // Every documentation page carries the same inline theme scripts as its home and missing-page pages.
  const docsPolicy = docsContentSecurityPolicy([...new Set((await Promise.all(["index.html", "404.html"].map(page =>
    readFile(join(rendererRoot, "docs", page), "utf8").catch(() => "")))).flatMap(inlineScriptHashes))]);
  protocol.handle("app", async request => {
    try {
      // Play in the desktop editor sets Discord Rich Presence as a packaged desktop game does.
      const url = new URL(request.url);
      if (url.host === "babylonslate" && url.pathname === DISCORD_PRESENCE_PATH) {
        return handleDiscordPresenceRequest(request, EDITOR_ORIGIN, presence ??= createDiscordPresence());
      }
      if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405 });
      // Preview Build's player is served at its own origin, so project code in it is cross-origin to the editor.
      const preview = url.host === PREVIEW_HOST;
      const file = preview ? previewFile(request.url, rendererRoot) : rendererFile(request.url, rendererRoot);
      const response = await net.fetch(pathToFileURL(file).href, { method: request.method });
      const headers = new Headers(response.headers);
      headers.set("Cross-Origin-Opener-Policy", "same-origin");
      headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      // The editor, a cross-origin and cross-origin-isolated page, embeds the Preview frame.
      if (preview) headers.set("Cross-Origin-Resource-Policy", "cross-origin");
      headers.set("Content-Security-Policy", preview ? previewPolicy : isDocsUrl(request.url) ? docsPolicy : editorPolicy);
      headers.set("X-Content-Type-Options", "nosniff");
      return new Response(response.body, { status: response.status, headers });
    } catch { return new Response(null, { status: 404 }); }
  });
  await registerIpc();
  if (app.isPackaged) {
    try {
      const manifest = JSON.parse(await readFile(join(rendererRoot, "build-manifest.json"), "utf8"));
      if (updatesSupported(process.platform, manifest, app.getVersion(), process.env)) {
        const { autoUpdater } = await import("electron-updater");
        updates = createDesktopUpdates(
          autoUpdater,
          error => console.warn("Automatic update failed:", error),
          status => {
            for (const id of editorWindows) webContents.fromId(id)?.send("updates:status", status);
          },
        );
        // Missing settings default on; an unreadable file may hold an opt-out.
        updates.setEnabled(await readFile(userDataFile("engine-settings.json"), "utf8").then(
          automaticUpdatesEnabled,
          (error: unknown) => isMissingFile(error),
        ));
      }
    } catch (error) { console.warn("Automatic updates unavailable:", error); }
  }
  windowsAllowed = true;
  await createWindow();
});

app.on("will-quit", () => presence?.dispose());

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

// A quitting second instance, or a primary still starting up, never opens a window here.
app.on("activate", () => {
  if (windowsAllowed && BrowserWindow.getAllWindows().length === 0) void createWindow();
});
