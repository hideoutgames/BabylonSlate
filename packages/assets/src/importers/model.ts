import { bakeOccluderFromMesh } from "../occluder-bake";
import { packGltfTriangles, readGltfPositionBounds, readGltfTriangles } from "../glb-geometry";
import { GLTF_MAX_REPEATED_HULL_VERTICES } from "../import-limits";
import { gltfGeometryDecodersReady } from "../gltf-geometry-decoders";
import { createDefaultMaterialDocument, createImportedMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { normalizeAnimationPayload } from "../animation-payload";
import { newAssetGuid } from "../guid";
import { sniffSourceImageSize } from "../image-size";
import { shouldCompressTexture } from "../texture-compression";
import { textureMapName } from "../texture-map-name";
import { TEXTURE_WRAP_LABELS } from "../texture-sampler";
import { MATERIAL_PAYLOAD_VERSION } from "../migration";
import { cookGeneratedCollisionFromTriangles, type ModelSimpleCollider } from "../simple-collision";
import { normalizeModelPayload, DEFAULT_MODEL_IMPORT_SCALE } from "../model-payload";
import { normalizeSkeletonPayload } from "../skeleton-payload";
import { findMatchingSkeleton } from "../skeleton-match";
import { nextCopyName } from "../unique-names";
import { withoutColorProfile } from "./image-color-profile";
import type { ImportOptions, ImportResult } from "./types";
import { baseName, extensionOf } from "./util";
import { importedCollisionChunk } from "../imported-collision";
import { takeGltfCollision } from "./gltf-collision";
import { repeatInstancedNodes } from "./gltf-instancing";
import { importedGltfMaterial } from "./gltf-material";
import { readGltfTextureMotion } from "./gltf-texture-motion";
import { gltfLeftOutNotices, relaxRequiredExtensions, takeHiddenMeshes } from "./gltf-left-out";
import { assertGltfFile, assertGltfParts } from "./gltf-validity";
import { assertImageSizeWithinLimits, hasImageSignature } from "./image";
import {
  assertGltfPrimitiveLimits,
  CONVERTED_FROM,
  ingestGltfForImport,
  parseGlbForBrowse,
  encodeGlbJsonBin,
  splitGlbJsonBin,
  type GlbBrowseParse,
  type GltfTextureSampler,
} from "./glb-parse";

export const MODEL_EXTENSIONS = new Set(["glb", "gltf"]);

const UNSUPPORTED_MODEL_FORMAT =
  "Models must be GLB or glTF. The Content Browser converts FBX, OBJ and STL to GLB on import; other DCC formats are not supported.";

/**
 * Models import as a Model asset plus browsable Material / Texture / Animation
 * dependents. GLB/glTF parse enough of the container for CB headers and
 * embedded albedo images; mesh runtime fidelity can stay thin until Play.
 *
 * Imported materials are authored Material documents from the start, seeded
 * with the albedo texture, so opening one shows an editable graph rather than
 * an empty settings tab.
 */

/** The Material of a file without materials: its image if it has one, else plain grey or the meshes' vertex colors. */
function importedMaterialPayload(
  name: string,
  textureGuid: string | undefined,
  hasVertexColors: boolean,
): Record<string, unknown> {
  // With no image there is nothing to sample, and a sampler with no image reads black.
  const document = textureGuid
    ? createImportedMaterialDocument({ textureGuid, shadingModel: "pbr" })
    : createDefaultMaterialDocument(name);
  if (hasVertexColors && !textureGuid) {
    const base = document.edges.find((edge) => edge.targetPinId === "baseColor")!;
    const color = document.nodes.find((node) => node.id === base.sourceNodeId)!;
    Object.assign(color, { type: "input.vertexColor", properties: {} });
    base.sourcePinId = "rgb";
  }
  return { ...document, name } as unknown as Record<string, unknown>;
}

export async function importModel(
  bytes: Uint8Array,
  options: ImportOptions,
): Promise<ImportResult[]> {
  const extension = extensionOf(options.fileName);
  if (!MODEL_EXTENSIONS.has(extension)) {
    throw new Error(UNSUPPORTED_MODEL_FORMAT);
  }
  const name = baseName(options.fileName);
  assertGltfFile(options.fileName, bytes);
  const ingested = ingestGltfForImport(options.fileName, bytes, options.sidecars);

  const importScale =
    typeof options.modelImportScale === "number" &&
    Number.isFinite(options.modelImportScale) &&
    options.modelImportScale > 0
      ? options.modelImportScale
      : DEFAULT_MODEL_IMPORT_SCALE;
  // The colliders and occluder read the geometry synchronously and decode meshopt data, so the import waits for the
  // decoder first.
  await gltfGeometryDecodersReady();
  const file = splitGlbJsonBin(ingested.bytes);
  if (!file) throw new Error(UNSUPPORTED_MODEL_FORMAT);
  assertGltfPrimitiveLimits(file.json);
  assertGltfParts(file.json, file.bin);
  const relaxed = relaxRequiredExtensions(file.json), repeated = repeatInstancedNodes(file.json, file.bin);
  const glb = relaxed || repeated !== null ? encodeGlbJsonBin(file.json, file.bin) : ingested.bytes;
  // The file's own collision leaves the source before anything reads what the Model draws.
  const source = takeGltfCollision(glb, importScale);

  const drawn = splitGlbJsonBin(source.bytes)!;
  if (takeHiddenMeshes(drawn.json)) source.bytes = encodeGlbJsonBin(drawn.json, drawn.bin);
  const browse = parseGlbForBrowse(source.bytes);
  if (!browse) {
    throw new Error(UNSUPPORTED_MODEL_FORMAT);
  }
  return importFromBrowse(
    name,
    source.bytes,
    browse,
    importScale,
    source.colliders,
    options.skeletons,
    (repeated ?? 0) > GLTF_MAX_REPEATED_HULL_VERTICES,
    typeof (file.json.asset as { extras?: Record<string, unknown> } | undefined)?.extras?.[CONVERTED_FROM] === "string",
  );
}

/** The names one file's assets take, by type: assets of different types share a name (`AssetRegistry.freeAssetName`). */
type UsedImportNames = Map<ImportResult["type"], string[]>;

function uniqueImportName(type: ImportResult["type"], base: string, usedNames: UsedImportNames): string {
  const used = usedNames.get(type) ?? [];
  const name = nextCopyName(base, used);
  usedNames.set(type, [...used, name]);
  return name;
}

/** What tells the Textures of one image apart in their names: `_Clamp`, `_Mirror_V`, `_Nearest`; nothing for the plain one. */
function samplerSuffix({ nearest, settings }: GltfTextureSampler): string {
  const { wrapU, wrapV, mipmaps } = settings ?? {};
  const wraps = wrapU === wrapV ? [wrapU && TEXTURE_WRAP_LABELS[wrapU]] : [wrapU && `${TEXTURE_WRAP_LABELS[wrapU]}_U`, wrapV && `${TEXTURE_WRAP_LABELS[wrapV]}_V`];
  return [...wraps, nearest && "Nearest", mipmaps && "Mipmaps"].flatMap((word) => word ? [`_${word}`] : []).join("");
}

/**
 * Gives a Texture its Materials sample only as Data the Usage of what it holds: Normal where one reads a normal map
 * from it, else Mask (occlusion, roughness, metalness, specular strength). One that any of them samples as Color stays
 * Albedo, and Pixel Art stays as it is.
 *
 * `imageNames`: the file each Texture came from, where the model was made from a file whose format does not say which way
 * green points (FBX, OBJ). A normal map marked `dx` has Flip Green Channel on then, as one imported alone has; glTF wants
 * green up whatever a name says. Returns the names of those Textures.
 */
function giveDataUsages(results: readonly ImportResult[], imageNames: ReadonlyMap<string, string> | null): string[] {
  const usages = new Map<unknown, string>();
  for (const { type, payload } of results) {
    if (type !== "Material") continue;
    const { nodes, edges } = payload as unknown as MaterialDocument;
    for (const { id, type, properties } of nodes) {
      if (type !== "texture.sample") continue;
      const normal = edges.some((edge) => edge.sourceNodeId === id && edge.targetPinId === "packed");
      const usage = properties.colorSpace !== "data" ? "albedo" : normal ? "normal" : "orm";
      const known = usages.get(properties.textureGuid);
      usages.set(properties.textureGuid, known === "albedo" || (known === "normal" && usage === "orm") ? known : usage);
    }
  }
  const turned: string[] = [];
  for (const result of results) {
    if (result.type !== "Texture" || result.payload.usage !== "albedo") continue;
    const usage = usages.get(result.guid) ?? "albedo", image = usage === "normal" ? imageNames?.get(result.guid) : undefined;
    const greenDown = image !== undefined && textureMapName(baseName(image))?.greenDown === true;
    result.payload = { ...result.payload, usage, ...(greenDown ? { flipGreenChannel: true } : {}) };
    if (greenDown) turned.push(result.name);
  }
  return turned;
}

function importFromBrowse(
  name: string,
  bytes: Uint8Array,
  browse: GlbBrowseParse,
  importScale: number,
  fileColliders: readonly ModelSimpleCollider[],
  skeletons: ImportOptions["skeletons"] = [],
  tooManyCopies = false,
  converted = false,
): ImportResult[] {
  const results: ImportResult[] = [];
  const usedNames: UsedImportNames = new Map();
  /** Per glTF texture: the Texture asset it became, or empty for one that no import reads. */
  const textureGuids = browse.textureImages.map(() => "");
  let firstTexture: string | undefined;
  const imageNames = new Map<string, string>();

  for (const [index, image] of browse.images.entries()) {
    // One in a format no import reads (KTX2, AVIF) would be a Texture that shows nothing; a notice names it instead.
    if (!hasImageSignature(image.bytes)) continue;
    const chunks = [{ id: "pixels", kind: "pixels", mime: image.mime, data: withoutColorProfile(image.bytes) }];
    // Recorded like an image import's, so Downsample, encode padding and
    // overlay sizes use the source size rather than the encoded one.
    const size = sniffSourceImageSize(image.bytes);
    assertImageSizeWithinLimits(size, `the model's image ${image.name}`);
    // The file samples each use of an image its own way, and a Texture is sampled one way: one for each way.
    const ways = new Map<string, { sampler: GltfTextureSampler; readers: number[] }>();
    for (const [texture, source] of browse.textureImages.entries()) {
      if (source !== index) continue;
      const sampler = browse.textureSamplers[texture]!, key = JSON.stringify(sampler);
      if (!ways.has(key)) ways.set(key, { sampler, readers: [] });
      ways.get(key)!.readers.push(texture);
    }
    if (ways.size === 0) ways.set("", { sampler: { nearest: false, settings: null }, readers: [] });
    for (const { sampler, readers } of ways.values()) {
      const guid = newAssetGuid();
      firstTexture ??= guid;
      imageNames.set(guid, image.name);
      for (const texture of readers) textureGuids[texture] = guid;
      // A nearest-filtered image (a pixel-art palette) keeps its exact texels: no compression, mipmaps or LOD.
      const usage = sampler.nearest ? "pixelArt" : "albedo";
      results.push({
        type: "Texture",
        name: uniqueImportName("Texture", `${name}_${image.name}${ways.size > 1 ? samplerSuffix(sampler) : ""}`, usedNames),
        guid,
        version: 1,
        dependencies: [],
        parentClass: null,
        payload: {
          usage,
          ...(size ? { width: size.width, height: size.height } : {}),
          ...(shouldCompressTexture(usage) ? { compressionState: "pending" } : {}),
          ...sampler.settings,
        },
        chunks,
      });
    }
  }

  const materialGuids: string[] = [];
  const emptyMaterialSlots = new Set<number>();
  // A clip that only moves textures plays in their Materials, which an Animation could not do.
  const motion = readGltfTextureMotion(bytes, browse);
  // The default Material fills a mesh's missing one; a file with nothing to draw (an animation library) gets none.
  if (browse.materials.length === 0 && browse.hasMeshes) {
    const textureGuid = firstTexture;
    const materialName = uniqueImportName("Material", `${name}_Material`, usedNames);
    const materialGuid = newAssetGuid();
    materialGuids.push(materialGuid);
    results.push({
      type: "Material",
      name: materialName,
      guid: materialGuid,
      version: MATERIAL_PAYLOAD_VERSION,
      dependencies: textureGuid ? [textureGuid] : [],
      parentClass: null,
      payload: importedMaterialPayload(materialName, textureGuid, browse.bareVertexColors !== undefined),
      chunks: [],
    });
  } else {
    for (const [i, material] of browse.materials.entries()) {
      const materialGuid = newAssetGuid();
      materialGuids.push(materialGuid);
      const materialName = uniqueImportName(
        "Material",
        `${name}_${material.name}`,
        usedNames,
      );
      const imported = importedGltfMaterial(materialName, material, textureGuids, motion.textures);
      if (imported.leaveSlotEmpty) emptyMaterialSlots.add(i);
      results.push({
        type: "Material",
        name: materialName,
        guid: materialGuid,
        version: MATERIAL_PAYLOAD_VERSION,
        dependencies: imported.dependencies,
        parentClass: null,
        // The slot index keeps model-to-material assignment stable across
        // re-imports even when material names change.
        payload: {
          ...imported.document,
          slotIndex: i,
        },
        chunks: [],
      });
    }
  }

  const turned = giveDataUsages(results, converted ? imageNames : null);

  const modelGuid = newAssetGuid();
  // A skinned rig, or an animation library, joins a Skeleton with the same bones; a rigid node hierarchy keeps its own.
  const shareable = browse.rigKind === "skin" || (browse.rigKind === "hierarchy" && !browse.hasMeshes);
  const match = shareable ? findMatchingSkeleton(skeletons, browse.bones) : null;
  let skeletonGuid: string | null = null;
  if (match) {
    skeletonGuid = match.skeleton.guid;
    const kind = browse.rigKind === "skin" ? "skin" : match.skeleton.payload.kind;
    // Extra bones, rest the Skeleton only had a pose for, or a first skinned Model on a Skeleton made from animation
    // libraries update the shared Skeleton.
    if (match.changed || kind !== match.skeleton.payload.kind) {
      results.push({
        type: "Skeleton",
        name: match.skeleton.name,
        guid: match.skeleton.guid,
        attachToGuid: match.skeleton.guid,
        version: 1,
        dependencies: [],
        parentClass: null,
        payload: { kind, bones: match.bones },
        chunks: [],
      });
    }
  } else if (browse.rigKind !== "none") {
    skeletonGuid = newAssetGuid();
    results.push({
      type: "Skeleton",
      name: uniqueImportName("Skeleton", `${name}_Skeleton`, usedNames),
      guid: skeletonGuid,
      version: 1,
      dependencies: [modelGuid],
      parentClass: null,
      payload: {
        ...normalizeSkeletonPayload({
          modelGuid,
          kind: browse.rigKind,
          bones: browse.bones,
        }),
      },
      chunks: [],
    });
  }

  const animationGuids: string[] = [];
  const animations = browse.animations.filter((_, index) => !motion.clips.has(index));
  for (const animation of animations) {
    const guid = newAssetGuid();
    animationGuids.push(guid);
    results.push({
      type: "Animation",
      name: uniqueImportName("Animation", `${name}_${animation.name}`, usedNames),
      guid,
      version: 1,
      dependencies: [modelGuid, ...(skeletonGuid ? [skeletonGuid] : [])],
      parentClass: null,
      payload: {
        ...normalizeAnimationPayload({
          clipName: animation.name,
          modelGuid,
          skeletonGuid,
          durationMs: animation.durationMs,
          clipDurationMs: animation.durationMs,
        }),
      },
      chunks: [],
    });
  }

  const slotNames =
    browse.materials.length > 0
      ? browse.materials.map((material) => material.name)
      : materialGuids.map(() => "Material");

  // Rest-pose geometry is read once for the collider and the occluder. A
  // skinned model's vertices leave their rest pose, so it gets neither, and a
  // model whose clips move its meshes gets no occluder, which stays at rest.
  // Geometry the read cannot decode (Draco, malformed) gets a placeholder box
  // the size of the Model's declared bounds, and no occluder: an occluder must
  // lie inside the surface, which bounds do not.
  // Collision the file itself carries stands in for the generated collider, for a skinned model too (at rest).
  const read = skeletonGuid != null ? null
    : tooManyCopies ? { triangles: null, problem: "the copies of its repeated objects have too many triangles to fit a shape around" }
      : readGltfTriangles(bytes, importScale);
  const triangles = read?.triangles ?? null;
  const simpleColliders = fileColliders.length > 0
    ? fileColliders
    : read
      ? [cookGeneratedCollisionFromTriangles(triangles, {
          placeholderBounds: read.problem ? readGltfPositionBounds(bytes, importScale) : null,
        })]
      : [];
  const notices = gltfLeftOutNotices(splitGlbJsonBin(bytes)!.json, browse, motion.clips, emptyMaterialSlots);
  if (read?.problem && fileColliders.length === 0) notices.push({ message: `Its Generated Collision is a box of the Model's size: ${read.problem}.` });
  for (const texture of turned) {
    notices.push({ message: `Its Texture ${texture} is a DirectX normal map (dx), whose green points down. Flip Green Channel is on in it, so its bumps look right.` });
  }
  const occluder = triangles && !browse.animatesMeshes ? bakeOccluderFromMesh(packGltfTriangles(triangles)) : null;

  results.unshift({
    type: "Model",
    name,
    guid: modelGuid,
    version: 1,
    dependencies: [
      ...materialGuids,
      ...animationGuids,
      ...(skeletonGuid ? [skeletonGuid] : []),
    ],
    parentClass: null,
    payload: {
      ...normalizeModelPayload({
        materialSlots: materialGuids.map((guid, index) => ({
          index,
          name: slotNames[index],
          materialGuid: emptyMaterialSlots.has(index) ? null : guid,
        })),
        skeletonGuid,
        importScale,
        simpleColliders,
        fileCollision: fileColliders.length > 0,
        occluder,
      }),
    } as Record<string, unknown>,
    ...(notices.length > 0 ? { notices } : {}),
    chunks: [
      { id: "source", kind: "geometry", mime: "model/gltf-binary", data: bytes },
      ...(fileColliders.length > 0 || tooManyCopies ? [importedCollisionChunk({ simpleColliders, ...(fileColliders.length > 0 ? { fileCollision: true } : {}) }, importScale)] : []),
    ],
  });

  return results;
}
