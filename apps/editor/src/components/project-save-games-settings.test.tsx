import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { SaveGameService, type SaveGameDefinition, type SaveGameStorage } from "@haptic/core";
import { ProjectSaveGamesSettings } from "./project-save-games-settings";

// Base UI forwards native checkbox/switch activation through PointerEvent.
if (typeof window.PointerEvent === "undefined") {
  window.PointerEvent = MouseEvent as unknown as typeof PointerEvent;
}

const harness = vi.hoisted(() => ({
  storage: null as SaveGameStorage | null,
  definitionGuid: "progress" as string | null,
  defaultSlot: "default",
  defaultProfile: "default",
  settings: vi.fn(),
  definition: { id: "progress", schemaVersion: 1, fields: [{ id: "score", name: "Score", type: "int", defaultValue: 0 }] } as SaveGameDefinition,
}));
vi.mock("@haptic/vfs", async (importOriginal) => ({ ...await importOriginal<typeof import("@haptic/vfs")>(), createSaveGameStorage: () => harness.storage }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  projectGuid: "project",
  projectDocument: { settings: { saveGame: { definitionGuid: harness.definitionGuid, defaultProfile: harness.defaultProfile, defaultSlot: harness.defaultSlot, wipeOnPlay: false } } },
  assetRegistry: { getByGuid: () => ({ path: "Progress.savegame.hasset", header: { guid: "progress", name: "Progress", type: "SaveGame" } }), list: () => [] },
  openDocuments: [{ id: "save-game:Progress.savegame.hasset", ref: { kind: "save-game", path: "Progress.savegame.hasset" }, content: harness.definition }],
  updateProjectSettings: harness.settings,
})));
const DEFINITION = harness.definition;
let preview: SaveGameService;
let exported: SaveGameService;
beforeEach(async () => {
  // Load the real host implementation through Vitest; editor sources use DOM-only types.
  const { webcrypto } = await vi.importActual<{ webcrypto: Crypto }>("node:crypto");
  vi.stubGlobal("crypto", webcrypto);
  const files = new Map<string, string>();
  harness.storage = {
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => { files.set(key, value); },
    remove: async (key) => { files.delete(key); },
    list: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)),
    withLock: async (_key, operation) => operation(),
  };
  harness.settings.mockClear();
  harness.definition = DEFINITION;
  harness.definitionGuid = "progress";
  harness.defaultSlot = "default";
  harness.defaultProfile = "default";
  preview = new SaveGameService({ projectId: "project", definition: harness.definition, storage: harness.storage, preview: true });
  exported = new SaveGameService({ projectId: "project", definition: harness.definition, storage: harness.storage });
  preview.getSaveData().Score = 42;
  expect((await preview.saveGame()).ok).toBe(true);
  expect((await preview.saveGame({ profile: "guest", slot: "checkpoint" })).ok).toBe(true);
  expect((await exported.saveGame()).ok).toBe(true);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("Preview Saves manager", () => {
  it("inspects typed fields and filters named profiles", async () => {
    render(<ProjectSaveGamesSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Inspect default" }));
    await screen.findByText("42");
    fireEvent.change(screen.getByLabelText("Profile", { exact: true }), { target: { value: "guest" } });
    await screen.findByRole("button", { name: "Inspect checkpoint" });
    expect(screen.queryByRole("button", { name: "Inspect default" })).toBeNull();
    expect(screen.queryByText("Saved Fields")).toBeNull();
  });

  it("shows an inspected save's fields in its own row, also for a save from an older schema", async () => {
    harness.definition = { ...DEFINITION, schemaVersion: 2 };
    // A later slot, so the default save is not the last row.
    expect((await preview.saveGame({ slot: "later" })).ok).toBe(true);
    render(<ProjectSaveGamesSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Inspect default" }));
    const row = screen.getByRole("group", { name: "Save default" });
    await waitFor(() => expect(within(row).getByText("42")).toBeTruthy());
    expect(within(row).getByText(/schema 1, generation 1/)).toBeTruthy();
    expect(within(screen.getByRole("group", { name: "Save later" })).queryByText("42")).toBeNull();
  });

  it("lists an inspected Map field's entries, and calls one without any an Empty Map", async () => {
    harness.definition = { ...DEFINITION, fields: [
      { id: "notes", name: "Notes", type: "string", container: "map", keyType: "string", defaultValue: [{ key: "b", value: "two" }, { key: "a", value: "one" }] },
      { id: "marks", name: "Marks", type: "int", container: "map", keyType: "string", defaultValue: [] },
      { id: "list", name: "List", type: "int", container: "array", defaultValue: [] },
    ] };
    render(<ProjectSaveGamesSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Inspect default" }));
    await screen.findByText("b: two, a: one");
    expect(screen.getByText("Empty Map")).toBeTruthy();
    expect(screen.getByText("Empty Array")).toBeTruthy();
  });

  it("says in the row why a save cannot be inspected", async () => {
    // A save whose Score was stored as text: this definition holds an Int.
    const text = new SaveGameService({ projectId: "project", preview: true, storage: harness.storage!,
      definition: { ...DEFINITION, fields: [{ id: "score", name: "Score", type: "string", defaultValue: "" }] } });
    text.getSaveData().Score = "many";
    expect((await text.saveGame({ slot: "typed" })).ok).toBe(true);
    await harness.storage!.write("save-games/project/preview/default/broken/generation-a.save", "not a save");
    render(<ProjectSaveGamesSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Inspect typed" }));
    const typed = screen.getByRole("group", { name: "Save typed" });
    // The reason alone, never led by its error code.
    await waitFor(() => expect(within(typed).getByText(/^Saved field “Score” needs a schema migration/)).toBeTruthy());
    expect(screen.queryByText(/Saved Fields/)).toBeNull();
    const broken = screen.getByRole("group", { name: "Save broken" });
    expect(within(broken).getByText("Corrupt")).toBeTruthy();
    expect(within(broken).getByRole("button", { name: "Inspect broken" }).hasAttribute("disabled")).toBe(true);
  });

  it("keeps the open inspection while the default slot is edited", async () => {
    const { rerender } = render(<ProjectSaveGamesSettings />);
    fireEvent.click(await screen.findByRole("button", { name: "Inspect default" }));
    await screen.findByText("42");
    harness.defaultSlot = "other";
    rerender(<ProjectSaveGamesSettings />);
    expect(screen.getByText("42")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Inspect default" })).toBeTruthy();
  });

  it("drops an Inspect that finishes after a Default Profile edit switched profiles", async () => {
    const { rerender } = render(<ProjectSaveGamesSettings />);
    const inspect = await screen.findByRole("button", { name: "Inspect default" });
    const storage = harness.storage!;
    const read = storage.read;
    let release!: () => void;
    const loaded = new Promise<void>((resolve) => { release = resolve; });
    storage.read = async (key) => { await loaded; return read(key); };
    fireEvent.click(inspect);
    harness.defaultProfile = "guest";
    rerender(<ProjectSaveGamesSettings />);
    release();
    await screen.findByRole("button", { name: "Inspect checkpoint" });
    await waitFor(() => expect(screen.queryByText("Working…")).toBeNull());
    expect(screen.queryByText("Saved Fields")).toBeNull();
  });

  it("flags a Default Slot too long to store and an empty Default Profile until they are fixed", async () => {
    harness.defaultSlot = "x".repeat(121);
    harness.defaultProfile = " ";
    const { rerender } = render(<ProjectSaveGamesSettings />);
    const slot = screen.getByLabelText("Default Slot");
    const profile = screen.getByLabelText("Default Profile");
    expect(slot.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(slot.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Default Slot is too long to store.");
    expect(profile.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(profile.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Default Profile must not be empty.");
    harness.defaultSlot = "checkpoint";
    harness.defaultProfile = "guest";
    rerender(<ProjectSaveGamesSettings />);
    expect(slot.hasAttribute("aria-invalid")).toBe(false);
    expect(profile.hasAttribute("aria-invalid")).toBe(false);
    expect(screen.queryByText("Default Slot is too long to store.")).toBeNull();
    expect(screen.queryByText("Default Profile must not be empty.")).toBeNull();
  });

  it("confirms destructive reset, removes all preview profiles, and retains exported-game data", async () => {
    render(<ProjectSaveGamesSettings />);
    await screen.findByRole("button", { name: "Inspect default" });
    fireEvent.click(screen.getByRole("button", { name: "Reset Preview Saves" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect((await preview.listSaves()).ok).toBe(true);
    expect((await preview.loadGame()).ok).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Reset Preview Saves" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset Saves" }));
    await waitFor(() => expect(screen.getByText("Preview saves reset.")).toBeTruthy());
    expect(await preview.listSaves()).toEqual({ ok: true, value: [] });
    expect(await preview.listSaves({ profile: "guest" })).toEqual({ ok: true, value: [] });
    expect((await exported.loadGame()).ok).toBe(true);
  });

  it("can reset orphaned preview saves without substituting a definition for inspection or import", async () => {
    harness.definitionGuid = null;
    render(<ProjectSaveGamesSettings />);
    expect(screen.getByRole("button", { name: "Import Save" }).hasAttribute("disabled")).toBe(true);
    expect(screen.queryByRole("button", { name: "Inspect default" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset Preview Saves" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset Saves" }));
    await screen.findByText("Preview saves reset.");
    expect(await preview.listSaves()).toEqual({ ok: true, value: [] });
    expect(await preview.listSaves({ profile: "guest" })).toEqual({ ok: true, value: [] });
    expect((await exported.loadGame()).ok).toBe(true);
    expect(harness.settings).not.toHaveBeenCalled();
  });

  it("exports a save without releasing its download URL in the same turn as the click", async () => {
    const blobs: Blob[] = [];
    const createUrl = vi.spyOn(URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:save";
    });
    const revokeUrl = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const downloads: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    try {
      render(<ProjectSaveGamesSettings />);
      fireEvent.click(await screen.findByRole("button", { name: "Export default" }));
      await waitFor(() => expect(downloads).toEqual(["default.babsave"]));
      expect(blobs[0]?.size).toBeGreaterThan(0);
      expect(revokeUrl).not.toHaveBeenCalled();
    } finally {
      createUrl.mockRestore();
      revokeUrl.mockRestore();
      click.mockRestore();
    }
  });

  it("enables Play reset without losing the selected definition or slot", async () => {
    render(<ProjectSaveGamesSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Wipe Preview Saves on Play" }));
    expect(harness.settings).toHaveBeenCalledWith({ saveGame: { definitionGuid: "progress", defaultProfile: "default", defaultSlot: "default", wipeOnPlay: true } });
    await screen.findByRole("button", { name: "Inspect default" });
  });
});
