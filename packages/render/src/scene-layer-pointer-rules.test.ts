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
