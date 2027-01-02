import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { IDockviewPanelProps } from "dockview-react";
import type { SerializedGraph } from "@haptic/core";
import { createMeshComponent, createText2DComponent } from "@haptic/core";
import { AssetCreateProvider, DocumentationContext, type DocumentationHost } from "@haptic/editor-kit";
import docsIndex from "virtual:haptic-docs-index";
import { documentationHost } from "../lib/documentation-index";
import { InspectorPanel } from "./inspector-panel";
import { GraphEditingProvider } from "../context/graph-editing-context";
import { PrefabEditingProvider, usePrefabEditing } from "../context/prefab-editing-context";
import { EditorSessionStateProvider } from "../context/editor-session-state-context";
import { PREFAB_ROOT_ID } from "../lib/prefab-preview";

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

const applyGraphChange = vi.hoisted(() =>
  vi.fn<(id: string, graph: SerializedGraph) => Promise<boolean>>(
    async () => true,
  ),
);
const applyAssetDocumentChange = vi.hoisted(() => vi.fn<(id: string, next: Record<string, unknown>) => Promise<boolean>>(async () => true));
const reparentClassDocument = vi.hoisted(() => vi.fn<(id: string, parentId: string) => Promise<string | null>>(async () => null));
const sceneEditing = vi.hoisted(() => ({
  viewportMode: "3d" as "2d" | "3d",
  /** The layout inputs the Prefab preview publishes once its fonts are registered. */
  overlayLayoutOptions: null as import("@haptic/core").OverlayLayoutOptions | null,
}));
const classState = vi.hoisted(() => ({
  parentClass: "Actor",
  /** The open document: the Hero Class, or the Rock Prefab asset. */
  documentId: "graph:assets/Hero.class.hasset",
  heroRootScale: null as [number, number, number] | null,
  heroActorDefaults: null as import("@haptic/core").ActorDefaults | null,
  /** Replaces the Hero Class's components, for a test whose edits build on each other. */
  heroComponents: null as import("@haptic/core").SerializedComponent[] | null,
  /** The variables Base declares, which Hero inherits when it extends Base. */
  baseMembers: [] as import("@haptic/core").GraphClassMember[],
  /** Hero's Class Defaults. */
  heroClassDefaults: undefined as Record<string, unknown> | undefined,
  /** Further assets the registry lists. */
  assets: [] as Array<{ path: string; header: Record<string, unknown> }>,
}));

vi.mock("../context/document-workspace-context", () => ({
  useDocumentWorkspace: () => ({
    documentId: classState.documentId,
  }),
}));

vi.mock("../context/document-context", async () => {
  const { createEmptyProject } = await import("@haptic/core");
  const baseProject = createEmptyProject("Test");
  const projectDocument = {
    ...baseProject,
    settings: {
      ...baseProject.settings,
      twoD: { ...baseProject.settings.twoD, sortingLayers: ["Default"] },
    },
  };
  return (await import("../testing/document-context-mock")).documentContextMock(() => ({
  openDocuments: [
    {
      id: "graph:assets/Hero.class.hasset",
      ref: {
        kind: "graph",
        path: "assets/Hero.class.hasset",
        label: "Hero Class",
      },
      content: {
        nodes: [],
        edges: [],
        members: [
          { id: "var-1", kind: "variable", name: "Health", typeId: "bool" },
        ],
        components: classState.heroComponents ?? [
          createMeshComponent("prefab-mesh", "box"),
          {
            ...createMeshComponent("prefab-sphere", "sphere"),
            properties: { ...createMeshComponent("prefab-sphere", "sphere").properties, castShadows: false },
            transform: { position: [2, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
          },
          { id: "prefab-movement", classId: "MovementComponent", properties: {} },
          { id: "prefab-badge", classId: "2DMaterialComponent", properties: { materialGuid: null, hitTest: "ignore" } },
          // A 4 x 2 panel whose child panel fills its width.
          { id: "prefab-frame", classId: "2DPanelComponent", properties: {}, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [4, 2, 1] } },
          { id: "prefab-fill", classId: "2DPanelComponent", parentId: "prefab-frame", properties: { layoutSlot: { horizontalAlignment: "fill", verticalAlignment: "center", paddingLeft: 50 } } },
          { id: "prefab-sprite", classId: "SpriteComponent", properties: { assetGuid: "hero-sprite" }, transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1.5, 1, 1] } },
        ],
        ...(classState.heroClassDefaults ? { classDefaults: classState.heroClassDefaults } : {}),
        ...(classState.heroRootScale || classState.heroActorDefaults
          ? { actorDefaults: { ...classState.heroActorDefaults, ...(classState.heroRootScale ? { rootScale: classState.heroRootScale } : {}) } } : {}),
      },
      layout: null,
      dirty: false,
    },
    {
      id: "prefab:assets/Rock.prefab.hasset",
      ref: { kind: "prefab", path: "assets/Rock.prefab.hasset", label: "Rock" },
      content: { components: [createMeshComponent("prefab-mesh", "box")] },
      layout: null,
      dirty: false,
    },
    {
      // A parent whose prefab-mesh is a cone; Hero's own box stands over it when Hero extends Base.
      id: "graph:assets/Base.class.hasset",
      ref: { kind: "graph", path: "assets/Base.class.hasset", label: "Base Class" },
      content: { nodes: [], edges: [], components: [createMeshComponent("prefab-mesh", "cone")], members: classState.baseMembers },
      layout: null,
      dirty: false,
    },
    {
      id: "graph:assets/Quiet.class.hasset",
      ref: { kind: "graph", path: "assets/Quiet.class.hasset", label: "Quiet Class" },
      content: { nodes: [], edges: [], actorDefaults: { generateHitEvents: false, eventTick: "disabled", tickInterval: 0.5, rootScale: [2, 2, 2] } },
      layout: null,
      dirty: false,
    },
  ],
  applyGraphChange,
  applyAssetDocumentChange,
  assetRegistry: (() => {
    const assets = () => [
      {
        path: "assets/Hero.class.hasset",
        header: {
          type: "Class",
          name: "Hero",
          parentClass: classState.parentClass,
          guid: "hero-1",
        },
      },
      {
        path: "assets/Quiet.class.hasset",
        header: { type: "Class", name: "Quiet", parentClass: "Actor", guid: "quiet-1" },
      },
      { path: "assets/Base.class.hasset", header: { type: "Class", name: "Base", parentClass: "Actor", guid: "base-1" } },
      { path: "assets/Badge.material.hasset", header: { type: "Material", name: "Badge", parentClass: null, guid: "ui-badge", payload: { domain: "ui" } } },
      { path: "assets/Rock.material.hasset", header: { type: "Material", name: "Rock", parentClass: null, guid: "mat-rock", payload: { domain: "surface" } } },
      ...classState.assets,
    ];
    return { list: assets, getByPath: (path: string) => assets().find((asset) => asset.path === path) };
  })(),
  projectDocument,
  reparentClassDocument,
}));
});

vi.mock("../context/scene-editing-context", () => ({
  useOptionalSceneEditing: () => ({ viewportMode: sceneEditing.viewportMode, overlayLayoutOptions: sceneEditing.overlayLayoutOptions }),
}));

vi.mock("../context/validation-context", () => ({
  useValidation: () => ({
    focusDiagnostic: null,
    setFocusDiagnostic: vi.fn(),
  }),
}));

vi.mock("../context/play-context", () => ({
  usePlay: () => ({ focusedNodeId: null }),
  usePlayFocusedNodeId: () => null,
  usePlaySimulationDocumentId: () => null,
}));

function renderInspector(options?: {
  selectedComponentId?: string | null;
  selectedComponentIds?: string[];
  selectedMemberId?: string | null;
  createAsset?: (request: { type: string }) => Promise<string>;
  documentation?: DocumentationHost;
}) {
  const inspector = () => (
    <PrefabEditingProvider
      initialSelectedId={options && "selectedComponentId" in options ? options.selectedComponentId : PREFAB_ROOT_ID}
      initialSelectedIds={options?.selectedComponentIds}
    >
      <GraphEditingProvider
        initialSelectedMemberId={options?.selectedMemberId ?? null}
      >
        <InspectorPanel {...({} as IDockviewPanelProps)} />
      </GraphEditingProvider>
    </PrefabEditingProvider>
  );
  const createAsset = options?.createAsset;
  const ui = () => (
    <DocumentationContext.Provider value={options?.documentation ?? null}>
      {createAsset
        ? <AssetCreateProvider value={{ canCreate: (type) => type === "Material" || type === "MaterialInstance", typeLabel: (type) => type, createAsset }}>{inspector()}</AssetCreateProvider>
        : inspector()}
    </DocumentationContext.Provider>
  );
  const view = render(ui());
  /** Shows the open documents as they are now. */
  return { ...view, refresh: () => view.rerender(ui()) };
}

afterEach(() => {
  cleanup();
  applyGraphChange.mockClear();
  sceneEditing.viewportMode = "3d";
  sceneEditing.overlayLayoutOptions = null;
  classState.parentClass = "Actor";
  classState.documentId = "graph:assets/Hero.class.hasset";
  classState.heroRootScale = null;
  classState.heroActorDefaults = null;
  classState.heroComponents = null;
  classState.baseMembers = [];
  classState.assets = [];
  classState.heroClassDefaults = undefined;
  reparentClassDocument.mockClear();
  applyAssetDocumentChange.mockClear();
});

describe("Inspector prefab component details", () => {
  it("shows Mesh Kind when a prefab component is selected", () => {
    renderInspector({ selectedComponentId: "prefab-mesh" });
    expect(screen.getByTestId("inspector-prefab-component")).toBeTruthy();
    expect(
      screen.getByTestId("property-prefab-root-prefab-mesh-meshKind"),
    ).toBeTruthy();
  });

  it("documents a selected component as a placed actor's: its header opens its page, its rows their settings", () => {
    const openPage = vi.fn();
    renderInspector({ selectedComponentId: "prefab-mesh", documentation: documentationHost(docsIndex, openPage) });
    fireEvent.contextMenu(screen.getByTestId("inspector-prefab-component-header-prefab-mesh"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(openPage.mock.calls.at(-1)?.[0]).toBe("/components/mesh");
    fireEvent.contextMenu(screen.getByTestId("property-prefab-root-prefab-mesh-meshKind"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(openPage.mock.calls.at(-1)?.[0]).toBe("/components/mesh#settings");
  });

  it("opens Actor Defaults rows at the Class page's Settings", () => {
    const openPage = vi.fn();
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID, documentation: documentationHost(docsIndex, openPage) });
    fireEvent.contextMenu(screen.getByTestId("property-generateHitEvents"));
    fireEvent.click(screen.getByTestId("open-documentation"));
    expect(openPage.mock.calls.at(-1)?.[0]).toBe("/assets/class#settings");
  });

  it("lists only User Interface Materials for a 2D Material and creates one in that domain", async () => {
    const createAsset = vi.fn(async () => "ui-new");
    renderInspector({ selectedComponentId: "prefab-badge", createAsset });
    fireEvent.click(screen.getByTestId("property-prefab-root-prefab-badge-materialGuid"));
    expect(await screen.findByTestId("search-item-ui-badge")).toBeTruthy();
    expect(screen.queryByTestId("search-item-mat-rock")).toBeNull();
    expect(screen.queryByTestId("search-item-__create__MaterialInstance")).toBeNull();
    fireEvent.click(screen.getByTestId("search-item-__create__Material"));
    await waitFor(() => expect(createAsset).toHaveBeenCalledWith({ type: "Material", materialDomain: "ui" }));
  });

  it("offers Reset on a field the Class overrides on an inherited component, and Reset stores the parent's value as no override", () => {
    classState.parentClass = "Base";
    renderInspector({ selectedComponentId: "prefab-mesh" });
    // Hero's box differs from Base's cone: the field shows as changed, with Reset to the parent's value.
    fireEvent.click(screen.getByTestId("property-prefab-root-prefab-mesh-meshKind-reset"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const stored = applyGraphChange.mock.calls[0]![1].components ?? [];
    // Back at the parent's value, the inherited mesh is no longer stored: Base's later edits reach it again.
    expect(stored.map((row) => row.id)).not.toContain("prefab-mesh");
    expect(stored.map((row) => row.id)).toContain("prefab-sphere");
  });

  it("names the component card by its type label, never its class id", () => {
    renderInspector({ selectedComponentId: "prefab-mesh" });
    const header = screen.getByTestId("inspector-prefab-component-header-prefab-mesh");
    expect(header.textContent).toBe("Mesh");
  });

  it("follows the component card's name with its asset, muted", () => {
    classState.assets = [{ path: "assets/Hero.sprite.hasset", header: { guid: "hero-sprite", name: "HeroSprite", type: "Sprite" } }];
    renderInspector({ selectedComponentId: "prefab-sprite" });
    const header = screen.getByTestId("inspector-prefab-component-header-prefab-sprite");
    expect(header.textContent).toBe("Sprite (HeroSprite)");
    expect(within(header).getByText("(HeroSprite)").className).toContain("text-muted-foreground");
  });

  it("pastes a copied component onto an inherited one, storing only the fields that differ from the parent's", () => {
    classState.parentClass = "Base";
    const inspector = (selectedId: string) => (
      <PrefabEditingProvider key={selectedId} initialSelectedId={selectedId}>
        <GraphEditingProvider initialSelectedMemberId={null}>
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>
    );
    const view = render(<EditorSessionStateProvider>{inspector("prefab-sphere")}</EditorSessionStateProvider>);
    fireEvent.contextMenu(screen.getByTestId("inspector-prefab-component-header-prefab-sphere"));
    fireEvent.click(screen.getByTestId("component-copy"));
    view.rerender(<EditorSessionStateProvider>{inspector("prefab-movement")}</EditorSessionStateProvider>);
    fireEvent.contextMenu(screen.getByTestId("inspector-prefab-component-header-prefab-movement"));
    expect(screen.getByTestId("component-paste").hasAttribute("disabled")).toBe(true);

    view.rerender(<EditorSessionStateProvider>{inspector("prefab-mesh")}</EditorSessionStateProvider>);
    fireEvent.contextMenu(screen.getByTestId("inspector-prefab-component-header-prefab-mesh"));
    fireEvent.click(screen.getByTestId("component-paste"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const stored = applyGraphChange.mock.calls[0]![1].components ?? [];
    const mesh = stored.find((row) => row.id === "prefab-mesh")!;
    // Base's mesh is a cone with shadows on: the sphere and its shadows off are what the paste changed.
    expect([...mesh.overrideKeys!].sort()).toEqual(["castShadows", "meshKind"]);
    expect(mesh.properties).toMatchObject({ meshKind: "sphere", castShadows: false });
    // The sphere's own transform is not pasted.
    expect(mesh.transform?.position ?? [0, 0, 0]).toEqual([0, 0, 0]);
  });

  it("shows Position Rotation and Scale for the selected prefab component", () => {
    renderInspector({ selectedComponentId: "prefab-mesh" });
    expect(
      screen.getByTestId("property-vector3-prefab-mesh-position"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("property-vector3-prefab-mesh-rotation"),
    ).toBeTruthy();
    expect(
      screen.getByTestId("property-vector3-prefab-mesh-scale"),
    ).toBeTruthy();
    expect(screen.getByTestId("property-prefab-mesh-position-z")).toBeTruthy();
    expect(screen.queryByTestId("property-prefab-mesh-z-order")).toBeNull();
  });

  it.each(["2d", "3d"] as const)("edits the Movement capsule instead of an ineffective local transform in %s", (mode) => {
    sceneEditing.viewportMode = mode;
    renderInspector({ selectedComponentId: "prefab-movement" });
    expect(screen.queryByTestId("prefab-component-transform-grid")).toBeNull();
    const radius = screen.getByTestId("property-prefab-root-prefab-movement-radius");
    fireEvent.change(radius, { target: { value: "0.6" } });
    fireEvent.blur(radius);
    const movement = applyGraphChange.mock.calls.at(-1)![1].components?.find(
      (component) => component.id === "prefab-movement",
    );
    expect(movement?.properties.radius).toBe(0.6);
    expect(movement?.transform).toBeUndefined();
  });

  it("shows a slotted component's laid-out Width from its stand-in, once the preview's fonts are registered", () => {
    sceneEditing.viewportMode = "2d";
    const view = renderInspector({ selectedComponentId: "prefab-fill" });
    expect((screen.getByTestId("property-prefab-fill-size") as HTMLInputElement).value).toBe("");
    sceneEditing.overlayLayoutOptions = {};
    view.unmount();
    renderInspector({ selectedComponentId: "prefab-fill" });
    const width = () => screen.getByTestId("property-prefab-fill-size-w") as HTMLInputElement;
    // The 400 px wide frame (scale 4) less the 50 px Left slot Padding. A placed panel has no Height of its own: its
    // content (none) sets it, shown and not edited.
    expect(width().value).toBe("350 px");
    expect(width().disabled).toBe(true);
    expect(screen.getByText("Fill sets the width; Content sets the size")).toBeTruthy();
    const height = screen.getByTestId("property-prefab-fill-size-h") as HTMLInputElement;
    expect(height.disabled).toBe(true);
    expect(height.value).toBe("0 px");
  });

  it("shows a SceneLayerActor Class's Sprite its Size in pixels, and a world Actor's Sprite its Scale", () => {
    sceneEditing.viewportMode = "2d";
    // The Sprite's 200 x 100 px frame, one layer unit (pixel) per texel whatever its Pixels per Unit, drawn at its 1.5 x 1 scale.
    sceneEditing.overlayLayoutOptions = { spriteSize: (guid) => guid === "hero-sprite" ? { width: 200, height: 100 } : { width: 100, height: 100 } };
    classState.parentClass = "SceneLayerActor";
    const view = renderInspector({ selectedComponentId: "prefab-sprite" });
    const width = () => screen.getByTestId("property-prefab-sprite-size-w") as HTMLInputElement;
    expect(width().value).toBe("300 px");
    expect((screen.getByTestId("property-prefab-sprite-size-h") as HTMLInputElement).value).toBe("100 px");
    expect(screen.queryByTestId("property-prefab-sprite-scale-x")).toBeNull();
    fireEvent.change(width(), { target: { value: "400" } });
    const sprite = applyGraphChange.mock.calls.at(-1)![1].components?.find((component) => component.id === "prefab-sprite");
    expect(sprite?.transform?.scale).toEqual([2, 1, 1]);
    view.unmount();
    classState.parentClass = "Actor";
    renderInspector({ selectedComponentId: "prefab-sprite" });
    expect(screen.getByTestId("property-prefab-sprite-scale-x")).toBeTruthy();
    expect(screen.queryByTestId("property-prefab-sprite-size-w")).toBeNull();
  });

  it("resets a scaled 2D Text's Size in one change: its wrap and its scale", () => {
    sceneEditing.viewportMode = "2d";
    sceneEditing.overlayLayoutOptions = {};
    classState.parentClass = "SceneLayerActor";
    classState.heroComponents = [{ ...createText2DComponent("title"), transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 1] } }];
    classState.heroComponents[0]!.properties.wrapWidth = 300;
    renderInspector({ selectedComponentId: "title" });
    fireEvent.click(within(screen.getByTestId("prefab-component-transform-grid")).getByRole("button", { name: "Reset Size" }));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const text = applyGraphChange.mock.calls[0]![1].components!.find((component) => component.id === "title")!;
    expect(text.transform?.scale).toEqual([1, 1, 1]);
    expect(text.properties).toMatchObject({ wrapWidth: 0, wrapHeight: 0 });
  });

  it("shows a slotted 2D component's Layout section first, then its own rows under its type label, then Render Transform", () => {
    renderInspector({ selectedComponentId: "prefab-fill" });
    const card = screen.getByTestId("inspector-prefab-component");
    expect([...card.querySelectorAll("h3")].map((heading) => heading.textContent)).toEqual(["Transform", "Layout", "2D Panel", "Render Transform"]);
    const layout = screen.getByTestId("layout-grid-prefab-fill").textContent;
    for (const label of ["Horizontal Alignment", "Max Height", "Padding", "Content Padding", "Clipping"]) expect(layout).toContain(label);
    // A placed panel is always its content: no Size to Content row.
    expect(layout).not.toContain("Size to Content");
    // Its slot Padding and its own container Padding, both in Layout.
    expect(screen.getByTestId("property-prefab-root-prefab-fill-slot-padding")).toBeTruthy();
    expect(screen.getByTestId("property-prefab-root-prefab-fill-padding")).toBeTruthy();
    expect(layout).not.toContain("Nine Slice Margin");
    // The nine-slice preview follows the Nine Slice Margin row, inside the own section.
    const preview = screen.getByTestId("panel-nine-slice-preview");
    const margin = screen.getByTestId("property-prefab-root-prefab-fill-nineSliceMargin");
    expect(margin.compareDocumentPosition(preview) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByTestId("own-grid-prefab-fill").textContent).toContain("Source");
  });

  it("groups two selected 2D components' shared Layout rows under Layout", () => {
    renderInspector({ selectedComponentIds: ["prefab-frame", "prefab-fill"] });
    expect(screen.getByTestId("inspector-prefab-multi-layout").textContent).toContain("Content Padding");
    expect(screen.getByTestId("inspector-prefab-multi-properties").textContent).toContain("Source");
  });

  it("keeps class member details when Prefab Root is selected", () => {
    renderInspector({
      selectedComponentId: PREFAB_ROOT_ID,
      selectedMemberId: "var-1",
    });
    expect(screen.getByTestId("inspector-member-variable")).toBeTruthy();
    expect(screen.queryByTestId("inspector-prefab-component")).toBeNull();
  });

  describe("Root Scale", () => {
    const scaleX = () => screen.getByTestId("property-prefab-root-scale-x");
    const reset = () => screen.getByTestId("property-prefab-root-scale-reset") as HTMLButtonElement;

    it("shows the Class's Prefab Root Transform with a linkable X, Y and Z Scale, and writes it to Actor Defaults", () => {
      renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
      const grid = screen.getByTestId("inspector-prefab-root-transform");
      expect(grid.contains(screen.getByTestId("property-prefab-root-scale-z"))).toBe(true);
      expect(screen.getByTestId("property-prefab-root-scale-link")).toBeTruthy();
      expect(screen.queryByTestId("property-vector3-prefab-root-position")).toBeNull();
      expect(reset().disabled).toBe(true);
      fireEvent.change(scaleX(), { target: { value: "2" } });
      expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ rootScale: [2, 1, 1] });
    });

    it("shows it with nothing selected too, as the other Class settings", () => {
      renderInspector({ selectedComponentId: null });
      expect(screen.getByTestId("inspector-prefab-root-transform")).toBeTruthy();
    });

    it("starts from the parent Class's Root Scale and Reset brings it back, dropping the stored value", async () => {
      classState.parentClass = "Quiet";
      classState.heroRootScale = [3, 3, 3];
      renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
      expect(Number((scaleX() as HTMLInputElement).value)).toBe(3);
      await waitFor(() => expect(reset().disabled).toBe(false));
      fireEvent.click(reset());
      expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toBeUndefined();
    });

    it("shows a Prefab asset's Root Scale and writes it to the Prefab", () => {
      classState.documentId = "prefab:assets/Rock.prefab.hasset";
      renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
      fireEvent.change(scaleX(), { target: { value: "0.5" } });
      expect(applyAssetDocumentChange.mock.calls.at(-1)?.[1]).toEqual({
        components: [createMeshComponent("prefab-mesh", "box")], rootScale: [0.5, 1, 1],
      });
    });

    it.each(["SceneLayerActor", "ActorComponent"])("shows no Root Scale for a %s Class", (parentClass) => {
      classState.parentClass = parentClass;
      renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
      expect(screen.queryByTestId("inspector-prefab-root-transform")).toBeNull();
    });
  });

  describe("Class variable values", () => {
    const VARIABLES: import("@haptic/core").GraphClassMember[] = [
      { id: "v-mood", kind: "variable", name: "Mood", typeId: "enum", typeClassId: "mood" },
      { id: "v-weapon", kind: "variable", name: "Weapon", typeId: "class", typeClassId: "Actor" },
      { id: "v-skin", kind: "variable", name: "Skin", typeId: "asset", typeClassId: "Material" },
    ];
    const pick = async (control: string, item: string) => {
      fireEvent.click(screen.getByTestId(`property-${control}`));
      fireEvent.click(await screen.findByTestId(`search-item-${item}`));
    };
    beforeEach(() => {
      classState.assets = [
        { path: "assets/Mood.enum.hasset", header: { type: "Enum", name: "Mood", guid: "mood", payload: { members: [{ id: "calm", name: "Calm", value: 0 }, { id: "angry", name: "Angry", value: 1 }] } } },
        { path: "assets/Kit.class.hasset", header: { type: "Class", name: "Kit", parentClass: "ActorComponent", guid: "kit", payload: { variables: VARIABLES } } },
      ];
    });

    it("sets a child Class's own Enum, Class and Asset defaults for the variables it inherits", async () => {
      classState.parentClass = "Base";
      classState.baseMembers = VARIABLES;
      renderInspector();
      const classDefaults = () => applyGraphChange.mock.calls.at(-1)![1].classDefaults;
      fireEvent.click(screen.getByTestId("property-class-defaults-var-v-mood"));
      const angry = await screen.findByRole("option", { name: "Angry" });
      fireEvent.pointerDown(angry);
      fireEvent.click(angry);
      expect(classDefaults()).toEqual({ "v-mood": "angry" });
      await pick("class-defaults-var-v-weapon", "Quiet");
      expect(classDefaults()).toEqual({ "v-weapon": "Quiet" });
      await pick("class-defaults-var-v-skin", "mat-rock");
      expect(classDefaults()).toEqual({ "v-skin": "mat-rock" });
    });

    it("sets a component's Class and Asset values", async () => {
      classState.heroComponents = [{ id: "kit-1", classId: "Kit", properties: {} }];
      renderInspector({ selectedComponentId: "kit-1" });
      const values = () => applyGraphChange.mock.calls.at(-1)![1].components![0]!.variables;
      await pick("prefab-root-kit-1-var-v-weapon", "Quiet");
      expect(values()).toEqual({ "v-weapon": "Quiet" });
      await pick("prefab-root-kit-1-var-v-skin", "mat-rock");
      expect(values()).toEqual({ "v-skin": "mat-rock" });
    });
  });

  it("shows Parent Class on Prefab Root", () => {
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("inspector-parent-class").textContent).toContain(
      "Actor",
    );
  });

  it("looks a project's Classes up without going through all of them for each", () => {
    let reads = 0;
    const count = 200;
    classState.assets = Array.from({ length: count }, (_, index) => ({
      get path() {
        reads += 1;
        return `assets/Prop${index}.class.hasset`;
      },
      header: { type: "Class", name: `Prop ${index}`, parentClass: "Actor", guid: `prop-${index}` },
    }));
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("inspector-parent-class").textContent).toBe("Actor");
    expect(reads / count).toBeLessThan(count / 4);
  });

  it("shows Actor Defaults on Prefab Root and persists generate flags", () => {
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("inspector-actor-defaults")).toBeTruthy();
    expect(screen.getByText("Actor Defaults")).toBeTruthy();
    const hit = screen.getByTestId("property-generateHitEvents");
    expect(hit.hasAttribute("disabled")).toBe(false);
    fireEvent.click(hit);
    expect(applyGraphChange).toHaveBeenCalled();
    const next = applyGraphChange.mock.calls.at(-1)![1];
    expect(next.actorDefaults?.generateHitEvents).toBe(false);
    const overlap = screen.getByTestId("property-generateOverlapEvents");
    expect(overlap.hasAttribute("disabled")).toBe(false);
    fireEvent.click(overlap);
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults?.generateOverlapEvents).toBe(false);
  });

  it.each([["Object", "Object"], ["GameInstance", "Game Instance"], ["ActorComponent", "Actor Component"]])(
    "does not show Actor Defaults for %s classes, and names the parent as the editor does",
    (parentClass, parentName) => {
      classState.parentClass = parentClass;
      renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
      expect(screen.queryByTestId("inspector-actor-defaults")).toBeNull();
      expect(screen.getByTestId("inspector-parent-class").textContent).toBe(parentName);
    },
  );

  it("shows Tick on Pause in Actor Defaults, off unless set, and writes it as an override", () => {
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    const tickOnPause = screen.getByTestId("property-tickOnPause");
    expect(tickOnPause.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(tickOnPause);
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ tickOnPause: true });
  });

  it("shows Begin Play on Load in Actor Defaults, on unless turned off, and not for what no save holds", () => {
    const { unmount } = renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    const begins = screen.getByTestId("property-beginPlayOnLoad");
    expect(begins.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(begins);
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ beginPlayOnLoad: false });
    unmount();
    classState.parentClass = "SceneLayerActor";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("property-tickOnPause")).toBeTruthy();
    expect(screen.queryByTestId("property-beginPlayOnLoad")).toBeNull();
  });

  it("shows Tags in Actor Defaults", () => {
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("inspector-actor-defaults").contains(screen.getByTestId("property-actorTags"))).toBe(true);
  });

  it("shows Game Instance Defaults with Tick on Pause beside a Game Instance class's Parent Class", () => {
    classState.parentClass = "GameInstance";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("inspector-parent-class").textContent).toBe("Game Instance");
    const tickOnPause = screen.getByTestId("property-tickOnPause");
    expect(tickOnPause.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(tickOnPause);
    const next = applyGraphChange.mock.calls.at(-1)![1];
    expect(next.gameInstanceDefaults).toEqual({ tickOnPause: true });
    expect(next.actorDefaults).toBeUndefined();
  });

  it("offers a Game Instance class only Game Instance parents, and an actor class only actor parents", async () => {
    classState.parentClass = "GameInstance";
    const view = renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    fireEvent.click(screen.getByTestId("inspector-parent-class"));
    const picker = await screen.findByTestId("inspector-parent-class-picker");
    expect(within(picker).queryByTestId("search-item-GameInstance")).not.toBeNull();
    expect(within(picker).queryByTestId("search-item-Actor")).toBeNull();
    expect(within(picker).queryByTestId("search-item-Base")).toBeNull();
    view.unmount();
    classState.parentClass = "Actor";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    fireEvent.click(screen.getByTestId("inspector-parent-class"));
    const actorPicker = await screen.findByTestId("inspector-parent-class-picker");
    expect(within(actorPicker).queryByTestId("search-item-Base")).not.toBeNull();
    expect(within(actorPicker).queryByTestId("search-item-SceneLayerActor")).not.toBeNull();
    expect(within(actorPicker).queryByTestId("search-item-GameInstance")).toBeNull();
    expect(within(actorPicker).queryByTestId("search-item-Hero")).toBeNull();
  });

  it("asks before a new Parent Class that lacks members the Class uses, and changes one that keeps them at once", async () => {
    classState.parentClass = "Base";
    classState.baseMembers = [{ id: "var-armor", kind: "variable", name: "Armor", typeId: "float" }];
    classState.heroClassDefaults = { "var-armor": 5 };
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    const pick = async (id: string) => {
      fireEvent.click(screen.getByTestId("inspector-parent-class"));
      fireEvent.click(within(await screen.findByTestId("inspector-parent-class-picker")).getByTestId(`search-item-${id}`));
    };
    await pick("Quiet");
    const confirm = await screen.findByTestId("inspector-parent-class-confirm");
    expect(confirm.textContent).toContain("Hero Class uses members of Base that Quiet does not have, in 1 place");
    expect(reparentClassDocument).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByRole("button", { name: "Cancel" }));
    expect(reparentClassDocument).not.toHaveBeenCalled();
    await pick("Quiet");
    fireEvent.click(within(await screen.findByTestId("inspector-parent-class-confirm")).getByRole("button", { name: "Change Parent Class" }));
    expect(reparentClassDocument).toHaveBeenCalledWith("graph:assets/Hero.class.hasset", "Quiet");
    cleanup();

    reparentClassDocument.mockClear();
    classState.heroClassDefaults = undefined;
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    await pick("Quiet");
    expect(reparentClassDocument).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("inspector-parent-class-confirm")).toBeNull();
  });

  it("shows an actor class's Parent Class and Actor Defaults when nothing is selected", () => {
    renderInspector({ selectedComponentId: null });
    expect(screen.getByTestId("inspector-parent-class").textContent).toContain("Actor");
    expect(screen.getByTestId("inspector-actor-defaults")).toBeTruthy();
    fireEvent.click(screen.getByTestId("property-tickOnPause"));
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ tickOnPause: true });
  });

  it("shows a Game Instance class's Game Instance Defaults when nothing is selected", () => {
    classState.parentClass = "GameInstance";
    renderInspector({ selectedComponentId: null });
    expect(screen.getByTestId("inspector-game-instance-defaults")).toBeTruthy();
    expect(screen.queryByTestId("inspector-actor-defaults")).toBeNull();
    fireEvent.click(screen.getByTestId("property-tickOnPause"));
    expect(applyGraphChange.mock.calls.at(-1)![1].gameInstanceDefaults).toEqual({ tickOnPause: true });
  });

  it.each(["Actor", "Object"])("shows no Game Instance Defaults for %s classes", (parentClass) => {
    classState.parentClass = parentClass;
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.queryByTestId("inspector-game-instance-defaults")).toBeNull();
  });

  it("shows inherited Actor Defaults and writes only overrides", async () => {
    classState.parentClass = "Quiet";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    const eventTick = screen.getByTestId("property-eventTick");
    await waitFor(() => expect(eventTick.getAttribute("aria-checked")).toBe("false"));
    expect(screen.getByTestId("property-row-eventTick").hasAttribute("data-inherited")).toBe(true);
    const hit = screen.getByTestId("property-generateHitEvents");
    expect(hit.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(hit);
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ generateHitEvents: true });
    fireEvent.click(eventTick);
    await waitFor(() =>
      expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ eventTick: "enabled" }),
    );
  });

  it("keeps a default the Class sets as its own when its parent has the same, until Reset", () => {
    classState.parentClass = "Actor";
    classState.heroActorDefaults = { eventTick: "enabled" };
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(screen.getByTestId("property-row-eventTick").hasAttribute("data-inherited")).toBe(false);
    expect(screen.getByTestId("property-row-tickOnPause").hasAttribute("data-inherited")).toBe(true);
    fireEvent.click(screen.getByTestId("property-eventTick-reset"));
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({});
  });

  it("edits Tick Interval as an override of the inherited one, disabled while Event Tick is", async () => {
    classState.parentClass = "Quiet";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    const interval = () => screen.getByTestId("property-tickInterval") as HTMLInputElement;
    // Quiet disables Event Tick, so the inherited interval shows but cannot change.
    await waitFor(() => expect(interval().value).toBe("0.5 s"));
    expect(interval().disabled).toBe(true);
    cleanup();
    classState.parentClass = "Actor";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    expect(interval().disabled).toBe(false);
    expect(interval().value).toBe("0 s");
    fireEvent.change(interval(), { target: { value: "0.25" } });
    fireEvent.blur(interval());
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults).toEqual({ tickInterval: 0.25 });
  });

  it("shows the Details two selected components share, with Mixed Values where they differ", () => {
    renderInspector({ selectedComponentIds: ["prefab-mesh", "prefab-sphere"] });
    expect(screen.getByTestId("inspector-prefab-multi").textContent).toContain("2 Components");
    expect(screen.queryByTestId("inspector-prefab-component")).toBeNull();
    expect(screen.getByTestId("property-prefab-root-prefab-mesh-meshKind").textContent).toContain("Mixed Values");
    expect((screen.getByTestId("property-prefab-mesh-position-x") as HTMLInputElement).value).toBe("Mixed Values");
    expect((screen.getByTestId("property-prefab-mesh-position-y") as HTMLInputElement).value).toBe("0");
  });

  it("sets a value on every selected component in one change", () => {
    renderInspector({ selectedComponentIds: ["prefab-mesh", "prefab-sphere"] });
    fireEvent.click(screen.getByTestId("property-prefab-root-prefab-mesh-castShadows"));
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const components = applyGraphChange.mock.calls[0]![1].components!;
    expect(components.find((component) => component.id === "prefab-mesh")?.properties.castShadows).toBe(true);
    expect(components.find((component) => component.id === "prefab-sphere")?.properties.castShadows).toBe(true);
    expect(components.find((component) => component.id === "prefab-sphere")?.properties.meshKind).toBe("sphere");
  });

  it("moves each selected component from its own Position when Mixed Values+4 is typed", () => {
    renderInspector({ selectedComponentIds: ["prefab-mesh", "prefab-sphere"] });
    const x = screen.getByTestId("property-prefab-mesh-position-x");
    fireEvent.focus(x);
    fireEvent.change(x, { target: { value: "Mixed Values+4" } });
    expect(applyGraphChange).toHaveBeenCalledTimes(1);
    const components = applyGraphChange.mock.calls[0]![1].components!;
    expect(components.find((component) => component.id === "prefab-mesh")?.transform?.position).toEqual([4, 0, 0]);
    expect(components.find((component) => component.id === "prefab-sphere")?.transform?.position).toEqual([6, 0, 0]);
  });

  it("turns the frame of every selected Physics Constraint to the X typed, past 90 degrees", () => {
    classState.heroComponents = ["joint-a", "joint-b"].map((id) => ({ id, classId: "PhysicsConstraintComponent", properties: { kind: "fixed" } }));
    const { refresh } = renderInspector({ selectedComponentIds: ["joint-a", "joint-b"] });
    const x = () => screen.getByTestId("property-prefab-root-joint-a-frameA-x");
    for (const edit of [
      () => fireEvent.change(x(), { target: { value: "1" } }),
      () => fireEvent.change(x(), { target: { value: "120" } }),
      () => fireEvent.blur(x()),
    ]) {
      edit();
      classState.heroComponents = applyGraphChange.mock.calls.at(-1)![1].components!;
      refresh();
    }
    expect(classState.heroComponents.map(({ properties }) => {
      const { x, y, z, w } = properties.frameA as Record<"x" | "y" | "z" | "w", number>;
      return [x, y, z, w].map((value) => Number(value.toFixed(4)));
    })).toEqual([[0.866, 0, 0, 0.5], [0.866, 0, 0, 0.5]]);
  });

  it("hides the rows and Transform only one selected component has", () => {
    renderInspector({ selectedComponentIds: ["prefab-mesh", "prefab-movement"] });
    expect(screen.getByTestId("inspector-prefab-multi").textContent).toContain("2 Components");
    expect(screen.queryByTestId("property-prefab-root-prefab-mesh-meshKind")).toBeNull();
    expect(screen.queryByTestId("property-prefab-root-prefab-movement-radius")).toBeNull();
    expect(screen.queryByTestId("prefab-component-transform-grid")).toBeNull();
  });

  it("shows editable Actor Defaults for an engine Actor subclass", () => {
    classState.parentClass = "SceneLayerActor";
    renderInspector({ selectedComponentId: PREFAB_ROOT_ID });
    fireEvent.click(screen.getByTestId("property-generateOverlapEvents"));
    expect(applyGraphChange.mock.calls.at(-1)![1].actorDefaults?.generateOverlapEvents).toBe(false);
  });
});

describe("Inspector scroll memory", () => {
  /**
   * jsdom has no layout: the Inspector's scroller gets a 200px viewport over 2000px of content, and `scrollTop`
   * clamps to that range as a browser does.
   */
  function emulateScroller(): HTMLElement {
    const scroller = screen.getByTestId("inspector-panel").lastElementChild as HTMLElement;
    let top = 0;
    Object.defineProperty(scroller, "clientHeight", { configurable: true, value: 200 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, value: 2000 });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (value: number) => { top = Math.max(0, Math.min(value, 1800)); },
    });
    return scroller;
  }
  function userScroll(scroller: HTMLElement, top: number) {
    fireEvent.wheel(scroller);
    scroller.scrollTop = top;
    fireEvent.scroll(scroller);
  }

  it("brings each component, and each multi-selection whatever its order, back to where it was scrolled", () => {
    let select: (ids: string[]) => void = () => {};
    function Selection() {
      select = usePrefabEditing().setSelectedIds;
      return null;
    }
    render(
      <PrefabEditingProvider initialSelectedId="prefab-mesh">
        <GraphEditingProvider initialSelectedMemberId={null}>
          <Selection />
          <InspectorPanel {...({} as IDockviewPanelProps)} />
        </GraphEditingProvider>
      </PrefabEditingProvider>,
    );
    const scroller = emulateScroller();
    userScroll(scroller, 300);

    act(() => select(["prefab-sphere"]));
    expect(screen.getByTestId("inspector-prefab-component-header-prefab-sphere")).toBeTruthy();
    expect(scroller.scrollTop).toBe(0);
    userScroll(scroller, 150);

    act(() => select(["prefab-mesh"]));
    expect(scroller.scrollTop).toBe(300);
    act(() => select(["prefab-sphere"]));
    expect(scroller.scrollTop).toBe(150);

    act(() => select(["prefab-mesh", "prefab-movement"]));
    expect(scroller.scrollTop).toBe(0);
    userScroll(scroller, 90);
    act(() => select(["prefab-mesh"]));
    act(() => select(["prefab-movement", "prefab-mesh"]));
    expect(scroller.scrollTop).toBe(90);
  });
});
