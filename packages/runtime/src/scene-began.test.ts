import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene } from "@haptic/core";
import { createInProcessRuntime } from "./driver";
import { createPlayBootCoordinator } from "./play-boot";
import type { CompiledScript } from "./script-host";

const probe = (begin: string, tick = ""): CompiledScript => ({
  assetGuid: "probe.class", classId: "Probe", parentClassId: "Actor", anchors: [],
  entryPoints: [
    { name: "onBeginPlay", event: "onBeginPlay", isAsync: false },
    { name: "onTick", event: "onTick", isAsync: false },
  ],
  source: `
    export function onBeginPlay(ctx) { ctx.log("log", "Probe", "begin"); ${begin} }
    export function onTick(ctx) { ctx.log("log", "Probe", "tick"); ${tick} }`,
});

/** Plays as the worker does, up to the load's first frame; `events` are what the probe logged and when the Scene began. */
async function loaded(script: CompiledScript, options: { paused?: boolean; pauseOnErrors?: boolean } = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, dt: 1 / 60, preferSoftwarePhysics: true, cooperativeSceneLoading: true, deferSceneModelsReady: true,
    playSceneGuid: "level", ...(options.pauseOnErrors ? { pauseOnErrors: true } : {}),
    playScene: { ...createDefaultScene(), actors: [createActor("probe", "Probe", { classId: "Probe" })] },
    onCommand: (command) => commands.push(command),
  });
  const boot = createPlayBootCoordinator();
  void boot.queueScripts(runtime, [script], []);
  await boot.play(runtime);
  runtime.frame(1 / 60);
  if (options.paused) runtime.pause();
  const events = () => commands.flatMap((command) => command.type === "sceneBegan" ? ["began"]
    : command.type === "log" && command.category === "Probe" ? [command.message] : []);
  const realized = commands.find((command) => command.type === "sceneRealized")!;
  expect(events()).toEqual([]);
  runtime.notifySceneModelsReady(realized.sceneAssetGuid, realized.sceneLoadId);
  return { runtime, commands, realized, events };
}

describe("a Scene's game has begun", () => {
  it("after Begin Play and the first tick, once", async () => {
    const { runtime, commands, realized, events } = await loaded(probe(""));
    try {
      expect(events()).toEqual(["begin"]);
      runtime.frame(1 / 60);
      runtime.frame(1 / 60);
      expect(events()).toEqual(["begin", "tick", "began", "tick"]);
      expect(commands.find((command) => command.type === "sceneBegan")).toEqual({ type: "sceneBegan", sceneAssetGuid: realized.sceneAssetGuid, sceneLoadId: realized.sceneLoadId });
    } finally { runtime.stop(); }
  });

  it("at once when it starts paused, and not again when it resumes", async () => {
    const { runtime, events } = await loaded(probe(""), { paused: true });
    try {
      expect(events()).toEqual(["began"]);
      runtime.resume();
      runtime.frame(1 / 60);
      expect(events()).toEqual(["began", "begin", "tick"]);
    } finally { runtime.stop(); }
  });

  it("when a pause comes between Begin Play and the first tick, but not for a hidden page", async () => {
    const { runtime, events } = await loaded(probe(""));
    try {
      runtime.pause("lifecycle");
      expect(events()).toEqual(["begin"]);
      runtime.pause();
      expect(events()).toEqual(["begin", "began"]);
    } finally { runtime.stop(); }
  });

  it("when Pause on Errors stops it in Begin Play", async () => {
    const { runtime, events } = await loaded(probe("throw new Error(\"broken\");"), { pauseOnErrors: true });
    try {
      runtime.nextTask();
      runtime.frame(1 / 60);
      runtime.frame(1 / 60);
      expect(events()).toContain("began");
      expect(events().filter((event) => event === "began")).toHaveLength(1);
    } finally { runtime.stop(); }
  });

  it("never for a load the session ended before its first tick", async () => {
    const { runtime, events } = await loaded(probe(""));
    runtime.stop();
    expect(events()).toEqual(["begin"]);
  });
});
