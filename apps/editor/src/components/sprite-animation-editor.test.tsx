import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { AssetOpenProvider } from "@haptic/editor-kit";
import { tapAtlasTile } from "@haptic/editor-kit/test-support/atlas-tile-grid";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import {
  AssetRegistry,
  createDefaultSpriteAnimationPayload,
  projectContentRoot,
} from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import type { OpenDocument } from "../services/document-service";
import {
  SpriteAnimationDetails,
  SpriteAnimationDetailsPanel,
  SpriteAnimationPreview,
  SpriteAnimationPreviewPanel,
} from "./sprite-animation-editor";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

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

function pngIhdr(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(24);
  bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  bytes.set([0, 0, 0, 13], 8);
  bytes.set([0x49, 0x48, 0x44, 0x52], 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

const readAssetChunk = vi.fn(async () => pngIhdr(200, 100));
const heroSprite = {
  textureGuid: "tex-2",
  pivot: { x: 0.5, y: 1 },
  collision: [{ kind: "box", x: 0.25, y: 0.5, width: 0.5, height: 0.5, blocks: "light" }],
};
const loadAssetDocument = vi.fn(async (_kind: string, path: string) => (path.includes("Hero.sprite") ? heroSprite : null));
let assetRegistry: AssetRegistry;
const openDocuments: OpenDocument[] = [];

beforeAll(async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("animation-preview.hproject");
  assetRegistry = new AssetRegistry(storage);
  await assetRegistry.mountRoot(projectContentRoot());
  for (const asset of [
    { guid: "tex-1", name: "HeroAtlas", type: "Texture", payload: {} },
    { guid: "tex-2", name: "HeroRun", type: "Texture", payload: { width: 48, height: 64 } },
    { guid: "tex-sheet", name: "RunSheet", type: "Texture", payload: { width: 64, height: 32 } },
    { guid: "sprite-1", name: "Hero", type: "Sprite", payload: {} },
    { guid: "mesh-1", name: "Cube", type: "Mesh", payload: {} },
  ]) {
    await assetRegistry.createAsset(
      "project",
      `${asset.name}.${asset.type.toLowerCase()}.hasset`,
      { ...asset, version: 1, dependencies: [], chunks: [] },
    );
  }
});

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry,
  openDocuments,
  readAssetChunk,
  loadAssetDocument,
})));

/** Playback's clock and animation frames under the test's control: each call advances the time and runs one frame. */
function stubPlaybackClock() {
  let now = 0;
  const raf = new Map<number, FrameRequestCallback>();
  let nextId = 1;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = nextId++;
    raf.set(id, callback);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { raf.delete(id); });
  return (advanceMs: number) => act(() => {
    now += advanceMs;
    const queued = [...raf.values()];
    raf.clear();
    for (const callback of queued) callback(now);
  });
}

afterEach(() => {
  cleanup();
  readAssetChunk.mockClear();
  loadAssetDocument.mockClear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("SpriteAnimation editor", () => {
  it("identifies a missing frame texture without a loading dead end", () => {
    const payload = createDefaultSpriteAnimationPayload();
    payload.frames[0]!.textureGuid = "missing";
    render(<SpriteAnimationPreview payload={payload as unknown as Record<string, unknown>} />);
    expect(screen.getByText("Missing Texture")).toBeTruthy();
    expect(screen.queryByText(/Loading texture/i)).toBeNull();
  });
  it("lets the author pick a Texture or a Sprite for the current frame", async () => {
    const payload = createDefaultSpriteAnimationPayload();
    const onChange = vi.fn();
    render(
      <SpriteAnimationDetails
        payload={payload as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("sprite-animation-editor")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-image"));
    expect(await screen.findByTestId("search-item-tex-1")).toBeTruthy();
    expect(screen.getByTestId("search-item-sprite-1")).toBeTruthy();
    expect(screen.queryByTestId("search-item-mesh-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-tex-1"));
    const texture = onChange.mock.calls.at(-1)?.[0] as { frames: Array<Record<string, unknown>> };
    expect(texture.frames[0]).toMatchObject({ textureGuid: "tex-1" });
    expect(texture.frames[0]?.spriteGuid).toBeUndefined();
    fireEvent.click(screen.getByTestId("property-image"));
    fireEvent.click(await screen.findByTestId("search-item-sprite-1"));
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ frames: [expect.objectContaining({ spriteGuid: "sprite-1", textureGuid: "" })] }),
    );
  });

  it("shows a Sprite frame's pivot and collision from the Sprite, read-only, with Open Sprite", async () => {
    const payload = createDefaultSpriteAnimationPayload();
    payload.frames[0] = { ...payload.frames[0]!, spriteGuid: "sprite-1" };
    const openAsset = vi.fn();
    render(
      <AssetOpenProvider value={{ canOpen: () => true, openAsset }}>
        <SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={vi.fn()} />
        <SpriteAnimationPreview payload={payload as unknown as Record<string, unknown>} onChange={vi.fn()} />
      </AssetOpenProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("sprite-pivot-marker").style.top).toBe("100%"));
    expect(loadAssetDocument).toHaveBeenCalledWith("sprite", "assets/Hero.sprite.hasset");
    expect(screen.getByTestId("property-image").textContent).toContain("Hero");
    expect(screen.getByText("Pivot and Collision come from the Sprite.")).toBeTruthy();
    const inputs = [...screen.getByTestId("property-row-pivot").querySelectorAll("input")];
    expect(inputs.length).toBeGreaterThan(0);
    expect(inputs.every((input) => input.disabled)).toBe(true);
    // The shape list shows the Sprite's shapes with no Add Shape or Delete.
    const list = screen.getByTestId("sprite-animation-collision-shapes");
    expect(list.getAttribute("data-read-only")).toBe("true");
    expect(screen.getByTestId("sprite-animation-collision-shapes-row-0-blocks").textContent).toBe("Light Only");
    expect(screen.queryByTestId("sprite-animation-collision-shapes-add")).toBeNull();
    expect(screen.queryByTestId("sprite-animation-collision-shapes-row-0-delete")).toBeNull();
    // The overlay draws the Sprite's box, read-only, with no handles to drag.
    const overlay = screen.getByTestId("sprite-animation-collision");
    expect(overlay.getAttribute("data-read-only")).toBe("true");
    const shape = screen.getByTestId("sprite-animation-collision-shape-0");
    expect(shape.getAttribute("x")).toBe("0.25");
    expect(shape.getAttribute("data-blocks")).toBe("light");
    fireEvent.click(screen.getByTestId("sprite-animation-collision-shapes-row-0"));
    expect(screen.queryByTestId("sprite-animation-collision-handle-se")).toBeNull();
    // The preview box takes the Sprite Texture's 48 x 64 shape.
    expect(screen.getByTestId("sprite-animation-image-box").style.width).toBe("75%");
    fireEvent.click(screen.getByTestId("sprite-animation-open-sprite"));
    expect(openAsset).toHaveBeenCalledWith("sprite-1");
  });

  it("switches to a sheet, keeps each frame as a cell and fills the frames with every cell", async () => {
    const payload = {
      ...createDefaultSpriteAnimationPayload(),
      frames: [
        { ...createDefaultSpriteAnimationPayload().frames[0]!, textureGuid: "tex-sheet" },
        { ...createDefaultSpriteAnimationPayload().frames[0]!, textureGuid: "tex-sheet" },
      ],
    };
    const onChange = vi.fn();
    const view = render(
      <SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={onChange} />,
    );
    fireEvent.click(screen.getByTestId("property-source"));
    const option = await screen.findByRole("option", { name: "Sheet" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    const sheet = onChange.mock.calls.at(-1)?.[0] as Record<string, unknown> & { frames: Array<{ cell?: number }> };
    expect(sheet).toMatchObject({ source: "sheet", sheet: { textureGuid: "tex-sheet", cellWidth: 32, cellHeight: 32 } });
    expect(sheet.frames.map((frame) => frame.cell)).toEqual([1, 2]);
    view.rerender(<SpriteAnimationDetails payload={{ ...sheet, sheet: { ...(sheet.sheet as object), cellWidth: 16 } }} onChange={onChange} />);
    // A 64 x 32 Texture holds four 16 x 32 cells.
    expect(screen.getByTestId("sprite-animation-cell-count").textContent).toBe("4 Cells");
    expect(screen.getByTestId("property-cell")).toBeTruthy();
    fireEvent.click(screen.getByTestId("sprite-animation-use-all-cells"));
    const filled = onChange.mock.calls.at(-1)?.[0] as { frames: Array<{ cell?: number }> };
    expect(filled.frames.map((frame) => frame.cell)).toEqual([1, 2, 3, 4]);
  });

  it("crops the preview to the frame's sheet cell and sets a cell from the Sheet view", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sheet");
    const payload = {
      ...createDefaultSpriteAnimationPayload(),
      source: "sheet",
      sheet: { textureGuid: "tex-sheet", cellWidth: 16, cellHeight: 16, margin: 0, spacing: 0 },
      frames: [{ ...createDefaultSpriteAnimationPayload().frames[0]!, cell: 6 }],
    };
    const onChange = vi.fn();
    render(<SpriteAnimationPreview payload={payload as unknown as Record<string, unknown>} onChange={onChange} />);
    const box = screen.getByTestId("sprite-animation-image-box");
    await waitFor(() => expect(box.querySelector("img")).toBeTruthy());
    // Cell 6 of a 4 x 2 grid is the second cell of the second row.
    const image = box.querySelector("img")!;
    expect(image.style.left).toBe("-100%");
    expect(image.style.top).toBe("-100%");
    expect(image.style.width).toBe("400%");
    expect(image.style.height).toBe("200%");
    fireEvent.click(screen.getByTestId("sprite-animation-view-sheet"));
    expect(screen.getByTestId("sprite-animation-sheet-cell-6").getAttribute("data-selected")).toBe("true");
    tapAtlasTile("sprite-animation-sheet", 3);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ frames: [expect.objectContaining({ cell: 3 })] }));
  });

  it("rings the selected frame's cell on the sheet, dots the others and shows a cell the sheet lacks blank", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:sheet");
    const frame = createDefaultSpriteAnimationPayload().frames[0]!;
    // A 4 x 2 grid has 8 cells.
    const payload = (cells: number[]) => ({
      ...createDefaultSpriteAnimationPayload(),
      source: "sheet",
      sheet: { textureGuid: "tex-sheet", cellWidth: 16, cellHeight: 16, margin: 0, spacing: 0 },
      frames: cells.map((cell) => ({ ...frame, cell })),
    }) as unknown as Record<string, unknown>;
    const view = render(<SpriteAnimationPreview payload={payload([6, 2, 9])} onChange={() => {}} />);
    await waitFor(() => expect(screen.getByTestId("sprite-animation-image-box").querySelector("img")).toBeTruthy());
    fireEvent.click(screen.getByTestId("sprite-animation-view-sheet"));
    expect(screen.getByTestId("sprite-animation-sheet-cell-6").getAttribute("data-selected")).toBe("true");
    expect(screen.getByTestId("sprite-animation-sheet-canvas").getAttribute("data-dot-tiles")).toBe("2,9");

    view.rerender(<SpriteAnimationPreview payload={payload([9])} onChange={() => {}} />);
    expect(screen.getByTestId("sprite-animation-sheet").querySelector("[data-selected=true]")).toBeNull();
    fireEvent.click(screen.getByTestId("sprite-animation-view-frame"));
    expect(screen.getByTestId("sprite-animation-image-box").querySelector("img")).toBeNull();
    expect(screen.getByTestId("sprite-animation-frame-0").querySelector("img")).toBeNull();
    expect(screen.queryByText(/No Texture/)).toBeNull();
    view.rerender(<SpriteAnimationDetails payload={payload([9])} onChange={() => {}} />);
    expect(screen.getByText("Cell 9 is not on this sheet.")).toBeTruthy();
    view.rerender(<SpriteAnimationDetails payload={payload([8])} onChange={() => {}} />);
    expect(screen.queryByText(/is not on this sheet/)).toBeNull();
  });

  it("loads every frame Texture before playing and never reloads one while it plays", async () => {
    const listAssets = vi.spyOn(assetRegistry, "list");
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:animation-texture-${Math.random()}`);
    let now = 0;
    const raf = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = nextId++;
      raf.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      raf.delete(id);
    });
    const flush = (advanceMs: number) => {
      now += advanceMs;
      const queued = [...raf.values()];
      raf.clear();
      for (const callback of queued) callback(now);
    };

    const payload = {
      frames: [
        {
          textureGuid: "tex-1",
          durationMs: 100,
          pivot: { x: 0.5, y: 0.5 },
          collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
        },
        {
          textureGuid: "tex-2",
          durationMs: 100,
          pivot: { x: 0.5, y: 0.5 },
          collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
        },
      ],
    };
    render(
      <SpriteAnimationPreview
        payload={payload as unknown as Record<string, unknown>}
      />,
    );
    const preview = screen.getByTestId("sprite-animation-preview");
    expect(preview.getAttribute("data-playing")).toBe("false");
    expect(preview.getAttribute("data-frame-index")).toBe("0");
    // The main image and both frame thumbnails.
    await waitFor(() => {
      expect(preview.querySelectorAll("img")).toHaveLength(3);
    });
    expect(readAssetChunk).toHaveBeenCalledWith("assets/HeroAtlas.texture.hasset", "pixels");
    expect(readAssetChunk).toHaveBeenCalledWith("assets/HeroRun.texture.hasset", "pixels");
    const firstUrl = screen.getByTestId("sprite-animation-image-box").querySelector("img")!.getAttribute("src");
    const secondUrl = screen.getByTestId("sprite-animation-frame-1").querySelector("img")!.getAttribute("src");
    readAssetChunk.mockClear();

    fireEvent.click(screen.getByTestId("sprite-animation-play"));
    expect(preview.getAttribute("data-playing")).toBe("true");
    act(() => {
      flush(25);
    });
    expect(preview.getAttribute("data-frame-index")).toBe("0");
    act(() => {
      flush(125);
    });
    expect(preview.getAttribute("data-frame-index")).toBe("1");
    // The next frame shows the image loaded before Play, at once.
    expect(screen.getByTestId("sprite-animation-image-box").querySelector("img")!.getAttribute("src")).toBe(secondUrl);
    expect(screen.queryByText(/Loading Texture/i)).toBeNull();
    act(() => {
      flush(100);
    });
    expect(preview.getAttribute("data-frame-index")).toBe("0");
    expect(screen.getByTestId("sprite-animation-image-box").querySelector("img")!.getAttribute("src")).toBe(firstUrl);
    expect(readAssetChunk).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("sprite-animation-pause"));
    expect(preview.getAttribute("data-playing")).toBe("false");
    act(() => {
      flush(200);
    });
    expect(preview.getAttribute("data-frame-index")).toBe("0");
    expect(listAssets).not.toHaveBeenCalled();
  });

  it("plays again from the start after a clip without Loop has ended", () => {
    const flush = stubPlaybackClock();
    const frame = { textureGuid: "a", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [] };
    render(<SpriteAnimationPreview payload={{ frames: [frame, frame] } as unknown as Record<string, unknown>} />);
    const preview = screen.getByTestId("sprite-animation-preview");
    fireEvent.click(screen.getByTestId("sprite-animation-loop"));
    fireEvent.click(screen.getByTestId("sprite-animation-play"));
    flush(250);
    expect(preview.getAttribute("data-playing")).toBe("false");
    expect(screen.getByTestId("sprite-animation-position").textContent).toBe("Frame 2/2, 200/200 ms");

    fireEvent.click(screen.getByTestId("sprite-animation-play"));
    flush(50);
    expect(preview.getAttribute("data-playing")).toBe("true");
    expect(screen.getByTestId("sprite-animation-position").textContent).toBe("Frame 1/2, 50/200 ms");
    flush(100);
    expect(preview.getAttribute("data-frame-index")).toBe("1");
  });

  it("drops a collision drag when playback moves on to another frame", () => {
    const flush = stubPlaybackClock();
    const onChange = vi.fn();
    const frame = (x: number) => ({ textureGuid: "a", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [{ kind: "box", x, y: 0.25, width: 0.5, height: 0.5, blocks: "physics" }] });
    render(<SpriteAnimationPreview payload={{ frames: [frame(0.25), frame(0.25)] } as unknown as Record<string, unknown>} onChange={onChange} />);
    const overlay = () => {
      const host = screen.getByTestId("sprite-animation-collision");
      host.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
      return host;
    };
    const press = () => act(() => {
      const host = overlay();
      dispatchPointerEvent(screen.getByTestId("sprite-animation-collision-shape-0"), "pointerdown", { clientX: 50, clientY: 50 });
      dispatchPointerEvent(host, "pointermove", { clientX: 60, clientY: 50 });
    });
    const release = () => act(() => dispatchPointerEvent(overlay(), "pointerup", { clientX: 60, clientY: 50 }));
    fireEvent.click(screen.getByTestId("sprite-animation-play"));
    press();
    flush(150);
    expect(screen.getByTestId("sprite-animation-preview").getAttribute("data-frame-index")).toBe("1");
    release();
    expect(onChange).not.toHaveBeenCalled();
    press();
    release();
    const frames = onChange.mock.lastCall![0].frames as Array<{ collision: Array<{ x: number }> }>;
    expect(frames.map((entry) => entry.collision[0]!.x.toFixed(2))).toEqual(["0.25", "0.35"]);
  });

  it("picks a collision shape on the image and in the Inspector together, for its own document only", () => {
    const box = (x: number) => ({ kind: "box", x, y: 0.25, width: 0.25, height: 0.5, blocks: "physicsAndLight" });
    const content = { frames: [{ textureGuid: "tex-1", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: [box(0), box(0.5)] }] };
    openDocuments.push(...["walk", "run"].map((id) => ({ id, ref: { kind: "sprite-animation", path: `${id}.hasset`, label: id }, content }) as unknown as OpenDocument));
    const panel = { api: { isVisible: true, onDidVisibilityChange: () => ({ dispose() {} }) } } as unknown as Parameters<typeof SpriteAnimationPreviewPanel>[0];
    render(<>{["walk", "run"].map((id) => (
      <div key={id} data-testid={id}>
        <DocumentWorkspaceProvider documentId={id}>
          <SpriteAnimationPreviewPanel {...panel} />
          <SpriteAnimationDetailsPanel {...panel} />
        </DocumentWorkspaceProvider>
      </div>
    ))}</>);
    const walk = within(screen.getByTestId("walk"));
    const shape = (index: number) => walk.getByTestId(`sprite-animation-collision-shape-${index}`);
    const row = (index: number) => walk.getByTestId(`sprite-animation-collision-shapes-row-${index}`);
    fireEvent.click(row(1));
    expect(shape(1).getAttribute("data-selected")).toBe("true");
    walk.getByTestId("sprite-animation-collision").getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 }) as DOMRect;
    act(() => dispatchPointerEvent(shape(0), "pointerdown", { clientX: 10, clientY: 50 }));
    expect(row(0).getAttribute("aria-selected")).toBe("true");
    expect(row(1).getAttribute("aria-selected")).toBe("false");
    // Another open Sprite Animation keeps its own selection.
    const run = within(screen.getByTestId("run"));
    expect(run.queryAllByRole("option", { selected: true })).toEqual([]);
    expect(run.getByTestId("sprite-animation-collision-shape-0").getAttribute("data-selected")).toBeNull();
  });

  it("keeps the playback position on one line", () => {
    const payload = createDefaultSpriteAnimationPayload();
    render(<SpriteAnimationPreview payload={payload as unknown as Record<string, unknown>} />);
    const position = screen.getByTestId("sprite-animation-position");
    expect(position.className).toContain("whitespace-nowrap");
    expect(position.textContent).toBe("Frame 1/1, 0/100 ms");
  });

  it("marks the frames that fire Animation Events on the frame strip", () => {
    const frame = (events?: unknown[]) => ({
      textureGuid: "a",
      durationMs: 100,
      pivot: { x: 0.5, y: 0.5 },
      collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
      ...(events ? { events } : {}),
    });
    render(
      <SpriteAnimationPreview
        payload={{ frames: [frame(), frame([{ id: "e", name: "Step" }])] } as unknown as Record<string, unknown>}
      />,
    );
    expect(screen.queryByTestId("sprite-animation-frame-0-events")).toBeNull();
    expect(screen.getByTestId("sprite-animation-frame-1-events").getAttribute("title")).toBe("Step");
  });

  it("pauses and seeks when the frame strip is clicked", () => {
    const payload = {
      frames: [
        {
          textureGuid: "a",
          durationMs: 100,
          pivot: { x: 0.5, y: 0.5 },
          collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
        },
        {
          textureGuid: "b",
          durationMs: 100,
          pivot: { x: 0.5, y: 0.5 },
          collision: [{ kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" }],
        },
      ],
    };
    render(
      <SpriteAnimationPreview
        payload={payload as unknown as Record<string, unknown>}
      />,
    );
    fireEvent.click(screen.getByTestId("sprite-animation-play"));
    fireEvent.click(screen.getByTestId("sprite-animation-frame-1"));
    const preview = screen.getByTestId("sprite-animation-preview");
    expect(preview.getAttribute("data-playing")).toBe("false");
    expect(preview.getAttribute("data-frame-index")).toBe("1");
  });

  it("pauses its animation frame loop while inactive and resumes when active again", () => {
    const rafCallbacks = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    const raf = vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextId++;
      rafCallbacks.set(id, cb);
      return id;
    });
    const caf = vi.spyOn(window, "cancelAnimationFrame").mockImplementation((id) => {
      rafCallbacks.delete(id);
    });
    try {
      const payload = {
        frames: [
          { textureGuid: "a", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: { x: 0, y: 0, width: 1, height: 1 } },
          { textureGuid: "b", durationMs: 100, pivot: { x: 0.5, y: 0.5 }, collision: { x: 0, y: 0, width: 1, height: 1 } },
        ],
      } as unknown as Record<string, unknown>;
      const { rerender } = render(<SpriteAnimationPreview payload={payload} active />);
      fireEvent.click(screen.getByTestId("sprite-animation-play"));
      expect(raf).toHaveBeenCalledTimes(1);
      expect(rafCallbacks.size).toBe(1);

      // Hiding the panel cancels the pending RAF and schedules no further frames.
      rerender(<SpriteAnimationPreview payload={payload} active={false} />);
      expect(caf).toHaveBeenCalledTimes(1);
      expect(rafCallbacks.size).toBe(0);

      // Returning the panel to view resumes playback's RAF loop.
      rerender(<SpriteAnimationPreview payload={payload} active />);
      expect(raf).toHaveBeenCalledTimes(2);
      expect(rafCallbacks.size).toBe(1);
    } finally {
      raf.mockRestore();
      caf.mockRestore();
    }
  });

  it("edits Frame Duration on the animation payload", () => {
    const payload = createDefaultSpriteAnimationPayload();
    const onChange = vi.fn();
    render(
      <SpriteAnimationDetails
        payload={payload as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByTestId("property-frame-duration"), {
      target: { value: "40" },
    });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ frameDurationMs: 40 }),
      expect.any(String),
    );
  });

  it("follows the animation's Frame Duration until the frame has its own, and again after Reset", () => {
    let payload = createDefaultSpriteAnimationPayload();
    payload.frameDurationMs = 40;
    const onChange = vi.fn((next: Record<string, unknown>) => { payload = next as unknown as typeof payload; });
    const details = () => <SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={onChange} />;
    const { rerender } = render(details());
    const row = () => screen.getByTestId("property-row-frame-own-duration");
    const field = () => screen.getByTestId<HTMLInputElement>("property-frame-own-duration");
    expect(field().value).toBe("40 ms");
    expect(row().hasAttribute("data-inherited")).toBe(true);
    fireEvent.change(field(), { target: { value: "120" } });
    fireEvent.blur(field());
    expect(payload.frames[0]).toMatchObject({ durationMsOverride: true, durationMs: 120 });
    rerender(details());
    expect(row().hasAttribute("data-inherited")).toBe(false);
    fireEvent.click(screen.getByTestId("property-frame-own-duration-reset"));
    expect(payload.frames[0]).not.toHaveProperty("durationMsOverride");
    rerender(details());
    expect(field().value).toBe("40 ms");
    expect(row().hasAttribute("data-inherited")).toBe(true);
  });

  it("puts a typed Frame Duration taken back with Escape on the key of its typing, leaving the frame as it was", () => {
    let payload = createDefaultSpriteAnimationPayload();
    const before = structuredClone(payload.frames[0]);
    const onChange = vi.fn((next: Record<string, unknown>) => { payload = next as unknown as typeof payload; });
    const details = () => <SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={onChange} />;
    const { rerender } = render(details());
    const field = () => screen.getByTestId<HTMLInputElement>("property-frame-own-duration");
    fireEvent.change(field(), { target: { value: "120" } });
    rerender(details());
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(payload.frames[0]).toEqual(before);
    const keys = (onChange.mock.calls as unknown[][]).map((call) => call[1]);
    expect(keys).toEqual([expect.any(String), keys[0]]);
  });

  it("does not rewrite an overridden frame duration when the global duration changes", () => {
    const payload = createDefaultSpriteAnimationPayload();
    payload.frameDurationMs = 40;
    payload.frames[0] = {
      ...payload.frames[0]!,
      durationMsOverride: true,
      durationMs: 120,
    };
    const onChange = vi.fn();
    render(
      <SpriteAnimationDetails
        payload={payload as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    fireEvent.change(screen.getByTestId("property-frame-duration"), {
      target: { value: "80" },
    });
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        frameDurationMs: 80,
        frames: [
          expect.objectContaining({
            durationMsOverride: true,
            durationMs: 120,
          }),
        ],
      }),
      expect.any(String),
    );
  });

  it("adds a frame using the global duration without an override", () => {
    const payload = createDefaultSpriteAnimationPayload();
    payload.frameDurationMs = 40;
    payload.frames[0]!.durationMs = 40;
    const onChange = vi.fn();
    render(
      <SpriteAnimationDetails
        payload={payload as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("sprite-animation-add-frame"));
    const next = onChange.mock.calls.at(-1)?.[0] as {
      frameDurationMs: number;
      frames: Array<{ durationMs: number; durationMsOverride?: boolean }>;
    };
    expect(next.frameDurationMs).toBe(40);
    expect(next.frames).toHaveLength(2);
    expect(next.frames[1]).toMatchObject({ durationMs: 40 });
    expect(next.frames[1]?.durationMsOverride).toBeUndefined();
  });

  it("adds an Animation Event to the selected frame, which fires as the frame starts, and removes it", () => {
    const payload = createDefaultSpriteAnimationPayload();
    const onChange = vi.fn();
    const { rerender } = render(
      <SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={onChange} />,
    );
    // A frame event has no time of its own: no Time or Duration rows.
    fireEvent.click(screen.getByTestId("sprite-animation-frame-events-add"));
    const added = onChange.mock.calls.at(-1)![0] as { frames: Array<{ events?: unknown[] }> };
    expect(added.frames[0]!.events).toEqual([{ id: "event-1", name: "Event", triggerWeight: 0.5, action: null }]);
    rerender(<SpriteAnimationDetails payload={added as unknown as Record<string, unknown>} onChange={onChange} />);
    expect(screen.queryByTestId("property-event-1-time")).toBeNull();
    fireEvent.change(screen.getByTestId("property-event-1-name"), { target: { value: "Step" } });
    expect((onChange.mock.calls.at(-1)![0] as { frames: Array<{ events?: Array<{ name: string }> }> }).frames[0]!.events![0]!.name).toBe("Step");
    // Duplicate Event adds a copy after it under the next free name.
    fireEvent.click(screen.getByTestId("sprite-animation-frame-events-duplicate-event-1"));
    expect((onChange.mock.calls.at(-1)![0] as { frames: Array<{ events?: unknown[] }> }).frames[0]!.events).toEqual([
      { id: "event-1", name: "Event", triggerWeight: 0.5, action: null },
      { id: "event-2", name: "Event_1", triggerWeight: 0.5, action: null },
    ]);
    fireEvent.click(screen.getByTestId("sprite-animation-frame-events-remove-event-1"));
    expect((onChange.mock.calls.at(-1)![0] as { frames: Array<{ events?: unknown }> }).frames[0]!.events).toBeUndefined();
  });

  it("duplicates the selected frame right after it and selects the copy", () => {
    const payload = createDefaultSpriteAnimationPayload();
    payload.frames = [
      { ...payload.frames[0]!, textureGuid: "a", durationMs: 70, durationMsOverride: true, pivot: { x: 0.2, y: 0.8 } },
      { ...payload.frames[0]!, textureGuid: "b" },
    ];
    const onChange = vi.fn();
    const { rerender } = render(
      <SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Duplicate Frame" }));
    const next = onChange.mock.calls.at(-1)![0] as typeof payload;
    expect(next.frames.map((frame) => frame.textureGuid)).toEqual(["a", "a", "b"]);
    expect(next.frames[1]).toEqual(next.frames[0]);
    expect(next.frames[1]!.pivot).not.toBe(payload.frames[0]!.pivot);
    rerender(<SpriteAnimationDetails payload={next as unknown as Record<string, unknown>} onChange={onChange} />);
    expect(screen.getByTestId("sprite-animation-selected-frame").textContent).toBe("Frame 2");
  });
});

it("takes no edit of a read-only Sprite Animation's frames", async () => {
  const onChange = vi.fn();
  const payload = createDefaultSpriteAnimationPayload();
  payload.frames = [...payload.frames, structuredClone(payload.frames[0]!)];
  render(<ReadOnlyEditor><SpriteAnimationDetails payload={payload as unknown as Record<string, unknown>} onChange={onChange} /></ReadOnlyEditor>);
  await tryEveryCommand();
  expect(onChange).not.toHaveBeenCalled();
}, 15_000);
