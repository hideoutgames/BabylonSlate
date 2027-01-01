// @vitest-environment jsdom
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, createDefaultSceneLayer } from "@haptic/core";
import { adaptNullEngineFrameGraph } from "@haptic/render/framegraph-test-fixtures";
// The renderer draws lit surfaces on the light block, as a shipped Engine does.
import "@haptic/render/light-block-engine";
import { uiControl2DMesh } from "@haptic/render/ui-controls2d-mesh";
import { createInProcessRuntime, runtimeOptionsFromLoadControl, type RuntimeDriver } from "@haptic/runtime";
import { startPlaySession, type PlaySession } from "./play-session";

const game = vi.hoisted(() => ({ runtime: null as unknown }));
vi.mock("@haptic/runtime", async (importOriginal) => {
  const runtime = await importOriginal<typeof import("@haptic/runtime")>();
  return { ...runtime, createRuntimeFromLoad: vi.fn((load: Parameters<typeof runtimeOptionsFromLoadControl>[0], onCommand: never) =>
    game.runtime = createInProcessRuntime({ ...runtimeOptionsFromLoadControl(load), onCommand, preferSoftwarePhysics: true })) };
});
vi.mock("./game-worker-host", () => ({ createGameWorkerHost: () => { throw new Error("No worker"); } }));

const SIZE = 256;
let session: PlaySession | undefined;
let engine: NullEngine | undefined;
afterEach(() => {
  session?.stop(); session = undefined;
  engine?.dispose(); engine = undefined;
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A Simulation of a Scene whose layer holds one 2D Numeric Input, with the real view and the game in the page. */
async function simulate() {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: SIZE, renderHeight: SIZE, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 }));
  Object.assign(engine.getCaps(), { maxTextureSize: 4096, maxDrawBuffers: 4, drawBuffersExtension: true, textureFloatRender: true, textureHalfFloatRender: true });
  const renderLoop = vi.spyOn(engine, "runRenderLoop");
  const animationFrames = new Map<number, FrameRequestCallback>();
  let last = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { animationFrames.set(++last, callback); return last; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { animationFrames.delete(id); });
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0; canvas.width = canvas.height = SIZE;
  for (const side of ["clientWidth", "clientHeight"]) Object.defineProperty(canvas, side, { value: SIZE });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) });
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
  document.body.append(canvas);
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: SIZE, height: SIZE } };
  layer.actors = [createActor("form", "Form", { classId: "Form", components: [
    { id: "number", classId: "2DNumericInputComponent", properties: { width: 200, height: 60, min: 0, max: 100, step: 1 } }] })];
  const scene = createDefaultScene();
  const events = ["Set7", "Off", "On", "Focus"];
  /** Whether the Scene still loads or waits for the frame that shows it; null until its load reports. */
  let loading: boolean | null = null;
  session = startPlaySession({
    mode: "simulate", canvas, sharedEngine: engine, sceneAssetGuid: "world",
    onSceneLoading: (state) => { loading = state !== null; },
    scene: { ...scene, actors: [], settings: { ...scene.settings, sceneLayers: [{ assetGuid: "form", zOrder: 0, enabled: true }] } },
    sceneLayers: [{ guid: "form", layer }],
    scripts: [{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [], source: `
      const number = (ctx) => ctx.getComponentById(ctx.self, "number");
      export function Set7(ctx) { ctx.callComponentFunction(number(ctx), "setUIControlValue", { value: 7 }); }
      export function Off(ctx) { ctx.$setVariableOn(number(ctx), "enabled", false); }
      export function On(ctx) { ctx.$setVariableOn(number(ctx), "enabled", true); }
      export function Focus(ctx) { ctx.callComponentFunction(number(ctx), "setFocusTarget", {}); }`,
      entryPoints: events.map((name) => ({ name, event: name, isAsync: false })) }],
  });
  const view = session.handle;
  const frame = async () => {
    const due = [...animationFrames.values()]; animationFrames.clear();
    for (const callback of due) callback(performance.now());
    renderLoop.mock.calls[0]?.[0]?.();
    engine!.onEndFrameObservable.notifyObservers(engine!);
    await new Promise((resolve) => setTimeout(resolve, 2));
  };
  const mesh = () => view.sceneLayerScenes()[0]?.scene.meshes.find((entry) => entry.name.endsWith("|number"));
  // The Scene's own layers show, and take input, with its world: from the frame that shows it, which ends the load
  // however many frames the game's first tick takes to arrive.
  await vi.waitFor(async () => { await frame(); expect([mesh()?.isVisible, loading]).toEqual([true, false]); }, { timeout: 20_000, interval: 1 });
  const runtime = game.runtime as RuntimeDriver;
  const form = runtime.getWorld().getActors().find((actor) => actor.classId === "Form")!;
  const visual = () => uiControl2DMesh(mesh() as never)!;
  return {
    session, visual, frame,
    /** What the game holds and what the view shows. */
    values: () => [form.components[0]!.getVariable("value"), visual().properties.value],
    run: (event: string) => runtime.invokeScriptEvent("Form", event, form),
    key: (key: string) => canvas.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true })),
    /** Taps the number and types into it. */
    type(text: string, confirm = false) {
      for (const type of ["pointerdown", "pointerup"]) canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true, bubbles: true }),
        { pointerId: 1, clientX: SIZE / 2, clientY: SIZE / 2, pointerType: "touch", button: 0, buttons: type === "pointerup" ? 0 : 1 }));
      const editor = document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]")!;
      editor.value = text;
      editor.dispatchEvent(new InputEvent("input"));
      if (confirm) editor.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    },
  };
}

it.each([
  ["a pause", (play: PlaySession) => play.setPauseReason("user", true), (play: PlaySession) => play.setPauseReason("user", false)],
  ["Edit mode", (play: PlaySession) => play.setInputMode("edit"), (play: PlaySession) => play.setInputMode("game")],
] as const)("shows what a Simulation's game sets on a number whose typing %s cut short, which the game never got", async (_name, begin, end) => {
  const { session: play, values, run, type } = await simulate();
  type("42");
  await begin(play);
  expect(values()).toEqual([0, 0]);
  await end(play);
  run("Set7");
  expect(values()).toEqual([7, 7]);
}, 60_000);

it("gives a control the focus after a Simulation's Edit mode, in which the game switched it off while it had the focus", async () => {
  const { session: play, visual, frame, values, run, key, type } = await simulate();
  type("5", true);
  await play.setInputMode("edit");
  run("Off"); await frame();
  run("On"); await frame();
  await play.setInputMode("game");
  run("Focus");
  expect(visual().focused).toBe(true);
  expect(values()).toEqual([5, 5]);
  key("ArrowRight");
  expect(values()).toEqual([6, 6]);
}, 60_000);

it("works by keys the number a Simulation's game gave the focus in Edit mode", async () => {
  const { session: play, values, run, key } = await simulate();
  await play.setInputMode("edit");
  run("Focus");
  await play.setInputMode("game");
  key("ArrowRight");
  expect(values()).toEqual([1, 1]);
}, 60_000);
