import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useDeleteWithReferenceCheck } from "./use-delete-with-reference-check";

const harness = vi.hoisted(() => ({
  /** Make the scan reject, as when the project changes while it reads. */
  failScan: false,
  /** Enemy references Hero; whether its stored document can be read. */
  enemyReadable: true,
  perform: vi.fn(),
  /** Hero's open tab, when it has one. */
  hero: null as object | null,
}));

vi.mock("../services/member-reference-scan", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/member-reference-scan")>();
  return {
    ...actual,
    scanMemberReferences: (...args: Parameters<typeof actual.scanMemberReferences>) =>
      harness.failScan ? Promise.reject(new Error("Project changed during reading")) : actual.scanMemberReferences(...args),
  };
});

const assets = [
  { path: "assets/Hero.class.hasset", header: { guid: "hero", type: "Class", name: "Hero" } },
  { path: "assets/Enemy.class.hasset", header: { guid: "enemy", type: "Class", name: "Enemy" } },
];
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: harness.hero
    ? [{ id: "graph:hero", ref: { kind: "graph", path: "assets/Hero.class.hasset", label: "Hero" }, content: harness.hero, layout: null, dirty: true }]
    : [],
  assetRegistry: {
    list: () => assets,
    getByPath: (path: string) => assets.find((asset) => asset.path === path),
    getByGuid: (guid: string) => assets.find((asset) => asset.header.guid === guid),
    showReferences: (guid: string) => ({ outbound: [], inbound: guid === "hero" ? ["enemy"] : [] }),
    readAssetDocument: async (guid: string) => {
      if (!harness.enemyReadable) throw new Error(`Unreadable ${guid}`);
      return { guid, type: "Class", name: guid, version: 1, payload: { nodes: [], edges: [] } };
    },
  } as never,
})));

function DeleteHealth() {
  const { requestDelete, dialog } = useDeleteWithReferenceCheck();
  return (
    <>
      <button
        type="button"
        onClick={() => requestDelete({
          owner: { path: "assets/Hero.class.hasset", content: { nodes: [], edges: [] }, selfClassId: "Hero" },
          targets: [{ kind: "variable", classId: "Hero", variableId: "var-health" }],
          label: "Health",
          perform: harness.perform,
        })}
      >
        Delete Health
      </button>
      {dialog}
    </>
  );
}

afterEach(() => {
  cleanup();
  harness.failScan = false;
  harness.enemyReadable = true;
  harness.hero = null;
  harness.perform.mockClear();
});

describe("useDeleteWithReferenceCheck", () => {
  it("deletes at once when every candidate was read and none references the target", async () => {
    render(<DeleteHealth />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Health" }));
    await waitFor(() => expect(harness.perform).toHaveBeenCalledOnce());
    expect(screen.queryByTestId("delete-references-dialog")).toBeNull();
  });

  it("deletes from the document as edited while the scan ran", async () => {
    harness.hero = { nodes: [], edges: [] };
    const { rerender } = render(<DeleteHealth />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Health" }));
    const edited = { nodes: [{ id: "added" }], edges: [] };
    harness.hero = edited;
    rerender(<DeleteHealth />);
    await waitFor(() => expect(harness.perform).toHaveBeenCalledOnce());
    expect(harness.perform).toHaveBeenCalledWith(edited);
  });

  it("asks when the scan fails, and only Delete deletes", async () => {
    harness.failScan = true;
    render(<DeleteHealth />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Health" }));
    expect((await screen.findByRole("heading", { name: "Delete Health?" }))).toBeTruthy();
    expect(screen.getByTestId("delete-references-description").textContent).toBe(
      "References to Health could not be checked. Deleting it may leave references broken.",
    );
    expect(screen.queryByTestId("delete-references-list")).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("delete-references-cancel")));
    fireEvent.click(screen.getByTestId("delete-references-cancel"));
    expect(screen.queryByTestId("delete-references-dialog")).toBeNull();
    expect(harness.perform).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete Health" }));
    fireEvent.click(await screen.findByTestId("delete-references-confirm"));
    expect(harness.perform).toHaveBeenCalledOnce();
  });

  it("asks when it found nothing but could not read a candidate", async () => {
    harness.enemyReadable = false;
    render(<DeleteHealth />);
    fireEvent.click(screen.getByRole("button", { name: "Delete Health" }));
    await screen.findByTestId("delete-references-dialog");
    expect(screen.getByTestId("delete-references-description").textContent).toBe(
      "Some assets could not be checked, so Health may still be referenced. Deleting it may leave references broken.",
    );
    expect(screen.queryByTestId("delete-references-list")).toBeNull();
    expect(harness.perform).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("delete-references-confirm"));
    expect(harness.perform).toHaveBeenCalledOnce();
  });
});
