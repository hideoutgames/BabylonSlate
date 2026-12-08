import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { IDockviewPanelHeaderProps } from "dockview-react";
import { DocumentationContext, type DocumentationHost, type DocumentationTarget } from "@haptic/editor-kit";
import { DockAssetTypeContext, dockAssetType, dockDocumentationOwner } from "./dock-documentation";
import { HapticDockTab } from "./dock-tab";
import { SettingsCategoryHeader, SettingsSection, SettingsSectionsProvider } from "../components/settings-section";
import type { SettingsSectionsHost } from "../components/use-settings-sections";

afterEach(cleanup);

function docsHost(open: (target: DocumentationTarget) => void, canOpen: (target: DocumentationTarget) => boolean): DocumentationHost {
  return { canOpen, open, gesture: () => null, selectionKey: () => null, nodeSummary: () => undefined, pinDescription: () => undefined };
}

describe("dock documentation", () => {
  it("documents an asset editor's rows by its asset type, except where rows are actors or members", () => {
    expect(dockAssetType("material")).toBe("Material");
    expect(dockAssetType("source-control")).toBeNull();
    expect(dockDocumentationOwner("material")).toEqual({ kind: "assetType", type: "Material" });
    expect(dockDocumentationOwner("scene")).toBeNull();
    expect(dockDocumentationOwner("graph")).toBeNull();
  });

  it("opens a window's page from its tab's menu", () => {
    const open = vi.fn();
    const close = vi.fn();
    const api = { id: "material-preview", title: "Preview", close, onDidTitleChange: () => ({ dispose() {} }) };
    const props = { api, containerApi: { messages: { closeTab: (title: string) => `Close ${title}` } } } as unknown as IDockviewPanelHeaderProps;
    render(
      <DocumentationContext.Provider value={docsHost(open, (target) => target.kind === "panel")}>
        <DockAssetTypeContext.Provider value="Material">
          <HapticDockTab {...props} />
        </DockAssetTypeContext.Provider>
      </DocumentationContext.Provider>,
    );
    fireEvent.contextMenu(screen.getByText("Preview"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(open).toHaveBeenCalledWith({ kind: "panel", id: "material-preview", assetType: "Material" });
    fireEvent.contextMenu(screen.getByText("Preview"));
    fireEvent.click(screen.getByTestId("context-menu-item-dock-tab-close"));
    expect(close).toHaveBeenCalled();
  });
});

describe("settings headings", () => {
  const sections = { isOpen: () => true, setOpen: () => {}, register: () => () => {} };
  const host = { value: sections, sectionIds: [], allOpen: true, setAllOpen: () => {}, openSection: () => {} } as SettingsSectionsHost;

  it("open their page, and a section's heading its section, but not from the settings inside", () => {
    const open = vi.fn();
    const page = { scope: "project", page: "physics" } as const;
    render(
      <DocumentationContext.Provider value={docsHost(open, () => true)}>
        <SettingsCategoryHeader title="Physics" host={host} page={page} />
        <SettingsSectionsProvider value={sections} page={page}>
          <SettingsSection id="simulation" title="Simulation">
            <span>Physics Rate</span>
          </SettingsSection>
        </SettingsSectionsProvider>
      </DocumentationContext.Provider>,
    );
    fireEvent.contextMenu(screen.getByTestId("settings-category-title"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(open).toHaveBeenLastCalledWith({ kind: "settings", scope: "project", page: "physics" });

    fireEvent.contextMenu(screen.getByText("Physics Rate"));
    expect(screen.queryByTestId("open-documentation")).toBeNull();
    fireEvent.contextMenu(screen.getByText("Simulation"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(open).toHaveBeenLastCalledWith({ kind: "settingsSection", scope: "project", page: "physics", section: "Simulation" });
  });
});
