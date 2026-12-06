import { isClassAssetType } from "@haptic/core";
import { remapScenePropertyReferences } from "@haptic/core";
import {
  createActor,
  UI_CONTROL_2D_CLASS_IDS,
  OVERLAY_LAYOUT_CLASSES,
  type UIControl2DClassId,
  createMeshComponent,
  createSkyboxComponent,
  createSceneStreamingActor,
  createText3DComponent,
  identitySerializedTransform,
  isFocusTargetClass,
  isSceneLayerAnchorActor,
  isSceneLayerDeniedComponent,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
} from "@haptic/core";
import {
  humanizePropertyLabel,
  resolveActorTypeVisual,
  resolveTypeVisual,
  TablerCylinderIcon,
  walkAncestry,
  type TypeVisual,
} from "@haptic/editor-kit";
import { CircleIcon, MountainIcon, SpotlightIcon, SquareIcon, SunIcon, SunriseIcon, type LucideIcon } from "lucide-react";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import {
  authoredPrefabComponents,
  defaultPrefabComponents,
  instantiatePrefabComponents,
} from "./prefab-preview";
import { classIdFromClassAsset, classParentLookup } from "./content-browser-helpers";
import { mergedPrefabComponentsForClass } from "./prefab-instance-sync";
import { duplicateBaseName, uniqueSceneActorName } from "./scene-actor-names";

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
      classId: UIControl2DClassId | (typeof OVERLAY_LAYOUT_CLASSES)[number]
        | "2DAnchorComponent"
        | "2DScrollBoxComponent"
        | "2DVerticalBoxComponent"
        | "2DHorizontalBoxComponent"
        | "2DOverlayBoxComponent"
        | "2DSpacerComponent"
        | "2DJoystickComponent"
        | "2DPainterComponent"
        | "2DTextureComponent"
        | "2DMaterialComponent"
        | "2DButtonComponent"
        | "2DFocusTargetComponent"
        | "2DPanelComponent"
        | "2DPostProcessingPanelComponent"
        | "2DTextComponent"
        | "2DRichTextComponent";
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

const OVERLAY_PLACE_ACTORS: PlaceActorItem[] = [
  ...[...OVERLAY_LAYOUT_CLASSES, ...UI_CONTROL_2D_CLASS_IDS].map(classId => ({ id: `2d-${classId.slice(2).replace(/Component$/, "").toLowerCase()}`, title: humanizePropertyLabel(classId.replace(/Component$/, "")), category: "Overlay", kind: { type: "overlay-2d" as const, classId } })),
  { id: "scene-layer-switcher", title: "2D Scene Layer Actor Switcher", category: "Overlay", kind: { type: "scene-layer-switcher" } },
  { id: "2d-joystick", title: "2D Joystick", category: "Overlay", kind: { type: "overlay-2d", classId: "2DJoystickComponent" } },
  { id: "2d-painter", title: "2D Painter", category: "Overlay", kind: { type: "overlay-2d", classId: "2DPainterComponent" } },
  {
    id: "2d-anchor",
    title: "2D Anchor",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DAnchorComponent" },
  },
  {
    id: "2d-texture",
    title: "2D Texture",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DTextureComponent" },
  },
  {
    id: "2d-material",
    title: "2D Material",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DMaterialComponent" },
  },
  {
    id: "2d-button",
    title: "2D Button",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DButtonComponent" },
  },
  { id: "2d-focus-target", title: "2D Focus Target", category: "Overlay", kind: { type: "overlay-2d", classId: "2DFocusTargetComponent" } },
  {
    id: "2d-panel",
    title: "2D Panel",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DPanelComponent" },
  },
  {
    id: "post-processing-panel",
    title: "Post Processing Panel",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DPostProcessingPanelComponent" },
  },
  {
    id: "2d-text",
    title: "2D Text",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DTextComponent" },
  },
  {
    id: "2d-rich-text",
    title: "2D Rich Text",
    category: "Overlay",
    kind: { type: "overlay-2d", classId: "2DRichTextComponent" },
  },
];

export function placeActorsForHost(options: { overlay: boolean }): PlaceActorItem[] {
  if (!options.overlay) return ENGINE_PLACE_ACTORS;
  return [
    ...ENGINE_PLACE_ACTORS.filter(
      (item) =>
        item.kind.type !== "light" &&
        item.kind.type !== "hemispheric-fill" &&
        item.kind.type !== "light-2d" &&
        item.kind.type !== "camera" &&
        item.kind.type !== "skybox" && item.kind.type !== "water" &&
        item.kind.type !== "cable" &&
        item.kind.type !== "scene-streaming" &&
        item.kind.type !== "fog-volume" &&
        item.kind.type !== "decal" &&
        item.kind.type !== "reflection-probe" &&
        item.kind.type !== "render-target-capture",
    ),
    ...OVERLAY_PLACE_ACTORS,
  ];
}

/** Place Actors' default page, in display order; ids absent from the host are skipped. */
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
  "2d-text",
  "2d-button",
  "2d-panel",
  "2d-texture",
];

/** The core Scene Layer building blocks, shown first in a Scene Layer's Featured. */
const FEATURED_OVERLAY_FIRST: readonly string[] = [
  "2d-panel",
  "2d-text",
  "2d-rich-text",
  "2d-button",
  "2d-texture",
  "2d-material",
];

/**
 * Featured cards for a host. A Scene Layer features only its own 2D engine
 * types: never world actors, shapes or project assets.
 */
export function featuredPlaceActors(
  items: readonly PlaceActorItem[],
  options: { overlay: boolean },
): PlaceActorItem[] {
  if (options.overlay) {
    const overlayItems = items.filter((item) =>
      OVERLAY_PLACE_ACTORS.some((overlayItem) => overlayItem.id === item.id),
    );
    const rank = (item: PlaceActorItem) => {
      const index = FEATURED_OVERLAY_FIRST.indexOf(item.id);
      return index < 0 ? FEATURED_OVERLAY_FIRST.length : index;
    };
    return overlayItems
      .map((item, order) => ({ item, order }))
      .sort((a, b) => rank(a.item) - rank(b.item) || a.order - b.order)
      .map(({ item }) => item);
  }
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
  ) => { components?: SerializedComponent[] } | undefined;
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
        graphs: Record<string, { components?: SerializedComponent[] }>;
      }
    | undefined;
  return (guid) => {
    const asset = assetByGuid.get(guid);
    if (!asset?.path || asset.header.type !== "Class") return undefined;
    if (!shared) {
      const graphs: Record<string, { components?: SerializedComponent[] }> = {};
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
    // A Class that never authored components stays undefined: the placement
    // mode, not the Class, decides whether it gets the starter box.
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
 * Place Actors entries that share one component class but each get their own icon, keyed by kind: the shapes of a
 * MeshComponent, the 3D light kinds of a LightComponent and the 2D Global Light. A kind missing here shows its
 * component's icon (Box, Point Light, 2D Point Light).
 */
const SHAPE_ICONS: Record<string, [LucideIcon, string]> = {
  sphere: [CircleIcon, "Sphere"],
  cylinder: [TablerCylinderIcon, "Cylinder"],
  plane: [SquareIcon, "Plane"],
  ground: [MountainIcon, "Ground"],
};
const LIGHT_ICONS: Record<string, [LucideIcon, string]> = {
  directional: [SunriseIcon, "DirectionalLight"],
  spot: [SpotlightIcon, "SpotLight"],
};
const LIGHT_2D_ICONS: Record<string, [LucideIcon, string]> = {
  global: [SunIcon, "GlobalLight2D"],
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
    return withKindIcon(resolveTypeVisual({ classId: "LightComponent", family: "class" }), LIGHT_ICONS[kind.lightKind]);
  }
  if (kind.type === "hemispheric-fill") {
    return resolveTypeVisual({
      classId: "HemisphericFillLightComponent",
      family: "class",
    });
  }
  if (kind.type === "light-2d") return withKindIcon(resolveTypeVisual({ classId: "Light2DComponent", family: "class" }), LIGHT_2D_ICONS[kind.lightKind]);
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
  const finish = (actor: SerializedActor): SerializedActor =>
    applyOverlayPlace({ ...actor, name: uniqueSceneActorName(scene, actor.name) }, options?.overlay === true);
  if (kind.type === "scene-layer-switcher") return finish(createActor(id, "Scene Layer Actor Switcher", { classId: "SceneLayerActorSwitcher", transform, properties: { sceneLayerActors: [], initialIndex: 0 } }));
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
    return finish(createActor(id, item.title, {
      transform,
      components: [
        {
          id: `${id}-light`,
          classId: "LightComponent",
          properties: {
            ...defaultPropertiesFor("LightComponent"),
            lightKind: kind.lightKind,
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
    return finish(createActor(id, item.title, { classId: "RenderTargetCapture", transform, components: [{ id: `${id}-capture`, classId: "RenderTargetCaptureComponent", properties: defaultPropertiesFor("RenderTargetCaptureComponent") }] }));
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
          kind.components ?? defaultPrefabComponents(
            options?.overlay === true || scene.viewportMode === "2d" ? "2d" : "3d",
          ),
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
  return finish(createActor(id, "Empty", { transform }));
}

function applyOverlayPlace(
  actor: SerializedActor,
  overlay: boolean,
): SerializedActor {
  if (!overlay) return actor;
  return {
    ...actor,
    classId: actor.classId === "Actor" ? "SceneLayerActor" : actor.classId,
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
  if (isSceneLayerAnchorActor(copy)) {
    copy.transform = identitySerializedTransform();
  } else if (options?.position) {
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
