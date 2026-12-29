import type { AssetRegistry } from "@haptic/assets";
import {
  validateMaterialDocument,
  validateMaterialFunctionDocument,
  type MaterialDiagnostic,
  type MaterialDocument,
  type MaterialFunctionDocument,
  type MaterialInstanceDocument,
} from "@haptic/shader-graph";
import { isMaterialSamplerTextureAsset } from "./material-asset-filters";
import { materialInstanceOverrideDiagnostics } from "./material-instance-rows";

/** Whether a guid names a texture of `registry` a Material can sample. */
export function registryTextureExists(registry: Pick<AssetRegistry, "getByGuid"> | null | undefined): (guid: string) => boolean {
  return (guid) => {
    const header = registry?.getByGuid(guid)?.header;
    return header ? isMaterialSamplerTextureAsset(header) : false;
  };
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
    } | null;
  },
  options: Pick<NonNullable<Parameters<typeof validateMaterialDocument>[1]>, "functions" | "textureExists" | "globalParameters" | "functionGuid">,
): MaterialDiagnostic[] {
  // An Instance has no graph: its warnings are the overrides it skips, once its root's parameters are known.
  if (instance) return instance.status === "ready" ? materialInstanceOverrideDiagnostics(instance.document, instance.parameters) : [];
  if (materialFunction) return validateMaterialFunctionDocument(materialFunction, options);
  return material ? validateMaterialDocument(material, { ...options, warnPostProcessCost: true }) : [];
}
