import { useCallback } from "react";
import {
  validateMaterialDocument,
  validateMaterialFunctionDocument,
  type MaterialDiagnostic,
  type MaterialDocument,
  type MaterialFunctionDocument,
} from "@haptic/shader-graph";
import { useRegistryState } from "../context/document-context";
import type { MaterialInstanceEditing } from "../context/material-editing-context";
import { isMaterialSamplerTextureAsset } from "./material-asset-filters";
import { materialInstanceOverrideDiagnostics } from "./material-instance-rows";

/** Whether a guid names a texture a Material can sample. */
export function useTextureExists(): (guid: string) => boolean {
  const { assetRegistry } = useRegistryState();
  return useCallback(
    (guid: string) => {
      const header = assetRegistry?.getByGuid(guid)?.header;
      return header ? isMaterialSamplerTextureAsset(header) : false;
    },
    [assetRegistry],
  );
}

/** What the checks of an open Material, Material Function or Material Instance find, before its preview compiles. */
export function materialDocumentDiagnostics(
  { material, materialFunction, instance }: {
    material: MaterialDocument | null;
    materialFunction: MaterialFunctionDocument | null;
    instance: Pick<MaterialInstanceEditing, "document" | "status" | "parameters"> | null;
  },
  options: Pick<NonNullable<Parameters<typeof validateMaterialDocument>[1]>, "functions" | "textureExists" | "globalParameters">,
): MaterialDiagnostic[] {
  // An Instance has no graph: its warnings are the overrides it skips, once its root's parameters are known.
  if (instance) return instance.status === "ready" ? materialInstanceOverrideDiagnostics(instance.document, instance.parameters) : [];
  if (materialFunction) return validateMaterialFunctionDocument(materialFunction, options);
  return material ? validateMaterialDocument(material, { ...options, warnPostProcessCost: true }) : [];
}
