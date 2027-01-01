import { AssetRegistry, projectContentRoot, simpleCollidersForMeshKind } from "@haptic/assets";
import { boxMesh, sceneGlb } from "@haptic/assets/test-support/collision-glb";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { describe, expect, it } from "vitest";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  DEFAULT_SCENE_SUN_ACTOR_ID,
  defaultActorClass,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import { resolveTypeVisual } from "@haptic/editor-kit";
import {
  ENGINE_PLACE_ACTORS,
  SCENE_PLACE_COLUMNS,
  uiElementForPlaceItem,
  duplicateSceneActor,
  duplicateSceneActors,
  placeActorsForHost,
  prefabComponentsForGuid,
  prefabComponentsResolver,
  projectPlaceActors,
  spawnPlacedActor,
  visualForPlaceActor,
  type PlaceActorItem,
} from "./place-actors";

const ORIGIN: [number, number, number] = [0, 0, 0];

it("places a Directional Light as a sun, high and shadowed, and a Point Light as a lamp", () => {
  const scene = createDefaultScene();
  const place = (id: string) => spawnPlacedActor(scene, ENGINE_PLACE_ACTORS.find((item) => item.id === id)!, id, [100, 200, 300]);
  const sun = place("light-directional"), lamp = place("light-point");
  const seeded = scene.actors.find((actor) => actor.id === DEFAULT_SCENE_SUN_ACTOR_ID)!;
  expect(sun.transform).toMatchObject({ position: [100, 200, 300], rotation: seeded.transform.rotation });
  const { intensity, color, castShadows } = seeded.components[0]!.properties;
  expect(sun.components[0]!.properties).toMatchObject({ lightKind: "directional", intensity, color, castShadows });
  expect(lamp.transform.rotation).toEqual([0, 0, 0, 1]);
  expect(lamp.components[0]!.properties).toMatchObject({ lightKind: "point", intensity: 1, castShadows: false });
});

it("places a Sprite directly or from a project Sprite asset", () => {
  const scene = createDefaultScene();
  const entry = ENGINE_PLACE_ACTORS.find((item) => item.id === "sprite")!;
  const actor = spawnPlacedActor(scene, entry, "sprite-actor", [2, 3, 0]);
  expect(actor.transform.position).toEqual([2, 3, 0]);
  expect(actor.components).toEqual([expect.objectContaining({ classId: "SpriteComponent" })]);
  const [asset] = projectPlaceActors([{ header: { type: "Sprite", guid: "hero-sprite", name: "Hero" } }]);
  expect(spawnPlacedActor(scene, asset!, "hero", ORIGIN).components[0]).toMatchObject({
    classId: "SpriteComponent", properties: { assetGuid: "hero-sprite" },
  });
});


it("leaves Scene assets to the Scene Streaming actor instead of listing them", () => {
  const scenes = [{ header: { guid: "cave", name: "Cave", type: "Scene" } }];
  expect(projectPlaceActors(scenes)).toEqual([]);
  expect(projectPlaceActors(scenes, undefined, { overlay: true })).toEqual([]);
  expect(placeActorsForHost({ overlay: false }).some((item) => item.kind.type === "scene-streaming")).toBe(true);
  expect(placeActorsForHost({ overlay: true }).some((item) => item.kind.type === "scene-streaming")).toBe(false);
});

it("places an unassigned streaming actor with an explicit empty-scene marker", () => {
  const entry = ENGINE_PLACE_ACTORS.find((item) => item.kind.type === "scene-streaming")!;
  const actor = spawnPlacedActor(createDefaultScene(), entry, "stream", ORIGIN);
  expect(actor.components[0]?.properties).toMatchObject({ sceneGuid: "", sceneName: "", autoLoad: false });
  expect(actor.components[1]?.properties.text).toBe("Unassigned Scene");
});

it("places a typed capture actor with an optional actor filter and no main-camera component", () => {
  const entry = ENGINE_PLACE_ACTORS.find((item) => item.id === "render-target-capture")!;
  const actor = spawnPlacedActor(createDefaultScene(), entry, "capture", ORIGIN);
  expect(actor.classId).toBe("RenderTargetCapture");
  expect(actor.components).toEqual([expect.objectContaining({ classId: "RenderTargetCaptureComponent", properties: expect.objectContaining({ captureOnlyActors: false, actorIds: [], renderTargetGuid: null }) })]);
  expect(placeActorsForHost({ overlay: true }).some((item) => item.id === entry.id)).toBe(false);
});

it("places a fog volume at the requested position and keeps it out of SceneLayers", () => {
  const entry = placeActorsForHost({ overlay: false }).find((item) => item.id === "fog-volume")!;
  const actor = spawnPlacedActor(createDefaultScene(), entry, "fog", [3, 4, 5]);
  expect(actor.transform.position).toEqual([3, 4, 5]);
  expect(actor.components).toEqual([expect.objectContaining({
    classId: "FogVolumeComponent",
    properties: { enabled: true, shape: "box", size: [1000, 1000, 1000], density: 0.001, edgeFalloff: 0.2 },
  })]);
  expect(placeActorsForHost({ overlay: true }).some((item) => item.id === "fog-volume")).toBe(false);
});

it("places a Global Water Volume with usable water defaults", () => {
  const entry = ENGINE_PLACE_ACTORS.find((item) => item.id === "water-global")!;
  const actor = spawnPlacedActor(createDefaultScene(), entry, "global-water", [0, 5, 0]);
  expect(actor.components).toEqual([expect.objectContaining({ classId: "GlobalWaterVolumeComponent", properties: expect.objectContaining({ kind: "global", enabled: true, waveScale: 1, depth: 100000 }) })]);
});

it("places a cable ready to simulate and hides it from overlay placement", () => {
  const entry = placeActorsForHost({ overlay: false }).find((item) => item.id === "cable")!;
  const actor = spawnPlacedActor(createDefaultScene(), entry, "hanging-cable", [0, 5, 0]);
  expect(actor.transform.position).toEqual([0, 5, 0]);
  expect(actor.components).toEqual([expect.objectContaining({
    classId: "CableComponent",
    properties: expect.objectContaining({ cableLength: 400, endPosition: [300, 0, 0], attachStart: true, attachEnd: true, enableCollision: false }),
  })]);
  expect(placeActorsForHost({ overlay: true }).some((item) => item.id === "cable")).toBe(false);
});

it("duplicates cable attachments within the copied actor or selection and retains external targets", () => {
  const owner = createActor("owner", "Cable Assembly", { components: [
    { id: "local-hook", classId: "ActorComponent", properties: {} },
    { id: "local-cable", classId: "CableComponent", properties: { targetActorId: null, targetComponentId: "local-hook" } },
    { id: "remote-cable", classId: "CableComponent", properties: { targetActorId: "remote", targetComponentId: "remote-hook" } },
  ] });
  const target = createActor("remote", "Remote Hook", { components: [{ id: "remote-hook", classId: "ActorComponent", properties: {} }] });
  const scene = { ...createDefaultScene(), actors: [owner, target] };
  const single = duplicateSceneActor(scene, owner);
  expect(single.components[1]!.properties).toMatchObject({ targetActorId: null, targetComponentId: single.components[0]!.id });
  expect(single.components[2]!.properties).toMatchObject({ targetActorId: "remote", targetComponentId: "remote-hook" });
  const [ownerCopy, targetCopy] = duplicateSceneActors(scene, [owner.id, target.id]);
  expect(ownerCopy!.components[2]!.properties).toMatchObject({ targetActorId: targetCopy!.id, targetComponentId: targetCopy!.components[0]!.id });
  expect(owner.components[1]!.properties.targetComponentId).toBe("local-hook");
});

it("duplicates an actor with its Movement naming the copy's own Collider, and an inherited Collider by its Class id", () => {
  const capsule = { shape: { kind: "capsule", radius: 50, halfHeight: 85 } };
  const owner = createActor("owner", "Runner", { components: [
    { id: "capsule", classId: "ColliderComponent", properties: capsule },
    { id: "motor", classId: "MovementComponent", properties: { colliderComponentId: "capsule" } },
  ] });
  const instance = createActor("instance", "Placed Runner", { components: [
    { id: "instance-capsule", sourceId: "class-capsule", classId: "ColliderComponent", properties: capsule },
    { id: "instance-motor", sourceId: "class-motor", classId: "MovementComponent", properties: { colliderComponentId: "class-capsule" } },
  ] });
  const scene = { ...createDefaultScene(), actors: [owner, instance] };
  const copy = duplicateSceneActor(scene, owner);
  expect(copy.components[0]!.id).not.toBe("capsule");
  expect(copy.components[1]!.properties.colliderComponentId).toBe(copy.components[0]!.id);
  expect(duplicateSceneActor(scene, instance).components[1]!.properties.colliderComponentId).toBe("class-capsule");
});

it("places a Water Removal Volume that cuts a 4 m box by default", () => {
  const entry = ENGINE_PLACE_ACTORS.find((item) => item.id === "water-removal")!;
  const actor = spawnPlacedActor(createDefaultScene(), entry, "cut", ORIGIN);
  expect(actor.components).toEqual([expect.objectContaining({ classId: "WaterRemovalVolumeComponent", properties: { enabled: true, shape: "box", width: 400, height: 400, length: 400 } })]);
});

it("places a Water asset as a lake that already references the selected asset", () => {
  const [water] = projectPlaceActors([{ path: "assets/Lagoon.water.hasset", header: { guid: "lagoon", name: "Lagoon", type: "Water" } }]);
  expect(water).toBeDefined();
  const actor = spawnPlacedActor(createDefaultScene(), water!, "lake", ORIGIN);
  expect(actor.components).toEqual([expect.objectContaining({ classId: "WaterLakeComponent", properties: expect.objectContaining({ assetGuid: "lagoon", depth: 500 }) })]);
});

describe("camera names", () => {
  it("keeps repeated placement and duplication distinguishable", () => {
    const scene = createDefaultScene();
    scene.actors = [];
    const camera = ENGINE_PLACE_ACTORS.find((item) => item.id === "camera")!;
    for (let index = 1; index <= 3; index += 1) {
      scene.actors.push(spawnPlacedActor(scene, camera, `cam-${index}`, ORIGIN));
    }
    expect(scene.actors.map((actor) => actor.name)).toEqual([
      "Camera", "Camera 2", "Camera 3",
    ]);
    const source = scene.actors[0]!;
    scene.actors.push(duplicateSceneActor(scene, source));
    scene.actors.push(duplicateSceneActor(scene, source));
    scene.actors.push(duplicateSceneActor(scene, scene.actors[3]!));
    scene.actors.push(duplicateSceneActor(scene, scene.actors[4]!));
    expect(scene.actors.slice(3).map((actor) => actor.name)).toEqual([
      "Camera Copy", "Camera Copy 2", "Camera Copy 3", "Camera Copy 4",
    ]);
    expect(source.name).toBe("Camera");
  });

  it("numbers the copies of a duplicated group apart, reading the rest of the Scene once for all of them", () => {
    let reads = 0;
    const bystander = createActor("bystander", "Crate Copy 2");
    Object.defineProperty(bystander, "name", { enumerable: true, get: () => { reads += 1; return "Crate Copy 2"; } });
    const crates = Array.from({ length: 30 }, (_, index) => createActor(`crate-${index}`, "Crate"));
    const scene = { ...createDefaultScene(), actors: [bystander, ...crates] };
    const names = duplicateSceneActors(scene, crates.map((actor) => actor.id)).map((actor) => actor.name);
    expect(names.slice(0, 3)).toEqual(["Crate Copy", "Crate Copy 3", "Crate Copy 4"]);
    expect(new Set(names).size).toBe(crates.length);
    expect(reads).toBeLessThanOrEqual(3);
  });
});

describe("ENGINE_PLACE_ACTORS", () => {
  it("hides Camera Lights and Skybox on overlay Place Actors and stamps SceneLayerActor", () => {
    const overlay = placeActorsForHost({ overlay: true });
    expect(overlay.some((entry) => entry.kind.type === "camera")).toBe(false);
    expect(overlay.some((entry) => entry.kind.type === "light")).toBe(false);
    expect(overlay.some((entry) => entry.kind.type === "hemispheric-fill")).toBe(
      false,
    );
    expect(overlay.some((entry) => entry.kind.type === "skybox")).toBe(false);
    expect(overlay.some((entry) => entry.kind.type === "shape")).toBe(true);
    const actor = spawnPlacedActor(
      createDefaultScene(),
      overlay.find((entry) => entry.id === "shape-box")!,
      "actor-box",
      ORIGIN,
      { overlay: true },
    );
    expect(actor.classId).toBe("SceneLayerActor");
    const world = placeActorsForHost({ overlay: false });
    expect(world.some((entry) => entry.kind.type === "camera")).toBe(true);
    expect(world.some((entry) => entry.id === "2d-button")).toBe(false);
  });

  it("stamps overlay 2D Place Actors as SceneLayerActors with the matching component", () => {
    const overlay = placeActorsForHost({ overlay: true });
    const expected: Array<[string, string]> = [
      ["2d-scroll-box", "2DScrollBoxComponent"],
      ["2d-vertical-box", "2DVerticalBoxComponent"],
      ["2d-horizontal-box", "2DHorizontalBoxComponent"],
      ["2d-overlay-box", "2DOverlayBoxComponent"],
      ["2d-spacer", "2DSpacerComponent"],
      ["2d-virtualized-list", "2DVirtualizedListComponent"],
      ["2d-virtualized-grid", "2DVirtualizedGridComponent"],
      ["2d-mask-panel", "2DMaskPanelComponent"],
      ["2d-mask", "2DMaskComponent"],
      ["2d-safe-area", "2DSafeAreaComponent"],
      ["2d-size-box", "2DSizeBoxComponent"],
      ["2d-scale-box", "2DScaleBoxComponent"],
      ["2d-wrap-box", "2DWrapBoxComponent"],
      ["2d-uniform-grid", "2DUniformGridComponent"],
      ["2d-grid-panel", "2DGridPanelComponent"],
      ["2d-slider", "2DSliderComponent"],
      ["2d-range-slider", "2DRangeSliderComponent"],
      ["2d-checkbox", "2DCheckboxComponent"],
      ["2d-radio-button", "2DRadioButtonComponent"],
      ["2d-toggle", "2DToggleComponent"],
      ["2d-text-input", "2DTextInputComponent"],
      ["2d-numeric-input", "2DNumericInputComponent"],
      ["2d-dropdown", "2DDropdownComponent"],
      ["2d-progress-bar", "2DProgressBarComponent"],
      ["2d-joystick", "2DJoystickComponent"],
      ["2d-painter", "2DPainterComponent"],
      ["2d-texture", "2DTextureComponent"],
      ["2d-material", "2DMaterialComponent"],
      ["2d-background-blur", "2DBackgroundBlurComponent"],
      ["2d-button", "2DButtonComponent"],
      ["2d-focus-target", "2DFocusTargetComponent"],
      ["2d-panel", "2DPanelComponent"],
      ["post-processing-panel", "2DPostProcessingPanelComponent"],
      ["2d-text", "2DTextComponent"],
      ["2d-rich-text", "2DRichTextComponent"],
    ];
    for (const [id, classId] of expected) {
      expect(placeActorsForHost({ overlay: false }).some((entry) => entry.id === id)).toBe(false);
      const item = overlay.find((entry) => entry.id === id);
      expect(item?.title).toBeTruthy();
      const actor = spawnPlacedActor(
        createDefaultScene(),
        item!,
        `actor-${id}`,
        [7, 8, 9],
        { overlay: true },
      );
      // The element's default actor class, named after its component (`2DTextComponent` → `2DTextActor`).
      expect(actor.classId).toBe(classId.replace(/Component$/, "Actor"));
      expect(actor.components.map((component) => component.classId)).toEqual([
        classId,
      ]);
      expect(actor.transform.position).toEqual([7, 8, 9]);
      if (classId === "2DTextComponent" || classId === "2DRichTextComponent") {
        // A placed text is the size of its letters and wraps at the width its parent gives it.
        expect(actor.components[0]?.properties).toMatchObject({ wrapWidth: 0, wrapHeight: 0, autoWrap: true });
      }
      // A placed 2D Button or 2D Panel sizes itself to what it holds; other visuals keep their own size.
      expect(actor.components[0]?.properties.layoutContainer).toEqual(classId === "2DButtonComponent" || classId === "2DPanelComponent" ? { sizeToContent: true } : undefined);
    }
  });

  it("shows a Class with the icon the Content Browser gives it, by its engine base", () => {
    const base = { path: "assets/Hero.class.hasset", header: { guid: "hero", name: "Hero", type: "Class", parentClass: "Actor" } };
    const derived = { path: "assets/Boss.class.hasset", header: { guid: "boss", name: "Boss", type: "Class", parentClass: "Hero" } };
    const icons = projectPlaceActors([base, derived]).map((item) => visualForPlaceActor(item).icon);
    expect(icons).toEqual([resolveTypeVisual({ classId: "Actor" }).icon, resolveTypeVisual({ classId: "Actor" }).icon]);
  });

  it("strips Camera Light and Skybox when placing an overlay Class prefab", () => {
    const item: PlaceActorItem = {
      id: "asset-hud",
      title: "Hud",
      category: "Project",
      kind: {
        type: "asset",
        name: "Hud",
        guid: "hud",
        assetType: "Class",
        classId: "HudBanner",
        components: [
          { id: "sprite", classId: "SpriteComponent", properties: {} },
          { id: "cam", classId: "CameraComponent", properties: {} },
          { id: "light", classId: "LightComponent", properties: {} },
          { id: "fill", classId: "HemisphericFillLightComponent", properties: {} },
          { id: "sky", classId: "SkyboxComponent", properties: {} },
        ],
      },
    };
    const actor = spawnPlacedActor(
      createDefaultScene(),
      item,
      "actor-hud",
      ORIGIN,
      { overlay: true },
    );
    expect(actor.classId).toBe("HudBanner");
    expect(actor.components.map((component) => component.classId)).toEqual([
      "SpriteComponent",
    ]);
  });

  it("gives each shape and light kind its own icon while the base kinds keep their component's", () => {
    const iconKey = (id: string) => visualForPlaceActor(ENGINE_PLACE_ACTORS.find((entry) => entry.id === id)!).iconKey;
    expect(
      ["shape-box", "shape-sphere", "shape-cylinder", "shape-plane", "shape-ground", "light-point", "light-directional", "light-spot", "light-2d-point", "light-2d-global"].map(iconKey),
    ).toEqual(["MeshComponent", "Sphere", "Cylinder", "Plane", "Ground", "LightComponent", "DirectionalLight", "SpotLight", "Light2DComponent", "GlobalLight2D"]);
    // The override swaps only the icon: the family colour stays the component's.
    const mesh = resolveTypeVisual({ classId: "MeshComponent", family: "class" });
    const sphere = visualForPlaceActor(ENGINE_PLACE_ACTORS.find((entry) => entry.id === "shape-sphere")!);
    expect(sphere.colorVar).toBe(mesh.colorVar);
    expect(sphere.icon).not.toBe(mesh.icon);
  });

  it("places an Audio actor with an AudioComponent", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "audio")!;
    expect(item.category).toBe("Basic");
    expect(visualForPlaceActor(item).iconKey).toBe("AudioComponent");
    const actor = spawnPlacedActor(createDefaultScene(), item, "actor-audio", ORIGIN);
    expect(actor.name).toBe("Audio");
    expect(actor.components[0]?.classId).toBe("AudioComponent");
    expect(actor.components[0]?.properties).toEqual({
      audioAssetGuid: null,
      playOnStart: true,
      loop: false,
      volume: 1,
    });
  });

  it.each([
    { overlay: false, actorClass: "TilemapActor" },
    { overlay: true, actorClass: "SceneLayerActor" },
  ])("places a Tilemap actor in $actorClass hosts", ({ overlay, actorClass }) => {
    const item = placeActorsForHost({ overlay }).find(
      (entry) => entry.id === "tilemap",
    );
    expect(item).toBeDefined();
    expect(visualForPlaceActor(item!).iconKey).toBe("TilemapComponent");
    const actor = spawnPlacedActor(
      createDefaultScene(),
      item!,
      "actor-tilemap",
      [3, -2, 1],
      { overlay },
    );
    expect(actor).toMatchObject({
      name: "Tilemap",
      classId: actorClass,
      transform: { position: [3, -2, 1] },
      components: [
        {
          classId: "TilemapComponent",
          properties: { assetGuid: null, sortingLayer: "Default", orderInLayer: 0 },
        },
      ],
    });
  });

  it("places a Particle actor with a ParticleComponent", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "particle")!;
    expect(item.category).toBe("Basic");
    expect(visualForPlaceActor(item).iconKey).toBe("ParticleComponent");
    const actor = spawnPlacedActor(
      createDefaultScene(),
      item,
      "actor-particle",
      ORIGIN,
    );
    expect(actor.name).toBe("Particle");
    expect(actor.components[0]?.classId).toBe("ParticleComponent");
    expect(actor.components[0]?.properties).toEqual({
      particleSystemGuid: null,
      playOnStart: true,
      sortingLayer: "Default",
      orderInLayer: 0,
      retrigger: "overlap",
      parameterOverrides: {},
    });
  });
});

describe("default actor classes", () => {
  /**
   * Place Actors items that make no default actor: each with the reason. Every other engine item and 2D element
   * must place its primary component's default actor class, so a new default actor cannot ship without wrappers.
   */
  const WITHOUT_DEFAULT_ACTOR_CLASS: Readonly<Record<string, string>> = {
    empty: "no component",
    "scene-layer-switcher": "its own engine class, which is not a component host",
  };
  const items = [...placeActorsForHost({ overlay: false }), ...placeActorsForHost({ overlay: true })];

  it("places every engine item and 2D element as its primary component's default actor class", () => {
    for (const item of items) {
      const overlay = item.kind.type === "overlay-2d" || item.kind.type === "scene-layer-switcher";
      const actor = spawnPlacedActor(createDefaultScene(), item, "actor-x", ORIGIN, { overlay });
      if (Object.hasOwn(WITHOUT_DEFAULT_ACTOR_CLASS, item.id)) {
        expect(defaultActorClass(actor.classId), item.id).toBeUndefined();
        continue;
      }
      const row = defaultActorClass(actor.classId);
      expect(row, `${item.id} placed a ${actor.classId}`).toBeDefined();
      expect(actor.components.map((component) => component.classId), item.id).toContain(row!.componentClassId);
      expect(row!.parent, item.id).toBe(overlay ? "SceneLayerActor" : "Actor");
    }
    // An exclusion for an item that no longer exists is stale.
    expect(Object.keys(WITHOUT_DEFAULT_ACTOR_CLASS).filter((id) => !items.some((item) => item.id === id))).toEqual([]);
  });

  it("types literal kinds by their component", () => {
    const place = (id: string, overlay = false) =>
      spawnPlacedActor(createDefaultScene(), items.find((item) => item.id === id)!, "actor-x", ORIGIN, { overlay }).classId;
    expect(place("shape-box")).toBe("MeshActor");
    expect(place("shape-ground")).toBe("MeshActor");
    expect(place("light-spot")).toBe("LightActor");
    expect(place("camera")).toBe("CameraActor");
    expect(place("water-lake")).toBe("WaterLakeActor");
    expect(place("render-target-capture")).toBe("RenderTargetCapture");
    expect(place("scene-streaming")).toBe("SceneStreamingActor");
    expect(place("2d-text", true)).toBe("2DTextActor");
    // A world kind on a Scene Layer stays a plain Scene Layer Actor: a layer holds only that lineage.
    expect(place("shape-box", true)).toBe("SceneLayerActor");
    expect(place("text3d", true)).toBe("SceneLayerActor");
  });

  it("types Content Browser drops by their component, and keeps Prefab instances plain", () => {
    const drop = (type: string, overlay = false) => {
      const item = projectPlaceActors([{ header: { guid: `g-${type}`, name: type, type } }], () => [], { overlay })[0]!;
      return spawnPlacedActor(createDefaultScene(), item, "actor-x", ORIGIN, { overlay }).classId;
    };
    expect(drop("Model")).toBe("MeshActor");
    expect(drop("Audio")).toBe("AudioActor");
    expect(drop("ParticleSystem")).toBe("ParticleActor");
    expect(drop("Water")).toBe("WaterLakeActor");
    expect(drop("Sprite")).toBe("SpriteActor");
    expect(drop("Tilemap")).toBe("TilemapActor");
    expect(drop("Sprite", true)).toBe("SceneLayerActor");
    expect(drop("Prefab")).toBe("Actor");
  });

  it("keeps a duplicate's class", () => {
    const scene = createDefaultScene();
    const lamp = spawnPlacedActor(scene, items.find((item) => item.id === "light-point")!, "actor-lamp", ORIGIN);
    expect(duplicateSceneActor({ ...scene, actors: [...scene.actors, lamp] }, lamp).classId).toBe("LightActor");
  });
});

describe("spawnPlacedActor", () => {
  const scene = createDefaultScene();

  it("spawns a mesh primitive", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "shape-sphere")!;
    const actor = spawnPlacedActor(scene, item, "actor-1", ORIGIN);
    expect(actor.name).toBe("Sphere");
    expect(spawnPlacedActor({ ...scene, actors: [actor] }, item, "actor-2", ORIGIN).name).toBe("Sphere 2");
    expect(actor.components[0]?.classId).toBe("MeshComponent");
    expect(actor.components[0]?.properties.meshKind).toBe("sphere");
  });

  it("seats a 3D Ground on the floor at the view-center X/Z", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "shape-ground")!;
    const actor = spawnPlacedActor(scene, item, "actor-1", [3, 0.93, -2]);
    expect(actor.transform.position).toEqual([3, 0, -2]);
    const box = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "shape-box")!;
    expect(spawnPlacedActor(scene, box, "actor-2", [3, 0.93, -2]).transform.position).toEqual([3, 0.93, -2]);
  });

  it("spawns a light actor", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "light-point")!;
    const actor = spawnPlacedActor(scene, item, "actor-2", ORIGIN);
    expect(actor.components[0]?.classId).toBe("LightComponent");
    expect(actor.components[0]?.properties.lightKind).toBe("point");
    expect(actor.components[0]?.properties.range).toBe(1000);
  });

  it("spawns a hemispheric fill actor", () => {
    const item = ENGINE_PLACE_ACTORS.find(
      (entry) => entry.id === "light-hemispheric-fill",
    )!;
    expect(item.title).toBe("Hemispheric Fill");
    expect(visualForPlaceActor(item).iconKey).toBe("HemisphericFillLightComponent");
    const actor = spawnPlacedActor(scene, item, "actor-fill", ORIGIN);
    expect(actor.components[0]?.classId).toBe("HemisphericFillLightComponent");
    expect(actor.components[0]?.properties.intensity).toBe(0.9);
    expect(actor.components[0]?.properties.groundColor).toEqual([0, 0, 0]);
  });

  it("spawns a locked Skybox actor with a SkyboxComponent", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "skybox")!;
    expect(item.category).toBe("Environment");
    expect(visualForPlaceActor(item).iconKey).toBe("SkyboxComponent");
    const actor = spawnPlacedActor(createDefaultScene(), item, "actor-sky", ORIGIN);
    expect(actor.name).toBe("Skybox 2");
    expect(actor.locked).toBe(true);
    expect(actor.components[0]?.classId).toBe("SkyboxComponent");
    expect(actor.components[0]?.properties.size).toBe(100000);
  });

  it("spawns an unlocked 3D Text actor with a Text3DComponent", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "text3d")!;
    expect(item.category).toBe("Basic");
    expect(visualForPlaceActor(item).iconKey).toBe("Text3DComponent");
    const actor = spawnPlacedActor(createDefaultScene(), item, "actor-text", ORIGIN);
    expect(actor.name).toBe("3D Text");
    expect(actor.locked).toBeFalsy();
    expect(actor.components[0]?.classId).toBe("Text3DComponent");
    expect(actor.components[0]?.properties.text).toBe("Text");
  });

  it("spawns a NavMesh actor with Recast settings", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "navmesh")!;
    const actor = spawnPlacedActor(scene, item, "actor-nav", ORIGIN);
    expect(actor.name).toBe("NavMesh");
    expect(actor.components[0]?.classId).toBe("NavMeshComponent");
    expect(actor.components[0]?.properties.cellSize).toBe(20);
    expect(actor.components[0]?.properties.tiled).toBe(false);
    expect(actor.components[0]?.properties.supportDynamicObstacles).toBe(false);
    expect(actor.components[0]?.properties.autoBakeOnSave).toBe(false);
  });

  it.each([
    ["3d", "3d", "xz"], ["2d", "3d", "xz"], ["2d", "2d", "xy"], ["3d", "2d", "xy"],
  ] as const)("presets a NavMesh's Plane from the Physics World, not the Viewport (%s Viewport, %s physics)", (viewportMode, physicsWorld, plane) => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "navmesh")!;
    const base = createDefaultScene(viewportMode);
    const actor = spawnPlacedActor({ ...base, settings: { ...base.settings, physicsWorld } }, item, "actor-nav", ORIGIN);
    expect(actor.components[0]?.properties.plane).toBe(plane);
  });

  it("spawns a NavMesh blocker with static unwalkable defaults", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "navmesh-blocker")!;
    const actor = spawnPlacedActor(scene, item, "actor-block", ORIGIN);
    expect(actor.name).toBe("NavMesh Blocker");
    expect(actor.components[0]?.classId).toBe("NavMeshBlockerComponent");
    expect(actor.components[0]?.properties.dynamic).toBe(false);
    expect(actor.components[0]?.properties.kind).toBe("box");
    expect(actor.components[0]?.properties.area).toBe("unwalkable");
  });

  it("spawns a Blocking Volume under Physics", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "blocking-volume")!;
    expect(item.category).toBe("Gameplay");
    expect(visualForPlaceActor(item).iconKey).toBe("BlockingVolumeComponent");
    const actor = spawnPlacedActor(scene, item, "actor-wall", ORIGIN);
    expect(actor.name).toBe("Blocking Volume");
    expect(actor.components[0]?.classId).toBe("BlockingVolumeComponent");
  });

  it("spawns a camera with explicit projection defaults", () => {
    const item = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "camera")!;
    const actor = spawnPlacedActor(scene, item, "actor-cam", ORIGIN);
    expect(actor.components[0]?.classId).toBe("CameraComponent");
    expect(actor.components[0]?.properties.projectionMode).toBe("perspective");
    expect(actor.components[0]?.properties.nearClip).toBe(10);
    expect(actor.components[0]?.properties.farClip).toBe(100000);
  });

  it("spawns an empty actor", () => {
    const item: PlaceActorItem = ENGINE_PLACE_ACTORS.find(
      (entry) => entry.id === "empty",
    )!;
    const actor = spawnPlacedActor(scene, item, "actor-3", ORIGIN);
    expect(actor.components).toEqual([]);
  });

  it("spawns a Class asset with the authored prefab components and classId", () => {
    const item: PlaceActorItem = {
      id: "asset-hero",
      title: "Hero",
      category: "Project",
      kind: {
        type: "asset",
        name: "Hero",
        guid: "hero-guid",
        assetType: "Class",
        classId: "Hero",
        components: [
          {
            id: "sprite",
            classId: "SpriteComponent",
            properties: { assetGuid: "sprite-1" },
          },
        ],
      },
    };
    const actor = spawnPlacedActor(scene, item, "actor-9", ORIGIN);
    expect(actor.classId).toBe("Hero");
    expect(actor.components).toEqual([
      {
        id: "actor-9-SpriteComponent-1",
        classId: "SpriteComponent",
        properties: { assetGuid: "sprite-1" },
        parentId: null,
        sourceId: "sprite",
        transform: {
          position: [0, 0, 0],
          rotation: [0, 0, 0, 1],
          scale: [1, 1, 1],
        },
      },
    ]);
  });

  it.each([
    { host: "3D scene", scene: createDefaultScene("3d"), overlay: false, meshKinds: [] },
    { host: "2D scene", scene: createDefaultScene("2d"), overlay: false, meshKinds: [] },
    { host: "Scene Layer", scene: createDefaultScene("3d"), overlay: true, meshKinds: [] },
  ])("places a Class with no authored components with none in a $host, as its Class shows and Play spawns", ({ scene: target, overlay, meshKinds }) => {
    const assets = [{
      path: "assets/Empty.class.hasset",
      header: { guid: "empty-guid", name: "Empty", type: "Class", parentClass: overlay ? "SceneLayerActor" : "Actor" },
    }];
    const [item] = projectPlaceActors(
      assets,
      (guid) => prefabComponentsForGuid(guid, { assets, graphForPath: () => ({}) }),
      { overlay },
    );
    expect(item?.kind).toMatchObject({ type: "asset", classId: "Empty" });
    const actor = spawnPlacedActor(target, item!, "actor-empty", ORIGIN, { overlay });
    expect(actor.classId).toBe("Empty");
    expect(actor.components.map((component) => component.properties.meshKind)).toEqual(meshKinds);
  });

  it("places a Class's copy with its Root Scale, inherited from its parent, baked into the top-level rows", () => {
    const assets = [
      { path: "assets/Crate.class.hasset", header: { guid: "crate-guid", name: "Crate", type: "Class", parentClass: "Actor" } },
      { path: "assets/Big Crate.class.hasset", header: { guid: "big-guid", name: "Big Crate", type: "Class", parentClass: "Crate" } },
    ];
    const graphs: Record<string, { components?: SerializedComponent[]; actorDefaults?: { rootScale?: [number, number, number] } }> = {
      "assets/Crate.class.hasset": { components: [{ ...createMeshComponent("prefab-mesh", "box"), transform: { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] } }], actorDefaults: { rootScale: [2, 2, 2] } },
      "assets/Big Crate.class.hasset": {},
    };
    const items = projectPlaceActors(assets, (guid) => prefabComponentsForGuid(guid, { assets, graphForPath: (path) => graphs[path] }));
    const big = items.find((item) => item.kind.type === "asset" && item.kind.guid === "big-guid")!;
    const actor = spawnPlacedActor(createDefaultScene("3d"), big, "actor-big", ORIGIN);
    expect(actor.components[0]!.transform).toEqual({ position: [0, 2, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] });
    // The actor's own transform is untouched.
    expect(actor.transform.scale).toEqual([1, 1, 1]);
  });

  it("keeps an authored empty component list empty in a 3D scene", () => {
    const assets = [{ path: "assets/Marker.class.hasset", header: { guid: "marker-guid", name: "Marker", type: "Class" } }];
    const [item] = projectPlaceActors(
      assets,
      (guid) => prefabComponentsForGuid(guid, { assets, graphForPath: () => ({ components: [] }) }),
    );
    expect(spawnPlacedActor(createDefaultScene("3d"), item!, "actor-marker", ORIGIN).components).toEqual([]);
  });
});

describe("spawnPlacedActor placement", () => {
  const sphere = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "shape-sphere")!;
  const navmesh = ENGINE_PLACE_ACTORS.find((entry) => entry.id === "navmesh")!;

  it("uses the supplied world position", () => {
    const scene = createDefaultScene();
    const actor = spawnPlacedActor(scene, sphere, "actor-2", [4, 5, 6]);
    expect(actor.transform.position).toEqual([4, 5, 6]);
  });

  it("places a NavMesh at the supplied world position", () => {
    const scene = createDefaultScene();
    const actor = spawnPlacedActor(scene, navmesh, "actor-nav", [1, 2, 3]);
    expect(actor.transform.position).toEqual([1, 2, 3]);
  });
});

describe("duplicateSceneActor", () => {
  it("keeps copied focus links inside the selected controls while retaining external and prefab-relative links", () => {
    const owner = createActor("menu", "Menu", { classId: "SceneLayerActor", components: [
      { id: "button", classId: "2DButtonComponent", properties: { focusUp: "target", focusDown: "target-focus", focusLeft: "outside-focus", focusRight: "local-focus" } },
      { id: "local-focus", sourceId: "prefab-local", classId: "2DFocusTargetComponent", properties: { focusLeft: "menu", focusRight: "prefab-local", focusDown: null } },
    ] });
    const target = createActor("target", "Target", { classId: "SceneLayerActor", components: [
      { id: "target-focus", classId: "2DFocusTargetComponent", properties: { focusUp: "button", focusDown: "outside" } },
    ] });
    const outside = createActor("outside", "Outside", { components: [{ id: "outside-focus", classId: "2DButtonComponent", properties: {} }] });
    const scene = { ...createDefaultScene(), actors: [owner, target, outside] };
    const before = structuredClone(scene);
    const single = duplicateSceneActor(scene, owner);
    expect(single.components[0]!.properties).toEqual({ focusUp: "target", focusDown: "target-focus", focusLeft: "outside-focus", focusRight: single.components[1]!.id });
    expect(single.components[1]!.properties).toEqual({ focusLeft: single.id, focusRight: "prefab-local", focusDown: null });
    const [ownerCopy, targetCopy] = duplicateSceneActors(scene, [owner.id, target.id]);
    expect(ownerCopy!.components[0]!.properties).toEqual({ focusUp: targetCopy!.id, focusDown: targetCopy!.components[0]!.id, focusLeft: "outside-focus", focusRight: ownerCopy!.components[1]!.id });
    expect(ownerCopy!.components[1]!.properties).toEqual({ focusLeft: ownerCopy!.id, focusRight: "prefab-local", focusDown: null });
    expect(targetCopy!.components[0]!.properties).toEqual({ focusUp: ownerCopy!.components[0]!.id, focusDown: "outside" });
    expect(scene).toEqual(before);
  });

  it("remaps selected capture actors while preserving external actor references", () => {
    const scene = createDefaultScene();
    const capture = createActor("capture", "Capture", { components: [{ id: "capture-component", classId: "RenderTargetCaptureComponent", properties: { captureOnlyActors: true, actorIds: ["subject", "external"] } }] });
    scene.actors = [capture, createActor("subject", "Subject"), createActor("external", "External")];
    const [copy, subject] = duplicateSceneActors(scene, ["capture", "subject"]);
    expect(copy!.components[0]!.properties.actorIds).toEqual([subject!.id, "external"]);
    expect(capture.components[0]!.properties.actorIds).toEqual(["subject", "external"]);
  });
  it("remaps constraints inside a duplicated selection and preserves external targets", () => {
    const scene = createDefaultScene();
    const source = createActor("arm", "Arm", { components: [
      { id: "shoulder-joint", classId: "PhysicsConstraintComponent", properties: { kind: "hinge", targetActorId: "torso" } },
      { id: "world-joint", classId: "PhysicsConstraintComponent", properties: { kind: "ballSocket", targetActorId: "anchor" } },
    ] });
    scene.actors = [source, createActor("torso", "Torso"), createActor("anchor", "Anchor")];
    const [arm, torso] = duplicateSceneActors(scene, ["arm", "torso"]);
    expect(arm!.components.map((component) => component.properties.targetActorId)).toEqual([torso!.id, "anchor"]);
    expect(arm!.components[0]!.id).not.toBe("shoulder-joint");
    expect(source.components.map((component) => component.properties.targetActorId)).toEqual(["torso", "anchor"]);
    expect(duplicateSceneActors(scene, ["arm"])[0]!.components[0]!.properties.targetActorId).toBe("torso");
  });
  it("clones the actor with a new id and Copy name", () => {
    const scene = createDefaultScene();
    const source = createActor("actor-1", "Cube", {
      folderId: "props",
      parentId: "actor-root",
      components: [createMeshComponent("mesh-1", "box")],
    });
    const copy = duplicateSceneActor(scene, source);
    expect(copy.id).not.toBe("actor-1");
    expect(copy.name).toBe("Cube Copy");
    expect(copy.parentId).toBe("actor-root");
    expect(copy.folderId).toBe("props");
    expect(copy.components[0]!.id).not.toBe(source.components[0]!.id);
    expect(copy.components[0]).toEqual({ ...source.components[0], id: copy.components[0]!.id });
    expect(copy.transform).toEqual(source.transform);
    expect(copy).not.toBe(source);
  });

  it("never gives a copy the id a deleted actor had, which a constraint and a Timeline track may still name", () => {
    const rope = createActor("actor-1", "Rope", { components: [
      { id: "joint", classId: "PhysicsConstraintComponent", properties: { targetActorId: "actor-2" } },
    ] });
    // actor-2, the Door, was deleted.
    const scene = { ...createDefaultScene(), actors: [rope, createActor("actor-3", "Tree")] };
    const [first] = duplicateSceneActors(scene, ["actor-3"]);
    const [second] = duplicateSceneActors(scene, ["actor-3"]);
    expect(new Set([first!.id, second!.id, "actor-1", "actor-2", "actor-3"]).size).toBe(5);
  });

  it("keeps prefab sourceId and overrideKeys on the copy", () => {
    const scene = createDefaultScene();
    const source = createActor("actor-1", "Hero", {
      classId: "Hero",
      components: [
        {
          ...createMeshComponent("mesh-1", "box"),
          sourceId: "prefab-mesh",
          overrideKeys: ["meshKind"],
        },
      ],
    });
    const copy = duplicateSceneActor(scene, source);
    expect(copy.components[0]?.sourceId).toBe("prefab-mesh");
    expect(copy.components[0]?.overrideKeys).toEqual(["meshKind"]);
  });

  it("remaps the copied component hierarchy without changing prefab identity or the source", () => {
    const scene = createDefaultScene();
    const source = createActor("actor-1", "Nested", { components: [
      { ...createMeshComponent("root", "box"), sourceId: "prefab-root" },
      { ...createMeshComponent("child", "sphere"), parentId: "root", sourceId: "prefab-child", overrideKeys: ["meshKind"] },
    ] });
    scene.actors = [source];
    const before = structuredClone(source);
    const copy = duplicateSceneActor(scene, source);
    expect(new Set([...source.components, ...copy.components].map((component) => component.id)).size).toBe(4);
    expect(copy.components[1]!.parentId).toBe(copy.components[0]!.id);
    expect(copy.components[1]!.sourceId).toBe("prefab-child");
    expect(copy.components[1]!.overrideKeys).toEqual(["meshKind"]);
    expect(source).toEqual(before);
  });

  it("can drop the copy at a world position as a root actor", () => {
    const scene = createDefaultScene();
    const source = createActor("actor-1", "Cube", {
      parentId: "actor-root",
      folderId: "props",
      transform: {
        position: [1, 0, 0],
        rotation: [0, 0, 0, 1],
        scale: [1, 1, 1],
      },
    });
    const copy = duplicateSceneActor(scene, source, {
      position: [4, 5, 6],
      parentId: null,
    });
    expect(copy.parentId).toBeNull();
    expect(copy.folderId).toBe("props");
    expect(copy.transform.position).toEqual([4, 5, 6]);
    expect(copy.transform.scale).toEqual([1, 1, 1]);
  });
});

describe("projectPlaceActors", () => {
  it("lists Class, Model, Audio, Particle System, and Tilemap assets, not textures", () => {
    const items = projectPlaceActors([
      { header: { guid: "hero", name: "Hero", type: "Class" } },
      { header: { guid: "mesh", name: "Tree", type: "Model" } },
      { header: { guid: "sfx", name: "Jump", type: "Audio" } },
      { header: { guid: "fx", name: "Fire", type: "ParticleSystem" } },
      { header: { guid: "map", name: "Dungeon", type: "Tilemap" } },
      { header: { guid: "tex", name: "Grass", type: "Texture" } },
    ]);
    expect(items.map((item) => item.title)).toEqual([
      "Hero", "Tree", "Jump", "Fire", "Dungeon",
    ]);
    expect(items.map((item) => item.category)).toEqual([
      "Project", "Models", "Project", "Project", "Project",
    ]);
  });

  it.each([
    { overlay: false, actorClass: "TilemapActor" },
    { overlay: true, actorClass: "SceneLayerActor" },
  ])(
    "places a project Tilemap with its asset bound in $actorClass hosts",
    ({ overlay, actorClass }) => {
      const item = projectPlaceActors(
        [{ header: { guid: "dungeon", name: "Dungeon", type: "Tilemap" } }],
        undefined,
        { overlay },
      )[0];
      expect(item).toBeDefined();
      const actor = spawnPlacedActor(
        createDefaultScene(),
        item!,
        "actor-map",
        [4, 5, 0],
        { overlay },
      );
      expect(actor).toMatchObject({
        name: "Dungeon",
        classId: actorClass,
        transform: { position: [4, 5, 0] },
        components: [
          {
            classId: "TilemapComponent",
            properties: {
              assetGuid: "dungeon",
              sortingLayer: "Default",
              orderInLayer: 0,
            },
          },
        ],
      });
    },
  );

  it("keeps SceneLayerActor classes on overlay Place Actors and world Classes off overlay", () => {
    const assets = [
      {
        path: "assets/Hud.class.hasset",
        header: {
          guid: "hud",
          name: "Hud",
          type: "Class",
          parentClass: "SceneLayerActor",
        },
      },
      {
        path: "assets/Hero.class.hasset",
        header: {
          guid: "hero",
          name: "Hero",
          type: "Class",
          parentClass: "Actor",
        },
      },
      { header: { guid: "sfx", name: "Jump", type: "Audio" } },
    ];
    expect(
      projectPlaceActors(assets, undefined, { overlay: true }).map(
        (item) => item.title,
      ),
    ).toEqual(["Hud", "Jump"]);
    expect(
      projectPlaceActors(assets, undefined, { overlay: false }).map(
        (item) => item.title,
      ),
    ).toEqual(["Hero", "Jump"]);
  });

  it("places a project Audio asset with the guid already on AudioComponent", () => {
    const items = projectPlaceActors([
      { header: { guid: "beep", name: "Beep", type: "Audio" } },
    ]);
    const item = items[0]!;
    const actor = spawnPlacedActor(
      createDefaultScene(),
      item,
      "actor-beep",
      ORIGIN,
    );
    expect(actor.name).toBe("Beep");
    expect(actor.components[0]?.classId).toBe("AudioComponent");
    expect(actor.components[0]?.properties).toEqual({
      audioAssetGuid: "beep",
      playOnStart: true,
      loop: false,
      volume: 1,
    });
  });

  it("places a project Particle System with the guid already on ParticleComponent", () => {
    const items = projectPlaceActors([
      { header: { guid: "fire", name: "Fire", type: "ParticleSystem" } },
    ]);
    const item = items[0]!;
    const actor = spawnPlacedActor(
      createDefaultScene(),
      item,
      "actor-fire",
      ORIGIN,
    );
    expect(actor.name).toBe("Fire");
    expect(actor.components[0]?.classId).toBe("ParticleComponent");
    expect(actor.components[0]?.properties).toEqual({
      particleSystemGuid: "fire",
      playOnStart: true,
      sortingLayer: "Default",
      orderInLayer: 0,
      retrigger: "overlap",
      parameterOverrides: {},
    });
  });

  it("copies prefab components from a closed class graph payload", () => {
    const assets = [
      {
        path: "assets/hero.class.hasset",
        header: { guid: "hero-guid", name: "Hero", type: "Class" },
      },
    ];
    const items = projectPlaceActors(assets, (guid) =>
      prefabComponentsForGuid(guid, {
        assets,
        graphForPath: (path) =>
          path === "assets/hero.class.hasset"
            ? {
                nodes: [],
                edges: [],
                components: [
                  {
                    id: "sprite",
                    classId: "SpriteComponent",
                    properties: { assetGuid: "sprite-1" },
                  },
                ],
              }
            : undefined,
      }),
    );
    expect(items[0]?.kind).toMatchObject({
      type: "asset",
      components: [
        {
          id: "sprite",
          classId: "SpriteComponent",
          properties: { assetGuid: "sprite-1" },
        },
      ],
    });
  });

  it("places a subclass with ancestor-merged prefab components", () => {
    const assets = [
      {
        path: "assets/pawn.class.hasset",
        header: {
          guid: "pawn-guid",
          name: "Pawn",
          type: "Class",
          parentClass: "Actor",
        },
      },
      {
        path: "assets/hero.class.hasset",
        header: {
          guid: "hero-guid",
          name: "Hero",
          type: "Class",
          parentClass: "pawn",
        },
      },
    ];
    const graphs: Record<string, { components?: SerializedComponent[] }> = {
      "assets/pawn.class.hasset": {
        components: [createMeshComponent("prefab-mesh", "box")],
      },
      "assets/hero.class.hasset": { components: [] },
    };
    const items = projectPlaceActors(assets, (guid) =>
      prefabComponentsForGuid(guid, {
        assets,
        graphForPath: (path) => graphs[path],
      }),
    );
    const hero = items.find((item) => item.title === "Hero");
    expect(hero?.kind).toMatchObject({
      type: "asset",
      components: [
        expect.objectContaining({
          id: "prefab-mesh",
          properties: expect.objectContaining({ meshKind: "box" }),
        }),
      ],
    });
  });

  it("resolves every Class's prefab from one read of each graph", () => {
    const classAsset = (name: string, guid: string, parentClass: string) => ({
      path: `assets/${name}.class.hasset`,
      header: { guid, name, type: "Class", parentClass },
    });
    const assets = [
      classAsset("pawn", "pawn-guid", "Actor"),
      classAsset("hero", "hero-guid", "pawn"),
      classAsset("villain", "villain-guid", "pawn"),
      { path: "assets/hero.sprite.hasset", header: { guid: "sprite-guid", name: "Hero", type: "Sprite" } },
    ];
    const graphs: Record<string, { components?: SerializedComponent[] }> = {
      "assets/pawn.class.hasset": { components: [createMeshComponent("prefab-mesh", "box")] },
      "assets/hero.class.hasset": { components: [] },
      "assets/villain.class.hasset": { components: [] },
    };
    const reads: string[] = [];
    const resolve = prefabComponentsResolver({
      assets,
      graphForPath: (path) => {
        reads.push(path);
        return graphs[path];
      },
    });

    const ids = ["pawn-guid", "hero-guid", "villain-guid"].map((guid) =>
      resolve(guid)?.map((component) => component.id),
    );
    expect(ids).toEqual([["prefab-mesh"], ["prefab-mesh"], ["prefab-mesh"]]);
    expect(resolve("sprite-guid")).toBeUndefined();
    expect(resolve("missing-guid")).toBeUndefined();
    // Resolving three Classes read each of the three graphs once, not once per Class.
    expect(reads.sort()).toEqual(Object.keys(graphs).sort());
  });

  it("uses the compile class id for a Class asset named main.class", () => {
    const items = projectPlaceActors([
      {
        path: "assets/main.class.hasset",
        header: { guid: "main-guid", name: "main.class", type: "Class" },
      },
    ]);
    expect(items[0]?.kind).toMatchObject({
      type: "asset",
      classId: "main",
    });
  });
});


it("places a switcher only in SceneLayers and preserves its editable actor defaults", () => {
  expect(placeActorsForHost({ overlay: false }).some(item => item.id === "scene-layer-switcher")).toBe(false);
  const item = placeActorsForHost({ overlay: true }).find(item => item.id === "scene-layer-switcher");
  if (!item) throw new Error("Missing switcher placement");
  const actor = spawnPlacedActor(createDefaultScene(), item, "switcher", ORIGIN, { overlay: true });
  expect(actor.classId).toBe("SceneLayerActorSwitcher");
  expect(actor.properties).toEqual({ sceneLayerActors: [], initialIndex: 0 });
});

it("duplicates captured actor and component references by target instance while preserving resources", () => {
  const owner = createActor("owner", "Owner", { components: [createMeshComponent("mesh", "box")], properties: {
    self: { $sceneValue: "reference", actorId: "owner", componentId: "mesh" },
    target: { $sceneValue: "reference", actorId: "target", componentId: "mesh" },
    nested: { $sceneValue: "map", entries: [["actor", { $sceneValue: "reference", actorId: "target" }]] },
    materialGuid: "owner",
  } });
  const target = createActor("target", "Target", { components: [createMeshComponent("mesh", "sphere")] });
  const scene = { ...createDefaultScene(), actors: [owner, target] };
  const alone = duplicateSceneActor(scene, owner);
  expect(alone.properties!.self).toEqual({ $sceneValue: "reference", actorId: alone.id, componentId: alone.components[0]!.id });
  expect(alone.properties!.target).toEqual(owner.properties!.target);
  const [first, second] = duplicateSceneActors(scene, [owner.id, target.id]);
  expect(first!.properties!.target).toEqual({ $sceneValue: "reference", actorId: second!.id, componentId: second!.components[0]!.id });
  expect(first!.properties!.nested).toEqual({ $sceneValue: "map", entries: [["actor", { $sceneValue: "reference", actorId: second!.id }]] });
  expect(first!.properties!.materialGuid).toBe("owner");
  expect(owner.properties!.self).toEqual({ $sceneValue: "reference", actorId: "owner", componentId: "mesh" });
});

describe("Scene place items", () => {
  it("lists every engine actor in a column of Place Actors, by group, and says what it is for", () => {
    const groups = SCENE_PLACE_COLUMNS.flat();
    expect(ENGINE_PLACE_ACTORS.filter((item) => !groups.includes(item.category))).toEqual([]);
    expect(ENGINE_PLACE_ACTORS.filter((item) => !item.description)).toEqual([]);
    // Each group's entries stand together, so a list in catalog order is also grouped.
    const order = ENGINE_PLACE_ACTORS.map((item) => item.category);
    expect(order.filter((group, index) => group !== order[index - 1])).toHaveLength(new Set(order).size);
  });
});

describe("Scene Layer place items", () => {
  it("never offers an item a layer would strip: each places whole, and only the Empty Actor and Switcher with no component", () => {
    const overlay = placeActorsForHost({ overlay: true });
    for (const item of overlay) {
      const actor = spawnPlacedActor(createDefaultScene("2d"), item, `actor-${item.id}`, ORIGIN, { overlay: true });
      const whole = spawnPlacedActor(createDefaultScene("2d"), item, `actor-${item.id}`, ORIGIN);
      expect(actor.components.length, item.id).toBe(whole.components.length);
      if (item.id === "empty" || item.id === "scene-layer-switcher") expect(actor.components).toEqual([]);
      else expect(actor.components.length, item.id).toBeGreaterThan(0);
    }
    const ids = overlay.map((item) => item.id);
    expect(ids).not.toContain("mirror");
    expect(ids).not.toContain("light-2d-point");
    expect(ids).toEqual(expect.arrayContaining(["sprite", "tilemap", "text3d", "shape-box", "empty", "audio", "particle", "navmesh", "blocking-volume"]));
  });

  it("lists the 2D elements first, each in its home group, with unique ids", () => {
    const overlay = placeActorsForHost({ overlay: true });
    const ui = overlay.filter((item) => uiElementForPlaceItem(item));
    expect(overlay.slice(0, ui.length)).toEqual(ui);
    expect(new Set(overlay.map((item) => item.id)).size).toBe(overlay.length);
    expect(ui.find((item) => item.id === "2d-button")?.category).toBe("Input");
    expect(ui.find((item) => item.id === "2d-panel")?.category).toBe("Common");
    expect(ui.find((item) => item.id === "scene-layer-switcher")?.category).toBe("Helpers");
  });
});
// The Place Actors dialog and a drop from the Content Browser or the Assets panel both place these items.
it("places an imported Model at Use Simple Collision when its file carried collision, in a 3D physics world only", async () => {
  const storage = new MemoryStorageAdapter("documents");
  await storage.openDocumentsProject("Placing.hproject");
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const rock = { name: "Rock", mesh: boxMesh([1, 1, 1]) };
  await registry.importFile("project", "", "Rock.glb", sceneGlb([rock, { name: "UBX_Rock", mesh: boxMesh([1, 1, 1]) }]));
  await registry.importFile("project", "", "Crate.glb", sceneGlb([rock]));
  const items = projectPlaceActors(registry.list());
  const collision = (title: string, scene: Parameters<typeof spawnPlacedActor>[0], overlay = false) =>
    spawnPlacedActor(scene, items.find((item) => item.title === title)!, "actor", ORIGIN, { overlay }).components[0]!.properties.collisionMode;
  expect(collision("Rock", createDefaultScene("3d"))).toBe("simple");
  expect(collision("Crate", createDefaultScene("3d"))).toBe("none");
  expect(collision("Rock", createDefaultScene("2d"))).toBe("none");
  expect(collision("Rock", createDefaultScene("3d"), true)).toBe("none");
});

it("starts a placed shape solid where 3D physics can use it, with collision of its own form", () => {
  const shapes = ENGINE_PLACE_ACTORS.filter((item) => item.kind.type === "shape");
  const mesh = (item: (typeof shapes)[number], scene: SerializedScene, overlay = false) =>
    spawnPlacedActor(scene, item, "actor", ORIGIN, { overlay }).components[0]!.properties;
  const flat = createDefaultScene("2d"), solid = createDefaultScene("3d");
  expect(shapes.map((item) => [item.title, mesh(item, solid).collisionMode, simpleCollidersForMeshKind(String(mesh(item, solid).meshKind))[0]!.name])).toEqual([
    ["Box", "simple", "Box"], ["Sphere", "simple", "Sphere"], ["Cylinder", "simple", "Cylinder"], ["Plane", "simple", "Plane"], ["Ground", "simple", "Ground"],
  ]);
  for (const item of shapes) {
    expect(mesh(item, flat).collisionMode).toBe("none");
    expect(mesh(item, solid, true).collisionMode).toBe("none");
  }
});
