import { afterEach, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PropertyGrid } from "@haptic/editor-kit";
import { joystick2DPropertyRows } from "./overlay-element-property-rows";
import { overlayVisibilityRow } from "./overlay-visibility-rows";

afterEach(cleanup);

// The grid formats an enum row's labels as identifiers unless the row says otherwise, which writes a hyphen as a space.
it("shows a Scene Layer element's Visibility and a joystick's axes with the hyphens their names have", () => {
  const joystick = {
    id: "stick", classId: "Joystick2DComponent", transform: undefined, properties: { horizontalControl: "dpad-x", verticalControl: "joystick-y" },
  } as unknown as Parameters<typeof joystick2DPropertyRows>[1];
  render(<PropertyGrid rows={[
    overlayVisibilityRow("self", ["selfHitTestInvisible"], () => {}),
    overlayVisibilityRow("all", ["hitTestInvisible"], () => {}),
    ...joystick2DPropertyRows("actor", joystick, () => {}, {} as Parameters<typeof joystick2DPropertyRows>[3]).filter((row) => row.kind === "enum"),
  ]} />);
  const shown = [...document.querySelectorAll('[data-slot="select-value"]')].map((value) => value.textContent);
  expect(shown).toEqual(["Not Hit-Testable (Self Only)", "Not Hit-Testable (Self and All Children)", "D-Pad X", "Joystick Y"]);
});
