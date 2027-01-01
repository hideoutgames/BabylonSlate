import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEmptyProject } from "@haptic/core";
import type { EngineSession } from "@haptic/render";
import { LauncherTransitionProvider, useLauncherTransition } from "../components/launcher-transition";
import { PlayProvider } from "./play-context";

// The GPU Engine and the project's documents are the external sides; the card, the Play provider and the Engine's controller are real.
const host = vi.hoisted(() => ({
  startEngine: vi.fn(),
  setTextureSizes: vi.fn(),
  registry: { list: (): unknown[] => [], getByGuid: () => undefined, getByPath: () => undefined },
  validation: { setDiagnostics: () => {}, revealDiagnostics: () => {}, setFocusDiagnostic: () => {} },
  settings: { settings: { debuggerDefaults: {}, editorTextureLodEnabled: false }, updateDebuggerDefaults: async () => {} },
}));

vi.mock("@haptic/render", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/render")>()),
  createEngineSession: host.startEngine,
  setTextureSizes: host.setTextureSizes,
}));
vi.mock("./document-context", async () => {
  const documents = { projectDocument: createEmptyProject("Test Project"), projectGuid: "project-guid", assetRegistry: host.registry, onSessionDiagnostic: () => () => {} };
  return (await import("../testing/document-context-mock")).documentContextMock(() => documents);
});
vi.mock("./validation-context", () => ({ useValidation: () => host.validation }));
vi.mock("./app-settings-context", async () => {
  const scalability = (await import("@haptic/core")).defaultScalabilitySettings();
  return { useAppSettings: () => host.settings, useScalabilitySettings: () => scalability };
});
vi.mock("../services/game-worker-host", () => ({ prewarmGameWorker: () => {}, preloadPrewarmedGameWorkerPhysics: () => {}, disposePrewarmedGameWorker: () => {} }));

beforeEach(() => { vi.stubGlobal("__HAPTIC_BUILD_LABEL__", "0.0.1 Development Build"); });
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => document.querySelector<HTMLElement>(".haptic-loading");
const frames = (count: number) => act(async () => {
  for (let index = 0; index < count; index += 1) await new Promise((resolve) => requestAnimationFrame(resolve));
});

const observable = () => ({ add: () => null, remove: () => {} });
const session = () => ({
  engine: { isDisposed: false, onContextLostObservable: observable(), onContextRestoredObservable: observable() }, dispose: () => {},
} as unknown as EngineSession);

/** Opens a project whose Engine is still starting: the open itself has settled and the editor is mounted beneath the card. */
async function openProject() {
  let finish!: (session: EngineSession) => void;
  let fail!: (error: Error) => void;
  host.startEngine.mockImplementation(() => new Promise<EngineSession>((resolve, reject) => { finish = resolve; fail = reject; }));
  function Open() {
    const { begin, settle } = useLauncherTransition();
    useEffect(() => { begin("Test Project"); settle(); }, [begin, settle]);
    return null;
  }
  render(<LauncherTransitionProvider route="editor"><Open /><PlayProvider>{null}</PlayProvider></LauncherTransitionProvider>);
  await waitFor(() => expect(host.startEngine).toHaveBeenCalled());
  await frames(6);
  return { finish: () => act(async () => finish(session())), fail: () => act(async () => fail(new Error("No GPU"))) };
}

it("keeps the project card over the editor while its Engine starts, then lets it go at once", async () => {
  const engine = await openProject();
  // Updating Rendering is up, and only the card keeps it from flashing on screen.
  expect(screen.getByTestId("project-rendering-dialog").textContent).toContain("Updating Rendering");
  expect(card()?.dataset.leaving).toBe("false");
  await engine.finish();
  expect(screen.queryByTestId("project-rendering-dialog")).toBeNull();
  await waitFor(() => expect(card()?.dataset.leaving).toBe("true"), { timeout: 500 });
});

it("lets the project card go when the Engine cannot start, so its error can be answered", async () => {
  const engine = await openProject();
  await engine.fail();
  await waitFor(() => expect(card()?.dataset.leaving).toBe("true"), { timeout: 500 });
  expect(screen.getByTestId("project-rendering-dialog").textContent).toContain("Rendering Update Failed");
});

it.each([true, false])("gives the Engine the sizes Textures have in the game, whatever the editor loads of them (Editor Texture LOD %s)", async (enabled) => {
  const pixels = { id: "pixels", kind: "pixels", sha256: "p" };
  const wall = (guid: string, payload: object, chunks: object[] = [pixels]) => ({ header: { guid, type: "Texture", payload: { width: 128, height: 64, downsample: 2, ...payload }, chunks } });
  const list = vi.spyOn(host.registry, "list").mockReturnValue([
    wall("wall", { ktx2ChunkId: "ktx2:1", ktx2Sha256: "a", ktx2Width: 64, ktx2Height: 32 }, [pixels, { id: "ktx2:1", sha256: "a" }]),
    // The editor loads its image reduced, and a game ships it whole.
    wall("not encoded", {}),
  ]);
  host.settings.settings.editorTextureLodEnabled = enabled;
  try {
    const engine = await openProject();
    await engine.finish();
    expect(Object.fromEntries(host.setTextureSizes.mock.lastCall![1] as Map<string, unknown>)).toEqual({ wall: { width: 64, height: 32 }, "not encoded": { width: 128, height: 64 } });
  } finally {
    list.mockRestore();
    host.settings.settings.editorTextureLodEnabled = false;
  }
});
