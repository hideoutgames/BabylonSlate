import type { MenuItemConstructorOptions } from "electron";

/** The editor's name wherever the OS or Electron shows it. */
export const APP_NAME = "Haptic";

export interface HostIdentityInput {
  isPackaged: boolean;
  platform: NodeJS.Platform;
  /** `icon.png` beside the host bundle, staged by `scripts/build-host.mjs`. */
  iconPath: string;
  iconExists: boolean;
}

export interface HostIdentity {
  /** Passed to `app.setName`, or null to keep the name Electron chose. */
  name: string | null;
  /** macOS Dock icon (`app.dock.setIcon`). */
  dockIcon: string | null;
  /** `BrowserWindow` `icon` on Windows and Linux. */
  windowIcon: string | null;
}

/**
 * A packaged app takes its name and icon from its bundle (electron-builder's
 * `productName` and `build/icon.png`). An unpackaged run is Electron's own
 * binary, so it is renamed and given the staged icon at runtime; a missing icon
 * only leaves Electron's.
 */
export function hostIdentity({ isPackaged, platform, iconPath, iconExists }: HostIdentityInput): HostIdentity {
  if (isPackaged) return { name: null, dockIcon: null, windowIcon: null };
  const icon = iconExists ? iconPath : null;
  return {
    name: APP_NAME,
    dockIcon: platform === "darwin" ? icon : null,
    windowIcon: platform === "darwin" ? null : icon,
  };
}

export interface EditorMenuInput {
  platform: NodeJS.Platform;
  isPackaged: boolean;
  appName: string;
}

const EDIT_MENU: MenuItemConstructorOptions = {
  label: "Edit",
  submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }],
};

/** Zoom and the only full-screen toggle (Ctrl+Cmd+F on macOS, F11 elsewhere). */
const VIEW_MENU: MenuItemConstructorOptions = {
  label: "View",
  submenu: [{ role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }],
};

const DEVELOPER_MENU: MenuItemConstructorOptions = {
  label: "Developer",
  submenu: [{ role: "reload" }, { role: "forceReload" }, { role: "toggleDevTools" }],
};

/**
 * The editor's application menu, for `Menu.setApplicationMenu`: Electron's default
 * keys without its File menu. macOS has the app menu, Edit, View and Window (with
 * Close Window); Windows and Linux a visible Edit, View and Window. Only unpackaged
 * runs add Reload and Developer Tools, so packaged builds have no item or accelerator
 * for them. Exported games build their own menu (`game-host.ts`).
 */
export function editorMenuTemplate({ platform, isPackaged, appName }: EditorMenuInput): MenuItemConstructorOptions[] {
  const development = isPackaged ? [] : [DEVELOPER_MENU];
  if (platform !== "darwin") {
    return [EDIT_MENU, VIEW_MENU, { label: "Window", submenu: [{ role: "minimize" }, { role: "close" }] }, ...development];
  }
  return [
    {
      label: appName,
      submenu: [
        { role: "about" }, { type: "separator" }, { role: "services" }, { type: "separator" },
        { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" },
      ],
    },
    EDIT_MENU,
    VIEW_MENU,
    { label: "Window", role: "window", submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }, { type: "separator" }, { role: "front" }] },
    ...development,
  ];
}
