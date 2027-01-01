export {
  MATERIAL_CATALOG,
  materialNodeDefinition,
  materialNodeNeedsSeeThrough,
  materialNodeHandsTextureOn,
  materialNodeSamplesTexture,
  PER_INSTANCE_RANDOM_TYPE,
  materialNodeTakesCubeTexture,
  materialNodeTakesTextureAsset,
  type MaterialCapability,
  parseMaterialDomain,
  type MaterialDomain,
  type MaterialNodeDefinition,
  type MaterialPinDefinition,
  type MaterialPinType,
  type MaterialStage,
} from "./catalog";
export {
  DEFAULT_MATERIAL_EMIT_LIGHT,
  MATERIAL_PREVIEW_MESHES,
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  createImportedMaterialDocument,
  materialBlendModesFor,
  materialDependencies,
  missingPackedMaterialTextureGuids,
  normalizeMaterialDocument,
  normalizeMaterialFunctionDocument,
  setMaterialDomain,
  type MaterialBlendMode,
  type MaterialDependencies,
  type MaterialDocument,
  type MaterialEmitLight,
  type MaterialFunctionDocument,
  type MaterialFunctionPin,
  type MaterialGraphEdge,
  type MaterialGraphNode,
  type MaterialPreviewMesh,
  type MaterialPreviewSettings,
  type MaterialShadingModel,
} from "./document";
export {
  lowerMaterialDocument,
  materialTextureUnits,
  EMIT_LIGHT_MATERIAL_TEXTURES,
  materialCompileKeyFromLowering,
  type MaterialBuildPlan,
  type MaterialBufferRequirements,
  type MaterialOutputFlags,
  type MaterialCostFeatures,
  type MaterialLowerContext,
  type MaterialLowerResult,
  type MaterialOperand,
  type MaterialOperation,
  type MaterialOperationSource,
  type MaterialTextureBinding,
  MATERIAL_COLOR_TEXTURE_PIN,
  materialTextureReads,
  type MaterialTextureRead,
} from "./lower";
export { emittedLightColor } from "./emit-light";
export { lowerMaterialDocumentCached } from "./lower-cache";
export { createWaterMaterialDocument } from "./water-materials";
export type { TypeResolver } from "./resolve";
export {
  CREATE_NAMED_REROUTE_PALETTE_TITLE,
  namedReroutePaletteNodes,
  hydrateMaterialGraphForEditor,
  materialGraphToSerialized,
  materialAddNodePalette,
  materialNodeTitle,
  materialPaletteNodes,
  materialPinsAreCompatible,
  pinsForMaterialNode,
  serializedToMaterialFunctionGraph,
  serializedToMaterialGraph,
  type MaterialGraphPin,
  type MaterialPaletteNode,
  type MaterialPinContext,
} from "./serialize-material";
export {
  asNumberArray,
  isMaterialGenericInput,
  listUnconnectedMaterialPinDefaults,
  materialPinDefaultPropertyKey,
  materialPinTypePropertyKey,
  readMaterialPinType,
  setMaterialPinType,
  type MaterialPinDefault,
  type MaterialPinDefaultContext,
} from "./pin-defaults";
export {
  componentCount,
  isMaterialTextureType,
  isNumericType,
  materialTypeLabel,
  type MaterialConversion,
  type MaterialNumericType,
  type MaterialValueType,
} from "./types";
export {
  validateMaterialDocument,
  validateMaterialFunctionDocument,
  type MaterialCapabilities,
  type MaterialDiagnostic,
  type MaterialDiagnosticSeverity,
  type MaterialValidationContext,
} from "./validate";
export {
  classifyMaterialCost,
  materialPreviewError,
  materialPreviewReducer,
  createMaterialPreviewState,
  renderActionEnabled,
  type MaterialCostClass,
  type MaterialPreviewEvent,
  type MaterialPreviewPolicy,
  type MaterialPreviewState,
  type MaterialPreviewStatus,
} from "./preview-state";
export { isMaterialParameterNode, isMaterialTextureParameter, isPerInstanceParameter, materialParameterKind, materialParameterName, validateMaterialParameterNames } from "./parameters";
export {
  canConvertMaterialConstantToParameter,
  canConvertMaterialParameterToConstant,
  convertMaterialConstantToParameter,
  convertMaterialParameterToConstant,
  materialParameterValueType,
  nameNewMaterialParameters,
  renameMaterialParameter,
  retypeMaterialParameter,
  type MaterialParameterValueType,
} from "./parameter-authoring";
export {
  NAMED_REROUTE_DECLARATION_TYPE,
  NAMED_REROUTE_USAGE_TYPE,
  defaultNamedRerouteColor,
  isNamedRerouteDeclarationType,
  isNamedRerouteUsageType,
  nameNewNamedReroutes,
  namedRerouteColor,
  namedRerouteColorCss,
  namedRerouteDeclarationId,
  namedRerouteDeclarations,
  namedRerouteName,
  remapPastedNamedReroutes,
  renameNamedReroute,
  uniqueNamedRerouteName,
  type NamedRerouteColor,
  type NamedRerouteDeclaration,
} from "./named-reroute";
export { customGlslInterface, customGlslInterfaceError, newCustomGlslProperties, type CustomGlslPin } from "./custom-glsl";
export { materialGradientStops, type MaterialGradientStop } from "./gradient";
export * from "./vector-mask";
export * from "./static-switch";
export * from "./space-transform";
export * from "./noise-settings";
export * from "./global-parameter";

export { ignoredMaterialOutputPins } from "./output-pin-use";
export { ATTRIBUTE_BLENDS, attributeBlend, BLEND_ATTRIBUTES_TYPE, MATERIAL_ATTRIBUTES, takesMaterialAttributes, usesMaterialAttributes, type AttributeBlend } from "./material-attributes";
export { setUseMaterialAttributes } from "./use-material-attributes";
export { buildMaterialParameterCatalog, materialParameterDefaults, materialGraphParameters } from "./material-parameter-catalog";
export { convertGlslToMaterial, type GlslToMaterialOptions, type GlslToMaterialResult } from "./glsl-to-material";
export {
  MATERIAL_INSTANCE_MAX_DEPTH,
  createDefaultMaterialInstanceDocument,
  isMaterialInstanceContent,
  materialInstanceDependencies,
  materializeMaterialInstance,
  materializeMaterialInstances,
  normalizeMaterialInstanceDocument,
  resolveMaterialInstance,
  type MaterialInstanceDocument,
  type MaterialInstanceOverride,
  type MaterialInstanceResolution,
  type MaterialSource,
} from "./material-instance";
export {
  materialNodePreviewDocument,
  materialNodePreviewOutputs,
  type MaterialNodePreviewOutput,
  type MaterialNodePreviewTarget,
} from "./node-preview";
