import type { AssetRegistry } from "@haptic/assets";
import { emittedLightColor } from "@haptic/shader-graph/emit-light";
import {
  EMIT_LIGHT_MATERIAL_TEXTURES,
  lowerMaterialDocumentCached,
  materialTextureUnits,
  validateMaterialDocument,
  validateMaterialFunctionDocument,
  type MaterialBuildPlan,
  type MaterialDiagnostic,
  type MaterialDocument,
  type MaterialFunctionDocument,
  type MaterialInstanceDocument,
} from "@haptic/shader-graph";
import { isMaterialSamplerTextureAsset } from "./material-asset-filters";
import { materialInstanceOverrideDiagnostics } from "./material-instance-rows";

/** Whether a guid names a texture of `registry` a Material can sample, as a picture or as a cube. */
export function registryTextureExists(registry: Pick<AssetRegistry, "getByGuid"> | null | undefined): (guid: string, cube: boolean) => boolean {
  return (guid, cube) => {
    const header = registry?.getByGuid(guid)?.header;
    return header ? isMaterialSamplerTextureAsset(header, cube) : false;
  };
}

/** Whether Emit Light takes its color from an Emissive it cannot read (`emittedLightColor`), so the Material gives off none. */
export function emitsUnknownColor(plan: MaterialBuildPlan): boolean {
  return plan.emitLight?.source === "emissive" && emittedLightColor(plan) === null;
}

/** What keeps a Material with Emit Light on from giving off light, or from taking that of others. */
function emitLightDiagnostics(plan: MaterialBuildPlan): MaterialDiagnostic[] {
  if (!plan.emitLight) return [];
  const rows: MaterialDiagnostic[] = [], textures = materialTextureUnits(plan);
  if (emitsUnknownColor(plan)) rows.push({
    severity: "warning", code: "material.emitLight.color",
    message: "Emit Light cannot read a color from this Emissive, so the Material gives off no light. Set Light Color to Custom and pick one.",
  });
  if (plan.shadingModel !== "unlit" && textures > EMIT_LIGHT_MATERIAL_TEXTURES) rows.push({
    severity: "warning", code: "material.emitLight.textures",
    message: `This Material reads ${textures} textures, so it gives off light and takes none from other Materials: that needs ${EMIT_LIGHT_MATERIAL_TEXTURES} or fewer (${EMIT_LIGHT_MATERIAL_TEXTURES - 1} with Contact Hardening shadows).`,
  });
  return rows;
}

/** What the checks of an open Material, Material Function or Material Instance find, before its preview compiles. */
export function materialDocumentDiagnostics(
  { material, materialFunction, instance }: {
    material: MaterialDocument | null;
    materialFunction: MaterialFunctionDocument | null;
    instance: {
      document: MaterialInstanceDocument;
      status: "loading" | "ready" | "error";
      parameters: Parameters<typeof materialInstanceOverrideDiagnostics>[1];
      hidden: Parameters<typeof materialInstanceOverrideDiagnostics>[2];
    } | null;
  },
  options: Pick<NonNullable<Parameters<typeof validateMaterialDocument>[1]>, "functions" | "textureExists" | "globalParameters" | "functionGuid">,
): MaterialDiagnostic[] {
  // An Instance has no graph: its warnings are the overrides it skips, once its root's parameters are known.
  if (instance) return instance.status === "ready" ? materialInstanceOverrideDiagnostics(instance.document, instance.parameters, instance.hidden) : [];
  if (materialFunction) return validateMaterialFunctionDocument(materialFunction, options);
  if (!material) return [];
  const rows = validateMaterialDocument(material, { ...options, warnPostProcessCost: true });
  if (rows.some((row) => row.severity === "error")) return rows;
  // What a Static Switch is given is only known once the graph, with its functions, is followed.
  const lowered = lowerMaterialDocumentCached(material, options.functions);
  return lowered.ok ? [...rows, ...emitLightDiagnostics(lowered.plan)] : [...rows, ...lowered.diagnostics.filter((row) => !rows.some((found) => found.code === row.code && found.nodeId === row.nodeId))];
}
