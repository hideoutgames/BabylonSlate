import { callMain } from "./electron-call";
import { getHostPlatform } from "./platform";

/** The desktop preload's project file actions (`haptic.projectFiles`). */
interface ElectronProjectFilesBridge {
  openPath(path: string): Promise<void>;
  onChanged(listener: () => void): () => void;
}

/**
 * What the host can do with the open project's files outside the editor. Only the desktop app has
 * it: opening a Code asset's `.ts` in the computer's default editor, and telling the editor when
 * files change outside it (a folder watch, debounced). Web, iOS and Android have none.
 */
export interface ProjectFilesHost {
  /** Opens a project `.ts` file with the computer's default app for it; rejects with the reason it could not. */
  openExternally(path: string): Promise<void>;
  /** Calls `listener` after files in the open project changed outside the editor; returns the unsubscribe. */
  subscribeExternalChanges(listener: () => void): () => void;
}

export function getProjectFilesHost(): ProjectFilesHost | null {
  if (getHostPlatform() !== "electron") return null;
  const bridge = (globalThis as { haptic?: { projectFiles?: ElectronProjectFilesBridge } }).haptic?.projectFiles;
  if (!bridge) return null;
  return {
    openExternally: (path) => callMain(() => bridge.openPath(path), path),
    subscribeExternalChanges: (listener) => bridge.onChanged(listener),
  };
}
