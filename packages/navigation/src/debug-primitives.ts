import { DebugDrawerUtils, Raw } from "@recast-navigation/core";
import { readBakedNavMesh } from "./chunk";
import { destroyImportedNavMesh, importRecastNavMesh, walkableTileCacheMeshProcess, type ImportedNavMesh } from "./recast-backend";

/** Recast debug primitives of a bake for the editor overlay (no Babylon), on Recast's axes whatever its plane. */
export function navMeshDebugPrimitives(bytes: Uint8Array) {
  const { tileCache, data } = readBakedNavMesh(bytes);
  const meshProcess = tileCache ? walkableTileCacheMeshProcess() : null;
  let imported: ImportedNavMesh | undefined;
  const drawer = new DebugDrawerUtils();
  try {
    imported = importRecastNavMesh(data, meshProcess);
    return drawer.drawNavMesh(imported.navMesh);
  } finally {
    drawer.dispose();
    if (imported) destroyImportedNavMesh(imported);
    if (meshProcess) Raw.destroy(meshProcess.raw);
  }
}
