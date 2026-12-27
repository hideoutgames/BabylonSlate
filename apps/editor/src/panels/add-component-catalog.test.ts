import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAMERA_FIELD_OF_VIEW,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
  type SerializedComponent,
} from "@haptic/core";
import {
  ADDABLE_COMPONENT_CLASSES,
  addableComponentsForHost,
  addableProjectItemsForHost,
  defaultPropertiesFor,
  physicsWorldFromOpenDocuments,
  componentScriptName,
  componentTypeLabel,
  prefabComponentLabel,
  prefabComponentLabelParts,
  renamedComponentName,
  projectAddComponentItems,
} from "./add-component-catalog";

describe("Add Component catalog", () => {
  it("names a class it does not list by the words of its id, 2D and 3D kept whole", () => {
    expect(["SceneStreamingComponent", "LandscapeComponent", "FoliageComponent", "HealthComponent"].map(componentTypeLabel)).toEqual(["Scene Streaming", "Landscape", "Foliage", "Health Component"]);
    expect(["2DTextActor", "Light2DActor", "Text3D", "Level2Door", "SceneLayerActor"].map(componentTypeLabel)).toEqual(["2D Text Actor", "Light 2D Actor", "Text 3D", "Level2 Door", "Scene Layer Actor"]);
  });

  it("names an engine component it does not list as its default Actor does, never by its class id", () => {
    expect(["NavMeshComponent", "NavMeshBlockerComponent", "LandscapeComponent"].map(componentTypeLabel)).toEqual(["NavMesh", "NavMesh Blocker", "Landscape"]);
  });

  it("lists RigidBody and Collider alongside render components", () => {
    const ids = ADDABLE_COMPONENT_CLASSES.map((entry) => entry.id);
    expect(ids).toContain("SpriteComponent");
    expect(ids).toContain("TilemapComponent");
    expect(ids).not.toContain("2DAnchorComponent");
    expect(ids).toContain("2DButtonComponent");
    expect(ids).toContain("2DMaterialComponent");
    expect(ids).toContain("2DBackgroundBlurComponent");
    expect(ids).toContain("2DTextureComponent");
    expect(ids).toContain("2DTextComponent");
    expect(ids).toContain("2DRichTextComponent");
    expect(ids).toContain("2DPanelComponent");
    expect(ids).toContain("AnimationGraphComponent");
    expect(ids).toContain("BehaviourTreeComponent");
    expect(ids).toContain("NavAgentComponent");
    expect(ids).not.toContain("NavMeshComponent");
    expect(ids).not.toContain("NavMeshBlockerComponent");
    expect(ids).not.toContain("BlockingVolumeComponent");
    expect(ids).toContain("RigidBodyComponent");
    expect(ids).toContain("ColliderComponent");
    expect(ids).toContain("AudioComponent");
    expect(ids).toContain("SkyboxComponent");
    expect(ids).toContain("HemisphericFillLightComponent");
    expect(ids).toContain("OutlineComponent");
    expect(ids).toContain("FogVolumeComponent");
    expect(ids).toContain("Text3DComponent");
    expect(ids).toContain("LayerComponent");
    expect(ids).toContain("ParticleComponent");
  });

  it("hides Skybox, Camera, and Light on overlay actors and 2D overlay components on world actors", () => {
    const overlay = addableComponentsForHost({ overlay: true }).map((e) => e.id);
    expect(overlay).toContain("SpriteComponent");
    expect(overlay).toContain("RigidBodyComponent");
    expect(overlay).toContain("2DButtonComponent");
    expect(overlay).toContain("2DTextComponent");
    expect(overlay).toContain("2DRichTextComponent");
    expect(overlay).toContain("2DPanelComponent");
    expect(overlay).not.toContain("SkyboxComponent");
    expect(overlay).not.toContain("CameraComponent");
    expect(overlay).not.toContain("LightComponent");
    expect(overlay).not.toContain("HemisphericFillLightComponent");
    expect(overlay).not.toContain("OutlineComponent");
    expect(overlay).not.toContain("CableComponent");
    expect(overlay).not.toContain("SplineComponent");
    expect(overlay).not.toContain("SaveGameComponent");
    // A Layer Component shows Scene Layer content from the world, never inside a layer.
    expect(overlay).not.toContain("LayerComponent");
    expect(overlay).not.toContain("FogVolumeComponent");
    const world = addableComponentsForHost({ overlay: false }).map((e) => e.id);
    expect(world).toContain("SkyboxComponent");
    expect(world).toContain("OutlineComponent");
    expect(world).toContain("CableComponent");
    expect(world).toContain("FogVolumeComponent");
    expect(world).toContain("SplineComponent");
    expect(world).toContain("SaveGameComponent");
    expect(world).not.toContain("2DButtonComponent");
    expect(world).not.toContain("2DTextComponent");
    expect(world).not.toContain("2DRichTextComponent");
    expect(world).not.toContain("2DPanelComponent");
  });

  it("seeds RigidBody defaults from the physics property schema", () => {
    expect(defaultPropertiesFor("RigidBodyComponent")).toEqual({
      motionType: "dynamic",
      mass: 1,
      linearDamping: 0,
      angularDamping: 0,
      gravityScale: 1,
    });
  });

  it("targets and enables a new Deformer on the first sibling Mesh", () => {
    const siblings = [
      { id: "light", classId: "LightComponent", properties: {} },
      { id: "body", classId: "MeshComponent", properties: {} },
      { id: "head", classId: "MeshComponent", properties: {} },
    ];
    expect(defaultPropertiesFor("DeformerComponent", "3d", "3d", siblings)).toMatchObject({ targetMeshComponentId: "body", enabled: true });
    expect(defaultPropertiesFor("DeformerComponent")).toMatchObject({ targetMeshComponentId: "", enabled: false });
  });

  it("gives a new Movement the actor's capsule Collider only when there is exactly one", () => {
    // Shaped like the starter Mannequin: a capsule Collider lifted by half its height beside a kinematic Rigid Body.
    const capsule = (id: string) => ({
      id, classId: "ColliderComponent", properties: { shape: { kind: "capsule", radius: 50, halfHeight: 85 } },
      transform: { position: [0, 135, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    } as SerializedComponent);
    const body = { id: "rigid-body", classId: "RigidBodyComponent", properties: { motionType: "kinematic" } };
    const box = { id: "box", classId: "ColliderComponent", properties: { shape: { kind: "box", halfExtents: { x: 1, y: 1, z: 1 } } } };
    expect(defaultPropertiesFor("MovementComponent", "3d", "3d", [body, box, capsule("collider")]).colliderComponentId).toBe("collider");
    expect(defaultPropertiesFor("MovementComponent", "2d", "2d", [{ ...capsule("flat"), properties: { shape: { kind: "capsule2d", radius: 50, halfHeight: 85 } } }]).colliderComponentId).toBe("flat");
    // None: Movement keeps its own Radius and Height.
    expect(defaultPropertiesFor("MovementComponent").colliderComponentId).toBeNull();
    expect(defaultPropertiesFor("MovementComponent", "3d", "3d", [body, box]).colliderComponentId).toBeNull();
    expect(defaultPropertiesFor("MovementComponent", "3d", "3d", [capsule("a"), capsule("b")]).colliderComponentId).toBeNull();
  });

  it("seeds Sprite and Tilemap asset-guid defaults", () => {
    expect(defaultPropertiesFor("DynamicRuntimeMeshComponent").enableCollision).toBe(false);
    expect(defaultPropertiesFor("AnimationGraphComponent")).toEqual({
      graphGuid: null,
    });
    expect(defaultPropertiesFor("BehaviourTreeComponent")).toEqual({
      treeGuid: null,
      blackboardGuid: null,
    });
    expect(defaultPropertiesFor("NavAgentComponent")).toMatchObject({
      radius: 50,
      height: 200,
      maxSpeed: 350,
    });
    expect(defaultPropertiesFor("NavMeshBlockerComponent")).toEqual({
      dynamic: false,
      kind: "box",
      area: "unwalkable",
      cost: 10,
    });
    expect(defaultPropertiesFor("AudioComponent")).toEqual({
      audioAssetGuid: null,
      playOnStart: true,
      loop: false,
      volume: 1,
    });
    expect(defaultPropertiesFor("ParticleComponent")).toEqual({
      particleSystemGuid: null,
      playOnStart: true,
      sortingLayer: "Default",
      orderInLayer: 0,
      retrigger: "overlap",
      parameterOverrides: {},
    });
    expect(defaultPropertiesFor("MeshComponent")).toEqual({
      meshKind: "box",
      assetGuid: null,
      collisionMode: "none",
      layer: 1,
      mask: 0xffffffff,
      overlapMask: 0,
      collisionPreset: "default",
    });
  });

  it("seeds light range and spot outer angle", () => {
    expect(defaultPropertiesFor("LightComponent")).toEqual({
      intensity: 1,
      color: [1, 1, 1],
      lightKind: "point",
      range: 1000,
      outerAngle: 45,
      innerAngle: 30,
      enabled: true,
      castShadows: false,
    });
    expect(defaultPropertiesFor("HemisphericFillLightComponent")).toEqual({
      intensity: 0.9,
      color: [1, 1, 1],
      groundColor: [0, 0, 0],
      enabled: true,
    });
    expect(defaultPropertiesFor("SkyboxComponent")).toEqual({
      sky: "atmosphere",
      haze: 1,
      clouds: 1,
      groundColor: [0.25, 0.3, 0.37],
      size: 100000,
      faces: {
        px: null,
        py: null,
        pz: null,
        nx: null,
        ny: null,
        nz: null,
      },
    });
    expect(defaultPropertiesFor("Text3DComponent")).toEqual({
      text: "Text",
      size: 100,
      color: [1, 1, 1],
      fontAssetGuid: null,
      alignment: "left",
    });
    expect(defaultPropertiesFor("LayerComponent")).toEqual({ space: "world", drawSize: [500, 500], pivot: [0.5, 0.5], pixelsPerUnit: 1 });
    expect(defaultPropertiesFor("2DTextComponent")).toMatchObject({
      text: "Text",
      renderer: "bitmap",
      hitTest: "ignore",
      size: 32,
      wrapWidth: 0,
      wrapHeight: 0,
      autoWrap: true,
      overflowPolicy: "overflow",
      minDesiredWidth: 0,
      verticalAlignment: "center",
    });
    // A new 2D Button or 2D Panel sizes itself to what it holds; other 2D visuals keep their own size.
    for (const classId of ["2DButtonComponent", "2DPanelComponent"]) expect(defaultPropertiesFor(classId).layoutContainer).toEqual({ sizeToContent: true });
    for (const classId of ["2DTextureComponent", "2DMaterialComponent", "2DBackgroundBlurComponent", "2DPostProcessingPanelComponent"]) expect(defaultPropertiesFor(classId).layoutContainer).toBeUndefined();
    expect(defaultPropertiesFor("2DRichTextComponent").text).toContain(
      "[color=green]",
    );
  });

  it("seeds camera projection from the scene viewport mode", () => {
    expect(defaultPropertiesFor("CameraComponent", "3d", "3d")).toEqual({
      fieldOfView: DEFAULT_CAMERA_FIELD_OF_VIEW,
      orthographicSize: DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
      projectionMode: "perspective",
      nearClip: 10,
      farClip: 100000,
      attemptPossessViewTarget: false,
    });
    expect(defaultPropertiesFor("CameraComponent", "2d", "2d")).toMatchObject({
      projectionMode: "orthographic",
      nearClip: 10,
      farClip: 100000,
    });
  });

  it("seeds a 3d box collider by default and a 2d box when the scene is 2d", () => {
    expect(defaultPropertiesFor("ColliderComponent", "3d")).toEqual({
      shape: { kind: "box", halfExtents: { x: 50, y: 50, z: 50 } },
      friction: 0.5,
      restitution: 0,
      isTrigger: false,
      layer: 1,
      mask: 4294967295,
      overlapMask: 0,
      collisionPreset: "default",
      renderInGame: false,
    });
    expect(defaultPropertiesFor("ColliderComponent", "2d").shape).toEqual({
      kind: "box2d",
      halfExtents: { x: 50, y: 50 },
    });
  });

  it("sizes a new collider to wrap the host's primitive mesh", () => {
    const box = { id: "m", classId: "MeshComponent", properties: { meshKind: "box", assetGuid: null } };
    expect(defaultPropertiesFor("ColliderComponent", "2d", "2d", [box]).shape).toEqual({
      kind: "box2d",
      halfExtents: { x: 75, y: 75 },
    });
    const stretched = { ...box, transform: { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [2, 1, 1] as [number, number, number] } };
    expect(defaultPropertiesFor("ColliderComponent", "3d", "3d", [stretched]).shape).toEqual({
      kind: "box",
      halfExtents: { x: 150, y: 75, z: 75 },
    });
    // Under a component the Collider takes that component's scale, so its own size leaves it out.
    const fitUnder = (parentId: string, siblings: SerializedComponent[]) =>
      (defaultPropertiesFor("ColliderComponent", "3d", "3d", siblings, parentId).shape as { halfExtents: unknown }).halfExtents;
    expect(fitUnder("m", [stretched])).toEqual({ x: 75, y: 75, z: 75 });
    const pivot = { id: "p", classId: "SceneComponent", properties: {}, transform: { ...stretched.transform, scale: [1, 3, 1] as [number, number, number] } };
    expect(fitUnder("p", [pivot, stretched])).toEqual({ x: 150, y: 25, z: 75 });
    expect(fitUnder("p", [pivot, { ...stretched, parentId: "p" }])).toEqual({ x: 150, y: 75, z: 75 });
    const model = { ...box, properties: { meshKind: "box", assetGuid: "model-1" } };
    expect(defaultPropertiesFor("ColliderComponent", "3d", "3d", [model]).shape).toEqual({
      kind: "box",
      halfExtents: { x: 50, y: 50, z: 50 },
    });
  });

  it("describes Mesh as a primitive or Model asset so search finds Model", () => {
    const mesh = ADDABLE_COMPONENT_CLASSES.find(
      (entry) => entry.id === "MeshComponent",
    );
    expect(mesh?.description).toBe("Primitive or Model asset");
  });
});

function asset(header: {
  guid: string;
  name: string;
  type: string;
  parentClass?: string | null;
  path?: string;
}) {
  return {
    path: header.path,
    header: {
      guid: header.guid,
      name: header.name,
      type: header.type,
      parentClass: header.parentClass,
    },
  };
}

describe("Add Component 2D groups", () => {
  it("files every 2D element under its UI group, never Overlay, with its own description", () => {
    const overlay = addableComponentsForHost({ overlay: true });
    const byId = new Map(overlay.map((entry) => [entry.id, entry]));
    expect(byId.get("2DButtonComponent")?.category).toBe("Input");
    expect(byId.get("2DVerticalBoxComponent")?.category).toBe("Layout");
    expect(byId.get("2DSliderComponent")?.category).toBe("Form Controls");
    expect(byId.get("2DMaskComponent")?.category).toBe("Clip and Repeat");
    expect(byId.get("2DPainterComponent")?.category).toBe("Helpers");
    expect(overlay.some((entry) => entry.category === "Overlay")).toBe(false);
    const twoD = overlay.filter((entry) => entry.id.startsWith("2D") || entry.id === "2DPostProcessingPanelComponent");
    expect(new Set(twoD.map((entry) => entry.description)).size).toBe(twoD.length);
    expect(byId.has("SceneLayerActorSwitcher")).toBe(false);
  });

  it("offers the 2D Named Slot under Layout only on a layer, authored with the Slot Name Content and no size of its own", () => {
    expect(addableComponentsForHost({ overlay: true }).find((entry) => entry.id === "2DNamedSlotComponent")).toMatchObject({ category: "Layout", label: "2D Named Slot" });
    expect(addableComponentsForHost({ overlay: false }).some((entry) => entry.id === "2DNamedSlotComponent")).toBe(false);
    expect(defaultPropertiesFor("2DNamedSlotComponent", "2d", "2d")).toEqual({ slotName: "Content", paddingLeft: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0 });
  });
});

describe("addableProjectItemsForHost", () => {
  const assets = [
    { path: "assets/Pond.water.hasset", header: { guid: "pond", name: "Pond", type: "Water" } },
    { path: "assets/Hero.model.hasset", header: { guid: "hero", name: "Hero", type: "Model" } },
    { path: "assets/Ripple.class.hasset", header: { guid: "ripple", name: "Ripple", type: "Class", parentClass: "WaterLakeComponent" } },
    { path: "assets/Label.class.hasset", header: { guid: "label", name: "Label", type: "Class", parentClass: "2DTextComponent" } },
  ];

  it("leaves out project items a Scene Layer denies: Water assets and subclasses of world-only components", () => {
    const items = projectAddComponentItems(assets);
    expect(addableProjectItemsForHost(items, { overlay: true }).map((item) => item.label)).toEqual(["Hero", "Label"]);
  });

  it("keeps every project item in a Scene", () => {
    const items = projectAddComponentItems(assets);
    expect(addableProjectItemsForHost(items, { overlay: false })).toEqual(items);
  });
});

describe("projectAddComponentItems", () => {
  it("adds an Actor Component Code asset as a bound Code Component and as its own component class, and an Actor one not at all", () => {
    const items = projectAddComponentItems([
      asset({ guid: "spin", name: "Spinner", type: "Code", parentClass: "ActorComponent", path: "assets/Spinner.code.hasset" }),
      asset({ guid: "door", name: "Door", type: "Code", parentClass: "Actor", path: "assets/Door.code.hasset" }),
    ]);
    expect(items).toEqual([
      { id: "asset-spin", classId: "CodeComponent", label: "Spinner", description: "Code Component", category: "Project", properties: { codeGuid: "spin" } },
      { id: "class-Spinner", classId: "Spinner", ancestry: ["Spinner", "ActorComponent", "Object"], label: "Spinner", description: "Actor Component", category: "Project", properties: {} },
    ]);
    expect(ADDABLE_COMPONENT_CLASSES.find((entry) => entry.id === "CodeComponent")).toMatchObject({ label: "Code", category: "Scripting" });
  });

  it("adds a Model whose file carried collision at Use Simple Collision, but not where physics is 2D", () => {
    const items = projectAddComponentItems([
      { path: "assets/Rock.model.hasset", header: { guid: "rock", name: "Rock", type: "Model", payload: { fileCollision: true, simpleColliderCount: 1 } } },
    ]);
    const mode = (options: Parameters<typeof addableProjectItemsForHost>[1]) =>
      addableProjectItemsForHost(items, options).map((item) => item.properties);
    expect(mode({ overlay: false, physicsWorld: "3d" })).toEqual([{ assetGuid: "rock", collisionMode: "simple" }]);
    expect(mode({ overlay: false, physicsWorld: "2d" })).toEqual([{ assetGuid: "rock", collisionMode: "none" }]);
    expect(mode({ overlay: true })).toEqual([{ assetGuid: "rock", collisionMode: "none" }]);
  });

  it("binds a Model asset onto MeshComponent.assetGuid", () => {
    const items = projectAddComponentItems([
      asset({ guid: "hero", name: "Hero", type: "Model" }),
    ]);
    expect(items).toEqual([
      {
        id: "asset-hero",
        classId: "MeshComponent",
        label: "Hero",
        description: "Model",
        category: "Project",
        properties: { assetGuid: "hero" },
      },
    ]);
  });

  it("binds Audio, ParticleSystem, Sprite, Tilemap, AnimationGraph, and BehaviourTree", () => {
    const items = projectAddComponentItems([
      asset({ guid: "beep", name: "Beep", type: "Audio" }),
      asset({ guid: "fx", name: "Fire", type: "ParticleSystem" }),
      asset({ guid: "spr", name: "HeroSprite", type: "Sprite" }),
      asset({ guid: "map", name: "Dungeon", type: "Tilemap" }),
      asset({ guid: "anim", name: "Locomotion", type: "AnimationGraph3D" }),
      asset({ guid: "bt", name: "Guard", type: "BehaviourTree" }),
    ]);
    expect(
      items.map((item) => ({
        id: item.id,
        classId: item.classId,
        properties: item.properties,
      })),
    ).toEqual([
      {
        id: "asset-beep",
        classId: "AudioComponent",
        properties: { audioAssetGuid: "beep" },
      },
      {
        id: "asset-fx",
        classId: "ParticleComponent",
        properties: { particleSystemGuid: "fx" },
      },
      {
        id: "asset-spr",
        classId: "SpriteComponent",
        properties: { assetGuid: "spr" },
      },
      {
        id: "asset-map",
        classId: "TilemapComponent",
        properties: { assetGuid: "map" },
      },
      {
        id: "asset-anim",
        classId: "AnimationGraphComponent",
        properties: { graphGuid: "anim" },
      },
      {
        id: "asset-bt",
        classId: "BehaviourTreeComponent",
        properties: { treeGuid: "bt" },
      },
    ]);
  });

  it("includes user ActorComponent classes and excludes Actor classes", () => {
    const items = projectAddComponentItems([
      asset({
        guid: "health",
        name: "Health",
        type: "Class",
        parentClass: "ActorComponent",
        path: "assets/Health.class.hasset",
      }),
      asset({
        guid: "hero",
        name: "Hero",
        type: "Class",
        parentClass: "Actor",
        path: "assets/Hero.class.hasset",
      }),
      asset({
        guid: "stats",
        name: "Stats",
        type: "Class",
        parentClass: "Object",
        path: "assets/Stats.class.hasset",
      }),
    ]);
    expect(items.map((item) => item.classId)).toEqual(["Health"]);
    expect(items[0]).toMatchObject({
      id: "class-Health",
      label: "Health",
      description: "Actor Component",
      category: "Project",
    });
  });

  it("includes a nested ActorComponent subclass and skips engine-locked ids", () => {
    const items = projectAddComponentItems([
      asset({
        guid: "base",
        name: "Health",
        type: "Class",
        parentClass: "ActorComponent",
        path: "assets/Health.class.hasset",
      }),
      asset({
        guid: "child",
        name: "RegenHealth",
        type: "Class",
        parentClass: "Health",
        path: "assets/RegenHealth.class.hasset",
      }),
    ]);
    expect(items.map((item) => item.classId).sort()).toEqual([
      "Health",
      "RegenHealth",
    ]);
  });

  it("omits textures and classes whose ancestry is a hidden engine component", () => {
    const items = projectAddComponentItems([
      asset({ guid: "tex", name: "Grass", type: "Texture" }),
      asset({
        guid: "nav",
        name: "RoomNav",
        type: "Class",
        parentClass: "NavMeshComponent",
        path: "assets/RoomNav.class.hasset",
      }),
    ]);
    expect(items.map((item) => item.classId)).toEqual([]);
  });
});

describe("prefabComponentLabel", () => {
  it("appends the bound asset name when a guid property is set", () => {
    expect(
      prefabComponentLabel(
        { classId: "MeshComponent", properties: { assetGuid: "hero" } },
        (guid) => (guid === "hero" ? "Hero" : undefined),
      ),
    ).toBe("Mesh (Hero)");
  });

  it("follows a custom name with the type label in place of the asset detail", () => {
    expect(
      prefabComponentLabel(
        { classId: "MeshComponent", name: "MyCustomNamedComponent", properties: { assetGuid: "hero" } },
        (guid) => (guid === "hero" ? "mannequin" : undefined),
      ),
    ).toBe("MyCustomNamedComponent (Mesh)");
    expect(prefabComponentLabel({ classId: "2DRichTextComponent", name: "Title" })).toBe("Title (2D Rich Text)");
  });

  it("shows only the type label for a name equal to it, and keeps the bare name renamable", () => {
    expect(prefabComponentLabel({ classId: "2DRichTextComponent", name: "2D Rich Text" })).toBe("2D Rich Text");
    expect(prefabComponentLabelParts({ classId: "2DRichTextComponent", name: " Title " })).toEqual({
      name: "Title",
      detail: "(2D Rich Text)",
    });
  });
});

describe("componentScriptName", () => {
  const assetLabel = (guid: string) => (guid === "hero" ? "mannequin" : undefined);
  it("is a renamed component's bare name and an unnamed one's label", () => {
    expect(componentScriptName({ classId: "MeshComponent", name: " Head ", properties: { assetGuid: "hero" } }, assetLabel)).toBe("Head");
    expect(componentScriptName({ classId: "MeshComponent", properties: { assetGuid: "hero" } }, assetLabel)).toBe("Mesh (mannequin)");
    expect(componentScriptName({ classId: "MeshComponent", name: "Mesh", properties: { assetGuid: "hero" } }, assetLabel)).toBe("Mesh (mannequin)");
    expect(componentScriptName({ classId: "2DRichTextComponent", name: "Title" })).toBe("Title");
  });
});

describe("renamedComponentName", () => {
  it("stores a custom name and clears one that matches the class label", () => {
    expect(renamedComponentName("MeshComponent", " Body ")).toBe("Body");
    expect(renamedComponentName("MeshComponent", "Mesh")).toBeUndefined();
  });
});

describe("physicsWorldFromOpenDocuments", () => {
  it("reads 2d from an open scene and otherwise defaults to 3d", () => {
    expect(physicsWorldFromOpenDocuments([])).toBe("3d");
    expect(
      physicsWorldFromOpenDocuments([
        {
          ref: { kind: "scene" },
          content: { settings: { physicsWorld: "2d" } },
        },
      ]),
    ).toBe("2d");
  });

  it("reads an open Scene before a Scene Layer and uses the layer only alone", () => {
    const layer = { ref: { kind: "scene-layer" }, content: { settings: {} } };
    const scene3d = { ref: { kind: "scene" }, content: { settings: { physicsWorld: "3d" } } };
    expect(physicsWorldFromOpenDocuments([layer, scene3d])).toBe("3d");
    expect(physicsWorldFromOpenDocuments([layer])).toBe("2d");
  });
});
