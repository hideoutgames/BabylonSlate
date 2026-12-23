import { useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createActor, type OverlayLayoutSlot, type SerializedActor } from "@haptic/core";
import { PropertyGrid } from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { overlaySlotPropertyRows } from "./overlay-slot-property-rows";

afterEach(cleanup);

/** The Layout Slot rows of two elements selected together under one `parentClass`, as the Inspector shows them. */
function renderSlots(parentClass: string, slots: [Partial<OverlayLayoutSlot>, Partial<OverlayLayoutSlot>]) {
  let latest: SerializedActor[] = [];
  function Host() {
    const [actors, setActors] = useState<SerializedActor[]>(() => [
      createActor("parent", "Parent", { classId: "SceneLayerActor", components: [{ id: "box", classId: parentClass, properties: {} }] }),
      ...slots.map((layoutSlot, index): SerializedActor => ({
        ...createActor(`item-${index}`, `Item ${index}`, {
          classId: "SceneLayerActor", parentId: "parent", components: [{ id: "text", classId: "2DTextComponent", properties: {} }],
        }),
        layoutSlot,
      })),
    ]);
    latest = actors;
    const lookup = (id: string) => actors.find((actor) => actor.id === id);
    return <PropertyGrid rows={overlaySlotPropertyRows(actors.slice(1), lookup, (update) =>
      setActors((current) => current.map((actor, index) => index === 0 ? actor : update(actor))))} />;
  }
  render(<Host />);
  return () => latest.slice(1).map((actor) => actor.layoutSlot);
}

const typeInto = (testId: string, text: string) => {
  const input = screen.getByTestId(testId);
  act(() => input.focus());
  fireEvent.change(input, { target: { value: text } });
  return input;
};

describe("Layout Slot numbers of a multi-selection", () => {
  it.each([
    ["row", "row", 2, 5],
    ["column", "column", 2, 5],
    ["rowSpan", "rowSpan", 2, 5],
    ["columnSpan", "columnSpan", 2, 5],
  ] as const)("puts each element's own %s back on Escape", (id, key, first, second) => {
    const stored = renderSlots("2DGridPanelComponent", [{ [key]: first }, { [key]: second }]);
    const input = typeInto(`property-actor-slot-${id}`, "3");
    expect(stored()).toEqual([{ [key]: 3 }, { [key]: 3 }]);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(stored()).toEqual([{ [key]: first }, { [key]: second }]);
  });

  it("puts each element's own Fill Weight back on Escape and when the platform cancels a scrub", () => {
    const initial = [{ size: "fill", fillWeight: 2 }, { size: "fill", fillWeight: 5 }] as const;
    const stored = renderSlots("2DVerticalBoxComponent", [initial[0], initial[1]]);
    const input = typeInto("property-actor-slot-fill-weight", "3");
    expect(stored().map((slot) => slot?.fillWeight)).toEqual([3, 3]);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(stored()).toEqual(initial);
    const scrub = screen.getByTestId("property-actor-slot-fill-weight-scrub");
    dispatchPointerEvent(scrub, "pointerdown", { clientX: 0 });
    act(() => dispatchPointerEvent(scrub, "pointermove", { clientX: 100 }));
    expect(stored()).not.toEqual(initial);
    act(() => dispatchPointerEvent(scrub, "pointercancel", { clientX: 100 }));
    expect(stored()).toEqual(initial);
  });
});
