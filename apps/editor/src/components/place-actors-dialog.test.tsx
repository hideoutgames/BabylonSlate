import { useState } from "react";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { PlaceActorsDialog } from "./place-actors-dialog";

/**
 * The Outliner closes this dialog itself after spawning, so that close never
 * goes through the dialog's own `onOpenChange`.
 */
function Harness({ onSelect }: { onSelect?: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" data-testid="reopen" onClick={() => setOpen(true)}>
        Reopen
      </button>
      <PlaceActorsDialog
        open={open}
        onOpenChange={setOpen}
        onSelect={() => {
          onSelect?.();
          setOpen(false);
        }}
        projectItems={[]}
      />
    </>
  );
}

function searchValue(): string {
  return (screen.getByTestId("place-actors-catalog-search") as HTMLInputElement)
    .value;
}

afterEach(() => {
  cleanup();
});

describe("PlaceActorsDialog", () => {
  it("activates a searched actor with the keyboard and ignores composing keys", () => {
    const onSelect = vi.fn();
    render(<Harness onSelect={onSelect} />);
    fireEvent.change(screen.getByTestId("place-actors-catalog-search"), {
      target: { value: "sphere" },
    });
    const row = screen.getByRole("button", { name: /sphere shapes/i });
    fireEvent.keyDown(row, { key: "Enter", isComposing: true });
    expect(onSelect).not.toHaveBeenCalled();
    fireEvent.keyDown(row, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("reopens on the category and search it was left with, after a pick or a dismissal", () => {
    render(<Harness />);
    fireEvent.click(screen.getByTestId("place-actors-catalog-category-Lights"));
    fireEvent.click(screen.getByTestId("place-actors-item-light-point"));

    fireEvent.click(screen.getByTestId("reopen"));
    expect(screen.getByTestId("place-actors-item-light-spot")).toBeTruthy();
    expect(screen.queryByTestId("place-actors-item-shape-box")).toBeNull();

    fireEvent.change(screen.getByTestId("place-actors-catalog-search"), {
      target: { value: "sphere" },
    });
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByTestId("reopen"));
    expect(searchValue()).toBe("sphere");
    expect(screen.getByTestId("place-actors-item-shape-sphere")).toBeTruthy();
  });

  it("keeps filters and scroll for the project session, apart from Scene Layers", async () => {
    const asset = (id: string, assetType: string, path: string) => ({
      id: `asset-${id}`,
      title: id,
      category: "Project",
      kind: { type: "asset" as const, name: id, guid: id, assetType, path },
    });
    const projectItems = [
      asset("Hero", "Class", "assets/actors/Hero.class.hasset"),
      asset("Door", "Prefab", "assets/props/Door.prefab.hasset"),
    ];
    // Each Outliner (one per open Scene) mounts its own dialog; the provider
    // is the project session they share.
    const session = (instance: string, overlay = false) => (
      <EditorSessionStateProvider>
        <PlaceActorsDialog
          key={instance}
          open
          onOpenChange={() => {}}
          onSelect={() => {}}
          projectItems={projectItems}
          overlay={overlay}
        />
      </EditorSessionStateProvider>
    );
    const { rerender } = render(session("first"));
    fireEvent.click(screen.getByTestId("place-actors-catalog-category-Project"));
    fireEvent.click(screen.getByTestId("place-actors-project-filter"));
    fireEvent.click(await screen.findByTestId("place-actors-project-filter-Prefab"));
    await waitFor(() => expect(screen.queryByTestId("place-actors-item-asset-Hero")).toBeNull());
    const body = screen.getByTestId("place-actors-catalog-body");
    body.scrollTop = 80;
    fireEvent.scroll(body);

    rerender(session("second"));
    expect(screen.getByTestId("place-actors-catalog-body")).not.toBe(body);
    expect(screen.getByTestId("place-actors-catalog-body").scrollTop).toBe(80);
    expect(screen.queryByTestId("place-actors-item-asset-Hero")).toBeNull();
    expect(screen.getByTestId("place-actors-item-asset-Door")).toBeTruthy();
    expect(screen.getByTestId("place-actors-project-filter").textContent).toBe("Filter (1)");

    rerender(session("layer", true));
    expect(screen.getByRole("group", { name: "All UI" })).toBeTruthy();
    expect(screen.getByTestId("place-actors-catalog-body").scrollTop).toBe(0);
  });

  it("opens on Featured cards and shows project Models as thumbnail cards apart from other assets", async () => {
    const onSelect = vi.fn();
    const model = {
      id: "asset-tree",
      title: "Tree",
      category: "Models",
      kind: { type: "asset" as const, name: "Tree", guid: "tree", assetType: "Model" },
    };
    const hero = {
      id: "asset-hero",
      title: "Hero",
      category: "Project",
      kind: { type: "asset" as const, name: "Hero", guid: "hero", assetType: "Class" },
    };
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    URL.createObjectURL = vi.fn(() => "blob:tree");
    URL.revokeObjectURL = vi.fn();
    onTestFinished(() => {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
    });
    const loadThumbnail = vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]));
    render(
      <PlaceActorsDialog
        open
        onOpenChange={() => {}}
        onSelect={onSelect}
        projectItems={[model, hero]}
        loadThumbnail={loadThumbnail}
      />,
    );
    expect(screen.getByRole("group", { name: "Featured" })).toBeTruthy();
    expect(screen.queryByTestId("place-actors-item-light-spot")).toBeNull();
    expect(loadThumbnail).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("place-actors-catalog-category-Models"));
    expect(screen.queryByTestId("place-actors-item-asset-hero")).toBeNull();
    await waitFor(() =>
      expect(
        screen
          .getByTestId("place-actors-item-asset-tree")
          .querySelector("img")
          ?.getAttribute("src"),
      ).toBe("blob:tree"),
    );
    expect(loadThumbnail).toHaveBeenCalledWith("tree");

    fireEvent.click(screen.getByTestId("place-actors-catalog-category-Project"));
    expect(screen.queryByTestId("place-actors-item-asset-tree")).toBeNull();
    fireEvent.click(screen.getByTestId("place-actors-item-asset-hero"));
    expect(onSelect).toHaveBeenCalledWith(hero);
  });

  it("lists everything under All above Featured: engine entries by category, then Project and Models by name", () => {
    const asset = (id: string, category: string, assetType: string) => ({
      id: `asset-${id}`,
      title: id,
      category,
      kind: { type: "asset" as const, name: id, guid: id, assetType },
    });
    render(
      <PlaceActorsDialog
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        projectItems={[
          asset("Tree", "Models", "Model"),
          asset("Rock", "Models", "Model"),
          asset("Hero", "Project", "Class"),
          asset("Door", "Project", "Prefab"),
        ]}
      />,
    );
    const nav = screen.getByTestId("place-actors-catalog-categories");
    const categoryIds = [...nav.querySelectorAll("button")].map((button) =>
      button.getAttribute("data-testid")!.replace("place-actors-catalog-category-", ""),
    );
    expect(categoryIds.slice(0, 4)).toEqual(["Models", "Project", "all", "featured"]);
    expect(screen.getByRole("group", { name: "Featured" })).toBeTruthy();

    fireEvent.click(screen.getByTestId("place-actors-catalog-category-all"));
    const sections = [...screen.getByRole("group", { name: "All" }).querySelectorAll("[role=group]")];
    expect(sections.map((section) => section.getAttribute("aria-label"))).toEqual(["Engine", "Project", "Models"]);
    const ids = (section: Element) =>
      [...section.querySelectorAll("[data-testid^=place-actors-item-]")].map((row) =>
        row.getAttribute("data-testid")!.replace("place-actors-item-", ""),
      );
    // Tilemap is declared last but lists with the other Rendering entries.
    expect(ids(sections[0]!).slice(0, 4)).toEqual(["sprite", "mirror", "tilemap", "cable"]);
    expect(ids(sections[0]!)).toContain("empty");
    expect(ids(sections[1]!)).toEqual(["asset-Door", "asset-Hero"]);
    expect(ids(sections[2]!)).toEqual(["asset-Rock", "asset-Tree"]);
    expect(screen.getByTestId("place-actors-item-tilemap").textContent).toContain("Rendering");
    expect(screen.getByTestId("place-actors-item-asset-Door").textContent).toContain("Prefab");
  });

  it("filters Project assets by type from the Filter menu", async () => {
    const asset = (id: string, assetType: string, path: string) => ({
      id: `asset-${id}`,
      title: id,
      category: "Project",
      kind: { type: "asset" as const, name: id, guid: id, assetType, path },
    });
    render(
      <PlaceActorsDialog
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        projectItems={[
          asset("Hero", "Class", "assets/actors/Hero.class.hasset"),
          asset("Door", "Prefab", "assets/props/Door.prefab.hasset"),
        ]}
      />,
    );
    fireEvent.click(screen.getByTestId("place-actors-catalog-category-Project"));
    expect(screen.getByTestId("place-actors-item-asset-Hero").textContent).toContain("assets/actors");

    fireEvent.click(screen.getByTestId("place-actors-project-filter"));
    fireEvent.click(await screen.findByTestId("place-actors-project-filter-Prefab"));
    await waitFor(() => expect(screen.queryByTestId("place-actors-item-asset-Hero")).toBeNull());
    expect(screen.getByTestId("place-actors-item-asset-Door")).toBeTruthy();
    expect(screen.getByTestId("place-actors-project-filter").textContent).toBe("Filter (1)");
  });

  it("keeps Filter and Sort out of the scrolling list and inactive while searching", () => {
    const asset = (id: string, assetType: string, path: string) => ({
      id: `asset-${id}`,
      title: id,
      category: "Project",
      kind: { type: "asset" as const, name: id, guid: id, assetType, path },
    });
    render(
      <PlaceActorsDialog
        open
        onOpenChange={() => {}}
        onSelect={() => {}}
        projectItems={[
          asset("Hero", "Class", "assets/actors/Hero.class.hasset"),
          asset("Door", "Prefab", "assets/props/Door.prefab.hasset"),
        ]}
      />,
    );
    expect(screen.queryByTestId("place-actors-project-toolbar")).toBeNull();
    fireEvent.click(screen.getByTestId("place-actors-catalog-category-Project"));
    const toolbar = screen.getByTestId("place-actors-project-toolbar");
    expect(screen.getByTestId("place-actors-catalog-body").contains(toolbar)).toBe(false);
    const sort = screen.getByTestId("place-actors-project-sort") as HTMLButtonElement;
    expect(sort.disabled).toBe(false);

    fireEvent.change(screen.getByTestId("place-actors-catalog-search"), { target: { value: "door" } });
    expect(sort.disabled).toBe(true);
    expect((screen.getByTestId("place-actors-project-filter") as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("PlaceActorsDialog in a Scene Layer", () => {
  const layerAsset = {
    id: "asset-hud",
    title: "Hud",
    category: "Project",
    kind: { type: "asset" as const, name: "Hud", guid: "hud", assetType: "Class", path: "assets/Hud.class.hasset" },
  };
  const renderLayer = (onSelect = vi.fn()) => {
    render(
      <PlaceActorsDialog open onOpenChange={() => {}} onSelect={onSelect} projectItems={[layerAsset]} overlay />,
    );
    return onSelect;
  };
  const sectionTitles = (testId: string) =>
    [...screen.getByTestId(testId).querySelectorAll(".catalog-card")].map((card) => card.getAttribute("title"));

  it("groups the sidebar as UI, Content and Other and opens on All UI", () => {
    renderLayer();
    const nav = screen.getByTestId("place-actors-catalog-categories");
    expect([...nav.querySelectorAll("p")].map((label) => label.textContent)).toEqual(["UI", "Content", "Other"]);
    expect([...nav.querySelectorAll("button")].map((button) => button.querySelector("span")?.textContent)).toEqual([
      "All UI", "Common", "Layout", "Input", "Form Controls", "Clip And Repeat", "Helpers", "Project", "Non-UI",
    ]);
    expect(screen.getByTestId("place-actors-catalog-category-ui-all").getAttribute("aria-current")).toBe("true");
    expect(screen.getByTestId("place-actors-catalog-search").getAttribute("placeholder")).toBe("Search 2D Elements");
  });

  it("shows every group as cards on All UI, each element once, after Recently Used", () => {
    receiveActiveAppSettingsUpdate({ sceneLayerRecentPlaceActors: ["2d-slider", "gone", "2d-button"] });
    onTestFinished(() => receiveActiveAppSettingsUpdate({ sceneLayerRecentPlaceActors: [] }));
    const onSelect = renderLayer();
    const allUi = screen.getByRole("group", { name: "All UI" });
    expect([...allUi.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual([
      "Recently Used", "Common", "Layout", "Input", "Form Controls", "Clip And Repeat", "Helpers",
    ]);
    expect(sectionTitles("place-actors-recent")).toEqual(["2D Slider", "2D Button"]);
    expect(sectionTitles("place-actors-section-common")).toEqual([
      "2D Panel", "2D Text", "2D Rich Text", "2D Button", "2D Texture", "2D Material",
    ]);
    expect(sectionTitles("place-actors-section-input")).toEqual(["2D Focus Target", "2D Joystick"]);
    expect(screen.getAllByTestId("place-actors-item-2d-button")).toHaveLength(1);
    fireEvent.click(screen.getByTestId("place-actors-recent-2d-slider"));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "2d-slider" }));
  });

  it("hides Recently Used while it is empty, and shows one group alone, Common members included", () => {
    renderLayer();
    expect(screen.queryByTestId("place-actors-recent")).toBeNull();
    fireEvent.click(screen.getByTestId("place-actors-catalog-category-ui-input"));
    expect([...screen.getByRole("group", { name: "Input" }).querySelectorAll(".catalog-card")].map((card) => card.getAttribute("title")))
      .toEqual(["2D Button", "2D Focus Target", "2D Joystick"]);
  });

  it("lists the other engine actors that work on a layer under Non-UI, by category", () => {
    renderLayer();
    fireEvent.click(screen.getByTestId("place-actors-catalog-category-non-ui"));
    expect(screen.getByTestId("place-actors-non-ui-Shapes")).toBeTruthy();
    expect(screen.getByTestId("place-actors-item-sprite")).toBeTruthy();
    expect(screen.getByTestId("place-actors-item-text3d")).toBeTruthy();
    expect(screen.queryByTestId("place-actors-item-mirror")).toBeNull();
    expect(screen.queryByTestId("place-actors-item-camera")).toBeNull();
  });

  it("searches 2D elements first, by title, then keywords, then Content and Non-UI", () => {
    renderLayer();
    const results = (query: string) => {
      fireEvent.change(screen.getByTestId("place-actors-catalog-search"), { target: { value: query } });
      return [...screen.getByRole("group", { name: "Search Results" }).querySelectorAll(":scope > [data-testid]")]
        .map((row) => row.getAttribute("data-testid")!.replace("place-actors-item-", ""));
    };
    const text = results("text");
    // Title prefixes (ignoring "2D") first, in catalog order, then a later title word.
    expect(text.slice(0, 4)).toEqual(["2d-text", "2d-texture", "2d-text-input", "2d-rich-text"]);
    expect(text.indexOf("text3d")).toBeGreaterThan(text.indexOf("2d-rich-text"));
    expect(results("image")).toEqual(expect.arrayContaining(["2d-texture"]));
    expect(results("widget switcher")).toEqual(["scene-layer-switcher"]);
    expect(results("hud")).toEqual(["asset-hud"]);
  });
});
