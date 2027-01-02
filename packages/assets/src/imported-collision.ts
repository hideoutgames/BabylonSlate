import type { ImportResultChunk } from "./importers/types";
import { normalizeModelPayload, type ModelPayload } from "./model-payload";
import { cookGeneratedCollisionFromGltf, scaledSimpleCollider, type ModelSimpleCollider } from "./simple-collision";

/**
 * A Model's chunk of the Simple Collision its import made, in the file's units, kept where the stored mesh does not tell
 * it: the shapes that the file itself carries leave the mesh (`takeGltfCollision`).
 */
export const IMPORTED_COLLISION_CHUNK_ID = "collision";

type ImportedCollision = Pick<ModelPayload, "simpleColliders" | "fileCollision">;

export function importedCollisionChunk({ simpleColliders, fileCollision }: { simpleColliders: readonly ModelSimpleCollider[]; fileCollision?: true }, importScale: number): ImportResultChunk {
  const inFile = simpleColliders.map((collider) => scaledSimpleCollider(collider, 1 / importScale));
  return {
    id: IMPORTED_COLLISION_CHUNK_ID, kind: "collision", mime: "application/json",
    data: new TextEncoder().encode(JSON.stringify({ simpleColliders: inFile, ...(fileCollision ? { fileCollision } : {}) })),
  };
}

/**
 * The Simple Collision that an import of its file gives `model`: what `chunk` (`IMPORTED_COLLISION_CHUNK_ID`) keeps of it,
 * else the hull of the mesh in `source`, and none for a Model with bones.
 */
export function importedModelCollision({ importScale, skeletonGuid }: Pick<ModelPayload, "importScale" | "skeletonGuid">, source: Uint8Array, chunk: Uint8Array | null): ImportedCollision {
  if (chunk) {
    const { simpleColliders, fileCollision } = normalizeModelPayload(JSON.parse(new TextDecoder().decode(chunk)));
    return { simpleColliders: simpleColliders.map((collider) => scaledSimpleCollider(collider, importScale)), ...(fileCollision ? { fileCollision } : {}) };
  }
  return { simpleColliders: skeletonGuid ? [] : [cookGeneratedCollisionFromGltf(source, { importScale })] };
}
