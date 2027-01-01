import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createFontPayload } from "@haptic/assets";
import { EditorReadOnlyContext } from "@haptic/editor-kit";
import type { MsdfAtlasReport } from "@haptic/assets/msdf-atlas-options";
import { FontInspector, FontPreview } from "./font-editor";

if (typeof window !== "undefined" && typeof window.PointerEvent === "undefined") {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

const applyAssetDocumentChange = vi.hoisted(() => vi.fn<(...args: unknown[]) => Promise<boolean>>(async () => true));
const fontHarness = vi.hoisted(() => ({
  content: null as Record<string, unknown> | null,
  importFile: vi.fn(async () => {}),
  pickImportFiles: vi.fn(async (): Promise<Array<{ name: string; bytes: Uint8Array }>> => []),
  readChunk: vi.fn<(guid: string, chunk: string) => Promise<Uint8Array>>(async () => new Uint8Array([0x77, 0x4f, 0x46, 0x32])),
  removeFontMsdfAtlas: vi.fn<(guid: string) => Promise<void>>(async () => {}),
  /** The worker generation (`generateMsdfAtlasInWorker`). */
  generate: vi.fn(),
  /** Who else holds the Font's lock. */
  lockedBy: null as string | null,
  /** The content root the Font lives in. */
  root: { id: "project", kind: "project", label: "Content", pathPrefix: "assets" } as { id: string; kind: string; label: string; pathPrefix: string; readOnly?: boolean },
}));

// The real worker cannot run in jsdom: the client is the external boundary.
vi.mock("@haptic/assets/msdf-atlas-client", () => ({
  generateMsdfAtlasInWorker: (...args: unknown[]) => fontHarness.generate(...args),
}));

vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  pickImportFiles: fontHarness.pickImportFiles,
}));
const fontAssets = vi.hoisted(() => [
  {
    header: {
      guid: "font-1",
      name: "Display",
      type: "Font",
      payload: { family: "Display" },
    },
    path: "assets/Display.font.hasset",
  },
  {
    header: {
      guid: "font-2",
      name: "Body",
      type: "Font",
      payload: { family: "Body" },
    },
    path: "assets/Body.font.hasset",
  },
]);
const readAssetChunk = vi.hoisted(() =>
  vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47])),
);

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "font:assets/Display.font.hasset",
      ref: {
        kind: "font",
        path: "assets/Display.font.hasset",
        label: "Display Font",
      },
      content: fontHarness.content ?? createFontPayload("Display"),
      layout: null,
      dirty: false,
    },
  ],
  applyAssetDocumentChange,
  sourceControl: {
    lockedByOther: (path: string) => (fontHarness.lockedBy && path === "assets/Display.font.hasset" ? { path, ownerName: fontHarness.lockedBy, ours: false } : null),
  },
  projectDocument: {
    settings: {
      fonts: { defaultFontGuid: null, globalFallback: "sans-serif" },
      textures: { maxTextureDimension: 2048 },
    },
  },
  assetRegistry: {
    list: () => fontAssets,
    getByPath: (path: string) => fontAssets.find((asset) => asset.path === path),
    getByGuid: (guid: string) =>
      guid === "font-2"
        ? {
            header: {
              guid: "font-2",
              name: "Body",
              type: "Font",
              payload: { family: "Body" },
            },
            path: "assets/Body.font.hasset",
          }
        : guid === "font-1"
          ? {
              // A saved Font's header after an MSDF attach: the payload lives
              // in the document chunk, so only the attached flags are here.
              header: {
                guid: "font-1",
                name: "Display",
                type: "Font",
                payload: {
                  family: "Display",
                  representations: { msdfJson: true, msdfPng: true },
                },
              },
              path: "assets/Display.font.hasset",
            }
          : undefined,
    importFile: fontHarness.importFile,
    readChunk: fontHarness.readChunk,
    removeFontMsdfAtlas: fontHarness.removeFontMsdfAtlas,
    getRoot: () => fontHarness.root,
  },
  readAssetChunk,
})));

afterEach(() => {
  cleanup();
  applyAssetDocumentChange.mockClear();
  fontHarness.content = null;
  fontHarness.importFile.mockClear();
  fontHarness.pickImportFiles.mockReset();
  fontHarness.pickImportFiles.mockResolvedValue([]);
  fontHarness.readChunk.mockClear();
  fontHarness.removeFontMsdfAtlas.mockClear();
  fontHarness.generate.mockReset();
  fontHarness.root = { id: "project", kind: "project", label: "Content", pathPrefix: "assets" };
  fontHarness.lockedBy = null;
});

const REPORT: MsdfAtlasReport = { glyphCount: 3, missing: [], kerningPairs: 0, width: 64, height: 32, instance: { wght: 650 } };
const generated = (report = REPORT) => ({ json: new Uint8Array([0x7b, 0x7d]), png: new Uint8Array([0x89, 0x50, 0x4e, 0x47]), report });

const PATH = "assets/Display.font.hasset";
const payload = () => (fontHarness.content ?? createFontPayload("Display")) as unknown as Record<string, unknown>;
const commit = (next: Record<string, unknown>) => void applyAssetDocumentChange("font:assets/Display.font.hasset", next, undefined);

describe("Font editor", () => {
  it("reports an unavailable font source instead of claiming the preview is ready", async () => {
    readAssetChunk.mockResolvedValueOnce(new Uint8Array());
    render(<FontPreview path={PATH} payload={payload()} />);
    expect(await screen.findByText("Font Preview Unavailable")).toBeTruthy();
    expect(screen.getByTestId("font-sample-preview").getAttribute("data-fonts-ready")).toBe("false");
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    expect(screen.queryByText("No fallback glyphs detected")).toBeNull();
  });
  it("removes its preview font face from the document when the Font document closes", async () => {
    const faces = new Set<unknown>();
    // FontRegistry waits on each registered face's own load().
    vi.stubGlobal("FontFace", class {
      family: string;
      constructor(family: string) { this.family = family; }
      load() { return Promise.resolve(this); }
    });
    const fonts = Object.getOwnPropertyDescriptor(document, "fonts");
    Object.defineProperty(document, "fonts", {
      configurable: true,
      value: {
        add: (face: unknown) => faces.add(face),
        delete: (face: unknown) => faces.delete(face),
      },
    });
    try {
      const { unmount } = render(<FontPreview path={PATH} payload={payload()} />);
      await vi.waitFor(() => {
        expect(screen.getByTestId("font-sample-preview").getAttribute("data-fonts-ready")).toBe("true");
      });
      expect(faces.size).toBe(1);
      unmount();
      expect(faces.size).toBe(0);
    } finally {
      vi.unstubAllGlobals();
      if (fonts) Object.defineProperty(document, "fonts", fonts);
      else delete (document as { fonts?: unknown }).fonts;
    }
  });
  it("picks Font fallbacks instead of typing guids", async () => {
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    fireEvent.click(screen.getByTestId("font-fallbacks-add"));
    expect(await screen.findByTestId("search-item-font-2")).toBeTruthy();
    expect(screen.queryByTestId("search-item-font-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-font-2"));
    expect(applyAssetDocumentChange).toHaveBeenCalledWith(
      "font:assets/Display.font.hasset",
      expect.objectContaining({ fallbackGuids: ["font-2"] }),
      undefined,
    );
  });
  it("attaches a picked MSDF pair to the Font it edits", async () => {
    fontHarness.content = createFontPayload("Display", {
      fallbackGuids: ["font-2"],
      representations: { source: true },
    }) as unknown as Record<string, unknown>;
    fontHarness.pickImportFiles.mockResolvedValueOnce([
      { name: "Display.json", bytes: new TextEncoder().encode('{"pages":["Display.png"],"chars":[],"common":{}}') },
      { name: "Display.png", bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
    ]);
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    fireEvent.click(screen.getByTestId("font-import-msdf"));
    await vi.waitFor(() => expect(fontHarness.importFile).toHaveBeenCalledWith(
      undefined,
      expect.any(String),
      "Display.json",
      expect.anything(),
      expect.objectContaining({ attachToGuid: "font-1" }),
    ));
  });
  it("generates an MSDF atlas from the Font's source at its weight and attaches it as an imported pair", async () => {
    fontHarness.content = createFontPayload("Display", {
      weight: 650,
      fallbackGuids: ["font-2"],
      representations: { source: true },
    }) as unknown as Record<string, unknown>;
    fontHarness.generate.mockResolvedValueOnce(generated());
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    expect(screen.getByTestId("font-generate-msdf").textContent).toBe("Generate MSDF Atlas");
    fireEvent.click(screen.getByTestId("font-generate-msdf"));
    const dialog = await screen.findByTestId("msdf-atlas-dialog");
    fireEvent.change(within(dialog).getByTestId("msdf-atlas-glyph-size"), { target: { value: "48" } });
    fireEvent.click(within(dialog).getByTestId("msdf-atlas-generate"));
    await vi.waitFor(() => expect(fontHarness.importFile).toHaveBeenCalled());
    expect(fontHarness.readChunk).toHaveBeenCalledWith("font-1", "source");
    expect(fontHarness.generate).toHaveBeenCalledWith(
      new Uint8Array([0x77, 0x4f, 0x46, 0x32]),
      expect.objectContaining({ charset: "latinExtended", glyphSize: 48, distanceRange: 8, weight: 650, italic: false, pageName: "Display-msdf.png" }),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    expect(fontHarness.importFile).toHaveBeenCalledWith(
      undefined,
      "",
      "Display-msdf.json",
      new Uint8Array([0x7b, 0x7d]),
      expect.objectContaining({ attachToGuid: "font-1", sidecars: { "Display-msdf.png": new Uint8Array([0x89, 0x50, 0x4e, 0x47]) } }),
    );
    // No characters were skipped, so no notice follows.
    await vi.waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
    expect(screen.queryByTestId("msdf-atlas-outcome")).toBeNull();
  });
  it("lists the characters a generated atlas skipped", async () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true } }) as unknown as Record<string, unknown>;
    fontHarness.generate.mockResolvedValueOnce(generated({ ...REPORT, missing: ["Ж", "И"] }));
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    fireEvent.click(screen.getByTestId("font-generate-msdf"));
    fireEvent.click(within(await screen.findByTestId("msdf-atlas-dialog")).getByTestId("msdf-atlas-generate"));
    const outcome = await screen.findByTestId("msdf-atlas-outcome");
    expect(outcome.textContent).toContain("Ж И");
  });
  it("shows why an atlas could not attach, and OK dismisses the notice", async () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true } }) as unknown as Record<string, unknown>;
    fontHarness.generate.mockResolvedValueOnce(generated());
    // A write that can still fail in a writable root.
    fontHarness.importFile.mockRejectedValueOnce(new Error("The disk is full."));
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    fireEvent.click(screen.getByTestId("font-generate-msdf"));
    fireEvent.click(within(await screen.findByTestId("msdf-atlas-dialog")).getByTestId("msdf-atlas-generate"));
    const outcome = within(await screen.findByRole("alertdialog", { name: "MSDF Atlas Not Generated" }));
    expect(outcome.getByText("The disk is full.")).toBeTruthy();
    fireEvent.click(outcome.getByRole("button", { name: "OK" }));
    await vi.waitFor(() => expect(screen.queryByTestId("msdf-atlas-outcome")).toBeNull());
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
  });
  it("cancels a generation from its progress dialog without attaching anything", async () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true } }) as unknown as Record<string, unknown>;
    fontHarness.generate.mockImplementationOnce((_bytes: unknown, _request: unknown, context: { signal: AbortSignal }) =>
      new Promise((_resolve, reject) => context.signal.addEventListener("abort", () => reject(context.signal.reason))));
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    fireEvent.click(screen.getByTestId("font-generate-msdf"));
    fireEvent.click(within(await screen.findByTestId("msdf-atlas-dialog")).getByTestId("msdf-atlas-generate"));
    fireEvent.click(await screen.findByTestId("importing-cancel"));
    await vi.waitFor(() => expect(screen.queryByTestId("importing-overlay")).toBeNull());
    expect(fontHarness.importFile).not.toHaveBeenCalled();
    expect(applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(screen.queryByTestId("msdf-atlas-outcome")).toBeNull();
  });
  it("offers Regenerate and Remove for a Font with an atlas, and Remove takes it out of the file", async () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true, msdfJson: true, msdfPng: true } }) as unknown as Record<string, unknown>;
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    expect(screen.getByTestId("font-generate-msdf").textContent).toBe("Regenerate MSDF Atlas");
    fireEvent.click(screen.getByTestId("font-remove-msdf"));
    fireEvent.click(await screen.findByTestId("font-remove-msdf-confirm-action"));
    await vi.waitFor(() => expect(fontHarness.removeFontMsdfAtlas).toHaveBeenCalledWith("font-1"));
  });
  it("offers no change to the fallbacks where the editor is read-only", () => {
    fontHarness.content = createFontPayload("Display", { fallbackGuids: ["font-2"] }) as unknown as Record<string, unknown>;
    render(<EditorReadOnlyContext.Provider value><FontInspector path={PATH} payload={payload()} onChange={commit} /></EditorReadOnlyContext.Provider>);
    for (const id of ["font-fallback-0", "font-fallbacks-0-remove", "font-fallbacks-add"]) expect(screen.getByTestId<HTMLButtonElement>(id).disabled, id).toBe(true);
  });
  it("disables every MSDF atlas action for a Font in a read-only root and says why", () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true, msdfJson: true, msdfPng: true } }) as unknown as Record<string, unknown>;
    fontHarness.root = { id: "plugin:c0ffee00-0002-4000-8000-000000000001", kind: "plugin", label: "Engine Content", pathPrefix: "engine-content/assets", readOnly: true };
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    for (const id of ["font-generate-msdf", "font-import-msdf", "font-remove-msdf"]) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByRole("status").textContent).toBe("Engine Content is read-only, so this Font's MSDF atlas cannot change.");
    fireEvent.click(screen.getByTestId("font-generate-msdf"));
    expect(screen.queryByTestId("msdf-atlas-dialog")).toBeNull();
  });
  it("disables every MSDF atlas action while someone else has the Font locked and says who", () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true, msdfJson: true, msdfPng: true } }) as unknown as Record<string, unknown>;
    fontHarness.lockedBy = "Ana";
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    for (const id of ["font-generate-msdf", "font-import-msdf", "font-remove-msdf"]) {
      expect((screen.getByTestId(id) as HTMLButtonElement).disabled).toBe(true);
    }
    expect(screen.getByRole("status").textContent).toContain("Locked by Ana.");
  });
  it("writes no atlas into a Font someone locked while it was generated", async () => {
    fontHarness.content = createFontPayload("Display", { representations: { source: true } }) as unknown as Record<string, unknown>;
    fontHarness.generate.mockImplementationOnce(async () => {
      fontHarness.lockedBy = "Ana";
      return generated();
    });
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    fireEvent.click(screen.getByTestId("font-generate-msdf"));
    fireEvent.click(within(await screen.findByTestId("msdf-atlas-dialog")).getByTestId("msdf-atlas-generate"));
    const outcome = await screen.findByTestId("msdf-atlas-outcome");
    expect(outcome.textContent).toContain("Locked by Ana.");
    expect(fontHarness.importFile).not.toHaveBeenCalled();
  });
  it("never offers a generated atlas for a pixel font or a Font without a source", () => {
    fontHarness.content = createFontPayload("Display", { pixelSize: 12, representations: { source: true } }) as unknown as Record<string, unknown>;
    const { unmount } = render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    expect(screen.queryByTestId("font-generate-msdf")).toBeNull();
    expect(screen.getByTestId("font-import-msdf")).toBeTruthy();
    unmount();
    fontHarness.content = createFontPayload("Display", { representations: { msdfJson: true } }) as unknown as Record<string, unknown>;
    render(<FontInspector path={PATH} payload={payload()} onChange={commit} />);
    expect(screen.queryByTestId("font-generate-msdf")).toBeNull();
  });
  it("previews a pixel font at whole Scales instead of free sizes", () => {
    render(<FontPreview path={PATH} payload={createFontPayload("Display", { pixelSize: 12 }) as unknown as Record<string, unknown>} />);
    expect(screen.queryByTestId("font-sample-size")).toBeNull();
    expect(screen.getByTestId("font-sample-scale")).toBeTruthy();
    expect(screen.getByTestId("font-sample-pixel-size").textContent).toBe("48 px");
    expect(screen.getByTestId("font-sample-preview").getAttribute("data-pixel-size")).toBe("12");
    const rows = [1, 2, 3, 4].map((scale) => screen.getByTestId(`font-waterfall-scale-${scale}`).firstElementChild?.textContent);
    expect(rows).toEqual(["12", "24", "36", "48"]);
  });
  it("draws a pixel font's sample as whole device-pixel blocks in the text colour", () => {
    // A 6 px advance per character, a 10 px ascent and 2 px descent, and one drawn texel.
    const context = {
      font: "", textBaseline: "alphabetic", textAlign: "left", fillStyle: "",
      measureText: (text: string) => ({
        width: text.length * 6, actualBoundingBoxLeft: 0, actualBoundingBoxRight: text.length * 6,
        fontBoundingBoxAscent: 10, fontBoundingBoxDescent: 2,
      }),
      clearRect() {}, fillText() {}, putImageData() {},
      getImageData: (_x: number, _y: number, w: number, h: number) => {
        const data = new Uint8ClampedArray(w * h * 4);
        data[3] = 255;
        return { data };
      },
    };
    const getContext = vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => context) as never);
    const toDataUrl = vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,AA==");
    vi.stubGlobal("ImageData", class {
      data: Uint8ClampedArray;
      width: number;
      height: number;
      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    });
    vi.stubGlobal("devicePixelRatio", 2);
    try {
      render(<FontPreview path={PATH} payload={createFontPayload("Display", { pixelSize: 12 }) as unknown as Record<string, unknown>} />);
      fireEvent.change(screen.getByTestId("font-sample-input"), { target: { value: "Hi" } });
      const sample = screen.getByTestId("font-sample-preview").querySelector<HTMLElement>("[data-pixel-preview]")!;
      expect(sample.getAttribute("data-pixel-preview")).toBe("image");
      // Scale 4 at a device pixel ratio of 2: each font pixel is an 8 × 8 device-pixel block.
      expect(sample.getAttribute("data-pixel-texel")).toBe("8");
      expect(sample.getAttribute("aria-label")).toBe("Hi");
      expect(sample.style.width).toBe("48px");
      expect(sample.style.height).toBe("48px");
      expect(sample.className).toContain("bg-current");
    } finally {
      getContext.mockRestore();
      toDataUrl.mockRestore();
      vi.unstubAllGlobals();
    }
  });
});
