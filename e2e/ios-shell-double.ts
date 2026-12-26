import type { Page } from "@playwright/test";

/**
 * The iOS shell at Capacitor's plugin boundary, for routes that need its files or device state but no device: the page
 * runs as the iOS app does, over an in-memory Filesystem. Plugins it leaves out reject as unimplemented, or run
 * Capacitor's own web version. The page's `window.__iosShell` holds the files by path (`LIBRARY/...`, `DOCUMENTS/...`)
 * and what it was asked to do.
 */
export interface IosShellDouble {
  /** Text files the shell starts with. */
  files: Record<string, string>;
  thermal: "nominal" | "fair" | "serious" | "critical";
}

export async function installIosShellDouble(page: Page, options: IosShellDouble): Promise<void> {
  await page.addInitScript((initial) => {
    // The bridge answers the app's main frame only.
    if (window.top !== window) return;
    type Call = { path: string; directory: string; data?: string; encoding?: string; from: string; to: string; toDirectory?: string; offset: number; length: number; on: boolean };
    const files = new Map<string, { bytes: Uint8Array; mtime: number }>();
    const folders = new Set<string>(["LIBRARY", "DOCUMENTS"]);
    const keepAwake: boolean[] = [];
    let clock = 1;
    const at = (path: string, directory: string) => `${directory}/${path}`.replace(/\/+/g, "/").replace(/\/$/, "");
    const missing = () => Object.assign(new Error("File does not exist."), { code: "OS-PLUG-FILE-0008" });
    const makeParents = (key: string) => {
      const parts = key.split("/");
      for (let depth = 1; depth < parts.length; depth++) folders.add(parts.slice(0, depth).join("/"));
    };
    const encode = (bytes: Uint8Array) => {
      let text = "";
      for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
      return btoa(text);
    };
    const put = (key: string, bytes: Uint8Array) => { makeParents(key); files.set(key, { bytes, mtime: clock++ }); };
    const file = (key: string) => {
      const found = files.get(key);
      if (!found) throw missing();
      return found;
    };
    for (const [key, text] of Object.entries(initial.files)) put(key, new TextEncoder().encode(text));
    const plugins: Record<string, Record<string, (call: Call) => unknown>> = {
      Filesystem: {
        mkdir: ({ path, directory }) => { const key = at(path, directory); makeParents(key); folders.add(key); },
        readdir: ({ path, directory }) => {
          const key = at(path, directory);
          if (!folders.has(key)) throw missing();
          const child = (entry: string) => entry.startsWith(`${key}/`) && !entry.slice(key.length + 1).includes("/");
          return { files: [
            ...[...folders].filter(child).map((entry) => ({ name: entry.slice(key.length + 1), type: "directory", size: 0, mtime: 1 })),
            ...[...files].filter(([entry]) => child(entry)).map(([entry, { bytes, mtime }]) => ({ name: entry.slice(key.length + 1), type: "file", size: bytes.length, mtime })),
          ] };
        },
        readFile: ({ path, directory, encoding }) => {
          const { bytes } = file(at(path, directory));
          return { data: encoding ? new TextDecoder().decode(bytes) : encode(bytes) };
        },
        writeFile: ({ path, directory, data, encoding }) => {
          put(at(path, directory), encoding ? new TextEncoder().encode(data) : Uint8Array.from(atob(data!), (char) => char.charCodeAt(0)));
          return {};
        },
        deleteFile: ({ path, directory }) => { if (!files.delete(at(path, directory))) throw missing(); },
        rmdir: ({ path, directory }) => {
          const key = at(path, directory);
          for (const entry of [...files.keys()]) if (entry.startsWith(`${key}/`)) files.delete(entry);
          for (const entry of [...folders]) if (entry === key || entry.startsWith(`${key}/`)) folders.delete(entry);
        },
        rename: ({ from, to, directory, toDirectory }) => {
          const { bytes } = file(at(from, directory));
          files.delete(at(from, directory));
          put(at(to, toDirectory ?? directory), bytes);
        },
        stat: ({ path, directory }) => {
          const key = at(path, directory);
          if (folders.has(key)) return { type: "directory", size: 0, mtime: 1 };
          const { bytes, mtime } = file(key);
          return { type: "file", size: bytes.length, mtime };
        },
      },
      BabylonSlateScopedStorage: {
        readDocumentsRange: ({ path, directory, offset, length }) => {
          const { bytes, mtime } = file(at(path, directory));
          if (offset + length > bytes.length) throw new Error("Range exceeds file size");
          return { data: encode(bytes.subarray(offset, offset + length)), totalSize: bytes.length, revision: String(mtime), actualBytesRead: length };
        },
      },
      BabylonSlateDeviceState: {
        read: () => ({ thermal: initial.thermal, lowPowerMode: false, batteryLevel: 0.75, charging: true }),
        setKeepAwake: ({ on }) => { keepAwake.push(on); },
      },
    };
    const host = window as unknown as Record<string, unknown>;
    host.CapacitorCustomPlatform = { name: "ios" };
    host.Capacitor = {
      getPlatform: () => "ios",
      PluginHeaders: Object.entries(plugins).map(([name, methods]) => ({ name, methods: Object.keys(methods).map((method) => ({ name: method, rtype: "promise" })) })),
      nativePromise: async (plugin: string, method: string, call: Call) => plugins[plugin]![method]!(call ?? {}),
    };
    host.__iosShell = {
      read: (key: string) => { const found = files.get(key); return found ? new TextDecoder().decode(found.bytes) : null; },
      keepAwake,
    };
  }, options);
}

/** A file's text as the shell holds it now; null without one. */
export function readIosShellFile(page: Page, path: string): Promise<string | null> {
  return page.evaluate((key) => (window as unknown as { __iosShell: { read(key: string): string | null } }).__iosShell.read(key), path);
}
