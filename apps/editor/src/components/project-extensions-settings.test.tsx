import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createEmptyProject } from "@haptic/core";
import { createDefaultExtensionSettings, decodeExtensionSettings, exportExtensionZip, writeProjectExtension } from "@haptic/assets";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { convertGlslToMaterial } from "@haptic/shader-graph";
import { EditorExtensionService, type ExtensionOverrides } from "../services/editor-extension-service";
import { ProjectExtensionsSettings } from "./project-extensions-settings";

const harness = vi.hoisted(() => ({
  service: null as EditorExtensionService | null,
  overrides: {} as ExtensionOverrides,
  pick: vi.fn(),
  trusted: [] as string[],
  open: [] as Array<{ ref: { path: string } }>,
  closeDocumentsForPaths: vi.fn(),
  followReplacedFolder: vi.fn(async () => {}),
  lock: { readOnly: false, reason: null } as { readOnly: boolean; reason: string | null },
  registry: null as unknown,
}));

vi.mock("../context/app-settings-context", async () => {
  const { defaultEngineSettings } = await import("@haptic/vfs");
  return {
    useAppSettings: () => ({
      settings: { ...defaultEngineSettings(), trustedProjects: harness.trusted },
      version: 1,
      hydrated: true,
      updateSettings: async (mutate: (settings: ReturnType<typeof defaultEngineSettings>) => void) => {
        const next = { ...defaultEngineSettings(), trustedProjects: [...harness.trusted] };
        mutate(next);
        harness.trusted = next.trustedProjects;
      },
      updateDebuggerDefaults: async () => {},
    }),
  };
});

vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...await importOriginal<typeof import("@haptic/vfs")>(),
  pickImportFiles: harness.pick,
}));
vi.mock("../context/document-context", async () => {
  const { documentContextMock, sharedMockState } = await import("../testing/document-context-mock");
  const projectState = sharedMockState(() => {
    const empty = createEmptyProject("Extensions");
    return { ...empty, settings: { ...empty.settings, extensionOverrides: harness.overrides } };
  });
  return documentContextMock(() => {
    const [project, setProject] = projectState.use();
    return {
      extensionService: harness.service,
      assetRegistry: harness.registry,
      projectGuid: "project-guid",
      projectDocument: project,
      getAuthoringLock: () => harness.lock,
      getOpenDocuments: () => harness.open,
      closeDocumentsForPaths: harness.closeDocumentsForPaths,
      followReplacedFolder: harness.followReplacedFolder,
      updateProjectSettings: (patch: { extensionOverrides: ExtensionOverrides }) => {
        harness.overrides = patch.extensionOverrides;
        setProject((previous) => ({ ...previous, settings: { ...previous.settings, ...patch } }));
      },
    };
  });
});

const source = `export function activate(api) {
  api.registerCommand({ id: "write", title: "Write Code", fields: [
    { id: "source", label: "Source", type: "multiline", default: "initial" }
  ], async execute(values) {
    if (values.source === "invalid") throw new Error("Fix the source before saving");
    await api.code.write("scripts/output.ts", values.source);
  }});
}`;
let storage: MemoryStorageAdapter;

beforeEach(async () => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  harness.pick.mockReset();
  harness.overrides = {};
  harness.lock = { readOnly: false, reason: null };
  harness.registry = null;
  storage = new MemoryStorageAdapter("opfs");
  await storage.openDocumentsProject("extension-ui");
  await storage.mkdir("scripts", true);
  await writeProjectExtension(storage, "tools", {
    ...createDefaultExtensionSettings({ extensionGuid: "tools", displayName: "Tools" }), beta: true,
  }, source);
  harness.service = new EditorExtensionService(storage, {
    assets: {
      list: async () => [],
      read: async () => { throw new Error("No test assets"); },
      create: async () => { throw new Error("No test assets"); },
      update: async () => { throw new Error("No test assets"); },
    },
    code: { read: (path) => storage.readText(path), write: async (path, value) => { await storage.writeText(path, value); } },
    materials: { convertGlsl: convertGlslToMaterial },
  });
  // This computer trusts the test project.
  await harness.service.refresh(undefined, true);
});

afterEach(async () => {
  cleanup();
  await harness.service?.close();
  vi.unstubAllGlobals();
});

describe("ProjectExtensionsSettings", () => {
  it("trusts and revokes this project's Extensions on this computer, keyed by its folder and GUID", async () => {
    harness.trusted = [];
    render(<ProjectExtensionsSettings />);
    const trust = screen.getByRole("switch", { name: "Trust This Project" });
    expect(trust.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(trust);
    const key = harness.service!.projectTrustKey("project-guid")!;
    await waitFor(() => expect(harness.trusted).toEqual([key]));
    cleanup();

    render(<ProjectExtensionsSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Trust This Project" }));
    await waitFor(() => expect(harness.trusted).toEqual([]));
  });

  it("refuses to disable or delete an extension while the project is read-only, before the editor or the open tabs change", async () => {
    harness.overrides = { tools: { enabled: true } };
    await harness.service!.refresh(harness.overrides);
    harness.open = [{ ref: { path: "extensions/tools/assets/Door.class.hasset" } }];
    harness.closeDocumentsForPaths.mockClear();
    harness.lock = { readOnly: true, reason: "Read-only during Simulation Play" };
    render(<ProjectExtensionsSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Enable Tools" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Read-only during Simulation Play");
    expect(harness.service!.getOverrides()).toEqual({ tools: { enabled: true } });
    fireEvent.click(screen.getByRole("button", { name: "Delete Tools" }));
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(harness.closeDocumentsForPaths).not.toHaveBeenCalled();
    expect(harness.service!.getSnapshot().entries.map((entry) => entry.extensionGuid)).toContain("tools");

    // Retry runs it once the project can change again.
    harness.lock = { readOnly: false, reason: null };
    harness.open = [];
    fireEvent.click(screen.getByRole("switch", { name: "Enable Tools" }));
    await waitFor(() => expect(harness.overrides).toEqual({ tools: { enabled: false } }));
    expect(harness.service!.getOverrides()).toEqual({ tools: { enabled: false } });
  });

  it("names the assets that use an extension before it goes off, and turns off an unused one at once", async () => {
    harness.overrides = { tools: { enabled: true } };
    await harness.service!.refresh(harness.overrides);
    const generated = { rootId: "extension-generated:tools", header: { guid: "talker", name: "Talker", type: "Class" } };
    const layer = { rootId: "project", header: { guid: "layer", name: "TutorLayer", type: "Class" } };
    let users = ["layer"];
    harness.registry = { list: () => [generated, layer], showReferences: (guid: string) => ({ inbound: guid === "talker" ? users : [], outbound: [] }) };
    render(<ProjectExtensionsSettings />);

    const toggle = () => screen.getByRole("switch", { name: "Enable Tools" });
    fireEvent.click(toggle());
    let dialog = await screen.findByRole("alertdialog", { name: "Disable Extension" });
    expect(dialog.textContent).toContain("Other assets still use Tools: TutorLayer.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(harness.overrides).toEqual({ tools: { enabled: true } });

    fireEvent.click(toggle());
    dialog = await screen.findByRole("alertdialog", { name: "Disable Extension" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Disable" }));
    await waitFor(() => expect(harness.overrides).toEqual({ tools: { enabled: false } }));
    cleanup();

    users = [];
    harness.overrides = { tools: { enabled: true } };
    await harness.service!.refresh(harness.overrides);
    render(<ProjectExtensionsSettings />);
    fireEvent.click(toggle());
    await waitFor(() => expect(harness.overrides).toEqual({ tools: { enabled: false } }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("keeps healthy commands usable and lets users delete a malformed package, whose open assets close", async () => {
    await storage.mkdir("extensions/Broken", true);
    await storage.writeText("extensions/Broken/extension.json", "{}");
    await harness.service!.refresh({ tools: { enabled: true } });
    harness.overrides = harness.service!.getOverrides();
    render(<ProjectExtensionsSettings />);

    const invalid = harness.service!.getSnapshot().entries.find((entry) => entry.folderName === "Broken")!;
    const row = within(screen.getByTestId(`settings-extension-row-${invalid.extensionGuid}`));
    expect(row.getByText("Unsupported Extension manifest.")).toBeTruthy();
    expect(row.getByRole("switch", { name: "Enable Broken" }).getAttribute("aria-disabled")).toBe("true");
    for (const name of ["Edit Broken", "Export Broken"]) {
      expect((row.getByRole("button", { name }) as HTMLButtonElement).disabled).toBe(true);
    }
    expect((row.getByRole("button", { name: "Delete Broken" }) as HTMLButtonElement).disabled).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Write Code" }));
    const dialog = await screen.findByRole("dialog", { name: "Write Code" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Run" }));
    expect(await screen.findByText("Command Completed")).toBeTruthy();
    expect(await storage.readText("scripts/output.ts")).toBe("initial");
    fireEvent.click(within(dialog).getAllByRole("button", { name: "Close" })[0]!);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Write Code" })).toBeNull());

    harness.open = [{ ref: { path: "extensions/Broken/assets/Rain.hasset" } }, { ref: { path: "assets/main.scene.hasset" } }];
    fireEvent.click(screen.getByRole("button", { name: "Delete Broken" }));
    const confirmation = await screen.findByRole("alertdialog", { name: "Delete Extension" });
    fireEvent.click(within(confirmation).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Delete Broken" })).toBeNull());
    expect(await storage.exists("extensions/Broken")).toBe(false);
    expect(harness.closeDocumentsForPaths).toHaveBeenCalledExactlyOnceWith(["extensions/Broken/assets/Rain.hasset"]);
    expect(await storage.readText("extensions/tools/index.ts")).toBe(source);
    expect(screen.getByRole("button", { name: "Write Code" })).toBeTruthy();
  });

  it("requires enable confirmation and preserves command inputs for retry after an error", async () => {
    render(<ProjectExtensionsSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Enable Tools" }));
    expect(await screen.findByRole("alertdialog", { name: "Enable Beta Extension" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(harness.service!.getSnapshot().commands).toEqual([]);

    fireEvent.click(screen.getByRole("switch", { name: "Enable Tools" }));
    fireEvent.click(await screen.findByRole("button", { name: "Enable" }));
    fireEvent.click(await screen.findByRole("button", { name: "Write Code" }));
    const input = await screen.findByRole("textbox", { name: "Source" });
    fireEvent.change(input, { target: { value: "invalid" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(await screen.findByText("Fix the source before saving")).toBeTruthy();
    expect((input as HTMLTextAreaElement).value).toBe("invalid");
    expect(await storage.exists("scripts/output.ts")).toBe(false);

    fireEvent.change(input, { target: { value: "export const value = 42;" } });
    fireEvent.click(screen.getByRole("button", { name: "Run" }));
    expect(await screen.findByText("Command Completed")).toBeTruthy();
    expect(await storage.readText("scripts/output.ts")).toBe("export const value = 42;");
    expect(harness.overrides.tools).toEqual({ enabled: true });
  });

  it("saves edited metadata while preserving extension identity and entry source", async () => {
    render(<ProjectExtensionsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Tools" }));
    const name = await screen.findByRole("textbox", { name: "Display Name" });
    expect((screen.getByRole("textbox", { name: "Extension ID" }) as HTMLInputElement).readOnly).toBe(true);
    fireEvent.change(name, { target: { value: "Renamed Tools" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Version" }), { target: { value: "2.0.0" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Extension" })).toBeNull());

    const settings = decodeExtensionSettings(await storage.readBinary("extensions/tools/extension.json"));
    expect(settings).toMatchObject({ extensionGuid: "tools", displayName: "Renamed Tools", version: "2.0.0", entryPoint: "index.ts" });
    expect(await storage.readText("extensions/tools/index.ts")).toBe(source);
    expect(screen.getByRole("switch", { name: "Enable Renamed Tools" })).toBeTruthy();
  });

  it("turns a package gameplay and saves its game entry and new code files under code/", async () => {
    render(<ProjectExtensionsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "Edit Tools" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Edit Extension" }));
    expect(dialog.queryByRole("textbox", { name: "Library Name" })).toBeNull();
    expect(dialog.queryByRole("switch", { name: "Appear in Content Browser" })).toBeNull();

    fireEvent.click(dialog.getByRole("switch", { name: "Editor Only" }));
    expect((dialog.getByRole("textbox", { name: "Library Name" }) as HTMLInputElement).value).toBe("tools");
    fireEvent.change(dialog.getByRole("textbox", { name: "Library Name" }), { target: { value: "my-tools" } });
    expect(dialog.getByText("Use letters, digits, _ or $, not starting with a digit.")).toBeTruthy();
    expect((dialog.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(dialog.getByRole("textbox", { name: "Library Name" }), { target: { value: "myTools" } });
    fireEvent.click(dialog.getByRole("switch", { name: "Appear in Content Browser" }));

    fireEvent.click(dialog.getByRole("button", { name: "New Code File" }));
    const prompt = within(await screen.findByRole("alertdialog", { name: "New Code File" }));
    fireEvent.change(prompt.getByRole("textbox", { name: "File Name" }), { target: { value: "helpers" } });
    fireEvent.click(prompt.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog", { name: "New Code File" })).toBeNull());
    harness.pick.mockResolvedValue([
      { name: "rain.js", bytes: new TextEncoder().encode("export const rain = 1;") },
      { name: "notes.md", bytes: new TextEncoder().encode("# Notes") },
    ]);
    fireEvent.click(dialog.getByRole("button", { name: "Add Code File" }));
    expect(await dialog.findByText("notes.md is not a .ts, .tsx, .js or .jsx file.")).toBeTruthy();
    expect(harness.pick).toHaveBeenCalledWith(expect.objectContaining({ accept: ".ts,.tsx,.js,.jsx" }));
    fireEvent.click(dialog.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Extension" })).toBeNull());

    expect(decodeExtensionSettings(await storage.readBinary("extensions/tools/extension.json")))
      .toMatchObject({ editorOnly: false, libraryName: "myTools", appearInContentBrowser: true, gameEntryPoint: "game.ts" });
    expect(await storage.readText("extensions/tools/game.ts")).toContain("export function describe(value)");
    expect(await storage.readText("extensions/tools/code/helpers.ts")).toBe("");
    expect(await storage.readText("extensions/tools/code/rain.js")).toBe("export const rain = 1;");
    expect(await storage.exists("extensions/tools/code/notes.md")).toBe(false);
    expect(await storage.readText("extensions/tools/index.ts")).toBe(source);
    expect(within(screen.getByTestId("settings-extension-row-tools")).getByText("Gameplay")).toBeTruthy();
  }, 30_000);

  describe("code file names that differ only by case", () => {
    async function openEditor() {
      render(<ProjectExtensionsSettings />);
      fireEvent.click(screen.getByRole("button", { name: "Edit Tools" }));
      return within(await screen.findByRole("dialog", { name: "Edit Extension" }));
    }
    async function newFile(dialog: ReturnType<typeof within>, name: string) {
      fireEvent.click(dialog.getByRole("button", { name: "New Code File" }));
      const prompt = within(await screen.findByRole("alertdialog", { name: "New Code File" }));
      fireEvent.change(prompt.getByRole("textbox", { name: "File Name" }), { target: { value: name } });
      fireEvent.click(prompt.getByRole("button", { name: "Create" }));
      return prompt;
    }
    const promptClosed = () => waitFor(() => expect(screen.queryByRole("alertdialog", { name: "New Code File" })).toBeNull());
    async function save() {
      fireEvent.click(screen.getByRole("button", { name: "Save" }));
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Edit Extension" })).toBeNull());
    }
    const codeFiles = async () => (await storage.readdir("extensions/tools/code")).map((entry) => entry.name);

    it("are refused by New Code File and Add Code File", async () => {
      const dialog = await openEditor();
      await newFile(dialog, "helper");
      await promptClosed();
      const prompt = await newFile(dialog, "Helper");
      expect(await prompt.findByText("code/Helper.ts already exists.")).toBeTruthy();
      fireEvent.click(prompt.getByRole("button", { name: "Cancel" }));
      await promptClosed();

      harness.pick.mockResolvedValue([{ name: "HELPER.ts", bytes: new TextEncoder().encode("export const b = 2;") }]);
      fireEvent.click(dialog.getByRole("button", { name: "Add Code File" }));
      expect(await dialog.findByText("code/HELPER.ts already exists.")).toBeTruthy();
      await save();
      expect(await codeFiles()).toEqual(["helper.ts"]);
    }, 30_000);

    it.each([["a disk that ignores case", true, "helper.ts"], ["a disk that tells case apart", false, "Helper.ts"]])(
      "keep the new file when it replaces a removed one on %s", async (_disk, ignoresCase, saved) => {
        if (ignoresCase) {
          for (const method of ["readBinary", "readText", "writeBinary", "writeText", "exists", "remove", "mkdir", "stat", "readdir"] as const) {
            const real = (storage[method] as (path: string, ...rest: unknown[]) => unknown).bind(storage);
            vi.spyOn(storage, method).mockImplementation(((path: string, ...rest: unknown[]) => real(path.toLowerCase(), ...rest)) as never);
          }
        }
        await newFile(await openEditor(), "helper");
        await promptClosed();
        await save();
        cleanup();

        const dialog = await openEditor();
        fireEvent.click(dialog.getByRole("combobox", { name: "Code Files" }));
        const option = await screen.findByRole("option", { name: "code/helper.ts" });
        fireEvent.pointerDown(option, { pointerType: "mouse" });
        fireEvent.click(option);
        const remove = dialog.getByRole("button", { name: "Remove Code File" }) as HTMLButtonElement;
        await waitFor(() => expect(remove.disabled).toBe(false));
        fireEvent.click(remove);
        await newFile(dialog, "Helper");
        await promptClosed();
        await save();
        expect(await codeFiles()).toEqual([saved]);
      }, 30_000);
  });

  it("runs a command with typed fields and shows the message it returns", async () => {
    await writeProjectExtension(storage, "typed", { ...createDefaultExtensionSettings({ extensionGuid: "typed", displayName: "Typed" }), enabledByDefault: true }, `export function activate(api) {
  api.registerCommand({ id: "go", title: "Make Copies", fields: [
    { id: "count", label: "Copies", type: "number", integer: true, min: 1, default: 2 },
    { id: "mirror", label: "Mirror", type: "toggle" },
    { id: "side", label: "Side", type: "choice", options: [{ value: "left", label: "Left" }, { value: "right", label: "Right" }] },
    { id: "shader", label: "Shader", type: "code", language: "glsl", default: "void main() {}" },
  ], async execute(values) {
    await api.code.write("scripts/typed.json", JSON.stringify(values));
    return values.mirror ? "Mirrored copies made." : undefined;
  }});
}`);
    await harness.service!.refresh();
    render(<ProjectExtensionsSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Make Copies" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Make Copies" }));
    expect(await dialog.findByRole("group", { name: "Shader" })).toBeTruthy();
    fireEvent.click(dialog.getByRole("checkbox", { name: "Mirror" }));
    fireEvent.click(dialog.getByRole("button", { name: "Run" }));

    expect(await dialog.findByText("Mirrored copies made.")).toBeTruthy();
    expect(JSON.parse(await storage.readText("scripts/typed.json"))).toEqual({ count: 2, mirror: true, side: "left", shader: "void main() {}" });
  });

  it("keeps installed code until import replacement is confirmed and leaves the replacement disabled", async () => {
    await harness.service!.refresh({ tools: { enabled: true } });
    harness.overrides = harness.service!.getOverrides();
    const incomingStorage = new MemoryStorageAdapter("opfs");
    await incomingStorage.openDocumentsProject("incoming-extension");
    const incoming = await writeProjectExtension(incomingStorage, "tools", {
      ...createDefaultExtensionSettings({ extensionGuid: "tools", displayName: "Tools" }), enabledByDefault: true,
    }, "export function activate() {}");
    const bytes = await exportExtensionZip(incomingStorage, incoming);
    harness.pick.mockResolvedValue([{ name: "Tools.hextension", bytes }]);
    await storage.mkdir("extensions/tools/assets/Loot", true);
    await storage.writeText("extensions/tools/assets/Loot/Mine.class.hasset", "mine");
    render(<ProjectExtensionsSettings />);

    fireEvent.click(screen.getByRole("button", { name: "Import Extension" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Extension Already Installed" });
    expect(dialog.textContent).toMatch(/replaces its code and settings/i);
    expect(dialog.textContent).toMatch(/assets you added to its content folder stay/i);
    expect(dialog.textContent).toMatch(/same name take the imported version/i);
    expect(await storage.readText("extensions/tools/index.ts")).toBe(source);
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    await waitFor(() => expect(harness.overrides.tools).toEqual({ enabled: false }));

    expect(await storage.readText("extensions/tools/index.ts")).toBe("export function activate() {}");
    expect(screen.getByTestId("settings-extension-kept-assets").textContent).toContain("Loot/Mine.class.hasset");
    expect(harness.followReplacedFolder).toHaveBeenCalledExactlyOnceWith("extensions");
    expect(harness.service!.getSnapshot().commands).toEqual([]);
    expect(screen.getByRole("switch", { name: "Enable Tools" }).getAttribute("aria-checked")).toBe("false");
  });
});
