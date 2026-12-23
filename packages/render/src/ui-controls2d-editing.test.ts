// @vitest-environment jsdom
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";
import { UIControls2DInput, type SceneLayerControlEvent } from "./ui-controls2d-input";
import { text2DMeshLayout } from "./text2d-mesh";
import { createPlayGameInput } from "./play-game-input";
import { createOverlayPointerState } from "./scene-layer-pointer";
import { layerCanvas } from "./scene-layer-canvas-fixtures";

const dispose: Array<() => void> = [];
beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null); });
afterEach(() => { for (const cleanup of dispose.splice(0).reverse()) cleanup(); document.body.replaceChildren(); vi.restoreAllMocks(); });

function editing(classId = "2DTextInputComponent", navigate?: (reverse: boolean) => void, extra: Record<string, unknown> = {}) {
  const engine = new NullEngine({ renderWidth: 800, renderHeight: 450, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
  dispose.push(() => engine.dispose());
  const compositor = new SceneLayerCompositor({ engine });
  const layer = compositor.create({ type: "sceneLayerCreate", layerId: "controls", assetGuid: "controls", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
  const mesh = createUIControl2DMesh(layer.scene, "control", { classId, properties: { text: "ABCD", value: 12, max: 100, width: 4, height: 1, ...extra } }, undefined, "field");
  mesh.metadata = { ...mesh.metadata, overlayActorGuid: "actor" };
  const canvas = document.createElement("canvas"); canvas.tabIndex = 0; document.body.append(canvas);
  const events: SceneLayerControlEvent[] = [];
  const input = new UIControls2DInput(() => compositor.layers(), () => ({ width: 800, height: 450 }), event => events.push(event), canvas, navigate);
  dispose.push(() => input.reset());
  input.down(1, [{ layerId: "controls", actorGuid: "actor", componentId: "field", controlMeshName: "control", hitTest: "block" }], 400, 225);
  input.release(1);
  const native = document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]")!;
  const visual = uiControl2DMesh(mesh)!;
  const caret = layer.scene.getMeshByName("control:caret")!;
  const selection = layer.scene.getMeshByName("control:selection")!;
  const renderedText = () => text2DMeshLayout(layer.scene.getMeshByName("control:label") as typeof mesh)?.items.map(item => item.ch ?? "").join("");
  return { visual, native, caret, selection, input, events, renderedText, canvas };
}

/** Play's own pointer listeners over `field`'s canvas: a press left of x 500 lands on the control, any other on nothing. */
function playPointer({ canvas, input }: Pick<ReturnType<typeof editing>, "canvas" | "input">) {
  type Context = Parameters<typeof createPlayGameInput>[0];
  const none = { owns: () => false, move: () => false, release: () => false, reset() {} } as unknown as Context["joysticks"];
  const game = createPlayGameInput({
    canvas, options: { playMode: true }, pointerCanvas: () => ({ width: 800, height: 450 }), sceneLayerCompositor: null,
    scene: { getEngine: () => ({ getHardwareScalingLevel: () => 1, getRenderWidth: () => 800, getRenderHeight: () => 450 }) } as unknown as Context["scene"],
    layerLoads: new Map(), overlayLayouts: {} as Context["overlayLayouts"], acceptsGameInput: () => true, joysticks: none, uiControls: input, playCursor: null,
    dispatchOverlayPointer: (phase, x, y, pointerId) => phase === "down" && input.down(pointerId!, x < 500
      ? [{ layerId: "controls", actorGuid: "actor", componentId: "field", controlMeshName: "control", hitTest: "block" }] : [], x, y),
    overlayPointerState: createOverlayPointerState(), onRollback: () => {},
  });
  dispose.push(() => game.detach());
  return (x: number) => {
    for (const type of ["pointerdown", "pointerup"]) canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { pointerId: 7, clientX: x, clientY: 225, pointerType: "touch", button: 0, buttons: 1 }));
  };
}

it("shows caret and native selection changes, previews IME composition and publishes only committed text", () => {
  const { visual, native, caret, selection, events, renderedText, input } = editing();
  expect(caret.isEnabled()).toBe(true);
  native.setSelectionRange(0, 4);
  native.dispatchEvent(new Event("select"));
  expect(caret.isEnabled()).toBe(false);
  expect(selection.isEnabled()).toBe(true);
  expect(selection.scaling.x).toBeGreaterThan(0.4);
  native.setSelectionRange(4, 4);
  native.dispatchEvent(new Event("select"));
  const end = caret.position.x;
  native.setSelectionRange(0, 0);
  native.dispatchEvent(new Event("select"));
  expect(caret.position.x).toBeLessThan(end);
  expect(selection.isEnabled()).toBe(false);

  native.dispatchEvent(new CompositionEvent("compositionstart"));
  native.value = "日本語"; native.setSelectionRange(3, 3);
  native.dispatchEvent(new InputEvent("input", { isComposing: true }));
  expect(renderedText()).toBe("日本語");
  expect(visual.properties.text).toBe("ABCD");
  native.dispatchEvent(new CompositionEvent("compositionend"));
  expect(visual.properties.text).toBe("日本語");
  expect(events.filter(event => event.action === "change").map(event => event.value)).toEqual(["日本語"]);
  native.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  expect(events.filter(event => event.action === "commit").at(-1)?.value).toBe("日本語");
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
  expect(caret.isEnabled()).toBe(false);
  input.reset();
});

it("shows a numeric editing draft and cancels it without publishing a value", () => {
  const { native, visual, renderedText, caret, events } = editing("2DNumericInputComponent");
  native.value = "42"; native.setSelectionRange(2, 2); native.dispatchEvent(new InputEvent("input"));
  expect(renderedText()).toBe("42");
  expect(visual.properties.value).toBe(12);
  expect(caret.isEnabled()).toBe(true);
  native.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  expect(renderedText()).toBe("12");
  expect(events.some(event => event.action === "change")).toBe(false);
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
});

it("leaves Tab to the game, without the page moving its focus, unless something in a layer can take focus", () => {
  const requests: boolean[] = [];
  const field = editing("2DTextInputComponent", (reverse) => requests.push(reverse));
  const { canvas, input } = field;
  playPointer(field)(600); // Ends the edit: nothing is focused.
  const heard: string[] = [];
  const game = (event: Event) => heard.push((event as KeyboardEvent).key);
  window.addEventListener("keydown", game);
  dispose.push(() => window.removeEventListener("keydown", game));
  const tab = () => {
    const event = new KeyboardEvent("keydown", { key: "Tab", code: "Tab", bubbles: true, cancelable: true });
    canvas.addEventListener("keydown", (pressed) => input.keyDown(pressed), { once: true });
    canvas.dispatchEvent(event);
    return event.defaultPrevented;
  };
  expect(tab()).toBe(true);
  expect([heard, requests]).toEqual([["Tab"], []]);
  input.focusTargets = true;
  expect(tab()).toBe(true);
  expect([heard, requests]).toEqual([["Tab"], [false]]);
});

it("reopens a text editor only after authoritative Tab focus acknowledges an eligible input", () => {
  const requests: boolean[] = [];
  const { native, visual, input } = editing("2DTextInputComponent", reverse => requests.push(reverse));
  native.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
  expect(requests).toEqual([false]);
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
  expect(visual.focused).toBe(false);
  input.syncFocus(visual.mesh, true, "select");
  expect(document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]")?.value).toBe("ABCD");
  expect(visual.focused).toBe(true);
});

it.each(["2DTextInputComponent", "2DNumericInputComponent"])("retains pointer selection in %s instead of transferring it to scrolling", classId => {
  const { input, visual, native } = editing(classId);
  input.down(2, [{ layerId: "controls", actorGuid: "actor", componentId: "field", controlMeshName: "control", hitTest: "block" }], 375, 225);
  expect(input.allowsScroll(2)).toBe(false);
  expect(input.cancelForScroll(2)).toBe(false);
  input.move(2, 425, 225);
  expect(input.owns(2)).toBe(true);
  expect((native.selectionEnd ?? 0) - (native.selectionStart ?? 0)).toBeGreaterThan(0);
  expect(visual.focused).toBe(true);
  input.release(2);
});

it("writes a control's background colour only when focus changes it, and draws the selection at its own alpha", () => {
  const { visual } = editing();
  const background = visual.surfaces[0]!.fallback.binding;
  visual.setFocused(false);
  visual.update({ classId: visual.classId, properties: visual.properties });
  const resting = background.color;
  visual.update({ classId: visual.classId, properties: visual.properties });
  expect(background.color).toBe(resting);
  visual.setFocused(true);
  expect(background.color).not.toBe(resting);
  expect(background.color).not.toEqual(resting);
  visual.setFocused(false);
  expect(background.color).toBe(resting);
  const selection = visual.surfaces.find((surface) => surface.mesh.name.endsWith(":selection"))!;
  expect(selection.fallback.binding.alpha).toBe(0.4);
});

it.each([
  { inputType: "text", type: "text", inputMode: "text" },
  { inputType: "number", type: "text", inputMode: "decimal" },
  { inputType: "integer", type: "text", inputMode: "numeric" },
  { inputType: "email", type: "text", inputMode: "email" },
  { inputType: "password", type: "password", inputMode: "text" },
  { inputType: "url", type: "text", inputMode: "url" },
  { inputType: "phone", type: "text", inputMode: "tel" },
])("asks for the $inputType keyboard", ({ inputType, type, inputMode }) => {
  const { native } = editing("2DTextInputComponent", undefined, { text: "", inputType });
  expect(native.type).toBe(type);
  expect(native.inputMode).toBe(inputMode);
});

it("keeps only a Number's characters as the player types and hides a Password behind bullets", () => {
  const number = editing("2DTextInputComponent", undefined, { text: "", inputType: "number" });
  number.native.value = "-1a2,5.7-"; number.native.dispatchEvent(new InputEvent("input"));
  // The field itself is corrected, so the caret and the next key act on what is kept.
  expect(number.native.value).toBe("-12.57");
  expect(number.visual.properties.text).toBe("-12.57");
  expect(number.renderedText()).toBe("-12.57");
  document.body.replaceChildren();

  const password = editing("2DTextInputComponent", undefined, { text: "ab", inputType: "password", placeholder: "Secret" });
  expect(password.renderedText()).toBe("\u2022\u2022");
  password.native.value = "ab c\u{1F642}"; password.native.dispatchEvent(new InputEvent("input"));
  // One bullet per character, spaces and emoji included; the stored text is what was typed.
  expect(password.renderedText()).toBe("\u2022\u2022\u2022\u2022\u2022");
  expect(password.visual.properties.text).toBe("ab c\u{1F642}");
  password.native.value = ""; password.native.dispatchEvent(new InputEvent("input"));
  expect(password.renderedText()).toBe("");
  password.native.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  // Empty and no longer being edited: the placeholder shows as written, not as bullets.
  expect(password.renderedText()).toBe("Secret");
});


it("keeps the caret and a tap on the right letter when the text holds code points that draw nothing", () => {
  // A heart with its emoji selector, then a zero-width space between two letters: six UTF-16 units, four letters.
  const { native, caret, renderedText, visual } = editing("2DTextInputComponent", undefined, { text: "\u2764\ufe0fA\u200bBC" });
  expect(renderedText()).toBe("\u2764\ufe0fABC");
  const at = (offset: number) => {
    native.setSelectionRange(offset, offset);
    native.dispatchEvent(new Event("select"));
    return caret.position.x;
  };
  const stops = [at(0), at(2), at(4), at(5), at(6)];
  expect(new Set(stops).size).toBe(5);
  expect([...stops].sort((a, b) => a - b)).toEqual(stops);
  // Just right of a letter's left edge, a tap puts the caret before that letter.
  expect(stops.map((x) => visual.textOffsetAt(x + 1e-6, 0))).toEqual([0, 2, 4, 5, 6]);
});

it("moves the caret on a tap inside the field being edited and submits nothing until a press elsewhere ends the edit", () => {
  const field = editing();
  const { native, events, visual, input, canvas } = field;
  const press = playPointer(field);
  native.value = "ABCDE"; native.dispatchEvent(new InputEvent("input"));
  native.setSelectionRange(5, 5);
  events.length = 0;
  press(352);
  expect(document.activeElement).toBe(native);
  expect(native.selectionStart).toBe(0);
  // A focus answer the simulation sends for the first tap changes nothing either.
  input.syncFocus(visual.mesh, true);
  expect(document.activeElement).toBe(native);
  expect(events).toEqual([]);

  press(600);
  expect(document.activeElement).toBe(canvas);
  expect(native.isConnected).toBe(false);
  expect(events.map(({ action, value }) => [action, value])).toEqual([["commit", "ABCDE"], ["blur", undefined]]);
});

it("steps a Numeric Input from the value typed so far", () => {
  const field = editing("2DNumericInputComponent");
  const press = playPointer(field);
  field.native.value = "42"; field.native.dispatchEvent(new InputEvent("input"));
  // The right end holds the step buttons; a press at mid height steps up.
  press(445);
  expect(field.visual.properties.value).toBe(43);
  expect(field.renderedText()).toContain("43");
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
});

it("opens the editor for a script without a tap, with the caret at the end, so typed letters reach the field", () => {
  const { native, visual, input, events, caret, canvas } = editing();
  native.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  input.syncFocus(visual.mesh, false);
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
  events.length = 0;
  // Begin Editing arrives as the simulation's focus with `caret`; no pointer or key is involved.
  input.syncFocus(visual.mesh, true, "caret");
  const opened = document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]")!;
  expect(document.activeElement).toBe(opened);
  expect([opened.value, opened.selectionStart, opened.selectionEnd]).toEqual(["ABCD", 4, 4]);
  expect(caret.isEnabled()).toBe(true);
  opened.value = "ABCDE"; opened.dispatchEvent(new Event("input"));
  expect(events).toEqual([{ layerId: "controls", actorGuid: "actor", componentId: "field", action: "change", value: "ABCDE" }]);
  // A second request keeps the same editor and its caret.
  opened.setSelectionRange(1, 1);
  input.syncFocus(visual.mesh, true, "caret");
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBe(opened);
  expect(opened.selectionStart).toBe(1);
  // End Editing confirms as Enter does: one commit, the canvas takes the keys back and the field stays focused.
  input.syncFocus(visual.mesh, true, "end");
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
  expect(events.slice(1)).toEqual([{ layerId: "controls", actorGuid: "actor", componentId: "field", action: "commit", value: "ABCDE" }]);
  expect([document.activeElement, visual.focused]).toEqual([canvas, true]);
  input.syncFocus(visual.mesh, true, "end");
  expect(events).toHaveLength(2);
});

it("opens no editor for a script on a field that is read-only or disabled", () => {
  for (const extra of [{ readOnly: true }, { enabled: false }]) {
    const { visual, input } = editing("2DTextInputComponent", undefined, extra);
    input.syncFocus(visual.mesh, true, "caret");
    expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
    document.body.replaceChildren();
  }
});
