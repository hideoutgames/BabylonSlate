import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  createDefaultPluginSettings,
  type PluginDescriptor,
} from "@haptic/assets";
import { PluginExportDialog } from "./plugin-export-dialog";

const { install, download } = vi.hoisted(() => ({
  install: vi.fn(),
  download: vi.fn(),
}));
vi.mock("../lib/engine-plugin-library", () => ({
  ensureEnginePluginLibrary: async () => ({ import: install }),
}));
vi.mock("../lib/plugin-download", () => ({ savePluginArchive: download }));

const plugin: PluginDescriptor = {
  pluginGuid: "plugin-a",
  folderName: "plugin-a",
  folderPath: "plugins/plugin-a",
  settingsPath: "plugins/plugin-a/plugin.plugin.hasset",
  contentPath: "plugins/plugin-a/assets",
  source: "project",
  readOnly: false,
  settings: createDefaultPluginSettings({
    pluginGuid: "plugin-a",
    displayName: "My Plugin",
  }),
};
const bytes = new Uint8Array([1, 2, 3]);
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

describe("PluginExportDialog", () => {
  it("waits for a destination and saves a file without installing when File is chosen", async () => {
    download.mockResolvedValue("downloaded");
    const exportPlugin = vi.fn().mockResolvedValue(bytes);
    const onClose = vi.fn();
    render(
      <PluginExportDialog
        plugin={plugin}
        exportPlugin={exportPlugin}
        onClose={onClose}
      />,
    );
    expect(exportPlugin).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Export to File" }));
    await waitFor(() =>
      expect(download).toHaveBeenCalledWith(bytes, "My Plugin"),
    );
    expect(exportPlugin).toHaveBeenCalledWith("plugin-a");
    expect(install).not.toHaveBeenCalled();
    expect(onClose.mock.calls).toEqual([["My Plugin downloaded. Check your downloads."]]);
  });

  it("offers only a file for a plugin that comes with Haptic, which Engine Plugins already holds", () => {
    render(<PluginExportDialog plugin={{ ...plugin, source: "engine", readOnly: true }} exportPlugin={async () => bytes} onClose={() => {}} />);
    expect(screen.getByRole("button", { name: "Export to File" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Export to Engine Plugins" })).toBeNull();
    expect(screen.getByText("Save My Plugin as a file.")).toBeTruthy();
  });

  it("stays open when the share sheet or save dialog is cancelled", async () => {
    download.mockResolvedValue("cancelled");
    const onClose = vi.fn();
    render(
      <PluginExportDialog
        plugin={plugin}
        exportPlugin={async () => bytes}
        onClose={onClose}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Export to File" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Export to File" })).toHaveProperty("disabled", false),
    );
    expect(download).toHaveBeenCalledWith(bytes, "My Plugin");
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("requires a separate Replace confirmation for an existing Engine Plugin", async () => {
    const existing = {
      ...plugin,
      pluginGuid: "existing-plugin",
      bundled: false,
      enabledByDefault: true,
    };
    install
      .mockResolvedValueOnce({ status: "conflict", existing })
      .mockResolvedValueOnce({ status: "imported", entry: existing });
    const onClose = vi.fn();
    render(
      <PluginExportDialog
        plugin={plugin}
        exportPlugin={async () => bytes}
        onClose={onClose}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Export to Engine Plugins" }),
    );
    await screen.findByRole("alertdialog");
    expect(install).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(
      screen.getByRole("button", { name: "Replace" }),
    );
    await waitFor(() =>
      expect(install).toHaveBeenCalledWith(bytes, {
        replaceGuid: "existing-plugin",
      }),
    );
    await waitFor(() => expect(onClose.mock.calls).toEqual([["My Plugin added to Engine Plugins."]]));
    expect(download).not.toHaveBeenCalled();
  });

  it("leaves an existing entry untouched when replacement is cancelled", async () => {
    install.mockResolvedValue({
      status: "conflict",
      existing: { ...plugin, bundled: false, enabledByDefault: false },
    });
    const onClose = vi.fn();
    render(
      <PluginExportDialog
        plugin={plugin}
        exportPlugin={async () => bytes}
        onClose={onClose}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Export to Engine Plugins" }),
    );
    await screen.findByRole("alertdialog");
    fireEvent.click(
      screen.getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(install).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("shows a bundled-name error without a Replace prompt and keeps export retryable", async () => {
    install.mockRejectedValue(
      new Error("Bundled Engine Plugin names cannot be replaced."),
    );
    const onClose = vi.fn();
    render(
      <PluginExportDialog
        plugin={plugin}
        exportPlugin={async () => bytes}
        onClose={onClose}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Export to Engine Plugins" }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Bundled Engine Plugin names cannot be replaced.",
    );
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.getByRole("button", { name: "Export to File" }),
    ).toHaveProperty("disabled", false);
  });
});
