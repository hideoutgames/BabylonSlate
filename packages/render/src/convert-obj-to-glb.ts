import { createHeadlessEngine } from "./large-world";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { ModelBatchConversionOptions } from "./convert-fbx-to-glb";
import { FilesInputStore } from "@babylonjs/core/Misc/filesInputStore";
import { Scene } from "@babylonjs/core/scene";
import { OBJFileLoader } from "@babylonjs/loaders/OBJ/objFileLoader";
import { GLTF2Export } from "@babylonjs/serializers/glTF/2.0";
import {
  CONVERTED_FROM,
  encodeGlbJsonBin,
  formatImportBytes,
  groupObjImportSidecars,
  importLimitError,
  MESH_CONVERSION_MAX_SOURCE_BYTES,
  splitGlbJsonBin,
} from "@haptic/assets";

interface ConvertObjToGlbOptions {
  engine?: AbstractEngine;
  fileName?: string;
  sidecars?: Array<{ name: string; bytes: Uint8Array }>;
}

function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() ?? path;
}

async function blobToBytes(value: Blob | string): Promise<Uint8Array> {
  if (typeof value === "string") {
    return new TextEncoder().encode(value);
  }
  return new Uint8Array(await value.arrayBuffer());
}

function registerSidecars(
  sidecars: Array<{ name: string; bytes: Uint8Array }>,
): string[] {
  const keys: string[] = [];
  for (const sidecar of sidecars) {
    const name = fileNameOf(sidecar.name);
    const key = name.toLowerCase();
    const copy = sidecar.bytes.slice();
    const file = new File([copy], name);
    FilesInputStore.FilesToLoad[key] = file;
    FilesInputStore.FilesToLoad[name] = file;
    keys.push(key, name);
  }
  return keys;
}

function unregisterSidecars(keys: string[]): void {
  for (const key of keys) {
    delete FilesInputStore.FilesToLoad[key];
  }
}

/**
 * Export what a converter loaded into its scratch scene as one GLB: its meshes, or for a file
 * that holds only a skeleton and its animations (an FBX animation library), the animated nodes.
 */
export async function exportConvertedSceneToGlb(
  scene: Scene,
  format: string,
): Promise<Uint8Array> {
  const animatedNodes = scene.animationGroups.some((group) => group.targetedAnimations.length > 0);
  if (scene.meshes.length === 0 && !animatedNodes) {
    throw new Error(`${format} conversion produced no meshes.`);
  }
  const exported = await GLTF2Export.GLBAsync(scene, "import", {
    shouldExportNode: (node) => {
      const className = node.getClassName();
      return className === "Mesh" || className === "TransformNode";
    },
  });
  const glbFile =
    exported.glTFFiles["import.glb"] ?? Object.values(exported.glTFFiles)[0];
  if (!glbFile) {
    throw new Error(`${format} conversion did not write a GLB.`);
  }
  return asConverted(await blobToBytes(glbFile), format);
}

/** What Babylon's exporter adds to a material for the shininess of an OBJ or FBX one. No import reads them. */
const EXPORTER_REFLECTANCE = ["KHR_materials_specular", "KHR_materials_ior"];

/**
 * The GLB without them, as the import would tell people about features that their file never named, and marked as made from
 * a file that is no glTF (`CONVERTED_FROM`), whose normal maps need not follow glTF's rules.
 */
function asConverted(bytes: Uint8Array, format: string): Uint8Array {
  const file = splitGlbJsonBin(bytes);
  if (!file) return bytes;
  const asset = file.json.asset as { extras?: Record<string, unknown> };
  asset.extras = { ...asset.extras, [CONVERTED_FROM]: format };
  const materials = (file.json.materials ?? []) as Array<{ extensions?: Record<string, unknown> }>;
  for (const { extensions } of materials) {
    for (const name of EXPORTER_REFLECTANCE) {
      if (extensions) delete extensions[name];
    }
  }
  if (Array.isArray(file.json.extensionsUsed)) file.json.extensionsUsed = file.json.extensionsUsed.filter((name) => !EXPORTER_REFLECTANCE.includes(String(name)));
  return encodeGlbJsonBin(file.json, file.bin);
}

/**
 * The OBJ loader reads MTL and texture files from Babylon's global
 * `FilesInputStore`, keyed by bare file name, so two conversions in flight at
 * once would read, replace and delete each other's files. Conversions run one
 * at a time on this chain.
 */
let objConversionQueue: Promise<unknown> = Promise.resolve();

/** Refuses an OBJ or STL too large to convert on the main thread, before it is read. */
export function assertMeshConversionSourceSize(format: string, byteLength: number): void {
  if (byteLength > MESH_CONVERSION_MAX_SOURCE_BYTES) {
    throw importLimitError(
      `The ${format} file's size`,
      formatImportBytes(byteLength),
      formatImportBytes(MESH_CONVERSION_MAX_SOURCE_BYTES),
      "Export it as GLB, or split it into smaller files.",
    );
  }
}

/** Load Wavefront OBJ (optional MTL/maps) and export a GLB for Model import. */
export function convertObjToGlb(
  objBytes: Uint8Array,
  options: ConvertObjToGlbOptions = {},
): Promise<Uint8Array> {
  try {
    assertMeshConversionSourceSize("OBJ", objBytes.byteLength);
  } catch (error) {
    return Promise.reject(error);
  }
  const run = objConversionQueue.then(() => convertObjToGlbNow(objBytes, options));
  // The next conversion waits for this one to settle, whether it succeeds or fails.
  objConversionQueue = run.catch(() => undefined);
  return run;
}

async function convertObjToGlbNow(
  objBytes: Uint8Array,
  options: ConvertObjToGlbOptions,
): Promise<Uint8Array> {
  const engine = options.engine ?? createHeadlessEngine();
  const ownsEngine = !options.engine;
  const scene = new Scene(engine);
  const fileName = fileNameOf(options.fileName ?? "import.obj");
  const sidecarKeys = registerSidecars([
    { name: fileName, bytes: objBytes },
    ...(options.sidecars ?? []),
  ]);
  try {
    const objText = new TextDecoder().decode(objBytes);
    const loader = new OBJFileLoader();
    const container = await loader.loadAssetContainerAsync(
      scene,
      objText,
      "file:",
    );
    container.addAllToScene();
    return await exportConvertedSceneToGlb(scene, "OBJ");
  } finally {
    unregisterSidecars(sidecarKeys);
    containerDispose(scene);
    scene.dispose();
    if (ownsEngine) engine.dispose();
  }
}

function containerDispose(scene: Scene): void {
  for (const mesh of [...scene.meshes]) mesh.dispose(false, true);
}

/** The GLB an OBJ converts to, in the OBJ's folder of the batch (a ZIP import keeps folders). */
function glbFileNameFromObj(objName: string): string {
  return objName.replace(/\.obj$/i, ".glb");
}

/** Convert OBJ files in a picker batch to GLB; leave unrelated files as-is. */
export async function convertObjImportBatch(
  files: Array<{ name: string; bytes: Uint8Array }>,
  options: ModelBatchConversionOptions & { engine?: AbstractEngine } = {},
): Promise<{
  files: Array<{ name: string; bytes: Uint8Array }>;
  errors: string[];
}> {
  const { objs, rest } = groupObjImportSidecars(files);
  const converted: Array<{ name: string; bytes: Uint8Array }> = [];
  const errors: string[] = [];
  for (const { obj, sidecars } of objs) {
    // Between files only: the conversion runs on the main thread's Engine and cannot stop partway.
    options.signal?.throwIfAborted();
    options.onFile?.(obj.name);
    try {
      const glb = await convertObjToGlb(obj.bytes, {
        engine: options.engine,
        fileName: obj.name,
        sidecars,
      });
      converted.push({ name: glbFileNameFromObj(obj.name), bytes: glb });
    } catch (err) {
      errors.push(
        `${obj.name}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return { files: [...converted, ...rest], errors };
}
