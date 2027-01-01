import {
  TIMELINE_CLIPS_META,
  curveKindForAssetType,
  normalizeCurveAssetPayload,
  normalizeGlobalParameterCollection,
  GLOBAL_PARAMETER_COLLECTION_ASSET_TYPE,
  GLOBAL_EVENT_ASSET_TYPE,
  normalizeGlobalEventPayload,
  normalizeDataDefinitionAsset,
  normalizeDataTreeAsset,
  isTimelineClipAssetType,
  normalizeTimelineAsset,
  normalizeTimelineClipAsset,
  timelineClipAssetSummaries,
  timelineClipSummaries,
} from "@haptic/core";
import type {
  AssetDocumentKind,
  SerializedGraph,
  SerializedScene,
  SerializedSceneLayer,
} from "@haptic/core";
import {
  assetTypeForDocumentKind,
  classHeaderMeta,
  isInputAssetType,
  normalizeInputAssetPayload,
  normalizePrefab,
  normalizeRenderTargetPayload,
} from "@haptic/core";
import {
  ATLAS_REFERRER_TYPES,
  ATLAS_TEXTURES_META,
  atlasTextureGuids,
  DOCUMENT_CHUNK_ID,
  isEnvironmentTexturePayload,
  spriteAnimationHeaderSummary,
  stripAssetFileSuffix,
  type EncodableChunk,
  type HassetHeader,
  animationHeaderSummary,
  modelHeaderSummary,
  normalizeAudioChannelPayload,
  normalizeAudioMixerPayload,
  normalizeAudioPayload,
  normalizeBlendSpacePayload,
  normalizeSpriteBlendSpacePayload,
} from "@haptic/assets";
import { isCarriedChunk } from "@haptic/assets/hasset";
import { parseBlackboardDocument } from "@haptic/behaviour-tree";
import { materialHeaderMeta } from "../lib/material-asset-filters";
import { EMBEDDED_SCRIPT_HEADER_META, embeddedScriptHeaderMeta } from "../lib/embedded-script-header";
import { SCENE_LAYER_CANVAS_HEADER_META, sceneLayerCanvasHeaderMeta } from "../lib/scene-layer-canvas-header";
import { withPlacedCustomEventMembers } from "./graph-class-symbols";
import { animGraphEnumVariables } from "../lib/anim-graph-catalog";
import { asEnumAsset, asStructureAsset } from "../lib/type-asset-payload";
import { functionCalls, functionNodes, latentFunctionKey, type NodeRegistry } from "@haptic/scripting";

/** What a graph Class's header reads beyond its own graph (`classHeaderContextForSave`). */
export interface ClassHeaderContext {
  /** The Class's class id. */
  classId: string;
  /** The latent functions of the project (`latentFunctionKey`), the Class's own included. */
  latentFunctions: ReadonlySet<string>;
  /** Which nodes wait by themselves. */
  registry: NodeRegistry;
  /** A Function Library's functions that need a running game, by name: the first node that does (`GraphClassMember.needsGame`). */
  gameFunctions: ReadonlyMap<string, string>;
}

/**
 * `graph` with each of its own functions that waits marked `async`, as a Code class's `async` method is, with what it
 * calls where that decides whether it waits, and a library's that needs a running game with the node that does.
 */
function withFunctionFacts(graph: SerializedGraph, { classId, latentFunctions, registry, gameFunctions }: ClassHeaderContext): SerializedGraph {
  return {
    ...graph,
    members: graph.members?.map((member) => {
      if (member.kind !== "function") return member;
      const needsGame = gameFunctions.get(member.name), calls = functionCalls(functionNodes(graph.functionGraphs?.[member.id]), registry);
      return {
        ...member,
        ...(latentFunctions.has(latentFunctionKey(classId, member.name)) ? { async: true as const } : {}),
        ...(calls?.length ? { calls } : {}),
        ...(needsGame ? { needsGame } : {}),
      };
    }),
  };
}

/** An Animation Graph's Enum variables, which the Class graphs naming them take their Enum from while it is closed. */
function animGraphVariablesMeta(content: unknown): { variables: Array<{ name: string; typeId: "enum"; typeClassId: string }> } | undefined {
  const variables = Object.entries(animGraphEnumVariables(content)).map(([name, typeClassId]) => ({ name, typeId: "enum" as const, typeClassId }));
  return variables.length > 0 ? { variables } : undefined;
}

export function headerMetaForSave(
  type: string,
  content:
    | SerializedScene
    | SerializedSceneLayer
    | SerializedGraph
    | Record<string, unknown>,
  classContext?: ClassHeaderContext,
): Record<string, unknown> | undefined {
  // Sheets render indexed values without loading one document per visible row.
  // This header snapshot is always derived from the body being saved.
  if (type === "DataDefinition") return { ...normalizeDataDefinitionAsset(content) };
  if (type === "DataTree") return { ...normalizeDataTreeAsset(content) };
  const curveKind = curveKindForAssetType(type);
  if (curveKind) return { ...normalizeCurveAssetPayload(curveKind, content) };
  // Pin dropdowns and the Play catalog read a collection's parameters without loading it.
  if (type === GLOBAL_PARAMETER_COLLECTION_ASSET_TYPE) return { ...normalizeGlobalParameterCollection(content) };
  // Add Node, hydration and Play read a Global Event's name and fields without loading it.
  if (type === GLOBAL_EVENT_ASSET_TYPE) return { ...normalizeGlobalEventPayload(content) };
  // A Blackboard's keys type the values Behaviour Trees hold of them.
  if (type === "Blackboard") {
    return { keys: (parseBlackboardDocument(content)?.keys ?? []).map((key) => ({ name: key.name, type: key.type })) };
  }
  if (type === "Timeline") return { ...normalizeTimelineAsset(content) };
  // A clip asset lists its one clip as Scene headers list theirs; the index names it after the asset.
  if (isTimelineClipAssetType(type)) return timelineClipAssetSummaries(normalizeTimelineClipAsset(content), "");
  // The registry indexes which clips each Timeline Asset holds from these, without loading the scenes.
  if (type === "Scene" || type === "SceneLayer") {
    const clips = (content as { timelineClips?: SerializedScene["timelineClips"] }).timelineClips;
    // Add Node offers a SceneLayerScript's members to other graphs from this summary, without loading the layer.
    const script = type === "SceneLayer" ? embeddedScriptHeaderMeta(content) : undefined;
    const canvas = type === "SceneLayer" ? sceneLayerCanvasHeaderMeta(content) : undefined;
    if (!clips?.length && !script && !canvas) return undefined;
    return {
      ...(clips?.length ? { [TIMELINE_CLIPS_META]: timelineClipSummaries(clips) } : {}),
      ...(script ? { [EMBEDDED_SCRIPT_HEADER_META]: script } : {}),
      ...(canvas ? { [SCENE_LAYER_CANVAS_HEADER_META]: canvas } : {}),
    };
  }
  if (isInputAssetType(type)) {
    const input = normalizeInputAssetPayload(type, content);
    return { valueType: input.valueType };
  }
  // Collision hulls stay in the document chunk; the header carries the rest and their count.
  if (type === "Model") return modelHeaderSummary(content);
  // The root motion track stays in the document chunk; the header names its bone.
  if (type === "Animation") return animationHeaderSummary(content);
  const materialMeta = materialHeaderMeta(
    type,
    content as Record<string, unknown>,
  );
  if (materialMeta) return materialMeta;
  // Closed Prefabs sync placed instances and place new ones from the header alone.
  if (type === "Prefab") return { ...normalizePrefab(content) };
  if (type === "Class") {
    const declared = withPlacedCustomEventMembers(content as SerializedGraph);
    // A function that waits returns a Promise to Code, which `async` tells it (`codeIdeGraphClasses`).
    const graph = classContext ? withFunctionFacts(declared, classContext) : declared;
    return classHeaderMeta(
      graph as {
        members?: Array<{
          id?: string;
          kind: string;
          name: string;
          typeId?: string;
          typeClassId?: string;
          functionId?: string;
          assetGuid?: string;
          overridable?: boolean;
          pure?: boolean;
          implementsInterface?: { assetGuid: string; methodId: string };
          overrides?: { classId: string; memberId: string };
          pins?: Array<{
            name: string;
            typeId?: string;
            direction?: "in" | "out";
            typeClassId?: string;
            unit?: string;
          }>;
          unit?: string;
        }>;
      },
    );
  }
  // Closed Structures and Enums supply their fields and members to type catalogs,
  // data reads and dependency collection.
  if (type === "Structure") return { ...asStructureAsset(content as Record<string, unknown>) };
  if (type === "Enum") return { ...asEnumAsset(content as Record<string, unknown>) };
  if (type === "ScriptInterface") {
    const payload = content as {
      guid?: string;
      name?: string;
      methods?: Array<{
        name: string;
        pins: Array<{
          name: string;
          typeId: string;
          direction: "in" | "out";
          typeClassId?: string;
        }>;
      }>;
    };
    return {
      guid: typeof payload.guid === "string" ? payload.guid : "",
      name: typeof payload.name === "string" ? payload.name : "Interface",
      methods: Array.isArray(payload.methods) ? payload.methods : [],
    };
  }
  // An Audio Channel's Routing window reads the other channels, the mixer and the sounds' routing without loading them.
  if (type === "AudioChannel") return { ...normalizeAudioChannelPayload(content) };
  if (type === "AudioMixer") return { ...normalizeAudioMixerPayload(content) };
  if (type === "Audio") {
    const { audioChannelGuid, soundAttenuationGuid } = normalizeAudioPayload(content);
    return { audioChannelGuid, soundAttenuationGuid };
  }
  // A Render Target Texture's Preview reads the frame of the closed Render Target it samples.
  if (type === "RenderTarget") return { ...normalizeRenderTargetPayload(content) };
  // Animation Graphs resolve a Blend Space Player's samples from the header, without loading the Blend Space.
  if (type === "BlendSpace") return { ...normalizeBlendSpacePayload(content) };
  if (type === "SpriteBlendSpace") return { ...normalizeSpriteBlendSpacePayload(content) };
  // An actor's Inspector compares a closed graph's Skeleton with its Model's.
  if (type === "AnimationGraph3D") {
    const { skeletonGuid } = content as { skeletonGuid?: unknown };
    return { skeletonGuid: typeof skeletonGuid === "string" && skeletonGuid ? skeletonGuid : null, ...animGraphVariablesMeta(content) };
  }
  if (type === "AnimationGraph2D") return animGraphVariablesMeta(content);
  // The clip catalog, Animation Graph previews and event lists read a closed Sprite Animation's frames and events.
  if (type === "SpriteAnimation") {
    return {
      ...spriteAnimationHeaderSummary(content),
      [ATLAS_TEXTURES_META]: atlasTextureGuids(type, content as Record<string, unknown>),
    };
  }
  if (ATLAS_REFERRER_TYPES.has(type)) {
    // The registry reads a referrer's atlases from its header, never its document.
    return { [ATLAS_TEXTURES_META]: atlasTextureGuids(type, content as Record<string, unknown>) };
  }
  return undefined;
}

/** Environment cube fields the registry rewrites when a Face Size change converts the `.hdr` again. */
const ENVIRONMENT_TEXTURE_STATE_KEYS = [
  "container",
  "encoding",
  "width",
  "height",
  "mipLevels",
  "hasIrradiance",
  "hdrFaceSize",
] as const;

/** Texture payload fields owned by the registry's encode queue, not the document. */
const TEXTURE_ENCODE_STATE_KEYS = [
  "compressionState",
  "ktx2ChunkId",
  "encodeError",
  "encodeWallMs",
  "ktx2Width",
  "ktx2Height",
  "ktx2BlockAlign",
  "ktx2Sha256",
] as const;

/**
 * An open Texture document keeps the payload it opened with, but encodes can
 * commit meanwhile. Saving takes these fields from the file (absent stays
 * absent) so `ktx2ChunkId` never points back at a superseded encode.
 */
export function withSavedTextureEncodeState(
  content: Record<string, unknown>,
  saved: Record<string, unknown>,
): Record<string, unknown> {
  const next = { ...content };
  const keys = isEnvironmentTexturePayload(saved)
    ? [...TEXTURE_ENCODE_STATE_KEYS, ...ENVIRONMENT_TEXTURE_STATE_KEYS]
    : TEXTURE_ENCODE_STATE_KEYS;
  for (const key of keys) {
    if (key in saved) next[key] = saved[key];
    else delete next[key];
  }
  return next;
}

/** sha256 of the KTX2 chunk a Texture's header commits to (`ktx2ChunkId`), if any. */
export function committedKtx2Sha256(header: Pick<HassetHeader, "payload" | "chunks"> | undefined): string | null {
  const id = header?.payload.ktx2ChunkId;
  return header?.chunks.find((chunk) => chunk.id === id)?.sha256 ?? null;
}

/**
 * What a rewrite supplies itself, for `storeDocumentBytes` to verify against
 * the file: the document body and every chunk it did not carry over.
 */
export function suppliedChunkIds(chunks: readonly EncodableChunk[]): string[] {
  return [DOCUMENT_CHUNK_ID, ...chunks.filter((chunk) => !isCarriedChunk(chunk)).map((chunk) => chunk.id)];
}

export function fallbackDocumentType(kind: AssetDocumentKind): string {
  return assetTypeForDocumentKind(kind);
}

/**
 * The header name a save writes: the name the file holds (the asset's display name, which New Asset,
 * Rename, Duplicate and Import set), or for a file without one its file stem.
 */
export function storedAssetName(existing: { name?: string } | null | undefined, path: string): string {
  return existing?.name?.trim() || assetName(path);
}

export function assetName(path: string): string {
  const file = path.split("/").pop() ?? path;
  return stripAssetFileSuffix(file) || file.replace(/\.hasset$/, "");
}

export function parentDir(path: string): string {
  return path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
}
