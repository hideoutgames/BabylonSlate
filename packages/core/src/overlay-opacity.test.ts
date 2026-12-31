import { describe, expect, it } from "vitest";
import { overlayInheritedOpacity, type OverlayOpacityActor } from "./overlay-opacity";
import { supportsOverlayOpacity, supportsOverlayVisualStyle } from "./overlay-visual-style";

const actor = (id: string, parentId: string | null, components: OverlayOpacityActor["components"], containerComponentId?: string): OverlayOpacityActor =>
  ({ id, parentId, components, containerComponentId });
const c = (id: string, classId: string, opacity?: number, parentId?: string) => ({ id, classId: `2D${classId}Component`, opacity, parentId });

describe("overlay Opacity classes", () => {
  it("gives every visual and every container of visuals an Opacity, Tint only to visuals", () => {
    for (const classId of ["VerticalBox", "HorizontalBox", "OverlayBox", "SizeBox", "ScaleBox", "WrapBox", "UniformGrid", "GridPanel", "MaskPanel",
      "SafeArea", "ScrollBox", "VirtualizedList", "VirtualizedGrid", "Button", "PostProcessingPanel"]) {
      expect(supportsOverlayOpacity(`2D${classId}Component`), classId).toBe(true);
      expect(supportsOverlayVisualStyle(`2D${classId}Component`), classId).toBe(false);
    }
    for (const classId of ["Texture", "Panel", "BackgroundBlur", "Text", "RichText", "Slider", "Dropdown"]) {
      expect(supportsOverlayOpacity(`2D${classId}Component`), classId).toBe(true);
      expect(supportsOverlayVisualStyle(`2D${classId}Component`), classId).toBe(true);
    }
    for (const classId of ["Spacer", "Mask", "FocusTarget", "Anchor"]) expect(supportsOverlayOpacity(`2D${classId}Component`), classId).toBe(false);
    expect(supportsOverlayOpacity("SpriteComponent")).toBe(false);
  });
});

describe("overlayInheritedOpacity", () => {
  it("multiplies a component by every component it is attached under, and not by its own value", () => {
    const result = overlayInheritedOpacity([actor("a", null, [c("box", "VerticalBox", 0.5), c("panel", "Panel", 0.5, "box"), c("label", "Text", 0.4, "panel")])]);
    expect(result.get("a")).toEqual(new Map([["box", 1], ["panel", 0.5], ["label", 0.25]]));
  });

  it("multiplies child actors by their parent's root layout box, through every ancestor actor", () => {
    const result = overlayInheritedOpacity([
      actor("menu", null, [c("bg", "Panel", 0.8), c("list", "VerticalBox", 0.5)]),
      actor("row", "menu", [c("row-panel", "Panel", 0.5)]),
      actor("icon", "row", [c("icon-image", "Texture", 0.1)]),
    ]);
    // The box places the children, so its Opacity (not the Panel's, an earlier sibling) is what they inherit.
    expect(result.get("row")!.get("row-panel")).toBeCloseTo(0.5);
    expect(result.get("icon")!.get("icon-image")).toBeCloseTo(0.25);
    expect(result.get("menu")!.get("bg")).toBe(1);
  });

  it("uses a parent's first root component with an Opacity when it has no layout box, passing helpers through", () => {
    const result = overlayInheritedOpacity([
      actor("card", null, [c("focus", "FocusTarget"), c("card-panel", "Panel", 0.5), c("card-text", "Text", 0.2)]),
      actor("helper", "card", [c("anchor", "Anchor")]),
      actor("held", "helper", [c("held-text", "Text", 1)]),
      actor("masked", "card", [c("mask", "Mask")]),
      actor("under-mask", "masked", [c("under-mask-image", "Texture")]),
    ]);
    expect(result.get("held")!.get("held-text")).toBe(0.5);
    expect(result.get("under-mask")!.get("under-mask-image")).toBe(0.5);
  });

  it("multiplies a generated item by the list holding it by name, and a Switcher's entry by its Switcher actor", () => {
    const result = overlayInheritedOpacity([
      actor("owner", null, [c("frame", "OverlayBox", 0.5), c("items", "VirtualizedList", 0.5, "frame")]),
      actor("item", "owner", [c("item-text", "Text")], "items"),
      actor("switcher", null, [c("switch-box", "SizeBox", 0.4)]),
      actor("entry", "switcher", [c("entry-panel", "Panel")]),
    ]);
    expect(result.get("item")!.get("item-text")).toBe(0.25);
    expect(result.get("entry")!.get("entry-panel")).toBe(0.4);
  });

  it("multiplies a child by the Named Slot its slot asks for and what holds that, and by the root box for a name no slot has", () => {
    const named = (id: string, slotName: string, opacity: number) => ({ ...c(id, "NamedSlot", opacity, "frame"), properties: { slotName } });
    const result = overlayInheritedOpacity([
      actor("card", null, [c("frame", "VerticalBox", 0.5), named("content", "Content", 0.2), named("footer", "Footer", 0.4)]),
      ...["Footer", "Content", "Missing"].map((slotName) => ({ ...actor(slotName, "card", [c("text", "Text")]), slotName })),
    ]);
    expect(["Footer", "Content", "Missing"].map((id) => result.get(id)!.get("text"))).toEqual([0.2, 0.1, 0.5]);
  });

  it("treats missing, non-finite and out-of-range Opacity as drawn: unset is 1, values clamp to 0–1", () => {
    const result = overlayInheritedOpacity([
      actor("a", null, [c("box", "OverlayBox", 3)]),
      actor("b", "a", [c("box-b", "OverlayBox", Number.NaN)]),
      actor("x", "b", [c("box-x", "OverlayBox", -1)]),
      actor("y", "x", [c("y-text", "Text")]),
    ]);
    expect(result.get("b")!.get("box-b")).toBe(1);
    expect(result.get("x")!.get("box-x")).toBe(1);
    expect(result.get("y")!.get("y-text")).toBe(0);
  });

  it("ignores an Opacity on a class that has none, and survives component and actor parent cycles", () => {
    const result = overlayInheritedOpacity([
      actor("a", "b", [c("spacer", "Spacer", 0), c("one", "Panel", 0.5, "two"), c("two", "Panel", 0.5, "one")]),
      actor("b", "a", [c("b-text", "Text")]),
    ]);
    expect(result.get("a")!.get("spacer")).toBeGreaterThan(0);
    expect(Number.isFinite(result.get("a")!.get("one"))).toBe(true);
    expect(Number.isFinite(result.get("b")!.get("b-text"))).toBe(true);
  });
});
