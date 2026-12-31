// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { layerGame, layerPart } from "./test-support/layer-game";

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
});
