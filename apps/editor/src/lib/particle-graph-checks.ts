import { isParticleEmitterAssetType, type IndexedAsset } from "@haptic/assets";
import type { ParticleGraphValidationContext } from "@haptic/particle-graph";
import { isMaterialAssetType, materialDomainsFromAssets } from "./material-asset-filters";

/** What a Particle Graph is validated against: Material domains (an open Material tab's wins over its header) and emitters. */
export function particleGraphCheckContext(
  assets: readonly IndexedAsset[],
  materialDocuments: Parameters<typeof materialDomainsFromAssets>[1],
  documentPath: string | undefined,
): ParticleGraphValidationContext {
  const materials = new Set(
    assets
      .filter((asset) => isMaterialAssetType(asset.header.type))
      .map((asset) => asset.header.guid),
  );
  const domains = materialDomainsFromAssets(assets, materialDocuments);
  // A Particle Graph's header dependencies on emitter assets are its Spawn Emitters' emitters.
  const emitters = new Map(
    assets
      .filter((asset) => isParticleEmitterAssetType(asset.header.type))
      .map((asset) => [asset.header.guid, asset.header] as const),
  );
  return {
    materialDomain: (guid) =>
      materials.has(guid) ? (domains[guid] ?? "surface") : null,
    spawnEmitter: (guid) => {
      const header = emitters.get(guid);
      if (!header) return null;
      if (header.type !== "ParticleGraph") return { kind: "basic" };
      return { kind: "graph", spawns: (header.dependencies ?? []).filter((dependency) => emitters.has(dependency)) };
    },
    documentGuid: assets.find((asset) => asset.path === documentPath)?.header.guid,
  };
}
