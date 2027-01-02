import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { ModelPreviewCanvas } from "./model-preview-canvas";

/** A model of 0.5 by 1.8 by 0.25 units in its file. The scene needs a GPU, so the render package is replaced at that boundary. */
const harness = vi.hoisted(() => ({ loads: 0, hasMesh: true }));
vi.mock("@haptic/render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render")>()),
  createMaterialPreviewPresenter: () => ({ present: () => {}, setFrozen: () => {}, setStaticContent: () => {}, dispose: () => {} }),
  createModelPreviewScene: () => ({ scene: {}, camera: {}, mesh: {}, renderer: {}, dispose: () => {} }),
  createGizmoHost: () => new Proxy({}, { get: () => () => null }),
  installPreviewEnvironment: () => {},
  setSceneRenderSettings: () => {},
  ViewportShadingOverlay: class { setMode() {} apply() {} dispose() {} },
  attachMaterialPreviewGestures: () => ({ dispose: () => {}, zoomDrive: null }),
  loadModelPreviewSource: async (_host: unknown, _bytes: unknown, first: number) => {
    harness.loads += 1;
    let scale = first;
    return { hasMesh: harness.hasMesh, animationGroups: [], meshes: [], dispose: () => {}, setImportScale: (next: number) => { scale = next; },
      size: () => harness.hasMesh ? { x: 0.5 * scale, y: 1.8 * scale, z: 0.25 * scale } : null };
  },
}));
vi.mock("../context/play-context", () => ({ useOptionalPlay: () => play }));
const play = { ensureSharedEngine: () => ({ onContextRestoredObservable: { add: () => null, remove: () => {} } }) };
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({})));
vi.mock("../lib/use-model-slot-materials", () => {
  const release = () => {};
  return { useModelSlotMaterials: () => ({ release, ready: true, error: null }) };
});
afterEach(() => { cleanup(); harness.loads = 0; harness.hasMesh = true; });

const bytes = new Uint8Array([1]);
const canvas = (importScale: number) => <ModelPreviewCanvas payload={{ materialSlots: [], importScale }} sourceBytes={bytes} active />;

it("says how large the Model is in centimetres, and follows Import Scale, which the picture does not show", async () => {
  const { rerender } = render(canvas(100));
  const size = await screen.findByTestId("model-preview-size");
  expect(size.textContent).toBe("Width 50, Height 180, Depth 25 cm");
  rerender(canvas(2.54));
  expect(size.textContent).toBe("Width 1.27, Height 4.572, Depth 0.635 cm");
  rerender(canvas(123456));
  expect(size.textContent).toBe("Width 61728, Height 222221, Depth 30864 cm");
  expect(harness.loads).toBe(1);
});

it("says no size of a file that draws nothing, such as an animation library", async () => {
  harness.hasMesh = false;
  render(canvas(100));
  await vi.waitFor(() => expect(harness.loads).toBe(1));
  await Promise.resolve();
  expect(screen.queryByTestId("model-preview-size")).toBeNull();
});
