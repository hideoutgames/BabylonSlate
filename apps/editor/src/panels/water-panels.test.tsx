import { afterEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { DocumentEditStack, SetAssetDocumentCommand } from "@haptic/edit";
import { createDefaultWaterDefinition, normalizeWaterDefinition } from "@haptic/core";
import { AssetCreateProvider, AssetOpenProvider, type AssetCreateApi } from "@haptic/editor-kit";
import { WaterDetailsPanel } from "./water-panels";
import { whatEdits } from "../testing/try-every-command";

if (typeof window !== "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  Object.defineProperty(window, "PointerEvent", {
    configurable: true,
    writable: true,
    value: PointerEventPolyfill,
  });
}

/** Water Details over a real undo stack, as `applyAssetDocumentChange` drives it. */
const harness = vi.hoisted(() => ({
  content: {} as Record<string, unknown>,
  water: {} as Record<string, unknown>,
  apply: (next: Record<string, unknown>, mergeKey?: string): void => {
    void next;
    void mergeKey;
  },
}));

vi.mock("../context/play-context", () => ({ useOptionalPlay: () => null }));
vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "water:assets/Lake.water.hasset" }),
}));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [{ id: "water:assets/Lake.water.hasset", ref: { kind: "water", path: "assets/Lake.water.hasset", label: "Lake" }, content: harness.content }],
  assetRegistry: { list: () => [] },
  projectDocument: { settings: { render: { water: harness.water } } } as never,
  applyAssetDocumentChange: async (
    _id: string,
    next: Record<string, unknown>,
    mergeKey?: string,
  ) => {
    harness.apply(next, mergeKey);
    return true;
  },
})));

afterEach(() => {
  cleanup();
});

function renderWithHistory(definition: unknown = createDefaultWaterDefinition(), create?: AssetCreateApi, open?: (guid: string) => void) {
  const stack = new DocumentEditStack<Record<string, unknown>>({ maxEntries: 50, maxBytes: 10_000_000 });
  const initial = normalizeWaterDefinition(definition) as unknown as Record<string, unknown>;
  harness.content = initial;
  let rerender = () => {};
  harness.apply = (next, mergeKey) => {
    harness.content = stack.apply(
      harness.content,
      new SetAssetDocumentCommand(harness.content, next, mergeKey),
    ).doc;
    rerender();
  };
  function Host() {
    const [, setVersion] = useState(0);
    rerender = () => setVersion((version) => version + 1);
    return <WaterDetailsPanel {...({} as IDockviewPanelProps)} />;
  }
  render(create
    ? <AssetCreateProvider value={create}><AssetOpenProvider value={{ canOpen: () => true, openAsset: open ?? (() => {}) }}><Host /></AssetOpenProvider></AssetCreateProvider>
    : <Host />);
  return {
    initial,
    stack,
    read: () => normalizeWaterDefinition(harness.content),
    undo: () => {
      harness.content = stack.undo(harness.content)!.doc;
    },
  };
}

describe("WaterDetailsPanel", () => {
  it("records a Wave Height scrub as one undo step and keeps the earlier history", () => {
    const history = renderWithHistory();
    const before = normalizeWaterDefinition(history.initial);
    fireEvent.change(screen.getByTestId("property-water-opacity"), { target: { value: "0.5" } });
    history.stack.endGesture();

    const handle = screen.getByTestId("property-water-waveHeight-scrub");
    // Many small moves from 35 cm, so each one changes the value.
    fireEvent.pointerDown(handle, { clientX: 0 });
    for (let move = 1; move <= 40; move++) fireEvent.pointerMove(handle, { clientX: move / 10 });
    fireEvent.pointerUp(handle, { clientX: 4 });

    expect(history.read().waveHeight).toBeCloseTo(before.waveHeight + 4);
    expect(history.stack.undoDepth).toBe(2);
    history.undo();
    expect(history.read().waveHeight).toBe(before.waveHeight);
    expect(history.read().opacity).toBe(0.5);
    history.undo();
    expect(history.read().opacity).toBe(before.opacity);
  }, 30_000);

  it("edits the wind sea and swell lengths apart from their heights, over a puddle's ripples to an ocean's swell", () => {
    const history = renderWithHistory();
    for (const key of ["style", "waveModel", "choppiness", "rippleScale", "stylizedLook", "colorBands", "sparkles"]) expect(screen.queryByTestId(`property-water-${key}`), key).toBeNull();
    fireEvent.change(screen.getByTestId("property-water-swellLength"), { target: { value: "150000" } });
    fireEvent.change(screen.getByTestId("property-water-waveLength"), { target: { value: "30" } });
    // 1.5 km of swell over 30 cm ripples.
    expect(history.read()).toMatchObject({ swellLength: 150000, waveLength: 30, waveHeight: createDefaultWaterDefinition().waveHeight });
    fireEvent.click(screen.getByTestId("property-water-objectReflections"));
    expect(history.read().objectReflections).toBe(!createDefaultWaterDefinition().objectReflections);
  });

  it("says what a value left at its default draws under the project's Water Style", () => {
    harness.water = { style: "storm" };
    renderWithHistory({ ...createDefaultWaterDefinition(), roughness: 0.5 });
    const row = (key: string) => screen.getByTestId(`property-row-water-${key}`).textContent;
    expect(row("crestFoam")).toContain("Storm: ");
    // A typed value wins over the style's, which the row then leaves out.
    expect(row("roughness")).not.toContain("Storm");
    harness.water = {};
  });

  it.each([["brightDay", "realistic"]])("edits %s water as a Material of its shading", async (style, shading) => {
    harness.water = { style };
    const createAsset = vi.fn(async () => "sea-material");
    renderWithHistory(createDefaultWaterDefinition(), { canCreate: () => true, typeLabel: (type) => type, createAsset });
    fireEvent.click(screen.getByTestId("water-edit-as-material"));
    await waitFor(() => expect(createAsset).toHaveBeenCalledWith(expect.objectContaining({ waterMaterial: shading })));
    harness.water = {};
  });

  it("makes built-in water an editable Custom Material and opens it", async () => {
    const createAsset = vi.fn(async () => "sea-material"), openAsset = vi.fn();
    const history = renderWithHistory(createDefaultWaterDefinition(), { canCreate: (type) => type === "Material", typeLabel: (type) => type, createAsset }, openAsset);
    fireEvent.click(screen.getByTestId("water-edit-as-material"));
    await waitFor(() => expect(history.read().materialGuid).toBe("sea-material"));
    expect(createAsset).toHaveBeenCalledWith(expect.objectContaining({ type: "Material", name: "Lake Material", waterMaterial: "realistic" }));
    expect(openAsset).toHaveBeenCalledWith("sea-material");
    // A Water with a Custom Material edits that Material instead.
    expect(screen.queryByTestId("water-edit-as-material")).toBeNull();
  });

  it("records a color typed into the hex field as one undo step", () => {
    const history = renderWithHistory();
    // The color picker commits once on Done; the hex field applies each complete color as it is typed.
    const hex = screen.getByTestId("property-water-shallowColor-hex");
    for (const color of ["#102030", "#204060", "#306090"]) {
      fireEvent.change(hex, { target: { value: color } });
    }
    expect(history.stack.undoDepth).toBe(1);
    history.undo();
    expect(history.read().shallowColor).toEqual(
      normalizeWaterDefinition(history.initial).shallowColor,
    );
  });
});

it("takes no edit of a read-only Water", async () => {
  harness.content = createDefaultWaterDefinition() as unknown as Record<string, unknown>;
  const apply = vi.fn(), createAsset = vi.fn(async () => null);
  harness.apply = apply;
  const { readOnly, unreached } = await whatEdits(() => (
    <AssetCreateProvider value={{ canCreate: () => true, typeLabel: (type: string) => type, createAsset } as unknown as AssetCreateApi}><WaterDetailsPanel {...({} as IDockviewPanelProps)} /></AssetCreateProvider>
  ), () => apply.mock.calls.length + createAsset.mock.calls.length, ["field: Wave Height", "field: Foam Width", "Object Reflections", "Edit as Material"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
