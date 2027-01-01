// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import { endLayerGamesAfterEach, layerGame, layerPart } from "./test-support/layer-game";

endLayerGamesAfterEach();

type Part = ReturnType<typeof layerPart>;
const sized = (size: number, properties: Record<string, unknown> = {}) => ({ layoutSize: { minWidth: size, maxWidth: size, minHeight: size, maxHeight: size }, ...properties });
const button = (id: string, size: number, properties: Record<string, unknown> = {}, parentId: string | null = null) => layerPart(id, "2DButtonComponent", sized(size, { hitTest: "block", ...properties }), { parentId });
/** A button at its actor's root, which holds the actor's child actors: its scale sizes it, as Size Limits do in a box. */
const holder = (size: number, properties: Record<string, unknown> = {}) => layerPart("outer", "2DButtonComponent", { hitTest: "block", ...properties }, { scale: [size / 100, size / 100] });
const box = layerPart("box", "2DOverlayBoxComponent", { width: 256, height: 256 });
const slider = (parentId: string | null = null, y = 0, id = "volume") => layerPart(id, "2DSliderComponent", { width: 80, height: 20, min: 0, max: 10, step: 1, value: 0 }, { parentId, y });
/** Every actor is of the one Class, whose events note which button of which actor was clicked. */
const child = (id: string, parentId: string, ...components: Part[]): SerializedActor => createActor(id, id, { classId: "Form", parentId, components });
const NAMES = ["outer", "inner", "ok", "around"];
const SOURCE = `
  const form = (ctx) => ctx.getAllActorsOfClass("Form").find((actor) => actor.guid.endsWith(":form"));
  const part = (ctx, id) => ctx.getAllActorsOfClass("Form").flatMap((actor) => actor.components).find((entry) => (entry.sourceId ?? entry.guid) === id);
  const note = (ctx, id) => form(ctx).setVariable("clicked", [...(form(ctx).getVariable("clicked") || []), id]);
  ${NAMES.map((name) => `export function ${name}(ctx) { note(ctx, "${name}"); }`).join("\n")}
  export function Off(ctx) { ctx.setVariableOn(part(ctx, "outer"), "enabled", false); }
  export function On(ctx) { ctx.setVariableOn(part(ctx, "outer"), "enabled", true); }
  export function Ignore(ctx) { ctx.setVariableOn(part(ctx, "outer"), "hitTest", "ignore"); }
  export function Focus(ctx) { form(ctx).setVariable("took", ctx.callComponentFunction(part(ctx, form(ctx).getVariable("ask")), "setFocusTarget", {}).success); }
  export function Leave(ctx) { ctx.detachActor(ctx.getAllActorsOfClass("Form").find((actor) => actor.guid.endsWith(":card"))); }
  export function Join(ctx) { ctx.attachActor(ctx.getAllActorsOfClass("Form").find((actor) => actor.guid.endsWith(":card")), form(ctx)); }`;

const play = async (components: Part[], ...others: SerializedActor[]) => {
  const ids = new Set([...components, ...others.flatMap((actor) => actor.components)].map((component) => component.id));
  const game = await layerGame(components, SOURCE, { handlers: NAMES.filter((name) => ids.has(name)).map((name) => ({ name, event: "onClick", componentId: name })), others });
  const part = (id: string) => game.runtime.getWorld().getActors().flatMap((actor) => actor.components).find((entry) => (entry.sourceId ?? entry.guid) === id)!;
  const settle = () => { game.deliver(); game.tick(); };
  /** The buttons a tap `y` above the middle clicked, and the slider's value then. */
  const tap = (y = 0) => {
    game.tap(y); settle();
    const clicked = game.actor.getVariable("clicked") ?? [];
    game.actor.setVariable("clicked", undefined);
    return ids.has("volume") ? [clicked, part("volume").getVariable("value")] : clicked;
  };
  const run = (event: string) => { game.run(event); game.tick(); };
  const focus = (id: string) => { game.actor.setVariable("ask", id); run("Focus"); return [game.actor.getVariable("took") === true, part(id).getVariable("focused") === true]; };
  return { ...game, part, settle, tap, run, focus, hasFocus: () => [...ids].filter((id) => part(id).getVariable("focused") === true) };
};

describe("what a 2D Button that is off turns off in a running game", () => {
  it("is a 2D Button in it: a tap goes to neither, and to the button around the two", async () => {
    const alone = await play([box, button("outer", 200, {}, "box"), button("inner", 100, {}, "outer")]);
    expect(alone.tap()).toEqual(["inner"]);
    alone.run("Off");
    expect([alone.tap(), alone.tap(80), alone.part("inner").getVariable("enabled") !== false]).toEqual([[], [], true]);
    alone.run("On");
    expect([alone.tap(), alone.tap(80)]).toEqual([["inner"], ["outer"]]);

    const game = await play([box, button("around", 240, {}, "box"), button("outer", 200, { enabled: false }, "around"), button("inner", 100, {}, "outer")]);
    expect(game.tap()).toEqual(["around"]);
    game.run("On");
    expect(game.tap()).toEqual(["inner"]);
  });

  it("is a control on a child actor, which moves neither in the game nor on screen", async () => {
    const game = await play([holder(200)], child("card", "form", slider()));
    expect(game.tap()).toEqual([[], 5]);
    game.part("volume").setVariable("value", 0);
    game.run("Off");
    expect(game.tap()).toEqual([[], 0]);
    game.run("On");
    expect(game.tap()).toEqual([[], 5]);
  });

  it("is what child actors hold three levels deep, a button and a joystick too", async () => {
    const game = await play([holder(220)], child("card", "form", layerPart("box", "2DVerticalBoxComponent", {})),
      child("row", "card", button("inner", 200)), child("deep", "row", layerPart("list", "2DVerticalBoxComponent", {}), slider("list"), button("ok", 40, {}, "list"), layerPart("stick", "2DJoystickComponent", { radius: 20, joystickRadius: 5, deadZone: 0 }, { parentId: "list" })));
    /** What takes a tap, from top to bottom: the slider, the button and the stick of the list, and the button around them. */
    const places = () => Array.from({ length: 25 }, (_, row) => 120 - 10 * row).map((y) => {
      game.pointer("pointerdown", 4, y); game.deliver();
      const stick = game.stick()[0] !== 0;
      game.pointer("pointerup", 4, y); game.settle();
      const clicked = (game.actor.getVariable("clicked") as string[] | undefined) ?? [], value = game.part("volume").getVariable("value") as number;
      game.actor.setVariable("clicked", undefined); game.part("volume").setVariable("value", 0);
      return stick ? "stick" : value > 0 ? "volume" : clicked.join();
    });
    const on = new Set(places());
    expect(on).toEqual(new Set(["volume", "ok", "stick", "inner", "outer", ""]));
    game.run("Off");
    expect(new Set(places())).toEqual(new Set([""]));
    game.run("On");
    expect(new Set(places())).toEqual(on);
  });

  it("is a child actor's from when it joins the button until it leaves it", async () => {
    const game = await play([holder(200, { enabled: false })], createActor("card", "card", { classId: "Form", components: [button("ok", 60)] }));
    expect(game.tap()).toEqual(["ok"]);
    game.run("Join");
    expect(game.tap()).toEqual([]);
    game.run("Leave");
    expect(game.tap()).toEqual(["ok"]);
  });

  it("leaves one click to a Pass Through button around it, and the tap to what is behind that", async () => {
    const game = await play([box, button("ok", 250, {}, "box"), button("around", 240, { hitTest: "passThrough" }, "box"), button("outer", 200, { enabled: false }, "around"), button("inner", 100, {}, "outer"), slider("outer", 70)]);
    for (const y of [0, 70]) expect([...(game.tap(y) as [string[], number])[0]].sort()).toEqual(["around", "ok"]);
    expect(game.part("volume").getVariable("value")).toBe(0);
  });

  it("is the wheel over a Scroll Box of its own or of a child actor", async () => {
    const list = (parentId: string | null) => [layerPart("list", "2DScrollBoxComponent", { width: 100, height: 100 }, { parentId }), layerPart("content", "2DPanelComponent", { layoutSize: { minWidth: 100, minHeight: 600 } }, { parentId: "list" })];
    for (const game of [await play([holder(200)], child("card", "form", ...list(null), slider(null, 200))), await play([holder(200), ...list("outer"), slider(null, 200)])]) {
      const scrolled = () => { const before = Number(game.part("list").getVariable("scrollY") ?? 0); game.wheel(0, 0, 20); game.settle(); return Number(game.part("list").getVariable("scrollY") ?? 0) > before; };
      expect(scrolled()).toBe(true);
      game.run("Off");
      expect(scrolled()).toBe(false);
      game.run("On");
      expect(scrolled()).toBe(true);
    }
  });

  it("is a whole window where its button lies on the panel, and the taps on the panel alone with a button on a child actor or with Hit Test Ignore", async () => {
    const panel = layerPart("panel", "2DPanelComponent", {}, { scale: [2, 2] });
    // In the middle of the panel, as one that is no button stretches what it holds.
    const volume = layerPart("volume", "2DSliderComponent", { ...slider().properties, layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" } }, { parentId: "panel" });
    const catcher = (parentId: string | null) => layerPart("outer", "2DButtonComponent", { hitTest: "block" }, { parentId });
    const on = await play([panel, catcher("panel"), volume]);
    expect([on.tap(), on.tap(-80)]).toEqual([[[], 5], [["outer"], 5]]);
    on.part("volume").setVariable("value", 0);
    on.run("Off");
    expect([on.tap(), on.tap(-80)]).toEqual([[[], 0], [[], 0]]);
    const beside = await play([panel, volume], child("click", "form", catcher(null)));
    expect([beside.tap(), beside.tap(-80)]).toEqual([[[], 5], [["outer"], 5]]);
    beside.part("volume").setVariable("value", 0);
    beside.run("Off");
    expect([beside.tap(), beside.tap(-80)]).toEqual([[[], 5], [[], 5]]);
    const ignored = await play([panel, catcher("panel"), volume]);
    ignored.run("Ignore");
    expect([ignored.tap(), ignored.tap(-80)]).toEqual([[[], 5], [[], 5]]);
  });

  it("gives up a Scroll Box that the player drags, for good until the next press", async () => {
    const list = (parentId: string | null) => [layerPart("list", "2DScrollBoxComponent", { width: 100, height: 100 }, { parentId }), layerPart("content", "2DPanelComponent", { layoutSize: { minWidth: 100, minHeight: 600 } }, { parentId: "list" })];
    for (const game of [await play([holder(200)], child("card", "form", ...list(null), slider(null, 200))), await play([holder(200), ...list("outer"), slider(null, 200)])]) {
      const place = () => Number(game.part("list").getVariable("scrollY") ?? 0);
      const moved = (y: number) => { const before = place(); game.pointer("pointermove", 0, y); game.settle(); return place() - before; };
      game.press(-40); game.settle();
      expect([moved(-20), moved(-10)]).toEqual([20, 10]);
      // The view sent this one before it heard that the button is off.
      const before = place();
      game.pointer("pointermove", 0, 0);
      game.run("Off"); game.deliver(); game.tick();
      expect([place() - before, moved(10)]).toEqual([0, 0]);
      game.run("On");
      expect(moved(20)).toBe(0);
      game.lift(20); game.settle();
      expect(game.actor.getVariable("clicked")).toBeUndefined();
      game.press(-40); game.settle();
      expect(moved(-20)).toBe(20);
      // On again before the finger moved.
      game.run("Off"); game.run("On");
      expect(moved(0)).toBe(0);
    }
  });

  it("gives up a stick, a slider and a press that the player holds", async () => {
    const stick = await play([holder(200)], child("card", "form", layerPart("stick", "2DJoystickComponent", { radius: 40, joystickRadius: 10, deadZone: 0 })));
    stick.press(15);
    expect(stick.stick()).toEqual([0, 0.5]);
    stick.run("Off");
    expect(stick.stick()).toEqual([0, 0]);

    const drag = await play([holder(200)], child("card", "form", slider()));
    drag.press(0); drag.settle();
    drag.run("Off");
    drag.pointer("pointermove", 30, 0); drag.settle();
    expect([drag.part("volume").getVariable("value")]).toEqual([5]);

    const press = await play([holder(200)], child("card", "form", button("ok", 60)));
    press.press(0); press.settle();
    expect(press.part("ok").getVariable("pressed")).toBe(true);
    press.run("Off");
    expect(press.part("ok").getVariable("pressed")).toBe(false);
    press.lift(0); press.settle();
    press.run("On");
    expect(press.actor.getVariable("clicked")).toBeUndefined();
  });
});

describe("the focus and a 2D Button that is off", () => {
  const menu = () => play([layerPart("menu", "2DVerticalBoxComponent", {}), button("around", 40, {}, "menu"), button("outer", 120, {}, "menu"), button("inner", 40, {}, "outer"), button("ok", 40, {}, "menu"), slider("outer")]);

  it("is not given to what it holds, by a script, a click, Tab or a direction, until it is on again", async () => {
    const game = await menu();
    const order = (key: "Tab" | "Down") => {
      game.focus("around");
      const seen: string[] = [];
      for (let step = 0; step < 4; step++) {
        if (key === "Tab") { game.key(key); game.deliver(); }
        else for (const held of [1, 0]) { game.runtime.pushInput([{ kind: "gamepad", tick: 0, gamepadIndex: 0, axes: [0, 0], buttons: Array.from({ length: 16 }, (_, index) => index === 13 ? held : 0) }]); game.tick(); }
        game.tick();
        seen.push(game.hasFocus().join());
      }
      return new Set(seen);
    };
    expect([...order("Tab")].sort()).toEqual(["inner", "ok", "outer", "volume"]);
    expect(order("Down")).toContain("outer");
    game.run("Off");
    expect([...order("Tab")]).toEqual(["ok"]);
    expect([...order("Down")]).toEqual(["ok"]);
    expect([game.focus("inner"), game.focus("volume")]).toEqual([[false, false], [false, false]]);
    game.run("On");
    expect(game.focus("inner")).toEqual([true, true]);
  });

  it("is not given by Initial Focus to what it holds, nor later as it is on again, while something else can take it", async () => {
    const first = { focusInitial: true };
    for (const enabled of [true, false]) {
      const game = await play([layerPart("menu", "2DVerticalBoxComponent", {}), button("outer", 120, { enabled }, "menu"), button("inner", 40, first, "outer"), button("ok", 40, {}, "menu")]);
      game.tick();
      expect(game.hasFocus()).toEqual(enabled ? ["inner"] : []);
      game.run("On"); game.tick();
      expect(game.hasFocus()).toEqual(enabled ? ["inner"] : []);
    }
  });

  it("goes from what it holds as it is turned off, and does not come back by itself", async () => {
    for (const id of ["inner", "volume"]) {
      const game = await menu();
      expect(game.focus(id)).toEqual([true, true]);
      game.run("Off");
      expect(game.hasFocus()).toEqual([]);
      game.run("On");
      expect(game.hasFocus()).toEqual([]);
    }
  });

  it("goes from a child actor's control too", async () => {
    const game = await play([holder(200)], child("card", "form", slider()));
    expect(game.focus("volume")).toEqual([true, true]);
    game.run("Off");
    expect([game.hasFocus(), game.focus("volume")]).toEqual([[], [false, false]]);
    game.run("On");
    expect(game.focus("volume")).toEqual([true, true]);
  });
});
