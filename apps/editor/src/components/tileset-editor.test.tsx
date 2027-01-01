import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState } from "react";
import {
  createDefaultTilesetPayload,
  ensureTilesetTiles,
  normalizeTilesetPayload,
} from "@haptic/assets";
import { DocumentEditStack, SetAssetDocumentCommand } from "@haptic/edit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { tapAtlasTile } from "@haptic/editor-kit/test-support/atlas-tile-grid";
import { TilesetEditingProvider } from "../context/tileset-editing-context";
import { TilesetAutotiles } from "./tileset-autotiles-window";
import { TilesetEditor, TilesetPreview } from "./tileset-editor";
import { whatEdits } from "../testing/try-every-command";

if (
  typeof window !== "undefined" &&
  typeof window.PointerEvent === "undefined"
) {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const readAssetChunk = vi.hoisted(() =>
  vi.fn(async () => new Uint8Array([137, 80, 78, 71])),
);
const dock = vi.hoisted(() => ({
  activateDockPanel: vi.fn(),
}));

vi.mock("../context/document-context", async () => {
  const assets = [
    {
      header: { guid: "tex-1", name: "GroundAtlas", type: "Texture" },
      path: "assets/GroundAtlas.texture.hasset",
    },
  ];
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
    assetRegistry: {
      getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
      list: () => assets,
    },
    readAssetChunk,
    projectDocument: {
      settings: { twoD: { sortingLayers: ["Default", "Foreground"] } },
    },
    activateDockPanel: dock.activateDockPanel,
  }));
});

afterEach(() => {
  cleanup();
  readAssetChunk.mockClear();
  dock.activateDockPanel.mockClear();
});

function twoTilePayload(overrides: Record<string, unknown> = {}) {
  return {
    ...createDefaultTilesetPayload(),
    atlasWidth: 32,
    atlasHeight: 16,
    tileWidth: 16,
    tileHeight: 16,
    ...overrides,
  };
}

function TilesetHarness({
  initial,
  onChange,
}: {
  initial: Record<string, unknown>;
  onChange: (next: Record<string, unknown>) => void;
}) {
  const [payload, setPayload] = useState(initial);
  const commit = (next: Record<string, unknown>) => {
    setPayload(next);
    onChange(next);
  };
  return (
    <TilesetEditingProvider>
      <TilesetPreview payload={payload} onChange={commit} />
      <TilesetEditor payload={payload} onChange={commit} />
    </TilesetEditingProvider>
  );
}

describe("TilesetEditor", () => {
  it("identifies a missing tileset texture without a loading dead end", () => {
    render(<TilesetPreview payload={twoTilePayload({ textureGuid: "missing" })} />);
    expect(screen.getByText("Missing Texture")).toBeTruthy();
    expect(screen.queryByText(/Loading texture/i)).toBeNull();
  });

  it("assigns a Texture from the empty Preview", async () => {
    const onChange = vi.fn();
    render(<TilesetPreview payload={twoTilePayload()} onChange={onChange} />);
    expect(screen.getByText("No Texture")).toBeTruthy();
    fireEvent.click(screen.getByTestId("tileset-preview-pick-texture"));
    fireEvent.click(await screen.findByTestId("search-item-tex-1"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ textureGuid: "tex-1" }),
    );
  });

  describe("tile size", () => {
    const full = [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }];
    /** Four 16 px tiles, all with collision, the last one a piece of an autotile. */
    const authored = () => ensureTilesetTiles(normalizeTilesetPayload(twoTilePayload({
      atlasWidth: 64,
      terrains: [{ id: "grass", name: "Grass", style: "blob" }],
      tiles: [1, 2, 3, 4].map((id) => ({ id, collision: full, flags: 0, animation: [], ...(id === 4 ? { terrain: { id: "grass", mask: 0 } } : {}) })),
    }))) as unknown as Record<string, unknown>;
    /** The Inspector over the editor's own history. */
    function open(initial: Record<string, unknown>) {
      const stack = new DocumentEditStack<Record<string, unknown>>({ maxEntries: 10, maxBytes: 1_000_000 });
      let doc = initial;
      const edits: Record<string, unknown>[] = [];
      const element = () => <TilesetEditor payload={doc} onChange={(next, mergeKey) => {
        edits.push(next);
        doc = stack.apply(doc, new SetAssetDocumentCommand(doc, next, mergeKey)).doc;
        view.rerender(element());
      }} />;
      const view = render(element());
      const field = (axis: "Width" | "Height") => screen.getByTestId(`property-tile${axis}`) as HTMLInputElement;
      return {
        edits,
        field,
        doc: () => doc,
        depth: () => stack.undoDepth,
        undo: () => act(() => { doc = stack.undo(doc)!.doc; view.rerender(element()); }),
        /** Types digit by digit over what the field held; every step must show exactly what was typed. */
        type: (axis: "Width" | "Height", ...steps: string[]) => {
          act(() => field(axis).focus());
          for (const value of steps) {
            fireEvent.change(field(axis), { target: { value } });
            expect(field(axis).value).toBe(value);
          }
        },
      };
    }

    it("applies once, when the field is finished: no number on the way recuts the sheet or is rewritten", () => {
      const editor = open(authored());
      const before = editor.doc();
      // Each of these was applied before: 6 px and 0 px (put back to 16) on the way, and 640 px left one tile of the four.
      editor.type("Width", "", "0", "6", "64", "640", "64", "6", "", "3", "32");
      expect(editor.edits).toEqual([]);
      fireEvent.keyDown(editor.field("Width"), { key: "Enter" });
      expect(editor.edits).toHaveLength(1);
      expect(editor.doc()).toMatchObject({ tileWidth: 32, tileHeight: 16, tiles: [{ id: 1, collision: full }, { id: 2, collision: full }] });
      // Leaving the field applies the other side the same way, as its own step.
      editor.type("Height", "8");
      expect(editor.edits).toHaveLength(1);
      act(() => editor.field("Height").blur());
      expect(editor.doc()).toMatchObject({ tileWidth: 32, tileHeight: 8 });
      expect(editor.depth()).toBe(2);
      // One Undo each, which puts back the collision and the autotile's tile that no longer fitted.
      editor.undo();
      editor.undo();
      expect(editor.doc()).toEqual(before);
      expect(editor.field("Width").value).toBe("16");
    });

    it("changes nothing on Escape, or when the field is left as it was", () => {
      const editor = open(authored());
      editor.type("Width", "3", "32");
      fireEvent.keyDown(editor.field("Width"), { key: "Escape" });
      expect(editor.field("Width").value).toBe("16");
      editor.type("Width", "1", "16");
      act(() => editor.field("Width").blur());
      expect(editor.edits).toEqual([]);
      expect(screen.queryByRole("button", { name: /Tile Size/ })).toBeNull();
    });

    it("puts back the size from before when the new one is no size, or would cut the sheet into millions of tiles", () => {
      const editor = open(ensureTilesetTiles(normalizeTilesetPayload(twoTilePayload({ atlasWidth: 2048, atlasHeight: 2048 }))) as unknown as Record<string, unknown>);
      for (const [typed, message] of [["0", "A tile is at least 1 pixel wide."], ["-4", "A tile is at least 1 pixel wide."], ["", "Invalid expression."]] as const) {
        editor.type("Width", typed);
        act(() => editor.field("Width").blur());
        expect(editor.field("Width").value, typed).toBe("16");
        expect(screen.getByText(new RegExp(message)).textContent, typed).toContain("Restored the previous value.");
      }
      expect(editor.edits).toEqual([]);
      // 2048 × 128 tiles are the most a sheet may have.
      editor.type("Width", "1");
      act(() => editor.field("Width").blur());
      expect(editor.doc()).toMatchObject({ tileWidth: 1, tileHeight: 16 });
      editor.type("Height", "8");
      act(() => editor.field("Height").blur());
      expect(editor.doc()).toMatchObject({ tileWidth: 1, tileHeight: 16 });
      expect(screen.getByText(/more than 262,144 tiles/)).toBeTruthy();
    });
  });

  it("authors per-tile collision, flags, and animation", async () => {
    const payload = twoTilePayload();
    const onChange = vi.fn();
    render(
      <TilesetEditor
        payload={payload as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("tileset-editor")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-flags-bit-0"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        tiles: expect.arrayContaining([
          expect.objectContaining({ id: 1, flags: 1 }),
        ]),
      }),
    );
    fireEvent.change(screen.getByTestId("property-animation"), {
      target: { value: "1, 2" },
    });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        tiles: expect.arrayContaining([
          expect.objectContaining({ id: 1, animation: [1, 2] }),
        ]),
      }),
    );
    expect(screen.queryByText(/not in this Tileset/)).toBeNull();
    // Collision is a shape list: add a Light Only polygon to the selected tile.
    expect(screen.getByTestId("tileset-collision-shapes-empty").textContent).toBe("No Collision");
    fireEvent.click(screen.getByTestId("tileset-collision-shapes-add"));
    fireEvent.click(await screen.findByTestId("tileset-collision-shapes-add-polygon"));
    const added = onChange.mock.lastCall![0].tiles.find((tile: { id: number }) => tile.id === 1);
    expect(added.collision).toEqual([{ kind: "polygon", points: [{ x: 0.5, y: 0.25 }, { x: 0.75, y: 0.75 }, { x: 0.25, y: 0.75 }], blocks: "physicsAndLight" }]);
    expect((screen.getByTestId("property-animationFrameDurationMs") as HTMLInputElement).value).toBe("100 ms");
    fireEvent.change(screen.getByTestId("property-animationFrameDurationMs"), { target: { value: "250" } });
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({
      tiles: expect.arrayContaining([expect.objectContaining({ id: 1, animationFrameDurationMs: 250 })]),
    }), expect.any(String));
  });

  it("counts the autotiles and opens the Autotiles window from Edit Autotiles", () => {
    const { rerender } = render(
      <TilesetEditor payload={twoTilePayload()} onChange={() => {}} />,
    );
    expect(screen.getByTestId("tileset-autotiles-count").textContent).toBe("No Autotiles");
    fireEvent.click(screen.getByTestId("tileset-edit-autotiles"));
    // It opens a closed window too.
    expect(dock.activateDockPanel).toHaveBeenCalledExactlyOnceWith("tileset-autotiles");

    rerender(
      <TilesetEditor
        payload={twoTilePayload({
          terrains: [{ id: "grass", name: "Grass", style: "blob" }, { id: "ledge", name: "Ledge", style: "sides" }],
          tiles: [{ id: 1, collision: [], flags: 0, animation: [], terrain: { id: "grass", mask: 0 } }],
        })}
        onChange={() => {}}
      />,
    );
    expect(screen.getByTestId("tileset-autotiles-count").textContent).toBe("2 Autotiles");
    // The selected tile still names its autotile.
    expect(screen.getByTestId("tileset-selected-terrain").textContent).toBe("Grass");
    fireEvent.click(screen.getByTestId("tileset-edit-autotiles"));
    expect(dock.activateDockPanel).toHaveBeenCalledTimes(2);
  });

  it("keeps atlas size fields read-only", () => {
    render(
      <TilesetEditor
        payload={twoTilePayload() as unknown as Record<string, unknown>}
        onChange={() => {}}
      />,
    );
    expect(
      (screen.getByTestId("property-atlasWidth") as HTMLInputElement).disabled,
    ).toBe(true);
    expect(
      (screen.getByTestId("property-atlasHeight") as HTMLInputElement).disabled,
    ).toBe(true);
  });

  it.each(["margin", "spacing"])("keeps every tile's settings when a typed %s is cancelled", (row) => {
    const onChange = vi.fn();
    render(<TilesetHarness initial={twoTilePayload()} onChange={onChange} />);
    const input = screen.getByTestId(`property-${row}`);
    // A 32 px atlas has room for one 16 px tile fewer with any margin or spacing.
    fireEvent.change(input, { target: { value: "4" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it.each(["margin", "spacing"])("writes a typed %s as whole pixels and never below zero", (row) => {
    const onChange = vi.fn();
    render(<TilesetHarness initial={twoTilePayload()} onChange={onChange} />);
    const input = screen.getByTestId(`property-${row}`);
    for (const [typed, stored] of [["3.7", 3], ["-3", 0]] as const) {
      fireEvent.change(input, { target: { value: typed } });
      fireEvent.blur(input);
      expect(onChange.mock.lastCall![0]).toMatchObject({ [row]: stored });
    }
  });
});

describe("TilesetPreview", () => {
  it("drags a rectangular selection and edits all selected tiles together", () => {
    const onChange = vi.fn();
    render(
      <TilesetHarness
        initial={twoTilePayload({ atlasWidth: 48, atlasHeight: 32 })}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("tileset-tool-select"));
    const surface = screen.getByTestId("tileset-preview-surface");
    screen.getByTestId("tileset-preview-image").getBoundingClientRect = () =>
      ({ left: 0, top: 0, width: 96, height: 64 }) as DOMRect;
    act(() => {
      dispatchPointerEvent(surface, "pointerdown", {
        pointerId: 1,
        clientX: 4,
        clientY: 4,
      });
      dispatchPointerEvent(surface, "pointermove", {
        pointerId: 1,
        clientX: 52,
        clientY: 52,
      });
      dispatchPointerEvent(surface, "pointerup", {
        pointerId: 1,
        clientX: 52,
        clientY: 52,
      });
    });
    // The click a drag leaves on the focus cell does not replace the selection.
    fireEvent.click(screen.getByTestId("tileset-preview-cell-1"));
    expect(screen.getByTestId("tileset-selected-label").textContent).toBe("4 Tiles");
    expect(screen.getByTestId("tileset-preview-cell-1").getAttribute("aria-pressed")).toBe("true");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("tileset-collision-full"));
    fireEvent.click(screen.getByTestId("property-flags-bit-0"));
    fireEvent.change(screen.getByTestId("property-animation"), {
      target: { value: "1, 2" },
    });
    const tiles = onChange.mock.lastCall![0].tiles as Array<{
      id: number;
      collision: unknown[];
      flags: number;
      animation: number[];
    }>;
    expect(
      tiles.filter((tile) => tile.collision.length === 1).map((tile) => tile.id),
    ).toEqual([1, 2, 4, 5]);
    expect(
      tiles.filter((tile) => tile.flags === 1).map((tile) => tile.id),
    ).toEqual([1, 2, 4, 5]);
    expect(
      tiles
        .filter((tile) => tile.animation.length === 2)
        .map((tile) => tile.id),
    ).toEqual([1, 2, 4, 5]);
  });

  it("writes a collision drag to every selected tile as it ends, and nothing to any when it is cancelled", () => {
    const onChange = vi.fn();
    const box = { kind: "box", x: 0.25, y: 0.25, width: 0.5, height: 0.5, blocks: "physics" };
    const circle = { kind: "circle", x: 0.5, y: 0.5, radius: 0.25, blocks: "light" };
    render(<TilesetHarness initial={twoTilePayload({ tiles: [{ id: 1, collision: [box] }, { id: 2, collision: [circle] }] })} onChange={onChange} />);
    fireEvent.click(screen.getByTestId("tileset-tool-select"));
    const surface = screen.getByTestId("tileset-preview-surface");
    screen.getByTestId("tileset-preview-image").getBoundingClientRect = () => ({ left: 0, top: 0, width: 64, height: 32 }) as DOMRect;
    act(() => {
      dispatchPointerEvent(surface, "pointerdown", { clientX: 4, clientY: 4 });
      dispatchPointerEvent(surface, "pointermove", { clientX: 52, clientY: 20 });
      dispatchPointerEvent(surface, "pointerup", { clientX: 52, clientY: 20 });
    });
    expect(screen.getByTestId("tileset-selected-label").textContent).toBe("2 Tiles");
    const drag = (end: "pointerup" | "pointercancel") => act(() => {
      const overlay = screen.getByTestId("tileset-collision");
      overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
      dispatchPointerEvent(screen.getByTestId("tileset-collision-shape-0"), "pointerdown", { clientX: 50, clientY: 50 });
      dispatchPointerEvent(overlay, "pointermove", { clientX: 75, clientY: 50 });
      dispatchPointerEvent(overlay, end, { clientX: 75, clientY: 50 });
    });
    drag("pointercancel");
    expect(onChange).not.toHaveBeenCalled();
    drag("pointerup");
    expect(onChange).toHaveBeenCalledTimes(1);
    const tiles = onChange.mock.lastCall![0].tiles as Array<{ collision: Array<{ kind: string; x: number }> }>;
    expect(tiles.map((tile) => tile.collision.map(({ kind, x }) => [kind, x]))).toEqual([[["box", 0.5]], [["box", 0.5]]]);
  });

  it("shows no tile where the Tileset has no Texture, and the tile's flat colour until its Texture loads", () => {
    const view = render(<TilesetHarness initial={twoTilePayload()} onChange={() => {}} />);
    expect(screen.getByTestId("tileset-selected-swatch").childElementCount).toBe(0);
    expect(screen.getByTestId("tileset-collision-swatch").childElementCount).toBe(0);
    view.unmount();
    render(<TilesetHarness initial={twoTilePayload({ textureGuid: "sheet" })} onChange={() => {}} />);
    expect(screen.getByTestId("tileset-selected-swatch").childElementCount).toBe(1);
  });

  it("keeps Animation Frames that name tiles the sheet does not have, and says which", () => {
    render(<TilesetHarness initial={twoTilePayload()} onChange={() => {}} />);
    const animate = (value: string) => fireEvent.change(screen.getByTestId("property-animation"), { target: { value } });
    animate("2, 3");
    expect(screen.getByText("Tile 3 is not in this Tileset.")).toBeTruthy();
    animate("2, 3, 99, 3");
    expect((screen.getByTestId("property-animation") as HTMLInputElement).value).toBe("2, 3, 99, 3");
    expect(screen.getByText("Tiles 3, 99 are not in this Tileset.")).toBeTruthy();
    animate("1, 2");
    expect(screen.queryByText(/not in this Tileset/)).toBeNull();
  });

  it("selects either tile of a 32×16 sheet and moves the focus cell to it", () => {
    render(
      <TilesetEditingProvider>
        <TilesetPreview
          payload={twoTilePayload() as unknown as Record<string, unknown>}
        />
      </TilesetEditingProvider>,
    );
    expect(screen.getByTestId("tileset-preview-cell-1").getAttribute("aria-pressed")).toBe("true");
    tapAtlasTile("tileset-preview", 2);
    expect(screen.queryByTestId("tileset-preview-cell-1")).toBeNull();
    expect(screen.getByTestId("tileset-preview-cell-2").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps a Frame Duration on the tile it was typed for when a finger taps another tile", async () => {
    const onChange = vi.fn();
    render(<TilesetHarness initial={twoTilePayload({ textureGuid: "tex-1" })} onChange={onChange} />);
    await waitFor(() => expect(screen.getByTestId("tileset-preview").querySelector("img")).not.toBeNull());
    const duration = screen.getByLabelText<HTMLInputElement>("Frame Duration");
    act(() => duration.focus());
    fireEvent.change(duration, { target: { value: "250" } });
    tapAtlasTile("tileset-preview", 2);
    // A finger moves focus only once it has lifted.
    act(() => duration.blur());
    // 100 is the second tile's own, the default.
    expect(normalizeTilesetPayload(onChange.mock.lastCall![0]).tiles.map((tile) => tile.animationFrameDurationMs)).toEqual([250, 100]);
  });

  it("defaults to Move and pans the atlas with one finger", async () => {
    HTMLElement.prototype.setPointerCapture = () => {};
    render(
      <TilesetEditingProvider>
        <TilesetPreview
          payload={twoTilePayload() as unknown as Record<string, unknown>}
        />
      </TilesetEditingProvider>,
    );
    // Autotiles are edited in their own window: the Preview offers only Move and Select.
    expect(
      within(screen.getByTestId("tileset-preview-tools"))
        .getAllByRole("button")
        .map((tool) => tool.textContent),
    ).toEqual(["Move", "Select"]);
    const surface = screen.getByTestId("tileset-preview-surface");
    expect(surface.getAttribute("data-tool")).toBe("move");
    surface.getBoundingClientRect = () =>
      ({
        x: 0,
        y: 0,
        left: 0,
        top: 0,
        right: 256,
        bottom: 256,
        width: 256,
        height: 256,
        toJSON: () => {},
      }) as DOMRect;
    dispatchPointerEvent(surface, "pointerdown", {
      pointerId: 1,
      clientX: 40,
      clientY: 40,
    });
    dispatchPointerEvent(surface, "pointermove", {
      pointerId: 1,
      clientX: 80,
      clientY: 40,
    });
    await waitFor(() => {
      expect(Number(surface.getAttribute("data-pan-x") ?? "0")).toBe(40);
    });
  });

  it("writes Full collision on the tile selected in the preview", () => {
    const onChange = vi.fn();
    render(
      <TilesetHarness
        initial={twoTilePayload() as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    tapAtlasTile("tileset-preview", 2);
    expect(screen.getByTestId("tileset-selected-label").textContent).toContain(
      "2",
    );
    fireEvent.click(screen.getByTestId("tileset-collision-full"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        tiles: expect.arrayContaining([
          expect.objectContaining({ id: 2, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }),
        ]),
      }),
    );
  });

  it("stamps the current collision onto other cells in Paint Collision mode", () => {
    const onChange = vi.fn();
    render(
      <TilesetHarness
        initial={twoTilePayload() as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    tapAtlasTile("tileset-preview", 1);
    fireEvent.click(screen.getByTestId("tileset-collision-full"));
    fireEvent.click(screen.getByTestId("tileset-paint-collision"));
    tapAtlasTile("tileset-preview", 2);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        tiles: expect.arrayContaining([
          expect.objectContaining({ id: 2, collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }] }),
        ]),
      }),
    );
  });

  it("assigns autotile pieces in the Autotiles window without painting collision", () => {
    const onChange = vi.fn();
    function Harness() {
      const [payload, setPayload] = useState<Record<string, unknown>>(
        twoTilePayload({ atlasWidth: 48, terrains: [{ id: "ground", name: "Ground", style: "sides" }] }),
      );
      const commit = (next: Record<string, unknown>) => {
        setPayload(next);
        onChange(next);
      };
      return (
        <TilesetEditingProvider>
          <TilesetPreview payload={payload} onChange={commit} />
          <TilesetAutotiles payload={payload} onChange={commit} />
        </TilesetEditingProvider>
      );
    }
    render(<Harness />);
    tapAtlasTile("tileset-preview", 1);
    fireEvent.click(screen.getByTestId("tileset-collision-full"));
    fireEvent.click(screen.getByTestId("tileset-paint-collision"));
    onChange.mockClear();
    tapAtlasTile("tileset-autotiles-sheet", 3);
    expect(onChange).toHaveBeenCalledTimes(1);
    const tile = normalizeTilesetPayload(onChange.mock.lastCall![0]).tiles.find((entry) => entry.id === 3);
    expect(tile).toMatchObject({ collision: [], terrain: { id: "ground" } });
  });

  it("derives atlas size from the assigned texture", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:atlas");
    const revokeObjectURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {});
    const onChange = vi.fn();
    render(
      <TilesetEditingProvider>
        <TilesetPreview
          payload={
            twoTilePayload({ textureGuid: "tex-1" }) as unknown as Record<
              string,
              unknown
            >
          }
          onChange={onChange}
        />
      </TilesetEditingProvider>,
    );
    const img = await waitFor(() => {
      const found = document.querySelector("img");
      expect(found).toBeTruthy();
      return found as HTMLImageElement;
    });
    Object.defineProperty(img, "naturalWidth", { value: 64 });
    Object.defineProperty(img, "naturalHeight", { value: 32 });
    fireEvent.load(img);
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        atlasWidth: 64,
        atlasHeight: 32,
        tiles: expect.arrayContaining([
          expect.objectContaining({ id: 1 }),
          expect.objectContaining({ id: 8 }),
        ]),
      }),
    );
    createObjectURL.mockRestore();
    revokeObjectURL.mockRestore();
  });
});

it("takes no edit of a read-only Tileset in its Preview, with and without a texture", async () => {
  const onChange = vi.fn();
  const { readOnly, unreached } = await whatEdits(() => <>
    <TilesetEditingProvider><TilesetPreview payload={twoTilePayload({ textureGuid: "tex-1" })} onChange={onChange} /></TilesetEditingProvider>
    <TilesetEditingProvider><TilesetPreview payload={twoTilePayload()} onChange={onChange} /></TilesetEditingProvider>
  </>, () => onChange.mock.calls.length, ["Full", "Tile 1", "choice: NoneClear reference"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
