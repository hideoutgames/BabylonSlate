import { describe, expect, it } from "vitest";
import { isPlayEngineCommandType } from "./play-engine-commands";

describe("isPlayEngineCommandType", () => {
  it("delivers physics and live navigation visualizations to both Play render hosts", () => {
    for (const type of ["setShowCollision", "debugColliders", "setShowPathfinding", "setShowNavAgent", "debugNavigation", "debugNavBlockers"]) {
      expect(isPlayEngineCommandType(type), type).toBe(true);
    }
  });
  it("forwards the baked custom easing curves to the renderer, which samples camera blends and text reveals", () => {
    expect(isPlayEngineCommandType("setCustomEasingCurves")).toBe(true);
  });
  it("forwards runtime material parameter writes to the renderer", () => {
    expect(isPlayEngineCommandType("setMaterialParameter")).toBe(true);
  });
  it("forwards session scalability transactions to the Play engine", () => {
    expect(isPlayEngineCommandType("setScalability")).toBe(true);
  });
  it("forwards Scene lifecycle, compositor commands and despawn onto the Play engine", () => {
    expect(isPlayEngineCommandType("sceneLoading")).toBe(true);
    expect(isPlayEngineCommandType("activeScene")).toBe(true);
    expect(isPlayEngineCommandType("sceneLoadFailed")).toBe(true);
    expect(isPlayEngineCommandType("sceneStreamLoading")).toBe(true);
    expect(isPlayEngineCommandType("sceneStreamRemoved")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerLoading")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerCreate")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerRemove")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerHost")).toBe(true);
    expect(isPlayEngineCommandType("layerComponentRedraw")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerClear")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerPostProcess")).toBe(true);
    expect(isPlayEngineCommandType("sceneLayerCamera")).toBe(true);
    expect(isPlayEngineCommandType("despawn")).toBe(true);
  });

  it("does not forward host-only commands such as stats or the graph debugger's views", () => {
    for (const type of ["stats", "debugRoster", "executionTrace", "btState"]) {
      expect(isPlayEngineCommandType(type), type).toBe(false);
    }
  });

  it("forwards the console's render debug switches to the Play engine", () => {
    for (const type of ["setPostProcessingDebug", "setRenderTargetCapturesDebug", "setWaterDebug", "setShadowDebug", "setGpuBusyProbeDebug"]) {
      expect(isPlayEngineCommandType(type), type).toBe(true);
    }
  });

  it("routes bone attachments to both Play engine hosts", () => {
    expect(isPlayEngineCommandType("attachToBone")).toBe(true);
  });

  it("delivers cable frames and live voice gain changes to the Play engine", () => {
    expect(isPlayEngineCommandType("cableFrame")).toBe(true);
    expect(isPlayEngineCommandType("springArmProbe")).toBe(true);
    expect(isPlayEngineCommandType("setVoiceGain")).toBe(true);
  });
});
