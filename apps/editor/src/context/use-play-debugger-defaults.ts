import { useCallback, useEffect, useRef, useState } from "react";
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
  const [postProcessingEnabled, setPostProcessingEnabled] = useState(true);
  const [hardwareScalingLevel, setHardwareScalingLevel] = useState(1);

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
  // While a newer arrangement is still being saved, an older one coming back must not replace it.
  const savingTools = useRef(0);
  useEffect(() => {
    if (savingTools.current === 0) playTools.restore({ fullScreen: toolsFullScreen, height: toolsHeight, statsExpanded });
  }, [toolsFullScreen, toolsHeight, statsExpanded]);
  useEffect(() => playTools.onArranged((layout) => {
    savingTools.current += 1;
    void updateDebuggerDefaults({ toolsFullScreen: layout.fullScreen, toolsHeight: layout.height, statsExpanded: layout.statsExpanded })
      .catch(() => {})
      .finally(() => { savingTools.current -= 1; });
  }), [updateDebuggerDefaults]);
  const savedPostProcessing = typeof appSettings.postProcessingEnabled === "boolean"
    ? appSettings.renderingOverridesEnabled !== true || appSettings.postProcessingEnabled
    : undefined;
  const savedScaling = typeof appSettings.hardwareScalingLevel === "number"
    ? (appSettings.renderingOverridesEnabled === true ? appSettings.hardwareScalingLevel : 1)
    : undefined;
  useEffect(() => { if (savedPostProcessing !== undefined) setPostProcessingEnabled(savedPostProcessing); }, [savedPostProcessing]);
  useEffect(() => { if (savedScaling !== undefined) setHardwareScalingLevel(savedScaling); }, [savedScaling]);

  const persistDebuggerDefaults = useCallback(
    async (patch: Partial<EngineSettings["debuggerDefaults"]>) => {
      await updateDebuggerDefaults(patch);
    },
    [updateDebuggerDefaults],
  );

  const setPreviewBuild = useCallback((value: boolean) => {
    setPreviewBuildState(value);
    void persistDebuggerDefaults({ previewBuild: value });
  }, [persistDebuggerDefaults]);

  const setPlayFromScene = useCallback((value: boolean) => {
    setPlayFromSceneState(value);
    void persistDebuggerDefaults({ playFromScene: value });
  }, [persistDebuggerDefaults]);

  const setPauseOnPlay = useCallback((value: boolean) => {
    setPauseOnPlayState(value);
    void persistDebuggerDefaults({ pauseOnPlay: value });
  }, [persistDebuggerDefaults]);

  return {
    previewBuild,
    setPreviewBuild,
    playFromScene,
    setPlayFromScene,
    pauseOnPlay,
    setPauseOnPlay,
    postProcessingEnabled,
    hardwareScalingLevel,
  };
}
