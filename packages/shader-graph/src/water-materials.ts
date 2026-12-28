import { createDefaultMaterialDocument, type MaterialDocument, type MaterialGraphEdge, type MaterialGraphNode } from "./document";
import { materialNodeDefinition } from "./catalog";
import { materialPinDefaultPropertyKey } from "./pin-defaults";

/**
 * A Surface Material for a Water asset's Custom Material that draws what built-in water draws, wired from the water
 * nodes so every part of the look can be edited. It moves with the asset's waves (Water Waves' Offset into World
 * Position Offset), so a body drawn with it matches what floating objects ride, is lit along Water Reflection's Normal
 * (from the waves'), and takes the asset's colours (Water Colors), so the Water asset's Inspector still applies.
 *
 * It is lit and translucent, after FFT-Ocean: the water's colour is emitted (Deep Color with the subsurface light through
 * the crests in Shallow Color, times the scene's light on it; in shallow water what lies below, by the Transmittance
 * built-in water sees through it), the reflection is mixed over it by its Fresnel, foam is Foam Color as rough lit albedo
 * with a faint glow, and the scene's lights add the sun's highlight on the waves.
 */
export function createWaterMaterialDocument(name: string): MaterialDocument {
  const doc = createDefaultMaterialDocument(name);
  doc.blendMode = "translucent";
  doc.shadingModel = "pbr";
  // Seen from below too, as built-in water is.
  doc.twoSided = true;
  const nodes: MaterialGraphNode[] = [doc.nodes.find((node) => node.type === "output.surface")!];
  const edges: MaterialGraphEdge[] = [];
  const node = (id: string, type: string, defaults: Record<string, number | readonly number[]> = {}) => {
    const properties: Record<string, unknown> = {};
    for (const [pin, value] of Object.entries(defaults)) properties[materialPinDefaultPropertyKey(pin)] = typeof value === "number" ? [value] : [...value];
    nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
  };
  const constant = (id: string, value: number) => {
    node(id, "const.float");
    nodes[nodes.length - 1]!.properties.value = [value];
  };
  const wire = (source: string, pin: string, target: string, targetPin: string) =>
    edges.push({ id: `e-${source}-${pin}-${target}-${targetPin}`, sourceNodeId: source, sourcePinId: pin, targetNodeId: target, targetPinId: targetPin });
  const out = (source: string, pin: string, target: string) => wire(source, pin, "output", target);
  // A Float wired into a colour's pin widens to (t, 1, 1): a Combine node repeats it on every channel.
  const splat = (source: string, pin: string, target: string, targetPin: string) => {
    const id = `${target}${targetPin[0]!.toUpperCase()}${targetPin.slice(1)}`;
    node(id, "vector.combine");
    for (const channel of ["x", "y", "z"]) wire(source, pin, id, channel);
    wire(id, "xyz", target, targetPin);
  };
  node("waves", "input.waterWaves");
  node("colors", "input.waterColors");
  node("depth", "input.waterDepthFade");
  node("scene", "input.waterSceneColor");
  node("reflection", "input.waterReflection");
  node("foam", "input.waterFoam");
  out("waves", "offset", "worldPositionOffset");

  // Deep water: Deep Color, with the light scattered through the crests in Shallow Color.
  node("scatter", "math.multiply");
  wire("colors", "shallowColor", "scatter", "a"); splat("waves", "subsurface", "scatter", "b");
  node("deepGlow", "math.add");
  wire("colors", "deepColor", "deepGlow", "a"); wire("scatter", "out", "deepGlow", "b");
  // Lit by the scene as built-in water is: a dim scene keeps a dim sea.
  node("deep", "math.multiply");
  wire("deepGlow", "out", "deep", "a"); splat("colors", "sceneLight", "deep", "b");
  // Shallow water: what lies below shows through by the water's Transmittance, the deep water's colour where it does not.
  // Without the scene copy (Low quality, captures) an ordinary sunlit bed stands in for what lies below, so the shallows
  // keep the colour the water gives them.
  node("bedLight", "math.multiply", { b: [0.17, 0.16, 0.13] });
  splat("colors", "sceneLight", "bedLight", "a");
  node("bed", "math.mix");
  wire("bedLight", "out", "bed", "a"); wire("scene", "color", "bed", "b"); splat("scene", "available", "bed", "alpha");
  // The light the shallows scatter themselves, in Shallow Color, as much as the Water Style has of it.
  node("shallowLight", "math.multiply");
  wire("colors", "shallowColor", "shallowLight", "a"); splat("colors", "sceneLight", "shallowLight", "b");
  node("shallows", "math.mix");
  wire("bed", "out", "shallows", "a"); wire("shallowLight", "out", "shallows", "b"); splat("depth", "scatter", "shallows", "alpha");
  node("body", "math.mix");
  wire("deep", "out", "body", "a"); wire("shallows", "out", "body", "b"); wire("depth", "transmittance", "body", "alpha");
  node("water", "math.mix");
  wire("body", "out", "water", "a"); wire("reflection", "color", "water", "b"); splat("reflection", "fresnel", "water", "alpha");
  // Foam hides the water: rough lit albedo with a faint glow, so it stays light in shade.
  node("foamGlow", "math.multiply", { b: 0.35 });
  wire("colors", "foamColor", "foamGlow", "a");
  node("clear", "math.mix");
  wire("water", "out", "clear", "a"); wire("foamGlow", "out", "clear", "b"); splat("foam", "foam", "clear", "alpha");
  out("clear", "out", "emissive");
  // Lit along the reflection, as built-in water is (Water Reflection's half vector toward its lifted ray, from the
  // waves' normal flattened by the haze); foam is lit along the waves.
  node("shading", "math.mix");
  wire("reflection", "shadingNormal", "shading", "a"); wire("waves", "normal", "shading", "b"); splat("foam", "foam", "shading", "alpha");
  out("shading", "out", "normal");
  node("foamTint", "math.multiply", { b: 0.8 });
  wire("colors", "foamColor", "foamTint", "a");
  node("foamAlbedo", "math.multiply");
  wire("foamTint", "out", "foamAlbedo", "a"); splat("foam", "foam", "foamAlbedo", "b");
  // So do the Water Style's sparkles: white, and only where the sun reaches.
  node("glints", "math.add");
  wire("foamAlbedo", "out", "glints", "a"); splat("reflection", "sparkle", "glints", "b");
  out("glints", "out", "baseColor");
  // Glossy close by, rougher with distance and where the waves vary within a pixel, as built-in water is; foam is rough.
  node("roughness", "math.mix", { b: 1 });
  wire("reflection", "shadingRoughness", "roughness", "a"); wire("foam", "foam", "roughness", "alpha");
  out("roughness", "out", "roughness");
  constant("noEnvironment", 0);
  out("noEnvironment", "out", "environmentInfluence");
  out("noEnvironment", "out", "metallic");
  // Water reflects about 2% head-on (an index of refraction of 1.333).
  constant("waterSpecular", 0.255);
  out("waterSpecular", "out", "specular");
  // Without the scene copy, the deep or reflecting water covers the background; with it the water is opaque.
  // The colour it covers with already holds the bed, so it covers from shallow on: a lake never looks dry.
  node("depthCover", "math.multiply", { b: 2.5 });
  wire("depth", "fade", "depthCover", "a");
  node("depthCovered", "math.saturate");
  wire("depthCover", "out", "depthCovered", "value");
  node("cover", "math.max");
  wire("depthCovered", "out", "cover", "a"); wire("reflection", "fresnel", "cover", "b");
  node("covered", "math.max");
  wire("cover", "out", "covered", "a"); wire("foam", "foam", "covered", "b");
  node("opaque", "math.mix", { b: 1 });
  wire("covered", "out", "opaque", "a"); wire("scene", "available", "opaque", "alpha");
  node("opacity", "math.multiply");
  wire("opaque", "out", "opacity", "a"); wire("colors", "opacity", "opacity", "b");
  // The body's edges and gentle shores fade out, as built-in water's do.
  node("edges", "math.multiply");
  wire("opacity", "out", "edges", "a"); wire("depth", "edgeFade", "edges", "b");
  out("edges", "out", "opacity");
  doc.nodes = nodes;
  doc.edges = edges;
  layOut(nodes, edges);
  return doc;
}

/** Graph units between columns, which clear a node with number fields on its pins; the water nodes are wider. */
const COLUMN_WIDTH = 420;
const WATER_COLUMN_WIDTH = 580;

/** A node's height on the canvas, with the gap below it: a title, and a row per pin on its longer side. */
function nodeHeight(node: MaterialGraphNode): number {
  const definition = materialNodeDefinition(node.type);
  return 100 + 45 * Math.max(definition?.inputs.length ?? 0, definition?.outputs.length ?? 0);
}

/**
 * Places the nodes in columns, each left of everything it feeds and beside it as far as the column has room, with the
 * water nodes in a column of their own at the left.
 */
function layOut(nodes: MaterialGraphNode[], edges: readonly MaterialGraphEdge[]): void {
  const fed = (node: MaterialGraphNode) => edges.filter((edge) => edge.sourceNodeId === node.id).map((edge) => nodes.find((entry) => entry.id === edge.targetNodeId)!);
  const columns = new Map<MaterialGraphNode, number>();
  const columnOf = (node: MaterialGraphNode): number => {
    let column = columns.get(node);
    if (column === undefined) columns.set(node, (column = Math.max(-1, ...fed(node).map(columnOf)) + 1));
    return column;
  };
  const last = Math.max(...nodes.map(columnOf));
  const inputs = nodes.filter((node) => node.type.startsWith("input."));
  for (const node of inputs) columns.set(node, last);
  for (let column = 0; column <= last; column++) {
    const placed = nodes.filter((node) => columns.get(node) === column).map((node) => {
      const targets = fed(node);
      return { node, y: targets.reduce((sum, target) => sum + target.position.y, 0) / Math.max(1, targets.length) };
    }).sort((a, b) => a.y - b.y);
    const height = placed.reduce((sum, { node }) => sum + nodeHeight(node), 0);
    let free = placed.reduce((sum, { y }) => sum + y, 0) / placed.length - height / 2;
    for (const { node } of placed) {
      node.position = { x: -column * COLUMN_WIDTH - (column === last ? WATER_COLUMN_WIDTH - COLUMN_WIDTH : 0), y: Math.round(free) };
      free += nodeHeight(node);
    }
  }
}
