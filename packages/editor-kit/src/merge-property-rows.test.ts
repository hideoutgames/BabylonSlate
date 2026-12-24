import { describe, expect, it, vi } from "vitest";
import { mergePropertyRows } from "./merge-property-rows";
import { applyMarginEntry, formatMarginValue, parseMarginInput } from "./margin-values";
import { evaluateNumericExpression } from "./numeric-expression";
import { hasOwnValue, resetRow, type PropertyRow } from "./property-grid";

function numberRow(id: string, value: number, onChange = vi.fn()): PropertyRow {
  return { kind: "number", id, label: id, value, onChange };
}

describe("mergePropertyRows", () => {
  it("keeps only rows every item has with the same kind and choices, in the first item's order", () => {
    const enumRow = (options: string[]): PropertyRow => ({
      kind: "enum", id: "mode", label: "Mode", value: options[0]!, options: options.map((value) => ({ value, label: value })), onChange: vi.fn(),
    });
    const merged = mergePropertyRows([
      [numberRow("a", 1), numberRow("b", 2), enumRow(["x", "y"]), { kind: "boolean", id: "c", label: "C", value: true, onChange: vi.fn() }],
      [numberRow("b", 2), numberRow("a", 1), enumRow(["x", "y"]), { kind: "text", id: "c", label: "C", value: "", onChange: vi.fn() }],
      [numberRow("a", 1), numberRow("b", 3), enumRow(["x", "y"])],
    ], { batch: (apply) => apply() });
    expect(merged.map((row) => row.id)).toEqual(["a", "b", "mode"]);
    expect(merged.map((row) => row.mixed)).toEqual([false, true, false]);

    const differentChoices = mergePropertyRows([[enumRow(["x", "y"])], [enumRow(["x", "z"])]], { batch: (apply) => apply() });
    expect(differentChoices).toEqual([]);
  });

  it("matches by a caller's key and runs an edit's per-item changes in one batch", () => {
    const changes: Array<[string, number]> = [];
    const batch = vi.fn((apply: () => void) => apply());
    const merged = mergePropertyRows([
      [numberRow("actor-1-scale", 1, vi.fn((value) => changes.push(["1", value])))],
      [numberRow("actor-2-scale", 5, vi.fn((value) => changes.push(["2", value])))],
    ], { key: (row) => row.id.replace(/^actor-\d+-/, ""), batch });
    const [scale] = merged as Array<Extract<PropertyRow, { kind: "number" }>>;
    expect(scale!.mixed).toBe(true);
    expect(scale!.itemValues).toEqual([1, 5]);
    // "Mixed Values+4" evaluated against each item's own value.
    scale!.onItemValuesChange!(scale!.itemValues!.map((value) => evaluateNumericExpression("Mixed Values+4", value)!));
    expect(changes).toEqual([["1", 5], ["2", 9]]);
    expect(batch).toHaveBeenCalledOnce();
    scale!.onChange(3);
    expect(changes.slice(2)).toEqual([["1", 3], ["2", 3]]);
  });

  it("leaves rows blank while every item's is, mixes a blank with a 0, and Reset blanks each", () => {
    const onReset = [vi.fn(), vi.fn()];
    const row = (index: number, empty: boolean | undefined): PropertyRow =>
      ({ ...numberRow("a", 0), empty, overridden: !empty, onReset: onReset[index]! } as PropertyRow);
    const merge = (first: boolean | undefined, second: boolean | undefined) =>
      mergePropertyRows([[row(0, first)], [row(1, second)]], { batch: (apply) => apply() })[0] as Extract<PropertyRow, { kind: "number" }>;
    expect([merge(true, true).empty, merge(true, true).mixed, hasOwnValue(merge(true, true))]).toEqual([true, false, false]);
    const mixed = merge(true, false);
    expect([mixed.empty, mixed.mixed]).toEqual([false, true]);
    resetRow(mixed);
    // The blank one has nothing to reset.
    expect(onReset.map((reset) => reset.mock.calls.length)).toEqual([0, 1]);
    // A cancelled edit of the two gives the blank one no value, and the other its own back.
    const onChange = vi.fn();
    const [edited] = mergePropertyRows([[row(0, true)], [{ ...numberRow("a", 5, onChange), empty: false } as PropertyRow]], { batch: (apply) => apply() }) as [Extract<PropertyRow, { kind: "number" }>];
    expect(edited.emptyItems).toEqual([true, false]);
    edited.onItemValuesRestore!([0, 5], edited.emptyItems!);
    expect([onReset[0]!.mock.calls.length, onChange.mock.calls]).toEqual([1, [[5]]]);
    // Beside a row that is never blank (its node declares a default), the same number is no Mixed Values.
    expect(merge(false, undefined).mixed).toBe(false);
  });

  it("marks each differing vector axis and edits one axis on every item", () => {
    const onChange = [vi.fn(), vi.fn()];
    const merged = mergePropertyRows([
      [{ kind: "vector3", id: "pos", label: "Position", value: [1, 2, 3], onChange: onChange[0]! }],
      [{ kind: "vector3", id: "pos", label: "Position", value: [1, 5, 3], onChange: onChange[1]! }],
    ], { batch: (apply) => apply() }) as Array<Extract<PropertyRow, { kind: "vector3" }>>;
    expect(merged[0]!.mixedAxes).toEqual([false, true, false]);
    merged[0]!.onAxisChange!(0, 9);
    expect(onChange[0]).toHaveBeenCalledWith([9, 2, 3]);
    expect(onChange[1]).toHaveBeenCalledWith([9, 5, 3]);

    // A 2D row shows X and Y; a differing hidden Z leaves it unmixed.
    const [planar] = mergePropertyRows([
      [{ kind: "vector3", id: "scale", label: "Scale", value: [1, 1, 3], axes: ["X", "Y"], onChange: vi.fn() }],
      [{ kind: "vector3", id: "scale", label: "Scale", value: [1, 1, 6], axes: ["X", "Y"], onChange: vi.fn() }],
    ], { batch: (apply) => apply() }) as Array<Extract<PropertyRow, { kind: "vector3" }>>;
    expect([planar!.mixed, planar!.mixedAxes]).toEqual([false, [false, false]]);
  });

  it("sets or clears only the flags bits an edit changed, on each item", () => {
    const onChange = [vi.fn(), vi.fn()];
    const [flags] = mergePropertyRows([
      [{ kind: "flags", id: "layers", label: "Layers", value: 0b0011, onChange: onChange[0]! }],
      [{ kind: "flags", id: "layers", label: "Layers", value: 0b0101, onChange: onChange[1]! }],
    ], { batch: (apply) => apply() }) as Array<Extract<PropertyRow, { kind: "flags" }>>;
    expect(flags!.value).toBe(0b0001);
    // Set bit 3 and clear bit 0: bits 1 and 2 stay each item's own.
    flags!.onBitsChange!(0b1000, 0b0001);
    expect(onChange[0]).toHaveBeenLastCalledWith(0b1010);
    expect(onChange[1]).toHaveBeenLastCalledWith(0b1100);
    // Reset and Paste write the whole value, bits only one item has included.
    flags!.onChange(0b0001);
    expect(onChange.map((change) => change.mock.lastCall)).toEqual([[0b0001], [0b0001]]);
  });

  it("leaves out custom rows, whose control writes only the item that rendered it", () => {
    const custom = (): PropertyRow => ({ kind: "custom", id: "gone", label: "Unknown Variable", value: "v", render: () => null });
    expect(mergePropertyRows([[custom(), numberRow("a", 1)], [custom(), numberRow("a", 1)]], { batch: (apply) => apply() }).map((row) => row.id)).toEqual(["a"]);
  });

  it("marks each differing margin side, and edits a side on every item while keeping each item's others", () => {
    const onChange = [vi.fn(), vi.fn()];
    const margin = (value: [number, number, number, number], index: number): PropertyRow =>
      ({ kind: "margin", id: "margin", label: "Margin", value, onChange: onChange[index]! });
    const [merged] = mergePropertyRows([[margin([1, 0, 0, 0], 0)], [margin([2, 0, 0, 0], 1)]], { batch: (apply) => apply() }) as Array<Extract<PropertyRow, { kind: "margin" }>>;
    expect([merged!.mixed, merged!.mixedSides, merged!.itemValues]).toEqual([true, [true, false, false, false], [[1, 0, 0, 0], [2, 0, 0, 0]]]);
    merged!.onItemValuesChange!([[1, 5, 0, 0], [2, 5, 0, 0]]);
    expect([onChange[0]!.mock.lastCall, onChange[1]!.mock.lastCall]).toEqual([[[1, 5, 0, 0]], [[2, 5, 0, 0]]]);
    merged!.onChange([3, 3, 3, 3]);
    expect(onChange[1]).toHaveBeenLastCalledWith([3, 3, 3, 3]);
  });

  it("gives a merged margin each shared side and a mark per differing side, and a kept side stays each item's own", () => {
    const onChange = [vi.fn(), vi.fn(), vi.fn()];
    const margin = (value: [number, number, number, number], index: number): PropertyRow =>
      ({ kind: "margin", id: "margin", label: "Margin", value, onChange: onChange[index]! });
    const [merged] = mergePropertyRows([[margin([0.15, 1, 0, 0.5], 0)], [margin([0.15, 2, 0, 0.75], 1)], [margin([0.15, 1, 0, 0.5], 2)]],
      { batch: (apply) => apply() }) as Array<Extract<PropertyRow, { kind: "margin" }>>;
    expect(formatMarginValue(merged!.value, undefined, merged!.mixedSides)).toBe("0.15, \u2014, 0, \u2014");
    // What the field commits for "0.3, —, 0, —": Left on every item, each one's own Top and Bottom.
    const entry = parseMarginInput("0.3, \u2014, 0, \u2014")!;
    merged!.onItemValuesChange!(merged!.itemValues!.map((item) => applyMarginEntry(entry, item)));
    expect(onChange.map((change) => change.mock.lastCall)).toEqual([[[0.3, 1, 0, 0.5]], [[0.3, 2, 0, 0.75]], [[0.3, 1, 0, 0.5]]]);
  });

  it("keeps alignment rows of the same choices, mixed when unset rows inherit different values", () => {
    const options = [{ value: "left", label: "Left", glyph: "start" as const }, { value: "right", label: "Right", glyph: "end" as const }];
    const alignment = (value: string | null, inheritedValue: string, onChange = vi.fn()): PropertyRow =>
      ({ kind: "alignment", id: "align", label: "Align", axis: "horizontal", options, value, inheritedValue, onChange });
    const merge = (rows: PropertyRow[]) => mergePropertyRows(rows.map((row) => [row]), { batch: (apply) => apply() })[0];
    expect(merge([alignment(null, "left"), alignment(null, "left")])).toMatchObject({ mixed: false, value: null, inheritedValue: "left" });
    expect(merge([alignment(null, "left"), alignment(null, "right")])).toMatchObject({ mixed: true });
    expect(merge([alignment("left", "right"), alignment(null, "left")])).toMatchObject({ mixed: true });
    expect(mergePropertyRows([[alignment("left", "left")], [{ ...alignment("left", "left"), axis: "vertical" } as PropertyRow]], { batch: (apply) => apply() })).toEqual([]);
  });

  it("keeps anchor grids of the same points, mixed when they differ, and sets every item's point", () => {
    const options = [{ value: "topLeft", label: "Top Left" }, { value: "center", label: "Center" }];
    const grid = (value: string, onChange = vi.fn()): PropertyRow => ({ kind: "anchor-grid", id: "anchor", label: "Anchor", options, value, onChange });
    const onChange = [vi.fn(), vi.fn()];
    const [merged] = mergePropertyRows([[grid("center", onChange[0])], [grid("topLeft", onChange[1])]], { batch: (apply) => apply() });
    expect(merged).toMatchObject({ kind: "anchor-grid", mixed: true });
    if (merged?.kind !== "anchor-grid") throw new Error("expected an anchor grid");
    merged.onChange("topLeft");
    expect([onChange[0]!.mock.lastCall, onChange[1]!.mock.lastCall]).toEqual([["topLeft"], ["topLeft"]]);
    expect(mergePropertyRows([[grid("center")], [{ ...grid("center"), options: options.slice(1) } as PropertyRow]], { batch: (apply) => apply() })).toEqual([]);
  });

  it("reads a mixed fact as Mixed Values and returns one item's rows unchanged", () => {
    const [fact] = mergePropertyRows([
      [{ kind: "info", id: "keys", label: "Keys", value: "2" }],
      [{ kind: "info", id: "keys", label: "Keys", value: "3" }],
    ], { batch: (apply) => apply() });
    expect(fact!.value).toBe("Mixed Values");
    const single = [numberRow("a", 1)];
    expect(mergePropertyRows([single], { batch: (apply) => apply() })).toEqual(single);
  });

  it("follows while every item does, and Reset gives each item with its own value the one it follows", () => {
    const classRow = (value: number, defaultValue: number, onChange = vi.fn()): PropertyRow => ({ kind: "number", id: "mass", label: "Mass", value, defaultValue, inherits: true, onChange });
    const merge = (...rows: PropertyRow[]) => mergePropertyRows(rows.map((row) => [row]), { batch: (apply) => apply() })[0]!;
    // Two Classes with different values: mixed, and both follow.
    expect(merge(classRow(1, 1), classRow(3, 3))).toMatchObject({ mixed: true, inherits: true, overridden: false });
    const writes = [vi.fn(), vi.fn(), vi.fn()];
    const onReset = vi.fn();
    const own = merge(classRow(1, 1, writes[0]), classRow(5, 3, writes[1]), { ...classRow(3, 3, writes[2]), overridden: true, onReset } as PropertyRow);
    expect(own.overridden).toBe(true);
    own.onReset!();
    expect(writes.map((write) => write.mock.calls)).toEqual([[], [[3]], []]);
    expect(onReset).toHaveBeenCalledTimes(1);
    // Disabled (a size its layout sets), an item's own value is not reset alone, so not here either.
    expect(merge({ ...classRow(5, 3), disabled: true } as PropertyRow, classRow(5, 3)).onReset).toBeUndefined();
    // An item that follows nothing makes it a plain row.
    expect(merge(classRow(1, 1), { ...classRow(1, 1), inherits: undefined } as PropertyRow).inherits).toBeUndefined();
  });
});

describe("Mixed Values in numeric expressions", () => {
  it("stands for each item's own value", () => {
    expect(evaluateNumericExpression("Mixed Values+4", 2)).toBe(6);
    expect(evaluateNumericExpression("mixed values * 2", 3)).toBe(6);
    expect(evaluateNumericExpression("(Mixed Values-1)/2", 5)).toBe(2);
    expect(evaluateNumericExpression("Mixed Values", 7)).toBe(7);
    expect(evaluateNumericExpression("Mixed Valuez", 7)).toBeUndefined();
  });

  it("takes the short mixed mark a narrow field shows the same way", () => {
    expect(evaluateNumericExpression("—+1", 2)).toBe(3);
    expect(evaluateNumericExpression("—", 7)).toBe(7);
  });
});
