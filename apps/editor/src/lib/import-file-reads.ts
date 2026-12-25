import { collectGltfExternalUris, extensionOf, type ImportFileBytes } from "@haptic/assets";
import { readPickedFile, type PickedFile } from "@haptic/vfs";

/** Files that import on their own, whatever else is picked with them. */
const STANDALONE = new Set(["env", "dds", "hdr", "mp3", "wav", "ogg"]);
/** Images import on their own unless a file picked with them can name them as its textures or its atlas. */
const IMAGES = new Set(["png", "jpg", "jpeg", "webp", "gif"]);
const NAMES_IMAGES = new Set(["fbx", "obj", "mtl", "json"]);

const GLB_PREFIX_BYTES = 20;

/** The start of a GLB up to the end of its JSON, which comes first and says what files the model needs. */
async function readGlbJson(file: Blob): Promise<Uint8Array> {
  const prefix = await readPickedFile(file.slice(0, GLB_PREFIX_BYTES));
  if (prefix.byteLength < GLB_PREFIX_BYTES) return prefix;
  return readPickedFile(file.slice(0, GLB_PREFIX_BYTES + new DataView(prefix.buffer, prefix.byteOffset).getUint32(12, true)));
}

export interface ImportFileReads {
  /** The files to prepare as a batch. One left on disk has no bytes yet. */
  files: ImportFileBytes[];
  /** A prepared file's bytes, read now when it was left on disk. */
  read(bytes: Uint8Array): Promise<Uint8Array>;
}

/**
 * Reads picked files, leaving on disk those that a batch's preparation never looks into (images, sounds, panoramas and
 * GLBs that carry their own textures), so an import of many large ones holds only the file it is importing.
 */
export async function readImportFiles(
  picked: readonly PickedFile[],
  { signal, onRead }: { signal: AbortSignal; onRead: (name: string, index: number) => void },
): Promise<ImportFileReads> {
  const files: ImportFileBytes[] = [];
  /** Each file left on disk, by the empty bytes that stand for it: preparation may copy an entry, but keeps its bytes. */
  const onDisk = new Map<Uint8Array, Blob>();
  const leave = (name: string, file: Blob) => {
    const bytes = new Uint8Array(0);
    onDisk.set(bytes, file);
    return { name, bytes };
  };
  let imagesNamed = picked.some(({ name }) => NAMES_IMAGES.has(extensionOf(name)));
  const images: Array<{ index: number; file: Blob }> = [];
  const readNow = async (name: string, file: Blob, index: number): Promise<ImportFileBytes> => {
    onRead(name, index);
    try {
      return { name, bytes: await readPickedFile(file) };
    } catch (error) {
      throw new Error(`${name}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
  };
  for (const [index, { name, file }] of picked.entries()) {
    signal.throwIfAborted();
    const extension = extensionOf(name);
    if (STANDALONE.has(extension)) {
      files.push(leave(name, file));
    } else if (IMAGES.has(extension)) {
      images.push({ index, file });
      files.push(leave(name, file));
    } else if (extension === "glb" && collectGltfExternalUris(name, await readGlbJson(file).catch(() => new Uint8Array(0))).length === 0) {
      files.push(leave(name, file));
    } else {
      const entry = await readNow(name, file, index);
      files.push(entry);
      imagesNamed ||= (extension === "glb" || extension === "gltf") && collectGltfExternalUris(name, entry.bytes).length > 0;
    }
  }
  if (imagesNamed) {
    for (const { index, file } of images) {
      signal.throwIfAborted();
      files[index] = await readNow(picked[index]!.name, file, index);
    }
  }
  return {
    files,
    read: async (bytes) => {
      const file = onDisk.get(bytes);
      return file ? readPickedFile(file) : bytes;
    },
  };
}
