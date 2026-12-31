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

type Handler = { name: string; event: string; componentId: string };
/** One more component of the Class: its id, class, height above the middle and properties. */
type More = [id: string, classId: string, y: number, properties: Record<string, unknown>];

/**
 * A game and its Play view as a worker joins them: what the view tells the game waits until `deliver`, and what the game
 * says in return reaches the view then. The layer holds one actor with a text field above a slider and what `more` adds;
 * `source` is its Class's script, whose functions `run` calls but for those `handlers` binds to events. With `atOnce` the
 * game runs in the page, as where no worker can, and answers within the view's own call.
 */
async function conversation(source: string, handlers: Handler[] = [], more: More[] = [], atOnce = false) {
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

  canvas.focus();

  const sent: ViewControl[] = [];
  const runtimeRef: { current: RuntimeDriver | null } = { current: null };
  const port = runtimePort(() => null, () => runtimeRef.current);
  const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, ...viewToRuntimeCallbacks({ send: (control) => { if (atOnce && runtimeRef.current) port.send(control); else sent.push(control); } }) });
  const control = (id: string, classId: string, y: number, properties: Record<string, unknown>): SerializedComponent => ({ id, classId,
    properties: { width: 200, height: 40, ...properties }, transform: { position: [0, y, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: SIZE, height: SIZE } };
  layer.actors = [createActor("form", "Form", { classId: "Form", components: [
    control("field", "2DTextInputComponent", 60, { text: "hi" }), control("slider", "2DSliderComponent", -60, { min: 0, max: 10, step: 1 }),
    ...more.map((entry) => control(...entry)),
  ] })];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { form: layer },
    onCommand: (command: CommandMessage) => {
      // No loading screen: the layer is in the picture as soon as it exists.
      if (command.type === "sceneLayerLoading") return;
      if (command.type === "snapshotLayout" || isPlayEngineCommandType(command.type)) handle.applyCommand(command);
    } });
  cleanup.push(() => { runtime.stop(); handle.dispose(); engine.dispose(); });
  const functions = [...source.matchAll(/export function (\w+)/g)].map(([, name]) => name!);
  await runtime.loadScripts([{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [], source,
    entryPoints: [...functions.map((name) => ({ name, event: name, isAsync: false })), ...handlers.map((handler) => ({ ...handler, isAsync: false }))] }]);
  runtimeRef.current = runtime;
  runtime.realizePlayWorld();
  const live = runtime.createSceneLayer("form")!;
  const frame = () => renderLoop.mock.calls[0]?.[0]?.();
  const tick = () => {
    runtime.tick();
    const pose = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
    if (runtime.copySnapshot(pose)) handle.pushSnapshot(pose);
    frame();
  };
  /** The game hears the view's messages, or the first `count` of them. */
  const deliver = (count = sent.length) => { for (const message of sent.splice(0, count)) port.send(message); };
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
  const editor = () => document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]");
  const type = (text: string) => { editor()!.value = text; editor()!.dispatchEvent(new InputEvent("input")); };
  return {
    runtime, handle, frame, tick, deliver, component, visual, pointer, editor, type,
    tap: (y: number) => { pointer("pointerdown", 0, y); pointer("pointerup", 0, y); },
    /** A key goes down, or repeats while it is held, on what has the page's focus; a text field takes the character it types. */
    key: (key: string, repeat = false) => {
      const at = document.activeElement!;
      if (!at.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, repeat, bubbles: true, cancelable: true }))) return;
      if (!(at instanceof HTMLInputElement) || key.length > 1) return;
      at.setRangeText(key, at.selectionStart!, at.selectionEnd!, "end");
      at.dispatchEvent(new InputEvent("input"));
    },
    run: (event: string) => runtime.invokeScriptEvent("Form", event, form),
    /** Whether a control has the focus: in the game, and as the view draws it. */
    focus: (id: string) => [component(id).getVariable("focused") === true, visual(id).focused],
  };
}

const SCRIPT = `
  const find = (ctx, id) => ctx.getComponentById(ctx.self, id), call = (ctx, id, name, args = {}) => ctx.callComponentFunction(find(ctx, id), name, args);
  export function SceneOnly(ctx) { ctx.setInputMode("Scene Only"); }
  export function Both(ctx) { ctx.setInputMode("Scene & Layers"); }
  export function Edit(ctx) { ctx.self.setVariable("began", call(ctx, "field", "beginTextEditing").success); }
  export function FocusField(ctx) { call(ctx, "field", "setFocusTarget"); }
  export function FocusSlider(ctx) { call(ctx, "slider", "setFocusTarget"); }
  export function Set3(ctx) { call(ctx, "slider", "setUIControlValue", { value: 3 }); }
  export function Hide(ctx) { ctx.setElementVisibility(find(ctx, "field"), "hidden"); }
  export function Show(ctx) { ctx.setElementVisibility(find(ctx, "field"), "visible"); }
`;
/** A text beside the controls. Another size has the actor's whole visual made again, its controls included. */
const LABEL: More = ["label", "2DTextComponent", 100, { text: "ok", size: 12, wrapWidth: 40, wrapHeight: 12 }];
const LABEL_SCRIPT = `${SCRIPT}
  export function Rebuild(ctx) { const label = find(ctx, "label"); ctx.setVariableOn(label, "size", ctx.getVariableFrom(label, "size") + 1); }
  export function FocusList(ctx) { call(ctx, "list", "setFocusTarget"); }
`;
const NUMBER: More = ["number", "2DNumericInputComponent", 0, { value: 7, max: 100, step: 1 }];
const LIST: More = ["list", "2DDropdownComponent", 0, { options: ["a", "b", "c"], selectedIndex: 0 }];

describe("controls and a game that hear each other late", () => {
  it("opens a chat field again whose submit gave the input to the Scene", async () => {
    const game = await conversation(`${SCRIPT}\nexport function submitted(ctx) { ctx.setInputMode("Scene Only"); }`,
      [{ name: "submitted", event: "onUITextSubmitted", componentId: "field" }]);
    game.tap(60); game.deliver();
    expect(game.editor()).not.toBeNull();
    game.key("Enter");
    game.deliver();
    game.tick(); game.deliver(); game.tick();
    game.run("Both"); game.tick(); game.deliver();
    game.run("Edit");
    expect(game.focus("field")).toEqual([true, true]);
    expect(game.editor()).not.toBeNull();
  });

  it("goes on editing a field the game gave the focus right after a short Scene Only, before it heard what the view let go of", async () => {
    const game = await conversation(SCRIPT);
    game.tap(60); game.deliver();
    game.run("SceneOnly"); game.tick();
    game.run("Both"); game.tick();
    game.run("Edit");
    expect(game.editor()).not.toBeNull();
    game.deliver(); game.tick();
    expect(game.component("field").getVariable("focused")).toBe(true);
    expect(game.editor()).not.toBeNull();
  });

  it("goes on editing a field the game gave the focus after a short Scene Only, though the player had left it just before that began", async () => {
    const game = await conversation(SCRIPT);
    game.tap(60); game.deliver();
    game.tap(0);
    game.run("SceneOnly"); game.tick();
    game.run("Both"); game.tick();
    game.run("Edit");
    game.deliver(); game.tick(); game.deliver();
    expect(game.focus("field")).toEqual([true, true]);
    expect(game.editor()).not.toBeNull();
  });

  it("opens a field the game hid, showed again and began to edit before it heard that the view had let go of it", async () => {
    const game = await conversation(SCRIPT);
    game.tap(60); game.deliver(); game.tick();
    game.run("Hide"); await Promise.resolve();
    game.frame();
    expect(game.editor()).toBeNull();
    game.runtime.tick();
    game.run("Show"); await Promise.resolve();
    game.run("Edit");
    game.deliver(); game.tick(); game.deliver();
    expect(game.focus("field")).toEqual([true, true]);
    expect(game.editor()).not.toBeNull();
  });

  it("gives a control its focus back when the player left it as the game was paused, which took nothing", async () => {
    const game = await conversation(SCRIPT);
    game.run("FocusSlider"); game.tick();
    game.runtime.pause();
    game.tap(0); game.deliver();
    game.runtime.resume(); game.tick();
    expect(game.focus("slider")).toEqual([true, true]);
    game.key("ArrowRight"); game.deliver();
    expect(game.component("slider").getVariable("value")).toBe(1);
  });

  it.each([["one the view hears of the answers in", false], ["one that ends before the game hears the view", true]])(
    "keeps the text typed so far through a Scene Only, %s", async (_name, short) => {
      const game = await conversation(SCRIPT);
      game.tap(60); game.deliver(); game.type("typed"); game.deliver();
      game.run("SceneOnly"); game.tick();
      expect(game.editor()).toBeNull();
      if (!short) { game.deliver(); game.tick(); }
      game.run("Both"); game.tick(); game.deliver();
      expect([game.component("field").getVariable("text"), game.visual("field").properties.text]).toEqual(["typed", "typed"]);
    });

  it("shows the game's value again on a slider that was dragged as the game went to Scene Only, and works it by keys once it has the focus", async () => {
    const game = await conversation(SCRIPT);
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
    const game = await conversation(SCRIPT);
    game.tap(60); game.tap(-60); game.tap(60);
    const editor = game.editor()!;
    game.type("typed");
    game.deliver(); game.tick(); game.deliver();
    expect(game.editor()).toBe(editor);
    expect(game.component("field").getVariable("text")).toBe("typed");
    expect(game.focus("field")).toEqual([true, true]);
  });

  it("never draws a field the player left as focused again while the game still answers the tap on it", async () => {
    const game = await conversation(SCRIPT);
    game.tap(60); game.tap(-60);
    game.deliver(1);
    expect([game.visual("field").focused, game.visual("slider").focused]).toEqual([false, true]);
    game.deliver();
    expect([...game.focus("field"), ...game.focus("slider")]).toEqual([false, false, true, true]);
  });

  it("goes on editing a field whose Event On Focus Leave begins to edit it again", async () => {
    const game = await conversation(SCRIPT, [{ name: "Edit", event: "onFocusLeave", componentId: "field" }]);
    game.tap(60); game.deliver();
    expect(game.editor()).not.toBeNull();
    game.tap(0);
    expect(game.editor()).toBeNull();
    game.deliver();
    expect(game.component("field").getVariable("focused")).toBe(true);
    expect(game.editor()).not.toBeNull();
  });

  it("lets go of a control and goes back to it as well with a game in the page, which answers at once", async () => {
    const game = await conversation(SCRIPT, [{ name: "Edit", event: "onFocusLeave", componentId: "field" }], [], true);
    game.tap(-60); game.tap(60);
    expect([...game.focus("slider"), ...game.focus("field")]).toEqual([false, false, true, true]);
    // Its Event On Focus Leave takes the focus back.
    game.tap(0);
    expect(game.focus("field")).toEqual([true, true]);
    // The game is paused and takes no focus away.
    game.runtime.pause(); game.tap(0);
    expect(game.focus("field")).toEqual([true, true]);
  });

  it("works the control the game focused and the list it opened while the view was paused", async () => {
    const game = await conversation(LABEL_SCRIPT, [], [LIST]);
    const activate = () => { for (const held of [1, 0]) { game.runtime.pushInput([{ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0, 0], buttons: [held] }]); game.runtime.tick(); } };
    game.run("FocusSlider"); game.tick();
    game.handle.setPaused(true);
    game.run("FocusList"); activate();
    game.handle.setPaused(false); game.tick();
    game.key("ArrowDown"); game.deliver();
    expect([game.visual("list").expanded, game.component("list").getVariable("selectedIndex"), game.component("slider").getVariable("value")]).toEqual([true, 1, 0]);
    activate();
    expect(game.visual("list").expanded).toBe(false);
  });
});

it("ends the edit of a field the game makes Read Only, which shows the game's text again and keeps the focus", async () => {
  const game = await conversation(`${SCRIPT}\nexport function ReadOnly(ctx) { ctx.setVariableOn(find(ctx, "field"), "readOnly", true); }`);
  game.tap(60); game.deliver(); game.type("typed"); game.deliver(); game.type("typed on");
  game.run("ReadOnly"); game.tick();
  expect(game.editor()).toBeNull();
  game.deliver(); game.tick();
  expect([game.component("field").getVariable("text"), game.visual("field").properties.text]).toEqual(["typed", "typed"]);
  expect(game.focus("field")).toEqual([true, true]);
});

describe("a number the game sets while its field is open", () => {
  const SET5 = `${SCRIPT}\nexport function Set5(ctx) { call(ctx, "number", "setUIControlValue", { value: 5 }); }`;
  it("shows in the field and stays when the player leaves it with nothing typed", async () => {
    const game = await conversation(SET5, [], [NUMBER]);
    game.tap(0); game.deliver();
    game.run("Set5");
    expect(game.editor()!.value).toBe("5");
    game.tap(-120); game.deliver();
    expect([game.component("number").getVariable("value"), game.visual("number").properties.value]).toEqual([5, 5]);
  });

  it("stays also when the player leaves the untouched field before the view has heard of it", async () => {
    const game = await conversation(SET5, [], [NUMBER]);
    game.tap(0); game.deliver();
    game.tap(-120);
    game.run("Set5"); game.deliver();
    expect([game.component("number").getVariable("value"), game.visual("number").properties.value]).toEqual([5, 5]);
  });

  it("leaves what is being typed alone, and is what Escape puts back", async () => {
    const game = await conversation(SET5, [], [NUMBER]);
    game.tap(0); game.deliver(); game.type("42");
    game.run("Set5");
    expect(game.editor()!.value).toBe("42");
    game.key("Escape"); game.deliver();
    expect([game.component("number").getVariable("value"), game.visual("number").properties.value]).toEqual([5, 5]);
  });
});

describe("the key that opens a field", () => {
  it.each(["field", "number"].flatMap((id) => [" ", "Enter"].map((key) => ({ id, key }))))(
    "types nothing into the $id while $key is held, and types again once it is pressed anew", async ({ id, key }) => {
      const game = await conversation(SCRIPT, [], [NUMBER]);
      game.tap(id === "field" ? 60 : 0); game.key("Escape"); game.deliver();
      expect(game.editor()).toBeNull();
      game.key(key); game.key(key, true); game.deliver(); game.key(key, true);
      expect(game.editor()!.value).toBe(id === "field" ? "hi" : "7");
      game.key("4"); game.key("4", true);
      expect(game.editor()!.value).toBe("44");
      expect(game.focus(id)).toEqual([true, true]);
    });

  it("types nothing when it is a key of the game, whose script begins the edit", async () => {
    const game = await conversation(SCRIPT);
    game.key("t"); game.run("Edit");
    game.key("t", true); game.key("t", true);
    expect(game.editor()!.value).toBe("hi");
    game.key("t");
    expect(game.editor()!.value).toBe("hit");
  });
});

describe("a control whose actor is drawn anew", () => {
  it("goes on being edited, with what is typed since", async () => {
    const game = await conversation(LABEL_SCRIPT, [{ name: "Edit", event: "onFocusLeave", componentId: "field" }], [LABEL]);
    game.tap(60); game.deliver(); game.type("typ"); game.deliver(); game.tick();
    const editor = game.editor(), visual = game.visual("field");
    game.run("Rebuild");
    expect(game.visual("field")).not.toBe(visual);
    game.type("typed");
    game.tick(); game.deliver(); game.tick();
    expect(game.editor()).toBe(editor);
    expect([game.component("field").getVariable("text"), game.visual("field").properties.text]).toEqual(["typed", "typed"]);
    expect(game.focus("field")).toEqual([true, true]);
    // It never lost the focus.
    expect(game.component("field").owner!.getVariable("began")).toBeUndefined();
  });

  it("keeps the value the player gave until the game has answered it, and goes on under the finger", async () => {
    const game = await conversation(LABEL_SCRIPT, [], [LABEL]);
    const values = () => [game.component("slider").getVariable("value"), game.visual("slider").properties.value];
    game.pointer("pointerdown", 0, -60);
    game.run("Rebuild"); game.tick();
    expect(values()).toEqual([0, 5]);
    game.pointer("pointermove", 50, -60);
    expect(values()).toEqual([0, 8]);
    game.deliver();
    game.pointer("pointerup", 50, -60); game.deliver();
    expect(values()).toEqual([8, 8]);
    game.run("Set3");
    expect(values()).toEqual([3, 3]);
    expect(game.focus("slider")).toEqual([true, true]);
  });

  it("keeps a Dropdown's list open", async () => {
    const game = await conversation(LABEL_SCRIPT, [], [LABEL, LIST]);
    game.tap(0); game.deliver(); game.tick();
    game.run("Rebuild"); game.tick(); game.deliver();
    expect(game.visual("list").expanded).toBe(true);
    game.key("ArrowDown"); game.deliver();
    expect(game.component("list").getVariable("selectedIndex")).toBe(1);
  });
});

it("waits for no answer about a control the game took away: the one put in its place works at once", async () => {
  const game = await conversation(`${SCRIPT}
    export function Swap(ctx) { ctx.removeComponent(find(ctx, "slider")); ctx.self.setVariable("made", ctx.addComponent(ctx.self, "2DSliderComponent")); }
    export function SetMade(ctx) { ctx.callComponentFunction(ctx.self.getVariable("made"), "setUIControlValue", { value: 0.5 }); }`);
  game.tap(60); game.deliver();
  // The player leaves the field for the slider, whose value is on its way as the slider goes.
  game.tap(-60);
  const form = game.component("field").owner!;
  game.run("Swap"); game.tick(); game.deliver(); game.tick(); game.deliver();
  const made = form.getVariable("made") as { guid: string };
  game.run("SetMade");
  expect(game.visual(made.guid).properties.value).toBe(0.5);
  game.tap(60); game.deliver(); game.type("typed"); game.deliver();
  expect(game.component("field").getVariable("text")).toBe("typed");
  expect(game.focus("field")).toEqual([true, true]);
});
