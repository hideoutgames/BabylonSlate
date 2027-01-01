import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { buildMinimalGlbFixture } from "@haptic/assets/test-support/glb-fixtures";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { SkeletonEditingProvider } from "../context/skeleton-editing-context";
import { SkeletonDetailsPanel, SkeletonPreviewPanel } from "./skeleton-editor";
import { whatEdits } from "../testing/try-every-command";

const documents = vi.hoisted(() => ({
  open: [] as { id: string; ref: { path: string }; content: Record<string, unknown> }[],
  assets: [] as { path: string; header: { guid: string; name: string; type: string; payload: Record<string, unknown> } }[],
  readAssetChunk: vi.fn<(path: string, chunkId: string) => Promise<Uint8Array | null>>(async () => null),
  applyAssetDocumentChange: vi.fn<(id: string, next: Record<string, unknown>) => Promise<boolean>>(async () => true),
}));

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    assetRegistry: {
      list: () => documents.assets,
      getByGuid: (guid: string) => documents.assets.find((asset) => asset.header.guid === guid),
      getByPath: (path: string) => documents.assets.find((asset) => asset.path === path),
    },
    applyAssetDocumentChange: documents.applyAssetDocumentChange,
    openDocuments: documents.open,
    readAssetChunk: documents.readAssetChunk,
  })),
);

afterEach(() => {
  cleanup();
  documents.open = [];
  documents.assets = [];
  documents.readAssetChunk.mockReset();
  documents.applyAssetDocumentChange.mockReset().mockImplementation(async () => true);
});

const bone = (name: string, parent: string | null, position = [0, 0.3, 0]) =>
  ({ name, parent, position, rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
const HERO_SKELETON = {
  modelGuid: "hero",
  kind: "skin",
  bones: [bone("hips", null, [0, 1, 0]), bone("spine", "hips"), bone("head", "spine"), bone("leg", "hips")],
};
const skeletonAsset = { path: "assets/Hero_Skeleton.hasset", header: { guid: "rig-guid", name: "Hero_Skeleton", type: "Skeleton", payload: HERO_SKELETON } };
const model = (guid: string, name: string, skeletonGuid: string | null) =>
  ({ path: `assets/${name}.hasset`, header: { guid, name, type: "Model", payload: { materialSlots: [], skeletonGuid } } });

const panelProps = {} as IDockviewPanelProps;

/** jsdom has no PointerEvent; a MouseEvent with pointer fields drives TreeView. */
function tapRow(id: string): void {
  const row = screen.getByTestId(`tree-row-${id}`);
  for (const type of ["pointerdown", "pointerup"]) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 });
    Object.defineProperty(event, "pointerId", { value: 1 });
    Object.defineProperty(event, "pointerType", { value: "mouse" });
    Object.defineProperty(event, "isPrimary", { value: true });
    act(() => { row.dispatchEvent(event); });
  }
}

describe("Skeleton editor", () => {
  it("highlights the bone selected in the Inspector in the Preview, and clears it on a second tap", async () => {
    documents.open = [{
      id: "rig",
      ref: { path: "assets/Hero_Skeleton.hasset" },
      content: HERO_SKELETON,
    }];
    documents.assets = [skeletonAsset, model("hero", "Hero", "rig-guid")];
    documents.readAssetChunk.mockResolvedValue(buildMinimalGlbFixture());
    render(
      <DocumentWorkspaceProvider documentId="rig">
        <SkeletonEditingProvider>
          <SkeletonDetailsPanel {...panelProps} />
          <SkeletonPreviewPanel {...panelProps} />
        </SkeletonEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    const canvas = await screen.findByTestId("skeleton-preview-canvas");
    expect(canvas.getAttribute("data-selected-bone")).toBeNull();

    tapRow("spine");
    expect(canvas.getAttribute("data-selected-bone")).toBe("spine");

    tapRow("spine");
    expect(canvas.getAttribute("data-selected-bone")).toBeNull();
  });

  it("lists bones as a tree, shows the selected bone's rest pose, and collapses a branch", () => {
    documents.open = [{ id: "rig", ref: { path: "assets/Hero_Skeleton.hasset" }, content: HERO_SKELETON }];
    documents.assets = [skeletonAsset, model("hero", "Hero", "rig-guid")];
    render(
      <DocumentWorkspaceProvider documentId="rig">
        <SkeletonEditingProvider>
          <SkeletonDetailsPanel {...panelProps} />
        </SkeletonEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    const rows = () => screen.getAllByTestId(/^tree-row-/).map((row) => row.getAttribute("data-testid")!.slice("tree-row-".length));
    expect(rows()).toEqual(["hips", "spine", "head", "leg"]);
    expect(screen.queryByTestId("skeleton-bone-details")).toBeNull();

    tapRow("spine");
    const details = screen.getByTestId("skeleton-bone-details");
    expect(details.textContent).toContain("Parent");
    expect(details.textContent).toContain("hips");
    expect(details.textContent).toContain("Rest Position");

    act(() => { screen.getByTestId("tree-row-spine").querySelector<HTMLElement>("[data-tree-disclosure], button")?.click(); });
    expect(rows()).toEqual(["hips", "spine", "leg"]);
  });

  it("offers only Models on this Skeleton as the Preview Model and counts its Models and Animations", () => {
    documents.open = [{ id: "rig", ref: { path: "assets/Hero_Skeleton.hasset" }, content: HERO_SKELETON }];
    documents.assets = [
      skeletonAsset,
      model("hero", "Hero", "rig-guid"),
      model("rogue", "Rogue", "rig-guid"),
      model("crate", "Crate", null),
      { path: "assets/Hero_Walk.hasset", header: { guid: "walk", name: "Hero_Walk", type: "Animation", payload: { clipName: "Walk", modelGuid: "hero", skeletonGuid: "rig-guid" } } },
    ];
    render(
      <DocumentWorkspaceProvider documentId="rig">
        <SkeletonEditingProvider>
          <SkeletonDetailsPanel {...panelProps} />
        </SkeletonEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    const editor = screen.getByTestId("skeleton-editor");
    expect(editor.textContent).toMatch(/Models\s*2/);
    expect(editor.textContent).toMatch(/Animations\s*1/);
    act(() => { screen.getByTestId("property-model").click(); });
    const picker = screen.getByTestId("skeleton-preview-model-picker");
    expect(picker.textContent).toContain("Rogue");
    expect(picker.textContent).not.toContain("Crate");
    act(() => { screen.getByText("Rogue").click(); });
    expect(documents.applyAssetDocumentChange).toHaveBeenCalledWith("rig", expect.objectContaining({ modelGuid: "rogue" }), undefined);
  });

  it("adds a socket to the selected bone, lists it under the bone and edits, renames, duplicates and removes it", async () => {
    const withSocket = { ...HERO_SKELETON, sockets: [{ name: "Grip", bone: "spine", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }] };
    documents.open = [{ id: "rig", ref: { path: "assets/Hero_Skeleton.hasset" }, content: withSocket }];
    documents.assets = [skeletonAsset, model("hero", "Hero", "rig-guid")];
    documents.readAssetChunk.mockResolvedValue(buildMinimalGlbFixture());
    render(
      <DocumentWorkspaceProvider documentId="rig">
        <SkeletonEditingProvider>
          <SkeletonDetailsPanel {...panelProps} />
          <SkeletonPreviewPanel {...panelProps} />
        </SkeletonEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    const rows = () => screen.getAllByTestId(/^tree-row-/).map((row) => row.getAttribute("data-testid")!.slice("tree-row-".length));
    expect(rows()).toEqual(["hips", "spine", "socket:Grip", "head", "leg"]);
    const canvas = await screen.findByTestId("skeleton-preview-canvas");
    expect(canvas.getAttribute("data-sockets")).toBe("1");

    // A bone offers Add Socket: a new socket on it, named after it, at the bone.
    tapRow("head");
    act(() => { screen.getByTestId("skeleton-add-socket").click(); });
    const added = documents.applyAssetDocumentChange.mock.calls.at(-1)![1] as typeof withSocket;
    expect(added.sockets.at(-1)).toEqual({ name: "head_Socket", bone: "head", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });

    // Selecting the socket shows its rows; the Preview gets it as the gizmo's target.
    tapRow("socket:Grip");
    expect(canvas.getAttribute("data-selected-socket")).toBe("Grip");
    // A press on the Preview, which may pick another socket or drag the gizmo, first ends a value being typed.
    const x = screen.getByTestId<HTMLInputElement>("property-socket-position-x");
    fireEvent.change(x, { target: { value: "1+2" } });
    act(() => dispatchPointerEvent(canvas, "pointerdown"));
    expect(documents.applyAssetDocumentChange.mock.calls.at(-1)![1]).toMatchObject({ sockets: [{ name: "Grip", position: [3, 0, 0] }] });
    expect(x.value).not.toBe("1+2");
    const details = screen.getByTestId("skeleton-socket-details");
    expect(details.textContent).toContain("Bone");
    expect(details.textContent).toContain("Position");
    expect(screen.queryByTestId("skeleton-bone-details")).toBeNull();

    // Duplicate Socket copies it, on the same bone, under the next free name.
    act(() => { screen.getByTestId("skeleton-duplicate-socket").click(); });
    const duplicated = documents.applyAssetDocumentChange.mock.calls.at(-1)![1] as typeof withSocket;
    expect(duplicated.sockets).toEqual([withSocket.sockets[0], { ...withSocket.sockets[0], name: "Grip_1" }]);
    tapRow("socket:Grip");

    act(() => { screen.getByTestId("skeleton-remove-socket").click(); });
    const removed = documents.applyAssetDocumentChange.mock.calls.at(-1)![1] as typeof withSocket;
    expect(removed.sockets).toEqual([]);
    expect(canvas.getAttribute("data-selected-socket")).toBeNull();
  });

  it("applies a socket's typed name when the edit ends and says why it refuses a taken one", () => {
    const socket = { name: "Grip", bone: "spine", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    documents.open = [{ id: "rig", ref: { path: "assets/Hero_Skeleton.hasset" }, content: { ...HERO_SKELETON, sockets: [socket] } }];
    documents.assets = [skeletonAsset, model("hero", "Hero", "rig-guid")];
    render(
      <DocumentWorkspaceProvider documentId="rig">
        <SkeletonEditingProvider>
          <SkeletonDetailsPanel {...panelProps} />
        </SkeletonEditingProvider>
      </DocumentWorkspaceProvider>,
    );
    tapRow("socket:Grip");
    const field = () => screen.getByTestId<HTMLInputElement>("property-socket-name");
    fireEvent.change(field(), { target: { value: "head" } });
    fireEvent.blur(field());
    expect(documents.applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("head");

    // The first letter of a longer name renames nothing: the row would close on the socket it no longer finds.
    fireEvent.change(field(), { target: { value: "W" } });
    expect(documents.applyAssetDocumentChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(field(), { target: { value: "Weapon" } });
    fireEvent.blur(field());
    expect(documents.applyAssetDocumentChange).toHaveBeenCalledTimes(1);
    expect(documents.applyAssetDocumentChange.mock.calls[0]![1]).toMatchObject({ sockets: [{ name: "Weapon", bone: "spine" }] });
  });

  it("turns a socket only on the axis typed, past 90 degrees", () => {
    const socket = { name: "Grip", bone: "spine", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] };
    const show = (content: Record<string, unknown>) => {
      documents.open = [{ id: "rig", ref: { path: "assets/Hero_Skeleton.hasset" }, content }];
      return (
        <DocumentWorkspaceProvider documentId="rig">
          <SkeletonEditingProvider>
            <SkeletonDetailsPanel {...panelProps} />
          </SkeletonEditingProvider>
        </DocumentWorkspaceProvider>
      );
    };
    documents.assets = [skeletonAsset, model("hero", "Hero", "rig-guid")];
    const view = render(show({ ...HERO_SKELETON, sockets: [socket] }));
    tapRow("socket:Grip");
    const axis = (name: string) => screen.getByTestId<HTMLInputElement>(`property-socket-rotation-${name}`);
    for (const value of ["95", "120"]) {
      fireEvent.change(axis("x"), { target: { value } });
      view.rerender(show(documents.applyAssetDocumentChange.mock.calls.at(-1)![1]));
      fireEvent.blur(axis("x"));
    }
    expect(["x", "y", "z"].map((name) => Number.parseFloat(axis(name).value))).toEqual([120, 0, 0]);
  });
});

it.each([
  ["a bone", [], ["choice: HeroModel, assets/Hero.hasset", "Add Socket"]],
  ["a socket", [{ name: "Foot", bone: "leg", position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }], ["field: Rename Foot", "choice: hips", "Duplicate Socket", "Remove Socket"]],
])("takes no edit of a read-only Skeleton with %s selected", async (_name, sockets, expected) => {
  let redraw = () => {};
  /** Keeps the edits: a renamed socket stays selected under its new name. */
  function Host() {
    const [, setDrawn] = useState(0);
    redraw = () => setDrawn((count) => count + 1);
    return (
      <DocumentWorkspaceProvider documentId="rig">
        <SkeletonEditingProvider>
          <SkeletonDetailsPanel {...panelProps} />
        </SkeletonEditingProvider>
      </DocumentWorkspaceProvider>
    );
  }
  // The last row stays selected, and its commands are tried then: the last bone, or the socket under it.
  const content = { ...HERO_SKELETON, sockets };
  documents.open = [{ id: "rig", ref: { path: "assets/Hero_Skeleton.hasset" }, content }];
  documents.assets = [skeletonAsset, model("hero", "Hero", "rig-guid")];
  documents.applyAssetDocumentChange.mockImplementation(async (_id, next) => {
    documents.open = [{ ...documents.open[0]!, content: next }];
    redraw();
    return true;
  });
  const { readOnly, unreached } = await whatEdits(() => <Host />, () => documents.applyAssetDocumentChange.mock.calls.length, expected);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
});
