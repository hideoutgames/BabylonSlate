export interface ImportResultChunk {
  id: string;
  kind: string;
  mime: string;
  data: Uint8Array;
}

/** One thing a file holds that the import left out. */
export interface ImportNotice {
  message: string;
  /**
   * It changes neither how the asset looks nor how it moves, such as the camera and light that some apps write into every
   * file. It goes to the Output Log and does not interrupt.
   */
  quiet?: true;
}

export interface ImportResult {
  /** Texture, Model, Material, Animation, Audio, Font, etc. */
  type: string;
  name: string;
  guid: string;
  version: number;
  dependencies: string[];
  requiredDependencies?: string[];
  requiredVariableNames?: string[];
  classReferences?: string[];
  requiredClassReferences?: string[];
  consoleCommand?: import("@haptic/core").ConsoleCommandMetadata;
  dependencyMetadataVersion?: number;
  parentClass?: string | null;
  payload: Record<string, unknown>;
  /** What its file holds that the import left out. */
  notices?: ImportNotice[];
  chunks: ImportResultChunk[];
  /** If set, attach to existing Font guid instead of creating new asset. */
  attachToGuid?: string;
  /** The guid its file has, when an asset of the project has it too: this one is a copy of it, under its own guid. */
  copyOf?: string;
}

export interface ImportOptions {
  fileName: string;
  /** Existing guids in the project (for collision remap). */
  existingGuids: Set<string>;
  /** For font attach: map of font name to guid. */
  fontGuidsByName?: Map<string, string>;
  /** Force attach onto this Font even when the family name differs. */
  attachToGuid?: string;
  /**
   * The project's Skeletons in the import's content root. A rigged Model, or an animation library, whose rig matches
   * one joins it instead of getting its own (`skeleton-match.ts`).
   */
  skeletons?: ReadonlyArray<{ guid: string; name: string; payload: import("../skeleton-payload").SkeletonPayload }>;
  /** Uniform Model import multiplier. Defaults to DEFAULT_MODEL_IMPORT_SCALE. */
  modelImportScale?: number;
  /**
   * Sidecar image / BIN bytes for pack GLBs that use relative URIs
   * (`Textures/colormap.png`). Keys may be the glTF URI or a basename.
   */
  sidecars?: ReadonlyMap<string, Uint8Array> | Record<string, Uint8Array>;
  /**
   * The project draws with Nearest Texture Filtering: an image whose name names no other Usage imports as Pixel Art
   * (exact source pixels, never compressed or downsampled) instead of Albedo.
   */
  nearestTextures?: boolean;
  /** Largest cube face edge for an `.hdr` panorama (128, 256 or 512; default 256). */
  hdrFaceSize?: number;
  /** The caller is done with the file's bytes: they may be transferred to a worker or emptied, whether or not the import succeeds. */
  ownsBytes?: boolean;
  /** Aborts a slow conversion; the importer rejects with the signal's reason. */
  signal?: AbortSignal;
  /** Fraction of this file's import done, from 0 to 1, for importers that can tell. */
  onProgress?: (fraction: number) => void;
}

export type Importer = (
  bytes: Uint8Array,
  options: ImportOptions,
) => Promise<ImportResult[]>;

/**
 * Runs the importer for a file name. The registry defaults to
 * `importByExtension`; the editor passes one that moves slow, pure-CPU
 * importers to a Web Worker (`import-worker-client.ts`).
 */
export type ImportRunner = (
  fileName: string,
  bytes: Uint8Array,
  options: ImportOptions,
) => Promise<ImportResult[]>;
