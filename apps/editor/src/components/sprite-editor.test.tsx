import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createDefaultSpritePayload } from "@haptic/assets";
import { SpriteEditor, SpritePreview } from "./sprite-editor";
import { whatEdits } from "../testing/try-every-command";

const readAssetChunk = vi.hoisted(() =>
  vi.fn<() => Promise<Uint8Array | null>>(async () => null),
);

vi.mock("../context/document-context", async () => {
  const assets = [
    {
      header: { guid: "tex-1", name: "HeroAtlas", type: "Texture" },
      path: "assets/HeroAtlas.texture.hasset",
    },
    {
      header: { guid: "mesh-1", name: "Cube", type: "Mesh" },
      path: "assets/Cube.mesh.hasset",
    },
  ];
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
    readAssetChunk,
    assetRegistry: {
      getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
      list: () => assets,
    },
  }));
});

afterEach(() => {
  cleanup();
  readAssetChunk.mockReset();
});

describe("SpriteEditor", () => {
  it("retries an unreadable texture without reopening the document", async () => {
    readAssetChunk.mockResolvedValueOnce(null).mockResolvedValue(new Uint8Array([137, 80, 78, 71]));
    const createUrl = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:recovered-texture");
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    try {
      const { container } = render(<SpritePreview payload={{ ...createDefaultSpritePayload(), textureGuid: "tex-1" } as unknown as Record<string, unknown>} />);
      expect(await screen.findByText("Texture Preview Failed")).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
      await waitFor(() => expect(container.querySelector("img")?.getAttribute("src")).toBe("blob:recovered-texture"));
      expect(screen.queryByText("Texture Preview Failed")).toBeNull();
    } finally {
      cleanup();
      createUrl.mockRestore();
      revokeUrl.mockRestore();
    }
  });
  it("identifies a missing texture rather than asking the author to keep waiting", () => {
    render(<SpritePreview payload={{ ...createDefaultSpritePayload(), textureGuid: "missing" } as unknown as Record<string, unknown>} />);
    expect(screen.getByText("Missing Texture")).toBeTruthy();
    expect(screen.queryByText(/Loading texture/i)).toBeNull();
  });
  it("lets the author pick a Texture asset", async () => {
    const payload = createDefaultSpritePayload();
    const onChange = vi.fn();
    render(
      <SpriteEditor
        payload={payload as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId("sprite-editor")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-texture"));
    await waitFor(() => {
      expect(screen.getByTestId("search-item-tex-1")).toBeTruthy();
    });
    expect(screen.queryByTestId("search-item-mesh-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-tex-1"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ textureGuid: "tex-1" }),
    );
  });

  it("edits the Sprite's own pivot and collision box and has no frame settings", () => {
    const onChange = vi.fn();
    render(
      <SpriteEditor
        payload={{ ...createDefaultSpritePayload(), textureGuid: "tex-1" } as unknown as Record<string, unknown>}
        onChange={onChange}
      />,
    );
    expect(screen.queryByTestId("property-row-frame-duration")).toBeNull();
    expect(screen.queryByText("Frame Duration")).toBeNull();

    fireEvent.change(screen.getByTestId("property-pivot-y"), { target: { value: "1" } });
    expect(onChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ pivot: { x: 0.5, y: 1 } }),
      "sprite:pivot",
    );
    // The default shape: one full-image box. Selecting it shows its rows; without a pixel size they read shares.
    fireEvent.click(screen.getByTestId("sprite-collision-shapes-row-0"));
    fireEvent.change(screen.getByTestId("property-sprite-collision-shapes-0-size-w"), { target: { value: "0.5" } });
    const [next, mergeKey] = onChange.mock.lastCall!;
    expect(next).toMatchObject({ collision: [{ kind: "box", x: 0, y: 0, width: 0.5, height: 1, blocks: "physicsAndLight" }] });
    expect(mergeKey).toBe("sprite:collision:0:size");
    expect(next).not.toHaveProperty("frames");
    expect(next).not.toHaveProperty("clips");
  });

  it.each(["0", "-5"])("never writes a Pixels per Unit of %s, which a Sprite cannot be drawn at", (typed) => {
    const onChange = vi.fn();
    render(<SpriteEditor payload={createDefaultSpritePayload() as unknown as Record<string, unknown>} onChange={onChange} />);
    const input = screen.getByTestId("property-ppu");
    fireEvent.change(input, { target: { value: typed } });
    fireEvent.keyDown(input, { key: "Enter" });
    for (const [next] of onChange.mock.calls) expect(next.pixelsPerUnit).toBeGreaterThan(0);
  });

  it("adds, re-blocks and deletes collision shapes", async () => {
    let payload = { ...createDefaultSpritePayload(), textureGuid: "tex-1" } as unknown as Record<string, unknown>;
    const onChange = vi.fn((next: Record<string, unknown>) => { payload = next; });
    const { rerender } = render(<SpriteEditor payload={payload} onChange={onChange} selectionKey="test:add" />);
    fireEvent.click(screen.getByTestId("sprite-collision-shapes-add"));
    fireEvent.click(await screen.findByTestId("sprite-collision-shapes-add-circle"));
    rerender(<SpriteEditor payload={payload} onChange={onChange} selectionKey="test:add" />);
    expect(payload.collision).toEqual([
      { kind: "box", x: 0, y: 0, width: 1, height: 1, blocks: "physicsAndLight" },
      { kind: "circle", x: 0.5, y: 0.5, radius: 0.25, blocks: "physicsAndLight" },
    ]);
    // The new shape is selected.
    expect(screen.getByTestId("sprite-collision-shapes-row-1").getAttribute("aria-selected")).toBe("true");
    fireEvent.click(screen.getByTestId("sprite-collision-shapes-row-0-delete"));
    rerender(<SpriteEditor payload={payload} onChange={onChange} selectionKey="test:add" />);
    expect(payload.collision).toEqual([{ kind: "circle", x: 0.5, y: 0.5, radius: 0.25, blocks: "physicsAndLight" }]);
    expect(screen.getByTestId("sprite-collision-shapes-row-0-blocks").textContent).toBe("Physics and Light");
  });

  it("shows the Texture asset display name instead of the guid", () => {
    const payload = {
      ...createDefaultSpritePayload(),
      textureGuid: "tex-1",
    };
    render(
      <SpriteEditor
        payload={payload as unknown as Record<string, unknown>}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("property-texture").textContent).toContain(
      "HeroAtlas",
    );
    expect(screen.getByTestId("property-texture").textContent).not.toContain(
      "tex-1",
    );
  });

  it("keeps the pivot and collision box off a preview that has no Texture to frame", () => {
    render(
      <SpritePreview
        payload={createDefaultSpritePayload() as unknown as Record<string, unknown>}
      />,
    );
    expect(screen.getByTestId("sprite-preview-toolbar")).toBeTruthy();
    expect(screen.queryByTestId("sprite-pivot-marker")).toBeNull();
    expect(screen.queryByTestId("sprite-collision")).toBeNull();
  });
});

it("takes no edit of a read-only Sprite, whose texture is missing in the Preview", async () => {
  const onChange = vi.fn();
  const payload = (textureGuid: string | null) => ({ ...createDefaultSpritePayload(), textureGuid }) as unknown as Record<string, unknown>;
  const { readOnly, unreached } = await whatEdits(() => <>
    <SpritePreview payload={payload(null)} onChange={onChange} />
    <SpriteEditor payload={payload("tex-1")} onChange={onChange} selectionKey="test:read-only" />
  </>, () => onChange.mock.calls.length, ["field: Pixels per Unit", "field: Pivot X", "field: Size W", "choice: NoneClear reference", "Duplicate Box 1", "Delete Box 1", "menu: Circle"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
