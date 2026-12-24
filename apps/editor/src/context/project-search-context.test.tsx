import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { SearchEntry } from "@haptic/assets";
import type { DocumentRef } from "@haptic/core";
import { ProjectSearchProvider, useProjectSearch } from "./project-search-context";

const state = vi.hoisted(() => ({
  open: vi.fn<(ref: DocumentRef) => Promise<void>>(),
  dismissed: new Set<() => void>(),
  focus: null as { nodeId?: string } | null,
}));

vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocument: state.open,
  onSceneLoadDismissed: (listener: () => void) => {
    state.dismissed.add(listener);
    return () => { state.dismissed.delete(listener); };
  },
})));
vi.mock("./validation-context", () => ({
  useValidation: () => ({ setFocusDiagnostic: (next: { nodeId?: string } | null) => { state.focus = next; } }),
}));

let search: ReturnType<typeof useProjectSearch>;
function Probe() {
  search = useProjectSearch();
  return null;
}

const entry = (target: SearchEntry["target"]): SearchEntry => ({ id: JSON.stringify(target), kind: "graph-node", label: "Result", keywords: [], target });
const scriptNode = (graphPath: string, nodeId: string) => entry({ kind: "graph-node", graphPath, host: "Class", nodeId });
const actor = entry({ kind: "scene-actor", scenePath: "assets/Level.scene.hasset", sceneType: "Scene", actorId: "door" });

beforeEach(() => {
  render(<ProjectSearchProvider><Probe /></ProjectSearchProvider>);
});
afterEach(() => {
  cleanup();
  state.open.mockReset();
  state.focus = null;
});

it("forgets the place of a result whose asset could not be opened, but not that of a later one", async () => {
  const failed = new Error("The file cannot be read.");
  state.open.mockRejectedValueOnce(failed);
  await act(async () => { await expect(search.openSearchResult(scriptNode("assets/Hero.class.hasset", "print"))).rejects.toBe(failed); });
  expect(state.focus).toBeNull();

  let fail!: (error: Error) => void;
  state.open.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
  state.open.mockResolvedValueOnce(undefined);
  await act(async () => {
    const first = search.openSearchResult(scriptNode("assets/Hero.class.hasset", "print"));
    await search.openSearchResult(scriptNode("assets/Door.class.hasset", "delay"));
    fail(failed);
    await expect(first).rejects.toBe(failed);
  });
  expect(state.focus).toMatchObject({ nodeId: "delay" });
});

it("keeps a result for the Scene being loaded until its loading dialog is dismissed", async () => {
  // A Scene that fails to load says so in that dialog, which can retry, so the open does not reject.
  state.open.mockResolvedValueOnce(undefined);
  await act(() => search.openSearchResult(actor));
  expect(search.pendingTarget).toEqual(actor.target);
  act(() => { for (const listener of state.dismissed) listener(); });
  expect(search.pendingTarget).toBeNull();
});
