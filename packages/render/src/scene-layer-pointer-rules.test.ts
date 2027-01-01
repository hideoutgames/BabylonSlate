// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { createActor, type SerializedActor } from "@haptic/core";
import { endLayerGamesAfterEach, layerGame, layerPart } from "./test-support/layer-game";

endLayerGamesAfterEach();

/** Notes which button was clicked. */
const CLICKED = `
  export function first(ctx) { note(ctx, "first"); }
  export function second(ctx) { note(ctx, "second"); }
  const note = (ctx, id) => ctx.self.setVariable("clicked", [...(ctx.self.getVariable("clicked") || []), id]);`;
const clicks = ["first", "second"].map((name) => ({ name, event: "onClick", componentId: name }));
/** A button around a panel of its size. */
const button = (id: string, hitTest: string, size: number, x = 0) => [
  layerPart(id, "2DButtonComponent", { hitTest }, { x }), layerPart(`${id}-look`, "2DPanelComponent", {}, { scale: [size / 100, size / 100], parentId: id })];
const checkbox = (properties: Record<string, unknown> = {}) => layerPart("check", "2DCheckboxComponent", { width: 20, height: 20, ...properties });

describe("what a tap or click on a Scene Layer reaches", () => {
  it("widens a small control for a finger only, not for the mouse", async () => {
    const game = await layerGame([checkbox()], "");
    const checked = (mouse?: object) => {
      for (const type of ["pointerdown", "pointerup"]) game.pointer(type, 16, 0, mouse);
      game.deliver();
      return game.component("check").getVariable("checked") === true;
    };
    expect(checked({})).toBe(false);
    expect(checked()).toBe(true);
  });

  it("widens it on a panel that blocks too, and not behind one", async () => {
    const checked = async (z: number, mouse?: object) => {
      const panel = layerPart("panel", "2DPanelComponent", { hitTest: "block" }, { scale: [2, 2] });
      const game = await layerGame([{ ...panel, transform: { ...panel.transform!, position: [0, 0, z] } }, checkbox()], "");
      for (const type of ["pointerdown", "pointerup"]) game.pointer(type, 16, 0, mouse);
      game.deliver();
      return game.component("check").getVariable("checked") === true;
    };
    expect(await checked(0)).toBe(true);
    expect(await checked(0, {})).toBe(false);
    expect(await checked(-1)).toBe(false);
  });

  it("gives a finger's tap to the control it is on, and between two only to the nearer, on a panel that blocks and on none", async () => {
    /** A panel of `size` that a button makes clickable. */
    const sized = (id: string, hitTest: string, size: number, x = 0) => [
      layerPart(`${id}-look`, "2DPanelComponent", {}, { x, scale: [size / 100, size / 100] }), layerPart(id, "2DButtonComponent", { hitTest }, { parentId: `${id}-look` })];
    const row = (hitTest: string) => [...sized("first", hitTest, 20, -15), ...sized("second", hitTest, 20, 15)];
    const tapped = async (parts: ReturnType<typeof layerPart>[], x: number) => {
      const said: unknown[] = [];
      for (const panel of [[layerPart("panel", "2DPanelComponent", { hitTest: "block" }, { scale: [2, 2] })], []]) {
        const game = await layerGame([...panel, ...parts], CLICKED, { handlers: clicks.filter(({ name }) => parts.some(({ id }) => id === name)) });
        for (const type of ["pointerdown", "pointerup"]) game.pointer(type, x, 0);
        game.deliver();
        said.push([...(game.actor.getVariable("clicked") as string[] | undefined) ?? [], ...(parts.some(({ id }) => id === "check") && game.component("check").getVariable("checked") === true ? ["check"] : [])].join());
      }
      return said;
    };
    // On a Pass Through button, where a Checkbox's 44 points reach over it.
    const beside = { ...checkbox(), transform: { ...checkbox().transform!, position: [45, 0, 0] as [number, number, number] } };
    expect(await tapped([...sized("first", "passThrough", 60), beside], 26)).toEqual(["first", "first"]);
    // In the gap of 10 between two of 20, 2 points beside the second and then the first.
    for (const hitTest of ["block", "passThrough"]) {
      expect(await tapped(row(hitTest), 3)).toEqual(["second", "second"]);
      expect(await tapped(row(hitTest), -3)).toEqual(["first", "first"]);
    }
  });

  it("clicks with the left mouse button alone", async () => {
    const game = await layerGame([...button("first", "block", 60), layerPart("check", "2DCheckboxComponent", { width: 40, height: 40 }, { x: 80 })], CLICKED, { handlers: clicks });
    const press = (x: number, which: number) => { for (const type of ["pointerdown", "pointerup"]) game.pointer(type, x, 0, { button: which }); game.deliver(); };
    const state = () => [game.actor.getVariable("clicked"), game.component("check").getVariable("checked") === true];
    for (const which of [1, 2]) { press(0, which); press(80, which); }
    expect(state()).toEqual([undefined, false]);
    press(0, 0); press(80, 0);
    expect(state()).toEqual([["first"], true]);
  });

  it("reaches a control faded to nothing by its own Opacity, as one that its box fades", async () => {
    const game = await layerGame([checkbox({ opacity: 0 })], "");
    game.tap(0); game.deliver();
    expect(game.component("check").getVariable("checked")).toBe(true);
  });

  it.each([{}, undefined])("stops at a panel that blocks behind a Pass Through button, whoever stands behind the panel (mouse: %o)", async (mouse) => {
    const clicked = async (between: string | null) => {
      const game = await layerGame([...button("first", "block", 80), ...(between ? [layerPart("panel", "2DPanelComponent", { hitTest: between })] : []), ...button("second", "passThrough", 60)], CLICKED, { handlers: clicks });
      for (const type of ["pointerdown", "pointerup"]) game.pointer(type, 0, 0, mouse);
      game.deliver();
      return [...game.actor.getVariable("clicked") as string[]].sort();
    };
    expect(await clicked("block")).toEqual(["second"]);
    expect(await clicked("ignore")).toEqual(["first", "second"]);
    expect(await clicked(null)).toEqual(["first", "second"]);
  });
});

it.each([{}, undefined])("gives a tap on something disabled in a button to that button, and lets nothing through to what is behind it (mouse: %o)", async (mouse) => {
  const switching = `${CLICKED}
    const enable = (ctx, id, on) => ctx.$setVariableOn(ctx.getComponentById(ctx.self, id), "enabled", on);
    export function On(ctx) { enable(ctx, "check", true); enable(ctx, "second", true); }
    export function Off(ctx) { enable(ctx, "check", false); enable(ctx, "second", false); }`;
  const inFirst = (part: ReturnType<typeof layerPart>) => ({ ...part, parentId: "first" });
  const game = await layerGame([...button("first", "block", 100), inFirst(checkbox({ enabled: false, layoutSlot: { horizontalAlignment: "left" } })),
    inFirst(layerPart("second", "2DButtonComponent", { hitTest: "block", enabled: false, layoutSize: { minWidth: 40, minHeight: 40 }, layoutSlot: { horizontalAlignment: "right" } })), layerPart("second-look", "2DPanelComponent", {}, { parentId: "second" }),
    layerPart("alone", "2DCheckboxComponent", { width: 20, height: 20, enabled: false }, { x: 100 })], switching, { handlers: clicks });
  const at = (x: number) => { for (const type of ["pointerdown", "pointerup"]) game.pointer(type, x, 0, mouse); game.deliver(); game.tick(); };
  const said = () => { const clicked = game.actor.getVariable("clicked") ?? []; game.actor.setVariable("clicked", undefined); return [clicked, game.component("check").getVariable("checked") === true]; };
  at(-40); expect(said()).toEqual([["first"], false]);
  at(30); expect(said()).toEqual([["first"], false]);
  at(100); expect(said()).toEqual([[], false]);
  game.run("On"); game.tick();
  at(-40); expect(said()).toEqual([[], true]);
  at(30); expect(said()).toEqual([["second"], true]);
  game.run("Off"); game.tick();
  at(-40); at(30); expect(said()).toEqual([["first", "first"], true]);
});

it.each(["block", "passThrough"])("runs each event of a %s button once for a tap on a control in it that is off", async (hitTest) => {
  const events = ["onMouseEnter", "onPressStart", "onPressEnd", "onClick"];
  const game = await layerGame([layerPart("first", "2DButtonComponent", { hitTest, layoutSize: { minWidth: 100, minHeight: 100 } }), { ...checkbox({ enabled: false }), parentId: "first" }],
    events.map((event) => `export function ${event}(ctx) { ctx.self.setVariable("ran", [...(ctx.self.getVariable("ran") || []), "${event}"]); }`).join("\n"),
    { handlers: events.map((event) => ({ event, name: event, componentId: "first" })) });
  game.tap(0); game.deliver();
  expect(game.actor.getVariable("ran")).toEqual(events);
});

describe("a joystick in a 2D Button", () => {
  const sized = { hitTest: "block", layoutSize: { minWidth: 200, maxWidth: 200, minHeight: 200, maxHeight: 200 } };
  const stick = (parentId: string) => layerPart("stick", "2DJoystickComponent", { radius: 40, joystickRadius: 10, deadZone: 0 }, { parentId });

  it("moves as a finger drags it, and leaves the tap to the button that is on where a disabled one holds it", async () => {
    for (const enabled of [true, false]) {
      const game = await layerGame([layerPart("first", "2DButtonComponent", sized), { ...layerPart("second", "2DButtonComponent", { ...sized, enabled }), parentId: "first" }, stick("second")], CLICKED, { handlers: clicks });
      game.press(15); game.deliver();
      expect(game.stick()).toEqual(enabled ? [0, 0.5] : [0, 0]);
      game.lift(15); game.deliver();
      expect([game.stick(), game.actor.getVariable("clicked")]).toEqual([[0, 0], enabled ? undefined : ["first"]]);
    }
  });

  it("lets go of the finger as a script turns the button off that holds it", async () => {
    const game = await layerGame([layerPart("first", "2DButtonComponent", sized), stick("first")], `export function Off(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "first"), "enabled", false); }`);
    game.press(15);
    expect(game.stick()).toEqual([0, 0.5]);
    game.run("Off"); game.tick();
    expect(game.stick()).toEqual([0, 0]);
  });
});

it("shows what a 2D Button holds as off while that is off, as the game takes no input there, and lets go of a slider that is dragged", async () => {
  const held = (part: ReturnType<typeof layerPart>) => ({ ...part, parentId: "box" });
  const game = await layerGame([layerPart("first", "2DButtonComponent", { hitTest: "block" }), layerPart("box", "2DVerticalBoxComponent", {}, { parentId: "first" }),
    held(layerPart("volume", "2DSliderComponent", { width: 200, height: 40, min: 0, max: 10, step: 1 })), held(layerPart("bar", "2DProgressBarComponent", { width: 200, height: 20 })), layerPart("beside", "2DCheckboxComponent", { width: 20, height: 20 }, { y: 100 })],
  ["On", "Off"].map((name) => `export function ${name}(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "first"), "enabled", ${name === "On"}); }`).join("\n"));
  const on = () => ["volume", "bar", "beside"].map((id) => game.visual(id).enabled);
  const value = () => [game.component("volume").getVariable("value"), game.visual("volume").properties.value];
  const drag = (x: number) => { game.pointer("pointermove", x, 10); game.deliver(); game.tick(); };
  expect(on()).toEqual([true, true, true]);
  game.pointer("pointerdown", 0, 10); drag(40);
  const before = value();
  expect(before[0]).toBeGreaterThan(5);
  game.run("Off"); game.tick();
  expect(on()).toEqual([false, false, true]);
  // Not on screen either, before the game could say so.
  game.pointer("pointermove", -60, 10);
  expect(value()).toEqual(before);
  game.deliver(); game.tick();
  expect(value()).toEqual(before);
  game.pointer("pointerup", -60, 10); game.deliver();
  game.run("On"); game.tick();
  expect([on(), value()]).toEqual([[true, true, true], before]);
});

it("gives a tap on a control in a button to the one that takes it as a script turns the control on and off", async () => {
  const game = await layerGame([layerPart("first", "2DButtonComponent", { hitTest: "block", layoutSize: { minWidth: 100, minHeight: 100 } }), { ...checkbox({ enabled: false }), parentId: "first" }], `${CLICKED}
    export function On(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "check"), "enabled", true); }
    export function Off(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "check"), "enabled", false); }`, { handlers: clicks.slice(0, 1) });
  const tap = () => { game.tap(0); game.deliver(); game.tick(); return [(game.actor.getVariable("clicked") as string[] | undefined)?.length ?? 0, game.component("check").getVariable("checked") === true]; };
  expect(tap()).toEqual([1, false]);
  game.run("On"); game.tick();
  expect(tap()).toEqual([1, true]);
  game.run("Off"); game.tick();
  expect(tap()).toEqual([2, true]);
});

describe("what a tap on something disabled on a child actor in a button reaches", () => {
  const actor = (id: string, parentId: string | undefined, components: ReturnType<typeof layerPart>[]): SerializedActor => createActor(id, id, { classId: "SceneLayerActor", parentId, components });
  const sized = (size: number) => ({ layoutSize: { minWidth: size, maxWidth: size, minHeight: size, maxHeight: size } });
  /** The button, 200 across, with the actors `held` in it. */
  const held = async (...others: SerializedActor[]) => hold([layerPart("first", "2DButtonComponent", { hitTest: "block", ...sized(200) })], others);
  const hold = async (button: ReturnType<typeof layerPart>[], others: SerializedActor[]) => {
    const source = `${CLICKED}
      const card = (ctx) => ctx.getAllActorsOfClass("SceneLayerActor").find((actor) => actor.guid.endsWith(":card"));
      export function On(ctx) { ctx.$setVariableOn(ctx.getComponentById(card(ctx), "check"), "enabled", true); }
      export function Off(ctx) { ctx.$setVariableOn(ctx.getComponentById(card(ctx), "check"), "enabled", false); }
      export function ButtonOn(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "first"), "enabled", true); }
      export function ButtonOff(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "first"), "enabled", false); }
      export function Leave(ctx) { ctx.detachActor(card(ctx)); }
      export function Join(ctx) { ctx.attachActor(card(ctx), ctx.self); }
      export function JoinAndWrite(ctx) { Join(ctx); ButtonOff(ctx); ButtonOn(ctx); }`;
    const game = await layerGame(button, source, { handlers: clicks.slice(0, 1), others });
    const part = (actorId: string, id: string) => game.runtime.getWorld().findActor(game.actor.guid.replace("form", actorId))!.components.find((entry) => (entry.sourceId ?? entry.guid) === id)!;
    /** What a tap in the middle, or `y` above it, did: how many clicks the button got, and whether the Checkbox is checked now. */
    const tap = (y = 0) => {
      game.tap(y); game.deliver(); game.tick();
      const clicked = (game.actor.getVariable("clicked") as string[] | undefined)?.length ?? 0;
      game.actor.setVariable("clicked", undefined);
      return [clicked, part("card", "check").getVariable("checked") === true];
    };
    const run = (event: string) => { game.run(event); game.tick(); };
    return { tap, run, part };
  };
  const check = layerPart("check", "2DCheckboxComponent", { width: 20, height: 20, enabled: false });

  it("gives it to the button, as long as the control is disabled, the button is not and holds it", async () => {
    const { tap, run } = await held(actor("card", "form", [check]));
    expect(tap()).toEqual([1, false]);
    run("On"); expect(tap()).toEqual([0, true]);
    run("Off"); expect(tap()).toEqual([1, true]);
    run("ButtonOff"); expect(tap()).toEqual([0, true]);
    run("ButtonOn"); expect(tap()).toEqual([1, true]);
    run("Leave"); expect(tap()).toEqual([0, true]);
    run("Join"); expect(tap()).toEqual([1, true]);
  });

  it("gives it to the button that the actor joins as the same graph writes one of the button's properties", async () => {
    const { tap, run } = await held(actor("card", undefined, [check]));
    expect(tap()).toEqual([0, false]);
    run("JoinAndWrite"); expect(tap()).toEqual([1, false]);
  });

  it("gives it to the button that makes a panel clickable, which the actor only joins", async () => {
    const { tap, run } = await hold([layerPart("back", "2DPanelComponent", { ...sized(200) }, { scale: [2, 2] }), layerPart("first", "2DButtonComponent", { hitTest: "block" })], [actor("card", undefined, [check])]);
    run("Join"); expect(tap()).toEqual([1, false]);
  });

  it("gives it to the button past the panel that holds the control in it", async () => {
    const { tap } = await held(actor("panel", "form", [layerPart("back", "2DPanelComponent", { hitTest: "block", ...sized(120) })]), actor("card", "panel", [check]));
    expect(tap()).toEqual([1, false]);
  });

  it.each([["before", 0], ["after", 1]])("lets each part of the child actor take its own taps, with the disabled control %s the others", async (_name, at) => {
    const among = (...others: ReturnType<typeof layerPart>[]) => held(actor("card", "form", at ? [...others, check] : [check, ...others]));
    // A settings row: a label and a panel beside it.
    const row = await among(layerPart("label", "2DTextComponent", { text: "Sound", size: 12, wrapWidth: 40, wrapHeight: 12 }, { y: 60 }), layerPart("back", "2DPanelComponent", {}, { y: -60, scale: [0.2, 0.2] }));
    expect(row.tap()).toEqual([1, false]);
    // A control that is on keeps its taps, and the game hears of them.
    const both = await among(layerPart("volume", "2DSliderComponent", { width: 80, height: 20, min: 0, max: 10, step: 1, value: 0 }, { y: 40 }));
    expect(both.tap(40)).toEqual([0, false]);
    expect(both.part("card", "volume").getVariable("value")).toBe(5);
    expect(both.tap()).toEqual([1, false]);
  });

  it("gives it to the button from a 2D Button of the child actor too, and what that one holds", async () => {
    const { tap } = await held(actor("card", "form", [layerPart("second", "2DButtonComponent", { hitTest: "block", enabled: false, ...sized(60) }), { ...check, parentId: "second" }]));
    expect(tap()).toEqual([1, false]);
  });

  it("leaves a control that is on, beside a panel that the child actor's disabled button makes clickable, its own taps", async () => {
    const volume = layerPart("volume", "2DSliderComponent", { width: 80, height: 20, min: 0, max: 10, step: 1, value: 0 }, { y: 60 });
    const { tap, part } = await held(actor("card", "form", [layerPart("back", "2DPanelComponent", {}, { y: -60, scale: [0.2, 0.2] }), layerPart("second", "2DButtonComponent", { hitTest: "block", enabled: false }), volume, check]));
    expect([tap(60)[0], part("card", "volume").getVariable("value")]).toEqual([0, 5]);
  });

  it("gives it to the button that is on from a control that a disabled button holds, which takes no input then, also on one actor", async () => {
    const volume = (parentId: string) => layerPart("volume", "2DSliderComponent", { width: 80, height: 20, min: 0, max: 10, step: 1, value: 0 }, { parentId });
    const second = layerPart("second", "2DButtonComponent", { hitTest: "block", enabled: false, ...sized(90) });
    const child = await held(actor("card", "form", [second, volume("second"), { ...check, transform: { ...check.transform!, position: [0, 300, 0] } }]));
    expect([child.tap()[0], child.part("card", "volume").getVariable("value")]).toEqual([1, 0]);
    const game = await layerGame([layerPart("first", "2DButtonComponent", { hitTest: "block", ...sized(200) }), { ...second, parentId: "first" }, volume("second")], CLICKED, { handlers: clicks.slice(0, 1) });
    game.tap(0); game.deliver(); game.tick();
    expect([game.actor.getVariable("clicked"), game.component("volume").getVariable("value"), game.visual("volume").properties.value]).toEqual([["first"], 0, 0]);
  });
});

describe("what the wheel scrolls on a Scene Layer", () => {
  /** A 200 by 200 list of one tall panel that blocks, with what `over` puts after it. */
  const list = (...over: ReturnType<typeof layerPart>[]) => [
    layerPart("list", "2DScrollBoxComponent", { width: 200, height: 200 }), layerPart("content", "2DPanelComponent", { hitTest: "block", layoutSize: { minWidth: 200, minHeight: 600 } }, { parentId: "list" }),
    ...over, layerPart("check", "2DCheckboxComponent", { width: 20, height: 20 }, { x: 115, y: 115 })];
  const scrolled = async (parts: ReturnType<typeof layerPart>[], x: number, y: number) => {
    const game = await layerGame(parts, "");
    game.wheel(x, y, 40); game.deliver(); game.tick();
    return Number(game.component("list").getVariable("scrollY") ?? 0) > 0;
  };

  it("leaves the list behind a panel that blocks, and takes the one beside it, around it or in front of it", async () => {
    const dialog = layerPart("dialog", "2DPanelComponent", { hitTest: "block" }, { y: 50, scale: [1.5, 0.6] });
    expect(await scrolled(list(dialog), 0, 50)).toBe(false);
    expect(await scrolled(list(dialog), 0, -60)).toBe(true);
    // The list's own content blocks, and a background the list stands on, which shows where the list holds nothing.
    expect(await scrolled(list(), 0, 0)).toBe(true);
    const [scrollBox, content, check] = list();
    const short = { ...content!, properties: { ...content!.properties, layoutSize: { minWidth: 100, minHeight: 600 }, layoutSlot: { horizontalAlignment: "left" } } };
    expect(await scrolled([layerPart("background", "2DPanelComponent", { hitTest: "block" }, { scale: [2.4, 2.4] }), scrollBox!, short, check!], 60, 0)).toBe(true);
  });

  /** A page 200 by 200 that starts with a Dropdown 20 high, and its options. */
  const page = (options: number, ...over: ReturnType<typeof layerPart>[]) => [
    layerPart("page", "2DScrollBoxComponent", { width: 200, height: 200 }), layerPart("column", "2DVerticalBoxComponent", {}, { parentId: "page" }),
    layerPart("drop", "2DDropdownComponent", { width: 200, height: 20, options: Array.from({ length: options }, (_, index) => `${index}`), selectedIndex: 0 }, { parentId: "column" }),
    layerPart("rest", "2DPanelComponent", { hitTest: "block", layoutSize: { minWidth: 200, minHeight: 600 } }, { parentId: "column" }), ...over];
  const SCROLL = `export function Scroll(ctx) { ctx.$setVariableOn(ctx.getComponentById(ctx.self, "page"), "scrollY", 30); }`;
  const opened = async (options: number, ...over: ReturnType<typeof layerPart>[]) => {
    const game = await layerGame(page(options, ...over), SCROLL);
    game.tap(90); game.deliver(); game.tick();
    expect(game.visual("drop").expanded).toBe(true);
    const state = () => { game.deliver(); game.tick(); return { open: game.visual("drop").expanded, first: game.visual("drop").list.first, page: Number(game.component("page").getVariable("scrollY") ?? 0) }; };
    return { game, state };
  };

  it("closes an open Dropdown list whose control the page scrolls away with, by the wheel over it and by a script", async () => {
    const wheel = await opened(3);
    // At its start the page goes no further up, and nothing moves.
    wheel.game.wheel(0, 50, -40);
    expect(wheel.state()).toEqual({ open: true, first: 0, page: 0 });
    wheel.game.wheel(0, 50, 40);
    expect(wheel.state()).toEqual({ open: false, first: 0, page: 40 });
    // The next press opens it again: the game knows that it is closed.
    wheel.game.key("Enter");
    expect(wheel.state().open).toBe(true);
    const script = await opened(3);
    script.game.run("Scroll");
    expect(script.state()).toEqual({ open: false, first: 0, page: 30 });
  });

  it("scrolls an open Dropdown list with more options than it shows, but not under an element that covers it", async () => {
    const free = await opened(30);
    free.game.wheel(0, 0, 40);
    expect(free.state()).toEqual({ open: true, first: 2, page: 0 });
    const covered = await opened(30, { ...layerPart("dialog", "2DPanelComponent", { hitTest: "block" }), transform: { position: [0, 0, -5], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } });
    covered.game.wheel(0, 0, 40);
    expect(covered.state()).toEqual({ open: true, first: 0, page: 0 });
    covered.game.wheel(0, 65, 40);
    expect(covered.state()).toEqual({ open: true, first: 2, page: 0 });
  });
});
