// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { endLayerGamesAfterEach, layerGame, layerPart, type LayerGameHandler } from "./test-support/layer-game";

endLayerGamesAfterEach();

/** One more component of the Class: its id, class, height above the middle and properties. */
type More = [id: string, classId: string, y: number, properties: Record<string, unknown>];

/** A game whose layer holds a text field above a slider and what `more` adds (`layerGame`). */
const conversation = (source: string, handlers: LayerGameHandler[] = [], more: More[] = [], atOnce = false) => layerGame(
  ([["field", "2DTextInputComponent", 60, { text: "hi" }], ["slider", "2DSliderComponent", -60, { min: 0, max: 10, step: 1 }], ...more] satisfies More[])
    .map(([id, classId, y, properties]) => layerPart(id, classId, { width: 200, height: 40, ...properties }, { y })), source, { handlers, atOnce });

const SCRIPT = `
  const find = (ctx, id) => ctx.getComponentById(ctx.self, id), call = (ctx, id, name, args = {}) => ctx.callComponentFunction(find(ctx, id), name, args);
  export function SceneOnly(ctx) { ctx.setInputMode("Scene Only"); }
  export function Both(ctx) { ctx.setInputMode("Scene & Layers"); }
  export function Edit(ctx) { ctx.self.setVariable("began", call(ctx, "field", "beginTextEditing").success); }
  export function FocusSlider(ctx) { call(ctx, "slider", "setFocusTarget"); }
  export function Set3(ctx) { call(ctx, "slider", "setUIControlValue", { value: 3 }); }
  export function count(ctx) { ctx.self.setVariable("count", (ctx.self.getVariable("count") || 0) + 1); }
  export function Hide(ctx) { ctx.setElementVisibility(find(ctx, "field"), "hidden"); }
  export function Show(ctx) { ctx.setElementVisibility(find(ctx, "field"), "visible"); }
`;
/** A text beside the controls. Another size has the actor's whole visual made again, its controls included. */
const LABEL: More = ["label", "2DTextComponent", 100, { text: "ok", size: 12, wrapWidth: 40, wrapHeight: 12 }];
const LABEL_SCRIPT = `${SCRIPT}
  export function Rebuild(ctx) { const label = find(ctx, "label"); ctx.$setVariableOn(label, "size", ctx.$getVariableFrom(label, "size") + 1); }
  export function FocusList(ctx) { call(ctx, "list", "setFocusTarget"); }
`;
/** A picture beside them: the actor's next visual is prepared first and takes its place from a promise. */
const PICTURE: More = ["picture", "SpriteComponent", -110, {}];
const NUMBER: More = ["number", "2DNumericInputComponent", 0, { value: 7, max: 100, step: 1 }];
const LIST: More = ["list", "2DDropdownComponent", 0, { options: ["a", "b", "c"], selectedIndex: 0 }];

/** The two hosts of a game: a worker, which answers late, and the page, where no worker can start, which answers within the view's call. */
const HOSTS: [string, boolean][] = [["in a worker", false], ["in the page", true]];

describe.each(HOSTS)("a game %s that answers what the view tells it", (_host, atOnce) => {
  it("closes a Dropdown's list with the choice, also when the choice has the actor drawn anew", async () => {
    const game = await conversation(LABEL_SCRIPT, [{ name: "Rebuild", event: "onUISelectionChanged", componentId: "list" }], [LABEL, LIST], atOnce);
    game.tap(0); game.deliver();
    expect(game.visual("list").expanded).toBe(true);
    const before = game.visual("list");
    // The second option, under the control and the first one.
    game.tap(-80); game.deliver(); game.tick(); game.deliver();
    expect(game.visual("list")).not.toBe(before);
    expect([game.component("list").getVariable("selectedIndex"), game.visual("list").expanded]).toEqual([1, false]);
    expect(game.focus("list")).toEqual([true, true]);
  });

  it("opens the field on the first tap when its Event On Focus Enter has the actor drawn anew", async () => {
    const game = await conversation(LABEL_SCRIPT, [{ name: "Rebuild", event: "onFocusEnter", componentId: "field" }], [LABEL], atOnce);
    game.tap(60); game.deliver(); game.tick();
    expect(game.editor()).not.toBeNull();
    game.type("typed"); game.deliver(); game.tick();
    expect([game.component("field").getVariable("text"), game.visual("field").properties.text]).toEqual(["typed", "typed"]);
  });

  it("leaves one control with the look of focus when a field's Event On Focus Leave takes the focus back from the next one", async () => {
    const game = await conversation(SCRIPT, [{ name: "Edit", event: "onFocusLeave", componentId: "field" }], [], atOnce);
    game.tap(60); game.deliver();
    game.tap(-60); game.deliver(); game.tick();
    expect([...game.focus("field"), ...game.focus("slider")]).toEqual([true, true, false, false]);
    expect(game.editor()).not.toBeNull();
    expect(document.activeElement).toBe(game.editor());
  });

  it("stays with the control that kept the focus when the next one is tapped as the game is paused", async () => {
    const game = await conversation(SCRIPT, [], [], atOnce);
    game.tap(60); game.key("Escape"); game.deliver();
    game.runtime.pause();
    game.tap(-60); game.deliver();
    game.runtime.resume(); game.tick(); game.deliver();
    expect([...game.focus("field"), ...game.focus("slider")]).toEqual([true, true, false, false]);
    game.key("Enter");
    expect(game.editor()).not.toBeNull();
    // And a tap elsewhere leaves it.
    game.tap(0); game.deliver();
    expect(game.focus("field")).toEqual([false, false]);
  });

  it("opens no list of a Dropdown that the focus left again before the finger lifts, which a tap elsewhere would not close", async () => {
    const game = await conversation(SCRIPT, [], [LIST], atOnce);
    game.tap(60); game.key("Escape"); game.deliver();
    game.runtime.pause();
    // The game answers while the finger is down: the field keeps the focus.
    game.press(0); game.deliver(); game.lift(0); game.deliver();
    expect(game.visual("list").expanded).toBe(false);
    // Back in play the same tap gives the Dropdown the focus and opens its list, and one elsewhere closes it.
    game.runtime.resume(); game.tick(); game.deliver();
    game.press(0); game.deliver(); game.lift(0); game.deliver();
    expect([...game.focus("list"), game.visual("list").expanded]).toEqual([true, true, true]);
    game.tap(-60); game.deliver();
    expect(game.visual("list").expanded).toBe(false);
  });

  it("leaves Tab to the game while nothing has the focus, and moves a focus that is there with it", async () => {
    const game = await conversation(SCRIPT, [], [], atOnce);
    const heard: string[] = [], listen = (event: KeyboardEvent) => { heard.push(event.key); };
    window.addEventListener("keydown", listen);
    try {
      game.key("Tab"); game.deliver(); game.tick();
      expect([heard, ...game.focus("field"), ...game.focus("slider")]).toEqual([["Tab"], false, false, false, false]);
      game.tap(60); game.key("Escape"); game.deliver(); game.tick();
      game.key("Tab"); game.deliver(); game.tick();
      expect([...game.focus("field"), ...game.focus("slider")]).toEqual([false, false, true, true]);
      expect(heard).toEqual(["Tab"]);
    } finally { window.removeEventListener("keydown", listen); }
  });

  it("gives a held Tab's repeats to whoever had its press: the game that opened a menu with it, or the layer whose focus it moved", async () => {
    const game = await conversation(`${SCRIPT}\nexport function Clear(ctx) { call(ctx, "slider", "clearFocusTarget"); call(ctx, "number", "clearFocusTarget"); }`, [], [NUMBER], atOnce);
    const heard: string[] = [], listen = (event: KeyboardEvent) => { heard.push(event.key); };
    const held = () => { for (let repeat = 0; repeat < 3; repeat++) { game.key("Tab", true); game.deliver(); game.tick(); } };
    window.addEventListener("keydown", listen);
    try {
      game.key("Tab"); game.run("FocusSlider"); game.tick();
      held();
      expect(game.focus("slider")).toEqual([true, true]);
      heard.length = 0;
      game.key("Tab"); game.deliver(); game.tick();
      expect(game.focus("number")).toEqual([true, true]);
      game.run("Clear"); game.tick();
      held();
      expect([heard, ...game.focus("number")]).toEqual([[], false, false]);
    } finally { window.removeEventListener("keydown", listen); }
  });

  it("gives the repeats of a Tab pressed in an open field to the layer whose focus it moved, until it is let go", async () => {
    const game = await conversation(`${SCRIPT}\nexport function Clear(ctx) { call(ctx, "slider", "clearFocusTarget"); }`, [], [], atOnce);
    const heard: string[] = [], listen = (event: KeyboardEvent) => { heard.push(event.key); };
    const settle = () => { game.deliver(); game.tick(); };
    window.addEventListener("keydown", listen);
    try {
      game.tap(60); settle();
      game.key("Tab"); settle();
      expect([game.editor(), ...game.focus("slider")]).toEqual([null, true, true]);
      game.run("Clear"); game.tick();
      for (let repeat = 0; repeat < 3; repeat++) { game.key("Tab", true); settle(); }
      expect([heard, ...game.focus("slider")]).toEqual([[], false, false]);
      // Let go in a field that opened meanwhile: once that is closed, repeats are those of a Tab that brought the page's focus, which is no one's here.
      game.run("FocusSlider"); game.tick();
      game.key("Tab"); settle();
      game.run("Edit"); game.tick();
      game.editor()!.dispatchEvent(new KeyboardEvent("keyup", { key: "Tab", code: "Tab", bubbles: true }));
      game.editor()!.blur(); settle();
      game.key("Tab", true);
      expect([heard, ...game.focus("field")]).toEqual([["Tab"], true, true]);
    } finally { window.removeEventListener("keydown", listen); }
  });

  it("steps on with a second Tab that comes before the game has answered the first, and leaves it Tab again once the focus is gone", async () => {
    const game = await conversation(`${SCRIPT}\nexport function Clear(ctx) { call(ctx, "slider", "clearFocusTarget"); }`, [], [NUMBER], atOnce);
    const heard: string[] = [], listen = (event: KeyboardEvent) => { heard.push(event.key); };
    window.addEventListener("keydown", listen);
    try {
      // All three at once, right after the press that gave the field the focus. The number is the last in order.
      game.tap(60); game.key("Escape"); game.key("Tab"); game.key("Tab");
      game.deliver(); game.tick();
      expect([heard, ...game.focus("number")]).toEqual([[], true, true]);
      game.run("FocusSlider"); game.tick(); game.run("Clear"); game.tick();
      game.key("Tab"); game.deliver(); game.tick();
      expect([heard, ...game.focus("field"), ...game.focus("slider"), ...game.focus("number")]).toEqual([["Tab"], false, false, false, false, false, false]);
    } finally { window.removeEventListener("keydown", listen); }
  });

  it.each([["Scene Only", "SceneOnly"], ["a script that focuses another control", "FocusSlider"], ["a script that hides the field", "Hide"]])("gives the page's focus back to the game when %s ends an edit", async (_name, event) => {
    const game = await conversation(SCRIPT, [], [], atOnce);
    const canvas = document.querySelector("canvas");
    game.tap(60); game.deliver();
    expect(document.activeElement).toBe(game.editor());
    game.run(event); game.tick(); game.deliver(); game.tick();
    expect([game.editor(), document.activeElement === canvas]).toEqual([null, true]);
    // Not from another part of the page, which has it meanwhile.
    game.run("Both"); game.run("Show"); game.tick(); game.deliver();
    game.tap(60); game.deliver();
    const search = document.body.appendChild(document.createElement("input"));
    search.focus();
    game.run(event); game.tick(); game.deliver(); game.tick();
    expect([game.editor(), document.activeElement === search]).toEqual([null, true]);
  });

  it("goes on in a field whose submit begins the next edit", async () => {
    const game = await conversation(`${SCRIPT}\nexport function again(ctx) { count(ctx); call(ctx, "field", "beginTextEditing"); }`,
      [{ name: "again", event: "onUITextSubmitted", componentId: "field" }], [], atOnce);
    game.tap(60); game.deliver();
    game.key("Enter"); game.deliver();
    expect(game.actor.getVariable("count")).toBe(1);
    expect(document.activeElement).toBe(game.editor());
    game.key("a"); game.deliver();
    expect(game.component("field").getVariable("text")).toBe("hia");
    // A tap elsewhere ends it all the same.
    game.tap(0); game.deliver(); game.tick(); game.deliver();
    expect(game.editor()).toBeNull();
    expect(game.focus("field")).toEqual([false, false]);
  });
});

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
  const game = await conversation(`${SCRIPT}\nexport function ReadOnly(ctx) { ctx.$setVariableOn(find(ctx, "field"), "readOnly", true); }`);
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

  it.each(["", "-"])("stays when the player leaves the field with %j typed, which is no number", async (typed) => {
    const game = await conversation(SET5, [], [NUMBER]);
    game.tap(0); game.deliver(); game.type(typed);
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

it.each(["field", "number"])("opens the focused %s for a gamepad's activate button, as Enter does, and confirms the edit with the next press", async (id) => {
  const game = await conversation(`${SCRIPT}
    export function FocusNumber(ctx) { call(ctx, "number", "setFocusTarget"); }
    export function FocusText(ctx) { call(ctx, "field", "setFocusTarget"); }
    export function submitted(ctx) { ctx.self.setVariable("submitted", [...(ctx.self.getVariable("submitted") || []), ctx.args.text]); }`,
  [{ name: "submitted", event: "onUITextSubmitted", componentId: "field" }], [NUMBER]);
  const activate = () => { for (const held of [1, 0]) { game.runtime.pushInput([{ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0, 0], buttons: [held] }]); game.tick(); } };
  game.run(id === "field" ? "FocusText" : "FocusNumber");
  activate(); game.deliver();
  expect([game.editor()?.value, game.actor.getVariable("submitted")]).toEqual([id === "field" ? "hi" : "7", undefined]);
  game.key("4");
  activate();
  expect(game.editor()).toBeNull();
  game.deliver();
  expect([game.component("field").getVariable("text"), game.component("number").getVariable("value"), game.actor.getVariable("submitted")]).toEqual(id === "field" ? ["4", 7, ["4"]] : ["hi", 4, undefined]);
  expect(game.focus(id)).toEqual([true, true]);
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

  it("hears the answers that come after a visual prepared first has taken its place and before the next frame", async () => {
    const game = await conversation(`${LABEL_SCRIPT}
      export function Say(ctx) { ctx.$setVariableOn(find(ctx, "field"), "text", "said"); }`, [], [LABEL, PICTURE]);
    const slider = () => [game.component("slider").getVariable("value"), game.visual("slider").properties.value];
    const rebuilt = async () => {
      const before = game.visual("slider");
      game.run("Rebuild");
      expect(game.visual("slider")).toBe(before);
      await vi.waitFor(() => expect(game.visual("slider")).not.toBe(before));
    };
    game.run("FocusSlider"); game.tick();
    game.pointer("pointerdown", 50, -60); game.pointer("pointerup", 50, -60);
    await rebuilt();
    game.deliver(); game.tick();
    game.run("Set3");
    expect(slider()).toEqual([3, 3]);

    game.tap(60); game.deliver(); game.type("typed");
    await rebuilt();
    game.deliver(); game.tick();
    game.run("Say");
    expect([game.editor()!.value, game.visual("field").properties.text]).toEqual(["said", "said"]);
  });

  it("goes on in the field the player tapped last, whose neighbour's focus the game still answers", async () => {
    const game = await conversation(LABEL_SCRIPT, [], [LABEL, NUMBER]);
    game.tap(60); game.tap(0); game.type("42");
    const editor = game.editor();
    game.run("Rebuild"); game.tick();
    for (let sent = 0; sent < 3; sent += 1) { game.deliver(1); game.tick(); }
    game.deliver(); game.tick();
    expect(game.editor()).toBe(editor);
    expect([...game.focus("field"), ...game.focus("number")]).toEqual([false, false, true, true]);
    game.key("Enter"); game.deliver();
    expect(game.component("number").getVariable("value")).toBe(42);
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
