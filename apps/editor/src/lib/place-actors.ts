import { isClassAssetType } from "@haptic/core";
import { remapScenePropertyReferences } from "@haptic/core";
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
  placedActorClassId,
  sceneLayerActorClassId,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import {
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
import { mergedPrefabComponentsForClass, type PrefabTemplateGraph } from "./prefab-instance-sync";
import { duplicateBaseName, uniqueSceneActorName } from "./scene-actor-names";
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
      components?: SerializedComponent[];
    };

export type PlaceActorItem = {
  id: string;
  title: string;
  category: string;
  kind: PlaceActorKind;
};

export type PlaceActorsAssetSort = "name" | "type" | "folder";

/** What Place Actors shows when it reopens within a project session. */
export interface PlaceActorsView {
  search: string;
  category: string;
  /** Project asset types; empty shows every type. */
  typeFilters: string[];
  /** Containing folders; `""` shows every folder. */
  projectFolder: string;
  modelFolder: string;
  projectSort: PlaceActorsAssetSort;
  modelSort: PlaceActorsAssetSort;
  /** Body scroll offset in CSS pixels. */
  scrollTop: number;
}

const SHAPES = ["box", "sphere", "cylinder", "plane", "ground"] as const;
const LIGHTS = ["point", "directional", "spot"] as const;

export const ENGINE_PLACE_ACTORS: PlaceActorItem[] = [
  { id: "sprite", title: "Sprite", category: "Rendering", kind: { type: "sprite" } },
  { id: "mirror", title: "Mirror", category: "Rendering", kind: { type: "mirror" } },
  { id: "cable", title: "Cable", category: "Environment", kind: { type: "cable" } },
  { id: "render-target-capture", title: "Render Target Capture", category: "Camera", kind: { type: "render-target-capture" } },
  ...(["Ocean", "Lake", "River", "Puddle"] as const).map((kind) => ({ id: "water-" + kind.toLowerCase(), title: "Water " + kind, category: "Water", kind: { type: "water" as const, classId: "Water" + kind + "Component" } })),
  { id: "water-global", title: "Global Water Volume", category: "Water", kind: { type: "water", classId: "GlobalWaterVolumeComponent" } },
  { id: "water-removal", title: "Water Removal Volume", category: "Water", kind: { type: "water", classId: "WaterRemovalVolumeComponent" } },
  ...SHAPES.map((meshKind) => ({
    id: `shape-${meshKind}`,
    title: `${meshKind[0]!.toUpperCase()}${meshKind.slice(1)}`,
    category: "Shapes",
    kind: { type: "shape" as const, meshKind },
  })),
  ...LIGHTS.map((lightKind) => ({
    id: `light-${lightKind}`,
    title: `${lightKind[0]!.toUpperCase()}${lightKind.slice(1)} Light`,
    category: "Lights",
    kind: { type: "light" as const, lightKind },
  })),
  {
    id: "light-hemispheric-fill",
    title: "Hemispheric Fill",
    category: "Lights",
    kind: { type: "hemispheric-fill" as const },
  },
  ...(["point", "global"] as const).map((lightKind) => ({
    id: `light-2d-${lightKind}`,
    title: `2D ${lightKind === "point" ? "Point" : "Global"} Light`,
    category: "Lights",
    kind: { type: "light-2d" as const, lightKind },
  })),
  {
    id: "camera",
    title: "Camera",
    category: "Camera",
    kind: { type: "camera" },
  },
  {
    id: "skybox",
    title: "Skybox",
    category: "Environment",
    kind: { type: "skybox" },
  },
  {
    id: "fog-volume",
    title: "Fog Volume",
    category: "Environment",
    kind: { type: "fog-volume" },
  },
  {
    id: "decal",
    title: "Decal",
    category: "Environment",
    kind: { type: "decal" },
  },
  {
    id: "reflection-probe",
    title: "Reflection Probe",
    category: "Environment",
    kind: { type: "reflection-probe" },
  },
  {
    id: "text3d",
    title: "3D Text",
    category: "Environment",
    kind: { type: "text3d" },
  },
  {
    id: "scene-streaming",
    title: "Scene Streaming",
    category: "Environment",
    kind: { type: "scene-streaming" },
  },
  {
    id: "empty",
    title: "Empty Actor",
    category: "Empty",
    kind: { type: "empty" },
  },
  {
    id: "navmesh",
    title: "NavMesh",
    category: "Navigation",
    kind: { type: "navmesh" },
  },
  {
    id: "navmesh-blocker",
    title: "NavMesh Blocker",
    category: "Navigation",
    kind: { type: "navmesh-blocker" },
  },
  {
    id: "blocking-volume",
    title: "Blocking Volume",
    category: "Physics",
    kind: { type: "blocking-volume" },
  },
  {
    id: "audio",
    title: "Audio",
    category: "Audio",
    kind: { type: "audio" },
  },
  {
    id: "particle",
    title: "Particle",
    category: "Particles",
    kind: { type: "particle" },
  },
  {
    id: "tilemap",
    title: "Tilemap",
    category: "Rendering",
    kind: { type: "tilemap" },
  },
];

/** `2DVerticalBoxComponent` → `2d-vertical-box`. */
function overlayPlaceId(classId: string): string {
  if (classId === "2DPostProcessingPanelComponent") return "post-processing-panel";
  const name = classId.slice(2).replace(/Component$/, "").replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
  return `2d-${name}`;
}

/** A Scene Layer's built-in 2D elements, in taxonomy order, each in its home group. */
const OVERLAY_PLACE_ACTORS: PlaceActorItem[] = UI_ELEMENTS.map((entry) =>
  entry.key === SCENE_LAYER_SWITCHER_KEY
    ? { id: "scene-layer-switcher", title: entry.title, category: uiGroupLabel(entry.group), kind: { type: "scene-layer-switcher" as const } }
    : { id: overlayPlaceId(entry.key), title: entry.title, category: uiGroupLabel(entry.group), kind: { type: "overlay-2d" as const, classId: entry.key } },
);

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
 * (`applyOverlayPlace`), so an item that would lose any (lights, cameras, water, a Mirror, Scene Streaming) would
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

/** Place Actors' default page in a Scene, in display order; ids absent from the host are skipped. */
const FEATURED_PLACE_ACTOR_IDS: readonly string[] = [
  "empty",
  "shape-box",
  "shape-sphere",
  "shape-plane",
  "light-point",
  "light-directional",
  "camera",
  "skybox",
  "fog-volume",
  "decal",
  "reflection-probe",
  "water-lake",
  "audio",
  "particle",
];

/** A Scene's Featured cards. */
export function featuredPlaceActors(items: readonly PlaceActorItem[]): PlaceActorItem[] {
  const byId = new Map(items.map((item) => [item.id, item]));
  return FEATURED_PLACE_ACTOR_IDS.flatMap((id) => {
    const item = byId.get(id);
    return item ? [item] : [];
  });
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
  return assets
    .filter((asset) => PLACEABLE_PROJECT_TYPES.has(asset.header.type ?? "") && !(overlay && asset.header.type === "Water"))
    .filter((asset) => {
      if (!isClassAssetType(asset.header.type)) return true;
      const classId = classIdFromClassAsset({
        path: asset.path,
        header: { type: asset.header.type ?? "Class", name: asset.header.name },
      });
      const ancestry = walkAncestry(classId, parentOf);
      // A Code asset is placed only when it is an Actor (a component one is added to actors instead).
      if (asset.header.type === "Code" && !ancestry.includes("Actor")) return false;
      const overlayClass = ancestry.includes("SceneLayerActor");
      return overlay ? overlayClass : !overlayClass;
    })
    .map((asset) => ({
      id: `asset-${asset.header.guid}`,
      title: asset.header.name,
      category: asset.header.type === "Model" ? "Models" : "Project",
      kind: {
        type: "asset" as const,
        name: asset.header.name,
        guid: asset.header.guid,
        path: asset.path,
        assetType: asset.header.type,
        classId:
          isClassAssetType(asset.header.type)
            ? classIdFromClassAsset({
                path: asset.path,
                header: { type: asset.header.type ?? "Class", name: asset.header.name },
              })
            : undefined,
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
    return resolveTypeVisual({ assetType: kind.assetType });
  }
  return resolveActorTypeVisual({ classId: "Actor" });
}

/** Undo merge key a placement and its rest on a surface share. */
export function placementMergeKey(actorId: string): string {
  return `place:${actorId}`;
}

export function nextActorId(scene: SerializedScene): string {
  let index = 1;
  while (scene.actors.some((actor) => actor.id === `actor-${index}`)) {
    index += 1;
  }
  return `actor-${index}`;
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
    return finish(createActor(id, kind.meshKind, {
      transform: floor
        ? { ...transform, position: [transform.position[0], 0, transform.position[2]] }
        : transform,
      components: [createMeshComponent(`${id}-mesh`, kind.meshKind)],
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
          properties: defaultPropertiesFor("NavMeshComponent"),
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
    const component = createMeshComponent(`${id}-mesh`, "box");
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
  options?: {
    position?: [number, number, number];
    parentId?: string | null;
  },
): SerializedActor {
  const copy = structuredClone(source);
  copy.id = nextActorId(scene);
  copy.name = uniqueSceneActorName(scene, duplicateBaseName(source.name));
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
  if (copy.properties) copy.properties = remapScenePropertyReferences(copy.properties, actorReferences, componentReferences) as Record<string, unknown>;
  copy.components = copy.components.map(component => ({ ...component,
    properties: remapScenePropertyReferences(component.properties, actorReferences, componentReferences) as Record<string, unknown>,
  }));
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
  // Source ids may overlap freshly allocated destination ids on cross-scene
  // paste. Reserve them until every reference has been remapped exactly once.
  const destinationIds = new Set(scene.actors.map((actor) => actor.id));
  let next = { ...scene, actors: [...scene.actors, ...sources
    .filter((actor) => !destinationIds.has(actor.id))
    .map((actor) => ({ ...actor, name: "" }))] };
  const actorCopies = new Map<string, string>();
  const componentCopies = new Map<string, Map<string, string>>();
  const copies: SerializedActor[] = [];
  for (const id of new Set(actorIds)) {
    const source = sources.find((actor) => actor.id === id);
    if (!source) continue;
    const copy = duplicateSceneActor(next, source);
    actorCopies.set(source.id, copy.id);
    componentCopies.set(source.id, new Map(source.components.map((component, index) => [component.id, copy.components[index]!.id])));
    copies.push(copy);
    next = { ...next, actors: [...next.actors, copy] };
  }
  const focusReferences = new Map([...actorCopies, ...[...componentCopies.values()].flatMap((ids) => [...ids])]);
  return copies.map((copy) => ({
    ...copy,
    parentId: copy.parentId ? actorCopies.get(copy.parentId) ?? copy.parentId : null,
    ...(copy.properties ? { properties: remapScenePropertyReferences(copy.properties, actorCopies, componentCopies) as Record<string, unknown> } : {}),
    components: copy.components.map((original) => {
      const component = { ...original, properties: remapScenePropertyReferences(original.properties, actorCopies, componentCopies) as Record<string, unknown> };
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
