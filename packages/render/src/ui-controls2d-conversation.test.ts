// @vitest-environment jsdom
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isPlayEngineCommandType, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime, runtimePort, viewToRuntimeCallbacks, type RuntimeDriver, type ViewControl } from "@haptic/runtime";
import { createEngine } from "./editor-engine";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { mockCubeTextureIO } from "./texture-test-fixtures";
import { uiControl2DMesh } from "./ui-controls2d-mesh";

const cleanup: Array<() => void> = [];
afterEach(() => {
  while (cleanup.length) cleanup.pop()!();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

const SIZE = 256;

/**
 * A game and its Play view as a worker joins them: what the view tells the game waits until `deliver`, and what the game
 * says in return reaches the view then. The layer holds a text field above a slider; `source` is its Class's script.
 */
async function conversation(source: string, entryPoints: string[], handlers: Array<{ name: string; event: string; componentId: string }> = []) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: SIZE, renderHeight: SIZE, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 }));
  mockCubeTextureIO(engine);
  const renderLoop = vi.spyOn(engine, "runRenderLoop");
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0; canvas.width = canvas.height = SIZE;
  for (const side of ["clientWidth", "clientHeight"]) Object.defineProperty(canvas, side, { value: SIZE });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) });
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
  document.body.append(canvas);

  const sent: ViewControl[] = [];
  const runtimeRef: { current: RuntimeDriver | null } = { current: null };
  const port = runtimePort(() => null, () => runtimeRef.current);
  const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, ...viewToRuntimeCallbacks({ send: (control) => sent.push(control) }) });
  const control = (id: string, classId: string, y: number, properties: Record<string, unknown>): SerializedComponent => ({ id, classId,
    properties: { width: 200, height: 40, ...properties }, transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: SIZE, height: SIZE } };
  layer.actors = [createActor("form", "Form", { classId: "Form", components: [
    control("field", "2DTextInputComponent", 60, {}), control("slider", "2DSliderComponent", -60, { min: 0, max: 10, step: 1 }),
  ] })];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { form: layer },
    onCommand: (command: CommandMessage) => {
      // No loading screen: the layer is in the picture as soon as it exists.
      if (command.type === "sceneLayerLoading") return;
      if (command.type === "snapshotLayout" || isPlayEngineCommandType(command.type)) handle.applyCommand(command);
    } });
  cleanup.push(() => { runtime.stop(); handle.dispose(); engine.dispose(); });
  await runtime.loadScripts([{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [], source,
    entryPoints: [...entryPoints.map((name) => ({ name, event: name, isAsync: false })), ...handlers.map((handler) => ({ ...handler, isAsync: false }))] }]);
  runtimeRef.current = runtime;
  runtime.realizePlayWorld();
  const live = runtime.createSceneLayer("form")!;
  const tick = () => {
    runtime.tick();
    const pose = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
    if (runtime.copySnapshot(pose)) handle.pushSnapshot(pose);
    renderLoop.mock.calls[0]?.[0]?.();
  };
  const deliver = () => { for (const message of sent.splice(0)) port.send(message); };
  runtime.start();
  deliver(); tick(); deliver();
  const form = runtime.getWorld().findActor(`${live.guid}:form`)!;
  const component = (id: string) => form.components.find((entry) => (entry.sourceId ?? entry.guid) === id)!;
  const visual = (id: string) => {
    const scene = handle.sceneLayerScenes().find((entry) => entry.layerId === live.guid)!.scene;
    return uiControl2DMesh(scene.meshes.find((mesh) => mesh.name.endsWith(`|${component(id).guid}`)) as never)!;
  };
  const pointer = (type: string, x: number, y: number) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true, bubbles: true }),
    { pointerId: 1, clientX: SIZE / 2 + x, clientY: SIZE / 2 - y, pointerType: "touch", button: 0, buttons: type === "pointerup" ? 0 : 1 }));
  return {
    runtime, sent, tick, deliver, component, visual, pointer,
    tap: (y: number) => { pointer("pointerdown", 0, y); pointer("pointerup", 0, y); },
    key: (key: string) => canvas.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, bubbles: true, cancelable: true })),
    run: (event: string) => runtime.invokeScriptEvent("Form", event, form),
    editor: () => document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]"),
  };
}

const MODES = `
  const field = (ctx) => ctx.getComponentById(ctx.self, "field"), slider = (ctx) => ctx.getComponentById(ctx.self, "slider");
  export function SceneOnly(ctx) { ctx.setInputMode("Scene Only"); }
  export function Both(ctx) { ctx.setInputMode("Scene & Layers"); }
  export function Edit(ctx) { ctx.self.setVariable("began", ctx.callComponentFunction(field(ctx), "beginTextEditing", {}).success); }
  export function FocusSlider(ctx) { ctx.callComponentFunction(slider(ctx), "setFocusTarget", {}); }
  export function Set3(ctx) { ctx.callComponentFunction(slider(ctx), "setUIControlValue", { value: 3 }); }
`;
const MODE_EVENTS = ["SceneOnly", "Both", "Edit", "FocusSlider", "Set3"];

describe("controls and a game that hear each other late", () => {
  it("opens a chat field again whose submit gave the input to the Scene", async () => {
    const game = await conversation(`${MODES}\nexport function submitted(ctx) { ctx.setInputMode("Scene Only"); }`, MODE_EVENTS,
      [{ name: "submitted", event: "onUITextSubmitted", componentId: "field" }]);
    game.tap(60); game.deliver();
    expect(game.editor()).not.toBeNull();
    game.editor()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    game.deliver();
    game.tick(); game.deliver(); game.tick();
    game.run("Both"); game.tick(); game.deliver();
    game.run("Edit");
    expect(game.component("field").getVariable("focused")).toBe(true);
    expect(game.editor()).not.toBeNull();
    expect(game.visual("field").focused).toBe(true);
  });

  it("goes on editing a field the game gave the focus right after a short Scene Only, before it heard what the view let go of", async () => {
    const game = await conversation(MODES, MODE_EVENTS);
    game.tap(60); game.deliver();
    game.run("SceneOnly"); game.tick();
    game.run("Both"); game.tick();
    game.run("Edit");
    expect(game.editor()).not.toBeNull();
    game.deliver(); game.tick();
    expect(game.component("field").getVariable("focused")).toBe(true);
    expect(game.editor()).not.toBeNull();
  });

  it("shows the game's value again on a slider that was dragged as the game went to Scene Only, and works it by keys once it has the focus", async () => {
    const game = await conversation(MODES, MODE_EVENTS);
    const values = () => [game.component("slider").getVariable("value"), game.visual("slider").properties.value];
    game.pointer("pointerdown", 50, -60);
    expect(values()).toEqual([0, 8]);
    // The game goes to Scene Only while the press and its value are on their way, so it takes neither.
    game.run("SceneOnly"); game.tick(); game.deliver();
    expect(values()).toEqual([0, 0]);
    game.pointer("pointerup", 50, -60);
    game.run("Both"); game.tick(); game.deliver();
    game.run("Set3");
    expect(values()).toEqual([3, 3]);
    game.run("FocusSlider");
    game.key("ArrowRight"); game.deliver();
    expect(values()).toEqual([4, 4]);
  });

  it("keeps a field open that was tapped, left for another control and tapped again before the game heard of it", async () => {
    const game = await conversation(MODES, MODE_EVENTS);
    game.tap(60); game.tap(-60); game.tap(60);
    const editor = game.editor()!;
    editor.value = "typed"; editor.dispatchEvent(new InputEvent("input"));
    game.deliver(); game.tick(); game.deliver();
    expect(game.editor()).toBe(editor);
    expect([game.component("field").getVariable("text"), game.component("field").getVariable("focused"), game.visual("field").focused]).toEqual(["typed", true, true]);
  });

  it("goes on editing a field whose Event On Focus Leave begins to edit it again", async () => {
    const game = await conversation(MODES, MODE_EVENTS, [{ name: "Edit", event: "onFocusLeave", componentId: "field" }]);
    game.tap(60); game.deliver();
    expect(game.editor()).not.toBeNull();
    game.tap(0);
    expect(game.editor()).toBeNull();
    game.deliver();
    expect(game.component("field").getVariable("focused")).toBe(true);
    expect(game.editor()).not.toBeNull();
  });
});
