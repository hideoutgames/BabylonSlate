import type { CreateEngineOptions } from "./create-engine-types";

/** The options that carry a view's initial source data: its first source lease, which Play releases on a Change Scene. */
const INITIAL_SOURCE_OPTIONS = [
  "textureBytes", "modelBytes", "modelSources", "modelPayloads", "spritePayloads", "spriteAnimations",
  "tilemapPayloads", "tilesetPayloads", "waterPayloads", "fontFacetypeBytes", "fontMsdfJson", "fontMsdfPng",
  "fontCssStackByGuid", "fontPixelSizeByGuid", "fontFaceEntries", "materialDocuments", "materialFunctions", "audioLibrary", "particleLibrary",
  "renderTargets", "renderTargetTextures", "areaEmissions", "texturePixelSizes", "modelClipAnimationGuids",
  "retargetAnimationLoads", "audioReverbBytes", "audioBytes", "spawnableLights",
] as const satisfies readonly (keyof CreateEngineOptions)[];

/** The entries of `source` in Maps of its own; everything else as it is. */
function ownMaps<T extends object>(source: T): T {
  return Object.fromEntries(Object.entries(source).map(([key, value]) => [key, value instanceof Map ? new Map(value) : value])) as T;
}

/**
 * Gives a view's options copy its own containers of the initial source data. A host empties its Maps when it lets a
 * Scene's preparation go, while the view may still draw from the same entries for the next Scene.
 */
export function ownInitialSourceOptions(options: CreateEngineOptions): void {
  const record = options as Record<string, unknown>;
  for (const key of INITIAL_SOURCE_OPTIONS) if (record[key] instanceof Map) record[key] = new Map(record[key]);
  if (options.audioLibrary) options.audioLibrary = ownMaps(options.audioLibrary);
  if (options.particleLibrary) options.particleLibrary = ownMaps(options.particleLibrary);
}

/** A view's own options copy must not keep its initial source data alive after that lease is released. */
export function releaseInitialSourceOptions(options: CreateEngineOptions): void {
  for (const key of INITIAL_SOURCE_OPTIONS) delete options[key];
}
