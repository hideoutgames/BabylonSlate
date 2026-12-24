import { useCallback, useEffect, useState } from "react";
import type { EngineSettings } from "@haptic/vfs";
import { PLAY_PANEL_HEIGHT, playTools } from "../lib/play-tools";

/**
 * The Debug menu toggles and rendering overrides Play starts with: each follows
 * its saved default, and a toggle saves its new value as the default.
 */
export function usePlayDebuggerDefaults({
  appSettings,
  updateDebuggerDefaults,
}: {
  appSettings: EngineSettings;
  updateDebuggerDefaults: (patch: Partial<EngineSettings["debuggerDefaults"]>) => Promise<void>;
}) {
  const [previewBuild, setPreviewBuildState] = useState(false);
  const [playFromScene, setPlayFromSceneState] = useState(true);
  const [pauseOnPlay, setPauseOnPlayState] = useState(false);

  // Saved Debug menu defaults apply field by field: a settings write re-applies only the fields it
  // changed, so it no longer reverts another field whose own write is still queued behind it.
  const savedDefaults = appSettings.debuggerDefaults;
  const savedPreviewBuild = savedDefaults.previewBuild === true;
  const savedPlayFromScene = savedDefaults.playFromScene !== false;
  const savedPauseOnPlay = savedDefaults.pauseOnPlay === true;
  useEffect(() => setPreviewBuildState(savedPreviewBuild), [savedPreviewBuild]);
  useEffect(() => setPlayFromSceneState(savedPlayFromScene), [savedPlayFromScene]);
  useEffect(() => setPauseOnPlayState(savedPauseOnPlay), [savedPauseOnPlay]);
  // The debug tools open as they were left.
  const { toolsFullScreen = true, toolsHeight = PLAY_PANEL_HEIGHT.half, statsExpanded = false } = savedDefaults;
  useEffect(() => playTools.restore({ fullScreen: toolsFullScreen, height: toolsHeight, statsExpanded }), [toolsFullScreen, toolsHeight, statsExpanded]);
  useEffect(() => playTools.onArranged((layout) => {
    void updateDebuggerDefaults({ toolsFullScreen: layout.fullScreen, toolsHeight: layout.height, statsExpanded: layout.statsExpanded });
  }), [updateDebuggerDefaults]);
  const setPreviewBuild = useCallback((value: boolean) => {
    setPreviewBuildState(value);
    void updateDebuggerDefaults({ previewBuild: value });
  }, [updateDebuggerDefaults]);

  const setPlayFromScene = useCallback((value: boolean) => {
    setPlayFromSceneState(value);
    void updateDebuggerDefaults({ playFromScene: value });
  }, [updateDebuggerDefaults]);

  const setPauseOnPlay = useCallback((value: boolean) => {
    setPauseOnPlayState(value);
    void updateDebuggerDefaults({ pauseOnPlay: value });
  }, [updateDebuggerDefaults]);

  return {
    previewBuild,
    setPreviewBuild,
    playFromScene,
    setPlayFromScene,
    pauseOnPlay,
    setPauseOnPlay,
    // Following Scalability, Play starts at its resolution and with post-processing.
    postProcessingEnabled: appSettings.editorPostProcessing ?? true,
    hardwareScalingLevel: 1 / (appSettings.editorResolutionScale ?? 1),
  };
}
