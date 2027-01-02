import { modelStartsWithCollision } from "@haptic/assets";
import { isClassAssetType } from "@haptic/core";
import { clearScenePropertyReferences, remapScenePropertyReferences } from "@haptic/core";
import {
  createActor,
  createDefaultScene,
  createMeshComponent,
  createSkyboxComponent,
  createSceneStreamingActor,
  createText3DComponent,
  DEFAULT_SCENE_SUN_COLOR,
  DEFAULT_SCENE_SUN_INTENSITY,
  DEFAULT_SCENE_SUN_POSITION,
  identitySerializedTransform,
  isFocusTargetClass,
  isSceneLayerDeniedComponent,
  lookAtRotation,
  newGuid,
  placedActorClassId,
  sceneLayerActorClassId,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import {
  classListLabels,
  resolveActorTypeVisual,
  resolveComponentTypeVisual,
  resolveTypeVisual,
  TablerCylinderIcon,
  walkAncestry,
  type TypeVisual,
} from "@haptic/editor-kit";
import { CircleIcon, MountainIcon, SquareIcon, type LucideIcon } from "lucide-react";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import {
  authoredPrefabComponents,
  instantiatePrefabComponents,
} from "./prefab-preview";
import { classIdFromClassAsset, classParentLookup } from "./content-browser-helpers";
import { folderPathLabel } from "./content-browser-tree";
import { mergedPrefabComponentsForClass, type PrefabTemplateGraph } from "./prefab-instance-sync";
import { duplicateBaseName, sceneActorNames, uniqueActorName, uniqueSceneActorName } from "./scene-actor-names";
import { SCENE_LAYER_SWITCHER_KEY, UI_ELEMENTS, uiElement, uiGroupLabel, type UIElement } from "./ui-palette";

export type PlaceActorKind =
  | { type: "shape"; meshKind: string }
  | { type: "light"; lightKind: string }
  | { type: "hemispheric-fill" }
  | { type: "light-2d"; lightKind: "point" | "global" }
  | { type: "camera" }
  | { type: "render-target-capture" }
  | { type: "skybox" }
  | { type: "fog-volume" }
  | { type: "decal" }
  | { type: "mirror" }
  | { type: "portal" }
  | { type: "reflection-probe" }
  | { type: "text3d" }
  | { type: "cable" }
  | { type: "scene-streaming" }
  | { type: "navmesh" }
  | { type: "navmesh-blocker" }
  | { type: "blocking-volume" }
  | { type: "audio" }
  | { type: "particle" }
  | { type: "water"; classId: string }
  | { type: "tilemap" }
  | { type: "sprite" }
  | { type: "empty" }
  | { type: "scene-layer-switcher" }
  | {
      type: "overlay-2d";
      /** A 2D engine component class (`UI_ELEMENTS`). */
      classId: string;
    }
  | {
      type: "asset";
      name: string;
      guid: string;
      path?: string;
      assetType?: string;
      classId?: string;
      /** A Model whose file carried collision: its Mesh starts at Use Simple Collision in a 3D physics world. */
      startsWithCollision?: boolean;
      /** A Class asset's bases, most specific first, for the icon the Content Browser shows. */
      ancestry?: string[];
      components?: SerializedComponent[];
    };

export type PlaceActorItem = {
  id: string;
  title: string;
  /** What it is shown by, for a Class whose name another listed one has: its name and folder (`classListLabels`). */
  label?: string;
  /** The group it is listed under, such as `Lights`; `Models` or `Project` for an asset. */
  category: string;
  kind: PlaceActorKind;
  /** What it is for, in one line; assets have none. */
  description?: string;
  /** Hidden search terms. */
  keywords?: readonly string[];
};

/** Place Actors' pages: a Scene Layer's 2D elements, the engine's actors, and the project's assets. */
export type PlaceActorsPage = "elements" | "actors" | "project";

/** What Place Actors shows when it reopens within a project session. */
export interface PlaceActorsView {
  page: PlaceActorsPage;
  /** The asset type the Project page shows; null shows every type. */
  projectType: string | null;
  /** Placing leaves it open. */
  keepOpen: boolean;
}

const engineItem = (
  id: string,
  title: string,
  category: string,
  kind: PlaceActorKind,
  description: string,
  keywords: readonly string[] = [],
): PlaceActorItem => ({ id, title, category, kind, description, keywords });

const shape = (meshKind: string, title: string, description: string, keywords?: readonly string[]) =>
  engineItem(`shape-${meshKind}`, title, "Shapes", { type: "shape", meshKind }, description, keywords);
const light = (lightKind: string, title: string, description: string, keywords?: readonly string[]) =>
  engineItem(`light-${lightKind}`, title, "Lights", { type: "light", lightKind }, description, keywords);
const water = (id: string, title: string, classId: string, description: string, keywords?: readonly string[]) =>
  engineItem(`water-${id}`, title, "Water", { type: "water", classId }, description, keywords);

/** The engine's actors in display order: by group (`SCENE_PLACE_COLUMNS`), then by their place in it. */
export const ENGINE_PLACE_ACTORS: PlaceActorItem[] = [
  engineItem("empty", "Empty Actor", "Basic", { type: "empty" }, "An actor without components, ready for your own", ["blank", "null", "group"]),
  engineItem("camera", "Camera", "Basic", { type: "camera" }, "The view the player sees in Play", ["view"]),
  engineItem("audio", "Audio", "Basic", { type: "audio" }, "Plays an Audio asset", ["sound", "music", "speaker"]),
  engineItem("particle", "Particle", "Basic", { type: "particle" }, "Plays a Particle System", ["effect", "vfx", "emitter", "smoke", "fire"]),
  engineItem("text3d", "3D Text", "Basic", { type: "text3d" }, "Flat, unlit text drawn in the world", ["label", "sign"]),
  shape("box", "Box", "A box, for walls, crates and blocking out", ["cube"]),
  shape("sphere", "Sphere", "A sphere", ["ball"]),
  shape("cylinder", "Cylinder", "A cylinder, such as a pillar", ["pillar", "column", "tube"]),
  shape("plane", "Plane", "A flat, upright square", ["quad", "card"]),
  shape("ground", "Ground", "A flat floor at height 0", ["floor", "terrain"]),
  light("point", "Point Light", "Shines in every direction from one point", ["bulb", "lamp", "omni"]),
  light("directional", "Directional Light", "Parallel light over the whole scene, like the sun", ["sun"]),
  light("spot", "Spot Light", "Shines in a cone", ["flashlight", "torch", "lamp"]),
  engineItem("light-hemispheric-fill", "Hemispheric Fill", "Lights", { type: "hemispheric-fill" }, "Soft light from above and below, without shadows", ["ambient", "sky light"]),
  engineItem("skybox", "Skybox", "Environment", { type: "skybox" }, "A cubemap sky that surrounds the scene", ["sky", "background"]),
  engineItem("fog-volume", "Fog Volume", "Environment", { type: "fog-volume" }, "A local box or sphere of fog with soft edges", ["mist", "haze"]),
  engineItem("decal", "Decal", "Environment", { type: "decal" }, "Projects a Decal Material onto the surfaces inside its box", ["sticker", "splatter"]),
  engineItem("reflection-probe", "Reflection Probe", "Environment", { type: "reflection-probe" }, "Lets surfaces inside its box reflect their real surroundings", ["cubemap"]),
  engineItem("mirror", "Mirror", "Environment", { type: "mirror" }, "A flat surface that reflects the scene", ["reflection"]),
  engineItem("portal", "Portal", "Environment", { type: "portal" }, "An opening that shows, and leads to, another Portal", ["teleport", "door", "gateway"]),
  engineItem("render-target-capture", "Render Target Capture", "Environment", { type: "render-target-capture" }, "Renders the scene into a Render Target, for monitors and minimaps", ["scene capture", "camera", "security"]),
  engineItem("cable", "Cable", "Environment", { type: "cable" }, "A rope or wire that hangs between two points", ["rope", "wire", "chain"]),
  engineItem("sprite", "Sprite", "2D", { type: "sprite" }, "Draws a 2D image from a Sprite asset", ["image", "picture"]),
  engineItem("tilemap", "Tilemap", "2D", { type: "tilemap" }, "Draws a grid of tiles from a Tilemap asset", ["tiles", "level"]),
  engineItem("light-2d-point", "2D Point Light", "2D", { type: "light-2d", lightKind: "point" }, "Lights Sprites and Tilemaps around a point"),
  engineItem("light-2d-global", "2D Global Light", "2D", { type: "light-2d", lightKind: "global" }, "Lights every Sprite and Tilemap evenly", ["ambient"]),
  water("ocean", "Water Ocean", "WaterOceanComponent", "A large rectangle of water with broad waves", ["sea"]),
  water("lake", "Water Lake", "WaterLakeComponent", "A bounded oval of water with gentle waves", ["pond"]),
  water("river", "Water River", "WaterRiverComponent", "Water that follows a path, with a current along it", ["stream"]),
  water("puddle", "Water Puddle", "WaterPuddleComponent", "A shallow oval of water with small ripples"),
  water("global", "Global Water Volume", "GlobalWaterVolumeComponent", "Water that reaches the horizon and follows the camera", ["sea", "infinite"]),
  water("removal", "Water Removal Volume", "WaterRemovalVolumeComponent", "Removes the water inside its shape, such as a boat hull", ["boat"]),
  engineItem("blocking-volume", "Blocking Volume", "Gameplay", { type: "blocking-volume" }, "An invisible box that stops physics bodies", ["wall", "collision"]),
  engineItem("navmesh", "NavMesh", "Gameplay", { type: "navmesh" }, "Bakes the walkable surface Nav Agents find paths on", ["navigation", "pathfinding"]),
  engineItem("navmesh-blocker", "NavMesh Blocker", "Gameplay", { type: "navmesh-blocker" }, "Blocks navigation, or makes it more costly", ["navigation", "obstacle"]),
  engineItem("scene-streaming", "Scene Streaming", "Gameplay", { type: "scene-streaming" }, "Loads another Scene into the running game at this point", ["level", "load"]),
];

/** The groups of `ENGINE_PLACE_ACTORS`, as the columns Place Actors shows them in. */
export const SCENE_PLACE_COLUMNS: ReadonlyArray<readonly string[]> = [
  ["Basic"],
  ["Shapes", "Lights"],
  ["Environment", "2D"],
  ["Water", "Gameplay"],
];

/** `2DVerticalBoxComponent` → `2d-vertical-box`. */
function overlayPlaceId(classId: string): string {
  if (classId === "2DPostProcessingPanelComponent") return "post-processing-panel";
  const name = classId.slice(2).replace(/Component$/, "").replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  return `2d-${name}`;
}

/** A Scene Layer's built-in 2D elements, in taxonomy order, each in its home group. */
const OVERLAY_PLACE_ACTORS: PlaceActorItem[] = UI_ELEMENTS.map((entry) => {
  const switcher = entry.key === SCENE_LAYER_SWITCHER_KEY;
  return engineItem(
    switcher ? "scene-layer-switcher" : overlayPlaceId(entry.key),
    entry.title,
    uiGroupLabel(entry.group),
    switcher ? { type: "scene-layer-switcher" } : { type: "overlay-2d", classId: entry.key },
    entry.description,
    entry.keywords,
  );
});

/** The 2D element a place item makes, or undefined for any other item. */
export function uiElementForPlaceItem(item: PlaceActorItem): UIElement | undefined {
  if (item.kind.type === "scene-layer-switcher") return uiElement(SCENE_LAYER_SWITCHER_KEY);
  return item.kind.type === "overlay-2d" ? uiElement(item.kind.classId) : undefined;
}

/** A Scene Layer's built-in 2D element items, in taxonomy order. */
export function overlayPlaceActors(): readonly PlaceActorItem[] {
  return OVERLAY_PLACE_ACTORS;
}

const EMPTY_ACTOR_NAME = "Empty";
const SWITCHER_ACTOR_NAME = "Scene Layer Actor Switcher";

/**
 * Every name Place Actors gives an engine actor before `uniqueSceneActorName` numbers it: the catalog titles of
 * Scenes and Scene Layers, plus the few kinds named otherwise. A Shape takes its lowercase mesh kind, which matches
 * its title ignoring case; asset-made actors take the asset's name.
 */
export function placedActorBaseNames(): string[] {
  return [...ENGINE_PLACE_ACTORS, ...OVERLAY_PLACE_ACTORS].map((item) => item.title).concat(EMPTY_ACTOR_NAME, SWITCHER_ACTOR_NAME);
}

let layerEngineItems: PlaceActorItem[] | null = null;

/**
 * Engine items that work whole in a Scene Layer: placing one there strips the components a layer denies
 * (`applyOverlayPlace`), so an item that would lose any (lights, cameras, water, a Mirror, a Portal, Scene Streaming) would
 * leave a broken or empty actor and is not offered.
 */
function engineItemsForLayers(): PlaceActorItem[] {
  if (layerEngineItems) return layerEngineItems;
  const probe = createDefaultScene("2d");
  const componentCount = (item: PlaceActorItem, overlay: boolean) =>
    spawnPlacedActor(probe, item, "probe", [0, 0, 0], { overlay }).components.length;
  layerEngineItems = ENGINE_PLACE_ACTORS.filter((item) => componentCount(item, true) === componentCount(item, false));
  return layerEngineItems;
}

/** A Scene's engine items; a Scene Layer's built-in 2D elements first, then the engine items that work on a layer. */
export function placeActorsForHost(options: { overlay: boolean }): PlaceActorItem[] {
  if (!options.overlay) return ENGINE_PLACE_ACTORS;
  return [...OVERLAY_PLACE_ACTORS, ...engineItemsForLayers()];
}

const PLACEABLE_PROJECT_TYPES = new Set([
  "Class",
  "Code",
  "Prefab",
  "Model",
  "Audio",
  "ParticleSystem",
  "Water",
  "Tilemap",
  "Sprite",
]);

type PrefabComponentsOptions = {
  assets: Array<{
    path?: string;
    header: {
      guid: string;
      name: string;
      type: string;
      parentClass?: string | null;
    };
  }>;
  graphForPath: (
    path: string,
  ) => PrefabTemplateGraph | undefined;
};

/**
 * `prefabComponentsForGuid` for many guids over one project: the guid index,
 * the class parent lookup and every Class graph are read once, on the first
 * Class asked about, instead of once per Class. Results are the same as
 * calling `prefabComponentsForGuid` for each guid with these options.
 */
export function prefabComponentsResolver(
  options: PrefabComponentsOptions,
): (guid: string) => SerializedComponent[] | undefined {
  // First asset per guid, as `find` would pick.
  const assetByGuid = new Map<string, PrefabComponentsOptions["assets"][number]>();
  for (const entry of options.assets) {
    if (!assetByGuid.has(entry.header.guid)) assetByGuid.set(entry.header.guid, entry);
  }
  let shared:
    | {
        parentOf: ReturnType<typeof classParentLookup>;
        graphs: Record<string, PrefabTemplateGraph>;
      }
    | undefined;
  return (guid) => {
    const asset = assetByGuid.get(guid);
    if (!asset?.path || asset.header.type !== "Class") return undefined;
    if (!shared) {
      const graphs: Record<string, PrefabTemplateGraph> = {};
      for (const entry of options.assets) {
        if (entry.header.type !== "Class" || !entry.path) continue;
        const graph = options.graphForPath(entry.path);
        if (!graph) continue;
        graphs[classIdFromClassAsset(entry)] = graph;
      }
      shared = { parentOf: classParentLookup(options.assets), graphs };
    }
    const merged = mergedPrefabComponentsForClass({
      classId: classIdFromClassAsset(asset),
      parentOf: shared.parentOf,
      graphs: shared.graphs,
    });
    if (merged) return merged;
    const graph = options.graphForPath(asset.path);
    if (!graph) return undefined;
    // A Class that never authored components stays undefined: it places with none.
    return authoredPrefabComponents(graph);
  };
}

export function prefabComponentsForGuid(
  guid: string,
  options: PrefabComponentsOptions,
): SerializedComponent[] | undefined {
  return prefabComponentsResolver(options)(guid);
}

export function projectPlaceActors(
  assets: Array<{
    path?: string;
    header: {
      guid: string;
      name: string;
      type?: string;
      parentClass?: string | null;
      payload?: Record<string, unknown>;
    };
  }>,
  prefabForGuid?: (guid: string) => SerializedComponent[] | undefined,
  options?: { overlay?: boolean },
): PlaceActorItem[] {
  const parentOf = classParentLookup(
    assets.map((asset) => ({
      path: asset.path,
      header: {
        type: asset.header.type ?? "",
        name: asset.header.name,
        parentClass: asset.header.parentClass,
        guid: asset.header.guid,
      },
    })),
  );
  const overlay = options?.overlay === true;
  const classIdOf = (asset: (typeof assets)[number]) => classIdFromClassAsset({
    path: asset.path,
    header: { type: asset.header.type ?? "Class", name: asset.header.name },
  });
  const placeable = assets
    .filter((asset) => PLACEABLE_PROJECT_TYPES.has(asset.header.type ?? "") && !(overlay && asset.header.type === "Water"))
    .filter((asset) => {
      if (!isClassAssetType(asset.header.type)) return true;
      const ancestry = walkAncestry(classIdOf(asset), parentOf);
      // A Code asset is placed only when it is an Actor (a component one is added to actors instead).
      if (asset.header.type === "Code" && !ancestry.includes("Actor")) return false;
      const overlayClass = ancestry.includes("SceneLayerActor");
      return overlay ? overlayClass : !overlayClass;
    });
  const classes = placeable.filter((asset) => isClassAssetType(asset.header.type));
  const labels = new Map(classListLabels(classes.map((asset) => ({ name: asset.header.name, path: folderPathLabel(asset.path ?? "") })))
    .map((label, index) => [classes[index]!, label]));
  return placeable
    .map((asset) => ({
      id: `asset-${asset.header.guid}`,
      title: asset.header.name,
      ...((labels.get(asset) ?? asset.header.name) === asset.header.name ? {} : { label: labels.get(asset)! }),
      category: asset.header.type === "Model" ? "Models" : "Project",
      kind: {
        type: "asset" as const,
        name: asset.header.name,
        guid: asset.header.guid,
        path: asset.path,
        assetType: asset.header.type,
        classId:
          isClassAssetType(asset.header.type)
            ? classIdOf(asset)
            : undefined,
        ...(asset.header.type === "Class"
          ? { ancestry: walkAncestry(asset.header.parentClass ?? "Object", parentOf) }
          : {}),
        ...(asset.header.type === "Model" && modelStartsWithCollision(asset.header.payload) ? { startsWithCollision: true } : {}),
        components: prefabForGuid?.(asset.header.guid),
      },
    }));
}

/**
 * The shapes of a MeshComponent, which share its class but each get their own Place Actors icon, keyed by kind; Box
 * shows the component's icon. Light kinds take theirs from `resolveComponentTypeVisual`, as the Outliner does.
 */
const SHAPE_ICONS: Record<string, [LucideIcon, string]> = {
  sphere: [CircleIcon, "Sphere"],
  cylinder: [TablerCylinderIcon, "Cylinder"],
  plane: [SquareIcon, "Plane"],
  ground: [MountainIcon, "Ground"],
};
function withKindIcon(visual: TypeVisual, override: [LucideIcon, string] | undefined): TypeVisual {
  return override ? { ...visual, icon: override[0], iconKey: override[1] } : visual;
}

export function visualForPlaceActor(item: PlaceActorItem): TypeVisual {
  const kind = item.kind;
  if (kind.type === "shape") {
    return withKindIcon(resolveTypeVisual({ classId: "MeshComponent", family: "class" }), SHAPE_ICONS[kind.meshKind]);
  }
  if (kind.type === "light") {
    return resolveComponentTypeVisual({ classId: "LightComponent", properties: { lightKind: kind.lightKind } });
  }
  if (kind.type === "hemispheric-fill") {
    return resolveTypeVisual({
      classId: "HemisphericFillLightComponent",
      family: "class",
    });
  }
  if (kind.type === "light-2d") return resolveComponentTypeVisual({ classId: "Light2DComponent", properties: { lightKind: kind.lightKind } });
  if (kind.type === "camera") {
    return resolveTypeVisual({ classId: "CameraComponent", family: "class" });
  }
  if (kind.type === "skybox") {
    return resolveTypeVisual({ classId: "SkyboxComponent", family: "class" });
  }
  if (kind.type === "fog-volume") {
    return resolveTypeVisual({ classId: "FogVolumeComponent", family: "class" });
  }
  if (kind.type === "decal") {
    return resolveTypeVisual({ classId: "DecalComponent", family: "class" });
  }
  if (kind.type === "mirror") {
    return resolveTypeVisual({ classId: "MirrorComponent", family: "class" });
  }
  if (kind.type === "portal") {
    return resolveTypeVisual({ classId: "PortalComponent", family: "class" });
  }
  if (kind.type === "reflection-probe") {
    return resolveTypeVisual({ classId: "ReflectionProbeComponent", family: "class" });
  }
  if (kind.type === "text3d") {
    return resolveTypeVisual({ classId: "Text3DComponent", family: "class" });
  }
  if (kind.type === "cable") {
    return resolveTypeVisual({ classId: "CableComponent", family: "class" });
  }
  if (kind.type === "scene-streaming") {
    return resolveTypeVisual({ classId: "SceneStreamingActor", family: "class" });
  }
  if (kind.type === "navmesh") {
    return resolveTypeVisual({ classId: "NavMeshComponent", family: "class" });
  }
  if (kind.type === "navmesh-blocker") {
    return resolveTypeVisual({
      classId: "NavMeshBlockerComponent",
      family: "class",
    });
  }
  if (kind.type === "blocking-volume") {
    return resolveTypeVisual({
      classId: "BlockingVolumeComponent",
      family: "class",
    });
  }
  if (kind.type === "audio") {
    return resolveTypeVisual({ classId: "AudioComponent", family: "class" });
  }
  if (kind.type === "water") return resolveTypeVisual({ classId: kind.classId, family: "class" });
  if (kind.type === "render-target-capture") return resolveTypeVisual({ classId: "RenderTargetCaptureComponent", family: "class" });
  if (kind.type === "particle") {
    return resolveTypeVisual({ classId: "ParticleComponent", family: "class" });
  }
  if (kind.type === "sprite") return resolveTypeVisual({ classId: "SpriteComponent", family: "class" });
  if (kind.type === "tilemap") {
    return resolveTypeVisual({ classId: "TilemapComponent", family: "class" });
  }
  if (kind.type === "scene-layer-switcher") return resolveActorTypeVisual({ classId: "SceneLayerActorSwitcher" });
  if (kind.type === "overlay-2d") {
    return resolveTypeVisual({ classId: kind.classId, family: "class" });
  }
  if (kind.type === "asset") {
    return resolveTypeVisual({ assetType: kind.assetType, ancestry: kind.ancestry });
  }
  return resolveActorTypeVisual({ classId: "Actor" });
}

/** Undo merge key a placement and its rest on a surface share. */
export function placementMergeKey(actorId: string): string {
  return `place:${actorId}`;
}

function placedTransform(position: [number, number, number]) {
  return {
    ...identitySerializedTransform(),
    position,
  };
}

export function spawnPlacedActor(
  scene: SerializedScene,
  item: PlaceActorItem,
  id: string,
  position: [number, number, number],
  options?: { overlay?: boolean },
): SerializedActor {
  const kind = item.kind;
  const transform = placedTransform(position);
  const overlay = options?.overlay === true;
  // Mesh collision is 3D only.
  const solid = !overlay && scene.settings.physicsWorld === "3d";
  // An engine item is its primary component's default actor class (a 2D Text is a 2D Text Actor); a Prefab instance
  // stays a plain Actor, and an Empty Actor has no component.
  const finish = (actor: SerializedActor): SerializedActor => applyOverlayPlace({
    ...actor,
    ...(actor.classId === "Actor" && !actor.prefabGuid && actor.components[0]
      ? { classId: placedActorClassId(actor.components[0].classId, overlay) } : {}),
    name: uniqueSceneActorName(scene, actor.name),
  }, overlay);
  if (kind.type === "scene-layer-switcher") return finish(createActor(id, SWITCHER_ACTOR_NAME, { classId: "SceneLayerActorSwitcher", transform, properties: { sceneLayerActors: [], initialIndex: 0 } }));
  if (kind.type === "shape") {
    // A 3D Ground is a floor: keep the view-center X/Z but sit it at y = 0
    // rather than wherever the view ray happened to land.
    const floor = kind.meshKind === "ground" && options?.overlay !== true && scene.viewportMode !== "2d";
    return finish(createActor(id, item.title, {
      transform: floor
        ? { ...transform, position: [transform.position[0], 0, transform.position[2]] }
        : transform,
      components: [createMeshComponent(`${id}-mesh`, kind.meshKind, solid ? "simple" : "none")],
    }));
  }
  if (kind.type === "light") {
    // A Directional Light is placed as the sun a new scene has: only its direction and strength light anything.
    const sun = kind.lightKind === "directional";
    return finish(createActor(id, item.title, {
      transform: sun ? { ...transform, rotation: lookAtRotation(DEFAULT_SCENE_SUN_POSITION, [0, 0, 0]) } : transform,
      components: [
        {
          id: `${id}-light`,
          classId: "LightComponent",
          properties: {
            ...defaultPropertiesFor("LightComponent"),
            lightKind: kind.lightKind,
            ...(sun ? { intensity: DEFAULT_SCENE_SUN_INTENSITY, color: [...DEFAULT_SCENE_SUN_COLOR], castShadows: true } : {}),
          },
        },
      ],
    }));
  }
  if (kind.type === "light-2d") {
    return finish(createActor(id, item.title, {
      transform,
      components: [
        {
          id: `${id}-light2d`,
          classId: "Light2DComponent",
          properties: { ...defaultPropertiesFor("Light2DComponent"), lightKind: kind.lightKind },
        },
      ],
    }));
  }
  if (kind.type === "hemispheric-fill") {
    return finish(createActor(id, item.title, {
      transform,
      components: [
        {
          id: `${id}-fill`,
          classId: "HemisphericFillLightComponent",
          properties: defaultPropertiesFor("HemisphericFillLightComponent"),
        },
      ],
    }));
  }
  if (kind.type === "camera") {
    return finish(createActor(id, "Camera", {
      transform,
      components: [
        {
          id: `${id}-camera`,
          classId: "CameraComponent",
          properties: defaultPropertiesFor(
            "CameraComponent",
            scene.settings.physicsWorld,
            scene.viewportMode,
          ),
        },
      ],
    }));
  }
  if (kind.type === "skybox") {
    return finish(createActor(id, "Skybox", {
      transform,
      locked: true,
      components: [createSkyboxComponent(`${id}-skybox`)],
    }));
  }
  if (kind.type === "fog-volume") {
    return finish(createActor(id, "Fog Volume", {
      transform,
      components: [{
        id: `${id}-fog`,
        classId: "FogVolumeComponent",
        properties: defaultPropertiesFor("FogVolumeComponent"),
      }],
    }));
  }
  if (kind.type === "decal") {
    return finish(createActor(id, "Decal", {
      transform,
      components: [{
        id: `${id}-decal`,
        classId: "DecalComponent",
        properties: defaultPropertiesFor("DecalComponent"),
      }],
    }));
  }
  if (kind.type === "mirror") {
    return finish(createActor(id, "Mirror", {
      transform,
      components: [{
        id: `${id}-mirror`,
        classId: "MirrorComponent",
        properties: defaultPropertiesFor("MirrorComponent"),
      }],
    }));
  }
  if (kind.type === "portal") {
    return finish(createActor(id, "Portal", {
      transform,
      components: [{
        id: `${id}-portal`,
        classId: "PortalComponent",
        properties: defaultPropertiesFor("PortalComponent"),
      }],
    }));
  }
  if (kind.type === "reflection-probe") {
    return finish(createActor(id, "Reflection Probe", {
      transform,
      components: [{
        id: `${id}-probe`,
        classId: "ReflectionProbeComponent",
        properties: defaultPropertiesFor("ReflectionProbeComponent"),
      }],
    }));
  }
  if (kind.type === "text3d") {
    return finish(createActor(id, "3D Text", {
      transform,
      components: [createText3DComponent(`${id}-text3d`)],
    }));
  }
  if (kind.type === "scene-streaming") {
    return finish(createSceneStreamingActor(id, "", "", transform));
  }
  if (kind.type === "navmesh") {
    return finish(createActor(id, "NavMesh", {
      transform,
      components: [
        {
          id: `${id}-navmesh`,
          classId: "NavMeshComponent",
          properties: defaultPropertiesFor("NavMeshComponent", scene.settings.physicsWorld),
        },
      ],
    }));
  }
  if (kind.type === "navmesh-blocker") {
    return finish(createActor(id, "NavMesh Blocker", {
      transform,
      components: [
        {
          id: `${id}-blocker`,
          classId: "NavMeshBlockerComponent",
          properties: defaultPropertiesFor("NavMeshBlockerComponent"),
        },
      ],
    }));
  }
  if (kind.type === "blocking-volume") {
    return finish(createActor(id, "Blocking Volume", {
      transform,
      components: [
        {
          id: `${id}-blocking`,
          classId: "BlockingVolumeComponent",
          properties: defaultPropertiesFor("BlockingVolumeComponent"),
        },
      ],
    }));
  }
  if (kind.type === "audio") {
    return finish(createActor(id, "Audio", {
      transform,
      components: [
        {
          id: `${id}-audio`,
          classId: "AudioComponent",
          properties: defaultPropertiesFor("AudioComponent"),
        },
      ],
    }));
  }
  if (kind.type === "particle") {
    return finish(createActor(id, "Particle", {
      transform,
      components: [
        {
          id: `${id}-particle`,
          classId: "ParticleComponent",
          properties: defaultPropertiesFor("ParticleComponent"),
        },
      ],
    }));
  }
  if (kind.type === "water") {
    return finish(createActor(id, item.title, { transform, components: [{ id: id + "-water", classId: kind.classId, properties: defaultPropertiesFor(kind.classId) }] }));
  }
  if (kind.type === "cable") {
    return finish(createActor(id, item.title, {
      transform,
      components: [{ id: `${id}-cable`, classId: "CableComponent", properties: defaultPropertiesFor("CableComponent") }],
    }));
  }
  if (kind.type === "render-target-capture") {
    return finish(createActor(id, item.title, { transform, components: [{ id: `${id}-capture`, classId: "RenderTargetCaptureComponent", properties: defaultPropertiesFor("RenderTargetCaptureComponent") }] }));
  }
  if (kind.type === "overlay-2d") {
    return finish(createActor(id, item.title, {
      transform,
      components: [
        {
          id: `${id}-overlay`,
          classId: kind.classId,
          properties: defaultPropertiesFor(kind.classId, "2d", "2d"),
        },
      ],
    }));
  }
  if (kind.type === "sprite") {
    return finish(createActor(id, item.title, { transform, components: [{ id: `${id}-sprite`, classId: "SpriteComponent", properties: defaultPropertiesFor("SpriteComponent") }] }));
  }
  if (kind.type === "tilemap") {
    return finish(createActor(id, "Tilemap", {
      transform,
      components: [
        {
          id: `${id}-tilemap`,
          classId: "TilemapComponent",
          properties: defaultPropertiesFor("TilemapComponent"),
        },
      ],
    }));
  }
  if (kind.type === "asset") {
    if (isClassAssetType(kind.assetType)) {
      return finish(createActor(id, kind.name, {
        classId: kind.classId ?? kind.name,
        transform,
        components: instantiatePrefabComponents(
          // A Class that never authored components places with none, as its Class shows and Play spawns.
          kind.components ?? [],
          id,
        ),
      }));
    }
    if (kind.assetType === "Prefab") {
      // Logic-free: a plain Actor with baked components. The GUID only links
      // the instance back to its Prefab for editor sync.
      return finish(createActor(id, kind.name, {
        prefabGuid: kind.guid,
        transform,
        components: instantiatePrefabComponents(kind.components ?? [], id),
      }));
    }
    if (kind.assetType === "Audio") {
      return finish(createActor(id, kind.name, {
        transform,
        components: [
          {
            id: `${id}-audio`,
            classId: "AudioComponent",
            properties: {
              ...defaultPropertiesFor("AudioComponent"),
              audioAssetGuid: kind.guid,
              playOnStart: true,
              loop: false,
              volume: 1,
            },
          },
        ],
      }));
    }
    if (kind.assetType === "Water") {
      return finish(createActor(id, kind.name, { transform, components: [{ id: id + "-water", classId: "WaterLakeComponent", properties: { ...defaultPropertiesFor("WaterLakeComponent"), assetGuid: kind.guid } }] }));
    }
    if (kind.assetType === "ParticleSystem") {
      return finish(createActor(id, kind.name, {
        transform,
        components: [
          {
            id: `${id}-particle`,
            classId: "ParticleComponent",
            properties: {
              ...defaultPropertiesFor("ParticleComponent"),
              particleSystemGuid: kind.guid,
              playOnStart: true,
            },
          },
        ],
      }));
    }
    if (kind.assetType === "Sprite") {
      return finish(createActor(id, kind.name, { transform, components: [{ id: `${id}-sprite`, classId: "SpriteComponent", properties: { ...defaultPropertiesFor("SpriteComponent"), assetGuid: kind.guid } }] }));
    }
    if (kind.assetType === "Tilemap") {
      return finish(createActor(id, kind.name, {
        transform,
        components: [
          {
            id: `${id}-tilemap`,
            classId: "TilemapComponent",
            properties: {
              ...defaultPropertiesFor("TilemapComponent"),
              assetGuid: kind.guid,
            },
          },
        ],
      }));
    }
    const component = createMeshComponent(`${id}-mesh`, "box", solid && kind.startsWithCollision ? "simple" : "none");
    component.properties.assetGuid = kind.guid;
    return finish(createActor(id, kind.name, { transform, components: [component] }));
  }
  return finish(createActor(id, EMPTY_ACTOR_NAME, { transform }));
}

function applyOverlayPlace(
  actor: SerializedActor,
  overlay: boolean,
): SerializedActor {
  if (!overlay) return actor;
  return {
    ...actor,
    // A layer keeps only Scene Layer Actor classes: a world kind there (a Mesh, a Sprite) is a plain Scene Layer Actor.
    classId: sceneLayerActorClassId(actor.classId),
    components: actor.components.filter(
      (component) => !isSceneLayerDeniedComponent(component.classId),
    ),
  };
}

/** `actor` with `map` run over its properties and Class variable values, its components' too; itself when nothing changes. */
function mapSceneActorValues(actor: SerializedActor, map: (values: unknown) => unknown): SerializedActor {
  const values = <T extends Pick<SerializedActor, "properties" | "variables">>(owner: T): T => {
    const properties = map(owner.properties), variables = map(owner.variables);
    return properties === owner.properties && variables === owner.variables ? owner
      : { ...owner, ...(properties ? { properties } : {}), ...(variables ? { variables } : {}) };
  };
  const components = actor.components.map(values);
  const mapped = values(actor);
  return components.every((component, index) => component === actor.components[index]) ? mapped : { ...mapped, components };
}

/** `scene` without `actorIds`, and with the references the other actors held to them emptied. */
export function withoutSceneActors(scene: SerializedScene, actorIds: ReadonlySet<string>): SerializedScene {
  return {
    ...scene,
    actors: scene.actors
      .filter((actor) => !actorIds.has(actor.id))
      .map((actor) => mapSceneActorValues(actor, (values) => clearScenePropertyReferences(values, actorIds))),
  };
}

function remapFocusNeighbors(component: SerializedComponent, references: ReadonlyMap<string, string>): SerializedComponent {
  if (!isFocusTargetClass(component.classId)) return component;
  const properties = { ...component.properties };
  for (const key of ["focusUp", "focusDown", "focusLeft", "focusRight"]) {
    const target = properties[key];
    if (typeof target === "string" && references.has(target)) properties[key] = references.get(target)!;
  }
  return { ...component, properties };
}

export function duplicateSceneActor(
  scene: SerializedScene,
  source: SerializedActor,
  options?: DuplicateActorOptions,
): SerializedActor {
  return duplicateActor(sceneActorNames(scene.actors), source, options);
}

interface DuplicateActorOptions {
  position?: [number, number, number];
  parentId?: string | null;
  /** Keep the source's name when no actor of the Scene has it (a paste). */
  keepFreeName?: boolean;
}

/** `duplicateSceneActor` among actors with these `names`: copying many collects them once. */
function duplicateActor(names: ReadonlySet<string>, source: SerializedActor, options?: DuplicateActorOptions): SerializedActor {
  const copy = structuredClone(source);
  // Never a number a deleted actor had: its Timeline tracks, constraints and saved games would take the copy for it.
  copy.id = newGuid();
  copy.name = options?.keepFreeName && !names.has(source.name)
    ? source.name : uniqueActorName(names, duplicateBaseName(source.name));
  const componentIds = new Map(copy.components.map((component, index) => [
    component.id, `${copy.id}-${component.classId}-${index + 1}`,
  ]));
  const focusReferences = new Map([[source.id, copy.id], ...componentIds]);
  copy.components = copy.components.map((component) => remapFocusNeighbors({
    ...component,
    id: componentIds.get(component.id)!,
    ...(component.parentId ? { parentId: componentIds.get(component.parentId) ?? component.parentId } : {}),
    ...(component.classId === "DeformerComponent" && typeof component.properties.targetMeshComponentId === "string"
      ? { properties: { ...component.properties, targetMeshComponentId:
        componentIds.get(component.properties.targetMeshComponentId) ?? component.properties.targetMeshComponentId } } : {}),
    ...(component.classId === "MovementComponent" && typeof component.properties.colliderComponentId === "string"
      ? { properties: { ...component.properties, colliderComponentId:
        componentIds.get(component.properties.colliderComponentId) ?? component.properties.colliderComponentId } } : {}),
    ...(component.classId === "CableComponent" && (!component.properties.targetActorId || component.properties.targetActorId === source.id)
      ? { properties: {
        ...component.properties,
        targetActorId: component.properties.targetActorId ? copy.id : null,
        targetComponentId: typeof component.properties.targetComponentId === "string"
          ? componentIds.get(component.properties.targetComponentId) ?? component.properties.targetComponentId
          : null,
      } } : {}),
  }, focusReferences));
  const actorReferences = new Map([[source.id, copy.id]]);
  const componentReferences = new Map([[source.id, componentIds]]);
  Object.assign(copy, mapSceneActorValues(copy, (values) => remapScenePropertyReferences(values, actorReferences, componentReferences)));
  if (options && "parentId" in options) {
    copy.parentId = options.parentId ?? null;
  }
  if (options?.position) {
    copy.transform = { ...copy.transform, position: options.position };
  }
  return copy;
}

/** Duplicate a selection as one group, preserving connections within the copy. */
export function duplicateSceneActors(
  scene: SerializedScene,
  actorIds: readonly string[],
  sources: readonly SerializedActor[] = scene.actors,
): SerializedActor[] {
  // A paste brings its own sources: a name that is free here stays.
  const keepFreeName = sources !== scene.actors;
  // One set of names and one lookup for the whole group: copying a big selection must not walk the Scene per actor.
  const names = sceneActorNames(scene.actors);
  const sourcesById = new Map<string, SerializedActor>();
  for (const actor of sources) if (!sourcesById.has(actor.id)) sourcesById.set(actor.id, actor);
  const actorCopies = new Map<string, string>();
  const componentCopies = new Map<string, Map<string, string>>();
  const copies: SerializedActor[] = [];
  for (const id of new Set(actorIds)) {
    const source = sourcesById.get(id);
    if (!source) continue;
    const copy = duplicateActor(names, source, { keepFreeName });
    names.add(copy.name);
    actorCopies.set(source.id, copy.id);
    componentCopies.set(source.id, new Map(source.components.map((component, index) => [component.id, copy.components[index]!.id])));
    copies.push(copy);
  }
  const focusReferences = new Map([...actorCopies, ...[...componentCopies.values()].flatMap((ids) => [...ids])]);
  return copies.map((original) => mapSceneActorValues(original, (values) => remapScenePropertyReferences(values, actorCopies, componentCopies))).map((copy) => ({
    ...copy,
    parentId: copy.parentId ? actorCopies.get(copy.parentId) ?? copy.parentId : null,
    components: copy.components.map((component) => {
      if (isFocusTargetClass(component.classId)) return remapFocusNeighbors(component, focusReferences);
      if (component.classId === "RenderTargetCaptureComponent" && Array.isArray(component.properties.actorIds)) {
        return { ...component, properties: { ...component.properties, actorIds: component.properties.actorIds.map((id: unknown) => typeof id === "string" ? actorCopies.get(id) ?? id : id) } };
      }
      if (component.classId !== "PhysicsConstraintComponent" && component.classId !== "CableComponent") return component;
      const target = component.properties.targetActorId;
      if (typeof target !== "string" || !actorCopies.has(target)) return component;
      return {
        ...component,
        properties: {
          ...component.properties, targetActorId: actorCopies.get(target)!,
          ...(component.classId === "CableComponent" && typeof component.properties.targetComponentId === "string"
            ? { targetComponentId: componentCopies.get(target)?.get(component.properties.targetComponentId) ?? component.properties.targetComponentId }
            : {}),
        },
      };
    }),
  }));
}
