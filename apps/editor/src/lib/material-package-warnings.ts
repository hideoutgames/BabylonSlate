import { QUALITY_LEVELS } from "@haptic/core";
import { materialFailureMessage, materialProgramFailure } from "@haptic/render/material-failures";
import {
  EMIT_LIGHT_MATERIAL_TEXTURES, lowerMaterialDocumentCached, materialTextureUnits, materializeMaterialInstance, normalizeMaterialDocument, normalizeMaterialFunctionDocument, normalizeMaterialInstanceDocument,
  resolveMaterialInstance, type MaterialDocument, type MaterialFunctionDocument, type MaterialSource,
} from "@haptic/shader-graph";

/**
 * Packaged Materials that cannot compile, at any quality level: their graph does not lower, or this session already saw
 * their program fail (the viewport, a preview or Play). Packaging compiles nothing itself, so a Material nothing has drawn
 * yet is not known to fail. A Material Instance is named only for a program of its own, which it has where it turns a
 * Static Switch: it shares every other with its Material.
 * `contactHardening`: the project or a packaged Scene uses Contact Hardening shadows, which leave a Material one texture fewer.
 */
export function materialPackageWarnings(
  assets: readonly { guid: string; type: string; name: string }[],
  payloadOf: (guid: string) => unknown,
  contactHardening = false,
): string[] {
  const functions: Record<string, MaterialFunctionDocument> = {};
  for (const asset of assets) if (asset.type === "MaterialFunction") functions[asset.guid] = normalizeMaterialFunctionDocument(payloadOf(asset.guid), asset.name);
  const byGuid = new Map(assets.map((asset) => [asset.guid, asset]));
  const sources = new Map<string, MaterialSource | null>();
  const sourceOf = (guid: string): MaterialSource | null => {
    let source = sources.get(guid);
    if (source !== undefined) return source;
    const asset = byGuid.get(guid);
    source = asset?.type === "Material" ? { kind: "material", document: normalizeMaterialDocument(payloadOf(guid), asset.name) }
      : asset?.type === "MaterialInstance" ? { kind: "instance", document: normalizeMaterialInstanceDocument(payloadOf(guid), asset.name) } : null;
    sources.set(guid, source);
    return source;
  };
  /** The first failure of `document` among its variants, leaving out programs in `known` and adding those it meets. */
  const failureOf = (document: MaterialDocument, known: Set<string>) => {
    for (const unlit of [false, true]) {
      const base = lowerMaterialDocumentCached(document, functions, unlit);
      if (!base.ok) return known.size ? undefined : base.diagnostics.filter((entry) => entry.severity === "error");
      const plans = base.plan.followsQuality
        ? QUALITY_LEVELS.flatMap((level) => { const lowered = lowerMaterialDocumentCached(document, functions, unlit, level); return lowered.ok ? [lowered.plan] : []; })
        : [base.plan];
      for (const plan of plans) {
        if (known.has(plan.programHash)) continue;
        known.add(plan.programHash);
        const failure = materialProgramFailure(plan);
        if (failure?.length) return failure;
      }
    }
    return undefined;
  };
  /** The Materials a game with Emit Light draws without that light, for the textures they read. */
  const crowded = (): string[] => {
    const documents = assets.flatMap((asset) => { const source = asset.type === "Material" ? sourceOf(asset.guid) : null; return source?.kind === "material" ? [{ asset, document: source.document }] : []; });
    if (!documents.some(({ document }) => document.emitLight?.enabled)) return [];
    const room = EMIT_LIGHT_MATERIAL_TEXTURES - Number(contactHardening);
    return documents.flatMap(({ asset, document }) => {
      if ((document.domain !== "surface" && document.domain !== "landscape" && document.domain !== "decal") || document.shadingModel === "unlit") return [];
      const lowered = lowerMaterialDocumentCached(document, functions), textures = lowered.ok ? materialTextureUnits(lowered.plan) : 0;
      return textures > room
        ? [`Material "${asset.name}" reads ${textures} textures, so it takes no light from Materials with Emit Light on: that needs ${room} or fewer.`] : [];
    });
  };
  return [...crowded(), ...assets.flatMap((asset) => {
    const resolved = asset.type === "Material" || asset.type === "MaterialInstance" ? resolveMaterialInstance(asset.guid, sourceOf) : null;
    if (!resolved?.ok) return [];
    const known = new Set<string>(), instance = resolved.chain.length > 1;
    const ofMaterial = failureOf(resolved.root, known);
    // One that fails as its Material does is named with that.
    const document = instance ? materializeMaterialInstance(resolved.root, resolved.rootGuid, resolved.overrides) : resolved.root;
    const failure = instance ? ofMaterial ? undefined : failureOf(document, known) : ofMaterial;
    return failure?.length
      ? [`${materialFailureMessage(`${instance ? "Material Instance" : "Material"} "${asset.name}"`, failure, document, functions)}. Objects that use it draw a pink and black checkerboard in the game.`] : [];
  })];
}
