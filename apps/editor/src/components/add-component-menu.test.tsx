import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getAppSettingsSnapshot, receiveActiveAppSettingsUpdate, updateAppSettings } from "../context/app-settings-context";
import { announceDocumentationOpened, DocumentationContext, type DocumentationHost } from "@haptic/editor-kit";
import { AddComponentMenu } from "./add-component-menu";
import type { AddComponentItem } from "../panels/add-component-catalog";

afterEach(() => {
  cleanup();
});

const projectModel: AddComponentItem = {
  id: "asset-hero",
  classId: "MeshComponent",
  label: "Hero",
  description: "Model",
  category: "Project",
  properties: { assetGuid: "hero" },
};

describe("AddComponentMenu", () => {
  it.each(["2d", "3d"] as const)("adds Movement to a %s world actor", (physicsWorld) => {
    const onSelect = vi.fn();
    render(<AddComponentMenu open onOpenChange={vi.fn()} onSelect={onSelect} physicsWorld={physicsWorld} />);
    const search = screen.getByTestId("add-component-catalog-search");
    fireEvent.change(search, { target: { value: "movement" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith({ classId: "MovementComponent" });
  });

  it("adds the component whose name matches best to a world actor on Enter, before one that only mentions the word", () => {
    const onSelect = vi.fn();
    render(<AddComponentMenu open onOpenChange={vi.fn()} onSelect={onSelect} />);
    const search = screen.getByTestId("add-component-catalog-search");
    // Nav Agent's category and description sort before Rendering's Mesh.
    fireEvent.change(search, { target: { value: "Mesh" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith({ classId: "MeshComponent" });
  });

  it("offers constraints in both physics worlds and restricts skeletal ragdolls to 3D", () => {
    const onSelect = vi.fn();
    const view = render(<AddComponentMenu open onOpenChange={vi.fn()} onSelect={onSelect} physicsWorld="2d" />);
    expect(screen.queryByTestId("add-component-catalog-item-RagdollComponent")).toBeNull();
    fireEvent.click(screen.getByTestId("add-component-catalog-item-PhysicsConstraintComponent"));
    expect(onSelect).toHaveBeenLastCalledWith({ classId: "PhysicsConstraintComponent" });
    view.rerender(<AddComponentMenu open onOpenChange={vi.fn()} onSelect={onSelect} physicsWorld="3d" />);
    fireEvent.click(screen.getByTestId("add-component-catalog-item-RagdollComponent"));
    expect(onSelect).toHaveBeenLastCalledWith({ classId: "RagdollComponent" });
  });

  it("shows the folder of each component Class whose name another one has", () => {
    const component = (classId: string, label: string, path: string): AddComponentItem => ({ id: `class-${classId}`, classId, label, path, description: "Actor Component", category: "Project", properties: {} });
    render(<AddComponentMenu open onOpenChange={vi.fn()} onSelect={vi.fn()} projectItems={[
      component("Health", "Health", "Content/Health.class.hasset"), component("Health_2", "Health", "Content/Forest/Health_2.class.hasset"), component("Armor", "Armor", "Content/Armor.class.hasset"),
    ]} />);
    const text = (classId: string) => screen.getByTestId(`add-component-catalog-item-class-${classId}`).textContent;
    expect(text("Health")).toContain("Health (Content)");
    expect(text("Health_2")).toContain("Health (Content/Forest)");
    expect(text("Armor")).not.toContain("(");
  });

  it("passes classId and property overrides when a project Model is picked from search", () => {
    const onSelect = vi.fn();
    render(
      <AddComponentMenu
        open
        onOpenChange={vi.fn()}
        onSelect={onSelect}
        projectItems={[projectModel]}
      />,
    );
    const search = screen.getByTestId("add-component-catalog-search");
    fireEvent.change(search, { target: { value: "hero" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith({
      classId: "MeshComponent",
      properties: { assetGuid: "hero" },
    });
  });

  it("lists the Project category after every engine category", () => {
    render(
      <AddComponentMenu
        open
        onOpenChange={vi.fn()}
        onSelect={vi.fn()}
        projectItems={[projectModel]}
      />,
    );
    const categories = screen
      .getAllByTestId(/^add-component-catalog-category-/)
      .map((row) => row.dataset.testid);
    expect(categories.length).toBeGreaterThan(1);
    expect(categories.at(-1)).toBe("add-component-catalog-category-Project");
  });

  it("still reports engine class picks as classId with no extra properties", () => {
    const onSelect = vi.fn();
    render(
      <AddComponentMenu
        open
        onOpenChange={vi.fn()}
        onSelect={onSelect}
        projectItems={[]}
      />,
    );
    fireEvent.click(
      screen.getByTestId("add-component-catalog-item-LightComponent"),
    );
    expect(onSelect).toHaveBeenCalledWith({ classId: "LightComponent" });
  });

  it("opens an engine component's page from its row menu and none for a project's own class", () => {
    // The editor's host announces each page it opens, which closes the menu.
    const open = vi.fn(() => announceDocumentationOpened());
    const host = {
      canOpen: (target: { kind: string; classId?: string }) => target.kind === "component" && target.classId === "LightComponent",
      open,
      gesture: () => null,
      selectionKey: () => null,
      nodeSummary: () => undefined,
      pinDescription: () => undefined,
    } as DocumentationHost;
    const onOpenChange = vi.fn();
    render(
      <DocumentationContext.Provider value={host}>
        <AddComponentMenu
          open
          onOpenChange={onOpenChange}
          onSelect={vi.fn()}
          projectItems={[{ id: "class-hero", classId: "Hero", label: "Hero", description: "Class", category: "Project" }]}
        />
      </DocumentationContext.Provider>,
    );
    fireEvent.contextMenu(screen.getByTestId("add-component-catalog-item-LightComponent"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(open).toHaveBeenCalledWith({ kind: "component", classId: "LightComponent" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    fireEvent.contextMenu(screen.getByTestId("add-component-catalog-item-class-hero"));
    expect(screen.queryByTestId("open-documentation")).toBeNull();
  });
});

describe("AddComponentMenu in a Scene Layer host", () => {
  // Waits behind the saves a test's picks queued.
  afterEach(() => updateAppSettings((settings) => {
    settings.sceneLayerRecentComponents = [];
  }));
  const water: AddComponentItem = {
    id: "asset-pond", classId: "WaterLakeComponent", label: "Pond", description: "Water", category: "Project",
    properties: { assetGuid: "pond" },
  };
  const renderLayer = (onSelect = vi.fn()) => {
    render(
      <AddComponentMenu open onOpenChange={vi.fn()} onSelect={onSelect} overlay physicsWorld="2d" projectItems={[projectModel, water]} />,
    );
    return onSelect;
  };
  const categoryRows = () =>
    screen.getAllByTestId(/^add-component-catalog-category-/).map((row) => [
      row.dataset.testid!.replace("add-component-catalog-category-", ""),
      row.getAttribute("aria-expanded"),
    ]);
  const itemIds = () =>
    screen.getAllByTestId(/^add-component-catalog-item-/).map((row) => row.dataset.testid!.replace("add-component-catalog-item-", ""));

  it("lists the UI groups expanded, then Other collapsed, then Project, with no Overlay category", () => {
    renderLayer();
    expect(categoryRows()).toEqual([
      ["Common", "true"], ["Layout", "true"], ["Input", "true"], ["Form Controls", "true"],
      ["Clip and Repeat", "true"], ["Helpers", "true"], ["Other", "false"], ["Project", "true"],
    ]);
    expect(screen.queryByTestId("add-component-catalog-item-AudioComponent")).toBeNull();
    // 2D Button is listed in Common and again in its home group, Input.
    expect(itemIds().filter((id) => id.endsWith("2DButtonComponent"))).toEqual(["common:2DButtonComponent", "2DButtonComponent"]);
    expect(screen.getByTestId("add-component-catalog-item-2DTextComponent").getAttribute("title")).toBe("Draws text from a Font");
    // A Water asset is world-only.
    expect(screen.queryByTestId("add-component-catalog-item-asset-pond")).toBeNull();
  });

  it("opens Other to show each component with its category", () => {
    renderLayer();
    fireEvent.click(screen.getByTestId("add-component-catalog-category-Other"));
    const audio = screen.getByTestId("add-component-catalog-item-AudioComponent");
    expect(audio.textContent).toContain("Audio");
    expect(audio.querySelector('[data-slot="catalog-menu-detail"]')?.textContent).toBe("Audio");
    expect(screen.getByTestId("add-component-catalog-item-SpriteComponent").textContent).toContain("Rendering");
  });

  it("ranks a search: 2D elements by title first, then other components, then project items, each once", () => {
    const onSelect = renderLayer();
    const search = screen.getByTestId("add-component-catalog-search");
    fireEvent.change(search, { target: { value: "text" } });
    const ids = itemIds();
    // Results stay under their groups, which list in the order of their best match.
    expect(ids.slice(0, 4)).toEqual(["2DTextComponent", "2DTextureComponent", "2DRichTextComponent", "2DTextInputComponent"]);
    expect(ids.indexOf("Text3DComponent")).toBeGreaterThan(3);
    expect(ids.some((id) => id.startsWith("common:") || id.startsWith("recent:"))).toBe(false);
    fireEvent.change(search, { target: { value: "hbox" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith({ classId: "2DHorizontalBoxComponent" });
    fireEvent.change(search, { target: { value: "hero" } });
    expect(itemIds()).toEqual(["asset-hero"]);
  });

  it("records picks in Recently Used, shown first and expanded, and still in their own group", async () => {
    receiveActiveAppSettingsUpdate({ sceneLayerRecentComponents: ["gone"] });
    renderLayer();
    expect(screen.queryByTestId("add-component-catalog-category-Recently Used")).toBeNull();
    fireEvent.click(screen.getByTestId("add-component-catalog-item-2DSliderComponent"));
    await waitFor(() => expect(getAppSettingsSnapshot().settings.sceneLayerRecentComponents).toEqual(["2DSliderComponent"]));
    cleanup();
    renderLayer();
    expect(categoryRows()[0]).toEqual(["Recently Used", "true"]);
    expect(screen.getByTestId("add-component-catalog-item-recent:2DSliderComponent")).toBeTruthy();
    expect(screen.getByTestId("add-component-catalog-item-2DSliderComponent")).toBeTruthy();
  });

  it("records nothing from a Scene host", () => {
    render(<AddComponentMenu open onOpenChange={vi.fn()} onSelect={vi.fn()} />);
    fireEvent.click(screen.getByTestId("add-component-catalog-item-LightComponent"));
    expect(getAppSettingsSnapshot().settings.sceneLayerRecentComponents).toEqual([]);
  });
});
