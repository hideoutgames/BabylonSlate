import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ContentBrowserNewAssetDialog, ContentBrowserNewAssetMenu } from "./content-browser-new-asset-dialog";
import { CONTENT_BROWSER_FOLDER_COLOR } from "./content-browser-folder-tile";
import type { CreatableAssetType } from "../lib/content-browser-helpers";
import { ENGINE_CODE_BASE_CLASSES } from "@haptic/object-model";
import { createExtensionSettings, normalizeExtensionContributions } from "@haptic/assets";
import { extensionAssetTypes } from "../lib/extension-asset-types";

const weatherTypes = extensionAssetTypes([{
  extensionGuid: "weather", folderName: "weather", folderPath: "extensions/weather", settingsPath: "extensions/weather/extension.json",
  contentPath: "extensions/weather/assets", source: "project", readOnly: false,
  settings: { ...createExtensionSettings("Weather", "weather"), contributes: normalizeExtensionContributions({ assetTypes: [
    { id: "preset", title: "Weather Preset", sections: [{ id: "s", title: "S", fields: [{ id: "rain", label: "Rain", type: "number" }] }] },
    { id: "zone", title: "Weather Zone", category: "World", description: "Where a preset applies.", sections: [{ id: "s", title: "S", fields: [{ id: "radius", label: "Radius", type: "number" }] }] },
  ] }) },
}]);

const layout = vi.hoisted(() => ({ phone: false }));
vi.mock("../shell/use-platform-layout", () => ({
  usePhoneLayout: () => layout.phone,
  usePhoneTouchSizing: () => layout.phone,
}));

function renderDialog(
  overrides: Partial<Parameters<typeof ContentBrowserNewAssetDialog>[0]> = {},
) {
  const onOpenChange = vi.fn();
  const onNameChange = vi.fn();
  const onParentClassChange = vi.fn();
  const onCreate = vi.fn();
  const utils = render(
    <ContentBrowserNewAssetDialog
      open
      onOpenChange={onOpenChange}
      type={"Scene" as CreatableAssetType}
      name=""
      onNameChange={onNameChange}
      parentClass="Object"
      onParentClassChange={onParentClassChange}
      onCreate={onCreate}
      {...overrides}
    />,
  );
  return {
    ...utils,
    onOpenChange,
    onNameChange,
    onParentClassChange,
    onCreate,
  };
}

/** jsdom has no PointerEvent; keep the fields the tree's row gestures read. */
function tap(path: string) {
  const row = screen.getByTestId(`tree-row-${path}`);
  for (const type of ["pointerdown", "pointerup"]) {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: 8, clientY: 8 });
    Object.defineProperties(event, {
      pointerId: { value: 1 },
      pointerType: { value: "mouse" },
      isPrimary: { value: true },
    });
    fireEvent(row, event);
  }
}

describe("ContentBrowserNewAssetDialog", () => {
  it("asks a Timeline Clip for its Timeline Asset, or makes one named after it", () => {
    const onTimelineAssetGuidChange = vi.fn();
    const timelineAssets = [{ guid: "story", name: "Story", type: "Timeline" }];
    const view = renderDialog({ type: "TimelineClip3D", name: "Door Swing", timelineAssets, timelineAssetGuid: null, onTimelineAssetGuidChange });
    expect(screen.getByTestId("new-asset-timeline").textContent).toBe("New Timeline Asset");
    expect(screen.getByText(/A new Timeline Asset named Door Swing Timeline is created beside the clip/)).toBeTruthy();
    view.rerender(
      <ContentBrowserNewAssetDialog open onOpenChange={vi.fn()} type="TimelineClip3D" name="Door Swing" onNameChange={vi.fn()} parentClass="Object"
        onParentClassChange={vi.fn()} onCreate={vi.fn()} timelineAssets={timelineAssets} timelineAssetGuid="story" onTimelineAssetGuidChange={onTimelineAssetGuidChange} />,
    );
    expect(screen.getByTestId("new-asset-timeline").textContent).toBe("Story");
    fireEvent.click(screen.getByTestId("new-asset-timeline-new"));
    expect(onTimelineAssetGuidChange).toHaveBeenCalledWith(null);
  });

  it("creates a Water asset without a style to choose", () => {
    const { onCreate } = renderDialog({ type: "Water", name: "Lagoon" });
    expect(screen.queryByRole("group", { name: "Water Style" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });
  it("lets a Material start as the water Material", () => {
    const onWaterStarterChange = vi.fn();
    renderDialog({ type: "Material", name: "Sea", waterStarter: false, onWaterStarterChange });
    fireEvent.click(screen.getByRole("button", { name: "Water" }));
    expect(onWaterStarterChange).toHaveBeenLastCalledWith(true);
    cleanup();
    renderDialog({ type: "Material", name: "Sea", waterStarter: true, onWaterStarterChange });
    fireEvent.click(screen.getByRole("button", { name: "Empty" }));
    expect(onWaterStarterChange).toHaveBeenLastCalledWith(false);
  });
  afterEach(() => {
    cleanup();
    layout.phone = false;
  });

  it("shows the destination as a Location that opens a folder picker to choose another", () => {
    const onDestinationFolderChange = vi.fn();
    const folderTrees = [{
      name: "assets",
      path: "assets",
      assets: [],
      children: [
        { name: "Levels", path: "assets/Levels", assets: [], children: [] },
        { name: "Props", path: "assets/Props", assets: [], children: [] },
      ],
    }];
    renderDialog({
      destinationFolder: "assets/Levels",
      onDestinationFolderChange,
      folderTrees,
      isFolderDisabled: (path) => path === "assets/Props",
    });
    expect(screen.getByTestId("new-asset-location-path").textContent).toBe("Content/Levels");
    expect(screen.queryByText("File")).toBeNull();
    expect(screen.queryByText("Then")).toBeNull();

    fireEvent.click(screen.getByTestId("new-asset-location"));
    // Opens on the current location, so Choose is ready at once.
    expect(screen.getByTestId("new-asset-location-picker-selection").textContent).toBe("Folder: Content/Levels");
    tap("assets/Props");
    expect(screen.getByTestId("new-asset-location-picker-selection").textContent).toBe("Folder: Content/Levels");
    tap("assets");
    fireEvent.click(screen.getByTestId("new-asset-location-picker-confirm"));
    expect(onDestinationFolderChange).toHaveBeenCalledWith("assets");
    expect(screen.queryByTestId("new-asset-location-picker")).toBeNull();
  });

  it("opens straight to the details of the chosen type on phones", () => {
    layout.phone = true;
    const { onCreate } = renderDialog({ type: "Class", name: "Hero" });
    expect(screen.queryByRole("radiogroup", { name: "Asset Type" })).toBeNull();
    expect((screen.getByRole("textbox", { name: "Name" }) as HTMLInputElement).value).toBe("Hero");
    expect(screen.getByRole("tree", { name: "Parent Class" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("shows the parent class picker only for Class", () => {
    const {
      rerender,
      onOpenChange,
      onNameChange,
      onParentClassChange,
      onCreate,
    } = renderDialog();
    expect(screen.queryByTestId("new-asset-parent")).toBeNull();
    rerender(
      <ContentBrowserNewAssetDialog
        open
        onOpenChange={onOpenChange}
        type="Class"
        name=""
        onNameChange={onNameChange}
        parentClass="Object"
        onParentClassChange={onParentClassChange}
        onCreate={onCreate}
      />,
    );
    expect(screen.getByTestId("new-asset-parent")).toBeTruthy();
    expect(screen.getByTestId("new-asset-parent-search")).toBeTruthy();
    expect(
      screen
        .getByTestId("tree-row-Object")
        .getAttribute("aria-selected"),
    ).toBe("true");
    fireEvent.keyDown(screen.getByRole("tree", { name: "Parent Class" }), { key: "ArrowDown" });
    fireEvent.keyDown(screen.getByRole("tree", { name: "Parent Class" }), { key: "Enter" });
    expect(onParentClassChange).toHaveBeenCalledWith("Actor");
  });

  it.each([
    { name: "Hero", takenNameError: null, busy: false, calls: 1 },
    { name: "", takenNameError: null, busy: false, calls: 0 },
    { name: "Hero", takenNameError: "An asset with this name already exists in the folder.", busy: false, calls: 0 },
    { name: "Hero", takenNameError: null, busy: true, calls: 0 },
  ])("validates keyboard creation: %j", ({ calls, ...props }) => {
    const { onCreate } = renderDialog(props);
    fireEvent.keyDown(screen.getByTestId("new-asset-name"), { key: "Enter" });
    expect(onCreate).toHaveBeenCalledTimes(calls);
  });

  it("starts in the Name field on desktop but skips the text field on touch", async () => {
    renderDialog();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("new-asset-name")));
    cleanup();

    const matchMedia = vi.fn((query: string) => ({ matches: query.includes("coarse") }) as MediaQueryList);
    vi.stubGlobal("matchMedia", matchMedia);
    try {
      renderDialog();
      await waitFor(() => expect(document.activeElement).toBe(screen.getByTestId("new-asset-details")));
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("lists project Classes in the Parent Class tree and filters by search", () => {
    renderDialog({
      type: "Class",
      classAssets: [
        {
          path: "assets/Hero.class.hasset",
          header: { type: "Class", name: "Hero", parentClass: "Actor" },
        },
      ],
    });
    expect(screen.getByTestId("tree-row-Hero")).toBeTruthy();
    expect(
      screen.getByTestId("tree-row-Hero").getAttribute("data-depth"),
    ).toBe("2");
    fireEvent.change(screen.getByTestId("new-asset-parent-search"), {
      target: { value: "Hero" },
    });
    expect(screen.getByTestId("tree-row-Hero")).toBeTruthy();
    expect(screen.queryByTestId("tree-row-GameInstance")).toBeNull();
  });

  it("asks a Code asset for a Class Name and lists every engine base and Code asset as parents; a Class lists Code assets too", () => {
    const classAssets = [
      { path: "assets/Hero.class.hasset", header: { type: "Class", name: "Hero", parentClass: "Actor" } },
      { path: "assets/Door.code.hasset", header: { type: "Code", name: "Door", parentClass: "Actor" } },
    ];
    const { rerender, onOpenChange, onNameChange, onParentClassChange, onCreate } = renderDialog({ type: "Code", parentClass: "Actor", classAssets });
    expect(screen.getByText("Class Name")).toBeTruthy();
    expect(screen.getByRole("tree", { name: "Parent" })).toBeTruthy();
    expect(screen.getByTestId("tree-row-Door")).toBeTruthy();
    // Graph Classes are no Code parents; every engine base a Class can extend is.
    expect(screen.queryByTestId("tree-row-Hero")).toBeNull();
    for (const id of ENGINE_CODE_BASE_CLASSES) expect(screen.getByTestId(`tree-row-${id}`)).toBeTruthy();
    tap("Door");
    expect(onParentClassChange).toHaveBeenCalledWith("Door");
    rerender(
      <ContentBrowserNewAssetDialog open onOpenChange={onOpenChange} type="Class" name="" onNameChange={onNameChange}
        parentClass="Object" onParentClassChange={onParentClassChange} onCreate={onCreate} classAssets={classAssets} />,
    );
    expect(screen.getByText("Name")).toBeTruthy();
    expect(screen.getByTestId("tree-row-Hero")).toBeTruthy();
    expect(screen.getByTestId("tree-row-Door")).toBeTruthy();
    expect(screen.getByTestId("tree-row-FunctionLibrary")).toBeTruthy();
  });

  it("shows a Code asset's Class Name error and refuses Create", () => {
    const { onCreate } = renderDialog({
      type: "Code", name: "my door",
      takenNameError: "A Class Name starts with a letter or _ and holds only letters, digits and _.",
    });
    expect(screen.getByTestId("new-asset-name-taken").textContent).toBe("A Class Name starts with a letter or _ and holds only letters, digits and _.");
    fireEvent.keyDown(screen.getByTestId("new-asset-name"), { key: "Enter" });
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("disables Create when the name is empty or taken", () => {
    const {
      rerender,
      onOpenChange,
      onNameChange,
      onParentClassChange,
      onCreate,
    } = renderDialog();
    expect(
      screen
        .getByTestId("content-browser-new-asset-create")
        .hasAttribute("disabled"),
    ).toBe(true);
    rerender(
      <ContentBrowserNewAssetDialog
        open
        onOpenChange={onOpenChange}
        type="Scene"
        name="main"
        onNameChange={onNameChange}
        parentClass="Object"
        onParentClassChange={onParentClassChange}
        takenNameError="An asset with this name already exists in the folder."
        onCreate={onCreate}
      />,
    );
    expect(screen.getByTestId("new-asset-name-taken").textContent).toBe("An asset with this name already exists in the folder.");
    expect(
      screen
        .getByTestId("content-browser-new-asset-create")
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it.each([".", "..", "Hero."])("rejects %s as Rename does", (name) => {
    const { onCreate } = renderDialog({ name });
    expect(screen.getByTestId("new-asset-name-invalid").textContent).toMatch(/\.|period/);
    const create = screen.getByTestId("content-browser-new-asset-create");
    expect(create.hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(screen.getByTestId("new-asset-name"), { key: "Enter" });
    expect(onCreate).not.toHaveBeenCalled();
  });

  it("creates with the selected type after a name is typed", () => {
    const { onCreate, onNameChange } = renderDialog({ name: "Arena" });
    fireEvent.change(screen.getByTestId("new-asset-name"), {
      target: { value: "Arena2" },
    });
    expect(onNameChange).toHaveBeenCalledWith("Arena2");
    fireEvent.click(screen.getByTestId("content-browser-new-asset-create"));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});

describe("ContentBrowserNewAssetMenu", () => {
  afterEach(() => cleanup());

  it("lists types under their categories and finds one by its id or its label", () => {
    const onSelect = vi.fn();
    const onOpenChange = vi.fn();
    render(
      <ContentBrowserNewAssetMenu open onOpenChange={onOpenChange} anchor={{ x: 40, y: 60 }} onSelect={onSelect} onNewFolder={vi.fn()}>
        <button type="button">New Asset</button>
      </ContentBrowserNewAssetMenu>,
    );
    const menu = screen.getByTestId("new-asset-type-menu");
    const labels = [...menu.querySelectorAll("[data-slot='dropdown-menu-label']")].map((node) => node.textContent);
    expect(labels).toEqual(expect.arrayContaining(["New Asset", "World", "Scripting", "Rendering", "Visual Effects", "AI"]));

    const query = screen.getByTestId("new-asset-type-menu-query");
    fireEvent.change(query, { target: { value: "InputAction" } });
    expect(screen.getByTestId("search-item-InputAction").textContent).toContain("Input Action");
    expect(screen.queryByTestId("search-item-InputAxis")).toBeNull();

    fireEvent.change(query, { target: { value: "basic particle" } });
    // Particle assets sit under Visual Effects, not Rendering.
    const matched = [...menu.querySelectorAll("[data-slot='dropdown-menu-label']")].map((node) => node.textContent);
    expect(matched).toContain("Visual Effects");
    expect(matched).not.toContain("Rendering");
    fireEvent.click(screen.getByTestId("search-item-ParticleEmitter"));
    expect(onSelect).toHaveBeenCalledWith("ParticleEmitter");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("names every multi-word type in words, with a 2D or 3D prefix first", () => {
    render(
      <ContentBrowserNewAssetMenu open onOpenChange={vi.fn()} anchor={{ x: 40, y: 60 }} onSelect={vi.fn()} onNewFolder={vi.fn()}>
        <button type="button">New Asset</button>
      </ContentBrowserNewAssetMenu>,
    );
    const menu = screen.getByTestId("new-asset-type-menu");
    for (const [type, label] of [
      ["SceneLayer", "Scene Layer"],
      ["InputAction", "Input Action"],
      ["InputAxis", "Input Axis"],
      ["DataDefinition", "Data Definition"],
      ["DataTree", "Data Tree"],
      ["FloatCurve", "Float Curve"],
      ["VectorCurve", "Vector Curve"],
      ["ColorCurve", "Color Curve"],
      ["GlobalParameterCollection", "Global Parameter Collection"],
      ["ScriptInterface", "Script Interface"],
      ["GlobalEvent", "Global Event"],
      ["SaveGame", "Save Game"],
      ["SpriteAnimation", "Sprite Animation"],
      ["AnimationGraph2D", "2D Animation Graph"],
      ["SpriteBlendSpace", "Sprite Blend Space"],
      ["AnimationGraph3D", "3D Animation Graph"],
      ["BlendSpace", "Blend Space"],
      ["TimelineClip2D", "2D Timeline Clip"],
      ["TimelineClip3D", "3D Timeline Clip"],
      ["CameraShake", "Camera Shake"],
      ["MaterialInstance", "Material Instance"],
      ["MaterialFunction", "Material Function"],
      ["RenderTarget", "Render Target"],
      ["RenderTargetTexture", "Render Target Texture"],
      ["SkyboxCreator", "Skybox Creator"],
      ["ParticleEmitter", "Basic Particle Emitter"],
      ["ParticleGraph", "Particle Graph"],
      ["ParticleSystem", "Particle System"],
      ["AudioMixer", "Audio Mixer"],
      ["AudioChannel", "Audio Channel"],
      ["SoundAttenuation", "Sound Attenuation"],
      ["BehaviourTree", "Behaviour Tree"],
    ] as const) {
      expect(within(menu).getByTestId(`search-item-${type}`).textContent, type).toBe(label);
    }
  });

  it("lists enabled extensions' asset types under their categories and hands the chosen one to its own handler", () => {
    const onSelect = vi.fn();
    const onSelectExtension = vi.fn();
    render(
      <ContentBrowserNewAssetMenu open onOpenChange={vi.fn()} anchor={{ x: 40, y: 60 }} onSelect={onSelect} onNewFolder={vi.fn()}
        extensionTypes={weatherTypes} onSelectExtension={onSelectExtension}>
        <button type="button">New Asset</button>
      </ContentBrowserNewAssetMenu>,
    );
    const menu = screen.getByTestId("new-asset-type-menu");
    // Without a category a type sits under its extension's name; World holds built-in types and Weather Zone.
    expect(within(menu).getByTestId("search-item-extension.weather.preset").textContent).toBe("Weather Preset");
    const labels = [...menu.querySelectorAll("[data-slot='dropdown-menu-label']")].map((node) => node.textContent);
    expect(labels).toContain("Weather");

    fireEvent.change(screen.getByTestId("new-asset-type-menu-query"), { target: { value: "weather zone" } });
    fireEvent.click(screen.getByTestId("search-item-extension.weather.zone"));
    expect(onSelectExtension).toHaveBeenCalledExactlyOnceWith(weatherTypes[1]);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("describes an extension asset type and offers none of the built-in type options", () => {
    const { onCreate } = renderDialog({ type: "Class", extensionType: weatherTypes[0], name: "Drizzle" });
    expect(screen.getByText("Weather Preset")).toBeTruthy();
    expect(screen.getByTestId("new-asset-type-description").textContent).toBe("Added by Weather.");
    expect(screen.queryByTestId("new-asset-parent")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    expect(onCreate).toHaveBeenCalledOnce();
  });

  it("lists Folder first under Structure, then Class and Code, grey like folder tiles, and makes a folder instead of opening the New Asset dialog", () => {
    const onSelect = vi.fn();
    const onNewFolder = vi.fn();
    render(
      <ContentBrowserNewAssetMenu open onOpenChange={vi.fn()} anchor={{ x: 40, y: 60 }} onSelect={onSelect} onNewFolder={onNewFolder}>
        <button type="button">New Asset</button>
      </ContentBrowserNewAssetMenu>,
    );
    const menu = screen.getByTestId("new-asset-type-menu");
    const items = [...menu.querySelectorAll("[data-testid^='search-item-']")];
    expect(items[0]?.textContent).toBe("Folder");
    const labels = [...menu.querySelectorAll("[data-slot='dropdown-menu-label']")].map((node) => node.textContent);
    // The menu title, then Structure and Class above every other asset type category.
    expect(labels.slice(0, 4)).toEqual(["New Asset", "Structure", "Class", "World"]);
    const classLabel = [...menu.querySelectorAll("[data-slot='dropdown-menu-label']")].find((node) => node.textContent === "Class");
    const classSection = classLabel?.closest("[data-slot='dropdown-menu-group']");
    expect([...(classSection?.querySelectorAll("[data-testid^='search-item-']") ?? [])].map((node) => node.getAttribute("data-testid")))
      .toEqual(["search-item-Class", "search-item-Code"]);
    expect(
      screen.getByTestId("search-item-folder").querySelector("[data-type-icon='Folder']")?.getAttribute("stroke"),
    ).toBe(CONTENT_BROWSER_FOLDER_COLOR);

    fireEvent.click(screen.getByTestId("search-item-folder"));
    expect(onNewFolder).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
  });
});
