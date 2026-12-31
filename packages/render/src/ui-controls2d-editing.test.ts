// @vitest-environment jsdom
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { createUIControl2DMesh, uiControl2DMesh } from "./ui-controls2d-mesh";
import { UIControls2DInput, type SceneLayerControlEvent } from "./ui-controls2d-input";
import { text2DMeshLayout } from "./text2d-mesh";
import { overlayVisualStyle, setOverlayInheritedOpacity } from "./overlay-visual-style";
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
  return { visual, native, caret, selection, input, events, renderedText, canvas, scene: layer.scene };
}

/** Play's own pointer listeners over `field`'s canvas: a press left of x 500 lands on the control, any other on nothing. */
function playPointer({ canvas, input }: Pick<ReturnType<typeof editing>, "canvas" | "input">) {
  type Context = Parameters<typeof createPlayGameInput>[0];
  const none = { owns: () => false, move: () => false, release: () => false, reset() {} } as unknown as Context["joysticks"];
  const game = createPlayGameInput({
    canvas, options: { playMode: true }, pointerCanvas: () => ({ width: 800, height: 450 }), sceneLayerCompositor: null,
    scene: { getEngine: () => ({ getHardwareScalingLevel: () => 1, getRenderWidth: () => 800, getRenderHeight: () => 450 }) } as unknown as Context["scene"],
    layerTakesInput: () => true, overlayLayouts: {} as Context["overlayLayouts"], acceptsGameInput: () => true, joysticks: none, uiControls: input, playCursor: null, mouseLock: null,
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

/** An open Text Input as Play drives it: `type` is the player's, `say` a control command from the simulation. */
function conversation(text: string, extra: Record<string, unknown> = {}) {
  const field = editing("2DTextInputComponent", undefined, { text, ...extra });
  const { native, visual, input, events } = field;
  return { ...field,
    type(value: string, caret = value.length) {
      native.value = value; native.setSelectionRange(caret, caret); native.dispatchEvent(new InputEvent("input"));
      return events.at(-1)!.serial!;
    },
    say(next: string, answers?: number, properties: Record<string, unknown> = {}) {
      visual.update({ classId: visual.classId, properties: { ...visual.properties, ...properties, text: next } });
      input.syncValue(visual.mesh, answers);
    },
    key: (key: string) => native.dispatchEvent(new KeyboardEvent("keydown", { key })),
    caretAt: () => [native.selectionStart, native.selectionEnd],
    sent: (action: string) => events.filter(event => event.action === action).map(event => event.value),
  };
}

it("shows a text a graph sets while the player types, and types and confirms on from it", () => {
  const f = conversation("");
  f.say("iron", f.type("iron"));
  f.say("");
  expect([f.native.value, f.renderedText()]).toEqual(["", ""]);
  f.say("ab", f.type(`${f.native.value}ab`));
  f.say("SCRIPT");
  expect([f.native.value, f.renderedText(), f.caretAt()]).toEqual(["SCRIPT", "SCRIPT", [6, 6]]);
  f.key("Enter");
  expect(f.sent("change")).toEqual(["iron", "ab"]);
  expect(f.sent("commit")).toEqual(["SCRIPT"]);
});

it("keeps a caret inside the text in place, and leaves it alone when a graph sets the text already typed", () => {
  const f = conversation("");
  f.say("abcd", f.type("abcd", 2));
  f.say("abcd");
  expect(f.caretAt()).toEqual([2, 2]);
  f.say("ABCDEF");
  expect(f.caretAt()).toEqual([2, 2]);
  f.say("A");
  expect(f.caretAt()).toEqual([1, 1]);
  f.native.setSelectionRange(0, 1);
  f.say("whole");
  expect(f.caretAt()).toEqual([0, 5]);
});

it("never lets an answer to earlier typing, or an update sent before it, undo newer typing", () => {
  const f = conversation("");
  const first = f.type("a"), second = f.type("ab");
  f.say("", undefined, { fontSize: 20 }); // Sent before the simulation heard any of it.
  f.say("a"); f.say("A"); f.say("A", first); // An upper-casing graph, one answer behind.
  expect([f.native.value, f.visual.properties.text]).toEqual(["ab", "ab"]);
  // Back to a text that is still under way: it is sent again, not taken for known.
  const third = f.type("a");
  expect(third).not.toBe(second);
  f.say("AB", second);
  expect(f.native.value).toBe("a");
  f.say("A", third);
  expect([f.native.value, f.caretAt()]).toEqual(["A", [1, 1]]);
  expect(f.sent("change")).toEqual(["a", "ab", "a"]);
});

it("shows what the simulation makes of the typed text: shortened, or refused", () => {
  const f = conversation("");
  f.say("abc", f.type("abcdef"), { maxLength: 3 });
  expect([f.native.value, f.renderedText()]).toEqual(["abc", "abc"]);
  f.say("abc", f.type("ab"));
  expect(f.native.value).toBe("abc");
});

it("puts back the text from before the edit on Escape, or the one a graph set since, but not what it made of the typing", () => {
  const upper = conversation("old");
  upper.say("ABC", upper.type("abc"));
  upper.key("Escape");
  expect(upper.sent("change")).toEqual(["abc", "old"]);
  document.body.replaceChildren();
  const set = conversation("old");
  set.say("abc", set.type("abc"));
  set.say("new");
  set.say("newer", set.type("newer"));
  set.key("Escape");
  expect(set.sent("change")).toEqual(["abc", "newer", "new"]);
});

it("holds a graph's text until an input method composition ends, and puts the composed characters after it", () => {
  const f = conversation("");
  const compose = (value: string) => {
    f.native.dispatchEvent(new CompositionEvent("compositionstart"));
    f.native.value = value; f.native.dispatchEvent(new InputEvent("input", { isComposing: true }));
  };
  const typed = f.type("ab");
  compose("ab\u306b");
  f.say("ab", typed); // The player's own text: nothing to put in.
  f.native.dispatchEvent(new CompositionEvent("compositionend", { data: "\u306b" }));
  expect(f.native.value).toBe("ab\u306b");
  f.say("ab\u306b", f.events.at(-1)!.serial);
  compose("ab\u306b\u307b");
  f.say("X");
  expect(f.native.value).toBe("ab\u306b\u307b");
  f.native.dispatchEvent(new CompositionEvent("compositionend", { data: "\u307b" }));
  expect(f.sent("change")).toEqual(["ab", "ab\u306b", "X\u307b"]);
  expect([f.native.value, f.caretAt()]).toEqual(["X\u307b", [2, 2]]);
  f.say("X\u307b", f.events.at(-1)!.serial);
  compose("X\u307b\u3078");
  f.say("Y");
  f.input.syncFocus(f.visual.mesh, false); // The edit ends inside the composition: the graph's text stays.
  expect(f.sent("commit")).toEqual(["Y"]);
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

it.each([[-10, 10, "text"], [10, -10, "text"], [0, 10, "decimal"]])("asks for a keyboard with a minus key for a number from %i to %i", (min, max, inputMode) => {
  const { native } = editing("2DNumericInputComponent", undefined, { min, max });
  expect([native.inputMode, native.getAttribute("aria-label")]).toEqual([inputMode, "Numeric Input"]);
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

it("keeps the editor a held Enter opened open until Enter is pressed again", () => {
  const { native, input } = editing();
  const enter = (repeat: boolean) => native.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, cancelable: true }));
  enter(true);
  expect(native.isConnected).toBe(true);
  enter(false);
  expect(native.isConnected).toBe(false);
  // The same press, still held, does not open it again.
  input.keyDown({ key: "Enter", shiftKey: false, repeat: true, preventDefault() {}, stopPropagation() {} });
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
});

it.each([["1,5", 1.5], ["-0,25", -0.25], ["2.5", 2.5], ["1,000.5", 12], ["1,2,3", 12], ["two", 12]])("reads %s typed into a Numeric Input as %d", (typed, value) => {
  const { native, visual } = editing("2DNumericInputComponent", undefined, { min: -10, step: 0 });
  native.value = typed;
  native.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", cancelable: true }));
  expect(visual.properties.value).toBe(value);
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
  expect(events).toEqual([{ layerId: "controls", actorGuid: "actor", componentId: "field", action: "change", value: "ABCDE", serial: expect.any(Number) }]);
  // A second request keeps the same editor and its caret.
  opened.setSelectionRange(1, 1);
  input.syncFocus(visual.mesh, true, "caret");
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBe(opened);
  expect(opened.selectionStart).toBe(1);
  // End Editing confirms as Enter does: one commit, the canvas takes the keys back and the field stays focused.
  input.endEditing(visual.mesh);
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
  expect(events.slice(1)).toEqual([{ layerId: "controls", actorGuid: "actor", componentId: "field", action: "commit", value: "ABCDE", serial: expect.any(Number) }]);
  expect([document.activeElement, visual.focused]).toEqual([canvas, true]);
  input.endEditing(visual.mesh);
  expect(events).toHaveLength(2);
});

it("edits a tapped field that may not take the focus until End Editing, then leaves the keys to the game", () => {
  const { native, visual, input, events, caret, canvas } = editing();
  input.refuseFocus(visual.mesh);
  expect([visual.focused, caret.isEnabled(), document.activeElement]).toEqual([false, true, native]);
  native.value = "ABCDE"; native.dispatchEvent(new InputEvent("input"));
  events.length = 0;
  input.endEditing(visual.mesh);
  expect(events.map(({ action, value }) => [action, value])).toEqual([["commit", "ABCDE"]]);
  expect(document.activeElement).toBe(canvas);
  expect(input.keyDown({ key: "Enter", shiftKey: false, preventDefault() {}, stopPropagation() {} })).toBe(false);
});

it("shows a Set Text in a field a script began editing, and confirms for the script what was typed on from it", () => {
  const { native, visual, input, events } = editing();
  native.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  input.syncFocus(visual.mesh, false);
  events.length = 0;
  // One `setUIControl2D`, applied in the order Play applies it: the properties, the text, then the focus and the editor.
  const command = (text: string, sent: { answers?: number; editing?: "caret" | "end" } = {}) => {
    visual.update({ classId: visual.classId, properties: { ...visual.properties, text } });
    input.syncValue(visual.mesh, sent.answers);
    if (sent.editing === "end") input.endEditing(visual.mesh);
    else if (sent.editing) input.syncFocus(visual.mesh, true, sent.editing);
  };
  command("ABCD", { editing: "caret" });
  const opened = document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]")!;
  command("WORD");
  expect([opened.value, opened.selectionStart, opened.selectionEnd]).toEqual(["WORD", 4, 4]);
  opened.value = "WORDS"; opened.dispatchEvent(new InputEvent("input"));
  const typed = events.at(-1)!.serial!;
  // The script asks again and then ends the edit before the simulation heard the typing: both carry its older text.
  command("WORD", { editing: "caret" });
  expect([opened.value, visual.properties.text]).toEqual(["WORDS", "WORDS"]);
  command("WORD", { editing: "end" });
  expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
  const confirmed = events.at(-1)!;
  expect(events.map(event => [event.action, event.value])).toEqual([["change", "WORDS"], ["commit", "WORDS"]]);
  expect(confirmed.serial).toBeGreaterThan(typed);
  // Neither the answer to the typing nor an update sent before the confirmation undoes the confirmed text.
  command("WORDS", { answers: typed }); command("WORD");
  expect(visual.properties.text).toBe("WORDS");
  command("WORDS", { answers: confirmed.serial });
  command("NEXT");
  expect(visual.properties.text).toBe("NEXT");
});

it("opens no editor for a script on a field that is read-only or disabled", () => {
  for (const extra of [{ readOnly: true }, { enabled: false }]) {
    const { visual, input } = editing("2DTextInputComponent", undefined, extra);
    input.syncFocus(visual.mesh, true, "caret");
    expect(document.querySelector("[data-testid=scene-layer-native-input]")).toBeNull();
    document.body.replaceChildren();
  }
});

it.each([
  ["2DTextInputComponent", "label", (field: ReturnType<typeof editing>) => { field.native.value = "typed"; field.native.dispatchEvent(new InputEvent("input")); }],
  ["2DNumericInputComponent", "label", (field: ReturnType<typeof editing>) => { field.native.value = "42"; field.native.dispatchEvent(new InputEvent("input")); }],
  ["2DDropdownComponent", "option-label:1", ({ visual }: ReturnType<typeof editing>) => { visual.setExpanded(false); visual.setExpanded(true); }],
])("keeps a parent's Opacity on the texts a %s writes anew", (classId, id, change) => {
  const field = editing(classId, undefined, { options: ["one", "two"], opacity: 0.8 });
  // What the control's ancestors give it; set before and after its texts exist, as a fade does.
  setOverlayInheritedOpacity(field.scene, "control", 0.5);
  change(field);
  const texts = () => {
    const root = field.scene.getMeshByName(`control:${id}`)!;
    return [root, ...root.getChildMeshes()].map((mesh) => overlayVisualStyle(mesh).opacity);
  };
  expect(texts().length).toBeGreaterThan(1);
  for (const opacity of texts()) expect(opacity).toBeCloseTo(0.4);
  setOverlayInheritedOpacity(field.scene, "control", 0.25);
  for (const opacity of texts()) expect(opacity).toBeCloseTo(0.2);
});

it("confirms the text when the page or window takes the focus, as a tap outside does, and stays on the field", () => {
  const field = editing();
  playPointer(field);
  const { native, events, visual, canvas, input } = field;
  native.value = "ABCDE"; native.dispatchEvent(new InputEvent("input"));
  events.length = 0;
  // Another app: the field blurs, then the window.
  native.dispatchEvent(new FocusEvent("blur"));
  window.dispatchEvent(new Event("blur"));
  expect(native.isConnected).toBe(false);
  expect(document.activeElement).toBe(canvas);
  expect(events.map(({ action, value }) => [action, value])).toEqual([["commit", "ABCDE"]]);
  expect([visual.focused, visual.properties.text]).toEqual([true, "ABCDE"]);
  // Back in the game, Enter edits it again.
  input.keyDown({ key: "Enter", shiftKey: false, preventDefault() {}, stopPropagation() {} });
  const again = document.querySelector("[data-testid=scene-layer-native-input]")!;
  // Another field of the page keeps the focus it took.
  const other = document.body.appendChild(document.createElement("input")); other.focus();
  expect(again.isConnected).toBe(false);
  expect(document.activeElement).toBe(other);
  other.remove();
});

it("keeps a control focused over a blur, with its list closed, and moves on from it", () => {
  const field = editing("2DDropdownComponent", undefined, { options: ["Easy", "Hard"], selectedIndex: 0 });
  playPointer(field);
  const { events, visual, input } = field;
  const key = (key: string) => input.keyDown({ key, shiftKey: false, preventDefault() {}, stopPropagation() {} });
  expect(visual.expanded).toBe(true);
  events.length = 0;
  window.dispatchEvent(new Event("blur"));
  expect([visual.focused, visual.expanded, events.map(({ action }) => action)]).toEqual([true, false, ["collapse"]]);
  expect(key("ArrowRight")).toBe(true);
  expect(visual.properties.selectedIndex).toBe(1);
  // One that went away meanwhile takes the focus with it.
  window.dispatchEvent(new Event("blur"));
  visual.mesh.setEnabled(false);
  input.refresh();
  expect([visual.focused, events.at(-1)?.action]).toEqual([false, "blur"]);
});

/** A field whose layer is not in the picture until `show`. */
function hiddenField() {
  const { visual, input: shownInput, canvas, scene } = editing();
  shownInput.reset();
  const mesh = scene.getMeshByName("control") as Parameters<UIControls2DInput["syncFocus"]>[0];
  const layer = { layerId: "controls", scene } as unknown as ReturnType<SceneLayerCompositor["layers"]>[number];
  const events: SceneLayerControlEvent[] = [], navigated: boolean[] = [];
  let shown = false;
  const input = new UIControls2DInput(() => [layer], () => ({ width: 800, height: 450 }), event => events.push(event), canvas, reverse => navigated.push(reverse), () => shown);
  dispose.push(() => input.reset());
  const key = (name: string) => input.keyDown({ key: name, shiftKey: false, preventDefault() {}, stopPropagation() {} });
  const native = () => document.querySelector("[data-testid=scene-layer-native-input]");
  return { visual, mesh, input, events, navigated, key, native, show() { shown = true; input.refresh(); } };
}

it("keeps the focus and the edit the game gives a control whose layer is not in the picture, and opens the edit once it is", () => {
  const { visual, mesh, input, events, navigated, key, native, show } = hiddenField();
  input.focusTargets = true;
  input.syncFocus(mesh, true, "caret");
  input.refresh();
  expect(events).toEqual([]);
  // Keys stay the game's: none edits, opens or moves to what the player cannot see.
  expect([key("Enter"), key("Tab")]).toEqual([false, false]);
  expect(navigated).toEqual([]);
  expect(native()).toBeNull();
  show();
  expect(native()).not.toBeNull();
  expect(visual.focused).toBe(true);
  expect(key("Tab")).toBe(true);
  expect(navigated).toEqual([false]);
});

it("opens no edit with a layer whose field the game stopped editing before it came into the picture", () => {
  const { mesh, input, native, show } = hiddenField();
  input.syncFocus(mesh, true, "caret");
  input.endEditing(mesh);
  show();
  expect(native()).toBeNull();
});

it("opens with its layer the edit the game asked for after it heard that the field lost the focus, not the one from before", () => {
  for (const heard of [false, true]) {
    const { visual, mesh, input, events, native, show } = hiddenField();
    input.syncFocus(mesh, true);
    visual.mesh.setEnabled(false); input.refresh(); visual.mesh.setEnabled(true);
    const blur = events.at(-1)!;
    expect(blur.action).toBe("blur");
    if (heard) input.syncValue(mesh, blur.serial);
    input.syncFocus(mesh, true, "caret");
    show();
    expect(native() !== null).toBe(heard);
    input.reset();
  }
});
