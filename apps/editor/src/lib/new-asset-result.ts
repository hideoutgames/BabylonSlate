/**
 * New Asset document factories: the `ImportResult` each creatable asset type
 * starts as, and Material Instances made from a parent Material.
 * `content-browser-helpers.ts` re-exports the names its importers use.
 */
import {
  createDataDefinitionAsset,
  createDataTreeAsset,
  createDefaultRenderTargetCaptureProperties,
  createDefaultCameraShakePayload,
  createDefaultCodeAsset,
  createDefaultCurveAssetPayload,
  normalizeCurveAssetPayload,
  createDefaultGlobalParameterCollection,
  createDefaultGlobalEventPayload,
  GLOBAL_EVENT_ASSET_TYPE,
  GLOBAL_PARAMETER_COLLECTION_ASSET_TYPE,
  createDefaultTimelineAsset,
  createDefaultTimelineClipAsset,
  timelineClipAssetSummaries,
  createDefaultRenderTargetPayload,
  curveKindForAssetType,
  createDefaultRenderTargetTexturePayload,
  createDefaultSaveGameDefinition,
  createEmptyScene,
  createDefaultSceneLayer,
  createDefaultWaterDefinition,
  createInputAssetPayload,
  createSceneStreamingActor,
  isInputAssetType,
  newGuid,
  type DataDefinitionAsset,
  type DataTreeAsset,
  type PhysicsWorldKind,
  type ViewportMode,
} from "@haptic/core";
import {
  ATLAS_TEXTURES_META,
  DOCUMENT_CHUNK_ID,
  atlasTextureGuids,
  createDefaultAudioChannelPayload,
  createDefaultAudioMixerPayload,
  createDefaultMigrationRegistry,
  createDefaultParticleEmitterPayload,
  createDefaultParticleSystemPayload,
  createDefaultSkyboxCreatorPayload,
  createDefaultSoundAttenuationPayload,
  createDefaultSpriteAnimationPayload,
  createDefaultBlendSpacePayload,
  createDefaultSpriteBlendSpacePayload,
  createDefaultSpritePayload,
  createDefaultTilemapPayload,
  createDefaultTilesetPayload,
  ensureTilesetTiles,
  spriteAnimationDependencyGuids,
  spriteAnimationDurationMs,
  type ImportResult,
  type SpriteAnimationFrame,
  type SpriteAnimationPayload,
} from "@haptic/assets";
import { createDefaultAnimGraph } from "@haptic/anim-graph";
import {
  createDefaultBehaviourTree,
  createDefaultBlackboard,
} from "@haptic/behaviour-tree";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  createDefaultMaterialInstanceDocument,
  createWaterMaterialDocument,
  materialInstanceDependencies,
  parseMaterialDomain,
  type MaterialDomain,
} from "@haptic/shader-graph";
import { createDefaultParticleGraphDocument } from "@haptic/particle-graph";
import { engineParentOf, walkAncestry } from "@haptic/editor-kit";
import { defaultActorClass, isLockedEngineClassId } from "@haptic/object-model";
import { defaultPropertiesFor } from "../panels/add-component-catalog";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry } from "../services/graph-validation";
import { classIdForGraphPath } from "../services/script-compiler";
import { assetHeaderDependencies } from "./asset-header-dependencies";
import { newAssetFileName } from "./class-asset-lookup";
import { isCodeClassName } from "./code-source";
import { codeTemplateSource } from "./code-template";
import type { CreatableAssetType } from "./content-browser-helpers";
import { defaultPrefabComponents } from "./prefab-preview";

export function defaultParentClassForType(
  type: CreatableAssetType,
): string | null {
  return type === "Class" ? "Object" : type === "Code" ? "Actor" : null;
}

export function buildNewAssetResult(options: {
  type: CreatableAssetType;
  name: string;
  guid: string;
  parentClass: string | null;
  parentOf?: (id: string) => string | null | undefined;
  /** The class name a Code parent's source declares, which a new Code child's `extends` names. */
  codeClassNameOf?: (classId: string) => string | undefined;
  /** A Class's or Code asset's class id, from the path it is written at (`classIdForAssetPath`); without it, `newAssetFileName`'s. */
  classId?: string;
  parentGraphs?: Record<string, import("@haptic/core").SerializedGraph>;
  /** New Material domain; pickers pass `particle` / `postProcess` / `landscape`. */
  materialDomain?: MaterialDomain;
  /** A new Surface Material starts as the starter Water Material (built-in water's look, wired from the water nodes). */
  waterMaterial?: boolean;
  /** A new Float, Vector or Color Curve starts as this curve instead of the default rise. */
  curve?: unknown;
  defaultDefinitionGuid?: string | null;
  dataDefinition?: DataDefinitionAsset;
  dataTree?: DataTreeAsset;
  /** A new Save Game takes its fields from this Data Definition. */
  saveGameDataDefinitionGuid?: string;
  /** A new Prefab or world Actor Class starts empty in a 2D scene, with the starter box in 3D. */
  viewportMode?: ViewportMode;
  /** The Physics World a new Class of a default actor starts its component for, as placing the actor does. */
  physicsWorld?: PhysicsWorldKind;
  /** A new 2D or 3D Timeline Clip's required Timeline Asset. */
  timelineAsset?: string;
  /** A new 3D Animation Graph's Skeleton (Create Animation Graph on a Skeleton or Model). */
  skeletonGuid?: string | null;
  /** A new Class's starting components (Create Actor), in place of its parent's defaults. */
  classComponents?: import("@haptic/core").SerializedComponent[];
  /** A new Scene's camera framing (`projectSceneCameraFraming`): a Pixel Art Optimized project's design resolution. */
  sceneCameraFraming?: import("@haptic/core").SceneCameraFraming | null;
  /** A new Sprite's Pixels per Unit: the project's. */
  pixelsPerUnit?: number;
}): ImportResult {
  const { type, name, guid, parentClass } = options;
  if (type === "DataDefinition" || type === "DataTree") {
    const payload = type === "DataDefinition"
      ? options.dataDefinition ?? createDataDefinitionAsset()
      : options.dataTree ?? createDataTreeAsset(options.defaultDefinitionGuid);
    const result = documentAsset(type, name, guid, { ...payload });
    result.dependencies = assetHeaderDependencies(type, result.payload);
    return result;
  }
  if (type === "RenderTarget") return documentAsset(type, name, guid, { ...createDefaultRenderTargetPayload() });
  if (type === "RenderTargetTexture") return documentAsset(type, name, guid, { ...createDefaultRenderTargetTexturePayload() });
  if (type === "Water") return documentAsset(type, name, guid, createDefaultWaterDefinition() as unknown as Record<string, unknown>);
  if (type === "Prefab") {
    const result = documentAsset(type, name, guid, { components: defaultPrefabComponents(options.viewportMode) });
    result.dependencies = assetHeaderDependencies(type, result.payload);
    return result;
  }

  if (type === "Scene") {
    const payload = createEmptyScene("3d", options.sceneCameraFraming) as unknown as Record<string, unknown>;
    payload.name = name;
    return {
      type: "Scene",
      name,
      guid,
      version: createDefaultMigrationRegistry().currentVersion("Scene"),
      dependencies: [],
      parentClass: null,
      payload,
      chunks: [
        {
          id: DOCUMENT_CHUNK_ID,
          kind: "document",
          mime: "application/json",
          data: new TextEncoder().encode(JSON.stringify(payload)),
        },
      ],
    };
  }

  if (type === "SceneLayer") {
    const payload = createDefaultSceneLayer() as unknown as Record<
      string,
      unknown
    >;
    payload.name = name;
    return {
      type: "SceneLayer",
      name,
      guid,
      version: createDefaultMigrationRegistry().currentVersion("SceneLayer"),
      dependencies: [],
      parentClass: null,
      payload,
      chunks: [
        {
          id: DOCUMENT_CHUNK_ID,
          kind: "document",
          mime: "application/json",
          data: new TextEncoder().encode(JSON.stringify(payload)),
        },
      ],
    };
  }

  if (type === "Class") {
    // The class id is the file stem; an engine id would be swallowed by the
    // locked engine class of that name at runtime.
    const classId = options.classId ?? classIdForGraphPath(newAssetFileName(type, name));
    if (isLockedEngineClassId(classId)) {
      throw new Error(`"${classId}" is an engine class name. Choose another Class name.`);
    }
    if (walkAncestry(parentClass ?? "Object", options.parentOf ?? engineParentOf).includes("SceneLayer")) {
      throw new Error("SceneLayer classes must be created as Scene Layer assets.");
    }
    const payload = createDefaultLogicGraphSerialized(defaultNodeRegistry(), {
      parentClass,
      parentOf: options.parentOf,
      parentGraphs: options.parentGraphs,
    }) as unknown as Record<
      string,
      unknown
    >;
    if (options.classComponents) {
      payload.components = structuredClone(options.classComponents);
    } else if (parentClass === "SceneStreamingActor") {
      payload.components = createSceneStreamingActor("prefab").components;
    } else if (parentClass === "RenderTargetCapture") {
      payload.components = [{ id: "prefab-capture", classId: "RenderTargetCaptureComponent", properties: { ...createDefaultRenderTargetCaptureProperties() } }];
    } else if (defaultActorClass(parentClass)) {
      // A Class of a default actor (a 2D Text Actor) starts with its component, as the placed actor does.
      const row = defaultActorClass(parentClass)!;
      const overlay = row.parent === "SceneLayerActor";
      payload.components = [{
        id: "prefab-default",
        classId: row.componentClassId,
        properties: overlay ? defaultPropertiesFor(row.componentClassId, "2d", "2d") : defaultPropertiesFor(row.componentClassId, options.physicsWorld),
      }];
    } else {
      // A world Actor Class whose lineage authored no components starts with them authored: the box in 3D, none in
      // a 2D scene. Play spawns exactly the authored list, so the Class shows what a spawned instance draws.
      const lineage = walkAncestry(parentClass ?? "Object", options.parentOf ?? engineParentOf);
      const inherits = lineage.some((id) => Array.isArray(options.parentGraphs?.[id]?.components));
      if (lineage.includes("Actor") && !lineage.includes("SceneLayerActor") && !inherits) {
        payload.components = defaultPrefabComponents(options.viewportMode);
      }
    }
    return {
      type: "Class",
      name,
      guid,
      version: 1,
      // Components name their assets, which the export closure needs before the first save.
      dependencies: options.classComponents ? assetHeaderDependencies("Class", payload, [], parentClass) : [],
      parentClass: parentClass ?? defaultParentClassForType(type),
      payload,
      chunks: [
        {
          id: DOCUMENT_CHUNK_ID,
          kind: "document",
          mime: "application/json",
          data: new TextEncoder().encode(JSON.stringify(payload)),
        },
      ],
    };
  }

  if (type === "Code") {
    // The source declares the class id (ASCII by `classIdForAssetPath`), made an identifier when it starts
    // with a digit (`2D_Door` → `_2D_Door`).
    const classId = options.classId ?? classIdForGraphPath(newAssetFileName(type, name));
    if (isLockedEngineClassId(classId) || engineParentOf(classId) !== undefined) {
      throw new Error(`"${classId}" is an engine class name. Choose another name.`);
    }
    const className = isCodeClassName(classId) ? classId : `_${classId}`;
    const parent = parentClass ?? defaultParentClassForType(type)!;
    const payload = createDefaultCodeAsset(codeTemplateSource(className, parent, options.parentOf, options.codeClassNameOf?.(parent) ?? parent));
    return { ...documentAsset(type, name, guid, payload as unknown as Record<string, unknown>), parentClass: parent };
  }

  if (type === "Sprite") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultSpritePayload(options.pixelsPerUnit) as unknown as Record<string, unknown>,
    );
  }

  if (type === "SpriteAnimation") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultSpriteAnimationPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "AnimationGraph3D" || type === "AnimationGraph2D") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultAnimGraph(name, {
        dimension: type === "AnimationGraph3D" ? "3d" : "2d",
        skeletonGuid: options.skeletonGuid ?? null,
      }) as unknown as Record<string, unknown>,
    );
  }

  if (type === "BlendSpace") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultBlendSpacePayload(options.skeletonGuid ?? null) as unknown as Record<string, unknown>,
    );
  }

  if (type === "SpriteBlendSpace") {
    return documentAsset(type, name, guid, createDefaultSpriteBlendSpacePayload() as unknown as Record<string, unknown>);
  }

  if (type === "Material") {
    const water = options.waterMaterial === true && (options.materialDomain ?? "surface") === "surface";
    const payload = (water ? createWaterMaterialDocument(name) : createDefaultMaterialDocument(
      name,
      options.materialDomain,
    )) as unknown as Record<string, unknown>;
    return documentAsset(type, name, guid, payload);
  }

  if (type === "MaterialInstance") {
    const payload = createDefaultMaterialInstanceDocument(name) as unknown as Record<string, unknown>;
    return documentAsset(type, name, guid, payload);
  }

  if (type === "MaterialFunction") {
    const payload = createDefaultMaterialFunctionDocument(
      name,
    ) as unknown as Record<string, unknown>;
    return documentAsset(type, name, guid, payload);
  }

  if (type === "Tileset") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultTilesetPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "Tilemap") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultTilemapPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "BehaviourTree") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultBehaviourTree(name) as unknown as Record<string, unknown>,
    );
  }

  if (type === "SaveGame") {
    const linked = options.saveGameDataDefinitionGuid;
    return documentAsset(type, name, guid, { ...createDefaultSaveGameDefinition(guid), ...(linked ? { dataDefinitionId: linked } : {}) });
  }

  if (type === "Blackboard") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultBlackboard(name) as unknown as Record<string, unknown>,
    );
  }

  if (type === "Enum" || type === "Structure" || type === "ScriptInterface") {
    const payload: Record<string, unknown> =
      type === "Enum"
        ? { kind: "enum", guid, name, members: [{ id: newGuid(), name: "None", value: 0 }] }
        : type === "Structure"
          ? { kind: "structure", guid, name, fields: [] }
          : { kind: "scriptInterface", guid, name, methods: [] };
    return {
      type,
      name,
      guid,
      version: 1,
      dependencies: [],
      parentClass: null,
      payload,
      chunks: [
        {
          id: DOCUMENT_CHUNK_ID,
          kind: "document",
          mime: "application/json",
          data: new TextEncoder().encode(JSON.stringify(payload)),
        },
      ],
    };
  }

  if (isInputAssetType(type)) {
    return documentAsset(type, name, guid, createInputAssetPayload(type) as unknown as Record<string, unknown>);
  }

  if (type === "AudioMixer") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultAudioMixerPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "AudioChannel") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultAudioChannelPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "Timeline") {
    return documentAsset(type, name, guid, createDefaultTimelineAsset() as unknown as Record<string, unknown>);
  }

  if (type === "TimelineClip2D" || type === "TimelineClip3D") {
    const clip = createDefaultTimelineClipAsset(options.timelineAsset ?? "");
    const result = documentAsset(type, name, guid, clip as unknown as Record<string, unknown>);
    // The header lists the clip at once, so its Timeline Asset shows it before the first save.
    return { ...result, payload: { ...result.payload, ...timelineClipAssetSummaries(clip, "") } };
  }

  if (type === GLOBAL_EVENT_ASSET_TYPE) {
    return documentAsset(type, name, guid, createDefaultGlobalEventPayload(name) as unknown as Record<string, unknown>);
  }

  if (type === GLOBAL_PARAMETER_COLLECTION_ASSET_TYPE) {
    return documentAsset(type, name, guid, createDefaultGlobalParameterCollection() as unknown as Record<string, unknown>);
  }

  if (type === "FloatCurve" || type === "VectorCurve" || type === "ColorCurve") {
    const kind = curveKindForAssetType(type) ?? "float";
    const payload = options.curve === undefined
      ? createDefaultCurveAssetPayload(kind)
      : normalizeCurveAssetPayload(kind, { curve: options.curve });
    return documentAsset(type, name, guid, payload as unknown as Record<string, unknown>);
  }

  if (type === "CameraShake") {
    return documentAsset(type, name, guid, createDefaultCameraShakePayload() as unknown as Record<string, unknown>);
  }

  if (type === "SoundAttenuation") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultSoundAttenuationPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "ParticleEmitter") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultParticleEmitterPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "ParticleGraph") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultParticleGraphDocument(name) as unknown as Record<string, unknown>,
    );
  }

  if (type === "ParticleSystem") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultParticleSystemPayload() as unknown as Record<string, unknown>,
    );
  }

  if (type === "SkyboxCreator") {
    return documentAsset(
      type,
      name,
      guid,
      createDefaultSkyboxCreatorPayload() as unknown as Record<string, unknown>,
    );
  }

  const exhaustive: never = type;
  throw new Error(`Unsupported creatable asset type: ${String(exhaustive)}`);
}

/** A Material Instance of `parent` that inherits its domain and depends on it. */
export function buildMaterialInstanceAssetResult(
  parent: { guid: string; payload?: Record<string, unknown> },
  guid: string,
  name: string,
): ImportResult {
  const document = {
    ...createDefaultMaterialInstanceDocument(name, parent.guid),
    domain: parseMaterialDomain(parent.payload?.domain),
  };
  return {
    ...documentAsset("MaterialInstance", name, guid, document as unknown as Record<string, unknown>),
    dependencies: materialInstanceDependencies(document).all,
  };
}

/** `base`, then `base_1`, … (the `_N` copy names) until `taken` rejects none. */
export function derivedAssetNameFor(base: string, taken: (name: string) => boolean): string {
  let name = base;
  for (let index = 1; taken(name); index += 1) name = `${base}_${index}`;
  return name;
}

/** A Sprite Animation's name from its first frame's: `Run_01` and `robot_walk0` name `Run` and `robot_walk`. */
export function spriteAnimationNameFor(frameName: string): string {
  return frameName.replace(/[\s_-]*\d+$/, "") || frameName;
}

/** `<Parent>_Instance`, then `<Parent>_Instance_1`, … until `taken` rejects none. */
export function materialInstanceNameFor(
  parentName: string,
  taken: (name: string) => boolean,
): string {
  return derivedAssetNameFor(`${parentName}_Instance`, taken);
}

/**
 * A Sprite Animation that plays `sources` in order, one frame each: a Sprite
 * becomes a Sprite frame (its pivot and collision), a Texture a Texture frame.
 */
export function buildSpriteAnimationAssetResult(
  sources: ReadonlyArray<{ guid: string; type: string }>,
  guid: string,
  name: string,
): ImportResult {
  const defaults = createDefaultSpriteAnimationPayload();
  const frames = sources.map((source): SpriteAnimationFrame => ({
    ...defaults.frames[0]!,
    ...(source.type === "Sprite" ? { spriteGuid: source.guid } : { textureGuid: source.guid }),
  }));
  const document: SpriteAnimationPayload = { ...defaults, frames: frames.length > 0 ? frames : defaults.frames };
  const result = documentAsset("SpriteAnimation", name, guid, document as unknown as Record<string, unknown>);
  return {
    ...result,
    payload: {
      ...result.payload,
      durationMs: spriteAnimationDurationMs(document),
      [ATLAS_TEXTURES_META]: atlasTextureGuids("SpriteAnimation", result.payload),
    },
    dependencies: spriteAnimationDependencyGuids(document),
  };
}

/**
 * The cell a Sheet animation starts with on a `width` × `height` Texture: square frames along a strip when one side
 * is a whole multiple of the other (frames side by side, or stacked), else the whole image as one frame. Unknown sizes
 * keep the default cell.
 */
export function sheetAnimationCell(width: number, height: number): { width: number; height: number } | null {
  if (!(width > 0) || !(height > 0)) return null;
  if (width >= height && width % height === 0) return { width: height, height };
  if (height > width && height % width === 0) return { width, height: width };
  return { width, height };
}

/** A Sheet Sprite Animation cutting a frame from every cell of `texture`, in reading order. */
export function buildSheetSpriteAnimationAssetResult(
  texture: { guid: string; payload?: Record<string, unknown> },
  guid: string,
  name: string,
): ImportResult {
  const defaults = createDefaultSpriteAnimationPayload();
  const width = Number(texture.payload?.width), height = Number(texture.payload?.height);
  const cell = sheetAnimationCell(width, height);
  const cells = cell ? Math.floor(width / cell.width) * Math.floor(height / cell.height) : 1;
  const document: SpriteAnimationPayload = {
    ...defaults,
    source: "sheet",
    sheet: { ...defaults.sheet, textureGuid: texture.guid, ...(cell ? { cellWidth: cell.width, cellHeight: cell.height } : {}) },
    frames: Array.from({ length: Math.max(1, cells) }, (_, index): SpriteAnimationFrame => ({ ...defaults.frames[0]!, cell: index + 1 })),
  };
  const result = documentAsset("SpriteAnimation", name, guid, document as unknown as Record<string, unknown>);
  return {
    ...result,
    payload: {
      ...result.payload,
      durationMs: spriteAnimationDurationMs(document),
      [ATLAS_TEXTURES_META]: atlasTextureGuids("SpriteAnimation", result.payload),
    },
    dependencies: spriteAnimationDependencyGuids(document),
  };
}

/** A Tileset slicing `texture`, sized from the Texture's header so its tiles are ready to paint. */
export function buildTilesetAssetResult(
  texture: { guid: string; payload?: Record<string, unknown> },
  guid: string,
  name: string,
): ImportResult {
  const width = Number(texture.payload?.width);
  const height = Number(texture.payload?.height);
  const defaults = createDefaultTilesetPayload();
  const document = ensureTilesetTiles({
    ...defaults,
    textureGuid: texture.guid,
    atlasWidth: width > 0 ? width : defaults.atlasWidth,
    atlasHeight: height > 0 ? height : defaults.atlasHeight,
  });
  const result = documentAsset("Tileset", name, guid, document as unknown as Record<string, unknown>);
  return {
    ...result,
    payload: { ...result.payload, [ATLAS_TEXTURES_META]: [texture.guid] },
    dependencies: [texture.guid],
  };
}

export function documentAsset(
  type: string,
  name: string,
  guid: string,
  payload: Record<string, unknown>,
): ImportResult {
  return {
    type,
    name,
    guid,
    version: createDefaultMigrationRegistry().currentVersion(type) || 1,
    dependencies: [],
    parentClass: null,
    payload,
    chunks: [
      {
        id: DOCUMENT_CHUNK_ID,
        kind: "document",
        mime: "application/json",
        data: new TextEncoder().encode(JSON.stringify(payload)),
      },
    ],
  };
}
