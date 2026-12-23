import { materialFailureMessage, materialProgramFailure } from "@haptic/render/material-failures";
import { lowerMaterialDocumentCached, normalizeMaterialDocument, normalizeMaterialFunctionDocument, type MaterialFunctionDocument } from "@haptic/shader-graph";

/**
 * Packaged Materials that cannot compile: their graph does not lower, or this session already saw their program fail
 * (the viewport, a preview or Play). Packaging compiles nothing itself, so a Material nothing has drawn yet is not
 * known to fail. Material Instances share their Material's program, which ships with them.
 */
export function materialPackageWarnings(
  assets: readonly { guid: string; type: string; name: string }[],
  payloadOf: (guid: string) => unknown,
): string[] {
  const functions: Record<string, MaterialFunctionDocument> = {};
  for (const asset of assets) if (asset.type === "MaterialFunction") functions[asset.guid] = normalizeMaterialFunctionDocument(payloadOf(asset.guid), asset.name);
  return assets.flatMap((asset) => {
    if (asset.type !== "Material") return [];
    const document = normalizeMaterialDocument(payloadOf(asset.guid), asset.name);
    for (const unlit of [false, true]) {
      const lowered = lowerMaterialDocumentCached(document, functions, unlit);
      const failure = lowered.ok ? materialProgramFailure(lowered.plan) : lowered.diagnostics.filter((entry) => entry.severity === "error");
      if (failure?.length) return [`${materialFailureMessage(`Material "${asset.name}"`, failure, document, functions)}. Objects that use it draw a pink and black checkerboard in the game.`];
    }
    return [];
  });
}
