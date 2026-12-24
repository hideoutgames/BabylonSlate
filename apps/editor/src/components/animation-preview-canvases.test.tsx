import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import type { AnimEvalState } from "@haptic/anim-graph";
import { AnimationPreviewClock } from "../lib/animation-preview-clock";
import { AnimationPreviewCanvas } from "./animation-preview-canvas";
import { AnimGraphPreviewCanvas } from "./anim-graph-preview-canvas";

/**
 * How the two animation canvases present: what plays by itself as motion, which leaves an idle preview at its lower
 * rate, and what the person changed as a forced frame. The scenes and the poses need a GPU, so the render package is
 * replaced at that boundary.
 */
const harness = vi.hoisted(() => ({
  present: vi.fn(),
  play: { ensureSharedEngine: () => ({ onContextRestoredObservable: { add: () => null, remove: () => {} } }) },
  group: { name: "Walk", from: 0, to: 60, targetedAnimations: [{ animation: { framePerSecond: 60 } }] },
}));

vi.mock("@haptic/render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render")>()),
  createMaterialPreviewPresenter: () => ({ present: harness.present, setFrozen: () => {}, setStaticContent: () => {}, dispose: () => {} }),
  createModelPreviewScene: () => ({ scene: {}, camera: {}, mesh: {}, dispose: () => {} }),
  installPreviewEnvironment: () => {},
  setSceneRenderSettings: () => {},
  loadModelPreviewSource: async () => ({ hasMesh: true, animationGroups: [harness.group], dispose: () => {} }),
  attachMaterialPreviewGestures: () => ({ dispose: () => {}, zoomDrive: null }),
  attachSkeletonPreview: () => ({ dispose: () => {} }),
  createEditorGrid: () => ({ sync: () => {}, dispose: () => {} }),
  bindPoseClip: (group: unknown) => ({ group, from: 0, to: 60, dispose: () => {} }),
  poseRigFor: () => ({}),
  previewRigRoot: () => ({}),
  applyPoseClip: () => {},
  applyAnimStateToScene: () => {},
}));
vi.mock("../context/play-context", () => ({ useOptionalPlay: () => harness.play }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({})));
vi.mock("../lib/use-model-slot-materials", () => {
  const release = () => {};
  return { useModelSlotMaterials: () => ({ release }) };
});

let frames: Map<number, FrameRequestCallback>;
beforeEach(() => {
  frames = new Map();
  let id = 1;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.set(id, callback); return id++; });
  vi.stubGlobal("cancelAnimationFrame", (handle: number) => frames.delete(handle));
  harness.present.mockClear();
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

/** Runs one frame and says how it was presented. */
function frame(): { force?: boolean; motion?: boolean } {
  harness.present.mockClear();
  act(() => {
    const queued = [...frames.values()];
    frames.clear();
    for (const callback of queued) callback(performance.now());
  });
  const options = (harness.present.mock.lastCall?.[0] ?? {}) as { force?: boolean; motion?: boolean };
  return { force: options.force === true, motion: options.motion === true };
}

it("plays an Animation on as motion, and presents its transport and a scrub as something the person did", async () => {
  const clock = new AnimationPreviewClock(1000);
  const bytes = new Uint8Array([1]);
  render(<AnimationPreviewCanvas sourceBytes={bytes} materialSlots={[]} clipName="Walk" clock={clock} active />);
  await waitFor(() => expect(frames.size).toBe(1));
  frame();
  act(() => clock.advance(16));
  expect(frame()).toEqual({ force: false, motion: true });
  expect(frame()).toEqual({ force: false, motion: false });
  act(() => clock.seek(500));
  expect(frame()).toEqual({ force: true, motion: true });
  act(() => clock.setPlaying(true));
  expect(frame()).toEqual({ force: true, motion: false });
  act(() => clock.advance(16));
  expect(frame()).toEqual({ force: false, motion: true });
});

it("plays an Animation Graph on as motion, and presents what its session says the person changed as a forced frame", async () => {
  const listeners = new Set<() => void>();
  const session = {
    changes: 0,
    state: null as AnimEvalState | null,
    evaluate() {
      this.state = { stateId: "idle", normalisedTime: 0, blendWeights: {}, layers: [], facts: { justFinished: false, justLooped: false } } as unknown as AnimEvalState;
      for (const listener of listeners) listener();
    },
  };
  const bytes = new Uint8Array([1]);
  render(<AnimGraphPreviewCanvas
    modelBytes={bytes} materialSlots={[]} importScale={1} clips={[]} readModelBytes={async () => bytes} skeletonKind={null} showBones={false}
    getState={() => session.state} changes={() => session.changes} active
    subscribe={(listener) => { listeners.add(listener); return () => listeners.delete(listener); }}
  />);
  await waitFor(() => expect(frames.size).toBe(1));
  frame();
  act(() => session.evaluate());
  expect(frame()).toEqual({ force: false, motion: true });
  expect(frame()).toEqual({ force: false, motion: false });
  act(() => { session.changes += 1; session.evaluate(); });
  expect(frame()).toEqual({ force: true, motion: true });
  act(() => session.evaluate());
  expect(frame()).toEqual({ force: false, motion: true });
});
