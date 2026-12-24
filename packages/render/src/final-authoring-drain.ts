import { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { assetMessageLabel } from "./asset-message-label";
import { isMaterialFallback } from "./material-fallback";
import { MaterialLibrary, materialDoesNotCompile, ownedMaterialPreparation } from "./material-library";
import { componentIdForPlayMesh, takesUserInterfaceMaterial, wantsOverlayUnlitMaterial, type SnapshotSceneBinding } from "./snapshot-apply";
import { acceptsUserInterfaceMaterial } from "./user-interface-material";
import { prepareSceneStream } from "./scene-stream-preparation";

/** Cancel the capture wait, without claiming the underlying native work ended. */
export async function waitForFinalAuthoringPreparation<T>(work: Promise<T> | undefined, signal: AbortSignal): Promise<T | undefined> {
  signal.throwIfAborted();
  if (!work) return undefined;
  let abort!: () => void;
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try { return await Promise.race([work, cancelled]); }
  finally { signal.removeEventListener("abort", abort); }
}

/** Explicit Keep-only resource fence. The caller has already processed every
 * command preceding the runtime quiesce acknowledgment. This does not render,
 * tick the world, or substitute a diagnostic snapshot for owner state. */
export async function drainFinalAuthoringResources(scene: Scene, binding: SnapshotSceneBinding, library: MaterialLibrary, options: {
  signal: AbortSignal;
  assertCurrent(): void;
  pendingParticles?: (slots: ReadonlySet<number>) => string[];
  assetName?: (guid: string) => string | undefined;
}): Promise<void> {
  const label = (guid: string) => assetMessageLabel("Material", guid, options.assetName, `Material ${guid}`);
  if (binding.meshes.size > 250_000) throw new Error("The final scene exceeds the render-owner capture limit.");
  options.assertCurrent();
  options.signal.throwIfAborted();
  await prepareSceneStream(scene, binding, [...binding.meshes.keys()], options);
  const prepared = new Set<import("@babylonjs/core/Materials/material").Material>();
  for (const [slot, root] of binding.meshes) {
    options.assertCurrent();
    options.signal.throwIfAborted();
    if (root.isDisposed()) throw new Error(`Actor slot ${slot} has a disposed final visual.`);
    for (const mesh of [root, ...root.getChildMeshes().filter((value): value is Mesh => value instanceof Mesh)]) {
      const componentId = componentIdForPlayMesh(mesh, slot, binding);
      const componentKey = `${slot}|${componentId ?? ""}`;
      const ownAssignment = binding.componentMaterialGuids.has(componentKey);
      const guid = ownAssignment ? binding.componentMaterialGuids.get(componentKey) : binding.materialAssetGuids.get(slot);
      // A Material that does not compile draws the checkerboard: the library reported it, and nothing is left to prepare.
      if (!guid || isMaterialFallback(mesh.material)) continue;
      const key = binding.materialParameters.has(componentKey) || ownAssignment ? componentKey : `${slot}|`;
      const parameters = binding.materialParameters.get(key);
      const resolveOptions = { unlit: wantsOverlayUnlitMaterial(binding, slot), ...(parameters?.materialAssetGuid === guid ? { instanceKey: key } : {}) };
      const material = library.materialFor(mesh.getScene(), guid, resolveOptions);
      if (!material) throw new Error(`${label(guid)} on actor slot ${slot} has no complete native owner.`);
      // A 2D component keeps its fallback look for a Material of another domain (`applyMaterialToActorMeshes`).
      if (takesUserInterfaceMaterial(binding, slot) && !acceptsUserInterfaceMaterial(material)) continue;
      if (!prepared.has(material)) {
        prepared.add(material);
        const diagnostics = await waitForFinalAuthoringPreparation(ownedMaterialPreparation(material), options.signal);
        options.assertCurrent();
        options.signal.throwIfAborted();
        if (diagnostics && materialDoesNotCompile(diagnostics)) continue;
        if (diagnostics?.length) throw new Error(`${label(guid)}: ${diagnostics.map(entry => entry.message).join("; ")}`);
      }
      // Composed text/tiles own their assignment through the visual preparation
      // above; ordinary Mesh materials must exactly match the admitted owner.
      if (!mesh.metadata?.text2d && !mesh.metadata?.text2dGlyph && !mesh.metadata?.tilemapChunk && mesh.material !== material)
        throw new Error(`${label(guid)} on actor slot ${slot} has not reached its final effective visual.`);
    }
  }
  options.assertCurrent();
  options.signal.throwIfAborted();
}
