import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { encodeGlbJsonBin, IMPORTED_COLLISION_CHUNK_ID, importedCollisionChunk } from "@haptic/assets";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { encodeTriangleGlb } from "@haptic/render/glb-test-fixtures";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { ModelColliderSessionProvider, useModelColliderSession } from "../context/model-collider-session";
import { ModelColliders, ModelCollidersPanel, ModelEditor, ModelPreview, ModelPreviewPanel } from "./model-editor";
import { createDefaultSimpleCollider } from "@haptic/assets";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

const playStub = vi.hoisted(() => ({
  ensureSharedEngine: vi.fn((): unknown => null),
  appendLog: vi.fn<(line: string) => void>(),
}));

const documents = vi.hoisted(() => ({
  open: [] as { id: string; ref: { path: string; label?: string }; content: Record<string, unknown> }[],
  readAssetChunk: vi.fn<(path: string, chunkId: string) => Promise<Uint8Array | null>>(async () => null),
  applyAssetDocumentChange: vi.fn<(id: string, next: Record<string, unknown>) => Promise<void>>(async () => {}),
}));

vi.mock("../context/play-context", () => ({
  useOptionalPlay: () => ({
    ensureSharedEngine: () => playStub.ensureSharedEngine(),
  }),
  usePlayDiagnosticsActions: () => ({ appendLog: playStub.appendLog }),
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  assetRegistry: {
    list: () => [
      {
        header: { guid: "mat-1", name: "HeroMat", type: "Material", chunks: [], payload: {} },
        path: "assets/HeroMat.material.hasset",
      },
      {
        header: { guid: "mat-2", name: "AltMat", type: "Material", chunks: [], payload: {} },
        path: "assets/AltMat.material.hasset",
      },
      {
        header: { guid: "tex-1", name: "Albedo", type: "Texture", chunks: [], payload: {} },
        path: "assets/Albedo.texture.hasset",
      },
    ],
  },
  collectEditorMaterialLibrary: async () => ({
    documents: new Map(),
    functions: new Map(),
    textureGuids: [],
  }),
  collectEditorTextureBytes: async () => new Map(),
  collectEditorTexturePixelSizes: () => new Map(),
  openDocuments: documents.open,
  readAssetChunk: documents.readAssetChunk,
  applyAssetDocumentChange: documents.applyAssetDocumentChange,
})));

if (typeof window.PointerEvent === "undefined")
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;

afterEach(() => {
  playStub.ensureSharedEngine.mockReset();
  playStub.appendLog.mockReset();
  playStub.ensureSharedEngine.mockReturnValue(null);
  documents.open = [];
  documents.readAssetChunk.mockReset();
  documents.readAssetChunk.mockResolvedValue(null);
  cleanup();
});

describe("ModelEditor", () => {
  it("commits the Auto LOD opt-out without changing slots", () => {
    const onChange = vi.fn();
    render(
      <ModelEditor
        payload={{ materialSlots: [{ index: 0, name: "Hero Mat", materialGuid: "mat-1" }] }}
        onChange={onChange}
      />,
    );
    const toggle = screen.getByRole("checkbox", { name: "Auto LOD" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(toggle);
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      autoLod: false,
      materialSlots: [{ index: 0, name: "Hero Mat", materialGuid: "mat-1" }],
    }));
  });

  it("changes Import Scale with the collision that is in the Model's size, as one step of Undo while it is dragged", () => {
    const onChange = vi.fn();
    function Editor() {
      const [payload, setPayload] = useState<Record<string, unknown>>({
        materialSlots: [], importScale: 100, simpleColliders: [{ ...createDefaultSimpleCollider("sphere", { id: "ball" }), position: [0, 80, 0], radius: 20 }],
      });
      return <ModelEditor payload={payload} onChange={(next, mergeKey) => { onChange(next, mergeKey); setPayload(next); }} />;
    }
    render(<Editor />);
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Import Scale" });
    expect(field.value).toBe("100");
    const keys = new Set<unknown>();
    for (const [typed, scale, radius, height] of [["0", 0.0001, 0.00002, 0.00008], ["2.54", 2.54, 0.508, 2.032], ["100", 100, 20, 80]] as const) {
      fireEvent.focus(field);
      fireEvent.change(field, { target: { value: typed } });
      fireEvent.blur(field);
      const [next, mergeKey] = onChange.mock.lastCall as [{ importScale: number; simpleColliders: { radius: number; position: number[] }[] }, unknown];
      keys.add(mergeKey);
      expect(next.importScale).toBe(scale);
      expect(next.simpleColliders[0]!.radius).toBeCloseTo(radius, 9);
      expect(next.simpleColliders[0]!.position[1]).toBeCloseTo(height, 9);
    }
    expect([...keys]).toEqual(["model-import-scale"]);
  });

  it("exposes named Material slot pickers and omits count fields", () => {
    render(
      <ModelEditor
        payload={{
          materialSlots: [
            { index: 0, name: "Hero Mat", materialGuid: "mat-1" },
          ],
          clipNames: ["Walk"],
          materialCount: 1,
          textureCount: 2,
          animationCount: 1,
        }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("model-editor")).toBeTruthy();
    expect(screen.getByTestId("property-row-slot-0").textContent).toContain(
      "Hero Mat",
    );
    expect(screen.getByTestId("property-slot-0").textContent).toContain(
      "HeroMat",
    );
    expect(screen.getByTestId("property-slot-0").textContent).not.toContain(
      "mat-1",
    );
    // Clips are Animation assets: a stored clip name list is not shown.
    expect(screen.queryByTestId("property-clip-0")).toBeNull();
    expect(screen.queryByTestId("property-materialCount")).toBeNull();
    expect(screen.queryByTestId("property-textureCount")).toBeNull();
    expect(screen.queryByTestId("property-animationCount")).toBeNull();
  });

  it("writes null when a slot is cleared to None", async () => {
    const onChange = vi.fn();
    render(
      <ModelEditor
        payload={{
          materialSlots: [
            { index: 0, name: "Hero Mat", materialGuid: "mat-1" },
          ],
        }}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId("property-slot-0"));
    await waitFor(() => {
      expect(screen.getByTestId("search-item-mat-1")).toBeTruthy();
    });
    expect(screen.queryByTestId("search-item-tex-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-__none__"));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({
        materialSlots: [
          expect.objectContaining({
            index: 0,
            name: "Hero Mat",
            materialGuid: null,
          }),
        ],
      }),
    );
  });

  it("shows None when a slot has no Material, which draws the grey checker", () => {
    render(
      <ModelEditor
        payload={{
          materialSlots: [{ index: 0, name: "Slot 1", materialGuid: null }],
        }}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByTestId("property-slot-0").textContent).toContain(
      "None",
    );
  });
});

describe("ModelPreview", () => {
  it("shows Empty copy when the source is not a loadable glTF mesh", () => {
    const { rerender } = render(<ModelPreview payload={{ materialSlots: [] }} />);
    expect(screen.getByTestId("model-preview")).toBeTruthy();
    expect(screen.getByText("No Mesh")).toBeTruthy();
    expect(screen.queryByTestId("model-preview-shading")).toBeNull();
    rerender(<ModelPreview payload={{ materialSlots: [] }} sourceBytes={new Uint8Array([111, 98, 106])} />);
    expect(screen.getByText("Preview Unavailable")).toBeTruthy();
    expect(screen.queryByText("No Mesh")).toBeNull();
  });

  it("shows Failed to Load Mesh when the glTF source cannot instantiate", async () => {
    playStub.ensureSharedEngine.mockReturnValue({});
    render(
      <ModelPreview
        payload={{ materialSlots: [] }}
        sourceBytes={encodeTriangleGlb()}
      />,
    );
    expect(screen.getByTestId("model-preview-canvas")).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId("model-preview-load-error")).toBeTruthy();
    });
    expect(screen.getByText("Failed to Load Mesh")).toBeTruthy();
    expect(screen.getByTestId("model-show-collision")).toBeTruthy();
  });

  it("renders a preview canvas instead of No Mesh for glTF source bytes", () => {
    render(
      <ModelPreview
        payload={{ materialSlots: [] }}
        sourceBytes={encodeTriangleGlb()}
      />,
    );
    expect(screen.getByTestId("model-preview-canvas")).toBeTruthy();
    expect(screen.queryByText("No Mesh")).toBeNull();
  });

  it("overlays session PBR / Unlit / Wireframe shading on the glTF canvas", () => {
    render(
      <ModelColliderSessionProvider>
        <ModelPreview
          payload={{ materialSlots: [] }}
          sourceBytes={encodeTriangleGlb()}
        />
      </ModelColliderSessionProvider>,
    );
    const trigger = screen.getByTestId("model-preview-shading");
    expect(trigger.className).toContain("h-7");
    expect(screen.getByTestId("model-show-collision").className).toContain(
      "h-7",
    );
    expect(screen.queryByTestId("model-preview-shading-pbr")).toBeNull();
    fireEvent.click(trigger);
    expect(
      screen.getByTestId("model-preview-shading-pbr").getAttribute("aria-checked"),
    ).toBe("true");
    expect(screen.getByTestId("model-preview-shading-unlit")).toBeTruthy();
    expect(screen.getByTestId("model-preview-shading-wireframe")).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-preview-shading-unlit"));
    fireEvent.click(trigger);
    expect(
      screen.getByTestId("model-preview-shading-unlit").getAttribute("aria-checked"),
    ).toBe("true");
    fireEvent.click(screen.getByTestId("model-preview-shading-wireframe"));
    fireEvent.click(trigger);
    expect(
      screen
        .getByTestId("model-preview-shading-wireframe")
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("starts each Model session with collision hidden and lets the toolbar show it", () => {
    const preview = (session: string) => (
      <ModelColliderSessionProvider key={session}>
        <ModelPreview
          payload={{ materialSlots: [] }}
          sourceBytes={encodeTriangleGlb()}
        />
      </ModelColliderSessionProvider>
    );
    const { rerender } = render(preview("first"));
    const toggle = screen.getByTestId("model-show-collision");
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
    expect(toggle.classList).toContain("toolbar-island-tool");
    rerender(preview("reopened"));
    expect(screen.getByTestId("model-show-collision").getAttribute("aria-pressed")).toBe("false");
  });
});

describe("ModelPreviewPanel", () => {
  const panel = () => (
    <DocumentWorkspaceProvider documentId="model">
      <ModelPreviewPanel {...({} as IDockviewPanelProps)} />
    </DocumentWorkspaceProvider>
  );

  it("reports a failed Model source read instead of an empty mesh", async () => {
    documents.open = [{ id: "model", ref: { path: "assets/hero.hasset" }, content: {} }];
    documents.readAssetChunk.mockRejectedValueOnce(new Error("Asset chunk assets/hero.hasset#source could not be read."));
    render(panel());
    expect(await screen.findByText("Failed to Read Mesh")).toBeTruthy();
    expect(screen.getByText("Asset chunk assets/hero.hasset#source could not be read.")).toBeTruthy();
    expect(screen.queryByText("No Mesh")).toBeNull();
  });

  it("stops drawing the previous mesh while the moved Model's source loads", async () => {
    documents.open = [{ id: "model", ref: { path: "assets/hero.hasset" }, content: {} }];
    documents.readAssetChunk.mockResolvedValueOnce(encodeTriangleGlb());
    const { rerender } = render(panel());
    expect(await screen.findByTestId("model-preview-canvas")).toBeTruthy();
    documents.readAssetChunk.mockReturnValueOnce(new Promise(() => {}));
    documents.open = [{ id: "model", ref: { path: "assets/moved/hero.hasset" }, content: {} }];
    rerender(panel());
    expect(screen.getByText("No Mesh")).toBeTruthy();
    expect(screen.queryByTestId("model-preview-canvas")).toBeNull();
    expect(documents.readAssetChunk).toHaveBeenLastCalledWith("assets/moved/hero.hasset", "source");
  });
});

function ColliderHarness({
  sourceBytes,
}: {
  sourceBytes?: Uint8Array | null;
}) {
  const [payload, setPayload] = useState<Record<string, unknown>>({
    materialSlots: [],
  });
  return (
    <ModelColliderSessionProvider>
      <ModelColliders
        payload={payload}
        sourceBytes={sourceBytes}
        onChange={setPayload}
      />
      <ModelPreview payload={payload} sourceBytes={sourceBytes ?? undefined} />
    </ModelColliderSessionProvider>
  );
}

describe("ModelColliders", () => {
  it("adds a Box from the Add menu and deletes the selected row", () => {
    render(<ColliderHarness />);
    expect(screen.getByTestId("model-colliders")).toBeTruthy();
    expect(screen.getByText("No Colliders")).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-add-collider"));
    fireEvent.click(screen.getByTestId("model-add-collider-box"));
    expect(screen.getByTestId("model-collider-tree").textContent).toContain("Box");
    expect(screen.getByTestId("property-row-halfExtents")).toBeTruthy();
    fireEvent.click(screen.getByTestId("model-delete-collider"));
    expect(screen.getByText("No Colliders")).toBeTruthy();
  });

  it("turns a collider only on the axis typed, past 90 degrees", () => {
    render(<ColliderHarness />);
    fireEvent.click(screen.getByTestId("model-add-collider"));
    fireEvent.click(screen.getByTestId("model-add-collider-box"));
    const axis = (name: string) => screen.getByTestId<HTMLInputElement>(`property-rotation-${name}`);
    for (const value of ["95", "120"]) {
      fireEvent.change(axis("x"), { target: { value } });
      fireEvent.blur(axis("x"));
    }
    expect(["x", "y", "z"].map((name) => Number.parseFloat(axis(name).value))).toEqual([120, 0, 0]);
  });

  it("ends a value being typed when a press on the Preview starts, before it picks another collider or drags the gizmo", () => {
    render(<ColliderHarness sourceBytes={encodeTriangleGlb()} />);
    fireEvent.click(screen.getByTestId("model-add-collider"));
    fireEvent.click(screen.getByTestId("model-add-collider-box"));
    const x = screen.getByTestId<HTMLInputElement>("property-position-x");
    fireEvent.change(x, { target: { value: "10*2" } });
    expect(x.value).toBe("10*2");
    act(() => dispatchPointerEvent(screen.getByTestId("model-preview-canvas"), "pointerdown"));
    expect(x.value).toBe("20");
  });

  it("turns Show Collision on for a collider just added, so it is seen where the gizmo is", () => {
    render(<ColliderHarness sourceBytes={encodeTriangleGlb()} />);
    const shown = () => screen.getByTestId("model-show-collision").getAttribute("aria-pressed");
    expect(shown()).toBe("false");
    fireEvent.click(screen.getByTestId("model-add-collider"));
    expect(shown()).toBe("false");
    fireEvent.click(screen.getByTestId("model-add-collider-box"));
    expect(shown()).toBe("true");
  });

  it("shows Move Rotate Scale tools after a collider is selected", () => {
    render(<ColliderHarness sourceBytes={encodeTriangleGlb()} />);
    fireEvent.click(screen.getByTestId("model-add-collider"));
    fireEvent.click(screen.getByTestId("model-add-collider-box"));
    expect(screen.getByTestId("model-collider-gizmo-tools")).toBeTruthy();
    expect(screen.getByTestId("model-collider-gizmo-translate")).toBeTruthy();
    expect(screen.getByTestId("model-collider-gizmo-tools").querySelector('[aria-pressed="true"]')!.classList).toContain("toolbar-island-tool");
    expect(screen.getByTestId("model-collider-gizmo-rotate")).toBeTruthy();
    expect(screen.getByTestId("model-collider-gizmo-scale")).toBeTruthy();
  });

  it("cooks Generated Collision from the open Model source chunk", () => {
    render(<ColliderHarness sourceBytes={encodeTriangleGlb()} />);
    fireEvent.click(screen.getByTestId("model-add-collider"));
    fireEvent.click(screen.getByTestId("model-add-collider-generated"));
    expect(screen.getByTestId("model-collider-tree").textContent).toContain(
      "Generated Collision",
    );
  });

  it("adds Generated Collision for a Draco-compressed Model as a box the size of its declared bounds", () => {
    const draco = "KHR_draco_mesh_compression";
    const dracoGlb = encodeGlbJsonBin({
      asset: { version: "2.0" }, extensionsUsed: [draco], extensionsRequired: [draco],
      buffers: [{ byteLength: 64 }], bufferViews: [{ buffer: 0, byteLength: 64 }],
      accessors: [{ componentType: 5126, count: 100, type: "VEC3", min: [1, 0, -1], max: [3, 2, 1] }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { [draco]: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
      nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0,
    }, new Uint8Array(64).fill(0x41));
    const onChange = vi.fn();
    render(
      <ModelColliderSessionProvider>
        <ModelColliders payload={{ materialSlots: [], importScale: 0.5 }} sourceBytes={dracoGlb} onChange={onChange} />
      </ModelColliderSessionProvider>,
    );
    fireEvent.click(screen.getByTestId("model-add-collider"));
    fireEvent.click(screen.getByTestId("model-add-collider-generated"));
    // Import Scale 0.5 makes the bounds [0.5, 1.5] x [0, 1] x [-0.5, 0.5]; the loader's X mirror puts X at [-1.5, -0.5].
    expect(onChange).toHaveBeenLastCalledWith({ ...onChange.mock.lastCall![0], simpleColliders: [expect.objectContaining({
      kind: "box", name: "Generated Collision", position: [-1, 0.5, 0], halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
    })] });
  });

  it("regenerates the collision an import makes in place of all colliders, in one step, at the Model's Import Scale", async () => {
    const mine = createDefaultSimpleCollider("sphere", { id: "mine", name: "Mine" });
    const onChange = vi.fn();
    let collision: Uint8Array | null = null;
    documents.open = [{ id: "model", ref: { path: "assets/hero.hasset" }, content: { materialSlots: [], importScale: 50, simpleColliders: [mine, mine] } }];
    documents.readAssetChunk.mockImplementation(async (_path, chunk) => chunk === "source" ? encodeTriangleGlb() : chunk === IMPORTED_COLLISION_CHUNK_ID ? collision : null);
    documents.applyAssetDocumentChange.mockImplementation(async (_id, next) => { onChange(next); });
    render(
      <DocumentWorkspaceProvider documentId="model"><ModelColliderSessionProvider>
        <ModelCollidersPanel {...({} as IDockviewPanelProps)} />
      </ModelColliderSessionProvider></DocumentWorkspaceProvider>,
    );
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Regenerate" });
    expect(button.disabled).toBe(true);
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(1));
    expect(onChange.mock.lastCall![0]).toMatchObject({ importScale: 50, simpleColliders: [{ name: "Generated Collision" }] });
    expect(onChange.mock.lastCall![0]).not.toHaveProperty("fileCollision");

    // What the file itself carried, which its mesh no longer tells.
    collision = importedCollisionChunk({ simpleColliders: [{ ...mine, name: "USP_Hero", radius: 20 }], fileCollision: true }, 100).data;
    fireEvent.click(button);
    await waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
    expect(onChange.mock.lastCall![0]).toMatchObject({ fileCollision: true, simpleColliders: [{ name: "USP_Hero", radius: 10 }] });

    // Neither had anything to say: each got what its import made.
    expect(playStub.appendLog).not.toHaveBeenCalled();

    // A file that cannot be read leaves the colliders alone and says so.
    documents.readAssetChunk.mockRejectedValue(new Error("The file is gone."));
    fireEvent.click(button);
    expect((await screen.findByRole("alert")).textContent).toBe("The file is gone.");
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it.each([
    [null, 1, "made its collision from the mesh"],
    ["rig", 0, "removed its colliders"],
  ])("says in the Output Log when a Model has no copy of its file's collision meshes to regenerate (Skeleton: %s)", async (skeletonGuid, count, did) => {
    const own = createDefaultSimpleCollider("box", { id: "own", name: "UBX_Hero" });
    documents.open = [{ id: "model", ref: { path: "assets/hero.hasset", label: "Hero" }, content: { materialSlots: [], skeletonGuid, fileCollision: true, simpleColliders: [own] } }];
    documents.readAssetChunk.mockImplementation(async (_path, chunk) => chunk === "source" ? encodeTriangleGlb() : null);
    render(
      <DocumentWorkspaceProvider documentId="model"><ModelColliderSessionProvider>
        <ModelCollidersPanel {...({} as IDockviewPanelProps)} />
      </ModelColliderSessionProvider></DocumentWorkspaceProvider>,
    );
    const button = screen.getByRole<HTMLButtonElement>("button", { name: "Regenerate" });
    await waitFor(() => expect(button.disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(playStub.appendLog).toHaveBeenCalled());
    expect(playStub.appendLog.mock.calls).toEqual([[`Hero: The Model was imported without a copy of its file's collision meshes, so Regenerate ${did}. Import the file again to have them.`]]);
    expect(documents.applyAssetDocumentChange.mock.lastCall![1]).toMatchObject({ simpleColliders: { length: count } });
  });

  it("does not add Generated Collision until the Model source chunk is loaded", () => {
    render(<ColliderHarness />);
    fireEvent.click(screen.getByTestId("model-add-collider"));
    const generated = screen.getByTestId("model-add-collider-generated");
    expect(
      generated.hasAttribute("data-disabled") ||
        generated.getAttribute("aria-disabled") === "true" ||
        (generated as HTMLButtonElement).disabled,
    ).toBe(true);
    fireEvent.click(generated);
    expect(screen.getByText("No Colliders")).toBeTruthy();
  });
});

it("takes no other Import Scale while the editor is read-only, as it is while a game runs", async () => {
  const onChange = vi.fn();
  render(<ReadOnlyEditor><ModelEditor payload={{ materialSlots: [], importScale: 100 }} onChange={onChange} /></ReadOnlyEditor>);
  expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Import Scale" }).value).toBe("100");
  await tryEveryCommand();
  expect(onChange).not.toHaveBeenCalled();
}, 15_000);

it("takes no edit of a read-only Model's colliders, and neither selects nor shows one it did not add", async () => {
  const onChange = vi.fn();
  function Shown() {
    const { selectedColliderId, showCollision } = useModelColliderSession();
    return <output>{JSON.stringify({ selectedColliderId, showCollision })}</output>;
  }
  const colliders = (simpleColliders: ReturnType<typeof createDefaultSimpleCollider>[]) => (
    <ReadOnlyEditor>
      <ModelColliderSessionProvider>
        <ModelColliders payload={{ materialSlots: [], simpleColliders }} onChange={onChange} />
        <Shown />
      </ModelColliderSessionProvider>
    </ReadOnlyEditor>
  );
  const view = render(colliders([]));
  await tryEveryCommand();
  expect(screen.getByRole("status").textContent).toBe(JSON.stringify({ selectedColliderId: null, showCollision: false }));
  view.unmount();
  render(colliders([createDefaultSimpleCollider("box", { name: "Box" }), createDefaultSimpleCollider("sphere", { name: "Sphere" })]));
  await tryEveryCommand();
  expect(onChange).not.toHaveBeenCalled();
}, 15_000);
