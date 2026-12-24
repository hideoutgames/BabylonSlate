import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, engineCommandBus } from "@haptic/core";
import { flushNavBakeForSave } from "../lib/nav-bake-save";
import type { ProjectSceneWriter } from "../services/project-write-admission";
import { DocumentWorkspaceProvider } from "./document-workspace-context";
import { NavBakeProvider, useOptionalNavBake, type NavBakeCollector, type NavBakeContextValue } from "./nav-bake-context";

const harness = vi.hoisted(() => ({ documents: [] as unknown[], generate: async (): Promise<Uint8Array> => new Uint8Array() }));
vi.mock("./document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({ openDocuments: harness.documents })));
// The bake runs Recast in a real worker, which jsdom has none of.
vi.mock("../services/nav-bake-worker-host", () => ({ createNavBakeWorker: () => ({ generate: () => harness.generate(), terminate: () => {} }) }));

const floor = { positions: [0, 0, 0, 1, 0, 0, 1, 0, 1], indices: [0, 2, 1] };
const written = vi.fn(async () => {});
const writer = { writeSceneNavmeshChunk: written } as unknown as ProjectSceneWriter;
const save = () => act(() => flushNavBakeForSave(writer));
let navBake: NavBakeContextValue;
function Probe() {
  navBake = useOptionalNavBake()!;
  return null;
}

beforeEach(() => {
  const properties = { autoBakeOnSave: true };
  harness.generate = async () => new Uint8Array([7]);
  harness.documents = [{
    id: "scene:Main", ref: { kind: "scene", path: "assets/Main.scene.hasset", label: "Main" },
    content: { ...createDefaultScene(), actors: [createActor("nav", "NavMesh", { components: [{ id: "nav", classId: "NavMeshComponent", properties }] })] },
  }];
  render(<DocumentWorkspaceProvider documentId="scene:Main"><NavBakeProvider><Probe /></NavBakeProvider></DocumentWorkspaceProvider>);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  written.mockClear();
});

it("keeps the last navmesh on a save without a loaded Viewport, and bakes on the next one with it", async () => {
  const logs: string[] = [];
  const unsubscribe = engineCommandBus.subscribe((command) => { if (command.type === "log") logs.push(command.message); });
  let loaded = false;
  await save();
  // A Viewport hidden behind Script mode stays registered, but Play may have released its view.
  act(() => navBake.registerCollector({ ready: () => loaded, collect: () => floor } satisfies NavBakeCollector));
  await save();
  expect(screen.queryByTestId("nav-bake-dialog")).toBeNull();
  expect(written).not.toHaveBeenCalled();
  expect(logs).toEqual(Array(2).fill("Auto Bake on Save kept the last navmesh of Main: its Viewport is not loaded."));
  unsubscribe();
  loaded = true;
  await save();
  expect(written).toHaveBeenCalledWith("assets/Main.scene.hasset", new Uint8Array([7]), expect.anything());
  await waitFor(() => expect(screen.queryByTestId("nav-bake-dialog")).toBeNull());
});

it("shows a bake error that says it aborted, and says when a bake needs the Viewport", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await act(() => navBake.startBake({}));
  expect(screen.getByTestId("nav-bake-phase").textContent).toBe("The Scene's Viewport is not loaded. Show it, then bake again.");
  harness.generate = async () => { throw new Error("Aborted(OOM)"); };
  act(() => navBake.registerCollector({ ready: () => true, collect: () => floor }));
  await save();
  expect(screen.getByTestId("nav-bake-phase").textContent).toBe("Aborted(OOM)");
});
