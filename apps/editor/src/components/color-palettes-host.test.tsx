import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createEmptyProject, normalizeProjectSettings, parseColorPaletteFile, type ColorPalette, type ProjectDocument } from "@haptic/core";
import { useColorPalettes, type ColorPaletteContextValue } from "@haptic/editor-kit";
import { ColorPalettesHost } from "./color-palettes-host";
import { ProjectSettingsOpenerProvider, useProvideProjectSettingsOpener } from "./project-settings-opener";

const { harness, files } = vi.hoisted(() => ({
  harness: { state: null as unknown as { use: () => [ProjectDocument | null, (update: (current: ProjectDocument | null) => ProjectDocument | null) => void] }, projectGuid: "project-a" as string | null },
  files: {
    picked: [] as Array<{ name: string; bytes: Uint8Array }>,
    saved: [] as Array<{ name: string; type: string; text: string }>,
  },
}));

vi.mock("../context/document-context", async () => {
  const mock = await import("../testing/document-context-mock");
  harness.state = mock.sharedMockState<ProjectDocument | null>(() => null);
  return mock.documentContextMock(() => {
    const [projectDocument, setProjectDocument] = harness.state.use();
    return {
      projectDocument,
      projectGuid: harness.projectGuid,
      // As the real provider writes Project Settings: merged and normalized.
      updateProjectSettings: (patch: Partial<ProjectDocument["settings"]>) =>
        setProjectDocument((current) => current && { ...current, settings: normalizeProjectSettings({ ...current.settings, ...patch }) }),
    };
  });
});

// The platform's file dialogs are the boundary: a pick returns the test's file, a save records the bytes.
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  pickImportFiles: vi.fn(async () => files.picked),
}));
vi.mock("../lib/file-export", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/file-export")>()),
  saveExportFile: vi.fn(async (bytes: Uint8Array, name: string, type: string) => {
    files.saved.push({ name, type, text: new TextDecoder().decode(bytes) });
    return "downloaded";
  }),
}));

let seen: ColorPaletteContextValue | null = null;
function Probe() {
  seen = useColorPalettes();
  return null;
}

function project(colorPalettes: ColorPalette[] = []): ProjectDocument {
  const document = createEmptyProject("Demo");
  return { ...document, settings: normalizeProjectSettings({ ...document.settings, colorPalettes }) };
}

function Opener({ onOpen }: { onOpen: (categoryId?: string) => void }) {
  useProvideProjectSettingsOpener(onOpen);
  return null;
}

function mount(document: ProjectDocument | null, onOpen = vi.fn()) {
  function Seed() {
    const [, set] = harness.state.use();
    return <button type="button" data-testid="seed" onClick={() => set(() => document)} />;
  }
  render(
    <ProjectSettingsOpenerProvider>
      <Opener onOpen={onOpen} />
      <ColorPalettesHost>
        <Seed />
        <Probe />
      </ColorPalettesHost>
    </ProjectSettingsOpenerProvider>,
  );
  fireEvent.click(screen.getByTestId("seed"));
  return onOpen;
}

const stored = () => seen!.palettes;

afterEach(() => {
  cleanup();
  seen = null;
  files.picked = [];
  files.saved = [];
  harness.projectGuid = "project-a";
  localStorage.clear();
});

describe("ColorPalettesHost", () => {
  it("supplies no palettes while no project is open", () => {
    mount(null);
    expect(seen).toBeNull();
  });

  it("writes each action as a Project Settings change, building on the one before it in the same tap", () => {
    mount(project());
    expect(seen!.activePaletteId).toBeNull();
    act(() => {
      const paletteId = seen!.actions!.createPalette("Palette");
      seen!.actions!.addSwatch(paletteId, [1, 0, 0, 1]);
      seen!.actions!.addSwatch(paletteId, [1, 0, 0, 1], "Accent");
    });
    expect(stored()).toHaveLength(1);
    expect(stored()[0]!.name).toBe("Palette");
    expect(stored()[0]!.swatches.map((swatch) => [swatch.name, swatch.color])).toEqual([["#FF0000", [1, 0, 0, 1]], ["Accent", [1, 0, 0, 1]]]);
    // A created palette becomes the one every picker shows.
    expect(seen!.activePaletteId).toBe(stored()[0]!.id);

    const [first] = stored();
    act(() => {
      seen!.actions!.renamePalette(first!.id, "Warm");
      seen!.actions!.updateSwatch(first!.id, first!.swatches[0]!.id, { name: "Red", color: [0.5, 0, 0, 1] });
      seen!.actions!.moveSwatch(first!.id, first!.swatches[0]!.id, 1);
    });
    expect(stored()[0]!.name).toBe("Warm");
    expect(stored()[0]!.swatches.map((swatch) => swatch.name)).toEqual(["Accent", "Red"]);
    act(() => seen!.actions!.removeSwatch(first!.id, first!.swatches[1]!.id));
    expect(stored()[0]!.swatches.map((swatch) => swatch.name)).toEqual(["Red"]);
    act(() => { seen!.actions!.duplicateSwatch(first!.id, stored()[0]!.swatches[0]!.id); });
    expect(stored()[0]!.swatches.map((swatch) => swatch.name)).toEqual(["Red", "Red 2"]);
    // A duplicated palette lands after its original and becomes the active one.
    let copyId = "";
    act(() => { copyId = seen!.actions!.duplicatePalette(first!.id); });
    expect(stored().map((palette) => palette.name)).toEqual(["Warm", "Warm Copy"]);
    expect(seen!.activePaletteId).toBe(copyId);
    act(() => seen!.actions!.deletePalette(copyId));
    act(() => seen!.actions!.deletePalette(first!.id));
    expect(stored()).toEqual([]);
  });

  it("remembers the active palette per project and falls back to the first", () => {
    const palettes: ColorPalette[] = [{ id: "warm", name: "Warm", swatches: [] }, { id: "cool", name: "Cool", swatches: [] }];
    mount(project(palettes));
    expect(seen!.activePaletteId).toBe("warm");
    act(() => seen!.setActivePaletteId("cool"));
    expect(seen!.activePaletteId).toBe("cool");
    cleanup();

    mount(project(palettes));
    expect(seen!.activePaletteId).toBe("cool");
    cleanup();

    harness.projectGuid = "project-b";
    mount(project(palettes));
    expect(seen!.activePaletteId).toBe("warm");
  });

  it("keeps the choice for the session when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw new Error("blocked"); });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("blocked"); });
    mount(project([{ id: "warm", name: "Warm", swatches: [] }, { id: "cool", name: "Cool", swatches: [] }]));
    expect(seen!.activePaletteId).toBe("warm");
    act(() => seen!.setActivePaletteId("cool"));
    expect(seen!.activePaletteId).toBe("cool");
    vi.restoreAllMocks();
  });

  it("exports a palette as <Name>.hpalette and says where it went", async () => {
    mount(project([{ id: "warm", name: "Warm", swatches: [{ id: "red", name: "Red", color: [1, 0, 0, 1] }] }]));
    await act(() => seen!.actions!.exportPalette("warm"));
    expect(files.saved).toHaveLength(1);
    expect(files.saved[0]!.name).toBe("Warm.hpalette");
    expect(files.saved[0]!.type).toBe("application/json");
    expect(parseColorPaletteFile(files.saved[0]!.text)).toEqual({ ok: true, palette: { name: "Warm", swatches: [{ name: "Red", color: [1, 0, 0, 1] }] } });
    expect(screen.getByRole("status").textContent).toContain("Warm downloaded. Check your downloads.");
  });

  it("loads a picked file as a new active palette, and shows the parser's error for an unreadable one", async () => {
    mount(project([{ id: "warm", name: "Warm", swatches: [] }]));
    files.picked = [{ name: "Warm.hpalette", bytes: new TextEncoder().encode(JSON.stringify({ kind: "colorPalette", formatVersion: 1, name: "Warm", swatches: [{ name: "Sky", color: "#0000ff" }] })) }];
    let id: string | null = null;
    await act(async () => { id = await seen!.actions!.loadPalette(); });
    expect(stored().map((palette) => palette.name)).toEqual(["Warm", "Warm 2"]);
    expect(stored()[1]!.id).toBe(id);
    expect(seen!.activePaletteId).toBe(id);

    files.picked = [{ name: "notes.txt", bytes: new TextEncoder().encode("hello") }];
    await act(async () => { id = await seen!.actions!.loadPalette(); });
    expect(id).toBeNull();
    expect(stored()).toHaveLength(2);
    expect(screen.getByRole("alert").textContent).toContain("The file is not a Haptic palette: it is not valid JSON.");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("alert")).toBeNull();

    files.picked = [];
    await act(async () => { id = await seen!.actions!.loadPalette(); });
    expect(id).toBeNull();
    expect(stored()).toHaveLength(2);
  });

  it("opens Project Settings on Color Palettes", () => {
    const onOpen = mount(project());
    act(() => seen!.openProjectSettings!());
    expect(onOpen).toHaveBeenCalledWith("colorPalettes");
  });
});
