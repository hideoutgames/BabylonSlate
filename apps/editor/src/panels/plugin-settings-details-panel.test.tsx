import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import {
  ENGINE_CONTENT_PLUGIN_GUID,
  createDefaultPluginSettings,
  normalizePluginSettings,
  type PluginDescriptor,
  type PluginSettingsPayload,
} from "@haptic/assets";
import { PluginSettingsDetailsPanel } from "./plugin-settings-details-panel";

const harness = vi.hoisted(() => ({
  content: {} as PluginSettingsPayload,
  plugins: [] as PluginDescriptor[],
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: "plugin-settings:pack" }),
}));
vi.mock("../context/document-context", async () => {
  const { documentContextMock, sharedMockState } = await import("../testing/document-context-mock");
  const contentState = sharedMockState(() => harness.content);
  return documentContextMock(() => {
    const [content, setContent] = contentState.use();
    return {
      openDocuments: [
        {
          id: "plugin-settings:pack",
          ref: { path: "plugins/pack/pack.plugin.hasset", label: "Pack" },
          content,
        },
      ],
      pluginDescriptors: harness.plugins,
      assetRegistry: null,
      applyAssetDocumentChange: async (
        _id: string,
        value: PluginSettingsPayload,
      ) => {
        harness.content = normalizePluginSettings(value, {
          pluginGuid: "pack",
        });
        setContent(() => harness.content);
        return true;
      },
    };
  });
});

function plugin(guid: string, displayName: string): PluginDescriptor {
  return {
    pluginGuid: guid,
    folderName: guid,
    folderPath: `plugins/${guid}`,
    settingsPath: `plugins/${guid}/${guid}.plugin.hasset`,
    contentPath: `plugins/${guid}/assets`,
    source: "project",
    readOnly: false,
    settings: createDefaultPluginSettings({ pluginGuid: guid, displayName }),
  };
}

beforeEach(() => {
  harness.plugins = [plugin("pack", "Pack"), plugin("base", "Base Tools")];
  harness.plugins[1]!.settings.version = "2.3.0";
  harness.content = harness.plugins[0]!.settings;
});
afterEach(cleanup);

describe("Plugin Settings Details", () => {
  it("leaves out Engine Content, which is always on", async () => {
    harness.plugins.push({ ...plugin(ENGINE_CONTENT_PLUGIN_GUID, "Engine Content"), source: "engine" });
    render(<PluginSettingsDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Dependency" }));
    expect(await screen.findByTestId("search-item-base")).toBeTruthy();
    expect(screen.queryByText("Engine Content")).toBeNull();
  });

  it("adds a selected plugin dependency that survives normalization, excludes self and duplicates, and removes it", async () => {
    render(<PluginSettingsDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Dependency" }));
    expect(screen.queryByTestId("search-item-pack")).toBeNull();
    fireEvent.click(await screen.findByTestId("search-item-base"));

    await waitFor(() =>
      expect(screen.getByDisplayValue("Base Tools")).toBeTruthy(),
    );
    expect(harness.content.pluginDependencies).toEqual([
      { guid: "base", version: "2.3.0" },
    ]);
    expect(screen.queryByLabelText("Version Range")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Add Dependency" }));
    expect(await screen.findByText("No Other Plugins Available")).toBeTruthy();
    expect(screen.queryByTestId("search-item-base")).toBeNull();
    fireEvent.keyDown(
      screen.getByTestId("plugin-settings-dependency-menu-query"),
      { key: "Escape" },
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove Base Tools Dependency" }),
    );
    expect(harness.content.pluginDependencies).toEqual([]);
    expect(screen.queryByDisplayValue("Base Tools")).toBeNull();
  });

  it("removes one Editor Utility Object and keeps the others", () => {
    harness.content.editorUtilityObjects = ["PackTool", "PackBaker"];
    render(<PluginSettingsDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Remove PackTool" }));
    expect(harness.content.editorUtilityObjects).toEqual(["PackBaker"]);
    expect(screen.queryByText("PackTool")).toBeNull();
  });

  it("preserves imported compatibility while editing identity without version-range fields", async () => {
    harness.content.version = "0.1";
    harness.content.engineVersion = "0.0.0";
    render(<PluginSettingsDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByLabelText("Engine Version Range")).toBeNull();
    expect((screen.getByLabelText("Version") as HTMLInputElement).value).toBe("0.1");
    fireEvent.change(screen.getByLabelText("Version"), { target: { value: "2.7" } });
    expect(harness.content.version).toBe("2.7");

    fireEvent.click(screen.getByTestId("plugin-settings-icon"));
    const choice = await screen.findByTestId("search-item-Camera");
    expect(choice.querySelector("svg")).toBeTruthy();
    fireEvent.click(choice);
    expect(harness.content.iconKey).toBe("Camera");
    expect(harness.content.engineVersion).toBe("0.0.0");
    expect(screen.getByTestId("plugin-settings-icon").textContent).toBe(
      "Camera",
    );

    fireEvent.click(screen.getByTestId("plugin-settings-icon"));
    fireEvent.click(await screen.findByTestId("search-item-default"));
    expect(harness.content.iconKey).toBeNull();
  });

  it("retains missing dependencies for removal and disables changes for engine plugins", () => {
    harness.content.pluginDependencies = [
      { guid: "missing", version: "1.0.0" },
    ];
    harness.plugins[0]!.source = "engine";
    render(<PluginSettingsDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByDisplayValue("missing")).toBeTruthy();
    expect(screen.getByText("Missing Plugin")).toBeTruthy();
    expect(
      (screen.getByTestId("plugin-settings-icon") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Add Dependency",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    expect(
      (
        screen.getByRole("button", {
          name: "Remove missing Dependency",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

it("labels its own fields while another plugin's settings are open", () => {
  harness.content.pluginDependencies = [{ guid: "base", version: "2.3.0" }];
  const panel = <PluginSettingsDetailsPanel {...({} as IDockviewPanelProps)} />;
  render(<><div>{panel}</div><div data-testid="shown">{panel}</div></>);
  expect(strayReferences(screen.getByTestId("shown"))).toEqual([]);
});
