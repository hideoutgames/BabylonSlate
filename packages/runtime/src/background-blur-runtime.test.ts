import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import type { CommandMessage } from "@haptic/bridge";
import { createInProcessRuntime } from "./driver";
import type { CompiledScript } from "./script-host";

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe("2D Background Blur in Play", () => {
  it("sends its settings with its quad, takes Blur Strength writes live without a rebuild, and tweens its Opacity", async () => {
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("glass", "Glass", { classId: "Glass", components: [
      { id: "blur", classId: "2DBackgroundBlurComponent", properties: { blurStrength: 24, cornerRadius: 0.5, hitTest: "ignore" } },
    ] })];
    const script: CompiledScript = { classId: "Glass", parentClassId: "SceneLayerActor", assetGuid: "glass", anchors: [],
      entryPoints: [{ name: "Sharpen", event: "Sharpen", isAsync: false }, { name: "Fade", event: "Fade", isAsync: true }],
      source: `export function Sharpen(ctx) {
        const blur = ctx.getComponentById(ctx.self, "blur");
        ctx.$setVariableOn(blur, "blurStrength", 250);
      }
      export async function Fade(ctx) {
        await ctx.tweenProperty(ctx.getComponentById(ctx.self, "blur"), "overlay.opacity", "float", 1, 0, 2, "linear");
      }`,
    };
    const commands: CommandMessage[] = [];
    const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, dt: 0.5,
      playScene: createDefaultScene(), sceneLayerLibrary: { hud: layer }, onCommand: (command) => commands.push(command) });
    try {
      await runtime.loadScripts([script]); runtime.realizePlayWorld(); runtime.start();
      const live = runtime.createSceneLayer("hud")!;
      const assigned = commands.find((command) => command.type === "assignMesh" && command.parts?.some((part) => part.componentId === "blur"));
      expect(assigned?.type === "assignMesh" ? assigned.parts?.find((part) => part.componentId === "blur") : undefined).toMatchObject({
        meshKind: "2dbackgroundblur", backgroundBlur: { blurStrength: 24, cornerRadius: 0.5 }, overlayStyle: { opacity: 1, tint: [1, 1, 1, 1] },
      });
      const glass = runtime.getWorld().findActor(`${live.guid}:glass`)!;
      commands.length = 0;
      runtime.invokeScriptEvent("Glass", "Sharpen", glass);
      expect(commands.filter((command) => command.type === "setBackgroundBlur")).toEqual([
        expect.objectContaining({ componentId: "blur", properties: { blurStrength: 100, cornerRadius: 0.5 } }),
      ]);
      expect(commands.some((command) => command.type === "assignMesh")).toBe(false);
      commands.length = 0;
      void runtime.invokeScriptEvent("Glass", "Fade", glass);
      runtime.tick(); await flush();
      const style = commands.find((command) => command.type === "setOverlayVisualStyle" && command.componentId === "blur");
      expect(style?.type === "setOverlayVisualStyle" ? style.style.opacity : undefined).toBeCloseTo(0.75);
      expect(commands.some((command) => command.type === "assignMesh")).toBe(false);
    } finally { runtime.stop(); }
  });
});
