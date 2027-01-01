import { NodeMaterialModes } from "@babylonjs/core/Materials/Node/Enums/nodeMaterialModes";
import type { MaterialDocument } from "@haptic/shader-graph";
import { isMaterialFallback } from "./material-fallback";
import { materialDoesNotCompile, MaterialLibrary, materialUnavailable } from "./material-library";
import type { ParticleMaterialLease, ParticleMaterialOwner } from "./particle-service";

/**
 * A particle system's Material lease. Particle Material parameters are not driven per system, so every lease of one
 * owner key (`ParticleMaterialOwner`) and one generation shares one Material: the first builds it, later ones (each
 * spawn of an effect) take a reference and build nothing, and the last release disposes it. The generation is part of
 * the key, so a lease never adopts or replaces a Material of another generation that systems still draw with.
 * A Material that does not compile leases the checkerboard (`MaterialLibrary.fallbackFor`).
 */
export function acquireParticleMaterial(
  library: MaterialLibrary,
  guid: string,
  document: MaterialDocument,
  owner: ParticleMaterialOwner,
): ParticleMaterialLease | null {
  const generation = library.generationOf(owner.scene, document);
  const options = { instanceKey: generation === null ? owner.instanceKey : `${owner.instanceKey}:${generation}` };
  const acquired = library.acquire(owner.scene, guid, document, options);
  if (materialUnavailable(acquired)) {
    const fallback = document.domain === "particle" && materialDoesNotCompile(acquired.diagnostics) ? library.fallbackFor(owner.scene, guid, "particle") : null;
    // The library keeps the checkerboard until the Scene goes.
    return fallback && { key: `${guid}:fallback`, resource: fallback, ready: Promise.resolve(), release: () => {} };
  }
  if (acquired.material.mode !== NodeMaterialModes.Particle) {
    library.release(owner.scene, guid, options);
    return null;
  }
  let released = false;
  const ready = acquired.ready.then((errors) => {
    if (errors.length) throw new Error(errors.map((error) => error.message).join("; "));
  });
  void ready.catch(() => {});
  return {
    key: `${owner.instanceKey}:${guid}:${acquired.hash}`,
    resource: acquired.material,
    ready,
    fallback: () => {
      const next = acquireParticleMaterial(library, guid, document, owner);
      if (!next || isMaterialFallback(next.resource)) return next;
      next.release();
      return null;
    },
    release: () => {
      if (released) return;
      released = true;
      library.release(owner.scene, guid, options);
    },
  };
}
