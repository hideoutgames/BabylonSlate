import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { IndexedAsset } from "@haptic/assets";
import {
  CONTEXT_MENU_LONG_PRESS_MS,
  CONTEXT_MENU_MOVE_TOLERANCE_PX,
  resolveTypeVisual,
} from "@haptic/editor-kit";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { ContentBrowserAssetTile } from "./content-browser-asset-tile";
import { classParentLookup, visualForIndexedAsset } from "../lib/content-browser-helpers";

/** Every multi-word built-in asset header type and the name the editor shows for it. */
const MULTI_WORD_ASSET_TYPE_LABELS = [
  ["SceneLayer", "Scene Layer"],
  ["SpriteAnimation", "Sprite Animation"],
  ["AnimationGraph3D", "3D Animation Graph"],
  ["AnimationGraph2D", "2D Animation Graph"],
  ["BlendSpace", "Blend Space"],
  ["SpriteBlendSpace", "Sprite Blend Space"],
  ["BehaviourTree", "Behaviour Tree"],
  ["SaveGame", "Save Game"],
  ["MaterialFunction", "Material Function"],
  ["MaterialInstance", "Material Instance"],
  ["DataDefinition", "Data Definition"],
  ["DataTree", "Data Tree"],
  ["GlobalParameterCollection", "Global Parameter Collection"],
  ["FloatCurve", "Float Curve"],
  ["VectorCurve", "Vector Curve"],
  ["ColorCurve", "Color Curve"],
  ["TimelineClip2D", "2D Timeline Clip"],
  ["TimelineClip3D", "3D Timeline Clip"],
  ["ScriptInterface", "Script Interface"],
  ["GlobalEvent", "Global Event"],
  ["PluginSettings", "Plugin Settings"],
  ["InputAction", "Input Action"],
  ["InputAxis", "Input Axis"],
  ["AudioMixer", "Audio Mixer"],
  ["AudioChannel", "Audio Channel"],
  ["SoundAttenuation", "Sound Attenuation"],
  ["CameraShake", "Camera Shake"],
  ["ParticleEmitter", "Basic Particle Emitter"],
  ["ParticleGraph", "Particle Graph"],
  ["ParticleSystem", "Particle System"],
  ["SkyboxCreator", "Skybox Creator"],
  ["RenderTarget", "Render Target"],
  ["RenderTargetTexture", "Render Target Texture"],
] as const;

function asset(): IndexedAsset {
  return {
    rootId: "project",
    path: "assets/hero.hasset",
    header: {
      dependencyMetadataVersion: 1, requiredDependencies: [],
      guid: "hero-1",
      type: "Texture",
      name: "hero",
      engineVersion: "0.0.0",
      version: 1,
      mode: "thin",
      dependencies: [],
      parentClass: null,
      payload: {},
      chunks: [],
    },
  };
}

function renderTile(
  overrides: Partial<Parameters<typeof ContentBrowserAssetTile>[0]> = {},
) {
  const onOpen = vi.fn();
  const onSelect = vi.fn();
  const onLongPressMenu = vi.fn();
  const item = asset();
  const utils = render(
    <ContentBrowserAssetTile
      asset={item}
      selected={false}
      thumbnailUrl={null}
      typeVisual={resolveTypeVisual({ assetType: item.header.type })}
      onOpen={onOpen}
      onSelect={onSelect}
      onLongPressMenu={onLongPressMenu}
      {...overrides}
    />,
  );
  return {
    ...utils,
    onOpen,
    onSelect,
    onLongPressMenu,
    tile: screen.getByTestId("content-item-assets/hero.hasset"),
  };
}

describe("ContentBrowserAssetTile", () => {
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("labels a Class by its kind through project parents, and other assets by type", () => {
    const classAsset = (guid: string, name: string, parentClass: string): IndexedAsset => {
      const base = asset();
      return { ...base, path: `assets/${name}.class.hasset`, header: { ...base.header, guid, type: "Class", name, parentClass } };
    };
    const enemy = classAsset("enemy-1", "EnemyBase", "Actor");
    const goblin = classAsset("goblin-1", "Goblin", "EnemyBase");
    const rules = classAsset("rules-1", "GameRules", "Object");
    const parentOf = classParentLookup([enemy, goblin, rules]);
    const subtitle = (item: IndexedAsset) => {
      const { container } = render(
        <ContentBrowserAssetTile
          asset={item}
          selected={false}
          thumbnailUrl={null}
          typeVisual={visualForIndexedAsset(item, parentOf)}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onLongPressMenu={vi.fn()}
        />,
      );
      const text = container.querySelector('[data-slot="card-description"]')?.textContent;
      cleanup();
      return text;
    };
    expect(subtitle(goblin)).toBe("Actor");
    expect(subtitle(rules)).toBe("Object");
    expect(subtitle(asset())).toBe("Texture");
  });

  it("names every multi-word asset type in words on its type line", () => {
    const subtitle = (type: string) => {
      const base = asset();
      const item = { ...base, header: { ...base.header, type } };
      const { container } = render(
        <ContentBrowserAssetTile
          asset={item}
          selected={false}
          thumbnailUrl={null}
          typeVisual={visualForIndexedAsset(item, () => null)}
          onOpen={vi.fn()}
          onSelect={vi.fn()}
          onLongPressMenu={vi.fn()}
        />,
      );
      const text = container.querySelector('[data-slot="card-description"]')?.textContent;
      cleanup();
      return text;
    };
    for (const [type, label] of MULTI_WORD_ASSET_TYPE_LABELS) expect(subtitle(type), type).toBe(label);
  });

  it("opens the context menu after a stationary long press while the pointer is down", async () => {
    vi.useFakeTimers();
    const { tile, onLongPressMenu } = renderTile();
    dispatchPointerEvent(tile, "pointerdown", { clientX: 5, clientY: 5 });
    await act(async () => {
      vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS);
    });
    expect(onLongPressMenu).toHaveBeenCalledWith(5, 5);
  });

  it("does not open the context menu when the pointer moves before the delay", async () => {
    vi.useFakeTimers();
    const { tile, onLongPressMenu } = renderTile();
    dispatchPointerEvent(tile, "pointerdown", { clientX: 5, clientY: 5 });
    await act(async () => {
      dispatchPointerEvent(tile, "pointermove", {
        clientX: 5 + CONTEXT_MENU_MOVE_TOLERANCE_PX + 1,
        clientY: 5,
      });
      vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS);
    });
    expect(onLongPressMenu).not.toHaveBeenCalled();
  });

  it("opens the context menu on right-click", () => {
    const { tile, onLongPressMenu, onSelect } = renderTile();
    const notPrevented = fireEvent.contextMenu(tile, {
      clientX: 12,
      clientY: 18,
    });
    expect(notPrevented).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(onLongPressMenu).toHaveBeenCalledWith(12, 18);
  });

  it("titles a dotted asset name in full", () => {
    const item = asset();
    item.header.name = "Player.Idle";
    const { tile } = renderTile({ asset: item });
    expect(tile.textContent).toContain("Player.Idle");
  });

  it("renames the asset inline in the title row, starting from its shown name, keeping the type line and a non-button host", () => {
    const item = asset();
    item.path = "assets/Hero.hasset";
    item.header.name = "Hero Texture";
    const onRenameDone = vi.fn();
    render(
      <ContentBrowserAssetTile
        asset={item}
        selected
        thumbnailUrl={null}
        typeVisual={resolveTypeVisual({ assetType: item.header.type })}
        onOpen={() => {}}
        onSelect={() => {}}
        onLongPressMenu={() => {}}
        renaming
        onRenameDone={onRenameDone}
      />,
    );
    const tile = screen.getByTestId(`content-item-${item.path}`);
    const field = screen.getByTestId(`content-item-rename-${item.path}`) as HTMLInputElement;
    expect(tile.tagName).toBe("DIV");
    // The field starts from the display name, not the file stem.
    expect(field.value).toBe("Hero Texture");
    expect(document.activeElement).toBe(field);
    // Same 20px row as the title on every pointer, so the type line stays put.
    expect(field.className).toContain("h-5");
    expect(field.className).toContain("pointer-coarse:h-5");
    expect(field.className).not.toContain("pointer-coarse:h-9");
    expect(field.getAttribute("enterkeyhint")).toBe("done");
    expect(tile.textContent).toContain("Texture");
    fireEvent.change(field, { target: { value: "Champion" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(onRenameDone).toHaveBeenCalledWith("Champion");
  });

  it("selects on click", () => {
    const { tile, onSelect } = renderTile();
    fireEvent.click(tile);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("selects nothing with the release that ends a long-press menu, then selects on the next tap", async () => {
    vi.useFakeTimers();
    const { tile, onSelect, onLongPressMenu } = renderTile();
    dispatchPointerEvent(tile, "pointerdown", { clientX: 5, clientY: 5 });
    await act(async () => {
      vi.advanceTimersByTime(CONTEXT_MENU_LONG_PRESS_MS);
    });
    expect(onLongPressMenu).toHaveBeenCalledOnce();
    dispatchPointerEvent(tile, "pointerup", { clientX: 5, clientY: 5 });
    fireEvent.click(tile, { detail: 1 });
    expect(onSelect).not.toHaveBeenCalled();

    dispatchPointerEvent(tile, "pointerdown", { clientX: 5, clientY: 5 });
    dispatchPointerEvent(tile, "pointerup", { clientX: 5, clientY: 5 });
    fireEvent.click(tile, { detail: 1 });
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it("shows a selection mark only in Select mode and a pressed state wherever it is selected", () => {
    const { rerender } = renderTile({ selected: true });
    const tile = screen.getByTestId("content-item-assets/hero.hasset");
    expect(screen.queryByTestId("content-browser-tile-select-mark")).toBeNull();
    expect(tile.getAttribute("aria-pressed")).toBe("true");
    const item = asset();
    const props = {
      asset: item,
      thumbnailUrl: null,
      typeVisual: resolveTypeVisual({ assetType: item.header.type }),
      onOpen: () => {},
      onSelect: () => {},
      onLongPressMenu: () => {},
      selecting: true,
    };
    rerender(<ContentBrowserAssetTile {...props} selected />);
    expect(screen.getByTestId("content-browser-tile-select-mark").getAttribute("data-selected")).toBe("true");
    expect(tile.getAttribute("aria-pressed")).toBe("true");
    rerender(<ContentBrowserAssetTile {...props} selected={false} />);
    expect(screen.getByTestId("content-browser-tile-select-mark").getAttribute("data-selected")).toBe("false");
    expect(tile.getAttribute("aria-pressed")).toBe("false");
  });

  it("does not exclusive-select on a non-primary click", () => {
    const { tile, onSelect } = renderTile();
    fireEvent.click(tile, { button: 2 });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("is not an HTML5 drag source", () => {
    const { tile } = renderTile();
    expect(tile.getAttribute("draggable")).not.toBe("true");
    const setData = vi.fn();
    fireEvent.dragStart(tile, {
      dataTransfer: { setData, effectAllowed: "copyMove" },
    });
    expect(setData).not.toHaveBeenCalled();
  });

  it("badges a Texture as Encoding while its encode runs, though its file shows no state", () => {
    const { unmount } = renderTile();
    expect(screen.queryByTestId("texture-compression-hero-1")).toBeNull();
    unmount();
    renderTile({ encoding: true });
    expect(screen.getByTestId("texture-compression-hero-1").textContent).toBe("Encoding");
  });

  it("keeps the lock slot hidden when source control is off", () => {
    renderTile();
    const slot = document.querySelector("[data-lock-slot]");
    expect(slot).not.toBeNull();
    expect(slot?.classList.contains("hidden")).toBe(true);
    expect(slot?.getAttribute("data-lock-state")).toBeNull();
  });

  it("marks our lock with a filled lock badge named for us", () => {
    renderTile({ sourceControlEnabled: true, lockState: "mine" });
    const slot = document.querySelector<HTMLElement>("[data-lock-slot]");
    expect(slot?.classList.contains("hidden")).toBe(false);
    expect(slot?.getAttribute("data-lock-state")).toBe("mine");
    expect(slot?.querySelector("svg")?.classList.contains("lucide-lock")).toBe(true);
    expect(slot?.getAttribute("aria-label")).toBe("Locked by You");
  });

  it("marks someone else's lock with an outlined badge that names the holder", () => {
    renderTile({
      sourceControlEnabled: true,
      lockState: "theirs",
      lockOwnerName: "Bob",
    });
    const slot = document.querySelector<HTMLElement>("[data-lock-slot]");
    expect(slot?.getAttribute("data-lock-state")).toBe("theirs");
    expect(slot?.getAttribute("aria-label")).toBe("Locked by Bob");
    expect(slot?.getAttribute("title")).toBe("Locked by Bob");
    // A different glyph from our own lock, not only another colour.
    expect(slot?.querySelector("svg")?.classList.contains("lucide-user-lock")).toBe(true);
  });

  it("marks an asset added since the last commit with a plus, and a modified one with M", () => {
    const { unmount } = renderTile({ sourceControlEnabled: true, changeStatus: "added" });
    const added = screen.getByRole("img", { name: "Added" });
    expect(added.querySelector("svg")?.classList.contains("lucide-plus")).toBe(true);
    unmount();
    renderTile({ sourceControlEnabled: true, changeStatus: "modified" });
    expect(screen.getByRole("img", { name: "Modified" }).textContent).toBe("M");
  });

  it("shows the unsaved star beside the name, named Unsaved Changes, only while unsaved", () => {
    const { rerender } = renderTile({ unsaved: true });
    const star = screen.getByLabelText("Unsaved Changes");
    expect(star.textContent).toBe("*");
    // In the title row with the name, not over the thumbnail with the badges.
    expect(star.closest("[data-slot=card-title]")?.textContent).toBe("hero*");
    const item = asset();
    rerender(
      <ContentBrowserAssetTile
        asset={item}
        selected={false}
        thumbnailUrl={null}
        typeVisual={resolveTypeVisual({ assetType: item.header.type })}
        onOpen={() => {}}
        onSelect={() => {}}
        onLongPressMenu={() => {}}
      />,
    );
    expect(screen.queryByLabelText("Unsaved Changes")).toBeNull();
  });

  it("shows no change marker for an unchanged asset", () => {
    renderTile({ sourceControlEnabled: true, changeStatus: null });
    expect(screen.queryByRole("img", { name: /Added|Modified/ })).toBeNull();
  });
});
