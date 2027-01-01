import { MISSING_STARTUP_SCENE_MESSAGE } from "@haptic/exporter";

/** What to do where the project has no Startup Scene to play: the setting is empty, or names a Scene the editor cannot find. */
export function startupSceneAdvice(startupSceneGuid: string | null | undefined): string {
  return startupSceneGuid?.trim()
    ? "The Startup Scene is missing or in a disabled plugin. Enable the plugin, or choose another Scene in Project Settings."
    : MISSING_STARTUP_SCENE_MESSAGE;
}
