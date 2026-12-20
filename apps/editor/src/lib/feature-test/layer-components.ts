import {
  createActor,
  createDefaultSceneLayer,
  identitySerializedTransform,
  type SerializedComponent,
  type SerializedSceneLayer,
  type SerializedTransform,
} from "@haptic/core";
import { engineScriptApiFor, type EngineScriptFunction } from "@haptic/object-model";
import { actor, comp, instanceComponents, meshComp, SCENE_SAVE_ORDER, tf, tfm, type FeatureTestClassRef, type FeatureTestContext } from "./context";
import { classGraph, gExec, gNode, gWire, printString } from "./graph";
import { featureTestSceneLayerClasses } from "./scene-layers";

/**
 * Layer Components zone: both Spaces and both sources. A sign shows the Click Me button Class on a World quad, one a
 * wall half hides (tap it in Play: its count goes up only where the wall does not cover it); a two-sided Opaque panel
 * shows the `FT_LayerPanel` Scene Layer; two pillars carry Screen nameplates at different distances, one the Card A
 * Class and one `FT_LayerPanel`. The sign's Class asserts on Begin Play that its Layer Actor and Scene Layer exist.
 */

const FOLDER = "LayerComponents";
const ZONE = "layerComponents" as const;

export const FEATURE_TEST_LAYER_COMPONENT_NAMES = {
  panel: "FT_LayerPanel",
  sign: "FT_LayerSign",
} as const;

const NAMES = FEATURE_TEST_LAYER_COMPONENT_NAMES;

const layerPanelByContext = new WeakMap<FeatureTestContext, { panel: string; sign: FeatureTestClassRef; signComponents: SerializedComponent[] }>();

/** The `FT_LayerPanel` Scene Layer and the `FT_LayerSign` Class. Run after the Scene Layers, whose Classes it shows. */
export async function buildFeatureTestLayerComponents(ctx: FeatureTestContext): Promise<void> {
  const classes = featureTestSceneLayerClasses(ctx);
  const panel = await ctx.addSceneDocument({
    kind: "scene-layer",
    folder: FOLDER,
    name: NAMES.panel,
    content: layerPanel(classes.overlayMaterial, classes.font),
    order: SCENE_SAVE_ORDER.sceneLayer,
  });
  const graph = signGraph(classes.clickButton);
  const sign = await ctx.saveClass({ folder: FOLDER, name: NAMES.sign, parentClass: "Actor", graph });
  layerPanelByContext.set(ctx, { panel: panel.guid, sign, signComponents: graph.components ?? [] });
}

/** A 360 × 160 pixel panel: a dark rounded backdrop (a 350 × 150 px Material: scale 3.5 × 1.5) and two lines of text, laid out in pixels around the canvas centre. */
function layerPanel(overlayMaterial: string, font: string): SerializedSceneLayer {
  const layer: SerializedSceneLayer = { ...createDefaultSceneLayer(), name: NAMES.panel };
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: 360, height: 160 }, rootAnchor: "center" };
  const text = (id: string, value: string, size: number, y: number): SerializedComponent =>
    comp(id, "2DTextComponent", { text: value, size, wrapWidth: 340, wrapHeight: size * 1.3, alignment: "center", fontAssetGuid: font, color: [0.92, 0.96, 1] },
      at(0, y, -0.05), { physicsWorld: "2d" });
  layer.actors = [
    createActor("ft-layer-panel-backdrop", "Backdrop", {
      classId: "SceneLayerActor",
      transform: at(0, 0, 0.1, 3.5, 1.5),
      components: [comp("ft-layer-panel-backdrop-material", "2DMaterialComponent", { materialGuid: overlayMaterial, tint: [0.1, 0.16, 0.3, 0.92] }, undefined, { physicsWorld: "2d" })],
    }),
    createActor("ft-layer-panel-title", "Title", { classId: "SceneLayerActor", transform: identitySerializedTransform(),
      components: [text("ft-layer-panel-title-text", "Scene Layer Source", 24, 30)] }),
    createActor("ft-layer-panel-caption", "Caption", { classId: "SceneLayerActor", transform: identitySerializedTransform(),
      components: [text("ft-layer-panel-caption-text", "Layer Component", 18, -30)] }),
  ];
  return layer;
}

/** A post with the Click Me button on a World quad above it; Begin Play asserts the hosted content exists. */
function signGraph(clickButton: FeatureTestClassRef) {
  const components: SerializedComponent[] = [
    { ...meshComp("prefab-post", "box"), transform: tfm([0, 0.75, 0], { scale: [0.15, 1, 0.15] }) },
    // 200 × 60 design pixels at half a pixel per centimetre: a 4 × 1.2 m panel.
    comp("prefab-layer", "LayerComponent", {
      layerActorClassId: clickButton.classId, space: "world", drawSize: [200, 60], pivot: [0.5, 1], pixelsPerUnit: 0.5,
    }, tfm([0, 2.7, 0]), { name: "Sign" }),
  ];
  const call = (id: string, x: number, y: number, name: string) => {
    const fn = engineFunction("LayerComponent", name);
    return gNode(id, "functions.call", x, y, {
      functionName: fn.name, classId: "LayerComponent", implicitSelf: false, pins: fn.pins.map((pin) => ({ ...pin })), runtime: fn.runtime,
      // A getter without exec pins: a Pure Call, as Add Node places it.
      pure: true,
    });
  };
  return classGraph({
    components,
    actorDefaults: { eventTick: "disabled" },
    nodes: [
      gNode("begin", "flow.event.beginPlay", 0, 0),
      gNode("layer", "component.getNamed", 0, 200, { componentClassId: "LayerComponent", implicitSelf: true }),
      call("actor", 260, 200, "Get Layer Actor"),
      gNode("check-actor", "debug.assertIsValid", 520, 0, { "default:message": "Get Layer Actor returned no Scene Layer Actor" }),
      call("scene-layer", 260, 400, "Get Scene Layer"),
      gNode("check-layer", "debug.assertIsValid", 780, 0, { "default:message": "Get Scene Layer returned no hosted Scene Layer" }),
      printString("heard", 1040, 0, "FT_LayerSign found its Layer Actor and Scene Layer"),
    ],
    edges: [
      gExec("begin", "check-actor"),
      gExec("check-actor", "check-layer"),
      gExec("check-layer", "heard"),
      gWire("layer", "out", "actor", "target"),
      gWire("layer", "out", "scene-layer", "target"),
      gWire("actor", "actor", "check-actor", "object"),
      gWire("scene-layer", "layer", "check-layer", "object"),
    ],
  });
}

/** The zone: floor, the sign behind a half wall, the two-sided panel, and the Screen nameplate pillars. */
export function placeFeatureTestLayerComponents(ctx: FeatureTestContext): void {
  const built = layerPanelByContext.get(ctx);
  if (!built) throw new Error("FeatureTest Layer Components were not built before placement.");
  const classes = featureTestSceneLayerClasses(ctx);
  const zone = ctx.zone(ZONE);
  zone.floor();
  ctx.addActor(actor("ft-layer-sign", "Layer Sign", tf(zone.at(-5, 0, 0)), instanceComponents("ft-layer-sign", built.signComponents),
    { classId: built.sign.classId }), { zone: ZONE });
  // In front of the sign's right half: occludes it on screen and for taps.
  ctx.addActor(actor("ft-layer-wall", "Layer Wall", tf(zone.at(-3.8, 1.75, -3), { scale: [0.8, 1.6, 0.1] }),
    [meshComp("ft-layer-wall-mesh", "box", { collision: "simple" })]), { zone: ZONE });
  ctx.addActor(actor("ft-layer-panel", "Layer Panel", tf(zone.at(1, 2, 2), { rotationDeg: [0, 35, 0] }), [
    comp("ft-layer-panel-layer", "LayerComponent", {
      layerAssetGuid: built.panel, space: "world", drawSize: [360, 160], pixelsPerUnit: 1, twoSided: true, blendMode: "opaque",
      backgroundColor: [0.02, 0.03, 0.06, 1], updateRate: "every2ndFrame",
    }, identitySerializedTransform(), { name: "Panel" }),
  ]), { zone: ZONE });
  const pillar = (id: string, name: string, x: number, z: number, layer: Record<string, unknown>) => ctx.addActor(actor(id, name, tf(zone.at(x, 0, z)), [
    { ...meshComp(`${id}-mesh`, "cylinder"), transform: tfm([0, 0.75, 0], { scale: [0.4, 1, 0.4] }) },
    comp(`${id}-plate`, "LayerComponent", { space: "screen", pivot: [0.5, 1], ...layer }, tfm([0, 2, 0]), { name: "Nameplate" }),
  ]), { zone: ZONE });
  pillar("ft-layer-near", "Near Nameplate", 6, -2, { layerActorClassId: classes.cardA.classId, drawSize: [180, 60] });
  pillar("ft-layer-far", "Far Nameplate", 8, 8, { layerAssetGuid: built.panel, drawSize: [360, 160], zOrder: 1 });
}

function at(x: number, y: number, z = 0, scaleX = 1, scaleY = scaleX): SerializedTransform {
  return { position: [x, y, z], rotation: [0, 0, 0, 1], scale: [scaleX, scaleY, 1] };
}

function engineFunction(classId: string, name: string): EngineScriptFunction {
  const fn = engineScriptApiFor(classId)?.functions?.find((entry) => entry.name === name);
  if (!fn) throw new Error(`${classId} has no "${name}" function.`);
  return fn;
}
