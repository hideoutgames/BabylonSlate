import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SearchEntry } from "@haptic/assets";
import { ProjectSearchProvider, useProjectSearch } from "./project-search-context";

const docs = vi.hoisted(() => ({
  sceneDocumentLoading: false,
  openDocuments: [] as Array<{ id: string }>,
  openDocument: vi.fn(async () => {}),
}));
const setFocusDiagnostic = vi.hoisted(() => vi.fn());
vi.mock("./document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => docs));
vi.mock("./validation-context", () => ({ useValidation: () => ({ setFocusDiagnostic }) }));

const LEVEL = "assets/Level.scene.hasset";
const actorResult = { id: "entry", target: { kind: "scene-actor", sceneType: "Scene", scenePath: LEVEL, actorId: "hero" } } as unknown as SearchEntry;

describe("a search result whose document does not open", () => {
  afterEach(() => {
    cleanup();
    docs.sceneDocumentLoading = false;
    docs.openDocuments = [];
  });

  function mount() {
    let search!: ReturnType<typeof useProjectSearch>;
    const Probe = () => { search = useProjectSearch(); return null; };
    const view = () => <ProjectSearchProvider><Probe /></ProjectSearchProvider>;
    const { rerender } = render(view());
    const loading = (value: boolean) => { docs.sceneDocumentLoading = value; rerender(view()); };
    return { loading, pending: () => search.pendingTarget, open: (entry: SearchEntry) => act(() => search.openSearchResult(entry).catch((error: Error) => error.message)) };
  }

  it("waits while its Scene loads or can be retried, and is let go once the failed load is dismissed", async () => {
    const { loading, pending, open } = mount();
    await open(actorResult);
    loading(true);
    expect(pending()).toEqual(actorResult.target);
    loading(false);
    expect(pending()).toBeNull();
    expect(setFocusDiagnostic).toHaveBeenLastCalledWith(null);
  });

  it("keeps the result for the tab when its Scene did open", async () => {
    const { loading, pending, open } = mount();
    await open(actorResult);
    loading(true);
    docs.openDocuments = [{ id: `scene:${LEVEL}` }];
    loading(false);
    expect(pending()).toEqual(actorResult.target);
  });

  it("is let go when another document could not be read", async () => {
    const { pending, open } = mount();
    docs.openDocument.mockRejectedValueOnce(new Error("Storage unavailable"));
    const member = { id: "member", target: { kind: "script-member", host: "Class", graphPath: "assets/Hero.class.hasset", memberId: "speed" } } as unknown as SearchEntry;
    expect(await open(member)).toBe("Storage unavailable");
    expect(pending()).toBeNull();
  });
});
