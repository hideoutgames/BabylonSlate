import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { MenuItemConstructorOptions } from "electron";
import { describe, expect, it } from "vitest";
import { editorMenuTemplate, hostIdentity } from "./desktop-shell";

const ICON = "/app/host/icon.png";

describe("hostIdentity", () => {
  it("leaves a packaged app's name and icons to its bundle on every platform", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      expect(hostIdentity({ isPackaged: true, platform, iconPath: ICON, iconExists: true }))
        .toEqual({ name: null, dockIcon: null, windowIcon: null });
    }
  });

  it("names an unpackaged run Haptic and shows the staged icon in the macOS Dock", () => {
    expect(hostIdentity({ isPackaged: false, platform: "darwin", iconPath: ICON, iconExists: true }))
      .toEqual({ name: "Haptic", dockIcon: ICON, windowIcon: null });
  });

  it("gives an unpackaged run's windows the staged icon on Windows and Linux", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(hostIdentity({ isPackaged: false, platform, iconPath: ICON, iconExists: true }))
        .toEqual({ name: "Haptic", dockIcon: null, windowIcon: ICON });
    }
  });

  it("still names an unpackaged run Haptic when the staged icon is missing", () => {
    for (const platform of ["darwin", "win32", "linux"] as const) {
      expect(hostIdentity({ isPackaged: false, platform, iconPath: ICON, iconExists: false }))
        .toEqual({ name: "Haptic", dockIcon: null, windowIcon: null });
    }
  });
});

describe("packaged identity", () => {
  const desktop = fileURLToPath(new URL("..", import.meta.url));

  it("lets electron-builder write the icon and version strings into the unsigned Windows exe", () => {
    // signAndEditExecutable: false skips resource editing too, leaving Electron's icon on Haptic.exe and its shortcuts.
    const config = readFileSync(join(desktop, "electron-builder.yml"), "utf8");
    expect(config).not.toMatch(/^\s*signAndEditExecutable:\s*false\b/m);
    expect(config).toMatch(/^\s*signExecutable:\s*false\b/m);
  });

  it("ships an icon electron-builder accepts on macOS (at least 512 px), Windows and Linux", () => {
    const png = readFileSync(join(desktop, "build/icon.png"));
    expect(png.subarray(1, 4).toString("latin1")).toBe("PNG");
    expect(Math.min(png.readUInt32BE(16), png.readUInt32BE(20))).toBeGreaterThanOrEqual(512);
  });
});

/** Each menu as `label: roles`, separators as "-". */
function outline(items: MenuItemConstructorOptions[]): string[] {
  return items.map(menu => `${menu.label}: ${(menu.submenu as MenuItemConstructorOptions[]).map(item => item.role ?? "-").join(" ")}`);
}

describe("editorMenuTemplate", () => {
  const MAC = [
    "Haptic: about - services - hide hideOthers unhide - quit",
    "Edit: undo redo - cut copy paste selectAll",
    "View: resetZoom zoomIn zoomOut - togglefullscreen",
    "Window: minimize zoom close - front",
  ];
  const WINDOWS_AND_LINUX = [
    "Edit: undo redo - cut copy paste selectAll",
    "View: resetZoom zoomIn zoomOut - togglefullscreen",
    "Window: minimize close",
  ];
  const DEVELOPER = "Developer: reload forceReload toggleDevTools";

  it("gives packaged macOS builds the app, Edit, View and Window menus, with no reload or developer tools", () => {
    const menu = editorMenuTemplate({ platform: "darwin", isPackaged: true, appName: "Haptic" });
    expect(outline(menu)).toEqual(MAC);
    expect(menu.find(item => item.label === "Window")?.role).toBe("window");
  });

  it("adds the Developer menu to unpackaged macOS runs", () => {
    expect(outline(editorMenuTemplate({ platform: "darwin", isPackaged: false, appName: "Haptic" }))).toEqual([...MAC, DEVELOPER]);
  });

  it("gives packaged Windows and Linux builds a visible Edit, View and Window menu bar with no File menu", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(outline(editorMenuTemplate({ platform, isPackaged: true, appName: "Haptic" }))).toEqual(WINDOWS_AND_LINUX);
    }
  });

  it("adds the Developer menu to unpackaged Windows and Linux runs", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(outline(editorMenuTemplate({ platform, isPackaged: false, appName: "Haptic" }))).toEqual([...WINDOWS_AND_LINUX, DEVELOPER]);
    }
  });
});
