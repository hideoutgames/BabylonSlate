import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { BlendSpacePayload } from "@haptic/assets";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { BlendSpaceEditingProvider } from "../context/blend-space-editing-context";
import { AssetOpenProvider } from "@haptic/editor-kit";
import { BlendSpaceAnimationsPanel, BlendSpaceDetailsPanel, BlendSpaceGridPanel } from "./blend-space-editor";
import { ReadOnlyEditor, tryEveryCommand } from "../testing/try-every-command";

const harness = vi.hoisted(() => ({
  kind: "blend-space" as "blend-space" | "sprite-blend-space",
  content: {} as Record<string, unknown>,
  applyAssetDocumentChange: vi.fn<(id: string, next: Record<string, unknown>, mergeKey?: string) => Promise<boolean>>(async () => true),
  openAsset: vi.fn<(guid: string) => void>(),
}));

const assets = [
  { path: "assets/Walk.hasset", header: { guid: "walk", name: "Hero_Walk", type: "Animation", payload: { clipName: "Walk", skeletonGuid: "rig" } } },
  { path: "assets/Run.hasset", header: { guid: "run", name: "Hero_Run", type: "Animation", payload: { clipName: "Run", skeletonGuid: "rig" } } },
  { path: "assets/Other.hasset", header: { guid: "other", name: "Large_Walk", type: "Animation", payload: { clipName: "Walk", skeletonGuid: "large" } } },
  { path: "assets/Rig.hasset", header: { guid: "rig", name: "Hero_Skeleton", type: "Skeleton", payload: {} } },
  { path: "assets/RobotIdle.hasset", header: { guid: "robot-idle", name: "Robot_Idle", type: "SpriteAnimation", payload: {} } },
  { path: "assets/RobotWalk.hasset", header: { guid: "robot-walk", name: "Robot_Walk", type: "SpriteAnimation", payload: {} } },
];

vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    assetRegistry: {
      list: () => assets,
      getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
    },
    openDocuments: [{ id: "bs", ref: { kind: harness.kind, path: "assets/Loco.blendspace.hasset" }, content: harness.content }],
    applyAssetDocumentChange: harness.applyAssetDocumentChange,
  })),
);

function payload(extra: Partial<BlendSpacePayload> = {}): BlendSpacePayload {
  return {
    skeletonGuid: "rig",
    previewModelGuid: null,
    axes: [{ name: "Speed", min: 0, max: 6, gridDivisions: 6, smoothingSeconds: 0, wrap: false }],
    samples: [
      { animationGuid: "walk", x: 2, y: 0, rateScale: 1 },
      { animationGuid: "run", x: 6, y: 0, rateScale: 1 },
    ],
    eventMode: "highestWeight",
    ...extra,
  };
}

const panelProps = {} as IDockviewPanelProps;

const panels = () => (
  <AssetOpenProvider value={{ canOpen: () => true, openAsset: harness.openAsset }}>
    <DocumentWorkspaceProvider documentId="bs">
      <BlendSpaceEditingProvider>
        <BlendSpaceGridPanel {...panelProps} />
        <BlendSpaceAnimationsPanel {...panelProps} />
        <BlendSpaceDetailsPanel {...panelProps} />
      </BlendSpaceEditingProvider>
    </DocumentWorkspaceProvider>
  </AssetOpenProvider>
);

function renderPanels() {
  return render(panels());
}

/** jsdom has no PointerEvent, so a pointer event is a MouseEvent carrying a pointer id and type. */
function pointer(target: Element, type: "pointerdown" | "pointermove" | "pointerup", clientX: number, clientY: number, pointerId: number) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "pointerId", { value: pointerId });
  Object.defineProperty(event, "pointerType", { value: "mouse" });
  act(() => {
    target.dispatchEvent(event);
  });
}

const lastWrite = () => harness.applyAssetDocumentChange.mock.calls.at(-1)?.[1] as unknown as BlendSpacePayload;

beforeEach(() => {
  // jsdom lays nothing out: give the Grid a 400 × 300 box.
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(400);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(300);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 300));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  harness.applyAssetDocumentChange.mockClear();
  harness.openAsset.mockClear();
  harness.kind = "blend-space";
});

describe("Blend Space editor", () => {
  it("draws each sample on the Grid with its Animation's name, and the weights at the preview point", () => {
    harness.content = payload() as unknown as Record<string, unknown>;
    renderPanels();
    expect(screen.getByTestId("blend-space-grid").getAttribute("data-axes")).toBe("1");
    expect(screen.getByTestId("blend-space-sample-0").getAttribute("data-x")).toBe("2");
    expect(screen.getByTestId("blend-space-sample-1").textContent).toContain("Hero_Run");
    // The preview point starts at the axis minimum, where Walk (the nearest sample) plays alone.
    expect(screen.getByTestId("blend-space-weights").textContent).toBe("X 0Hero_Walk1.00");
  });

  it("moves the preview point where the Grid is clicked and weighs the samples there", () => {
    harness.content = payload() as unknown as Record<string, unknown>;
    renderPanels();
    // The plot spans x 48 … 380 for 0 … 6: 4 sits at 48 + 332 × 4/6.
    pointer(screen.getByTestId("blend-space-grid"), "pointerdown", 48 + (332 * 4) / 6, 150, 1);
    expect(screen.getByTestId("blend-space-grid").getAttribute("data-point-x")).toBe("4");
    expect(screen.getByTestId("blend-space-weights").textContent).toBe("X 4Hero_Walk0.50Hero_Run0.50");
  });

  it("lists only Animations on the Blend Space's Skeleton, and adds one at the preview point", () => {
    harness.content = payload({ samples: [] }) as unknown as Record<string, unknown>;
    renderPanels();
    expect(screen.queryByTestId("blend-space-animation-other")).toBeNull();
    fireEvent.click(screen.getByTestId("blend-space-add-run"));
    expect(lastWrite().samples).toEqual([{ animationGuid: "run", x: 0, y: 0, rateScale: 1 }]);
  });

  it("opens an Animation on a double-click or double-tap of its row, but not from Add at Preview Point", () => {
    harness.content = payload({ samples: [] }) as unknown as Record<string, unknown>;
    renderPanels();
    const row = screen.getByTestId("blend-space-animation-walk");
    fireEvent.click(row, { detail: 1 });
    expect(harness.openAsset).not.toHaveBeenCalled();
    fireEvent.click(row, { detail: 2 });
    expect(harness.openAsset).toHaveBeenCalledWith("walk");
    // Two taps (each detail 1) inside the double-tap window.
    harness.openAsset.mockClear();
    const run = screen.getByTestId("blend-space-animation-run");
    fireEvent.click(run, { detail: 1 });
    fireEvent.click(run, { detail: 1 });
    expect(harness.openAsset).toHaveBeenCalledWith("run");
    harness.openAsset.mockClear();
    fireEvent.click(screen.getByTestId("blend-space-add-run"), { detail: 1 });
    fireEvent.click(screen.getByTestId("blend-space-add-run"), { detail: 2 });
    expect(harness.openAsset).not.toHaveBeenCalled();
  });

  it("drags a sample along the grid, snapped, as one undo step", () => {
    harness.content = payload() as unknown as Record<string, unknown>;
    renderPanels();
    const grid = screen.getByTestId("blend-space-grid");
    pointer(screen.getByTestId("blend-space-sample-0"), "pointerdown", 159, 150, 2);
    pointer(grid, "pointermove", 48 + (332 * 3.2) / 6, 150, 2);
    pointer(grid, "pointerup", 48 + (332 * 3.2) / 6, 150, 2);
    expect(lastWrite().samples[0]).toMatchObject({ animationGuid: "walk", x: 3 });
    expect(harness.applyAssetDocumentChange.mock.calls.at(-1)?.[2]).toMatch(/^blend-space:sample:0:/);
  });

  it("edits the selected sample in the Inspector and removes it with Delete on the Grid", () => {
    harness.content = payload() as unknown as Record<string, unknown>;
    renderPanels();
    expect(screen.getByTestId("blend-space-no-sample")).toBeTruthy();
    pointer(screen.getByTestId("blend-space-sample-1"), "pointerdown", 380, 150, 3);
    const sample = screen.getByTestId("blend-space-sample");
    fireEvent.change(within(sample).getByTestId("property-sample-rate"), { target: { value: "1.5" } });
    expect(lastWrite().samples[1]).toMatchObject({ animationGuid: "run", rateScale: 1.5 });
    fireEvent.keyDown(screen.getByTestId("blend-space-grid"), { key: "Delete" });
    expect(lastWrite().samples.map((entry) => entry.animationGuid)).toEqual(["walk"]);
  });

  it("sets whose Animation Events fire with Event Mode", () => {
    harness.content = payload() as unknown as Record<string, unknown>;
    renderPanels();
    fireEvent.click(within(screen.getByTestId("blend-space-settings")).getByRole("combobox", { name: "Event Mode" }));
    const option = screen.getByRole("option", { name: "All" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    expect(lastWrite().eventMode).toBe("all");
  });

  it("adds a second axis from the Inspector", () => {
    harness.content = payload() as unknown as Record<string, unknown>;
    renderPanels();
    fireEvent.click(screen.getByTestId("blend-space-axes-two"));
    expect(lastWrite().axes.map((axis) => axis.name)).toEqual(["Speed", "Direction"]);
    // The samples stay on the middle line the one-axis Grid drew them on.
    expect(lastWrite().samples.map((entry) => entry.y)).toEqual([0, 0]);
  });

describe("Sprite Blend Space editor", () => {
  const sprite = (extra: Record<string, unknown> = {}) => ({
    axes: [{ name: "Speed", min: 0, max: 2, gridDivisions: 2, smoothingSeconds: 0, wrap: false }],
    samples: [
      { animationGuid: "robot-idle", x: 0, y: 0, rateScale: 1 },
      { animationGuid: "robot-walk", x: 1, y: 0, rateScale: 1 },
    ],
    hysteresis: 0.05,
    keepTime: true,
    ...extra,
  });

  it("offers Sprite Animations, and names the nearest sample alone at the preview point", () => {
    harness.kind = "sprite-blend-space";
    harness.content = sprite();
    renderPanels();
    expect(screen.getByTestId("blend-space-animation-robot-walk")).toBeTruthy();
    expect(screen.queryByTestId("blend-space-animation-walk")).toBeNull();
    // At 0.8 Walk is nearest: it plays alone, with no triangles to blend.
    pointer(screen.getByTestId("blend-space-grid"), "pointerdown", 48 + (332 * 0.8) / 2, 150, 4);
    expect(screen.getByTestId("blend-space-weights").textContent).toBe("X 0.80Robot_Walk1.00");
  });

  it("edits Hysteresis and Keep Time instead of a Skeleton", () => {
    harness.kind = "sprite-blend-space";
    harness.content = sprite();
    renderPanels();
    const settings = screen.getByTestId("blend-space-settings");
    expect(within(settings).queryByTestId("property-row-skeleton")).toBeNull();
    // The row's label wraps the checkbox, so jsdom toggles it through its input.
    fireEvent.click(within(settings).getByTestId("property-row-keep-time").querySelector("input")!);
    expect(lastWrite()).toMatchObject({ keepTime: false });
    fireEvent.change(within(settings).getByTestId("property-hysteresis"), { target: { value: "0.2" } });
    expect(lastWrite()).toMatchObject({ hysteresis: 0.2, keepTime: true });
  });
});
});

it("takes no edit of a read-only Blend Space", async () => {
  harness.content = payload() as unknown as Record<string, unknown>;
  harness.applyAssetDocumentChange.mockClear();
  render(<ReadOnlyEditor>{panels()}</ReadOnlyEditor>);
  await tryEveryCommand();
  for (const element of document.querySelectorAll("[data-testid^='blend-space-sample-']")) {
    fireEvent.pointerDown(element, { pointerId: 1 });
    fireEvent.keyDown(screen.getByTestId("blend-space-grid"), { key: "Delete" });
  }
  expect(harness.applyAssetDocumentChange).not.toHaveBeenCalled();
}, 15_000);
