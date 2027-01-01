import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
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

describe("focus navigation before a Scene's game has begun", () => {
  type Phase = "down" | "up";
  const key = (code: string) => (["down", "up"] as Phase[]).map((phase) => ({ kind: "key" as const, tick: 0, code, phase }));
  const pad = (button: number) => [1, 0].map((value) => ({ kind: "gamepad" as const, tick: 0, gamepadIndex: 0, axes: [0, 0], buttons: Array.from({ length: 16 }, (_, index) => index === button ? value : 0) }));
  const button = (id: string, x: number) => {
    const actor = createActor(id, id, { classId: "Button", components: [{ id: `${id}-button`, classId: "2DButtonComponent", properties: {} }] });
    actor.transform.position[0] = x;
    return actor;
  };
  /**
   * A level whose HUD, two buttons side by side, is ready as its game is about to begin, under a loading screen with one
   * button. `run` sends input and runs a frame; `focused` names what has the focus and `clicks` what was clicked.
   */
  async function hud(options: { loadingScreen?: boolean; focusesRight?: boolean } = {}) {
    const layer = (...actors: ReturnType<typeof button>[]) => Object.assign(createDefaultSceneLayer(), { actors });
    const scene = createDefaultScene();
    scene.actors = [createActor("probe", "Probe", { classId: "Probe" })];
    scene.settings.sceneLayers = [{ assetGuid: "hud", zOrder: 0, enabled: true }];
    const commands: CommandMessage[] = [], clicks: string[] = [];
    const runtime = createInProcessRuntime({
      seed: 1, dt: 1 / 60, preferSoftwarePhysics: true, cooperativeSceneLoading: true, deferSceneModelsReady: true, playSceneGuid: "level", playScene: scene,
      sceneLayerLibrary: { hud: layer(button("left", 0), button("right", 5)), cover: layer(button("skip", 0)) },
      onCommand: (command) => { commands.push(command); if (command.type === "log" && command.category === "Click") clicks.push(command.message); },
    });
    const boot = createPlayBootCoordinator();
    void boot.queueScripts(runtime, [probe(""), {
      assetGuid: "button.class", classId: "Button", parentClassId: "SceneLayerActor", anchors: [],
      entryPoints: [...["left", "right", "skip"].map((id) => ({ name: "onClick", event: "onClick", isAsync: false, componentId: `${id}-button` })), { name: "onBeginPlay", event: "onBeginPlay", isAsync: false }],
      source: `
        export function onClick(ctx) { ctx.log("log", "Click", ctx.self.guid.split(":").pop()); }
        export function onBeginPlay(ctx) {
          if (${options.focusesRight === true} && ctx.self.guid.endsWith(":right")) ctx.callComponentFunction(ctx.self.components[0], "setFocusTarget", {});
        }`,
    }], []);
    await boot.play(runtime);
    if (options.loadingScreen) runtime.createSceneLayer("cover", 9);
    const settle = async () => { for (let count = 0; count < 20; count++) { await new Promise((resolve) => setTimeout(resolve, 0)); runtime.frame(1 / 60); } };
    await settle();
    for (const command of [...commands]) if (command.type === "sceneLayerRealized") runtime.notifySceneLayerReady(command.layerId, command.layerLoadId);
    const run = (events: Parameters<typeof runtime.pushInput>[0] = []) => { runtime.pushInput(events); runtime.frame(1 / 60); };
    const focused = () => runtime.getWorld().getActors().flatMap((actor) => actor.components).find((component) => component.getVariable("focused") === true)?.owner?.guid.split(":").pop();
    const began = () => commands.some((command) => command.type === "sceneBegan");
    const present = () => { const realized = commands.find((command) => command.type === "sceneRealized")!; runtime.notifySceneModelsReady(realized.sceneAssetGuid, realized.sceneLoadId); };
    /** A press on a button, slid off it before it is over: it clicks nothing and leaves the focus there. */
    const press = (id: string) => {
      const actor = runtime.getWorld().getActors().find((entry) => entry.guid.endsWith(`:${id}`))!;
      for (const event of ["onPressStart", "onPressEnd"] as const) runtime.applySceneLayerPointer({ type: "sceneLayerPointer", layerId: actor.sceneLayerId!, actorGuid: actor.guid, componentId: `${id}-button`, event });
    };
    return { runtime, run, press, focused, clicks, began, present };
  }

  it.each([["the keyboard", key("Enter"), key("ArrowRight")], ["a gamepad", pad(0), pad(15)]] as const)("leaves the Scene's own buttons to nobody until then, with %s", async (_name, activate, right) => {
    const { runtime, run, press, focused, clicks, began, present } = await hud();
    try {
      // The HUD has loaded and the world has not; then the game's first tick, which the frame that shows both follows.
      for (const events of [activate, right]) { run([...events]); expect(focused()).toBeUndefined(); }
      runtime.applySceneLayerFocusNavigate(false);
      expect(focused()).toBeUndefined();
      present();
      expect(began()).toBe(false);
      run([...activate]);
      expect({ clicks: [...clicks], focused: focused(), began: began() }).toEqual({ clicks: [], focused: undefined, began: true });
      // From here a press gives a button the focus, Activate clicks the one that has it, and a direction moves it.
      press("left");
      run([...activate]);
      expect({ clicks: [...clicks], focused: focused() }).toEqual({ clicks: ["left"], focused: "left" });
      run([...right]);
      expect(focused()).toBe("right");
    } finally { runtime.stop(); }
  });

  it("goes to a loading screen's button meanwhile", async () => {
    const { runtime, run, press, focused, clicks } = await hud({ loadingScreen: true });
    try {
      press("skip");
      run(key("Enter"));
      expect({ clicks, focused: focused() }).toEqual({ clicks: ["skip"], focused: "skip" });
    } finally { runtime.stop(); }
  });

  it("keeps the focus a script gives in Begin Play, and presses nothing with it before", async () => {
    const { runtime, run, focused, clicks, began, present } = await hud({ focusesRight: true });
    try {
      expect(focused()).toBe("right");
      run(key("Enter"));
      runtime.applySceneLayerFocusNavigate(true);
      expect(focused()).toBe("right");
      present();
      run([...key("ArrowLeft"), ...key("Enter")]);
      expect({ clicks: [...clicks], focused: focused(), began: began() }).toEqual({ clicks: [], focused: "right", began: true });
      run(key("Enter"));
      expect(clicks).toEqual(["right"]);
    } finally { runtime.stop(); }
  });
});
