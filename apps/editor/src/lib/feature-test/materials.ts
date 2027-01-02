import { UNITS_PER_METRE, type MaterialParameterValue, type SerializedComponent } from "@haptic/core";
import {
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  createDefaultMaterialInstanceDocument,
  type MaterialDocument,
  type MaterialDomain,
  type MaterialFunctionDocument,
  type MaterialFunctionPin,
  type MaterialGraphEdge,
  type MaterialGraphNode,
  type MaterialInstanceDocument,
} from "@haptic/shader-graph";
import { newAssetFileName, type CreatableAssetType } from "../content-browser-helpers";
import {
  actor,
  instanceComponents,
  meshComp,
  requireRef,
  tf,
  type FeatureTestClassRef,
  type FeatureTestContext,
  type Vec3,
} from "./context";
import { classGraph, gExec, getComponentVar, gNode, gWire, printString } from "./graph";
import { m } from "./layout";

/** Folder under `assets/FeatureTest/` for every Material, Material Function and Material Instance. */
const FEATURE_TEST_MATERIALS_FOLDER = "Materials";

/** Asset names, so sibling FeatureTest modules can look the assets up by path. */
export const FEATURE_TEST_MATERIAL_NAMES = {
  tintFunction: "FT_MatTintFn",
  pulseFunction: "FT_MatPulseFn",
  /** Takes a whole surface and returns it with moss on what faces up. */
  mossFunction: "FT_MatMossFn",
  surface: "FT_MatSurface",
  surfaceInstance: "FT_MatSurfaceInstance",
  surfaceInstanceMetal: "FT_MatSurfaceInstanceMetal",
  /** Class on the chained instance's sphere that reads and sets its parameters in Play. */
  parameterProbe: "FT_MatParameterProbe",
  emissive: "FT_MatEmissive",
  /** Emit Light: its Glow parameter is what it shows and what it lights with; the Instance sets another. */
  lamp: "FT_MatLamp",
  lampInstance: "FT_MatLampInstance",
  perInstanceTint: "FT_MatPerInstanceTint",
  translucent: "FT_MatGlass",
  masked: "FT_MatNoiseMasked",
  /** Metal and moss, each a surface on one wire (Material Attributes). */
  layered: "FT_MatLayered",
  /** Custom water outside the Water system: a Depth Fade foam line, Translucent and Opaque. */
  foamPool: "FT_MatFoamPool",
  foamPoolOpaque: "FT_MatFoamPoolOpaque",
  particle: "FT_MatParticleSoft",
  particleSmoke: "FT_MatParticleSmoke",
  particleAdditive: "FT_MatParticleGlow",
  particleSheet: "FT_MatParticleSheet",
  postProcess: "FT_MatPostGrade",
  postDepthEdges: "FT_MatPostDepthEdges",
  landscape: "FT_MatLandscape",
  overlayUnlit: "FT_MatOverlayUnlit",
  /** User Interface Multiply: a warm stain over what is beneath (coloured on FT_HUD, grey on FT_LayerGrade). */
  uiMultiply: "FT_MatUiMultiply",
  uiRoundedPanel: "FT_MatUiRoundedPanel",
  uiRoundedPanelInstance: "FT_MatUiRoundedPanelInstance",
  uiHealthBar: "FT_MatUiHealthBar",
  uiCooldown: "FT_MatUiCooldown",
  /** A solid User Interface colour, and one Instance of it per 2D Button state. */
  uiButtonSolid: "FT_MatUiButtonSolid",
  uiButtonNormal: "FT_MatUiButtonNormal",
  uiButtonHovered: "FT_MatUiButtonHovered",
  uiButtonPressed: "FT_MatUiButtonPressed",
  uiButtonDisabled: "FT_MatUiButtonDisabled",
  uiButtonFocused: "FT_MatUiButtonFocused",
  text: "FT_MatText",
  /** Text Multiply: blue ink that darkens what is behind the glyphs. */
  textMultiply: "FT_MatTextMultiply",
  /** Scene Layer post-process: a warm grade that keeps the layer's alpha (FT_LayerGrade's stack). */
  layerGrade: "FT_MatLayerGrade",
  globalTint: "FT_MatGlobalTint",
  decalLit: "FT_MatDecalLit",
  decalLitInstance: "FT_MatDecalLitInstance",
  decalGlow: "FT_MatDecalGlow",
  decalMultiply: "FT_MatDecalMultiply",
  decalMasked: "FT_MatDecalMasked",
  decalOpaque: "FT_MatDecalOpaque",
} as const;

const NAMES = FEATURE_TEST_MATERIAL_NAMES;
const FOLDER = FEATURE_TEST_MATERIALS_FOLDER;
/** Graph editor grid for authored node positions. */
const COLUMN = 300;
const ROW = 170;

type Graph = { nodes: MaterialGraphNode[]; edges: MaterialGraphEdge[] };
type MaterialSettings = Partial<
  Pick<MaterialDocument, "shadingModel" | "blendMode" | "twoSided" | "alphaCutoff" | "boundsPadding" | "emitLight" | "preview">
>;

/** Guid of a Material, Material Function or Material Instance this module created. */
export function featureTestMaterialAssetGuid(
  ctx: FeatureTestContext,
  type: Extract<CreatableAssetType, "Material" | "MaterialFunction" | "MaterialInstance">,
  name: string,
): string {
  const asset = ctx.registry.getByPath(ctx.storagePath(FOLDER, newAssetFileName(type, name)));
  return requireRef(asset?.header.guid, `${type} ${name}`);
}

/**
 * Material Functions, Materials (every domain: surface, landscape, post
 * process, particle, text, decal: one Decal root per Blend Mode, user
 * interface) and Material Instances (a chained surface pair, a particle-domain
 * instance, a decal instance and a user interface instance). Fills every
 * `ctx.assets.materials` key.
 *
 * Parameter names (override keys for instances, post-process entries,
 * scene-owned overrides and `material.set*Parameter` script nodes):
 * - surface: `Albedo` (texture), `Tint` (color), `Brightness`, `Roughness`, `Metallic`, `Emissive Color` (color)
 * - emissive: `Base Color` (color), `Roughness`, `Scroll Speed`, `Emissive Strength`
 * - layered: `Shade` (0..1, how bright its colors stay)
 * - lamp: `Glow` (color), `Strength`
 * - translucent: `Base Color` (color), `Opacity`, `Roughness`, `Rim Color` (color)
 * - foamPool / foamPoolOpaque: `Water Color` (color), `Foam Width` (centimetres)
 * - particle / particleAdditive: `Intensity` (+ `Falloff` on the additive glow)
 * - particleSheet: `Sheet` (texture)
 * - postProcess: `Desaturation` (0..1), `Vignette` (0..1 edge darkening)
 * - postDepthEdges: `Haze Color` (color), `Haze Start` and `Haze End` (centimetres), `Edge Color` (color), `Edge Width` (pixels)
 * - overlayUnlit: `Tint` (color), `Opacity`, `Scroll Speed`
 * - uiMultiply: `Stain` (color), `Opacity`; textMultiply: `Ink` (color); layerGrade: `Grade` (color)
 * - overlayUnlit (user interface): `Tint` (color), `Opacity`, `Scroll Speed`
 * - uiRoundedPanel: `Fill Color` (color), `Border Color` (color), `Corner Radius`, `Border Width`
 * - uiHealthBar: `Progress` (0..1), `Track Color` (color)
 * - uiCooldown: `Cooldown Speed` (sweeps per second), `Ready Color` (color), `Charging Color` (color)
 * - uiButtonSolid: `Color` (color, its alpha the opacity); its five state Instances override it
 * - landscape: none (see `landscapeMaterial` for the paint layer semantics)
 * - decalLit: `Albedo` (texture), `Tint` (color), `Roughness`; decalGlow: `Glow Color` (color);
 *   decalMultiply: `Stain Color` (color); decalMasked: `Cell Density`; decalOpaque: `Stripe Color` (color)
 */
export async function buildFeatureTestMaterials(ctx: FeatureTestContext): Promise<void> {
  const colormap = requireRef(ctx.assets.textures.colormap, "the colormap Texture");
  const pixelArt = requireRef(ctx.assets.textures.colormapPixelArt, "the pixel art colormap Texture");

  const tintGuid = await saveFunction(ctx, NAMES.tintFunction, tintFunction(NAMES.tintFunction));
  const pulseGuid = await saveFunction(ctx, NAMES.pulseFunction, pulseFunction(NAMES.pulseFunction));

  const mossGuid = await saveFunction(ctx, NAMES.mossFunction, mossFunction(NAMES.mossFunction));

  const surface = await saveMaterial(ctx, NAMES.surface, surfaceMaterial(NAMES.surface, colormap, tintGuid, pulseGuid));
  const surfaceInstance = await saveInstance(ctx, NAMES.surfaceInstance, surface, "surface", {
    Tint: color(1, 0.4, 0.32),
    Brightness: float(METAL_PARAMETERS.inheritedBrightness),
    Roughness: float(0.25),
    "Emissive Color": color(0.05, 0.25, 0.8),
  });
  // A chained instance: inherits the coral tint, then swaps the albedo texture and goes metallic.
  const surfaceInstanceMetal = await saveInstance(ctx, NAMES.surfaceInstanceMetal, surfaceInstance, "surface", {
    Metallic: float(1),
    Roughness: float(METAL_PARAMETERS.roughness),
    Albedo: { kind: "texture", textureAssetGuid: pixelArt },
  });
  parameterProbeByContext.set(ctx, await saveParameterProbe(ctx, surfaceInstanceMetal));
  const emissive = await saveMaterial(ctx, NAMES.emissive, emissiveMaterial(NAMES.emissive));
  const lamp = await saveMaterial(ctx, NAMES.lamp, lampMaterial(NAMES.lamp));
  const lampInstance = await saveInstance(ctx, NAMES.lampInstance, lamp, "surface", { Glow: color(0.25, 0.6, 1) });
  await saveMaterial(ctx, NAMES.perInstanceTint, perInstanceTintMaterial(NAMES.perInstanceTint));
  const translucent = await saveMaterial(ctx, NAMES.translucent, glassMaterial(NAMES.translucent));
  await saveMaterial(ctx, NAMES.masked, noiseMaskedMaterial(NAMES.masked));
  await saveMaterial(ctx, NAMES.layered, layeredMaterial(NAMES.layered, mossGuid, requireRef(ctx.assets.textures.colormapNormal, "the colormap as a normal map")));
  await saveMaterial(ctx, NAMES.foamPool, foamPoolMaterial(NAMES.foamPool, "translucent"));
  await saveMaterial(ctx, NAMES.foamPoolOpaque, foamPoolMaterial(NAMES.foamPoolOpaque, "opaque"));

  const particle = await saveMaterial(ctx, NAMES.particle, particleSoftMaterial(NAMES.particle));
  await saveInstance(ctx, NAMES.particleSmoke, particle, "particle", { Intensity: float(0.75) });
  const particleAdditive = await saveMaterial(ctx, NAMES.particleAdditive, particleGlowMaterial(NAMES.particleAdditive));
  const particleSheet = await saveMaterial(ctx, NAMES.particleSheet, particleSheetMaterial(NAMES.particleSheet,
    requireRef(ctx.assets.textures.spriteSheet, "the sprite sheet Texture")));
  const postProcess = await saveMaterial(ctx, NAMES.postProcess, postGradeMaterial(NAMES.postProcess));
  const postDepthEdges = await saveMaterial(ctx, NAMES.postDepthEdges, postDepthEdgesMaterial(NAMES.postDepthEdges));
  const landscape = await saveMaterial(ctx, NAMES.landscape, landscapeMaterial(NAMES.landscape));
  const overlayUnlit = await saveMaterial(ctx, NAMES.overlayUnlit, overlayUnlitMaterial(NAMES.overlayUnlit));
  await saveMaterial(ctx, NAMES.uiMultiply, uiMultiplyMaterial(NAMES.uiMultiply));
  const uiRoundedPanel = await saveMaterial(ctx, NAMES.uiRoundedPanel, uiRoundedPanelMaterial(NAMES.uiRoundedPanel));
  // A darker, square-cornered track for the HUD's Progress Bar.
  await saveInstance(ctx, NAMES.uiRoundedPanelInstance, uiRoundedPanel, "ui", {
    "Fill Color": color(0.08, 0.1, 0.16, 0.9),
    "Border Color": color(0.55, 0.85, 1),
    "Corner Radius": float(4),
  });
  await saveMaterial(ctx, NAMES.uiHealthBar, uiHealthBarMaterial(NAMES.uiHealthBar));
  await saveMaterial(ctx, NAMES.uiCooldown, uiCooldownMaterial(NAMES.uiCooldown));
  // One solid colour per 2D Button state: numeric colours, so a Play capture tells the states apart.
  const uiButtonSolid = await saveMaterial(ctx, NAMES.uiButtonSolid, uiSolidMaterial(NAMES.uiButtonSolid));
  for (const [name, rgb] of FEATURE_TEST_BUTTON_STATE_COLORS) await saveInstance(ctx, name, uiButtonSolid, "ui", { Color: color(rgb[0], rgb[1], rgb[2]) });
  await saveMaterial(ctx, NAMES.text, textMaterial(NAMES.text));
  await saveMaterial(ctx, NAMES.textMultiply, textMultiplyMaterial(NAMES.textMultiply));
  await saveMaterial(ctx, NAMES.layerGrade, layerGradeMaterial(NAMES.layerGrade));
  // Decal domain: one root per Blend Mode (each root is one program), lit and unlit, a normal-mapped and an emissive
  // one, and an Instance.
  const decalLit = await saveMaterial(ctx, NAMES.decalLit, decalLitMaterial(NAMES.decalLit, colormap));
  const decalLitInstance = await saveInstance(ctx, NAMES.decalLitInstance, decalLit, "decal", { Tint: color(0.55, 1, 0.6), Roughness: float(0.3) });
  const decalGlow = await saveMaterial(ctx, NAMES.decalGlow, decalGlowMaterial(NAMES.decalGlow));
  const decalMultiply = await saveMaterial(ctx, NAMES.decalMultiply, decalMultiplyMaterial(NAMES.decalMultiply));
  const decalMasked = await saveMaterial(ctx, NAMES.decalMasked, decalMaskedMaterial(NAMES.decalMasked));
  const decalOpaque = await saveMaterial(ctx, NAMES.decalOpaque, decalOpaqueMaterial(NAMES.decalOpaque));

  Object.assign(ctx.assets.materials, {
    decalLit,
    decalLitInstance,
    decalGlow,
    decalMultiply,
    decalMasked,
    decalOpaque,
    surface,
    surfaceInstance,
    emissive,
    lamp,
    lampInstance,
    translucent,
    particle,
    particleAdditive,
    particleSheet,
    postProcess,
    postDepthEdges,
    landscape,
    overlayUnlit,
  });
}

/** Parameters of `FT_MatSurfaceInstanceMetal` the parameter probe reads: its own Roughness and the Brightness it inherits from `FT_MatSurfaceInstance`. */
const METAL_PARAMETERS = { roughness: 0.3, inheritedBrightness: 1.15, probeRoughness: 0.8 } as const;

const parameterProbeByContext = new WeakMap<FeatureTestContext, { ref: FeatureTestClassRef; components: SerializedComponent[] }>();

/**
 * `FT_MatParameterProbe`: a sphere in `FT_MatSurfaceInstanceMetal` whose Begin Play reads its Material Object
 * with Get Material Float Parameter: its own Roughness 0.3 and the Brightness 1.15 it inherits through the chain. Set
 * Material Float Parameter then sets Roughness 0.8, which reads back, and Reset Material Float Parameter returns it to
 * 0.3. It prints a line the scene check requires.
 */
async function saveParameterProbe(ctx: FeatureTestContext, metal: string): Promise<{ ref: FeatureTestClassRef; components: SerializedComponent[] }> {
  const components = [meshComp("prefab-mesh", "sphere", { materialGuid: metal })];
  const read = (id: string, x: number, name: string) => gNode(id, "material.getFloatParameter", x, 300, { "default:name": name });
  const check = (id: string, x: number, expected: number, message: string) =>
    gNode(id, "debug.assertEqual", x, 0, { "default:expected": expected, "default:message": message });
  const graph = classGraph({
    components,
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("mesh", "component.getNamed", 0, 300, { componentClassId: "MeshComponent", implicitSelf: true }),
      getComponentVar("material", "MeshComponent", "materialObject", 240, 300),
      read("roughness", 480, "Roughness"),
      check("assert-roughness", 480, METAL_PARAMETERS.roughness, "Get Material Float Parameter did not read FT_MatSurfaceInstanceMetal's Roughness"),
      read("brightness", 740, "Brightness"),
      check("assert-brightness", 740, METAL_PARAMETERS.inheritedBrightness, "Get Material Float Parameter did not read the Brightness the chained instance inherits"),
      gNode("set-roughness", "material.setFloatParameter", 1000, 0, { "default:name": "Roughness", "default:value": METAL_PARAMETERS.probeRoughness }),
      read("roughness-set", 1260, "Roughness"),
      check("assert-roughness-set", 1260, METAL_PARAMETERS.probeRoughness, "Set Material Float Parameter did not change Roughness"),
      gNode("reset-roughness", "material.resetFloatParameter", 1520, 0, { "default:name": "Roughness" }),
      read("roughness-reset", 1780, "Roughness"),
      check("assert-roughness-reset", 1780, METAL_PARAMETERS.roughness, "Reset Material Float Parameter did not restore Roughness"),
      printString("heard", 2040, 0, "FT_MatParameterProbe read, set and reset FT_MatSurfaceInstanceMetal's Roughness"),
    ],
    edges: [
      gExec("begin", "assert-roughness"),
      gExec("assert-roughness", "assert-brightness"),
      gExec("assert-brightness", "set-roughness"),
      gExec("set-roughness", "assert-roughness-set"),
      gExec("assert-roughness-set", "reset-roughness"),
      gExec("reset-roughness", "assert-roughness-reset"),
      gExec("assert-roughness-reset", "heard"),
      gWire("mesh", "out", "material", "target"),
      ...["roughness", "brightness", "set-roughness", "roughness-set", "reset-roughness", "roughness-reset"].map((id) => gWire("material", "value", id, "material")),
      gWire("roughness", "value", "assert-roughness", "actual"),
      gWire("brightness", "value", "assert-brightness", "actual"),
      gWire("roughness-set", "value", "assert-roughness-set", "actual"),
      gWire("roughness-reset", "value", "assert-roughness-reset", "actual"),
    ],
  });
  const ref = await ctx.saveClass({ folder: FOLDER, name: NAMES.parameterProbe, parentClass: "Actor", graph });
  return { ref, components };
}

/**
 * `FT_MatGlobalTint`: Base Color is the Sky Tint parameter of `FT_GlobalParams`, through a
 * Global Parameter node. Built once the scripting types created the collection.
 */
export async function buildFeatureTestGlobalParameterMaterial(ctx: FeatureTestContext, collectionGuid: string): Promise<void> {
  const doc = blankMaterial(NAMES.globalTint, "surface");
  node(doc, "sky-tint", "global.parameter", 0, 0, { collectionGuid, parameterId: "ft-global-sky-tint", valueType: "color" });
  node(doc, "roughness", "const.float", 0, 1, { value: [0.4] });
  node(doc, "output", "output.surface", 1, 0);
  wire(doc, "sky-tint", "rgb", "output", "baseColor");
  wire(doc, "roughness", "out", "output", "roughness");
  await saveMaterial(ctx, NAMES.globalTint, doc);
}

/**
 * `Meshes and Materials` zone: floor, one of every primitive kind in the
 * surface Material, a row of Material / Instance spheres and shapes (instance,
 * chained instance, scene-owned private overrides, emissive, translucent,
 * masked), a row of crates varying a Per Instance Tint of one Material, and Holiday Pack Models keeping their slot Materials beside one with
 * a whole-mesh Material override, and behind them two pools of custom water, each a plain Ground with a foam line where
 * it meets the shapes standing in it.
 */
export async function placeFeatureTestMaterials(ctx: FeatureTestContext): Promise<void> {
  const zone = ctx.zone("meshes");
  zone.floor();
  const materials = ctx.assets.materials;
  const surface = requireRef(materials.surface, "the surface Material");
  const surfaceInstance = requireRef(materials.surfaceInstance, "the surface Material Instance");
  const emissive = requireRef(materials.emissive, "the emissive Material");
  const translucent = requireRef(materials.translucent, "the translucent Material");
  const metal = featureTestMaterialAssetGuid(ctx, "MaterialInstance", NAMES.surfaceInstanceMetal);
  const masked = featureTestMaterialAssetGuid(ctx, "Material", NAMES.masked);

  const place = (
    id: string,
    name: string,
    kind: "box" | "sphere" | "cylinder" | "plane" | "ground",
    position: Vec3,
    materialGuid: string | null,
    options: { scale?: Vec3; rotationDeg?: Vec3 } = {},
  ) => {
    const mesh = meshComp(`ft-mat-${id}-mesh`, kind, { materialGuid });
    return ctx.addActor(actor(`ft-mat-${id}`, name, tf(position, options), [mesh]), { zone: "meshes" });
  };

  // Front row: every primitive kind in the textured surface Material.
  place("box", "Primitive Box", "box", zone.at(-8, 0.75, -7), surface);
  place("sphere", "Primitive Sphere", "sphere", zone.at(-4, 0.75, -7), surface);
  place("cylinder", "Primitive Cylinder", "cylinder", zone.at(0, 0.75, -7), surface);
  place("plane", "Primitive Plane", "plane", zone.at(4, 0.75, -7), surface);
  place("ground", "Primitive Ground", "ground", zone.at(8, 0.02, -7), surface, { scale: [0.3, 1, 0.3] });

  // Middle row: one shape per Material or Material Instance.
  place("surface", "Surface Material", "sphere", zone.at(-9.6, 0.75, -1), surface);
  place("instance", "Material Instance", "sphere", zone.at(-6.4, 0.75, -1), surfaceInstance);
  // The chained instance's sphere is `FT_MatParameterProbe`, which reads and sets its parameters in Play.
  const probe = parameterProbeByContext.get(ctx);
  if (!probe || !metal) throw new Error("FeatureTest Materials must be built before placement.");
  ctx.addActor(actor("ft-mat-instance-metal", "Chained Material Instance", tf(zone.at(-3.2, 0.75, -1)),
    instanceComponents("ft-mat-instance-metal", probe.components), { classId: probe.ref.classId }), { zone: "meshes" });
  const privateOverrides = place("private", "Private Overrides", "sphere", zone.at(0, 0.75, -1), surface);
  privateOverrides.components[0]!.materialInstance = {
    materialGuid: surface,
    parameters: {
      Tint: color(0.35, 1, 0.4),
      Roughness: float(0.9),
      "Emissive Color": color(0, 0, 0),
    },
  };
  place("emissive", "Emissive Material", "cylinder", zone.at(3.2, 0.75, -1), emissive);
  place("translucent", "Translucent Material", "sphere", zone.at(6.4, 0.9, -1), translucent);
  place("masked", "Masked Material", "plane", zone.at(9.6, 1, -1), masked, { scale: [1.3, 1.3, 1.3] });
  // The translucent Material's Fresnel rim on flat faces too: one normal per face, so a box face takes one tone and the
  // plane a gentle gradient, as in Unreal.
  place("translucent-box", "Translucent Material Box", "box", zone.at(4.8, 0.75, -4), translucent);
  place("translucent-plane", "Translucent Material Plane", "plane", zone.at(8, 1, -4), translucent);

  // Two surfaces on one Material, blended as wholes: brass, with moss where the ball faces up.
  place("layered", "Layered Material", "sphere", zone.at(-4.8, 0.75, -4), featureTestMaterialAssetGuid(ctx, "Material", NAMES.layered));

  // Per-instance row: crates of one Material, each overriding only its Per Instance Tint, so they keep sharing it and
  // draw in one batch.
  const perInstanceTint = featureTestMaterialAssetGuid(ctx, "Material", NAMES.perInstanceTint);
  const tints: Array<[number, number, number]> = [[0.95, 0.3, 0.25], [0.95, 0.75, 0.2], [0.35, 0.85, 0.35], [0.25, 0.6, 0.95], [0.7, 0.4, 0.9]];
  tints.forEach(([r, g, b], index) => {
    const crate = place(`per-instance-${index + 1}`, `Per Instance Tint ${index + 1}`, "box", zone.at(-8 + index * 4, 0.5, 2.5), perInstanceTint,
      { scale: [0.66, 0.66, 0.66] });
    crate.components[0]!.materialInstance = { materialGuid: perInstanceTint, parameters: { Tint: color(r, g, b) } };
  });
  // Its color is a Global Parameter Collection's Sky Tint, which every Material reading it shares.
  place("global-tint", "Global Parameter Material", "sphere", zone.at(10.5, 0.75, 2.5),
    featureTestMaterialAssetGuid(ctx, "Material", NAMES.globalTint));

  // Back row: Holiday Pack Models keep their imported slot Materials; the last overrides the whole mesh.
  const models = ctx.assets.models;
  const model = (id: string, name: string, guid: string, position: Vec3, scale: number, materialGuid: string | null) => {
    const mesh = meshComp(`ft-mat-${id}-mesh`, "box", { assetGuid: guid, materialGuid });
    ctx.addActor(
      actor(`ft-mat-${id}`, name, tf(position, { rotationDeg: [0, 160, 0], scale: [scale, scale, scale] }), [mesh]),
      { zone: "meshes" },
    );
  };
  model("train", "Train Locomotive", requireRef(models["train-locomotive"], "the train-locomotive Model"), zone.at(-8, 0, 6), 3, null);
  model("snowman", "Snowman", requireRef(models.snowman, "the snowman Model"), zone.at(-3, 0, 6), 1.5, null);
  model("lantern", "Lantern", requireRef(models.lantern, "the lantern Model"), zone.at(2, 0, 6), 1, null);
  model(
    "snowman-override",
    "Snowman Material Override",
    requireRef(models.snowman, "the snowman Model"),
    zone.at(7, 0, 6),
    1.5,
    surfaceInstance,
  );

  // Custom water outside the Water system: the same graph Translucent and Opaque, 35 cm over the floor.
  for (const [id, name, material, x] of [
    ["foam-pool", "Custom Water (Translucent)", NAMES.foamPool, -5],
    ["foam-pool-opaque", "Custom Water (Opaque)", NAMES.foamPoolOpaque, 5],
  ] as const) {
    place(id, name, "ground", zone.at(x, 0.35, 10), featureTestMaterialAssetGuid(ctx, "Material", material), { scale: [0.7, 1, 0.3] });
    place(`${id}-box`, `${name} Box`, "box", zone.at(x - 2, 0.35, 10), surfaceInstance, { rotationDeg: [0, 30, 0], scale: [0.8, 0.8, 0.8] });
    place(`${id}-sphere`, `${name} Sphere`, "sphere", zone.at(x, 0.3, 10), surfaceInstance);
    place(`${id}-post`, `${name} Post`, "cylinder", zone.at(x + 2, 0.5, 10), surfaceInstance, { scale: [0.5, 1, 0.5] });
  }
}

// ---------------------------------------------------------------------------
// Asset writers

async function saveMaterial(ctx: FeatureTestContext, name: string, doc: MaterialDocument): Promise<string> {
  return (await ctx.createAsset("Material", FOLDER, name, { payload: payload(doc) })).guid;
}

async function saveFunction(ctx: FeatureTestContext, name: string, doc: MaterialFunctionDocument): Promise<string> {
  return (await ctx.createAsset("MaterialFunction", FOLDER, name, { payload: payload(doc) })).guid;
}

/** Instances carry their root's domain so domain-filtered pickers (particle, post process, decal, user interface) list them. */
async function saveInstance(
  ctx: FeatureTestContext,
  name: string,
  parentGuid: string,
  domain: MaterialDomain,
  overrides: Record<string, MaterialParameterValue>,
): Promise<string> {
  const doc: MaterialInstanceDocument = {
    ...createDefaultMaterialInstanceDocument(name, parentGuid),
    domain,
    overrides,
    preview: { mesh: domain === "particle" || domain === "ui" ? "plane" : "sphere", customMeshGuid: null },
  };
  return (await ctx.createAsset("MaterialInstance", FOLDER, name, { payload: payload(doc) })).guid;
}

function payload(value: object): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function float(value: number): MaterialParameterValue {
  return { kind: "float", value };
}

function color(r: number, g: number, b: number, a = 1): MaterialParameterValue {
  return { kind: "color", value: [r, g, b, a] };
}

// ---------------------------------------------------------------------------
// Graph builders

function node(
  graph: Graph,
  id: string,
  type: string,
  column: number,
  row: number,
  properties: Record<string, unknown> = {},
): void {
  graph.nodes.push({ id, type, position: { x: column * COLUMN, y: row * ROW }, properties });
}

function wire(graph: Graph, from: string, fromPin: string, to: string, toPin: string): void {
  graph.edges.push({
    id: `${from}:${fromPin}:${to}:${toPin}`,
    sourceNodeId: from,
    sourcePinId: fromPin,
    targetNodeId: to,
    targetPinId: toPin,
  });
}

/**
 * Splat a wired float into a vector. A wired float feeding a wider pin is
 * padded with 1s, not splatted, so scaling a color needs this Combine.
 */
function splat(
  graph: Graph,
  id: string,
  from: string,
  fromPin: string,
  column: number,
  row: number,
  width: 3 | 4,
): string {
  node(graph, id, "vector.combine", column, row);
  for (const channel of width === 4 ? ["x", "y", "z", "w"] : ["x", "y", "z"]) wire(graph, from, fromPin, id, channel);
  return width === 4 ? "xyzw" : "xyz";
}

function blankMaterial(name: string, domain: MaterialDomain, settings: MaterialSettings = {}): MaterialDocument {
  return { ...createDefaultMaterialDocument(name, domain), ...settings, nodes: [], edges: [] };
}

function blankFunction(
  name: string,
  description: string,
  inputs: MaterialFunctionPin[],
  outputs: MaterialFunctionPin[],
  outputColumn: number,
): MaterialFunctionDocument {
  const fn: MaterialFunctionDocument = {
    ...createDefaultMaterialFunctionDocument(name),
    description,
    inputs,
    outputs,
    nodes: [],
    edges: [],
  };
  node(fn, "inputs", "function.input", 0, 0);
  node(fn, "outputs", "function.output", outputColumn, 0);
  return fn;
}

// ---------------------------------------------------------------------------
// Material Functions (domain-neutral bodies, no parameter nodes)

/** Picture at UV × Tint × Brightness: samples the Texture the surface Material passes in, and tints it. */
function tintFunction(name: string): MaterialFunctionDocument {
  const fn = blankFunction(
    name,
    "Samples a Texture and multiplies it by a tint and a scalar brightness.",
    [
      { id: "in_picture", name: "Picture", type: "texture" },
      { id: "in_uv", name: "UV", type: "vec2", defaultValue: [0, 0] },
      { id: "in_tint", name: "Tint", type: "vec3", defaultValue: [1, 1, 1] },
      { id: "in_brightness", name: "Brightness", type: "float", defaultValue: [1] },
    ],
    [{ id: "out_color", name: "Result", type: "vec3" }],
    4,
  );
  node(fn, "sample", "texture.sample", 1, 0);
  node(fn, "tinted", "math.multiply", 2, 0);
  const gainPin = splat(fn, "gain", "inputs", "in_brightness", 2, 1, 3);
  node(fn, "scaled", "math.multiply", 3, 0);
  wire(fn, "inputs", "in_picture", "sample", "texture");
  wire(fn, "inputs", "in_uv", "sample", "uv");
  wire(fn, "sample", "rgb", "tinted", "a");
  wire(fn, "inputs", "in_tint", "tinted", "b");
  wire(fn, "tinted", "out", "scaled", "a");
  wire(fn, "gain", gainPin, "scaled", "b");
  wire(fn, "scaled", "out", "outputs", "out_color");
  return fn;
}

/** A surface with moss where it faces up: the whole surface goes in and comes out on one wire. */
function mossFunction(name: string): MaterialFunctionDocument {
  const fn = blankFunction(
    name,
    "Grows moss on the parts of a surface that face up.",
    [{ id: "in_surface", name: "Surface", type: "attributes" }],
    [{ id: "out_surface", name: "Result", type: "attributes" }],
    5,
  );
  node(fn, "moss", "attributes.make", 2, 2, { "default:baseColor": [0.3, 0.45, 0.16], "default:roughness": [0.95], "default:ambientOcclusion": [0.6] });
  node(fn, "facing", "input.worldNormal", 0, 1);
  node(fn, "axes", "vector.split", 1, 1);
  node(fn, "amount", "math.smoothstep", 2, 1, { "default:edgeA": [0.25], "default:edgeB": [0.7] });
  node(fn, "grown", "attributes.blend", 4, 0);
  wire(fn, "facing", "normal", "axes", "value");
  wire(fn, "axes", "y", "amount", "value");
  wire(fn, "inputs", "in_surface", "grown", "a");
  wire(fn, "moss", "out", "grown", "b");
  wire(fn, "amount", "out", "grown", "alpha");
  wire(fn, "grown", "out", "outputs", "out_surface");
  return fn;
}

/** Color × a 0.1..1 sine pulse over time at Speed (rad/s). */
function pulseFunction(name: string): MaterialFunctionDocument {
  const fn = blankFunction(
    name,
    "Scales a color by a time-driven 0.1..1 sine pulse.",
    [
      { id: "in_color", name: "Color", type: "vec3", defaultValue: [1, 0.45, 0.1] },
      { id: "in_speed", name: "Speed", type: "float", defaultValue: [2] },
    ],
    [{ id: "out_value", name: "Result", type: "vec3" }],
    6,
  );
  node(fn, "time", "input.time", 0, 1);
  node(fn, "rate", "math.multiply", 1, 1);
  node(fn, "wave", "math.sin", 2, 1);
  node(fn, "range", "math.remap", 3, 1, {
    "default:fromMin": [-1],
    "default:fromMax": [1],
    "default:toMin": [0.1],
    "default:toMax": [1],
  });
  const pulsePin = splat(fn, "pulse", "range", "out", 4, 1, 3);
  node(fn, "tint", "math.multiply", 5, 0);
  wire(fn, "time", "time", "rate", "a");
  wire(fn, "inputs", "in_speed", "rate", "b");
  wire(fn, "rate", "out", "wave", "value");
  wire(fn, "wave", "out", "range", "value");
  wire(fn, "inputs", "in_color", "tint", "a");
  wire(fn, "pulse", pulsePin, "tint", "b");
  wire(fn, "tint", "out", "outputs", "out_value");
  return fn;
}

// ---------------------------------------------------------------------------
// Surface Materials

/**
 * One swatch of the colormap (16 columns by 4 rows), a little inside its edges: pale blue to blue down a face, which the
 * coral Tint of the Instances turns coral to plum. The whole colormap on every face read as confetti.
 */
const SURFACE_SWATCH = { tiling: [0.05, 0.22], offset: [5 / 16 + 0.006, 0.25 + 0.015] } as const;

/** Lit PBR: the Albedo Texture and a colormap swatch's UV → Tint function, which samples it → Base Color, parameters, pulsing emissive function. */
function surfaceMaterial(name: string, albedoGuid: string, tintGuid: string, pulseGuid: string): MaterialDocument {
  const doc = blankMaterial(name, "surface", { preview: { mesh: "sphere", customMeshGuid: null } });
  node(doc, "albedo", "param.texture", 0, 0, { name: "Albedo", textureGuid: albedoGuid });
  node(doc, "uv", "input.uv", 0, 1);
  node(doc, "tintColor", "param.color", 0, 2, { name: "Tint", value: [0.92, 0.96, 1, 1] });
  node(doc, "brightness", "param.float", 0, 3, { name: "Brightness", value: [1] });
  node(doc, "roughness", "param.float", 0, 4, { name: "Roughness", value: [0.6] });
  node(doc, "metallic", "param.float", 0, 5, { name: "Metallic", value: [0] });
  node(doc, "glow", "param.color", 0, 6, { name: "Emissive Color", value: [0.3, 0.1, 0.02, 1] });
  node(doc, "tiling", "texture.transformUv", 1, 1, { "default:tiling": [...SURFACE_SWATCH.tiling], "default:offset": [...SURFACE_SWATCH.offset] });
  node(doc, "tint", "function.call", 3, 1, { functionGuid: tintGuid });
  node(doc, "pulse", "function.call", 3, 6, { functionGuid: pulseGuid, "default:in_speed": [1.5] });
  node(doc, "output", "output.surface", 4, 2);
  wire(doc, "albedo", "out", "tint", "in_picture");
  wire(doc, "uv", "uv", "tiling", "uv");
  wire(doc, "tiling", "out", "tint", "in_uv");
  wire(doc, "tintColor", "rgb", "tint", "in_tint");
  wire(doc, "brightness", "out", "tint", "in_brightness");
  wire(doc, "tint", "out_color", "output", "baseColor");
  wire(doc, "roughness", "out", "output", "roughness");
  wire(doc, "metallic", "out", "output", "metallic");
  wire(doc, "glow", "rgb", "pulse", "in_color");
  wire(doc, "pulse", "out_value", "output", "emissive");
  return doc;
}

/**
 * Dark lit base with color bands moving down the mesh ((1 − V) + time: V grows downward, so 1 − V counts from the
 * bottom) as emissive light. Band
 * Tiling (Vector2) scales the UVs, Glow Tint (Vector3) tints the light and Glow Gain (Vector4, four raw
 * numbers) scales it per channel; their defaults leave the look unchanged.
 */
function emissiveMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "surface");
  node(doc, "time", "input.time", 0, 0);
  node(doc, "speed", "param.float", 0, 1, { name: "Scroll Speed", value: [0.35] });
  node(doc, "uv", "input.uv", 0, 2);
  node(doc, "base", "param.color", 0, 4, { name: "Base Color", value: [0.05, 0.05, 0.07, 1] });
  node(doc, "roughness", "param.float", 0, 5, { name: "Roughness", value: [0.4] });
  node(doc, "strength", "param.float", 0, 6, { name: "Emissive Strength", value: [2.5] });
  node(doc, "tiling", "param.vec2", 0, 3, { name: "Band Tiling", value: [1, 1] });
  node(doc, "glowTint", "param.vec3", 4, 4, { name: "Glow Tint", value: [1, 1, 1] });
  node(doc, "glowGain", "param.vec4", 4, 5, { name: "Glow Gain", value: [1, 1, 1, 1] });
  node(doc, "gained", "math.multiply", 7, 4);
  node(doc, "tile", "math.multiply", 1, 3);
  node(doc, "tinted", "math.multiply", 6, 4);
  node(doc, "scroll", "math.multiply", 1, 0);
  node(doc, "split", "vector.split", 1, 2);
  node(doc, "fromBottom", "math.oneMinus", 2, 2);
  node(doc, "phase", "math.add", 2, 1);
  node(doc, "band", "math.fract", 3, 1);
  node(doc, "ramp", "color.gradient", 4, 1, {
    stops: [
      { position: 0, color: [1, 0.1, 0.6] },
      { position: 0.33, color: [0.1, 0.8, 1] },
      { position: 0.66, color: [1, 0.85, 0.1] },
      { position: 1, color: [1, 0.1, 0.6] },
    ],
  });
  const gainPin = splat(doc, "gain", "strength", "out", 4, 6, 3);
  node(doc, "glow", "math.multiply", 5, 3);
  node(doc, "output", "output.surface", 6, 3);
  wire(doc, "time", "time", "scroll", "a");
  wire(doc, "speed", "out", "scroll", "b");
  wire(doc, "uv", "uv", "tile", "a");
  wire(doc, "tiling", "out", "tile", "b");
  wire(doc, "tile", "out", "split", "value");
  wire(doc, "split", "y", "fromBottom", "value");
  wire(doc, "fromBottom", "out", "phase", "a");
  wire(doc, "scroll", "out", "phase", "b");
  wire(doc, "phase", "out", "band", "value");
  wire(doc, "band", "out", "ramp", "value");
  wire(doc, "ramp", "out", "glow", "a");
  wire(doc, "gain", gainPin, "glow", "b");
  wire(doc, "base", "rgb", "output", "baseColor");
  wire(doc, "roughness", "out", "output", "roughness");
  wire(doc, "glow", "out", "tinted", "a");
  wire(doc, "glowTint", "out", "tinted", "b");
  wire(doc, "tinted", "out", "gained", "a");
  wire(doc, "glowGain", "out", "gained", "b");
  wire(doc, "gained", "out", "output", "emissive");
  return doc;
}

/** Brass under moss: the moss function takes the metal and gives both back, and Shade darkens what comes out. */
function layeredMaterial(name: string, mossGuid: string, bumpsGuid: string): MaterialDocument {
  const doc = blankMaterial(name, "surface");
  // The colormap's numbers as a normal map whose green its Texture turns round.
  node(doc, "bumps", "texture.sample", 0, 2, { textureGuid: bumpsGuid, colorSpace: "data" });
  node(doc, "hammered", "shading.normalMap", 1, 2, { "default:strength": [0.25] });
  wire(doc, "bumps", "rgb", "hammered", "packed");
  wire(doc, "hammered", "normal", "metal", "normal");
  node(doc, "metal", "attributes.make", 0, 0, { "default:baseColor": [0.95, 0.75, 0.35], "default:metallic": [1], "default:roughness": [0.3] });
  node(doc, "mossy", "function.call", 1, 0, { functionGuid: mossGuid });
  node(doc, "parts", "attributes.break", 2, 1);
  node(doc, "shade", "param.float", 2, 3, { name: "Shade", value: [0.85] });
  node(doc, "shaded", "math.multiply", 3, 1);
  node(doc, "darker", "attributes.set", 4, 0);
  node(doc, "output", "output.surface", 5, 0, { useMaterialAttributes: true });
  wire(doc, "metal", "out", "mossy", "in_surface");
  wire(doc, "mossy", "out_surface", "parts", "in");
  wire(doc, "parts", "baseColor", "shaded", "a");
  wire(doc, "shade", "out", "shaded", "b");
  wire(doc, "mossy", "out_surface", "darker", "in");
  wire(doc, "shaded", "out", "darker", "baseColor");
  wire(doc, "darker", "out", "output", "attributes");
  return doc;
}

/** A plain surface whose base colour is the Tint parameter, marked Per Instance so each actor can vary it. */
function perInstanceTintMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "surface");
  node(doc, "tint", "param.color", 0, 0, { name: "Tint", value: [0.8, 0.8, 0.8, 1], perInstance: true });
  node(doc, "roughness", "const.float", 0, 1, { value: [0.55] });
  node(doc, "output", "output.surface", 1, 0);
  wire(doc, "tint", "rgb", "output", "baseColor");
  wire(doc, "roughness", "out", "output", "roughness");
  return doc;
}

/**
 * A dark body whose Emissive is Glow times Strength, with Emit Light on and its Light Color from that Emissive: an Instance
 * or a script that sets Glow changes what it shows and what it lights alike.
 */
function lampMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "surface", { emitLight: { enabled: true, source: "emissive", color: [1, 1, 1], intensity: 2, range: m(6) } });
  node(doc, "base", "const.color", 0, 0, { value: [0.05, 0.05, 0.05] });
  node(doc, "glow", "param.color", 0, 1, { name: "Glow", value: [1, 0.55, 0.2, 1] });
  node(doc, "strength", "param.float", 0, 2, { name: "Strength", value: [3] });
  node(doc, "lit", "math.multiply", 1, 1);
  node(doc, "output", "output.surface", 2, 0);
  wire(doc, "base", "out", "output", "baseColor");
  wire(doc, "glow", "rgb", "lit", "a");
  wire(doc, "strength", "out", "lit", "b");
  wire(doc, "lit", "out", "output", "emissive");
  return doc;
}

/**
 * Alpha-blended, two-sided glass: vertex World Position Offset ripples along
 * world X (bounds padded so it is not culled) and a fresnel rim glows.
 */
function glassMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "surface", {
    blendMode: "translucent",
    twoSided: true,
    boundsPadding: m(0.25),
    preview: { mesh: "sphere", customMeshGuid: null },
  });
  node(doc, "worldPosition", "input.worldPosition", 0, 0);
  node(doc, "time", "input.time", 0, 1);
  node(doc, "base", "param.color", 0, 3, { name: "Base Color", value: [0.35, 0.65, 0.95, 1] });
  node(doc, "opacity", "param.float", 0, 4, { name: "Opacity", value: [0.45] });
  node(doc, "roughness", "param.float", 0, 5, { name: "Roughness", value: [0.08] });
  node(doc, "rimColor", "param.color", 0, 6, { name: "Rim Color", value: [0.2, 0.8, 1, 1] });
  node(doc, "rim", "shading.fresnel", 0, 7, { "default:exponent": [3] });
  node(doc, "split", "vector.split", 1, 0);
  node(doc, "rate", "math.multiply", 1, 1, { "default:b": [2] });
  // World X in metres, so the ripple keeps its 2π m wavelength.
  node(doc, "metresX", "math.multiply", 1, 2, { "default:b": [1 / UNITS_PER_METRE] });
  // Two columns right: Fresnel, with its Base Reflect Fraction and Normal inputs, is wider than one column.
  const rimPin = splat(doc, "rimGain", "rim", "out", 2, 7, 3);
  node(doc, "phase", "math.add", 2, 0);
  node(doc, "wave", "math.sin", 3, 0);
  node(doc, "amplitude", "math.multiply", 4, 0, { "default:b": [m(0.12)] });
  node(doc, "offset", "vector.combine", 5, 0);
  node(doc, "rimTint", "math.multiply", 5, 6);
  node(doc, "output", "output.surface", 6, 3);
  wire(doc, "worldPosition", "position", "split", "value");
  wire(doc, "time", "time", "rate", "a");
  wire(doc, "split", "x", "metresX", "a");
  wire(doc, "metresX", "out", "phase", "a");
  wire(doc, "rate", "out", "phase", "b");
  wire(doc, "phase", "out", "wave", "value");
  wire(doc, "wave", "out", "amplitude", "a");
  wire(doc, "amplitude", "out", "offset", "y");
  wire(doc, "rimGain", rimPin, "rimTint", "a");
  wire(doc, "rimColor", "rgb", "rimTint", "b");
  wire(doc, "offset", "xyz", "output", "worldPositionOffset");
  wire(doc, "base", "rgb", "output", "baseColor");
  wire(doc, "opacity", "out", "output", "opacity");
  wire(doc, "roughness", "out", "output", "roughness");
  wire(doc, "rimTint", "out", "output", "emissive");
  return doc;
}

/**
 * Custom water on any mesh: Depth Fade over Foam Width, which a slow ripple along world X widens and narrows, gives a
 * white line where the surface meets what stands in it, over Water Color.
 */
function foamPoolMaterial(name: string, blendMode: "translucent" | "opaque"): MaterialDocument {
  const doc = blankMaterial(name, "surface", { blendMode, preview: { mesh: "plane", customMeshGuid: null } });
  node(doc, "worldPosition", "input.worldPosition", 0, 0);
  node(doc, "time", "input.time", 0, 1);
  node(doc, "width", "param.float", 0, 2, { name: "Foam Width", value: [24] });
  node(doc, "water", "param.color", 0, 3, { name: "Water Color", value: [0.02, 0.22, 0.3, 1] });
  node(doc, "split", "vector.split", 1, 0);
  node(doc, "along", "math.multiply", 2, 0, { "default:b": [0.06] });
  node(doc, "phase", "math.add", 3, 0);
  node(doc, "ripple", "math.sin", 4, 0);
  node(doc, "swell", "math.multiply", 5, 0, { "default:b": [4] });
  node(doc, "distance", "math.add", 6, 1);
  node(doc, "fade", "input.depthFade", 7, 1);
  node(doc, "edge", "math.smoothstep", 8, 1, { "default:edgeA": [0.6], "default:edgeB": [0.75] });
  node(doc, "foam", "math.oneMinus", 9, 1);
  node(doc, "color", "math.mix", 10, 1, { "default:b": [0.9, 0.95, 1] });
  node(doc, "roughness", "math.mix", 10, 2, { "default:a": [0.15], "default:b": [0.8] });
  node(doc, "output", "output.surface", 11, 1);
  wire(doc, "worldPosition", "position", "split", "value");
  wire(doc, "split", "x", "along", "a");
  wire(doc, "along", "out", "phase", "a");
  wire(doc, "time", "time", "phase", "b");
  wire(doc, "phase", "out", "ripple", "value");
  wire(doc, "ripple", "out", "swell", "a");
  wire(doc, "swell", "out", "distance", "a");
  wire(doc, "width", "out", "distance", "b");
  wire(doc, "distance", "out", "fade", "distance");
  wire(doc, "fade", "fade", "edge", "value");
  wire(doc, "edge", "out", "foam", "value");
  wire(doc, "water", "rgb", "color", "a");
  wire(doc, "foam", "out", "color", "alpha");
  wire(doc, "foam", "out", "roughness", "alpha");
  wire(doc, "color", "out", "output", "baseColor");
  wire(doc, "roughness", "out", "output", "roughness");
  if (blendMode === "translucent") {
    node(doc, "opacity", "math.mix", 10, 3, { "default:a": [0.55], "default:b": [1] });
    wire(doc, "foam", "out", "opacity", "alpha");
    wire(doc, "opacity", "out", "output", "opacity");
  }
  return doc;
}

/**
 * Unlit, masked (alpha clip) Voronoi cells that drift over time; two-sided. A Quality Switch gives them one color at Low
 * in place of the gradient (Scalability's Materials group, `quality materials low`).
 */
function noiseMaskedMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "surface", {
    shadingModel: "unlit",
    blendMode: "masked",
    alphaCutoff: 0.35,
    twoSided: true,
    preview: { mesh: "plane", customMeshGuid: null },
  });
  node(doc, "time", "input.time", 0, 0);
  node(doc, "density", "param.float", 0, 1, { name: "Cell Density", value: [6] });
  node(doc, "cells", "noise.voronoi", 1, 0);
  node(doc, "ramp", "color.gradient", 2, 0, {
    stops: [
      { position: 0, color: [0.05, 0.1, 0.3] },
      { position: 0.5, color: [0.2, 0.9, 0.6] },
      { position: 1, color: [1, 1, 0.8] },
    ],
  });
  node(doc, "plain", "const.vec3", 2, 1, { value: [0.2, 0.9, 0.6] });
  node(doc, "quality", "logic.qualitySwitch", 3, 0);
  node(doc, "output", "output.surface", 4, 0);
  wire(doc, "time", "time", "cells", "offset");
  wire(doc, "density", "out", "cells", "density");
  wire(doc, "cells", "cells", "ramp", "value");
  wire(doc, "ramp", "out", "quality", "default");
  wire(doc, "plain", "out", "quality", "low");
  wire(doc, "quality", "out", "output", "baseColor");
  wire(doc, "cells", "out", "output", "alphaClip");
  return doc;
}

// ---------------------------------------------------------------------------
// User Interface Materials (2D Material, 2D Panel, 2D Joystick and 2D control parts)

/** Scrolling color bands for the HUD's 2D Material widgets, Material panels and the Progress Bar fill. */
function overlayUnlitMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "ui");
  node(doc, "uv", "input.uv", 0, 0);
  node(doc, "time", "input.time", 0, 1);
  node(doc, "speed", "param.float", 0, 2, { name: "Scroll Speed", value: [0.2] });
  node(doc, "tintColor", "param.color", 0, 3, { name: "Tint", value: [1, 1, 1, 1] });
  node(doc, "opacity", "param.float", 0, 4, { name: "Opacity", value: [0.9] });
  node(doc, "split", "vector.split", 1, 0);
  node(doc, "scroll", "math.multiply", 1, 1);
  node(doc, "phase", "math.add", 2, 0);
  node(doc, "band", "math.fract", 3, 0);
  node(doc, "ramp", "color.gradient", 4, 0, {
    stops: [
      { position: 0, color: [0.1, 0.75, 0.8] },
      { position: 0.5, color: [0.55, 0.3, 0.95] },
      { position: 1, color: [0.1, 0.75, 0.8] },
    ],
  });
  node(doc, "tinted", "math.multiply", 5, 1);
  node(doc, "output", "output.ui", 6, 1);
  wire(doc, "uv", "uv", "split", "value");
  wire(doc, "time", "time", "scroll", "a");
  wire(doc, "speed", "out", "scroll", "b");
  wire(doc, "split", "x", "phase", "a");
  wire(doc, "scroll", "out", "phase", "b");
  wire(doc, "phase", "out", "band", "value");
  wire(doc, "band", "out", "ramp", "value");
  wire(doc, "ramp", "out", "tinted", "a");
  wire(doc, "tintColor", "rgb", "tinted", "b");
  wire(doc, "tinted", "out", "output", "color");
  wire(doc, "opacity", "out", "output", "opacity");
  return doc;
}

/**
 * A rounded panel with a border, in pixels of the element: User Interface Input feeds a Rounded Rectangle, whose
 * Border mask mixes Border Color over Fill Color and whose Fill (× the fill's alpha) is the Opacity.
 */
function uiRoundedPanelMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "ui");
  node(doc, "element", "input.ui", 0, 0);
  node(doc, "radius", "param.float", 0, 2, { name: "Corner Radius", value: [12] });
  node(doc, "border", "param.float", 0, 3, { name: "Border Width", value: [3] });
  node(doc, "fillColor", "param.color", 0, 4, { name: "Fill Color", value: [0.12, 0.16, 0.26, 0.85] });
  node(doc, "borderColor", "param.color", 0, 5, { name: "Border Color", value: [1, 0.86, 0.42, 1] });
  const radiusPin = splat(doc, "corners", "radius", "out", 1, 2, 4);
  node(doc, "shape", "ui.roundedRectangle", 2, 0);
  node(doc, "edge", "math.mix", 3, 4);
  // The border is opaque; inside it the fill keeps its own alpha.
  node(doc, "alpha", "math.mix", 3, 5);
  node(doc, "opacity", "math.multiply", 4, 1);
  node(doc, "output", "output.ui", 5, 2);
  wire(doc, "element", "elementPosition", "shape", "position");
  wire(doc, "element", "elementSize", "shape", "size");
  wire(doc, "corners", radiusPin, "shape", "radius");
  wire(doc, "border", "out", "shape", "border");
  wire(doc, "fillColor", "rgb", "edge", "a");
  wire(doc, "borderColor", "rgb", "edge", "b");
  wire(doc, "shape", "borderMask", "edge", "alpha");
  wire(doc, "fillColor", "a", "alpha", "a");
  wire(doc, "shape", "borderMask", "alpha", "alpha");
  wire(doc, "shape", "fill", "opacity", "a");
  wire(doc, "alpha", "out", "opacity", "b");
  wire(doc, "edge", "out", "output", "color");
  wire(doc, "opacity", "out", "output", "opacity");
  return doc;
}

/** The 2D Button state Instances (`uiButtonNormal` … `uiButtonFocused`) and their solid colours. */
export const FEATURE_TEST_BUTTON_STATE_COLORS: ReadonlyArray<readonly [string, readonly [number, number, number]]> = [
  [FEATURE_TEST_MATERIAL_NAMES.uiButtonNormal, [0.2, 0.35, 0.8]],
  [FEATURE_TEST_MATERIAL_NAMES.uiButtonHovered, [0.25, 0.7, 0.9]],
  [FEATURE_TEST_MATERIAL_NAMES.uiButtonPressed, [0.9, 0.55, 0.15]],
  [FEATURE_TEST_MATERIAL_NAMES.uiButtonDisabled, [0.35, 0.35, 0.38]],
  [FEATURE_TEST_MATERIAL_NAMES.uiButtonFocused, [0.6, 0.3, 0.85]],
];

/** A solid colour: the Color parameter's colour, its alpha the opacity. */
function uiSolidMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "ui");
  node(doc, "fill", "param.color", 0, 0, { name: "Color", value: [1, 1, 1, 1] });
  node(doc, "output", "output.ui", 1, 0);
  wire(doc, "fill", "rgb", "output", "color");
  wire(doc, "fill", "a", "output", "opacity");
  return doc;
}

/**
 * A health bar: Linear Progress at the Progress parameter fills a red-to-green gradient (keyed by Progress) over the
 * Track Color, inside a fully rounded Rounded Rectangle mask.
 */
function uiHealthBarMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "ui");
  node(doc, "element", "input.ui", 0, 0);
  node(doc, "progress", "param.float", 0, 2, { name: "Progress", value: [0.7] });
  node(doc, "track", "param.color", 0, 3, { name: "Track Color", value: [0.1, 0.1, 0.12, 1] });
  // Corner radii past half the bar's height clamp to it: round ends at any size.
  node(doc, "shape", "ui.roundedRectangle", 1, 0, { "default:radius": [999, 999, 999, 999], "default:border": [2] });
  node(doc, "bar", "ui.linearProgress", 1, 2);
  node(doc, "health", "color.gradient", 1, 4, {
    stops: [
      { position: 0, color: [0.9, 0.15, 0.1] },
      { position: 0.5, color: [0.95, 0.8, 0.15] },
      { position: 1, color: [0.25, 0.85, 0.3] },
    ],
  });
  node(doc, "filled", "math.mix", 2, 3);
  // A light rim on the border ring.
  node(doc, "rim", "math.mix", 3, 2, { "default:b": [0.9, 0.95, 1], "pinType:b": "vec3" });
  node(doc, "output", "output.ui", 4, 1);
  wire(doc, "element", "elementPosition", "shape", "position");
  wire(doc, "element", "elementSize", "shape", "size");
  wire(doc, "element", "elementUv", "bar", "uv");
  wire(doc, "progress", "out", "bar", "progress");
  wire(doc, "progress", "out", "health", "value");
  wire(doc, "track", "rgb", "filled", "a");
  wire(doc, "health", "out", "filled", "b");
  wire(doc, "bar", "mask", "filled", "alpha");
  wire(doc, "filled", "out", "rim", "a");
  wire(doc, "shape", "borderMask", "rim", "alpha");
  wire(doc, "rim", "out", "output", "color");
  wire(doc, "shape", "fill", "output", "opacity");
  return doc;
}

/**
 * A radial cooldown: Radial Progress sweeps clockwise from the top once every 1 / Cooldown Speed seconds (Time × Speed,
 * Fraction), lighting Ready Color over Charging Color inside an Ellipse with a white ring.
 */
function uiCooldownMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "ui");
  node(doc, "element", "input.ui", 0, 0);
  node(doc, "time", "input.time", 0, 2);
  node(doc, "speed", "param.float", 0, 3, { name: "Cooldown Speed", value: [0.25] });
  node(doc, "ready", "param.color", 0, 4, { name: "Ready Color", value: [0.35, 0.75, 1, 1] });
  node(doc, "charging", "param.color", 0, 5, { name: "Charging Color", value: [0.08, 0.12, 0.2, 1] });
  node(doc, "cycles", "math.multiply", 1, 2);
  node(doc, "sweep", "math.fract", 2, 2);
  node(doc, "disc", "ui.ellipse", 1, 0, { "default:border": [3] });
  node(doc, "wedge", "ui.radialProgress", 3, 1);
  node(doc, "charged", "math.mix", 4, 4);
  node(doc, "ring", "math.mix", 5, 2, { "default:b": [1, 1, 1], "pinType:b": "vec3" });
  node(doc, "output", "output.ui", 6, 1);
  wire(doc, "element", "elementPosition", "disc", "position");
  wire(doc, "element", "elementSize", "disc", "size");
  wire(doc, "time", "time", "cycles", "a");
  wire(doc, "speed", "out", "cycles", "b");
  wire(doc, "cycles", "out", "sweep", "value");
  wire(doc, "element", "elementUv", "wedge", "uv");
  wire(doc, "sweep", "out", "wedge", "progress");
  wire(doc, "charging", "rgb", "charged", "a");
  wire(doc, "ready", "rgb", "charged", "b");
  wire(doc, "wedge", "mask", "charged", "alpha");
  wire(doc, "charged", "out", "ring", "a");
  wire(doc, "disc", "borderMask", "ring", "alpha");
  wire(doc, "ring", "out", "output", "color");
  wire(doc, "disc", "fill", "output", "opacity");
  return doc;
}

// ---------------------------------------------------------------------------
// Decal domain

/** A round mask over the decal's projected UV: 1 inside radius 0.3, fading to 0 at the box's edge (radius 0.5). */
function decalRoundMask(doc: MaterialDocument, column: number, row: number): string {
  node(doc, "maskUv", "input.uv", column, row);
  node(doc, "maskDistance", "vector.distance", column + 1, row, { "default:b": [0.5, 0.5], "pinType:b": "vec2" });
  node(doc, "maskEdge", "math.smoothstep", column + 2, row, { "default:edgeA": [0.3], "default:edgeB": [0.5] });
  node(doc, "mask", "math.oneMinus", column + 3, row);
  wire(doc, "maskUv", "uv", "maskDistance", "a");
  wire(doc, "maskDistance", "out", "maskEdge", "value");
  wire(doc, "maskEdge", "out", "mask", "value");
  return "mask";
}

/**
 * Lit, Translucent: the colormap at twice the decal's UV, tinted, through a round mask, with the numbers of the colormap
 * read as a packed normal through Normal Map (a normal-mapped decal with no generated texture). One Texture Parameter
 * feeds a Color and a Data sample.
 */
function decalLitMaterial(name: string, albedoGuid: string): MaterialDocument {
  const doc = blankMaterial(name, "decal", { blendMode: "translucent" });
  node(doc, "albedo", "param.texture", 0, 0, { name: "Albedo", textureGuid: albedoGuid });
  node(doc, "uv", "input.uv", 0, 1);
  node(doc, "tint", "param.color", 0, 2, { name: "Tint", value: [1, 0.85, 0.7, 1] });
  node(doc, "roughness", "param.float", 0, 3, { name: "Roughness", value: [0.65] });
  node(doc, "tiling", "texture.transformUv", 1, 1, { "default:tiling": [2, 2] });
  node(doc, "sample", "texture.sample", 2, 0);
  node(doc, "bumps", "texture.sample", 2, 2, { colorSpace: "data" });
  node(doc, "tinted", "math.multiply", 3, 1);
  node(doc, "normal", "shading.normalMap", 3, 2, { "default:strength": [0.6] });
  const mask = decalRoundMask(doc, 0, 4);
  node(doc, "output", "output.decal", 5, 1);
  wire(doc, "albedo", "out", "sample", "texture");
  wire(doc, "uv", "uv", "tiling", "uv");
  wire(doc, "tiling", "out", "sample", "uv");
  wire(doc, "sample", "rgb", "tinted", "a");
  wire(doc, "tint", "rgb", "tinted", "b");
  wire(doc, "albedo", "out", "bumps", "texture");
  wire(doc, "tiling", "out", "bumps", "uv");
  wire(doc, "bumps", "rgb", "normal", "packed");
  wire(doc, "tinted", "out", "output", "baseColor");
  wire(doc, "normal", "normal", "output", "normal");
  wire(doc, "roughness", "out", "output", "roughness");
  wire(doc, mask, "out", "output", "opacity");
  return doc;
}

/** Unlit, Additive: a pulsing emissive glow through a round mask, no base colour. */
function decalGlowMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "decal", { shadingModel: "unlit", blendMode: "additive" });
  node(doc, "glow", "param.color", 0, 0, { name: "Glow Color", value: [0.3, 0.9, 1, 1] });
  node(doc, "time", "input.time", 0, 1);
  node(doc, "wave", "math.sin", 1, 1);
  node(doc, "pulse", "math.remap", 2, 1, { "default:fromMin": [-1], "default:toMin": [0.6], "default:toMax": [1.4] });
  const pulsePin = splat(doc, "pulseGain", "pulse", "out", 3, 1, 3);
  node(doc, "lit", "math.multiply", 4, 0);
  node(doc, "black", "const.color", 4, 2, { value: [0, 0, 0] });
  const mask = decalRoundMask(doc, 0, 3);
  node(doc, "output", "output.decal", 5, 1);
  wire(doc, "time", "time", "wave", "value");
  wire(doc, "wave", "out", "pulse", "value");
  wire(doc, "glow", "rgb", "lit", "a");
  wire(doc, "pulseGain", pulsePin, "lit", "b");
  wire(doc, "black", "out", "output", "baseColor");
  wire(doc, "lit", "out", "output", "emissive");
  wire(doc, mask, "out", "output", "opacity");
  return doc;
}

/** Unlit, Multiply: a stain colour that darkens what it lands on, through a round mask. */
function decalMultiplyMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "decal", { shadingModel: "unlit", blendMode: "multiply" });
  node(doc, "stain", "param.color", 0, 0, { name: "Stain Color", value: [0.35, 0.22, 0.12, 1] });
  const mask = decalRoundMask(doc, 0, 2);
  node(doc, "output", "output.decal", 5, 0);
  wire(doc, "stain", "rgb", "output", "baseColor");
  wire(doc, mask, "out", "output", "opacity");
  return doc;
}

/** Lit, Masked: Voronoi cells over the decal's UV, clipped at Alpha Cutoff, and rougher where they are darker. */
function decalMaskedMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "decal", { blendMode: "masked", alphaCutoff: 0.45 });
  node(doc, "uv", "input.uv", 0, 0);
  node(doc, "density", "param.float", 0, 1, { name: "Cell Density", value: [5] });
  node(doc, "cells", "noise.voronoi", 1, 0);
  node(doc, "ramp", "color.gradient", 2, 0, {
    stops: [
      { position: 0, color: [0.9, 0.35, 0.1] },
      { position: 1, color: [1, 0.85, 0.3] },
    ],
  });
  node(doc, "output", "output.decal", 3, 0);
  wire(doc, "uv", "uv", "cells", "uv");
  wire(doc, "density", "out", "cells", "density");
  wire(doc, "cells", "cells", "ramp", "value");
  wire(doc, "ramp", "out", "output", "baseColor");
  wire(doc, "cells", "out", "output", "opacity");
  return doc;
}

/** Unlit, Opaque: painted stripes across the decal's U. */
function decalOpaqueMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "decal", { shadingModel: "unlit", blendMode: "opaque" });
  node(doc, "uv", "input.uv", 0, 0);
  node(doc, "stripe", "param.color", 0, 1, { name: "Stripe Color", value: [1, 0.8, 0.1, 1] });
  node(doc, "split", "vector.split", 1, 0);
  node(doc, "count", "math.multiply", 2, 0, { "default:b": [4] });
  node(doc, "band", "math.fract", 3, 0);
  node(doc, "on", "math.step", 4, 0, { "default:edge": [0.5] });
  node(doc, "paint", "math.mix", 5, 1, { "default:a": [0.08, 0.08, 0.1], "pinType:a": "vec3" });
  node(doc, "output", "output.decal", 6, 1);
  wire(doc, "uv", "uv", "split", "value");
  wire(doc, "split", "x", "count", "a");
  wire(doc, "count", "out", "band", "value");
  wire(doc, "band", "out", "on", "value");
  wire(doc, "stripe", "rgb", "paint", "b");
  wire(doc, "on", "out", "paint", "alpha");
  wire(doc, "paint", "out", "output", "baseColor");
  return doc;
}

// ---------------------------------------------------------------------------
// Landscape, post process, particle and text domains

/**
 * Landscape domain. Paint layers are the LandscapeComponent `weights`
 * (4 floats per vertex, index `vertex * 4 + layer - 1`, renormalized; missing
 * weights default to layer 1 = 1):
 * - Layer 1: grass, the base color (default weight).
 * - Layer 2: snow (paint it on the high rows or peaks).
 * - Layer 3: sand (shores).
 * - Layer 4: exposed dark rock.
 * Rock also blends in automatically on steep slopes (Landscape Slope), with no
 * paint. Roughness and the grass's tone vary with one Perlin noise over Landscape Coordinates.
 */
function landscapeMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "landscape", { preview: { mesh: "plane", customMeshGuid: null } });
  node(doc, "grass", "const.color", 0, 0, { value: [0.3, 0.46, 0.17] });
  node(doc, "rock", "const.color", 0, 1, { value: [0.42, 0.4, 0.38] });
  node(doc, "scree", "const.color", 0, 2, { value: [0.26, 0.24, 0.23] });
  node(doc, "sand", "const.color", 0, 3, { value: [0.76, 0.68, 0.48] });
  node(doc, "snow", "const.color", 0, 4, { value: [0.92, 0.94, 0.98] });
  node(doc, "slope", "landscape.slope", 0, 5);
  node(doc, "layers", "landscape.layers", 0, 6);
  node(doc, "coords", "landscape.uv", 0, 7, { "default:scale": [0.4 / UNITS_PER_METRE] });
  node(doc, "steep", "math.smoothstep", 1, 5, { "default:edgeA": [0.2], "default:edgeB": [0.5] });
  // (u, v, 1): Coordinates is a Vector3, and a Vector2 wired in would widen to (u, v, 0).
  node(doc, "coordsSplit", "vector.split", 1, 8);
  node(doc, "coordsDepth", "vector.combine", 1, 9, { "default:z": [1] });
  node(doc, "detail", "noise.perlin", 1, 7);
  node(doc, "slopeRock", "math.mix", 2, 0);
  node(doc, "layerRock", "math.mix", 3, 1);
  node(doc, "layerSand", "math.mix", 4, 2);
  node(doc, "layerSnow", "math.mix", 5, 3);
  node(doc, "roughness", "math.remap", 2, 7, {
    "default:fromMin": [-1],
    "default:fromMax": [1],
    "default:toMin": [0.7],
    "default:toMax": [0.95],
  });
  // The same noise mottles the grass, so wide slopes are not one flat green.
  node(doc, "mottle", "math.remap", 2, 9, {
    "default:fromMin": [-0.6],
    "default:fromMax": [0.6],
    "default:toMin": [0.75],
    "default:toMax": [1.15],
  });
  const mottlePin = splat(doc, "mottleTone", "mottle", "out", 3, 9, 3);
  node(doc, "mottled", "math.multiply", 1, 0);
  node(doc, "output", "output.surface", 6, 4);
  wire(doc, "slope", "slope", "steep", "value");
  wire(doc, "mottled", "out", "slopeRock", "a");
  wire(doc, "rock", "out", "slopeRock", "b");
  wire(doc, "steep", "out", "slopeRock", "alpha");
  wire(doc, "slopeRock", "out", "layerRock", "a");
  wire(doc, "scree", "out", "layerRock", "b");
  wire(doc, "layers", "layer4", "layerRock", "alpha");
  wire(doc, "layerRock", "out", "layerSand", "a");
  wire(doc, "sand", "out", "layerSand", "b");
  wire(doc, "layers", "layer3", "layerSand", "alpha");
  wire(doc, "layerSand", "out", "layerSnow", "a");
  wire(doc, "snow", "out", "layerSnow", "b");
  wire(doc, "layers", "layer2", "layerSnow", "alpha");
  wire(doc, "detail", "out", "mottle", "value");
  wire(doc, "grass", "out", "mottled", "a");
  wire(doc, "mottleTone", mottlePin, "mottled", "b");
  wire(doc, "layerSnow", "out", "output", "baseColor");
  wire(doc, "coords", "uv", "coordsSplit", "value");
  wire(doc, "coordsSplit", "x", "coordsDepth", "x");
  wire(doc, "coordsSplit", "y", "coordsDepth", "y");
  wire(doc, "coordsDepth", "xyz", "detail", "coordinates");
  wire(doc, "detail", "out", "roughness", "value");
  wire(doc, "roughness", "out", "output", "roughness");
  return doc;
}

/**
 * Subtle full-screen grade: partial desaturation and a soft vignette. Screen UV reaches both through
 * the Named Reroute `Screen UV`, which compiles as the direct wires would.
 */
function postGradeMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "postProcess");
  node(doc, "screenUv", "input.screenUv", 0, 0);
  node(doc, "screenUvReroute", "reroute.declaration", 0, 1, { name: "Screen UV", color: [0.25, 0.7, 0.75] });
  node(doc, "screenUvForColor", "reroute.usage", 1, 1, { declarationId: "screenUvReroute" });
  node(doc, "screenUvForVignette", "reroute.usage", 1, 4, { declarationId: "screenUvReroute" });
  node(doc, "amount", "param.float", 0, 2, { name: "Desaturation", value: [0.05] });
  node(doc, "vignette", "param.float", 0, 3, { name: "Vignette", value: [0.15] });
  node(doc, "sceneColor", "input.sceneColor", 1, 0);
  node(doc, "distance", "vector.distance", 1, 2, { "default:b": [0.5, 0.5], "pinType:b": "vec2" });
  node(doc, "edge", "math.subtract", 1, 3, { "default:a": [1] });
  node(doc, "desaturate", "color.desaturate", 2, 0);
  node(doc, "falloff", "math.remap", 2, 2, {
    "default:fromMin": [0.3],
    "default:fromMax": [0.85],
    "default:toMin": [1],
  });
  node(doc, "clamp", "math.saturate", 3, 2);
  const vignettePin = splat(doc, "darken", "clamp", "out", 4, 2, 3);
  node(doc, "graded", "math.multiply", 5, 0);
  node(doc, "output", "output.postProcess", 6, 0);
  wire(doc, "screenUv", "uv", "screenUvReroute", "in");
  wire(doc, "screenUvForColor", "out", "sceneColor", "uv");
  wire(doc, "sceneColor", "color", "desaturate", "color");
  wire(doc, "amount", "out", "desaturate", "level");
  wire(doc, "screenUvForVignette", "out", "distance", "a");
  wire(doc, "vignette", "out", "edge", "b");
  wire(doc, "distance", "out", "falloff", "value");
  wire(doc, "edge", "out", "falloff", "toMax");
  wire(doc, "falloff", "out", "clamp", "value");
  wire(doc, "desaturate", "out", "graded", "a");
  wire(doc, "darken", vignettePin, "graded", "b");
  wire(doc, "graded", "out", "output", "color");
  return doc;
}

/**
 * Post-process pass over the scene's own buffers: Scene Depth's Distance fades surfaces toward Haze Color between Haze
 * Start and Haze End, and a step of Scene Normal between a pixel and those Edge Width to its right and below draws Edge Color. The
 * sky, whose normal is (0, 0, 0), takes no haze.
 */
function postDepthEdgesMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "postProcess");
  node(doc, "sceneColor", "input.sceneColor", 5, 0);
  node(doc, "hazeColor", "param.color", 5, 1, { name: "Haze Color", value: [0.1, 0.28, 0.5, 1] });
  node(doc, "sceneDepth", "input.sceneDepth", 3, 2);
  node(doc, "hazeStart", "param.float", 3, 3, { name: "Haze Start", value: [2200] });
  node(doc, "hazeEnd", "param.float", 3, 4, { name: "Haze End", value: [4400] });
  node(doc, "haze", "math.smoothstep", 4, 2);
  node(doc, "surface", "vector.dot", 4, 4);
  node(doc, "hazeAmount", "math.multiply", 5, 2);
  node(doc, "hazed", "math.mix", 6, 0);
  node(doc, "screenUv", "input.screenUv", 1, 5);
  node(doc, "screenSize", "input.screenSize", 0, 7);
  node(doc, "edgeWidth", "param.float", 0, 6, { name: "Edge Width", value: [1.5] });
  node(doc, "offset", "math.divide", 1, 6);
  node(doc, "offsetSplit", "vector.split", 2, 7);
  node(doc, "right", "vector.combine", 3, 7);
  node(doc, "below", "vector.combine", 3, 8);
  node(doc, "rightUv", "math.add", 4, 7);
  node(doc, "belowUv", "math.add", 4, 8);
  node(doc, "normal", "input.sceneNormal", 3, 5);
  node(doc, "normalRight", "input.sceneNormal", 5, 7);
  node(doc, "normalBelow", "input.sceneNormal", 5, 8);
  node(doc, "stepRight", "vector.distance", 6, 6);
  node(doc, "stepBelow", "vector.distance", 6, 7);
  node(doc, "step", "math.max", 7, 6);
  node(doc, "edge", "math.smoothstep", 7, 4, { "default:edgeA": [0.3], "default:edgeB": [0.8] });
  node(doc, "edgeColor", "param.color", 6, 3, { name: "Edge Color", value: [1, 0.55, 0.12, 1] });
  node(doc, "edged", "math.mix", 8, 0);
  node(doc, "output", "output.postProcess", 9, 0);
  wire(doc, "sceneDepth", "distance", "haze", "value");
  wire(doc, "hazeStart", "out", "haze", "edgeA");
  wire(doc, "hazeEnd", "out", "haze", "edgeB");
  wire(doc, "normal", "normal", "surface", "a");
  wire(doc, "normal", "normal", "surface", "b");
  wire(doc, "haze", "out", "hazeAmount", "a");
  wire(doc, "surface", "out", "hazeAmount", "b");
  wire(doc, "sceneColor", "rgb", "hazed", "a");
  wire(doc, "hazeColor", "rgb", "hazed", "b");
  wire(doc, "hazeAmount", "out", "hazed", "alpha");
  wire(doc, "edgeWidth", "out", "offset", "a");
  wire(doc, "screenSize", "size", "offset", "b");
  wire(doc, "offset", "out", "offsetSplit", "value");
  wire(doc, "offsetSplit", "x", "right", "x");
  wire(doc, "offsetSplit", "y", "below", "y");
  for (const [side, uv, normal, step] of [["right", "rightUv", "normalRight", "stepRight"], ["below", "belowUv", "normalBelow", "stepBelow"]] as const) {
    wire(doc, "screenUv", "uv", uv, "a");
    wire(doc, side, "xy", uv, "b");
    wire(doc, uv, "out", normal, "uv");
    wire(doc, "normal", "normal", step, "a");
    wire(doc, normal, "normal", step, "b");
  }
  wire(doc, "stepRight", "out", "step", "a");
  wire(doc, "stepBelow", "out", "step", "b");
  wire(doc, "step", "out", "edge", "value");
  wire(doc, "hazed", "out", "edged", "a");
  wire(doc, "edgeColor", "rgb", "edged", "b");
  wire(doc, "edge", "out", "edged", "alpha");
  wire(doc, "edged", "out", "output", "color");
  return doc;
}

/**
 * Particle domain soft disc for alpha-blended (Normal) emitters: Particle
 * Color × a radial falloff × Intensity × Param 1 of the emitter's Dynamic Parameters, alpha included.
 */
function particleSoftMaterial(name: string): MaterialDocument {
  // Emitters own blending; Blend Mode here only documents the intent.
  const doc = blankMaterial(name, "particle", {
    blendMode: "translucent",
    preview: { mesh: "plane", customMeshGuid: null },
  });
  node(doc, "uv", "input.uv", 0, 0);
  node(doc, "particleColor", "input.particleColor", 0, 2);
  node(doc, "intensity", "param.float", 0, 3, { name: "Intensity", value: [1.2] });
  // What an emitter's Dynamic Parameters give: 1 where it sets none.
  node(doc, "density", "input.dynamicParameter", 0, 4);
  node(doc, "dense", "math.multiply", 3, 3);
  node(doc, "distance", "vector.distance", 1, 0, { "default:b": [0.5, 0.5], "pinType:b": "vec2" });
  node(doc, "falloff", "math.remap", 2, 0, {
    "default:fromMin": [0],
    "default:fromMax": [0.5],
    "default:toMin": [1],
    "default:toMax": [0],
  });
  node(doc, "clamp", "math.saturate", 3, 0);
  node(doc, "boost", "math.multiply", 4, 1);
  const discPin = splat(doc, "disc", "boost", "out", 5, 1, 4);
  node(doc, "lit", "math.multiply", 6, 2);
  node(doc, "output", "output.particle", 7, 2);
  wire(doc, "uv", "uv", "distance", "a");
  wire(doc, "distance", "out", "falloff", "value");
  wire(doc, "falloff", "out", "clamp", "value");
  wire(doc, "clamp", "out", "boost", "a");
  wire(doc, "intensity", "out", "dense", "a");
  wire(doc, "density", "param1", "dense", "b");
  wire(doc, "dense", "out", "boost", "b");
  wire(doc, "particleColor", "color", "lit", "a");
  wire(doc, "disc", discPin, "lit", "b");
  wire(doc, "lit", "out", "output", "color");
  return doc;
}

/** Particle domain hot glow for Additive emitters: sharpened falloff (Falloff power) × Intensity. */
function particleGlowMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "particle", {
    blendMode: "additive",
    preview: { mesh: "plane", customMeshGuid: null },
  });
  node(doc, "uv", "input.uv", 0, 0);
  node(doc, "power", "param.float", 0, 1, { name: "Falloff", value: [2.5] });
  node(doc, "particleColor", "input.particleColor", 0, 2);
  node(doc, "intensity", "param.float", 0, 3, { name: "Intensity", value: [2] });
  node(doc, "distance", "vector.distance", 1, 0, { "default:b": [0.5, 0.5], "pinType:b": "vec2" });
  node(doc, "falloff", "math.remap", 2, 0, {
    "default:fromMin": [0],
    "default:fromMax": [0.5],
    "default:toMin": [1],
    "default:toMax": [0],
  });
  node(doc, "clamp", "math.saturate", 3, 0);
  node(doc, "sharpen", "math.pow", 4, 0);
  node(doc, "boost", "math.multiply", 5, 1);
  const glowPin = splat(doc, "glow", "boost", "out", 6, 1, 4);
  node(doc, "lit", "math.multiply", 7, 2);
  node(doc, "output", "output.particle", 8, 2);
  wire(doc, "uv", "uv", "distance", "a");
  wire(doc, "distance", "out", "falloff", "value");
  wire(doc, "falloff", "out", "clamp", "value");
  wire(doc, "clamp", "out", "sharpen", "base");
  wire(doc, "power", "out", "sharpen", "exponent");
  wire(doc, "sharpen", "out", "boost", "a");
  wire(doc, "intensity", "out", "boost", "b");
  wire(doc, "particleColor", "color", "lit", "a");
  wire(doc, "glow", glowPin, "lit", "b");
  wire(doc, "lit", "out", "output", "color");
  return doc;
}

/**
 * Particle domain sprite sheet: the Sheet Texture sampled at the particle UV (one cell of it when
 * the Particle Graph has a Sprite Sheet) × Particle Color. Nearest sampling keeps cells crisp.
 */
function particleSheetMaterial(name: string, sheetGuid: string): MaterialDocument {
  const doc = blankMaterial(name, "particle", {
    blendMode: "translucent",
    preview: { mesh: "plane", customMeshGuid: null },
  });
  node(doc, "sheet", "param.texture", 0, 0, { name: "Sheet", textureGuid: sheetGuid });
  node(doc, "uv", "input.uv", 0, 1);
  node(doc, "particleColor", "input.particleColor", 0, 2);
  node(doc, "sample", "texture.sample", 1, 0, { filter: "nearest" });
  node(doc, "lit", "math.multiply", 2, 1);
  node(doc, "output", "output.particle", 3, 1);
  wire(doc, "sheet", "out", "sample", "texture");
  wire(doc, "uv", "uv", "sample", "uv");
  wire(doc, "sample", "rgba", "lit", "a");
  wire(doc, "particleColor", "color", "lit", "b");
  wire(doc, "lit", "out", "output", "color");
  return doc;
}

/**
 * User Interface Multiply: multiplies what is beneath by `Stain` at `Opacity`. Without Scene Layer post-processing it
 * tints the world and the layer's own earlier visuals; with it, it darkens by the stain's grey.
 */
function uiMultiplyMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "ui", { blendMode: "multiply" });
  node(doc, "stain", "param.color", 0, 0, { name: "Stain", value: [1, 0.55, 0.25, 1] });
  node(doc, "opacity", "param.float", 0, 1, { name: "Opacity", value: [1] });
  node(doc, "output", "output.ui", 1, 0);
  wire(doc, "stain", "rgb", "output", "color");
  wire(doc, "opacity", "out", "output", "opacity");
  return doc;
}

/** Text Multiply: `Ink` where the glyphs are darkens what is behind them by the ink's colour. */
function textMultiplyMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "text", { blendMode: "multiply" });
  node(doc, "ink", "param.color", 0, 0, { name: "Ink", value: [0.2, 0.45, 1, 1] });
  node(doc, "output", "output.text", 1, 0);
  wire(doc, "ink", "out", "output", "color");
  return doc;
}

/** Post-Process for a Scene Layer: Scene Color × `Grade` (alpha 1), so the layer keeps its coverage. */
function layerGradeMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "postProcess");
  node(doc, "screenUv", "input.screenUv", 0, 0);
  node(doc, "sceneColor", "input.sceneColor", 1, 0);
  node(doc, "grade", "param.color", 1, 1, { name: "Grade", value: [1, 0.95, 0.85, 1] });
  node(doc, "graded", "math.multiply", 2, 0);
  node(doc, "output", "output.postProcess", 3, 0);
  wire(doc, "screenUv", "uv", "sceneColor", "uv");
  wire(doc, "sceneColor", "color", "graded", "a");
  wire(doc, "grade", "out", "graded", "b");
  wire(doc, "graded", "out", "output", "color");
  return doc;
}

/** Text domain: a gold shimmer sweeping across the text box (for 2D Text and Rich Text). */
function textMaterial(name: string): MaterialDocument {
  const doc = blankMaterial(name, "text");
  node(doc, "uv", "input.uv", 0, 0);
  node(doc, "time", "input.time", 0, 1);
  node(doc, "split", "vector.split", 1, 0);
  node(doc, "scroll", "math.multiply", 1, 1, { "default:b": [0.3] });
  node(doc, "phase", "math.add", 2, 0);
  node(doc, "band", "math.fract", 3, 0);
  node(doc, "ramp", "color.gradient", 4, 0, {
    stops: [
      { position: 0, color: [1, 0.78, 0.3] },
      { position: 0.5, color: [1, 1, 0.92] },
      { position: 1, color: [1, 0.78, 0.3] },
    ],
  });
  node(doc, "output", "output.text", 5, 0);
  wire(doc, "uv", "uv", "split", "value");
  wire(doc, "time", "time", "scroll", "a");
  wire(doc, "split", "x", "phase", "a");
  wire(doc, "scroll", "out", "phase", "b");
  wire(doc, "phase", "out", "band", "value");
  wire(doc, "band", "out", "ramp", "value");
  wire(doc, "ramp", "out", "output", "color");
  return doc;
}
