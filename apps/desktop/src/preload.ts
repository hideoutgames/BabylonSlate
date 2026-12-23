import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("haptic", {
  userData: {
    readSettings: () => ipcRenderer.invoke("settings:read"),
    writeSettings: (json: string) => ipcRenderer.invoke("settings:write", json),
  },
  memory: {
    stats: () => ipcRenderer.invoke("memory:stats"),
  },
  // Automatic updates: the main process pushes each status change to the launcher.
  updates: {
    status: () => ipcRenderer.invoke("updates:status"),
    restart: () => ipcRenderer.invoke("updates:restart"),
    onStatus: (listener: (status: unknown) => void) => {
      const forward = (_event: unknown, status: unknown) => listener(status);
      ipcRenderer.on("updates:status", forward);
      return () => {
        ipcRenderer.removeListener("updates:status", forward);
      };
    },
  },
  saveGames: {
    read: (key: string) => ipcRenderer.invoke("save-games:read", key),
    write: (key: string, text: string) => ipcRenderer.invoke("save-games:write", key, text),
    remove: (key: string) => ipcRenderer.invoke("save-games:remove", key),
    list: (prefix: string) => ipcRenderer.invoke("save-games:list", prefix),
    acquireLock: (key: string) => ipcRenderer.invoke("save-games:acquire-lock", key),
    releaseLock: (token: string) => ipcRenderer.invoke("save-games:release-lock", token),
  },
  secrets: {
    get: (key: string) => ipcRenderer.invoke("secrets:get", key),
    set: (key: string, value: string) =>
      ipcRenderer.invoke("secrets:set", key, value),
    delete: (key: string) => ipcRenderer.invoke("secrets:delete", key),
    persistent: () => ipcRenderer.invoke("secrets:persistent"),
  },
  accountSecrets: {
    get: (key: string) => ipcRenderer.invoke("account-secrets:get", key),
    set: (key: string, value: string) =>
      ipcRenderer.invoke("account-secrets:set", key, value),
    delete: (key: string) => ipcRenderer.invoke("account-secrets:delete", key),
  },
  http: {
    fetch: (request: unknown) => ipcRenderer.invoke("lfs:fetch", request),
  },
  // Git LFS objects: main streams them between the network and the window's open project.
  fileTransfer: {
    transfer: (folderId: string, request: unknown) => ipcRenderer.invoke("files:transfer", folderId, request),
    cancel: (id: string) => ipcRenderer.invoke("files:cancel", id),
    onProgress: (listener: (id: string, bytes: number) => void) => {
      const forward = (_event: unknown, id: string, bytes: number) => listener(id, bytes);
      ipcRenderer.on("files:progress", forward);
      return () => {
        ipcRenderer.removeListener("files:progress", forward);
      };
    },
  },
  // Native game packaging: this app's own Electron runtime as a release-layout zip.
  gameShell: {
    platform: process.platform,
    arch: process.arch,
    runtime: (files: string[], electronVersion: string) => ipcRenderer.invoke("game-shell:runtime", files, electronVersion),
    macIdentities: () => ipcRenderer.invoke("game-shell:mac-identities"),
    packageMac: (request: unknown) => ipcRenderer.invoke("game-shell:package-mac", request),
    androidSettings: (change: unknown) => ipcRenderer.invoke("game-shell:android-settings", change),
    packageAndroid: (request: unknown) => ipcRenderer.invoke("game-shell:package-android", request),
    iosToolchain: () => ipcRenderer.invoke("game-shell:ios-toolchain"),
    packageIos: (request: unknown) => ipcRenderer.invoke("game-shell:package-ios", request),
  },
  // Exports: the main process asks where to save and writes the file.
  files: {
    save: (name: string, data: ArrayBuffer) => ipcRenderer.invoke("file:save", name, data),
  },
  // Opens a provider sign-in page in the system browser; resolves with the callback deep link or null.
  authBrowser: {
    open: (url: string, callbackUrl: string) =>
      ipcRenderer.invoke("auth:open-browser", url, callbackUrl),
  },
  project: {
    pickProjectFolder: () => ipcRenderer.invoke("project:pickFolder"),
    pickRelocation: () => ipcRenderer.invoke("project:pickRelocation"),
    commitRelocation: () => ipcRenderer.invoke("project:commitRelocation"),
    openDocumentsProject: (name: string) =>
      ipcRenderer.invoke("project:openDocuments", name),
    openKnownFolder: (handle: unknown) =>
      ipcRenderer.invoke("project:openKnown", handle),
    listProjects: () => ipcRenderer.invoke("project:list"),
    readStoredManifest: (handle: unknown) =>
      ipcRenderer.invoke("project:readStoredManifest", handle),
    deleteProject: (handle: unknown) =>
      ipcRenderer.invoke("project:delete", handle),
    releaseFolder: () => ipcRenderer.invoke("project:release"),
    readBinary: (path: string) => ipcRenderer.invoke("project:readBinary", path),
    readBinaryRange: (path: string, offset: number, length: number, revision?: string) =>
      ipcRenderer.invoke("project:readBinaryRange", path, offset, length, revision),
    writeBinary: (path: string, data: ArrayBuffer, expectedRevision: string | null | undefined) =>
      ipcRenderer.invoke("project:writeBinary", path, data, expectedRevision),
    exists: (path: string) => ipcRenderer.invoke("project:exists", path),
    readdir: (path: string) => ipcRenderer.invoke("project:readdir", path),
    listStagedWrites: (path: string) => ipcRenderer.invoke("project:listStagedWrites", path),
    mkdir: (path: string, recursive?: boolean) =>
      ipcRenderer.invoke("project:mkdir", path, recursive),
    remove: (path: string) => ipcRenderer.invoke("project:remove", path),
    stat: (path: string) => ipcRenderer.invoke("project:stat", path),
  },
  // Desktop-only actions on the open project's files: Open in External Editor (a Code asset's
  // `.ts` only) and the changes made outside the editor that main's folder watch reports.
  projectFiles: {
    openPath: (path: string) => ipcRenderer.invoke("project:openPath", path),
    onChanged: (listener: () => void) => {
      const forward = () => listener();
      ipcRenderer.on("project:changed", forward);
      return () => {
        ipcRenderer.removeListener("project:changed", forward);
      };
    },
  },
  // App-owned user libraries; main accepts only its allowlisted scopes.
  library: {
    readBinary: (scope: string, path: string) => ipcRenderer.invoke("library:readBinary", scope, path),
    readBinaryRange: (scope: string, path: string, offset: number, length: number, revision?: string) =>
      ipcRenderer.invoke("library:readBinaryRange", scope, path, offset, length, revision),
    writeBinary: (scope: string, path: string, data: ArrayBuffer, expectedRevision: string | null | undefined) =>
      ipcRenderer.invoke("library:writeBinary", scope, path, data, expectedRevision),
    exists: (scope: string, path: string) => ipcRenderer.invoke("library:exists", scope, path),
    readdir: (scope: string, path: string) => ipcRenderer.invoke("library:readdir", scope, path),
    mkdir: (scope: string, path: string, recursive?: boolean) =>
      ipcRenderer.invoke("library:mkdir", scope, path, recursive),
    remove: (scope: string, path: string) => ipcRenderer.invoke("library:remove", scope, path),
    stat: (scope: string, path: string) => ipcRenderer.invoke("library:stat", scope, path),
  },
});
