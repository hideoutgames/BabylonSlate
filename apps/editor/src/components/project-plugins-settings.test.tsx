import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createEmptyProject, type PluginEnableOverride } from "@haptic/core";
import { createDefaultPluginSettings, resolvePluginGraph, type PluginDescriptor } from "@haptic/assets";
import { ProjectPluginsSettings } from "./project-plugins-settings";

const harness = vi.hoisted(() => ({
  plugins: [] as PluginDescriptor[],
  overrides: {} as Record<string, PluginEnableOverride>,
  lock: { readOnly: false, reason: null } as { readOnly: boolean; reason: string | null },
  mounted: [] as Record<string, PluginEnableOverride>[],
  refuseMount: false,
  created: 0,
  importPlugin: (async () => ({ status: "kept" })) as (bytes: unknown, decision?: unknown, options?: { allowExecuteScript?: boolean }) => Promise<unknown>,
}));

vi.mock("../lib/plugin-download", () => ({ savePluginArchive: async () => "saved" }));

vi.mock("../context/document-context", async () => {
  const { documentContextMock, sharedMockState } = await import("../testing/document-context-mock");
  const projectState = sharedMockState(() => ({
    ...createEmptyProject("Plugins"),
    settings: { ...createEmptyProject("Plugins").settings, pluginOverrides: harness.overrides },
  }));
  return documentContextMock(() => {
    const [project, setProject] = projectState.use();
    return {
      projectDocument: project,
      pluginDescriptors: harness.plugins,
      pluginDiagnostics: resolvePluginGraph(
        harness.plugins.filter((plugin) => project.settings.pluginOverrides[plugin.pluginGuid]?.enabled ?? plugin.settings.enabledByDefault),
      ).diagnostics,
      assetRegistry: null,
      showPluginContent: false,
      getAuthoringLock: () => harness.lock,
      applyPluginOverrides: async (next: Record<string, PluginEnableOverride>) => {
        if (harness.refuseMount) throw new Error("Not mounted.");
        harness.mounted.push(next);
      },
      createProjectPlugin: async (name: string) => {
        harness.created++;
        const created = { ...plugin("new-pack"), settings: createDefaultPluginSettings({ pluginGuid: "new-pack", displayName: name }) };
        harness.plugins = [...harness.plugins, created];
        return created;
      },
      importPlugin: (bytes: unknown, decision?: unknown, options?: { allowExecuteScript?: boolean }) => harness.importPlugin(bytes, decision, options),
      getOpenDocuments: () => [],
      exportPlugin: async () => new Uint8Array([1]),
      updateProjectSettings: (patch: { pluginOverrides: Record<string, PluginEnableOverride> }) => {
        harness.overrides = patch.pluginOverrides;
        setProject((current) => ({ ...current, settings: { ...current.settings, ...patch } }));
      },
    };
  });
});

function plugin(guid: string): PluginDescriptor {
  return {
    pluginGuid: guid,
    folderName: guid,
    folderPath: `plugins/${guid}`,
    settingsPath: `plugins/${guid}/${guid}.plugin.hasset`,
    contentPath: `plugins/${guid}/assets`,
    source: "project",
    readOnly: false,
    settings: createDefaultPluginSettings({ pluginGuid: guid, displayName: guid === "pack" ? "Pack" : "Base Tools" }),
  };
}

beforeEach(() => {
  vi.stubGlobal("PointerEvent", MouseEvent);
  const pack = plugin("pack");
  pack.settings.engineVersion = "old-engine";
  pack.settings.pluginDependencies = [{ guid: "base", version: "0.1" }];
  const base = plugin("base");
  base.settings.enabledByDefault = true;
  base.settings.version = "2.7";
  harness.plugins = [pack, base];
  harness.overrides = {};
  harness.lock = { readOnly: false, reason: null };
  harness.mounted = [];
  harness.refuseMount = false;
  harness.created = 0;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Plugin version warnings", () => {
  it("enables an outdated plugin without a popup and shows the differences inline", async () => {
    render(<ProjectPluginsSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Enable Pack" }));
    await waitFor(() => expect(screen.getByRole("switch", { name: "Enable Pack" }).getAttribute("aria-checked")).toBe("true"));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    const warning = screen.getByText(/Warning:.*old-engine/);
    expect(warning.textContent).toContain("Base Tools");
    expect(warning.textContent).toContain("2.7");
    expect(resolvePluginGraph(harness.plugins).order.map((entry) => entry.pluginGuid)).toEqual(["base", "pack"]);
    expect(screen.queryByRole("button", { name: "Review Pack Compatibility" })).toBeNull();
  });

  it("keeps an enabled outdated plugin's warning nonblocking and retains the separate Beta enable confirmation", async () => {
    harness.overrides = { pack: { enabled: true } };
    harness.plugins[0]!.settings.beta = true;
    render(<ProjectPluginsSettings />);
    expect(screen.getByText(/Warning:.*old-engine/)).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    fireEvent.click(screen.getByRole("switch", { name: "Enable Pack" }));
    await waitFor(() => expect(harness.overrides.pack).toEqual({ enabled: false }));
    fireEvent.click(screen.getByRole("switch", { name: "Enable Pack" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Enable Beta Plugin" });
    expect(dialog.textContent).toContain("Pack is marked Beta");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(harness.overrides.pack).toEqual({ enabled: false });
  });
});

describe("New Plugin", () => {
  const create = () => {
    render(<ProjectPluginsSettings />);
    fireEvent.click(screen.getByRole("button", { name: "New Plugin" }));
    const dialog = within(screen.getByTestId("settings-plugin-new-dialog"));
    fireEvent.change(dialog.getByRole("textbox"), { target: { value: "My Pack" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create" }));
  };

  it("switches the plugin on, beside the ones already switched, so its folder shows", async () => {
    harness.overrides = { base: { enabled: false } };
    create();
    await waitFor(() => expect(screen.getByRole("switch", { name: "Enable My Pack" }).getAttribute("aria-checked")).toBe("true"));
    expect(harness.mounted).toEqual([{ base: { enabled: false }, "new-pack": { enabled: true } }]);
    expect(harness.overrides).toEqual({ base: { enabled: false }, "new-pack": { enabled: true } });
  });

  it("creates one plugin where switching it on failed the first time", async () => {
    harness.refuseMount = true;
    create();
    const retry = await screen.findByRole("button", { name: "Retry" });
    harness.refuseMount = false;
    fireEvent.click(retry);
    await waitFor(() => expect(harness.overrides).toEqual({ "new-pack": { enabled: true } }));
    expect(harness.created).toBe(1);
  });
});

describe("Opening a plugin's settings", () => {
  it("reports the opened document, so the settings screen can uncover it", async () => {
    const onDocumentOpened = vi.fn();
    render(<ProjectPluginsSettings onDocumentOpened={onDocumentOpened} />);
    fireEvent.click(screen.getByTestId("settings-plugin-open-pack"));
    await waitFor(() => expect(onDocumentOpened).toHaveBeenCalledTimes(1));
  });
});

describe("Exporting a plugin", () => {
  it("says what the export did until something else is done", async () => {
    render(<ProjectPluginsSettings />);
    fireEvent.click(within(screen.getByTestId("settings-plugin-row-pack")).getByRole("button", { name: "Export" }));
    fireEvent.click(await screen.findByRole("button", { name: "Export to File" }));
    expect(await screen.findByText("Pack saved.")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: "Enable Pack" }));
    await waitFor(() => expect(screen.queryByText("Pack saved.")).toBeNull());
  });
});

describe("Plugin toggles while the project is read-only", () => {
  it("mounts nothing it could not save, says why, and Retry enables the plugin once the project can change", async () => {
    harness.lock = { readOnly: true, reason: "Read-only while Play is stopped" };
    render(<ProjectPluginsSettings />);
    fireEvent.click(screen.getByRole("switch", { name: "Enable Pack" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Read-only while Play is stopped");
    expect(harness.mounted).toEqual([]);
    expect(harness.overrides).toEqual({});

    harness.lock = { readOnly: false, reason: null };
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() => expect(harness.overrides).toEqual({ pack: { enabled: true } }));
    expect(harness.mounted).toEqual([{ pack: { enabled: true } }]);
  });
});

describe("Plugin import Execute Script disclosure", () => {
  const pick = () => {
    const bytes = new Uint8Array([7]);
    const file = new File([bytes], "Scripted.hplugin");
    Object.defineProperty(file, "arrayBuffer", { value: async () => bytes.buffer });
    fireEvent.change(screen.getByTestId("import-plugin-input"), { target: { files: [file] } });
  };
  const disclosed = { status: "executeScript", incoming: {}, assets: [{ guid: "hero", name: "Hero", type: "Class", nodes: [{ nodeId: "a", body: "x" }, { nodeId: "b", body: "y" }] }] };

  it("installs nothing until the dialog is confirmed, keeping the Keep / Replace choice", async () => {
    const importPlugin = vi.fn(async (_bytes: unknown, decision?: unknown, options?: { allowExecuteScript?: boolean }) =>
      options?.allowExecuteScript ? { status: "imported", descriptor: plugin("scripted") } : decision === "replace" ? disclosed : { status: "conflict", incoming: { settings: { displayName: "Scripted" } } });
    harness.importPlugin = importPlugin;
    render(<ProjectPluginsSettings />);
    pick();
    fireEvent.click(await screen.findByTestId("settings-plugin-import-replace"));
    const dialog = await screen.findByTestId("execute-script-import-dialog");
    expect(dialog.textContent).toContain("Hero (Class)2 nodes");
    fireEvent.click(screen.getByTestId("execute-script-import-confirm"));
    await waitFor(() => expect(importPlugin).toHaveBeenCalledTimes(3));
    expect(importPlugin.mock.calls.map(([, decision, options]) => [decision, options])).toEqual([
      [undefined, { allowExecuteScript: false }],
      ["replace", { allowExecuteScript: false }],
      ["replace", { allowExecuteScript: true }],
    ]);
    await waitFor(() => expect(screen.queryByTestId("execute-script-import-dialog")).toBeNull());
  });

  it("Cancel leaves the plugin uninstalled", async () => {
    const importPlugin = vi.fn(async () => disclosed);
    harness.importPlugin = importPlugin;
    render(<ProjectPluginsSettings />);
    pick();
    fireEvent.click(within(await screen.findByTestId("execute-script-import-dialog")).getByTestId("execute-script-import-cancel"));
    await waitFor(() => expect(screen.queryByTestId("execute-script-import-dialog")).toBeNull());
    expect(importPlugin).toHaveBeenCalledTimes(1);
  });
});
