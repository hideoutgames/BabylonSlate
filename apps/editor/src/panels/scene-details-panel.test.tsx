import { strayReferences } from "@haptic/editor-kit/test-support/stray-references";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import type { RenderEffectsSettings, SerializedActor, SerializedComponent, SerializedScene, ShadowOverrides, TagDefinition } from "@haptic/core";
import {
  ACTOR_TAGS_PROPERTY,
  normalizeTagContainer,
  createActor,
  createDefaultScene,
  createDefaultSceneLayer,
  createMeshComponent,
  createRichText2DComponent,
  createText2DComponent,
  createText3DComponent,
  createSceneStreamingActor,
  eulerDegreesToQuaternion,
  identitySerializedTransform,
  normalizeScene,
  normalizeRenderEffectsSettings,
  normalizeShadowSettings,
  defaultScalabilitySettings,
  quaternionToEulerDegrees,
  sceneLayerToEditorScene,
} from "@haptic/core";
import { AssetCreateProvider, DocumentationContext, EditorReadOnlyContext, TagProvider } from "@haptic/editor-kit";
import docsIndex from "virtual:haptic-docs-index";
import { documentationHost } from "../lib/documentation-index";
import { dispatchPointerEvent } from "@haptic/editor-kit/test-support/pointer-events";
import { SceneDetailsPanel } from "./scene-details-panel";
import { whatEdits } from "../testing/try-every-command";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import * as componentPropertyRowsModule from "../lib/component-property-rows";
import { clearTextEditorSessions, getTextEditorSession } from "../services/text-editor-sessions";
import { RENDERING_SETTINGS_SECTIONS } from "../components/rendering-settings-sections";
import { AppSettingsProvider, receiveActiveAppSettingsUpdate } from "../context/app-settings-context";
import { MemoryAppSettingsStore } from "@haptic/vfs/test-support/memory-app-settings";
import { persistableDocumentContent } from "../lib/scene-layer-document";
import { headerMetaForSave } from "../services/project-document-meta";
import { diffSceneCommands, EditSession } from "@haptic/edit";
import type { SceneShapeEditTarget } from "../context/scene-editing-context";

if (
  typeof window !== "undefined" &&
  typeof window.PointerEvent === "undefined"
) {
  class PointerEventPolyfill extends MouseEvent {
    constructor(type: string, init?: MouseEventInit) {
      super(type, init);
    }
  }
  window.PointerEvent = PointerEventPolyfill as unknown as typeof PointerEvent;
}

/** This device's Shadows (Engine Settings → Scalability), which a Scene's Shadows overrides apply over. */
function setDeviceShadows(shadows: ShadowOverrides | undefined) {
  act(() => receiveActiveAppSettingsUpdate({ scalability: { ...defaultScalabilitySettings(), ...(shadows ? { shadows: normalizeShadowSettings(shadows) } : {}) } }));
}

const harness = vi.hoisted(() => ({
  selectedActorIds: [] as string[],
  shapeEditTarget: null as SceneShapeEditTarget | null,
  setShapeEditTarget: vi.fn<(target: SceneShapeEditTarget | null) => void>(),
  setSelectedActorIds: vi.fn<(ids: string[]) => void>(),
  scene: null as SerializedScene | null,
  prefabComponents: [] as SerializedComponent[],
  /** Assets a test creates after mount; the registry mock lists them. */
  createdAssets: [] as Array<{ header: Record<string, unknown>; path: string }>,
  /** Further open documents, as tabs with unsaved content. */
  openTabs: [] as Array<{ kind: string; path: string; content: unknown }>,
  documentKind: "scene" as "scene" | "scene-layer",
  /** The layout inputs the viewport publishes (null: its fonts are not registered yet). */
  overlayLayoutOptions: null as import("@haptic/core").OverlayLayoutOptions | null,
  documentId: "scene:assets/Main.scene.hasset",
  render: {
    mode: "pbr" as "pbr" | "cel",
    cel: { shadowBands: 4 },
    effects: undefined as RenderEffectsSettings | undefined,
  },
  applySceneChange: vi.fn<
    (id: string, scene: SerializedScene) => Promise<boolean>
  >(async () => true),
  /** Project Settings Scene Layer post-processing, which a Scene Layer's Inspector shows and edits. */
  sceneLayerPostProcessStack: [] as Array<{ id: string; materialGuid: string; enabled: boolean }>,
  updateProjectSettings: vi.fn<(settings: Record<string, unknown>) => void>(),
  /** When set, keeps `projectDocument`, `assetRegistry`, and non-scene `documentRevisions` stable across renders (matching production DocumentProvider). */
  stableProviderContext: null as {
    projectDocument: unknown;
    assetRegistry: unknown;
    documentRevisions: Record<string, number>;
  } | null,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({ documentId: harness.documentId }),
}));

vi.mock("../context/scene-editing-context", async (importOriginal) => ({
  useSceneEditing: () => ({
    selectedActorIds: harness.selectedActorIds,
    setSelectedActorIds: harness.setSelectedActorIds,
    shapeEditTarget: harness.shapeEditTarget,
    setShapeEditTarget: harness.setShapeEditTarget,
  }),
  useOptionalSceneEditing: () => ({ overlayLayoutOptions: harness.overlayLayoutOptions }),
  selectionAfterLockChange: (await importOriginal<typeof import("../context/scene-editing-context")>()).selectionAfterLockChange,
}));

vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: harness.documentId,
      ref: {
        kind: harness.documentKind,
        path: "assets/Main.scene.hasset",
        label: "Main Scene",
      },
      content: harness.scene,
      layout: null,
      dirty: false,
    },
    ...harness.openTabs.map(({ kind, path, content }) => ({
      id: `${kind}:${path}`, ref: { kind: kind as "graph", path, label: path }, content, layout: null, dirty: true,
    })),
  ],
  applySceneChange: harness.applySceneChange,
  updateProjectSettings: harness.updateProjectSettings,
  ...(harness.stableProviderContext ? { documentRevisions: harness.stableProviderContext.documentRevisions } : {}),
  projectDocument: harness.stableProviderContext?.projectDocument ?? {
    settings: {
      sceneLayerPostProcessStack: harness.sceneLayerPostProcessStack,
      twoD: { sortingLayers: ["Background", "Default", "UI"] },
      fonts: { defaultFontGuid: null, globalFallback: "sans-serif" },
      gameInstanceClass: "MyGame",
      // A new block each read, as an edited project document is.
      render: { ...harness.render },
    },
  },
  assetRegistry: harness.stableProviderContext?.assetRegistry ?? {
    list: () => [
      ...harness.createdAssets,
      ...(harness.prefabComponents.length ? [{
        header: {
          guid: "class-rich-label", name: "RichLabel", type: "Class", parentClass: "Actor",
          payload: { components: harness.prefabComponents },
        },
        path: "assets/RichLabel.class.hasset",
      }] : []),
      {
        header: { guid: "scene-cave", name: "Cave", type: "Scene", parentClass: null },
        path: "assets/Cave.scene.hasset",
      },
      {
        header: {
          guid: "mesh-1",
          name: "Rock",
          type: "Model",
          parentClass: null,
        },
        path: "assets/Rock.model.hasset",
      },
      {
        header: {
          guid: "tex-1",
          name: "Atlas",
          type: "Texture",
          parentClass: null,
        },
        path: "assets/Atlas.texture.hasset",
      },
      {
        header: {
          guid: "class-1",
          name: "MyGame",
          type: "Class",
          parentClass: "GameInstance",
        },
        path: "assets/MyGame.class.hasset",
      },
      {
        header: {
          guid: "pp-blur",
          name: "Blur",
          type: "Material",
          parentClass: null,
          payload: { domain: "postProcess" },
        },
        path: "assets/Blur.material.hasset",
      },
      {
        header: {
          guid: "mat-rock",
          name: "Rock",
          type: "Material",
          parentClass: null,
          payload: { domain: "surface" },
        },
        path: "assets/Rock.material.hasset",
      },
      {
        header: {
          guid: "layer-hud",
          name: "HUD",
          type: "SceneLayer",
          parentClass: null,
        },
        path: "assets/Hud.scenelayer.hasset",
      },
    ],
    getByGuid: (guid: string) =>
      guid === "mesh-1"
        ? {
            header: {
              guid: "mesh-1", name: "Rock", type: "Model",
              payload: { materialSlots: [{ index: 0, name: "Rock", materialGuid: "mat-rock" }] },
            },
            path: "assets/Rock.model.hasset",
          }
        : undefined,
  },
})));

beforeEach(() => {
  harness.selectedActorIds = [];
  harness.shapeEditTarget = null;
  harness.setShapeEditTarget.mockReset();
  harness.setSelectedActorIds.mockReset();
  harness.documentKind = "scene";
  harness.overlayLayoutOptions = null;
  harness.documentId = "scene:assets/Main.scene.hasset";
  harness.sceneLayerPostProcessStack = [];
  harness.updateProjectSettings.mockReset();
  harness.render.mode = "pbr";
  setDeviceShadows(undefined);
  harness.render.effects = undefined;
  harness.scene = createDefaultScene();
  harness.prefabComponents = [];
  harness.createdAssets = [];
  harness.openTabs = [];
  harness.applySceneChange.mockClear();
});

afterEach(() => {
  cleanup();
});

function scene() {
  if (!harness.scene) throw new Error("scene fixture missing");
  return harness.scene;
}

describe("scene shape editing", () => {
  it("targets a later spline independently of component disclosure without changing the scene", () => {
    scene().actors = [createActor("paths", "Paths", { components: [
      { id: "river", classId: "WaterRiverComponent", properties: {} },
      { id: "curve", classId: "SplineComponent", properties: {} },
      createMeshComponent("mesh", "box"),
    ] })];
    harness.selectedActorIds = ["paths"];
    const panel = () => <SceneDetailsPanel {...({} as IDockviewPanelProps)} />;
    const view = render(panel());
    const riverHeader = screen.getByRole("button", { name: /^Water River$/ });
    fireEvent.click(riverHeader);
    expect(riverHeader.getAttribute("aria-expanded")).toBe("false");
    expect(screen.getAllByRole("button", { name: /^Edit .* in Viewport$/ })).toHaveLength(2);
    expect(screen.getByTestId("component-shape-edit-river").getAttribute("aria-pressed")).toBe("true");
    const curveTarget = screen.getByTestId("component-shape-edit-curve");
    fireEvent.click(curveTarget);
    expect(harness.setShapeEditTarget).toHaveBeenLastCalledWith({ actorId: "paths", componentId: "curve" });
    harness.shapeEditTarget = harness.setShapeEditTarget.mock.lastCall![0];
    view.rerender(panel());
    expect(curveTarget.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("component-shape-edit-river").getAttribute("aria-pressed")).toBe("false");
    expect(riverHeader.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(screen.getByTestId("component-shape-edit-river"));
    expect(harness.setShapeEditTarget).toHaveBeenLastCalledWith({ actorId: "paths", componentId: "river" });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("disables shape targeting for a locked actor and leaves it out of a shared multi-selection card", () => {
    const actor = createActor("path", "Path", { components: [{ id: "curve", classId: "SplineComponent", properties: {} }], locked: true });
    scene().actors = [actor, createActor("other", "Other", { components: [{ id: "other-curve", classId: "SplineComponent", properties: {} }] })];
    harness.selectedActorIds = [actor.id];
    const panel = () => <SceneDetailsPanel {...({} as IDockviewPanelProps)} />;
    const view = render(panel());
    expect(screen.getByTestId("component-shape-edit-curve").hasAttribute("disabled")).toBe(true);
    actor.locked = false;
    harness.selectedActorIds = [actor.id, "other"];
    view.rerender(panel());
    expect(screen.getByTestId("component-card-curve")).toBeTruthy();
    expect(screen.queryByTestId("component-shape-edit-curve")).toBeNull();
    expect(harness.setShapeEditTarget).not.toHaveBeenCalled();
  });
});

describe("Class variable values", () => {
  const variables = [
    { id: "v-mood", name: "Mood", typeId: "enum", typeClassId: "mood" },
    { id: "v-stats", name: "Stats", typeId: "struct", typeClassId: "stats" },
    { id: "v-weapon", name: "Weapon", typeId: "class", typeClassId: "Item" },
    { id: "v-skin", name: "Skin", typeId: "asset", typeClassId: "Texture" },
  ];
  const lastScene = () => harness.applySceneChange.mock.calls.at(-1)![1];
  const panel = () => <SceneDetailsPanel {...({} as IDockviewPanelProps)} />;
  beforeEach(() => {
    harness.createdAssets = [
      { path: "assets/Mood.enum.hasset", header: { guid: "mood", name: "Mood", type: "Enum", payload: { members: [{ id: "calm", name: "Calm", value: 0 }, { id: "angry", name: "Angry", value: 1 }] } } },
      { path: "assets/Stats.structure.hasset", header: { guid: "stats", name: "Stats", type: "Structure", payload: { fields: [{ id: "f-speed", name: "Speed", typeId: "float", defaultValue: 4 }] } } },
      { path: "assets/Item.class.hasset", header: { guid: "item", name: "Item", type: "Class", parentClass: "Actor", payload: {} } },
      { path: "assets/Sword.class.hasset", header: { guid: "sword", name: "Sword", type: "Class", parentClass: "Item", payload: {} } },
      { path: "assets/Hero.class.hasset", header: { guid: "hero", name: "Hero", type: "Class", parentClass: "Actor", payload: { variables } } },
      { path: "assets/Kit.class.hasset", header: { guid: "kit", name: "Kit", type: "Class", parentClass: "ActorComponent", payload: { variables } } },
    ];
  });

  it("edits a placed actor's Enum, Structure, Class and Asset values", async () => {
    scene().actors = [createActor("hero-1", "Hero 1", { classId: "Hero" })];
    harness.selectedActorIds = ["hero-1"];
    render(panel());
    fireEvent.click(screen.getByTestId("property-actor-hero-1-var-v-mood"));
    const angry = await screen.findByRole("option", { name: "Angry" });
    fireEvent.pointerDown(angry);
    fireEvent.click(angry);
    expect(lastScene().actors[0]!.variables).toEqual({ "v-mood": "angry" });

    const speed = screen.getByTestId("property-actor-hero-1-var-v-stats");
    fireEvent.change(speed, { target: { value: "8" } });
    fireEvent.blur(speed);
    expect(lastScene().actors[0]!.variables).toEqual({ "v-stats": { "f-speed": 8 } });

    fireEvent.click(screen.getByTestId("property-actor-hero-1-var-v-weapon"));
    // Only Classes of the variable's Class Type.
    expect(await screen.findByTestId("search-item-Item")).toBeTruthy();
    expect(screen.queryByTestId("search-item-Hero")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-Sword"));
    expect(lastScene().actors[0]!.variables).toEqual({ "v-weapon": "Sword" });

    fireEvent.click(screen.getByTestId("property-actor-hero-1-var-v-skin"));
    fireEvent.click(await screen.findByTestId("search-item-tex-1"));
    expect(lastScene().actors[0]!.variables).toEqual({ "v-skin": "tex-1" });
  });

  const moodEnum = { kind: "enum", guid: "mood", name: "Mood", members: [{ id: "calm", name: "Calm", value: 0 }, { id: "angry", name: "Angry", value: 1 }] };
  const badgeClass = { nodes: [], edges: [], members: [{ id: "v-mood", kind: "variable" as const, name: "Mood", typeId: "enum", typeClassId: "mood" }] };
  const typeAssets = (enumPayload: unknown, classPayload: unknown) => [
    { path: "assets/Mood.enum.hasset", header: { guid: "mood", name: "Mood", type: "Enum", payload: enumPayload } },
    { path: "assets/Badge.class.hasset", header: { guid: "badge", name: "Badge", type: "Class", parentClass: "SceneLayerActor", payload: classPayload } },
  ];
  it.each([
    ["a freshly loaded project, from the saved headers", () => {
      harness.createdAssets = typeAssets(headerMetaForSave("Enum", moodEnum), headerMetaForSave("Class", badgeClass));
    }],
    ["open tabs that are not saved yet", () => {
      harness.createdAssets = typeAssets({ members: [] }, {});
      harness.openTabs = [
        { kind: "enum", path: "assets/Mood.enum.hasset", content: moodEnum },
        { kind: "graph", path: "assets/Badge.class.hasset", content: badgeClass },
      ];
    }],
  ])("sets a Scene Layer actor's Enum value with %s", async (_label, load) => {
    load();
    harness.documentKind = "scene-layer";
    scene().actors = [createActor("badge-1", "Badge 1", { classId: "Badge", variables: { "v-mood": "angry" } })];
    harness.selectedActorIds = ["badge-1"];
    render(panel());
    const mood = screen.getByTestId("property-actor-badge-1-var-v-mood");
    expect(mood.textContent).toContain("Angry");
    expect(screen.queryByText(/no longer/i)).toBeNull();
    fireEvent.click(mood);
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["Calm", "Angry"]);
    const calm = screen.getByRole("option", { name: "Calm" });
    fireEvent.pointerDown(calm);
    fireEvent.click(calm);
    // Calm is what an unset value reads as, so the actor keeps no value of its own.
    expect(lastScene().actors[0]!.variables).toBeUndefined();
  });

  it("gives one pick to every selected actor's component in one scene edit", async () => {
    const kit = (id: string): SerializedComponent => ({ id, classId: "Kit", properties: {} });
    scene().actors = [createActor("a", "A", { components: [kit("kit-a")] }), createActor("b", "B", { components: [kit("kit-b")] })];
    harness.selectedActorIds = ["a", "b"];
    render(panel());
    fireEvent.click(screen.getByTestId("property-a-kit-a-var-v-weapon"));
    fireEvent.click(await screen.findByTestId("search-item-Sword"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    expect(lastScene().actors.map((actor) => actor.components[0]!.variables)).toEqual([{ "v-weapon": "Sword" }, { "v-weapon": "Sword" }]);
  });
});

describe("component card header menu", () => {
  const rich = (id: string, text: string, extra: Record<string, unknown> = {}): SerializedComponent => {
    const component = createRichText2DComponent(id);
    return { ...component, properties: { ...component.properties, text, ...extra } };
  };
  const panel = () => (
    <EditorSessionStateProvider>
      <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
    </EditorSessionStateProvider>
  );
  const menuItem = (testId: string) => screen.getByTestId(testId);
  const openHeaderMenu = (componentId: string) => fireEvent.contextMenu(screen.getByTestId(`component-header-${componentId}`));
  const lastScene = () => harness.applySceneChange.mock.calls.at(-1)![1];

  it("copies a component and pastes it onto one of the same class on another actor and in another document", () => {
    scene().actors = [
      createActor("title", "Title", { components: [rich("title-text", "[b]Hello[/b]", { appearModes: ["fade"], fontSize: 40, layoutSlot: { padding: [1, 1, 1, 1] } })] }),
      createActor("subtitle", "Subtitle", { components: [{ ...rich("subtitle-text", "Old", { layoutSlot: { padding: [7, 7, 7, 7] } }), name: "Sub" }] }),
    ];
    harness.selectedActorIds = ["title"];
    const view = render(panel());
    openHeaderMenu("title-text");
    expect(screen.getByTestId("component-context-menu")).toBeTruthy();
    fireEvent.click(menuItem("component-copy"));
    expect(harness.applySceneChange).not.toHaveBeenCalled();

    harness.selectedActorIds = ["subtitle"];
    view.rerender(panel());
    openHeaderMenu("subtitle-text");
    fireEvent.click(menuItem("component-paste"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const pasted = lastScene().actors[1]!.components[0]!;
    expect(pasted).toMatchObject({ id: "subtitle-text", name: "Sub" });
    expect(pasted.properties).toEqual({ ...scene().actors[0]!.components[0]!.properties, layoutSlot: { padding: [7, 7, 7, 7] } });
    // The inline Text field shows the pasted text.
    harness.scene = lastScene();
    view.rerender(panel());
    expect((screen.getByTestId("text2d-text-subtitle-text-editor") as HTMLTextAreaElement).value).toBe("[b]Hello[/b]");

    // The clipboard outlives the document it was copied from.
    harness.documentId = "scene:assets/Other.scene.hasset";
    harness.scene = { ...createDefaultScene(), actors: [createActor("other", "Other", { components: [rich("other-text", "Other")] })] };
    harness.selectedActorIds = ["other"];
    view.rerender(panel());
    openHeaderMenu("other-text");
    fireEvent.click(menuItem("component-paste"));
    expect(lastScene().actors[0]!.components[0]!.properties.text).toBe("[b]Hello[/b]");
  });

  it("offers Paste only for a copy of the card's class", () => {
    scene().actors = [createActor("hud", "Hud", { components: [rich("rich", "Rich"), createText2DComponent("plain")] })];
    harness.selectedActorIds = ["hud"];
    render(panel());
    openHeaderMenu("rich");
    expect(menuItem("component-paste").hasAttribute("disabled")).toBe(true);
    fireEvent.click(menuItem("component-copy"));
    openHeaderMenu("plain");
    expect(menuItem("component-paste").hasAttribute("disabled")).toBe(true);
    fireEvent.click(menuItem("component-paste"));
    fireEvent.click(screen.getByTestId("context-menu-backdrop"));
    openHeaderMenu("rich");
    expect(menuItem("component-paste").hasAttribute("disabled")).toBe(false);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("keeps Copy but disables Paste and Rename while the document is read-only, as its rows are", () => {
    scene().actors = [createActor("hud", "Hud", { components: [rich("a", "A"), rich("b", "B")] })];
    harness.selectedActorIds = ["hud"];
    render(
      <EditorReadOnlyContext.Provider value>
        {panel()}
      </EditorReadOnlyContext.Provider>,
    );
    openHeaderMenu("a");
    expect(menuItem("component-copy").hasAttribute("disabled")).toBe(false);
    fireEvent.click(menuItem("component-copy"));
    openHeaderMenu("b");
    expect(menuItem("component-paste").hasAttribute("disabled")).toBe(true);
    expect(menuItem("component-rename").hasAttribute("disabled")).toBe(true);
    fireEvent.click(menuItem("component-paste"));
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("pastes onto that component of every selected actor as one Scene change", () => {
    scene().actors = [
      createActor("source", "Source", { components: [rich("source-text", "Copied")] }),
      createActor("a", "A", { components: [rich("a-text", "A")] }),
      createActor("b", "B", { components: [rich("b-text", "B")] }),
    ];
    harness.selectedActorIds = ["source"];
    const view = render(panel());
    openHeaderMenu("source-text");
    fireEvent.click(menuItem("component-copy"));
    harness.selectedActorIds = ["a", "b"];
    view.rerender(panel());
    openHeaderMenu("a-text");
    fireEvent.click(menuItem("component-paste"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    expect(lastScene().actors.map((actor) => actor.components[0]!.properties.text)).toEqual(["Copied", "Copied", "Copied"]);
  });

  it("starts the card's inline rename from the menu", () => {
    scene().actors = [createActor("hud", "Hud", { components: [rich("rich", "Rich")] })];
    harness.selectedActorIds = ["hud"];
    render(panel());
    openHeaderMenu("rich");
    fireEvent.click(menuItem("component-rename"));
    expect((screen.getByTestId("component-rename-rich") as HTMLInputElement).value).toBe("2D Rich Text");
  });

  it("opens from a touch hold on the title without toggling the card", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      scene().actors = [createActor("hud", "Hud", { components: [rich("rich", "Rich")] })];
      harness.selectedActorIds = ["hud"];
      render(panel());
      const header = screen.getByTestId("component-header-rich");
      expect(header.getAttribute("aria-expanded")).toBe("true");
      dispatchPointerEvent(header, "pointerdown", { pointerType: "touch" });
      act(() => vi.advanceTimersByTime(1000));
      dispatchPointerEvent(header, "pointerup", { pointerType: "touch" });
      fireEvent.click(header, { detail: 1 });
      expect(screen.getByTestId("component-context-menu")).toBeTruthy();
      expect(header.getAttribute("aria-expanded")).toBe("true");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("constraint target authoring", () => {
  it("allows cable attachment to an actor without physics and clears the previous component target", async () => {
    const owner = createActor("cable-owner", "Cable", { components: [
      { id: "cable", classId: "CableComponent", properties: { targetActorId: null, targetComponentId: "old-hook" } },
    ] });
    scene().actors = [owner, createActor("attachment", "Empty Hook")];
    harness.selectedActorIds = [owner.id];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("property-cable-owner-cable-targetActorId"));
    fireEvent.click(screen.getByRole("option", { name: /Empty Hook/ }));
    await waitFor(() => expect(harness.applySceneChange).toHaveBeenCalled());
    const saved = normalizeScene(JSON.parse(JSON.stringify(harness.applySceneChange.mock.calls.at(-1)![1])));
    // The end attaches at the picked actor's origin rather than the old local offset.
    expect(saved.actors[0]!.components[0]!.properties).toMatchObject({ targetActorId: "attachment", targetComponentId: null, endPosition: [0, 0, 0] });
  });

  it("selects a physical actor by name and persists the target through the scene change path", async () => {
    const owner = createActor("joint-owner", "Pendulum", { components: [
      { id: "body", classId: "RigidBodyComponent", properties: {} },
      { id: "joint", classId: "PhysicsConstraintComponent", properties: { kind: "hinge", targetActorId: "" } },
    ] });
    const anchor = createActor("anchor", "Ceiling", { components: [createMeshComponent("anchor-mesh", "box", "simple")] });
    const decoration = createActor("decoration", "Decoration", { components: [{ ...createMeshComponent("decor-mesh", "box"), properties: { collisionMode: "none" } }] });
    const terrain = createActor("terrain", "Terrain", { components: [{ id: "landscape", classId: "LandscapeComponent", properties: { collisionsEnabled: true } }] });
    const floating = createActor("float", "Float", { components: [{ id: "buoyancy", classId: "WaterBuoyancyComponent", properties: {} }] });
    scene().actors = [owner, anchor, decoration, terrain, floating, createActor("empty", "Empty")];
    harness.selectedActorIds = [owner.id];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("property-joint-owner-joint-targetActorId"));
    expect(screen.queryByRole("option", { name: /Pendulum/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /Decoration/ })).toBeNull();
    expect(screen.queryByRole("option", { name: /^Empty/ })).toBeNull();
    expect(screen.getByRole("option", { name: /Terrain/ })).toBeTruthy();
    expect(screen.getByRole("option", { name: /Float/ })).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText("Search Physics Actors"), { target: { value: "Ceil" } });
    fireEvent.click(screen.getByRole("option", { name: /Ceiling/ }));
    await waitFor(() => expect(harness.applySceneChange).toHaveBeenCalled());
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    const saved = normalizeScene(JSON.parse(JSON.stringify(next)));
    expect(saved.actors[0]!.components.find((component) => component.id === "joint")!.properties).toMatchObject({ kind: "hinge", targetActorId: "anchor" });
    expect(saved.actors[1]).toEqual(anchor);
  });
});

describe("shared actor Details", () => {
  beforeEach(() => {
    scene().actors = [
      createActor("a", "Alpha", {
        transform: {
          position: [1, 2, 3],
          rotation: eulerDegreesToQuaternion([10, 20, 30]),
          scale: [1, 2, 3],
        },
      }),
      createActor("b", "Beta", {
        transform: {
          position: [4, 5, 6],
          rotation: eulerDegreesToQuaternion([15, 25, 35]),
          scale: [4, 5, 6],
        },
      }),
      createActor("control", "Control"),
    ];
    harness.selectedActorIds = ["a", "b"];
  });

  it.each([
    [
      "position",
      "x",
      "1.0",
      [
        [1, 2, 3],
        [1, 5, 6],
      ],
    ],
    [
      "position",
      "y",
      "9",
      [
        [1, 9, 3],
        [4, 9, 6],
      ],
    ],
    [
      "scale",
      "z",
      "7",
      [
        [1, 2, 7],
        [4, 5, 7],
      ],
    ],
  ] as const)(
    "edits only the shared %s %s axis, including the primary actor's existing value",
    (property, axis, value, expected) => {
      render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
      fireEvent.change(
        screen.getByTestId(`property-actor-${property}-${axis}`),
        { target: { value } },
      );
      const next = harness.applySceneChange.mock.calls.at(-1)![1];
      expect(
        next.actors.slice(0, 2).map((actor) => actor.transform[property]),
      ).toEqual(expected);
      expect(next.actors[2]).toEqual(scene().actors[2]);
    },
  );

  it("keeps each actor's other Euler axes when editing shared rotation", () => {
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("property-actor-rotation-x"), {
      target: { value: "40" },
    });
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    for (const [index, expected] of [
      [40, 20, 30],
      [40, 25, 35],
    ].entries()) {
      const rotation = quaternionToEulerDegrees(
        next.actors[index]!.transform.rotation,
      );
      expected.forEach((value, axis) =>
        expect(rotation[axis]).toBeCloseTo(value),
      );
    }
  });

  it.each<[string, string, SerializedComponent, (part: SerializedComponent) => readonly number[]]>([
    ["Collider", "property-a-part-rotation-x", { id: "part", classId: "ColliderComponent", properties: {}, transform: identitySerializedTransform() },
      (part) => part.transform!.rotation],
    ["Physics Constraint's frame", "property-a-part-frameA-x", { id: "part", classId: "PhysicsConstraintComponent", properties: { kind: "fixed" } },
      (part) => ["x", "y", "z", "w"].map((key) => (part.properties.frameA as Record<string, number>)[key]!)],
  ])("turns every selected actor's %s to the X typed, past 90 degrees", (_name, field, part, rotationOf) => {
    harness.scene = { ...scene(), actors: ["a", "b"].map((id) => createActor(id, id, { components: [structuredClone(part)] })) };
    const panel = () => <SceneDetailsPanel {...({} as IDockviewPanelProps)} />;
    const view = render(panel());
    const refresh = () => {
      harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
      view.rerender(panel());
    };
    for (const value of ["1", "12", "120"]) {
      fireEvent.change(screen.getByTestId(field), { target: { value } });
      refresh();
    }
    fireEvent.blur(screen.getByTestId(field));
    refresh();
    expect(scene().actors.map((actor) => rotationOf(actor.components[0]!).map((value) => Number(value.toFixed(4)))))
      .toEqual([[0.866, 0, 0, 0.5], [0.866, 0, 0, 0.5]]);
    // Both read as the angles typed: no axis shows Mixed Values.
    expect(["x", "y", "z"].map((axis) => Number.parseFloat((screen.getByTestId(field.replace(/x$/, axis)) as HTMLInputElement).value))).toEqual([120, 0, 0]);
  });

  it("edits the Save Game settings of every selected actor", () => {
    harness.scene = { ...scene(), actors: ["a", "b"].map((id) =>
      createActor(id, id, { components: [{ id: `${id}-save`, classId: "SaveGameComponent", properties: { actorVariables: ["gone"] } }] })) };
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("property-a-a-save-save-transform"));
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(next.actors.map((actor) => actor.components[0]!.properties.saveTransform)).toEqual([false, false]);
    // Remove takes a lost selection off one actor, so only a single actor shows it.
    expect(screen.queryByTestId("save-game-remove-gone")).toBeNull();
  });

  it("unlocks every axis with Lock Position's Reset", () => {
    harness.scene = { ...scene(), actors: [createActor("a", "a", { components: [{ id: "body", classId: "RigidBodyComponent",
      properties: { motionType: "dynamic", lockPositionX: true, lockPositionY: true, lockPositionZ: true } }] })] };
    harness.selectedActorIds = ["a"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("property-a-body-lockPosition-reset"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    expect(harness.applySceneChange.mock.calls[0]![1].actors[0]!.components[0]!.properties)
      .toMatchObject({ lockPositionX: false, lockPositionY: false, lockPositionZ: false });
  });

  it("shows differing axes as Mixed Values and resets the whole selected property", () => {
    scene().actors[0]!.transform.position = [0, 0, 0];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(
      (screen.getByTestId("property-actor-position-x") as HTMLInputElement)
        .value,
    ).toBe("Mixed Values");
    const reset = screen.getByTestId(
      "property-actor-position-reset",
    ) as HTMLButtonElement;
    expect(reset.disabled).toBe(false);
    fireEvent.click(reset);
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(
      next.actors.slice(0, 2).map((actor) => actor.transform.position),
    ).toEqual([
      [0, 0, 0],
      [0, 0, 0],
    ]);
  });

  it("edits shared 2D Z-Order without copying XY from the primary actor", () => {
    scene().viewportMode = "2d";
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("property-actor-z-order"), {
      target: { value: "8" },
    });
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(
      next.actors.slice(0, 2).map((actor) => actor.transform.position),
    ).toEqual([
      [1, 2, -8],
      [4, 5, -8],
    ]);
  });

  it("remembers the Scale link per actor and scales only linked actors proportionally", async () => {
    scene().viewportMode = "2d";
    scene().actors[1]!.transform.scale = [4, 2, 6];
    const store = new MemoryAppSettingsStore();
    const panel = () => (
      <AppSettingsProvider store={store}>
        <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
      </AppSettingsProvider>
    );
    const link = () => screen.getByRole("button", { name: "Link Scale Axes" });
    const pressed = () => link().getAttribute("aria-pressed");
    const scales = () =>
      harness.applySceneChange.mock.calls.at(-1)![1].actors.map((actor) => actor.transform.scale);
    harness.selectedActorIds = ["a"];
    const view = render(panel());
    await act(async () => {});
    expect(pressed()).toBe("false");
    fireEvent.click(link());
    await waitFor(() => expect(pressed()).toBe("true"));
    harness.selectedActorIds = ["b"];
    view.rerender(panel());
    expect(pressed()).toBe("false");
    harness.selectedActorIds = ["a"];
    view.rerender(panel());
    expect(pressed()).toBe("true");

    harness.selectedActorIds = ["a", "b"];
    view.rerender(panel());
    expect(pressed()).toBe("false");
    fireEvent.change(screen.getByTestId("property-actor-scale-x"), { target: { value: "2" } });
    expect(scales()).toEqual([[2, 4, 3], [2, 2, 6], [1, 1, 1]]);
    fireEvent.click(link());
    await waitFor(() => expect(pressed()).toBe("true"));
    fireEvent.change(screen.getByTestId("property-actor-scale-x"), { target: { value: "3" } });
    expect(scales()).toEqual([[3, 6, 3], [3, 1.5, 6], [1, 1, 1]]);
  });

  it("treats shared 2D scale as default when only hidden Z differs", () => {
    scene().viewportMode = "2d";
    scene().actors[0]!.transform.scale = [1, 1, 3];
    scene().actors[1]!.transform.scale = [1, 1, 6];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(
      (screen.getByTestId("property-actor-scale-reset") as HTMLButtonElement)
        .disabled,
    ).toBe(true);
  });

  it("edits shared visibility, and renames every selected actor from a mixed Name when the edit finishes, each in one Scene change", () => {
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("primary-actor-grid")).toBeNull();
    expect(screen.getByTestId("actor-transform-grid").textContent).toContain("2 Actors");
    fireEvent.click(screen.getByTestId("property-actor-visible"));
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(next.actors.map((actor) => actor.visible)).toEqual([
      false,
      false,
      true,
    ]);
    const name = screen.getByTestId("property-actor-name") as HTMLInputElement;
    expect([name.value, name.placeholder]).toEqual(["", "Mixed Values"]);
    // Escape leaves every actor its own name: a mixed name applies only when the edit finishes.
    name.focus();
    fireEvent.change(name, { target: { value: "Renamed" } });
    fireEvent.keyDown(name, { key: "Escape" });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    name.focus();
    fireEvent.change(name, { target: { value: "Renamed" } });
    fireEvent.blur(name, { target: { value: "Renamed" } });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(2);
    expect(
      harness.applySceneChange.mock.calls
        .at(-1)![1]
        .actors.map((actor) => actor.name),
    ).toEqual(["Renamed", "Renamed", "Control"]);
  });

  it("sends no blank text to the selected actors' names", () => {
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const name = screen.getByTestId("property-actor-name");
    name.focus();
    fireEvent.change(name, { target: { value: "  " } });
    fireEvent.blur(name);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("locks every selected actor from a mixed Locked and drops them from the selection", () => {
    scene().actors[1]!.locked = true;
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const locked = screen.getByTestId("property-actor-locked");
    expect(locked.getAttribute("aria-checked")).toBe("mixed");
    fireEvent.click(locked);
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    expect(harness.applySceneChange.mock.calls[0]![1].actors.map((actor) => actor.locked)).toEqual([true, true, false]);
    expect(harness.setSelectedActorIds).toHaveBeenLastCalledWith([]);
  });

  it.each([
    ["Position X", "property-actor-position-x", "3d", [[5, 2, 3], [8, 5, 6]]],
    // Z-Order counts toward the camera: orders -3 and -6 become 1 and -2.
    ["Z-Order", "property-actor-z-order", "2d", [[1, 2, -1], [4, 5, 2]]],
  ] as const)("adds typed math to each actor's own %s in one Scene change", (_label, testId, mode, expected) => {
    scene().viewportMode = mode;
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const input = screen.getByTestId(testId) as HTMLInputElement;
    expect(input.value).toBe("Mixed Values");
    fireEvent.change(input, { target: { value: "Mixed Values+4" } });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const next = harness.applySceneChange.mock.calls[0]![1];
    expect(next.actors.map((actor) => actor.transform.position)).toEqual([...expected, [0, 0, 0]]);
  });

  it("shows mixed visibility and applies the checked state to the selection", () => {
    scene().actors[1]!.visible = false;
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const visible = screen.getByTestId("property-actor-visible");
    expect(visible.getAttribute("aria-checked")).toBe("mixed");
    fireEvent.click(visible);
    expect(
      harness.applySceneChange.mock.calls
        .at(-1)![1]
        .actors.map((actor) => actor.visible),
    ).toEqual([true, true, true]);
  });

  it("edits each actor's first component of a shared class in one Scene change and hides unshared classes", () => {
    const light = (id: string, range: number): SerializedComponent => ({
      id, classId: "LightComponent", properties: { lightKind: "point", range, castShadows: false },
    });
    scene().actors[0]!.components = [createMeshComponent("mesh-a", "box"), light("light-a", 10)];
    scene().actors[1]!.components = [light("light-b", 20), light("light-b2", 30)];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("component-card-mesh-a")).toBeNull();
    expect(screen.getByTestId("component-card-light-a")).toBeTruthy();
    expect(screen.queryByTestId("component-card-light-b")).toBeNull();
    expect(screen.queryByTestId("component-up-light-a")).toBeNull();
    const range = screen.getByTestId("property-a-light-a-range") as HTMLInputElement;
    expect(range.value).toBe("Mixed Values");
    fireEvent.change(range, { target: { value: "Mixed Values+4" } });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const ranges = (next: SerializedScene) =>
      next.actors.slice(0, 2).map((actor) => actor.components.map((component) => component.properties.range));
    expect(ranges(harness.applySceneChange.mock.calls[0]![1])).toEqual([[undefined, 14], [24, 30]]);
    fireEvent.click(screen.getByTestId("property-a-light-a-castShadows"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(2);
    const shadows = harness.applySceneChange.mock.calls[1]![1].actors.slice(0, 2)
      .map((actor) => actor.components.map((component) => component.properties.castShadows));
    expect(shadows).toEqual([[undefined, true], [true, false]]);
  });

  it("passes an unselected actor a few times for an edit of many selected ones, not once for each", () => {
    let reads = 0;
    const bystander = createActor("bystander", "Bystander");
    Object.defineProperty(bystander, "id", { enumerable: true, get: () => { reads += 1; return "bystander"; } });
    const lamps = Array.from({ length: 60 }, (_, index) => createActor(`lamp-${index}`, `Lamp ${index}`, {
      components: [{ id: `light-${index}`, classId: "LightComponent", properties: { lightKind: "point", castShadows: false } }],
    }));
    scene().actors = [bystander, ...lamps];
    harness.selectedActorIds = lamps.map((actor) => actor.id);
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(reads).toBeLessThan(lamps.length);
    reads = 0;
    fireEvent.click(screen.getByTestId("property-lamp-0-light-0-castShadows"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const { actors } = harness.applySceneChange.mock.calls[0]![1];
    expect(actors[0]).toBe(bystander);
    expect(actors.slice(1).every((actor) => actor.components[0]!.properties.castShadows === true)).toBe(true);
    expect(reads).toBeLessThan(lamps.length);
  });

  it("picks an asset for a shared component on every selected actor in one Scene change", async () => {
    scene().actors[0]!.components = [createMeshComponent("mesh-a", "box")];
    scene().actors[1]!.components = [createMeshComponent("mesh-b", "sphere")];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("property-a-mesh-a-assetGuid"));
    fireEvent.click(await screen.findByTestId("search-item-mesh-1"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const next = harness.applySceneChange.mock.calls[0]![1];
    expect(next.actors.slice(0, 2).map((actor) => actor.components[0]!.properties.assetGuid)).toEqual(["mesh-1", "mesh-1"]);
  });

  it("removes a shared component from, and adds a component to, every selected actor", () => {
    scene().actors[0]!.components = [createMeshComponent("mesh-a", "box")];
    scene().actors[1]!.components = [createMeshComponent("mesh-b", "sphere")];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("component-remove-mesh-a"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const removed = harness.applySceneChange.mock.calls[0]![1];
    expect(removed.actors.map((actor) => actor.components)).toEqual([[], [], scene().actors[2]!.components]);
    fireEvent.click(screen.getByRole("button", { name: "Add Component to 2 Actors" }));
    fireEvent.click(screen.getByTestId("add-component-catalog-item-asset-mesh-1"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(2);
    const added = harness.applySceneChange.mock.calls[1]![1];
    expect(added.actors.map((actor) => actor.components.at(-1)?.properties.assetGuid)).toEqual(["mesh-1", "mesh-1", undefined]);
    expect(new Set(["mesh-a", "mesh-b", ...added.actors.slice(0, 2).map((actor) => actor.components.at(-1)!.id)]).size).toBe(4);
  });
});

describe("SceneDetailsPanel authoring", () => {
  it("adds or removes a picked Tag on every selected actor and keeps each actor's other Tags", () => {
    const entries: TagDefinition[] = [
      { id: 1, path: "Damage", parentId: 0 },
      { id: 2, path: "Enemy", parentId: 0 },
      { id: 3, path: "Boss", parentId: 0 },
    ];
    scene().actors = [
      createActor("a", "Alpha", { properties: { [ACTOR_TAGS_PROPERTY]: { Tags: [1, 2] } } }),
      createActor("b", "Beta", { properties: { [ACTOR_TAGS_PROPERTY]: { Tags: [1, 3] } } }),
    ];
    harness.selectedActorIds = ["a", "b"];
    render(<TagProvider entries={entries}><SceneDetailsPanel {...({} as IDockviewPanelProps)} /></TagProvider>);
    const trigger = screen.getByTestId("property-actor-tags");
    expect(trigger.textContent).toContain("Mixed Values");
    fireEvent.click(trigger);
    const pick = (path: string) => {
      const row = screen.getByText(path).closest('[role="treeitem"]')!;
      act(() => {
        dispatchPointerEvent(row, "pointerdown");
        dispatchPointerEvent(row, "pointerup");
      });
    };
    const tags = () => harness.applySceneChange.mock.lastCall![1].actors
      .map((actor) => normalizeTagContainer(actor.properties?.[ACTOR_TAGS_PROPERTY]).Tags);
    pick("Enemy");
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    expect(tags()).toEqual([[1, 2], [1, 3, 2]]);
    pick("Damage");
    expect(harness.applySceneChange).toHaveBeenCalledTimes(2);
    expect(tags()).toEqual([[2], [3]]);
  });

  it("shows a Scene Layer actor's Visibility dropdown in place of Visible", () => {
    scene().actors = [{ ...createActor("card", "Card", { components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }), visibility: "hidden" }];
    scene().viewportMode = "2d";
    harness.documentKind = "scene-layer";
    harness.selectedActorIds = ["card"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("property-actor-visible")).toBeNull();
    expect(screen.getByTestId("property-row-actor-visibility").textContent).toContain("Hidden");
  });

  it("rotates and scales Scene Layer 3D geometry in 3D with 2D placement, and keeps 2D actors and mixed selections 2D", () => {
    scene().viewportMode = "2d";
    scene().actors = [
      createActor("model", "Model", { components: [createMeshComponent("mesh", "box")] }),
      createActor("label", "Label", { components: [{ id: "text", classId: "2DTextComponent", properties: {} }] }),
    ];
    harness.documentKind = "scene-layer";
    harness.selectedActorIds = ["model"];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("property-actor-position-z")).toBeNull();
    const edited = () => harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!.transform;
    fireEvent.change(screen.getByTestId("property-actor-z-order"), { target: { value: "2" } });
    expect(edited().position).toEqual([0, 0, -2]);
    fireEvent.change(screen.getByTestId("property-actor-rotation-x"), { target: { value: "30" } });
    expect(quaternionToEulerDegrees(edited().rotation)[0]).toBeCloseTo(30);
    fireEvent.change(screen.getByTestId("property-actor-scale-z"), { target: { value: "4" } });
    expect(edited().scale).toEqual([1, 1, 4]);

    for (const selection of [["label"], ["model", "label"]]) {
      harness.selectedActorIds = selection;
      view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
      expect(screen.getByTestId("property-actor-z-order")).toBeTruthy();
      expect(screen.queryByTestId("property-actor-rotation-x")).toBeNull();
    }
  });

  it("shows a Fill element's laid-out Width from the current document, so a sibling's edit shows in the same render", () => {
    const panel = (id: string, scaleX: number, extra: Partial<SerializedActor> = {}) => ({
      ...createActor(id, id, { classId: "SceneLayerActor", parentId: "row", components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
      transform: { ...identitySerializedTransform(), scale: [scaleX, 1, 1] as [number, number, number] }, ...extra,
    });
    const actors = (autoWidth: number) => [
      createActor("row", "Row", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DHorizontalBoxComponent", properties: { width: 1000, height: 200 } }] }),
      // A 2D Material keeps its own width in an Auto slot (a placed panel would be its content).
      { ...panel("auto", autoWidth), components: [{ id: "panel", classId: "2DMaterialComponent", properties: {} }] },
      panel("fill", 9, { layoutSlot: { size: "fill" } }),
    ];
    scene().viewportMode = "2d";
    scene().actors = actors(3);
    harness.documentKind = "scene-layer";
    harness.selectedActorIds = ["fill"];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    // Before the viewport has registered its fonts there is no laid-out size to show.
    expect((screen.getByTestId("property-actor-size") as HTMLInputElement).value).toBe("");
    harness.overlayLayoutOptions = {};
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const width = () => screen.getByTestId("property-actor-size-w") as HTMLInputElement;
    expect(width().value).toBe("700 px");
    expect(width().disabled).toBe(true);
    // The row's Fill vertical alignment sets its height too.
    expect(screen.getByText("Fill sets the width; Fill sets the height")).toBeTruthy();
    // The Auto sibling grows to scale 4 (400 px): the Fill panel's 600 shows in the render that shows the edit, with no viewport round trip.
    harness.scene = { ...scene(), actors: actors(4) };
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(width().value).toBe("600 px");
  });

  it("shows a free Scene Layer actor's Size in pixels for its Scale, sharing the Scale lock, and writes the scale that draws it", async () => {
    const layerActor = (id: string, classId: string, scale: [number, number, number], properties: Record<string, unknown> = {}) => ({
      ...createActor(id, id, { classId: "SceneLayerActor", components: [{ id: "visual", classId, properties }] }),
      transform: { ...identitySerializedTransform(), scale },
    });
    scene().viewportMode = "2d";
    // A 100 x 100 px panel drawn at scale 2 x 1, and a 200 x 100 px texture drawn at a quarter size.
    scene().actors = [layerActor("card", "2DPanelComponent", [2, -1, 1]), layerActor("icon", "2DTextureComponent", [0.25, 0.25, 1], { textureGuid: "tex" })];
    harness.documentKind = "scene-layer";
    harness.overlayLayoutOptions = { textureSize: () => ({ width: 200, height: 100 }) };
    harness.selectedActorIds = ["card"];
    const store = new MemoryAppSettingsStore();
    const panel = () => <AppSettingsProvider store={store}><SceneDetailsPanel {...({} as IDockviewPanelProps)} /></AppSettingsProvider>;
    const view = render(panel());
    await act(async () => {});
    const field = (axis: "w" | "h") => screen.getByTestId(`property-actor-size-${axis}`) as HTMLInputElement;
    const scales = () => harness.applySceneChange.mock.calls.at(-1)![1].actors.map((actor) => actor.transform.scale);
    expect(screen.queryByTestId("property-actor-scale-x")).toBeNull();
    expect([field("w").value, field("h").value]).toEqual(["200 px", "100 px"]);
    // Unlocked, Width sets X only; a flipped axis keeps its sign.
    fireEvent.change(field("w"), { target: { value: "300" } });
    expect(scales()[0]).toEqual([3, -1, 1]);
    // The lock is the Scale link: locked, Height follows Width's factor.
    fireEvent.click(screen.getByRole("button", { name: "Link Size Axes" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Link Size Axes" }).getAttribute("aria-pressed")).toBe("true"));
    expect((await store.load()).linkedScaleKeys).toEqual(["actor:card"]);
    fireEvent.change(field("w"), { target: { value: "400" } });
    expect(scales()[0]).toEqual([4, -2, 1]);

    // Two actors: each keeps its own size, mixed, and a typed Width sizes each by its own natural size, in one change.
    harness.selectedActorIds = ["card", "icon"];
    view.rerender(panel());
    expect(field("w").placeholder).toBe("Mixed Values");
    const calls = harness.applySceneChange.mock.calls.length;
    fireEvent.change(field("h"), { target: { value: "300" } });
    expect(harness.applySceneChange.mock.calls.length).toBe(calls + 1);
    // 300 px: the 100 px panel's scale 3, the 100 px high texture's 3; the panel is linked, so its Width follows.
    expect(scales()).toEqual([[6, -3, 1], [0.25, 3, 1]]);
  });

  it("opens a Scene Layer actor's Size row and its own rows at the guide sections that describe them", async () => {
    scene().viewportMode = "2d";
    scene().actors = [
      createActor("row", "Row", { classId: "SceneLayerActor", components: [{ id: "box", classId: "2DHorizontalBoxComponent", properties: { width: 1000, height: 200 } }] }),
      createActor("cell", "Cell", { classId: "SceneLayerActor", parentId: "row", components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
      createActor("card", "Card", { classId: "SceneLayerActor", components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }] }),
    ];
    harness.documentKind = "scene-layer";
    harness.overlayLayoutOptions = {};
    harness.selectedActorIds = ["cell"];
    const openPage = vi.fn();
    const panel = () => (
      <AppSettingsProvider store={new MemoryAppSettingsStore()}>
        <DocumentationContext.Provider value={documentationHost(docsIndex, openPage)}>
          <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
        </DocumentationContext.Provider>
      </AppSettingsProvider>
    );
    const view = render(panel());
    await act(async () => {});
    const openRowPage = (grid: string, rowId: string) => {
      fireEvent.contextMenu(screen.getByTestId(grid).querySelector(`[data-property-row-id="${rowId}"]`)!);
      fireEvent.click(screen.getByTestId("open-documentation"));
      return openPage.mock.calls.at(-1)?.[0];
    };
    // A placed element: its Size group, Slot rows and own rows.
    expect(openRowPage("actor-size-grid", "actor-size")).toBe("/scenes/scene-layers#size-size-limits-and-size-to-content");
    expect(openRowPage("actor-slot-grid", screen.getByTestId("actor-slot-grid").querySelector("[data-property-row-id]")!.getAttribute("data-property-row-id")!))
      .toBe("/scenes/scene-layers#slot");
    expect(openRowPage("actor-transform-grid", "actor-name")).toBe("/scenes/actors#edit-in-the-inspector");
    // A free element shows its Size among its own rows, which opens the same section.
    harness.selectedActorIds = ["card"];
    view.rerender(panel());
    expect(openRowPage("actor-transform-grid", "actor-size")).toBe("/scenes/scene-layers#size-size-limits-and-size-to-content");
  });

  it("opens a Scene's settings rows at Scene Settings and a Scene Layer's at its layer settings", async () => {
    const openPage = vi.fn();
    const panel = () => (
      <AppSettingsProvider store={new MemoryAppSettingsStore()}>
        <DocumentationContext.Provider value={documentationHost(docsIndex, openPage)}>
          <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
        </DocumentationContext.Provider>
      </AppSettingsProvider>
    );
    const openNameRow = () => {
      fireEvent.contextMenu(screen.getByTestId("scene-settings-grid").querySelector('[data-property-row-id="scene-name"]')!);
      fireEvent.click(screen.getByTestId("open-documentation"));
      return openPage.mock.calls.at(-1)?.[0];
    };
    const view = render(panel());
    await act(async () => {});
    expect(openNameRow()).toBe("/scenes/#scene-settings");
    harness.documentKind = "scene-layer";
    view.rerender(panel());
    expect(openNameRow()).toBe("/scenes/scene-layers#layer-settings");
  });

  it("keeps Scale for an actor without measured 2D content and disables a free Size to Content actor's Size while it holds content", () => {
    scene().viewportMode = "2d";
    const fit = createActor("fit", "Fit", { classId: "SceneLayerActor", components: [{ id: "panel", classId: "2DPanelComponent",
      properties: { layoutContainer: { sizeToContent: true, paddingLeft: 100, paddingTop: 50 } } }] });
    const inner = { ...createActor("inner", "Inner", { classId: "SceneLayerActor", parentId: "fit", components: [{ id: "quad", classId: "2DMaterialComponent", properties: {} }] }),
      transform: { ...identitySerializedTransform(), scale: [2, 1, 1] as [number, number, number] } };
    scene().actors = [createActor("group", "Group", { classId: "SceneLayerActor" }), fit, inner];
    harness.documentKind = "scene-layer";
    harness.overlayLayoutOptions = {};
    harness.selectedActorIds = ["group"];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("property-actor-scale-x")).toBeTruthy();
    expect(screen.queryByTestId("property-actor-size-w")).toBeNull();
    harness.selectedActorIds = ["fit"];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    // Its 2 x 1 child and Padding: 300 x 150 px, set by its content.
    expect((screen.getByTestId("property-actor-size-w") as HTMLInputElement).value).toBe("300 px");
    expect((screen.getByTestId("property-actor-size-h") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("Size to Content sets the size")).toBeTruthy();
    expect(screen.queryByTestId("property-actor-scale-x")).toBeNull();
    // Holding nothing, it keeps its own size, which its Size row edits.
    scene().actors = [scene().actors[0]!, fit];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect((screen.getByTestId("property-actor-size-w") as HTMLInputElement).value).toBe("100 px");
    expect((screen.getByTestId("property-actor-size-h") as HTMLInputElement).disabled).toBe(false);
    expect(screen.queryByText("Size to Content sets the size")).toBeNull();
  });

  it("sizes a lone 2D Text by its Wrap Width and Height, as the transform box does", () => {
    scene().viewportMode = "2d";
    scene().actors = [{
      ...createActor("label", "Label", { classId: "SceneLayerActor", components: [{ id: "text", classId: "2DTextComponent", properties: { text: "Hi", wrapWidth: 80, wrapHeight: 20 } }] }),
      transform: { ...identitySerializedTransform(), scale: [2, 2, 1] as [number, number, number] },
    }];
    harness.documentKind = "scene-layer";
    harness.overlayLayoutOptions = {};
    harness.selectedActorIds = ["label"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    // Its 80 x 20 px wrap box drawn at scale 2.
    expect((screen.getByTestId("property-actor-size-w") as HTMLInputElement).value).toBe("160 px");
    fireEvent.change(screen.getByTestId("property-actor-size-w"), { target: { value: "300" } });
    const actor = harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!;
    expect(actor.components[0]!.properties).toMatchObject({ wrapWidth: 150, wrapHeight: 20 });
    expect(actor.transform.scale).toEqual([2, 2, 1]);
  });

  it("sizes a Sprite actor by its Sprite's pixels and its scale, and keeps Scale for a Tilemap", () => {
    scene().viewportMode = "2d";
    const sprite = (id: string, guid: string, scale: [number, number, number]) => ({
      ...createActor(id, id, { classId: "SceneLayerActor", components: [{ id: "sprite", classId: "SpriteComponent", properties: { assetGuid: guid } }] }),
      transform: { ...identitySerializedTransform(), scale },
    });
    scene().actors = [
      sprite("hero", "hero-sprite", [1.5, -1, 1]),
      sprite("blank", "", [1, 1, 1]),
      createActor("map", "Map", { classId: "SceneLayerActor", components: [{ id: "tiles", classId: "TilemapComponent", properties: {} }] }),
    ];
    harness.documentKind = "scene-layer";
    // A 200 x 100 px Sprite frame is 200 x 100 layer units whatever its Pixels per Unit; without a Sprite, the 100 x 100 default quad.
    harness.overlayLayoutOptions = { spriteSize: (guid) => guid === "hero-sprite" ? { width: 200, height: 100 } : { width: 100, height: 100 } };
    harness.selectedActorIds = ["blank"];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const field = (axis: "w" | "h") => screen.getByTestId(`property-actor-size-${axis}`) as HTMLInputElement;
    expect([field("w").value, field("h").value]).toEqual(["100 px", "100 px"]);
    harness.selectedActorIds = ["hero"];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("property-actor-scale-x")).toBeNull();
    // Drawn at scale 1.5 x 1; flipped, still a positive size.
    expect([field("w").value, field("h").value]).toEqual(["300 px", "100 px"]);
    fireEvent.change(field("w"), { target: { value: "400" } });
    expect(harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!.transform.scale).toEqual([2, -1, 1]);
    harness.selectedActorIds = ["map"];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("property-actor-scale-x")).toBeTruthy();
    expect(screen.queryByTestId("property-actor-size-w")).toBeNull();
  });

  it("shows inherited model materials and lets None persist and reset through the Material picker", async () => {
    harness.selectedActorIds = ["actor-1"];
    const mesh = createMeshComponent("mesh", "box");
    mesh.properties.assetGuid = "mesh-1";
    scene().actors[0]!.components = [mesh];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const materialButton = () => screen.getByTestId("property-actor-1-mesh-materialGuid");
    expect(materialButton().textContent).toContain("Rock");
    fireEvent.click(materialButton());
    fireEvent.click(await screen.findByTestId("search-item-__none__"));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(materialButton().textContent).toContain("None");
    expect(scene().actors[0]!.components[0]!.properties).toMatchObject({
      materialGuid: null, materialSource: "override",
    });
    fireEvent.click(screen.getByRole("button", { name: "Reset Material" }));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(materialButton().textContent).toContain("Rock");
    expect(scene().actors[0]!.components[0]!.properties).toMatchObject({
      materialGuid: null,
    });
    expect(scene().actors[0]!.components[0]!.properties).not.toHaveProperty("materialSource");
  });

  it("starts rendering override categories closed and restores manual collapse state after search", () => {
    harness.render.mode = "cel";
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const shadows = () => screen.getByRole("button", { name: "Shadows" });
    const cel = () => screen.getByRole("button", { name: "CEL Shading" });
    const environment = () => screen.getByRole("button", { name: "Environment Lighting" });
    const search = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value } });
    expect(shadows().getAttribute("aria-expanded")).toBe("false");
    expect(cel().getAttribute("aria-expanded")).toBe("false");
    expect(environment().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("property-scene-environment-source")).toBeNull();
    search("environment rotation");
    expect(environment().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Environment Rotation")).toBeTruthy();
    expect(screen.getByTestId("property-scene-environment-source")).toBeTruthy();
    search("");
    expect(environment().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByLabelText("Shadow Distance")).toBeNull();
    search("normal bias");
    expect(shadows().getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Shadow Normal Bias")).toBeTruthy();
    expect(screen.queryByTestId("scene-post-process-stack")).toBeNull();
    search("");
    expect(shadows().getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(shadows());
    search("shadow distance");
    fireEvent.click(shadows());
    expect(shadows().getAttribute("aria-expanded")).toBe("false");
    search("");
    expect(shadows().getAttribute("aria-expanded")).toBe("true");
    expect(cel().getAttribute("aria-expanded")).toBe("false");
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  }, 30_000);

  it("keeps disclosure separate from override data and resets to this device's live shadows", () => {
    setDeviceShadows({ distance: 200 });
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Shadows" }));
    const distance = () => screen.getByLabelText<HTMLInputElement>("Shadow Distance");
    expect(distance().value).toBe("200");
    fireEvent.change(distance(), { target: { value: "240" } });
    fireEvent.blur(distance());
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(scene().settings.shadowOverrides).toEqual({ distance: 240 });
    fireEvent.click(screen.getByRole("button", { name: "Shadows" }));
    setDeviceShadows({ distance: 350 });
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Shadows" }));
    expect(distance().value).toBe("240");
    fireEvent.click(screen.getByRole("button", { name: "Reset Shadow Distance" }));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(scene().settings.shadowOverrides).toEqual({});
    expect(distance().value).toBe("350");
  });

  it("shows the overridable rendering sections in their section order, found by their labels as shown", () => {
    harness.render.mode = "cel";
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const titles = RENDERING_SETTINGS_SECTIONS.filter((section) => section.scene).map((section) => section.title);
    const shown = screen.getAllByRole("button").map((button) => button.textContent?.trim() ?? "").filter((title) => titles.includes(title));
    expect(shown).toEqual(titles);
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value: "Screen-Space Shadows" } });
    expect(screen.getByRole("button", { name: "Shadows" }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByLabelText("Screen-Space Shadows")).toBeTruthy();
    // Shadow Filter is the project's: its row shows the project's default until the Scene has its own.
    expect(screen.getByLabelText("Shadow Filter").textContent).toContain("PCF");
  });

  it("overrides Post-Processing fields for the Scene and resets them to the live project effects", () => {
    harness.render.effects = normalizeRenderEffectsSettings({ bloom: { enabled: true, weight: 0.4 } });
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const section = () => screen.getByRole("button", { name: "Post-Processing" });
    expect(section().getAttribute("aria-expanded")).toBe("false");
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value: "bloom weight" } });
    expect(section().getAttribute("aria-expanded")).toBe("true");
    const row = () => screen.getByTestId("property-row-scene-effects-bloom-weight");
    expect(row().hasAttribute("data-inherited")).toBe(true);
    fireEvent.change(screen.getByLabelText("Bloom Weight"), { target: { value: "0.5" } });
    fireEvent.blur(screen.getByLabelText("Bloom Weight"));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(scene().settings.effectsOverrides).toEqual({ bloom: { weight: 0.5 } });
    harness.render.effects = normalizeRenderEffectsSettings({ bloom: { enabled: true, weight: 0.8 } });
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByLabelText("Bloom Weight")).toHaveProperty("value", "0.5");
    expect(row().hasAttribute("data-inherited")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Reset Bloom Weight" }));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(scene().settings.effectsOverrides).toEqual({});
    expect(screen.getByLabelText("Bloom Weight")).toHaveProperty("value", "0.8");
    // Turning an effect off for the Scene hides its settings, whatever the project says.
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value: "bloom" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "Bloom" }));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(scene().settings.effectsOverrides).toEqual({ bloom: { enabled: false } });
    expect(screen.queryByLabelText("Bloom Weight")).toBeNull();
  });

  it("filters the rows of Post-Processing, and finds a setting of an effect that is off at its switch", () => {
    harness.render.effects = normalizeRenderEffectsSettings({ bloom: { enabled: true }, vignette: { enabled: false } });
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const search = (value: string) => fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value } });
    const rows = () => [...screen.getByTestId("scene-render-effects").querySelectorAll("[data-property-row-id]")]
      .map((row) => row.getAttribute("data-property-row-id")!.slice("scene-effects-".length));
    search("vignette");
    expect(rows()).toEqual(["vignette"]);
    search("bloom weight");
    expect(rows()).toEqual(["bloom", "bloom-weight"]);
    // Words in another order find the same row.
    search("weight bloom");
    expect(rows()).toEqual(["bloom", "bloom-weight"]);
    search("vignette color");
    expect(rows()).toEqual(["vignette"]);
    // Only Scene Linear reads Exposure, so the setting that enables it shows with it.
    search("exposure");
    expect(rows()).toEqual(["pipeline", "exposure"]);
    // A group's title shows the group; one without a row that matches shows no title.
    expect(screen.queryByText("Volumetric Fog")).toBeNull();
    search("volumetric fog");
    expect(screen.getByText("Volumetric Fog")).toBeTruthy();
    expect(rows().every((id) => id.startsWith("volumetric"))).toBe(true);
    // The section's own title shows all of it, and so do words that only two rows together hold.
    search("post-processing");
    const all = rows();
    expect(all.length).toBeGreaterThan(12);
    search("vignette bloom");
    expect(rows()).toEqual(all);
  });

  it("filters properties and reveals matching collapsed component fields", () => {
    harness.selectedActorIds = ["actor-1"];
    scene().actors[0]!.components = [createMeshComponent("mesh-a", "box")];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const toggle = screen.getByRole("button", { name: "Mesh" });
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("property-actor-1-mesh-a-meshKind")).toBeNull();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Filter Properties" }),
      {
        target: { value: "mesh kind" },
      },
    );
    expect(screen.getByTestId("property-actor-1-mesh-a-meshKind")).toBeTruthy();
    expect(screen.queryByTestId("property-actor-name")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mesh" }));
    expect(
      screen.getByRole("textbox", { name: "Filter Properties" }),
    ).toHaveProperty("value", "mesh kind");
    expect(screen.queryByTestId("property-actor-1-mesh-a-meshKind")).toBeNull();
    fireEvent.change(
      screen.getByRole("textbox", { name: "Filter Properties" }),
      {
        target: { value: "not a property" },
      },
    );
    expect(screen.queryByTestId("component-card-mesh-a")).toBeNull();
    expect(screen.getByText("No Matching Properties")).toBeTruthy();
  });

  it("opens an AssetPicker for mesh assetGuid and shows the asset name", async () => {
    harness.selectedActorIds = ["actor-1"];
    scene().actors[0]!.components.push(
      createMeshComponent("component-1", "box"),
    );
    scene().actors[0]!.components[0]!.properties.assetGuid = "mesh-1";
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const button = screen.getByTestId("property-actor-1-component-1-assetGuid");
    expect(button.textContent).toContain("Rock");
    expect(button.textContent).toContain("Model");
    expect(button.textContent).not.toContain("mesh-1");
    expect(
      button
        .querySelector("[data-type-family]")
        ?.getAttribute("data-type-family"),
    ).toBe("model");
    fireEvent.click(button);
    expect(await screen.findByTestId("search-item-mesh-1")).toBeTruthy();
    expect(screen.queryByTestId("search-item-tex-1")).toBeNull();
  });

  it("renames a component card name inline and keeps the asset name in brackets", async () => {
    harness.selectedActorIds = ["actor-1"];
    scene().actors[0]!.components.push(createMeshComponent("component-1", "box"));
    scene().actors[0]!.components[0]!.properties.assetGuid = "mesh-1";
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const name = screen.getByTitle("Mesh (Rock) (double-click to rename)");
    expect(name.textContent).toBe("Mesh (Rock)");
    expect(name.querySelector(".text-muted-foreground")?.textContent).toBe("(Rock)");
    fireEvent.doubleClick(name);
    const input = screen.getByTestId("component-rename-component-1") as HTMLInputElement;
    expect(input.value).toBe("Mesh");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, "Mesh".length]);
    fireEvent.change(input, { target: { value: "MyCustomNamedComponent" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(harness.applySceneChange).toHaveBeenCalled());
    const [, next] = harness.applySceneChange.mock.calls.at(-1)!;
    expect(next.actors[0]!.components[0]!.name).toBe("MyCustomNamedComponent");
  });

  it("creates a Render Target from the capture picker and assigns it in one scene edit", async () => {
    const createAsset = vi.fn(async () => "rt-new");
    scene().actors = [createActor("cam", "Capture", { components: [
      { id: "capture", classId: "RenderTargetCaptureComponent", properties: {} },
    ] })];
    harness.selectedActorIds = ["cam"];
    render(
      <AssetCreateProvider
        value={{
          canCreate: (type) => type === "RenderTarget",
          typeLabel: () => "Render Target",
          createAsset,
        }}
      >
        <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
      </AssetCreateProvider>,
    );
    fireEvent.click(screen.getByTestId("property-cam-capture-renderTargetGuid"));
    const create = await screen.findByTestId("search-item-__create__RenderTarget");
    expect(create.textContent).toContain("Create New Render Target");
    fireEvent.click(create);
    await waitFor(() => expect(harness.applySceneChange).toHaveBeenCalledTimes(1));
    expect(createAsset).toHaveBeenCalledWith({ type: "RenderTarget" });
    const saved = harness.applySceneChange.mock.calls[0]![1];
    expect(saved.actors[0]!.components[0]!.properties.renderTargetGuid).toBe("rt-new");
    await waitFor(() => expect(screen.queryByTestId("details-asset-picker")).toBeNull());
  });

  it("creates a text-domain Material from Text Material and assigns it", async () => {
    let refreshDocuments = () => {};
    const createAsset = vi.fn(async () => {
      harness.createdAssets.push({
        header: { guid: "mat-glyph", name: "Glyph", type: "Material", parentClass: null, payload: { domain: "text" } },
        path: "assets/Glyph.material.hasset",
      });
      // The real provider re-renders document consumers once the registry indexed the asset.
      act(() => refreshDocuments());
      return "mat-glyph";
    });
    scene().actors = [createActor("label", "Label", { components: [createText2DComponent("text")] })];
    harness.selectedActorIds = ["label"];
    function Host() {
      const [, setTick] = useState(0);
      refreshDocuments = () => setTick((tick) => tick + 1);
      return (
        <AssetCreateProvider
          value={{
            canCreate: (type) => type === "Material" || type === "MaterialInstance",
            typeLabel: (type) => type,
            createAsset,
          }}
        >
          <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
        </AssetCreateProvider>
      );
    }
    render(<Host />);
    fireEvent.click(screen.getByTestId("property-label-text-materialGuid"));
    const create = await screen.findByTestId("search-item-__create__Material");
    // A parentless Material Instance has no text domain, so the row would be refused.
    expect(screen.queryByTestId("search-item-__create__MaterialInstance")).toBeNull();
    fireEvent.click(create);
    await waitFor(() => expect(harness.applySceneChange).toHaveBeenCalledTimes(1));
    expect(createAsset).toHaveBeenCalledWith({ type: "Material", materialDomain: "text" });
    const saved = harness.applySceneChange.mock.calls[0]![1];
    expect(saved.actors[0]!.components[0]!.properties.materialGuid).toBe("mat-glyph");
  });

  it("lists only User Interface Materials and Instances for a 2D Material, and creates one in that domain", async () => {
    harness.createdAssets.push(
      { header: { guid: "ui-badge", name: "Badge", type: "Material", parentClass: null, payload: { domain: "ui" } }, path: "assets/Badge.material.hasset" },
      { header: { guid: "ui-badge-red", name: "Badge Red", type: "MaterialInstance", parentClass: null, payload: { domain: "ui", parentGuid: "ui-badge" } }, path: "assets/BadgeRed.materialinstance.hasset" },
      { header: { guid: "mat-glyph", name: "Glyph", type: "Material", parentClass: null, payload: { domain: "text" } }, path: "assets/Glyph.material.hasset" },
    );
    const createAsset = vi.fn(async () => "ui-new");
    scene().actors = [
      createActor("badge", "Badge", {
        components: [{
          id: "quad", classId: "2DMaterialComponent", properties: { materialGuid: null, hitTest: "ignore" },
          parentId: null, transform: identitySerializedTransform(),
        }],
      }),
    ];
    harness.selectedActorIds = ["badge"];
    render(
      <AssetCreateProvider value={{ canCreate: (type) => type === "Material" || type === "MaterialInstance", typeLabel: (type) => type, createAsset }}>
        <SceneDetailsPanel {...({} as IDockviewPanelProps)} />
      </AssetCreateProvider>,
    );
    fireEvent.click(screen.getByTestId("property-badge-quad-materialGuid"));
    expect(await screen.findByTestId("search-item-ui-badge")).toBeTruthy();
    expect(screen.getByTestId("search-item-ui-badge-red")).toBeTruthy();
    for (const other of ["mat-rock", "pp-blur", "mat-glyph"]) expect(screen.queryByTestId(`search-item-${other}`)).toBeNull();
    // A parentless Material Instance has no domain, so Create New offers only a Material.
    expect(screen.queryByTestId("search-item-__create__MaterialInstance")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-__create__Material"));
    await waitFor(() => expect(createAsset).toHaveBeenCalledWith({ type: "Material", materialDomain: "ui" }));
  });

  it("selects and clears a streaming scene and its read-only name in one document edit", async () => {
    scene().actors = [createSceneStreamingActor("stream")];
    harness.selectedActorIds = ["stream"];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const target = () => screen.getByTestId("property-stream-stream-scene-streaming-sceneGuid");
    expect(screen.getByTestId("component-transform-grid-stream-scene-streaming")).toBeTruthy();
    expect(screen.getByTestId("property-stream-stream-scene-streaming-position-x")).toBeTruthy();
    expect(screen.getByTestId("text3d-text-stream-scene-name-editor")).toHaveProperty("disabled", true);
    // A read-only Text still opens in its own tab, where it shows read-only.
    expect(screen.getByRole("button", { name: "Open Text in Tab" })).toHaveProperty("disabled", false);
    fireEvent.click(target());
    expect(await screen.findByTestId("search-item-scene-cave")).toBeTruthy();
    expect(screen.queryByTestId("search-item-mesh-1")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-scene-cave"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const selected = harness.applySceneChange.mock.calls[0]![1];
    expect(selected.actors[0]?.components[0]?.properties).toMatchObject({ sceneGuid: "scene-cave", sceneName: "Cave" });
    expect(selected.actors[0]?.components[1]?.properties.text).toBe("Cave");
    harness.scene = selected;
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(target());
    fireEvent.click(await screen.findByTestId("search-item-__none__"));
    expect(harness.applySceneChange).toHaveBeenCalledTimes(2);
    const cleared = harness.applySceneChange.mock.calls[1]![1];
    expect(cleared.actors[0]?.components[0]?.properties).toMatchObject({ sceneGuid: "", sceneName: "" });
    expect(cleared.actors[0]?.components[1]?.properties.text).toBe("Unassigned Scene");
  });

  it("shows a Bake NavMesh action on NavMeshComponent details", () => {
    scene().actors = [
      createActor("nav", "NavMesh", {
        components: [
          {
            id: "navmesh",
            classId: "NavMeshComponent",
            properties: { cellSize: 0.2, tiled: false },
          },
        ],
      }),
    ];
    harness.selectedActorIds = ["nav"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("navmesh-bake-navmesh")).toBeTruthy();
  });

  it("renders scene settings for a sparse payload after normalizeScene", () => {
    harness.scene = normalizeScene({ name: "Legacy", actors: [] });
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("scene-settings-grid")).toBeTruthy();
    expect(screen.getByTestId("property-scene-environment-color")).toBeTruthy();
  });

  it("reveals mode-specific controls when fog is enabled and keeps volumetric guidance searchable", () => {
    Object.assign(scene().settings, { fogEnabled: false, fogMode: "linear" });
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("property-scene-fog")).toBeTruthy();
    expect(screen.queryByTestId("property-scene-fog-mode")).toBeNull();
    expect(screen.queryByTestId("property-scene-fog-matches-sky")).toBeNull();
    expect(screen.queryByTestId("property-scene-fog-color")).toBeNull();
    expect(screen.queryByTestId("property-scene-fog-start")).toBeNull();
    expect(screen.queryByTestId("property-scene-fog-end")).toBeNull();
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), {
      target: { value: "volumetric" },
    });
    expect(screen.getByTestId("property-scene-fog")).toBeTruthy();
    expect(screen.queryByTestId("property-scene-name")).toBeNull();
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), {
      target: { value: "" },
    });
    fireEvent.click(screen.getByTestId("property-scene-fog"));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(scene().settings.fogEnabled).toBe(true);
    expect(screen.getByTestId("property-scene-fog-mode").textContent).toContain("Linear");
    expect(screen.getByTestId("property-scene-fog-color")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-scene-fog-matches-sky"));
    expect(harness.applySceneChange.mock.calls.at(-1)![1].settings.fogMatchesSky).toBe(false);
    // Fog distances are world lengths (centimetres), shown as plain numbers with no unit suffix.
    expect((screen.getByTestId("property-scene-fog-start") as HTMLInputElement).value).toMatch(/^[\d.]+$/);
    expect((screen.getByTestId("property-scene-fog-end") as HTMLInputElement).value).toMatch(/^[\d.]+$/);
    expect(screen.queryByTestId("property-scene-fog-density")).toBeNull();
  });

  it("picks any placed actor as the Default Camera and says when Play starts on the Layer Camera instead", async () => {
    scene().actors = [
      createActor("rig", "Rig", { components: [{ id: "lens", classId: "CameraComponent", properties: {} }] }),
      createActor("prop", "Prop"),
    ];
    scene().settings.defaultCameraActorId = "prop";
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const applyChange = () => {
      harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
      view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    };
    expect(screen.getByText("This actor has no Camera component, so Play starts on the Layer Camera.")).toBeTruthy();
    expect(screen.getByTestId("property-row-scene-camera-location")).toBeTruthy();
    expect(screen.getByText("Layer Camera Width")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-scene-default-camera"));
    fireEvent.click(await screen.findByTestId("search-item-rig"));
    applyChange();
    expect(scene().settings.defaultCameraActorId).toBe("rig");
    expect(screen.queryByText(/so Play starts on the Layer Camera/)).toBeNull();
    fireEvent.click(screen.getByTestId("property-scene-default-camera"));
    fireEvent.click(await screen.findByTestId("search-item-__none__"));
    applyChange();
    expect(scene().settings.defaultCameraActorId).toBeNull();
    // A deleted actor reads as missing, never by its id.
    scene().settings.defaultCameraActorId = "deleted-actor-guid";
    harness.scene = structuredClone(harness.scene);
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("property-scene-default-camera").textContent).toBe("Missing Actor");
    expect(screen.getByText(/no longer in the Scene, so Play starts on the Layer Camera/)).toBeTruthy();
  });

  it("shows Environment Texture only for the Texture source and keeps the picked cube while lighting from the Skybox", async () => {
    scene().settings.environmentTextureGuid = "kept-cube";
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const applyChange = () => {
      harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
      view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    };
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value: "environment source" } });
    expect(screen.getByTestId("property-scene-environment-source").textContent).toContain("Skybox");
    expect(screen.queryByTestId("property-scene-environment-texture")).toBeNull();
    const choose = async (name: string) => {
      fireEvent.click(screen.getByTestId("property-scene-environment-source"));
      const option = await screen.findByRole("option", { name });
      fireEvent.pointerDown(option);
      fireEvent.click(option);
      applyChange();
    };
    await choose("Texture");
    expect(scene().settings.environmentSource).toBe("texture");
    expect(screen.getByTestId("property-scene-environment-texture")).toBeTruthy();
    await choose("Skybox");
    expect(scene().settings.environmentSource).toBe("skybox");
    expect(scene().settings.environmentTextureGuid).toBe("kept-cube");
    expect(screen.queryByTestId("property-scene-environment-texture")).toBeNull();
  });

  it("switches exponential fog modes and resets individual controls without losing authored values", async () => {
    Object.assign(scene().settings, {
      fogEnabled: true,
      fogStart: 25,
      fogEnd: 350,
      fogDensity: 0.00125,
      fogColor: [0.2, 0.3, 0.4],
    });
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const applyChange = () => {
      harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
      view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    };
    fireEvent.click(screen.getByTestId("property-scene-fog-mode"));
    const exponential = await screen.findByRole("option", { name: "Exponential" });
    fireEvent.pointerDown(exponential);
    fireEvent.click(exponential);
    applyChange();
    expect(scene().settings.fogMode).toBe("exponential");
    expect(screen.queryByTestId("property-scene-fog-start")).toBeNull();
    expect(screen.queryByTestId("property-scene-fog-end")).toBeNull();
    expect(screen.getByTestId("property-scene-fog-density")).toHaveProperty("value", "0.00125");
    fireEvent.change(screen.getByTestId("property-scene-fog-density"), {
      target: { value: "0.000125" },
    });
    applyChange();
    fireEvent.blur(screen.getByTestId("property-scene-fog-density"));
    expect(screen.getByTestId("property-scene-fog-density")).toHaveProperty("value", "0.000125");

    fireEvent.click(screen.getByTestId("property-scene-fog-mode"));
    const exponentialSquared = await screen.findByRole("option", { name: "Exponential Squared" });
    fireEvent.pointerDown(exponentialSquared);
    fireEvent.click(exponentialSquared);
    applyChange();
    expect(scene().settings).toMatchObject({
      fogMode: "exponentialSquared",
      fogStart: 25,
      fogEnd: 350,
      fogDensity: 0.000125,
      fogColor: [0.2, 0.3, 0.4],
    });
    expect(screen.queryByTestId("property-scene-fog-start")).toBeNull();
    expect(screen.getByTestId("property-scene-fog-density")).toHaveProperty("value", "0.000125");
    fireEvent.click(screen.getByRole("button", { name: "Reset Fog Density" }));
    applyChange();
    expect(scene().settings).toMatchObject({ fogDensity: 0.000015, fogMode: "exponentialSquared" });

    fireEvent.click(screen.getByTestId("property-scene-fog-mode"));
    const linear = await screen.findByRole("option", { name: "Linear" });
    fireEvent.pointerDown(linear);
    fireEvent.click(linear);
    applyChange();
    expect(scene().settings.fogMode).toBe("linear");
    fireEvent.click(screen.getByRole("button", { name: "Reset Fog Mode" }));
    applyChange();
    expect(scene().settings).toMatchObject({ fogMode: "exponentialSquared", fogDensity: 0.000015 });

    fireEvent.click(screen.getByTestId("property-scene-fog-mode"));
    const linearAgain = await screen.findByRole("option", { name: "Linear" });
    fireEvent.pointerDown(linearAgain);
    fireEvent.click(linearAgain);
    applyChange();
    expect(screen.getByTestId("property-scene-fog-start")).toHaveProperty("value", "25");
    expect(screen.getByTestId("property-scene-fog-end")).toHaveProperty("value", "350");
    fireEvent.click(screen.getByTestId("property-scene-fog"));
    applyChange();
    expect(screen.queryByTestId("property-scene-fog-mode")).toBeNull();
    expect(scene().settings).toMatchObject({
      fogEnabled: false, fogMode: "linear", fogStart: 25, fogEnd: 350,
      fogDensity: 0.000015, fogColor: [0.2, 0.3, 0.4],
    });
  });

  it("keeps linear fog distances ordered when either distance crosses the other", () => {
    Object.assign(scene().settings, { fogEnabled: true, fogMode: "linear", fogStart: 10, fogEnd: 20 });
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("property-scene-fog-start"), {
      target: { value: "30" },
    });
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(scene().settings.fogStart).toBe(30);
    // A centimetre apart.
    expect(scene().settings.fogEnd).toBeCloseTo(31);
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("property-scene-fog-end"), {
      target: { value: "5" },
    });
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(scene().settings.fogStart).toBeCloseTo(4);
    expect(scene().settings.fogEnd).toBe(5);
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("property-scene-fog-end"), {
      target: { value: "-10" },
    });
    fireEvent.blur(screen.getByTestId("property-scene-fog-end"));
    expect(harness.applySceneChange.mock.calls.at(-1)![1].settings).toMatchObject({
      fogStart: 0, fogEnd: 1,
    });
  });

  it("clamps negative exponential density to zero without changing other fog settings", () => {
    Object.assign(scene().settings, {
      fogEnabled: true, fogMode: "exponential", fogStart: 25, fogEnd: 350,
    });
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("property-scene-fog-density"), {
      target: { value: "-0.5" },
    });
    fireEvent.blur(screen.getByTestId("property-scene-fog-density"));
    expect(harness.applySceneChange.mock.calls.at(-1)![1].settings).toMatchObject({
      fogEnabled: true, fogMode: "exponential", fogDensity: 0, fogStart: 25, fogEnd: 350,
    });
  });

  it("shows the project Game Instance as a read-only pointer", () => {
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const trigger = screen.getByTestId("property-scene-game-instance-class");
    expect(trigger.textContent).toContain("MyGame");
    expect(trigger.textContent).toContain("Class");
    expect(trigger).toHaveProperty("disabled", true);
    fireEvent.click(trigger);
    expect(screen.queryByTestId("scene-game-instance-picker")).toBeNull();
    expect(harness.applySceneChange).not.toHaveBeenCalled();
  });

  it("authors an ordered post-process stack of Material assets", async () => {
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("scene-post-process-stack")).toBeTruthy();
    fireEvent.click(screen.getByTestId("scene-post-process-stack-add"));
    expect(await screen.findByTestId("search-item-pp-blur")).toBeTruthy();
    fireEvent.click(screen.getByTestId("search-item-pp-blur"));
    expect(harness.applySceneChange).toHaveBeenCalled();
    const next = harness.applySceneChange.mock.calls[0]![1] as SerializedScene;
    expect(next.settings.postProcessStack).toEqual([
      { id: expect.any(String), materialGuid: "pp-blur", enabled: true },
    ]);
  });

  it("edits the Project Settings Scene Layer post-processing from a Scene Layer, never the layer document", async () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    harness.scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    harness.sceneLayerPostProcessStack = [{ id: "glow", materialGuid: "pp-blur", enabled: true }];
    const { unmount } = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("scene-layer-post-process-0-material").textContent).toContain("Blur");
    // Layers always draw at full resolution: no Scalable switch.
    expect(screen.queryByRole("switch", { name: "Pass 1 Scalable Resolution" })).toBeNull();
    fireEvent.click(screen.getByTestId("scene-layer-post-process-0-enabled"));
    expect(harness.updateProjectSettings).toHaveBeenLastCalledWith({
      sceneLayerPostProcessStack: [{ id: "glow", materialGuid: "pp-blur", enabled: false }],
    });
    fireEvent.click(screen.getByTestId("scene-layer-post-process-stack-add"));
    fireEvent.click(await screen.findByTestId("search-item-pp-blur"));
    expect(harness.updateProjectSettings).toHaveBeenLastCalledWith({
      sceneLayerPostProcessStack: [
        { id: "glow", materialGuid: "pp-blur", enabled: true },
        { id: expect.any(String), materialGuid: "pp-blur", enabled: true },
      ],
    });
    // A Project Settings edit, not a document edit: the layer's own undo history never sees it.
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    unmount();
    // An edit made in Project Settings shows here too.
    harness.sceneLayerPostProcessStack = [];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("scene-layer-post-process-stack-count").textContent).toBe("0 passes");
  });

  it("lists only post-process Materials in the stack picker", async () => {
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("scene-post-process-stack-add"));
    expect(await screen.findByTestId("search-item-pp-blur")).toBeTruthy();
    expect(screen.queryByTestId("search-item-mat-rock")).toBeNull();
  });

  it("adds a project Model as MeshComponent with assetGuid set", () => {
    harness.selectedActorIds = ["actor-1"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("details-add-component"));
    fireEvent.click(
      screen.getByTestId("add-component-catalog-item-asset-mesh-1"),
    );
    expect(harness.applySceneChange).toHaveBeenCalled();
    const next = harness.applySceneChange.mock.calls[0]![1] as SerializedScene;
    const added = next.actors[0]?.components.at(-1);
    expect(added?.classId).toBe("MeshComponent");
    expect(added?.properties).toMatchObject({
      meshKind: "box",
      assetGuid: "mesh-1",
    });
  });

  it("adds a Collider where the actor's Mesh is, at the Mesh's size", () => {
    scene().actors = [createActor("actor-1", "Actor", { components: [{
      ...createMeshComponent("actor-1-component-1", "box"),
      transform: { position: [0, 75, 20], rotation: [0, 0, 0, 1], scale: [2, 1, 1] },
    }] })];
    harness.selectedActorIds = ["actor-1"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("details-add-component"));
    fireEvent.click(screen.getByTestId("add-component-catalog-item-ColliderComponent"));
    const next = harness.applySceneChange.mock.calls[0]![1] as SerializedScene;
    expect(next.actors[0]?.components.at(-1)).toMatchObject({
      classId: "ColliderComponent",
      transform: { position: [0, 75, 20], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
      // A Box Mesh is 150 across.
      properties: { shape: { kind: "box", halfExtents: { x: 150, y: 75, z: 75 } } },
    });
  });

  it("narrows the component cards from the Search components field", () => {
    scene().actors = [createActor("actor-1", "Actor", { components: [
      createMeshComponent("actor-1-component-1", "box"),
      { id: "actor-1-component-2", classId: "PointLightComponent", properties: { intensity: 5 } },
    ] })];
    harness.selectedActorIds = ["actor-1"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("component-card-actor-1-component-1")).toBeTruthy();
    fireEvent.change(screen.getByTestId("details-component-search"), { target: { value: "light" } });
    expect(screen.queryByTestId("component-card-actor-1-component-1")).toBeNull();
    expect(screen.getByTestId("component-card-actor-1-component-2")).toBeTruthy();
    fireEvent.change(screen.getByTestId("details-component-search"), { target: { value: "zzz" } });
    expect(screen.getByTestId("details-component-search-empty")).toBeTruthy();
  });

  it("finds a component card by its words in another order", () => {
    scene().actors = [createActor("actor-1", "Actor", { components: [
      createMeshComponent("actor-1-component-1", "box"),
      { id: "actor-1-component-2", classId: "PointLightComponent", properties: { intensity: 5 } },
    ] })];
    harness.selectedActorIds = ["actor-1"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByTestId("details-component-search"), { target: { value: "light point" } });
    expect(screen.getByTestId("component-card-actor-1-component-2")).toBeTruthy();
    expect(screen.queryByTestId("component-card-actor-1-component-1")).toBeNull();
  });

  it("keeps the Inspector searches and Add Component as compact as the Outliner header in the tablet touch layout", () => {
    harness.selectedActorIds = ["actor-1"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    // The Outliner's Search actors field and Add Actor button: 28px, a hit area rather than a 44px control.
    for (const search of [screen.getByRole("textbox", { name: "Filter Properties" }), screen.getByTestId("details-component-search")]) {
      expect(search.className).toContain("h-7");
      expect(search.className).not.toMatch(/\bh-(8|11)\b|pointer-coarse:h-/);
    }
    const add = screen.getByTestId("details-add-component");
    expect(add.className).toContain("size-7");
    expect(add.className).toContain("pointer-coarse:after:absolute");
    expect(add.className).not.toMatch(/size-11|touch-target/);
  });

  it("adds a distinct component when a deleted middle row left an id gap, without changing the remaining component", () => {
    const actor = createActor("actor-1", "Actor", { components: [
      createMeshComponent("actor-1-component-1", "box"),
      { id: "actor-1-component-3", classId: "PointLightComponent", properties: { intensity: 5 } },
    ] });
    scene().actors = [actor];
    const before = scene();
    harness.selectedActorIds = [actor.id];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("details-add-component"));
    fireEvent.click(screen.getByTestId("add-component-catalog-item-asset-mesh-1"));
    const intended = harness.applySceneChange.mock.lastCall![1];
    const result = new EditSession().applyBatch("scene", before, diffSceneCommands(before, intended))!;
    const components = result.doc.actors[0]!.components;
    expect(components).toHaveLength(3);
    expect(new Set(components.map((component) => component.id)).size).toBe(3);
    expect(components[1]).toEqual(actor.components[1]);
    expect(components[2]).toMatchObject({ classId: "MeshComponent", properties: { assetGuid: "mesh-1" } });
  });

  it.each(["closed", "open"])("sets a Layer Component's Draw Size to the Custom canvas of a picked Scene Layer that is %s", async (state) => {
    const layer = createDefaultSceneLayer();
    layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 360, height: 160 } };
    const path = "assets/Sign.scenelayer.hasset";
    harness.createdAssets = [{ path, header: { guid: "layer-sign", name: "Sign", type: "SceneLayer",
      ...(state === "closed" ? { payload: headerMetaForSave("SceneLayer", layer) } : {}) } }];
    if (state === "open") harness.openTabs = [{ kind: "scene-layer", path, content: sceneLayerToEditorScene(layer) }];
    scene().actors = [createActor("board", "Board", { components: [{ id: "panel", classId: "LayerComponent", properties: {} }] })];
    harness.selectedActorIds = ["board"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("property-board-panel-source"));
    const option = await screen.findByRole("option", { name: "Sign (Scene Layer)" });
    fireEvent.pointerDown(option);
    fireEvent.click(option);
    expect(harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!.components[0]!.properties)
      .toMatchObject({ layerAssetGuid: "layer-sign", drawSize: [360, 160] });
  });

  it("reorders, disables, and removes a post-process pass", () => {
    scene().settings.postProcessStack = [
      { id: "a", materialGuid: "pp-a", enabled: true },
      { id: "b", materialGuid: "pp-b", enabled: true },
    ];
    const { rerender } = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const passes = () =>
      (harness.applySceneChange.mock.calls.at(-1)![1] as SerializedScene)
        .settings.postProcessStack.map((entry) => [entry.materialGuid, entry.enabled]);
    // Each step acts on the scene the previous step wrote.
    const commitLast = () => {
      harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
      rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    };
    fireEvent.click(screen.getByTestId("scene-post-process-stack-1-move-up"));
    expect(passes()).toEqual([["pp-b", true], ["pp-a", true]]);
    commitLast();
    fireEvent.click(screen.getByTestId("scene-post-process-0-enabled"));
    expect(passes()).toEqual([["pp-b", false], ["pp-a", true]]);
    commitLast();
    fireEvent.click(screen.getByTestId("scene-post-process-stack-0-remove"));
    expect(passes()).toEqual([["pp-a", true]]);
  });

  it("authors a SceneLayer spawn list on world Scene Options", async () => {
    const actorIds = scene().actors.map((actor) => actor.id);
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("scene-layers-stack")).toBeTruthy();
    fireEvent.click(screen.getByTestId("scene-layers-stack-add"));
    expect(await screen.findByTestId("search-item-layer-hud")).toBeTruthy();
    fireEvent.click(screen.getByTestId("search-item-layer-hud"));
    expect(harness.applySceneChange).toHaveBeenCalled();
    const next = harness.applySceneChange.mock.calls[0]![1] as SerializedScene;
    expect(next.settings.sceneLayers).toEqual([
      { assetGuid: "layer-hud", zOrder: 0, enabled: true },
    ]);
    expect(next.actors.map((actor) => actor.id)).toEqual(actorIds);
  });

  it("opens selectable immutable Entry IDs on demand and preserves each repeated pass through reordering", async () => {
    scene().settings.postProcessStack = [
      { id: "first-tint", materialGuid: "pp-blur", enabled: true },
      { id: "disabled-tint", materialGuid: "pp-blur", enabled: false },
    ];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const open = async (pass: number) => {
      fireEvent.click(screen.getByRole("button", { name: `Pass ${pass} Entry ID` }));
      return await screen.findByRole("textbox", { name: "Entry ID" }) as HTMLInputElement;
    };
    const close = async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    };
    expect(screen.queryByRole("textbox", { name: "Entry ID" })).toBeNull();
    const first = await open(1);
    expect(first.value).toBe("first-tint");
    fireEvent.focus(first);
    expect(first.disabled).toBe(false);
    expect(first.readOnly).toBe(true);
    expect(first.value.slice(first.selectionStart!, first.selectionEnd!)).toBe("first-tint");
    fireEvent.change(first, { target: { value: "changed" } });
    fireEvent.blur(first);
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    await close();
    expect((await open(2)).value).toBe("disabled-tint");
    await close();
    fireEvent.click(screen.getByTestId("scene-post-process-stack-1-move-up"));
    harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect((await open(1)).value).toBe("disabled-tint");
    await close();
    expect((await open(2)).value).toBe("first-tint");
  }, 30_000);

  it("moves and removes repeated post-process assets with their own enabled state", () => {
    scene().settings.postProcessStack = [
      { id: "a", materialGuid: "pp-blur", enabled: true },
      { id: "b", materialGuid: "pp-blur", enabled: false, scalable: true },
    ];
    const { rerender } = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("scene-post-process-stack-1-move-up"));
    const moved = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(moved.settings.postProcessStack).toEqual([
      { id: "b", materialGuid: "pp-blur", enabled: false, scalable: true },
      { id: "a", materialGuid: "pp-blur", enabled: true },
    ]);
    harness.scene = moved;
    rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    // Removing the moved pass, now first, keeps the other pass and its state.
    fireEvent.click(screen.getByTestId("scene-post-process-stack-0-remove"));
    expect(
      harness.applySceneChange.mock.calls.at(-1)![1].settings.postProcessStack,
    ).toEqual([{ id: "a", materialGuid: "pp-blur", enabled: true }]);
  });

  it("retains pass identity and scalability when replacing its Material", async () => {
    scene().settings.postProcessStack = [
      { id: "retained", materialGuid: "pp-old", enabled: false, scalable: true },
    ];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("scene-post-process-0-material"));
    fireEvent.click(await screen.findByTestId("search-item-pp-blur"));
    expect(harness.applySceneChange.mock.calls.at(-1)![1].settings.postProcessStack).toEqual([
      { id: "retained", materialGuid: "pp-blur", enabled: false, scalable: true },
    ]);
  });

  it("targets the picked pass by ID if its owner reorders while the picker is open", async () => {
    const a = { id: "a", materialGuid: "pp-old", enabled: true };
    const b = { id: "b", materialGuid: "pp-other", enabled: false };
    scene().settings.postProcessStack = [a, b];
    const { rerender } = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("scene-post-process-0-material"));
    await screen.findByTestId("search-item-pp-blur");
    scene().settings.postProcessStack = [b, a];
    rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("search-item-pp-blur"));
    expect(harness.applySceneChange.mock.calls.at(-1)![1].settings.postProcessStack).toEqual([
      b, { ...a, materialGuid: "pp-blur" },
    ]);
  });

  it("keeps repeated layers' Z-Order and enabled state when moving and editing them", () => {
    scene().settings.sceneLayers = [
      { assetGuid: "layer-hud", zOrder: 2, enabled: true },
      { assetGuid: "layer-hud", zOrder: 8, enabled: false },
    ];
    const { rerender } = render(
      <SceneDetailsPanel {...({} as IDockviewPanelProps)} />,
    );
    fireEvent.click(screen.getByTestId("scene-layers-stack-1-move-up"));
    const reordered = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(reordered.settings.sceneLayers).toEqual([
      { assetGuid: "layer-hud", zOrder: 8, enabled: false },
      { assetGuid: "layer-hud", zOrder: 2, enabled: true },
    ]);
    harness.scene = reordered;
    rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Layer 1 Z-Order" }), {
      target: { value: "12" },
    });
    const edited = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(edited.settings.sceneLayers).toEqual([
      { assetGuid: "layer-hud", zOrder: 12, enabled: false },
      { assetGuid: "layer-hud", zOrder: 2, enabled: true },
    ]);
    harness.scene = edited;
    rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("switch", { name: "Layer 1 Enabled" }));
    expect(
      harness.applySceneChange.mock.calls.at(-1)![1].settings.sceneLayers,
    ).toEqual([
      { assetGuid: "layer-hud", zOrder: 12, enabled: true },
      { assetGuid: "layer-hud", zOrder: 2, enabled: true },
    ]);
  });

  it("shows overlay Details with gravity and post-process only", () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("scene-settings-grid")).toBeTruthy();
    expect(screen.getByTestId("property-row-scene-gravity")).toBeTruthy();
    expect(screen.getByTestId("scene-layer-post-process-stack")).toBeTruthy();
    expect(screen.queryByTestId("scene-post-process-stack")).toBeNull();
    expect(screen.queryByTestId("property-scene-viewport-mode")).toBeNull();
    expect(screen.queryByTestId("property-scene-physics-world")).toBeNull();
    expect(screen.queryByTestId("property-scene-default-camera")).toBeNull();
    expect(screen.queryByTestId("property-scene-fog")).toBeNull();
    expect(
      screen.queryByTestId("property-scene-environment-texture"),
    ).toBeNull();
    expect(screen.queryByTestId("property-scene-environment-source")).toBeNull();
    expect(screen.queryByTestId("scene-layers-stack")).toBeNull();
    expect(
      screen.queryByTestId("property-scene-game-instance-class"),
    ).toBeNull();
    expect(screen.getByText("Camera Location")).toBeTruthy();
  });

  it("shows a Scene Layer's canvas defaults and the Custom Size only for Custom", () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    harness.scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    const { rerender } = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("property-scene-layer-canvas-size").textContent).toContain("Fullscreen");
    // Root Pivot is the nine-point grid: the centre cell is pressed, and a cell picks its point.
    expect(screen.getByRole("group", { name: "Root Pivot" })).toBeTruthy();
    expect(screen.getByTestId("property-scene-layer-canvas-root-center").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Bottom Right" }));
    expect(persistableDocumentContent("scene-layer", harness.applySceneChange.mock.calls.at(-1)![1])).toMatchObject({
      settings: { canvas: { rootAnchor: "bottomRight" } },
    });
    expect(screen.getByTestId("property-scene-layer-canvas-scaling").textContent).toContain("Fit to Screen");
    expect(screen.queryByTestId("property-row-scene-layer-canvas-custom-size")).toBeNull();

    const layer = createDefaultSceneLayer();
    layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", scaling: "truePixelSize" };
    harness.scene = sceneLayerToEditorScene(layer);
    rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Custom Size W" }), { target: { value: "640" } });
    const edited = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(persistableDocumentContent("scene-layer", edited)).toMatchObject({
      settings: { canvas: { sizeMode: "custom", scaling: "truePixelSize", customSizePx: { width: 640, height: 300 }, rootAnchor: "center" } },
    });
  });

  it("toggles Scene Layer Enable Physics into the saved SceneLayer document", () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    harness.scene = sceneLayerToEditorScene(createDefaultSceneLayer());
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const toggle = screen.getByRole("checkbox", { name: "Enable Physics" });
    expect(toggle.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(toggle);
    const edited = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(persistableDocumentContent("scene-layer", edited)).toMatchObject({
      settings: { physicsEnabled: true },
    });
  });

  it("shows a 2D component card's Layout section, then its own rows under its type label with each extra in place", () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    const layer = createDefaultSceneLayer();
    layer.actors = [createActor("hud", "Menu", { classId: "SceneLayerActor", components: [
      { id: "box", classId: "2DVerticalBoxComponent", properties: {}, parentId: null },
      { id: "text", classId: "2DRichTextComponent", properties: { text: "Hi" }, parentId: "box" },
      { id: "panel", classId: "2DPanelComponent", properties: { source: "texture" }, parentId: "box" },
    ] })];
    harness.scene = sceneLayerToEditorScene(layer);
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const headings = (id: string) => [...screen.getByTestId(`component-card-${id}`).querySelectorAll("h3")].map((heading) => heading.textContent);
    expect(headings("text")).toEqual(["Layout", "2D Rich Text", "Render Transform"]);
    expect(headings("panel")).toEqual(["Layout", "2D Panel", "Render Transform"]);
    // A layout box has no slot parent: no Layout section, its Clipping among its own rows.
    expect(headings("box")).toEqual(["2D Vertical Box", "Render Transform"]);
    expect(screen.getByTestId("own-grid-box").textContent).toContain("Clipping");
    const layout = screen.getByTestId("layout-grid-text");
    expect(layout.textContent).toContain("Horizontal Alignment");
    expect(layout.textContent).toContain("Max Height");
    expect(layout.textContent).not.toContain("Wrap Width");
    const panelLayout = screen.getByTestId("layout-grid-panel").textContent;
    expect(panelLayout).toContain("Content Padding");
    expect(panelLayout).toContain("Clipping");
    // The extras sit beside their rows: Appear Modes right above Appear Start, the nine-slice preview after its margin.
    const follows = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);
    const order = [...screen.getByTestId("component-card-text").querySelectorAll("[data-testid^='property-hud-text-'], [data-testid='rich-text-appear-modes-text']")]
      .map((element) => element.getAttribute("data-testid"));
    expect(order[order.indexOf("rich-text-appear-modes-text") + 1]).toMatch(/^property-hud-text-appearStart/);
    expect(follows(screen.getByTestId("property-hud-panel-nineSliceMargin"), screen.getByTestId("panel-nine-slice-preview"))).toBe(true);
    expect(follows(screen.getByTestId("panel-nine-slice-preview"), screen.getByTestId("property-hud-panel-tint"))).toBe(true);
    // Filter Properties searches both sections: "in" finds the slot's Padding in Layout and the Panel's Nine Slice Margin.
    fireEvent.change(screen.getByRole("textbox", { name: "Filter Properties" }), { target: { value: "in" } });
    expect(screen.getByTestId("property-hud-panel-slot-padding")).toBeTruthy();
    expect(screen.getByTestId("property-hud-panel-nineSliceMargin")).toBeTruthy();
    expect(screen.queryByTestId("property-hud-panel-source")).toBeNull();
  });

  it("adds a 2D element to one Scene Layer actor inside its root layout box, and to several as root components", () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    const layerActor = (id: string) => createActor(id, id, {
      classId: "SceneLayerActor",
      components: [
        { id: `${id}-panel`, classId: "2DPanelComponent", properties: {}, parentId: null },
        { id: `${id}-box`, classId: "2DVerticalBoxComponent", properties: {}, parentId: null },
      ],
    });
    scene().actors = [layerActor("menu"), layerActor("side")];
    harness.selectedActorIds = ["menu"];
    const { unmount } = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("details-add-component"));
    fireEvent.click(screen.getByTestId("add-component-catalog-item-2DTextComponent"));
    const single = harness.applySceneChange.mock.calls.at(-1)![1] as SerializedScene;
    expect(single.actors[0]!.components.at(-1)).toMatchObject({ classId: "2DTextComponent", parentId: "menu-box" });
    unmount();

    harness.selectedActorIds = ["menu", "side"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Add Component to 2 Actors" }));
    fireEvent.click(screen.getByTestId("add-component-catalog-item-2DTextComponent"));
    const several = harness.applySceneChange.mock.calls.at(-1)![1] as SerializedScene;
    expect(several.actors.map((actor) => actor.components.at(-1)!.parentId ?? null)).toEqual([null, null]);
  }, 30_000);

  it("adds a 2D Vertical Box under an actor's root Scroll Box sized by its content, so it scrolls", () => {
    harness.documentKind = "scene-layer";
    harness.documentId = "scene-layer:assets/Hud.scenelayer.hasset";
    scene().actors = [createActor("list", "List", {
      classId: "SceneLayerActor",
      components: [{ id: "list-scroll", classId: "2DScrollBoxComponent", properties: {}, parentId: null }],
    })];
    harness.selectedActorIds = ["list"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByTestId("details-add-component"));
    fireEvent.click(screen.getByTestId("add-component-catalog-item-2DVerticalBoxComponent"));
    const added = (harness.applySceneChange.mock.calls.at(-1)![1] as SerializedScene).actors[0]!.components.at(-1)!;
    expect(added).toMatchObject({ classId: "2DVerticalBoxComponent", parentId: "list-scroll" });
    expect(added.properties).toMatchObject({ widthMode: "content", heightMode: "content" });
  });

  it("hosts a 9-slice still-frame overlay for 2D Panel", () => {
    scene().actors = [
      createActor("hud", "Panel", {
        components: [
          {
            id: "panel",
            classId: "2DPanelComponent",
            properties: {
              source: "texture",
              textureGuid: null,
              materialGuid: null,
              marginLeft: 0,
              marginRight: 0,
              marginTop: 0,
              marginBottom: 0,
              hitTest: "ignore",
            },
            parentId: null,
            transform: identitySerializedTransform(),
          },
        ],
      }),
    ];
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.getByTestId("panel-nine-slice-preview")).toBeTruthy();
    expect(screen.getByTestId("property-hud-panel-nineSliceMargin")).toBeTruthy();
    expect(screen.queryByTestId("panel-nine-slice-overlay")).toBeNull();
  });

  it("edits 3D Text inline and commits it when focus leaves the field", () => {
    scene().actors = [
      createActor("label", "3D Text", {
        components: [createText3DComponent("text3d")],
      }),
    ];
    harness.selectedActorIds = ["label"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("property-label-text3d-text")).toBeNull();
    expect(screen.getByTestId("property-label-text3d-alignment")).toBeTruthy();
    const field = screen.getByTestId(
      "text3d-text-text3d-editor",
    ) as HTMLTextAreaElement;
    expect(field.value).toBe("Text");
    fireEvent.change(field, { target: { value: "Hello\nWorld" } });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.blur(field, { relatedTarget: document.body });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const next = harness.applySceneChange.mock.calls[0]![1] as SerializedScene;
    expect(next.actors[0]?.components[0]?.properties.text).toBe("Hello\nWorld");
  });

  it("edits 2D Text inline and commits it when focus leaves the field", () => {
    scene().actors = [
      createActor("hud", "Label", {
        components: [createText2DComponent("label")],
      }),
    ];
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("property-hud-label-text")).toBeNull();
    const field = screen.getByTestId(
      "text2d-text-label-editor",
    ) as HTMLTextAreaElement;
    expect(field.value).toBe("Text");
    fireEvent.change(field, { target: { value: "Hello overlay" } });
    expect(harness.applySceneChange).not.toHaveBeenCalled();
    fireEvent.blur(field, { relatedTarget: document.body });
    expect(harness.applySceneChange).toHaveBeenCalledTimes(1);
    const next = harness.applySceneChange.mock.calls[0]![1] as SerializedScene;
    expect(next.actors[0]?.components[0]?.properties.text).toBe(
      "Hello overlay",
    );
  });

  it("shows 2D Rich Text markup in its inline field", () => {
    scene().actors = [
      createActor("hud", "Rich", {
        components: [createRichText2DComponent("rich")],
      }),
    ];
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(screen.queryByTestId("property-hud-rich-text")).toBeNull();
    expect((screen.getByTestId("text2d-text-rich-editor") as HTMLTextAreaElement).value).toContain(
      "[color=green]",
    );
  });

  it("moves up only the components an actor has of its own, since those of its Class keep the Class's order", () => {
    const own = (id: string) => createMeshComponent(id, "box");
    harness.prefabComponents = [own("tpl-a"), own("tpl-b")];
    scene().actors = [createActor("hud", "Rich", {
      classId: "RichLabel",
      components: [
        { ...own("a"), sourceId: "tpl-a" }, { ...own("b"), sourceId: "tpl-b" }, own("mine-1"), own("mine-2"),
      ],
    })];
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const up = (id: string) => screen.getByTestId(`component-up-${id}`) as HTMLButtonElement;
    expect(["a", "b", "mine-1", "mine-2"].map((id) => up(id).disabled)).toEqual([true, true, true, false]);
    fireEvent.click(up("mine-2"));
    expect(harness.applySceneChange.mock.calls.at(-1)![1].actors[0]!.components.map((component) => component.id)).toEqual(["a", "b", "mine-2", "mine-1"]);
  });

  it("follows the prefab's text and lists on a placed copy until edited, and again after Reset", () => {
    const label = createRichText2DComponent("prefab-rich");
    label.properties.text = "Ready";
    const choice: SerializedComponent = { id: "prefab-choice", classId: "2DDropdownComponent", properties: { options: ["Low", "High"] } };
    harness.prefabComponents = [label, choice];
    scene().actors = [createActor("hud", "Rich", {
      classId: "RichLabel",
      components: [
        { ...label, id: "rich", sourceId: "prefab-rich", overrideKeys: ["text"], properties: { ...label.properties, text: "Go" } },
        { ...choice, id: "choice", sourceId: "prefab-choice" },
      ],
    })];
    harness.selectedActorIds = ["hud"];
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const apply = () => {
      harness.scene = harness.applySceneChange.mock.calls.at(-1)![1];
      view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
      return scene().actors[0]!.components;
    };
    const follows = (id: string) => screen.getByTestId(id).hasAttribute("data-inherited-editor");
    expect(follows("text2d-text-rich")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Reset Text" }));
    expect(apply()[0]!.properties.text).toBe("Ready");
    expect(follows("text2d-text-rich")).toBe(true);
    const options = screen.getByRole("textbox", { name: "Name 1" });
    const list = options.closest<HTMLElement>("[data-inherited-editor]")!;
    expect(list.textContent).toContain("Options");
    fireEvent.change(options, { target: { value: "Lowest" } });
    fireEvent.blur(options);
    expect(apply()[1]!.properties.options).toEqual(["Lowest", "High"]);
    expect(list.hasAttribute("data-inherited-editor")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Reset Options" }));
    expect(apply()[1]!.properties.options).toEqual(["Low", "High"]);
    expect(list.hasAttribute("data-inherited-editor")).toBe(true);
  }, 30_000);

  it("resets a rich-text mode override to its prefab's modes", () => {
    const prefab = createRichText2DComponent("prefab-rich");
    prefab.properties.appearModes = ["fade"];
    harness.prefabComponents = [prefab];
    scene().actors = [createActor("hud", "Rich", {
      classId: "RichLabel",
      components: [{
        ...prefab, id: "rich", sourceId: "prefab-rich", overrideKeys: ["appearModes"],
        properties: { ...prefab.properties, appearModes: ["scale"] },
      }],
    })];
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    fireEvent.click(screen.getByRole("button", { name: "Reset Appear Modes" }));
    const next = harness.applySceneChange.mock.calls.at(-1)![1];
    expect(next.actors[0]?.components[0]?.properties.appearModes).toEqual(["fade"]);
  });

  it("keeps 2D Rich Text inline at a fixed height and offers the tag list in its Text Editor tab", () => {
    scene().actors = [
      createActor("hud", "Rich", {
        components: [createRichText2DComponent("rich")],
      }),
    ];
    harness.selectedActorIds = ["hud"];
    render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const field = screen.getByTestId("text2d-text-rich-editor") as HTMLTextAreaElement;
    expect(field.className).toContain("h-24");
    expect(screen.queryByTestId("search-item-tag:b")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Open Text in Tab" }));
    expect(getTextEditorSession(`${harness.documentId}#component:hud:rich:text`)?.mode).toBe("markup");
    clearTextEditorSessions();
  });
});


it("hides scene CEL overrides in PBR and persists only explicitly overridden fields", () => {
  const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
  expect(screen.queryByTestId("scene-cel-settings")).toBeNull();
  harness.render.mode = "cel";
  view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
  fireEvent.click(screen.getByRole("button", { name: "CEL Shading" }));
  expect((screen.getByLabelText("Shadow Bands") as HTMLInputElement).value).toBe("4");
  fireEvent.change(screen.getByLabelText("Shadow Bands"), { target: { value: "6" } });
  fireEvent.blur(screen.getByLabelText("Shadow Bands"));
  const next = harness.applySceneChange.mock.calls.at(-1)![1];
  expect(next.settings.celShading).toEqual({ shadowBands: 6 });
  harness.scene = next;
  view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
  fireEvent.click(screen.getByRole("button", { name: "Reset Shadow Bands" }));
  expect(harness.applySceneChange.mock.calls.at(-1)![1].settings.celShading).toEqual({});
  harness.render.mode = "pbr";
  view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
  expect(screen.queryByTestId("scene-cel-settings")).toBeNull();
});

it("skips rebuilding component property rows on actor transform drags and unrelated actor moves", () => {
  const meshComponent = createMeshComponent("mesh-1");
  const selected = createActor("actor-a", "Hero", { components: [meshComponent] });
  const other = createActor("actor-b", "Prop", { components: [createMeshComponent("mesh-2")] });
  harness.scene = { ...createDefaultScene("3d"), actors: [selected, other] };
  harness.selectedActorIds = ["actor-a"];
  const stableProjectDocument = {
    settings: {
      sceneLayerPostProcessStack: [],
      twoD: { sortingLayers: ["Background", "Default", "UI"] },
      fonts: { defaultFontGuid: null, globalFallback: "sans-serif" },
      gameInstanceClass: "MyGame",
      render: harness.render,
    },
  };
  const stableAssetRegistry = {
    list: () => [],
    getByGuid: () => undefined,
  };
  harness.stableProviderContext = {
    projectDocument: stableProjectDocument,
    assetRegistry: stableAssetRegistry,
    documentRevisions: { scene: 1 },
  };

  const spy = vi.spyOn(componentPropertyRowsModule, "componentPropertySections");
  try {
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    const initialCalls = spy.mock.calls.length;
    expect(initialCalls).toBeGreaterThan(0);

    // Move the selected actor's transform (same components array reference): component rows stay memoized.
    harness.scene = {
      ...harness.scene,
      actors: [
        { ...selected, transform: { ...selected.transform, position: [5, 2, -3] } },
        other,
      ],
    };
    harness.stableProviderContext = {
      projectDocument: stableProjectDocument,
      assetRegistry: stableAssetRegistry,
      documentRevisions: { scene: 2 },
    };
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(spy.mock.calls.length).toBe(initialCalls);

    // Move an unrelated actor: component rows still stay memoized.
    harness.scene = {
      ...harness.scene,
      actors: [
        harness.scene.actors[0]!,
        { ...other, transform: { ...other.transform, position: [10, 0, 0] } },
      ],
    };
    harness.stableProviderContext = {
      projectDocument: stableProjectDocument,
      assetRegistry: stableAssetRegistry,
      documentRevisions: { scene: 3 },
    };
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(spy.mock.calls.length).toBe(initialCalls);

    // Editing a component property on the selected actor DOES rebuild its component rows.
    harness.scene = {
      ...harness.scene,
      actors: [
        {
          ...harness.scene.actors[0]!,
          components: [{ ...meshComponent, properties: { ...meshComponent.properties, castShadows: false } }],
        },
        harness.scene.actors[1]!,
      ],
    };
    harness.stableProviderContext = {
      projectDocument: stableProjectDocument,
      assetRegistry: stableAssetRegistry,
      documentRevisions: { scene: 4 },
    };
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);
    expect(spy.mock.calls.length).toBeGreaterThan(initialCalls);
  } finally {
    harness.stableProviderContext = null;
    spy.mockRestore();
  }
});

it("preserves actor edits when editing Scene Settings after a memoized actor-only scene update", () => {
  const actorA = createActor("actor-a", "Hero", {
    transform: { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
  });
  harness.scene = { ...createDefaultScene("3d"), actors: [actorA] };
  harness.selectedActorIds = [];
  const stableProjectDocument = {
    settings: {
      sceneLayerPostProcessStack: [],
      twoD: { sortingLayers: ["Background", "Default", "UI"] },
      fonts: { defaultFontGuid: null, globalFallback: "sans-serif" },
      gameInstanceClass: "MyGame",
      render: harness.render,
    },
  };
  const stableAssetRegistry = { list: () => [], getByGuid: () => undefined };
  harness.stableProviderContext = {
    projectDocument: stableProjectDocument,
    assetRegistry: stableAssetRegistry,
    documentRevisions: { scene: 1 },
  };
  try {
    const view = render(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);

    // Actor-only edit keeps scene.settings referentially equal so SceneDetailsSettings memo skips re-render.
    const movedActor = {
      ...actorA,
      transform: { ...actorA.transform, position: [42, 7, -9] as [number, number, number] },
    };
    harness.scene = { ...harness.scene, actors: [movedActor] };
    harness.stableProviderContext = {
      projectDocument: stableProjectDocument,
      assetRegistry: stableAssetRegistry,
      documentRevisions: { scene: 2 },
    };
    view.rerender(<SceneDetailsPanel {...({} as IDockviewPanelProps)} />);

    // Edit a Scene Setting while SceneDetailsSettings stayed memoized: must not revert movedActor!
    fireEvent.click(screen.getByTestId("property-scene-fog"));
    expect(harness.applySceneChange).toHaveBeenCalled();
    const emitted = harness.applySceneChange.mock.calls.at(-1)![1] as SerializedScene;
    expect(emitted.settings.fogEnabled).toBe(!harness.scene.settings.fogEnabled);
    expect(emitted.actors[0]!.transform.position).toEqual([42, 7, -9]);
  } finally {
    harness.stableProviderContext = null;
  }
});

it("labels its own rows and lists while another tab's Inspector shows the same Scene ids", () => {
  const panel = <SceneDetailsPanel {...({} as IDockviewPanelProps)} />;
  const mounted = () => {
    cleanup();
    render(<><div>{panel}</div><div data-testid="shown">{panel}</div></>);
    return screen.getByTestId("shown");
  };
  harness.selectedActorIds = [];
  scene().settings.sceneLayers = [{ assetGuid: "hud", enabled: true, zOrder: 0 }];
  const settings = mounted();
  expect(within(settings).getByTestId("scene-layer-0-z-order")).toBeTruthy();
  expect(strayReferences(settings)).toEqual([]);
  scene().actors = [createActor("label", "Texts", { components: [createText3DComponent("text3d"), createText2DComponent("text2d")] })];
  harness.selectedActorIds = ["label"];
  const actor = mounted();
  expect(within(actor).getByTestId("text3d-text-text3d-editor")).toBeTruthy();
  expect(strayReferences(actor)).toEqual([]);
});

it("takes no edit of a read-only Scene's actor and its component cards", async () => {
  const actor = createActor("crate", "Crate", { components: [createMeshComponent("mesh", "box"), createText3DComponent("label")] });
  scene().actors = [actor];
  harness.selectedActorIds = ["crate"];
  const { readOnly, unreached } = await whatEdits(() => <SceneDetailsPanel {...({} as IDockviewPanelProps)} />, () => harness.applySceneChange.mock.calls.length, ["field: Position X", "field: Text", "Cast Shadows", "Move 3D Text Up", "Remove Mesh", "choice: Sphere", "menu: Paste"]);
  expect({ readOnly, unreached }).toEqual({ readOnly: [], unreached: [] });
}, 15_000);
