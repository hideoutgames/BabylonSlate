import { codeSourcePathFor } from "@haptic/core";
import { getProjectFilesHost, type ProjectFilesHost } from "@haptic/vfs";

/**
 * Open in External Editor: the host that can open project files in other apps (the desktop app), or
 * null where the action is not offered (web, iOS, Android).
 */
export function codeExternalEditorHost(): ProjectFilesHost | null {
  return getProjectFilesHost();
}

/** Opens the Code asset at `assetPath` by its `.ts` source, in the computer's default app for it. */
export function openCodeSourceExternally(host: ProjectFilesHost, assetPath: string): Promise<void> {
  return host.openExternally(codeSourcePathFor(assetPath));
}
