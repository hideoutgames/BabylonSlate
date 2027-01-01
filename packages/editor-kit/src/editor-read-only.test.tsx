import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CircleIcon } from "lucide-react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArrayProperty } from "./array-property";
import { ColorField } from "./color-field";
import { CommitTextInput } from "./commit-text-input";
import { Collision2DShapeList } from "./collision-2d-editor";
import { CurveEditor } from "./curve-editor";
import { EditorReadOnlyContext } from "./editor-read-only";
import { GradientEditor } from "./gradient-editor";
import { ModuleCard } from "./module-stack";
import { PaletteColorField } from "./palette-color-field";
import { PinListEditor } from "./pin-list-editor";
import { PinTypePicker } from "./pin-type-picker";
import { TagPicker } from "./tag-picker";
import { TreeView } from "./tree-view";
import { ValueModeField } from "./value-mode-field";
import { VariableTypeFields } from "./variable-type-fields";
import { dispatchPointerEvent } from "./test-support/pointer-events";

afterEach(cleanup);

const keys = [{ time: 0, value: 0 }, { time: 1, value: 1 }];
const colorKeys = [{ time: 0, value: [0, 0, 0, 1] }, { time: 1, value: [1, 1, 1, 1] }];
const controls: Array<[string, (edit: () => void) => ReactElement]> = [
  ["a curve", (edit) => <CurveEditor kind="float" value={{ keys } as never} onChange={edit} aria-label="Curve" />],
  ["a gradient", (edit) => <GradientEditor value={{ keys: colorKeys } as never} onChange={edit} aria-label="Gradient" />],
  ["a pin list", (edit) => <PinListEditor rows={[{ id: "a", name: "A", type: "float" }, { id: "b", name: "B", type: "bool" }]} selectedId="a" onChange={edit} onDuplicate={edit} />],
  ["a type picker", (edit) => <PinTypePicker value="float" onChange={edit} />],
  ["a color", (edit) => <ColorField aria-label="Color" value={[1, 0, 0]} onChange={edit} alpha={1} onAlphaChange={edit} />],
  ["a value mode", (edit) => <ValueModeField label="Rate" value="constant" options={[{ value: "constant", label: "Constant", icon: CircleIcon }, { value: "curve", label: "Curve", icon: CircleIcon }]} onChange={edit} />],
  ["a name", (edit) => <CommitTextInput aria-label="Name" value="Speed" onCommit={edit} />],
  ["a variable's type", (edit) => <VariableTypeFields value={{ typeId: "float", container: "map", keyTypeId: "enum" } as never} onChange={edit} />],
  ["an array", (edit) => <ArrayProperty label="Modes" value={["a"]} options={[{ id: "a", value: "a", label: "A" }, { id: "b", value: "b", label: "B" }]} onChange={edit} />],
  ["a palette color", (edit) => <PaletteColorField value={{ paletteId: "p", swatchId: "s" } as never} palettes={[{ id: "p", name: "P", swatches: [{ id: "s", name: "S", color: [1, 0, 0, 1] }] }] as never} onChange={edit} />],
  ["a tag", (edit) => <TagPicker mode="single" value={1} onChange={edit} entries={[]} aria-label="Tag" />],
  ["collision shapes", (edit) => <Collision2DShapeList shapes={[{ kind: "box", blocks: "all", x: 0, y: 0, width: 4, height: 4 }] as never} selected={0} onSelect={() => {}} onChange={edit} />],
  ["a module's switch", (edit) => <ModuleCard id="m" title="Module" open={false} onOpenChange={() => {}} enabled onEnabledChange={edit}>{null}</ModuleCard>],
];

describe("a control that edits a document, where the editor is read-only", () => {
  it.each(controls)("takes no edit: %s", (_name, control) => {
    const edit = vi.fn();
    const { rerender } = render(control(edit));
    const count = () => document.querySelectorAll("button:enabled, input:enabled, [role=switch]:not([aria-disabled=true]):not([data-disabled])").length;
    const editable = count();
    rerender(<EditorReadOnlyContext.Provider value>{control(edit)}</EditorReadOnlyContext.Provider>);
    expect(count()).toBeLessThan(editable);
    for (const element of document.querySelectorAll<HTMLElement>("button, [role=switch], [role=option]")) {
      fireEvent.click(element);
      for (const key of ["Delete", "Backspace", "ArrowRight"]) fireEvent.keyDown(element, { key });
    }
    expect(edit).not.toHaveBeenCalled();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("offers no rename in a tree, whose rows still open", () => {
    const rename = vi.fn(), activate = vi.fn();
    render(
      <EditorReadOnlyContext.Provider value>
        <TreeView aria-label="Members" nodes={[{ id: "a", label: "Alpha", depth: 0, hasChildren: false, expanded: false, renamable: true }]} selectedId="a"
          onRenameRequest={rename} onReparent={() => {}} onActivate={activate} />
      </EditorReadOnlyContext.Provider>,
    );
    const tree = screen.getByRole("tree", { name: "Members" });
    fireEvent.keyDown(tree, { key: "F2" });
    const row = within(tree).getByText("Alpha");
    for (let tap = 0; tap < 2; tap++) {
      dispatchPointerEvent(row, "pointerdown", { clientX: 10, clientY: 10 });
      dispatchPointerEvent(row, "pointerup", { clientX: 10, clientY: 10 });
    }
    expect(rename).not.toHaveBeenCalled();
    expect(activate).toHaveBeenCalledWith("a");
  });
});
