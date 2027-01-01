import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { CircleIcon } from "lucide-react";
import type { ReactElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ArrayProperty } from "./array-property";
import { ColorField } from "./color-field";
import { CommitTextInput } from "./commit-text-input";
import { Collision2DShapeList } from "./collision-2d-editor";
import { CurveEditor } from "./curve-editor";
import type { CurveEditorValue } from "./curve-editor-model";
import { EditorReadOnlyContext } from "./editor-read-only";
import { GradientEditor } from "./gradient-editor";
import { ModuleCard } from "./module-stack";
import { PaletteColorField } from "./palette-color-field";
import { PinListEditor } from "./pin-list-editor";
import { PinTypePicker } from "./pin-type-picker";
import { PropertyGrid, type PropertyRow } from "./property-grid";
import { TagPicker } from "./tag-picker";
import { TreeView } from "./tree-view";
import { ValueModeField } from "./value-mode-field";
import { VariableTypeFields } from "./variable-type-fields";
import { dispatchPointerEvent, stubPointerCapture } from "./test-support/pointer-events";

let restoreCapture: () => void;
beforeEach(() => { restoreCapture = stubPointerCapture(); });
afterEach(() => {
  cleanup();
  restoreCapture();
  vi.restoreAllMocks();
});

const curve = (...values: unknown[]): CurveEditorValue =>
  ({ Keys: values.map((Value, Time) => ({ Time, Value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 })), Before: "constant", After: "constant" });
const COLORS = curve({ x: 0, y: 0, z: 0, w: 1 }, { x: 1, y: 1, z: 1, w: 1 });
const controls: Array<[string, (edit: () => void) => ReactElement]> = [
  ["a curve", (edit) => <CurveEditor kind="float" value={curve(0, 1)} onChange={edit} aria-label="Curve" />],
  ["a gradient", (edit) => <GradientEditor value={COLORS} onChange={edit} aria-label="Gradient" />],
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

  it.each<[string, RegExp, number, (edit: () => void) => ReactElement]>([
    ["a curve's key", /^Key 2,/, 4, (edit) => <CurveEditor kind="float" value={curve(0, 4)} onChange={edit} aria-label="Curve" />],
    ["a color curve's stop", /^Stop 2,/, 1, (edit) => <CurveEditor kind="color" layout="window" value={COLORS} onChange={edit} aria-label="Curve" />],
    ["a gradient's stop", /^Stop 2,/, 1, (edit) => <GradientEditor value={COLORS} onChange={edit} aria-label="Gradient" />],
  ])("still selects %s and shows its values, which neither a drag nor a key changes", (_name, label, shown, control) => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, x: 0, y: 0, toJSON: () => ({}) } as DOMRect,
    );
    const edit = vi.fn();
    const view = render(<EditorReadOnlyContext.Provider value={false}>{control(edit)}</EditorReadOnlyContext.Provider>);
    const handle = () => screen.getByRole("button", { name: label }) as HTMLButtonElement;
    const change = () => {
      act(() => { dispatchPointerEvent(handle(), "pointerdown", { clientX: 90, clientY: 30 }); });
      act(() => { dispatchPointerEvent(handle(), "pointermove", { clientX: 60, clientY: 50 }); });
      act(() => { dispatchPointerEvent(handle(), "pointerup", { clientX: 60, clientY: 50 }); });
      const dragged = edit.mock.calls.length;
      for (const key of ["ArrowLeft", "Delete"]) fireEvent.keyDown(handle(), { key });
      return [dragged, edit.mock.calls.length];
    };
    expect(change()).toEqual([1, 3]);
    edit.mockClear();
    view.unmount();
    render(<EditorReadOnlyContext.Provider value>{control(edit)}</EditorReadOnlyContext.Provider>);
    expect(handle().disabled).toBe(false);
    expect(change()).toEqual([0, 0]);
    expect(handle().getAttribute("aria-pressed")).toBe("true");
    const fields = screen.getAllByRole("textbox") as HTMLInputElement[];
    expect(fields.map((field) => Number(field.value))).toContain(shown);
    expect(fields.filter((field) => !field.disabled)).toEqual([]);
  });

  it.each<[string, PropertyRow]>([
    ["a Float Curve", { id: "c", label: "Falloff", kind: "value-curve", curveKind: "float", value: curve(0, 1), defaultValue: curve(0, 0), onChange: () => {} }],
    ["a curve over a lifetime", { id: "c", label: "Size", kind: "curve", value: [{ t: 0, value: 0 }, { t: 1, value: 1 }], defaultValue: [], onChange: () => {} }],
    ["a gradient over a lifetime", { id: "c", label: "Color", kind: "gradient", value: [{ t: 0, color: [0, 0, 0, 1] }, { t: 1, color: [1, 1, 1, 1] }], defaultValue: [], onChange: () => {} }],
  ])("still selects a key in an Inspector's row: %s", (_name, row) => {
    for (const [inherited, own] of [[true, false], [false, true]] as const) {
      const onChange = vi.fn();
      const view = render(<EditorReadOnlyContext.Provider value={inherited}><PropertyGrid rows={[{ ...row, onChange } as PropertyRow]} readOnly={own} /></EditorReadOnlyContext.Provider>);
      fireEvent.click(screen.getByTestId("property-c-toggle"));
      const handle = screen.getByRole("button", { name: /^(Key|Stop) 2,/ }) as HTMLButtonElement;
      expect(handle.disabled).toBe(false);
      act(() => { dispatchPointerEvent(handle, "pointerdown", {}); });
      expect(handle.getAttribute("aria-pressed")).toBe("true");
      for (const key of ["ArrowLeft", "Delete"]) fireEvent.keyDown(handle, { key });
      expect(onChange).not.toHaveBeenCalled();
      // The row itself stays off: no Reset, and no Paste in its menu.
      expect(screen.queryByTestId("property-c-reset")).toBeNull();
      fireEvent.contextMenu(screen.getByTestId("property-row-c"));
      expect(screen.getByRole("menuitem", { name: "Paste" }).hasAttribute("disabled")).toBe(true);
      view.unmount();
    }
  });

  it.each(["value-curve", "curve", "gradient"] as const)("keeps an open %s row open when read-only starts and ends", (kind) => {
    const row = {
      "value-curve": { id: "c", label: "C", kind: "value-curve", curveKind: "float", value: curve(0, 1), onChange: () => {} },
      curve: { id: "c", label: "C", kind: "curve", value: [{ t: 0, value: 0 }, { t: 1, value: 1 }], onChange: () => {} },
      gradient: { id: "c", label: "C", kind: "gradient", value: [{ t: 0, color: [0, 0, 0, 1] }, { t: 1, color: [1, 1, 1, 1] }], onChange: () => {} },
    }[kind] as PropertyRow;
    const grid = (readOnly: boolean) => <EditorReadOnlyContext.Provider value={readOnly}><PropertyGrid rows={[row]} /></EditorReadOnlyContext.Provider>;
    const view = render(grid(false));
    fireEvent.click(screen.getByTestId("property-c-toggle"));
    for (const readOnly of [true, false]) {
      view.rerender(grid(readOnly));
      expect(screen.getByTestId("property-c-toggle").getAttribute("aria-expanded"), String(readOnly)).toBe("true");
      expect(screen.getByRole("button", { name: /^(Key|Stop) 2,/ })).toBeTruthy();
    }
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
