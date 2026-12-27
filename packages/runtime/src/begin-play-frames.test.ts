import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";
import type { CompiledScript } from "./script-host";

const PROBE: CompiledScript = {
  assetGuid: "probe.class", classId: "Probe", parentClassId: "Actor", anchors: [],
  entryPoints: [
    { name: "onBeginPlay", event: "onBeginPlay", isAsync: true },
    { name: "onTick", event: "onTick", isAsync: false },
  ],
  source: `
    const note = (ctx, text) => ctx.log("log", "Probe", text + " " + ctx.getDeltaSeconds());
    export async function onBeginPlay(ctx) { note(ctx, "begin"); await ctx.delay(0); note(ctx, "after a Delay"); }
    export function onTick(ctx) { note(ctx, "tick"); }`,
};

/** Plays as the worker does: frames go on while the Scene loads, `loadingFrames` of them until the host has shown it. */
async function played(loadingFrames: number): Promise<string[]> {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, dt: 0.25, preferSoftwarePhysics: true, cooperativeSceneLoading: true, deferSceneModelsReady: true,
    playScene: { ...createDefaultScene(), actors: [createActor("probe", "Probe", { classId: "Probe" })] },
    onCommand: (command) => commands.push(command),
  });
  try {
    const boot = createPlayBootCoordinator();
    void boot.queueScripts(runtime, [PROBE], []);
    await boot.play(runtime);
    for (let frame = 0; frame < loadingFrames; frame++) runtime.frame(0.5);
    const realized = commands.find((command) => command.type === "sceneRealized")!;
    runtime.notifySceneModelsReady(realized.sceneAssetGuid, realized.sceneLoadId);
    for (let frame = 0; frame < 2; frame++) {
      runtime.frame(0.5);
      await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    }
    return commands.flatMap((command) => command.type === "log" && command.category === "Probe" ? [command.message] : []);
  } finally { runtime.stop(); }
}

describe("Begin Play of a Scene", () => {
  it.each([0, 1, 5])("runs before the first tick and reads no frame, after %i frames of loading", async (loadingFrames) => {
    expect(await played(loadingFrames)).toEqual(["begin 0", "tick 0.5", "after a Delay 0.5", "tick 0.5"]);
  });
});
