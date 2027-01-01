import type { MaterialNodeDefinition, MaterialPinDefinition } from "./catalog";
import type { MaterialDocument, MaterialGraphEdge, MaterialGraphNode } from "./document";

/**
 * Material Attributes: one wire that carries a whole surface, the channels of Material Output. Lowering takes it apart
 * (`lower.ts`): a channel is followed to what sets it, so neither the wire nor these nodes are in a plan, and a channel
 * that nobody sets is the Material's own default, as an unwired input of Material Output is.
 */
export const MATERIAL_ATTRIBUTES_TYPE = "attributes";
export const MAKE_ATTRIBUTES_TYPE = "attributes.make";
export const BREAK_ATTRIBUTES_TYPE = "attributes.break";
export const SET_ATTRIBUTES_TYPE = "attributes.set";
export const BLEND_ATTRIBUTES_TYPE = "attributes.blend";

type Channel = MaterialPinDefinition & { type: { kind: "float" | "vec3" } };
const FLOAT = { kind: "float" } as const, VEC3 = { kind: "vec3" } as const;

/** The channels, which are the inputs of Material Output; Decal Output has some of them. */
export const MATERIAL_ATTRIBUTES: readonly Channel[] = [
  { id: "baseColor", name: "Base Color", type: VEC3, colorHint: true, defaultValue: [0.8, 0.8, 0.8] },
  { id: "metallic", name: "Metallic", type: FLOAT, defaultValue: [0] },
  { id: "specular", name: "Specular", type: FLOAT, defaultValue: [0.5] },
  { id: "roughness", name: "Roughness", type: FLOAT, defaultValue: [0.5] },
  { id: "environmentInfluence", name: "Environment Influence", type: FLOAT, defaultValue: [1] },
  { id: "ambientOcclusion", name: "Ambient Occlusion", type: FLOAT, defaultValue: [1] },
  { id: "normal", name: "Normal", type: VEC3 },
  { id: "emissive", name: "Emissive", type: VEC3, colorHint: true, defaultValue: [0, 0, 0] },
  { id: "opacity", name: "Opacity", type: FLOAT, defaultValue: [1] },
  { id: "alphaClip", name: "Alpha Clip", type: FLOAT },
  { id: "worldPositionOffset", name: "World Position Offset", type: VEC3, defaultValue: [0, 0, 0] },
];
/** The one channel that runs for each vertex. */
export const VERTEX_ATTRIBUTE = "worldPositionOffset";

const CHANNELS = new Map(MATERIAL_ATTRIBUTES.map((channel) => [channel.id, channel]));
export function materialAttribute(id: string): Channel | undefined {
  return CHANNELS.get(id);
}

const ATTRIBUTES = { kind: MATERIAL_ATTRIBUTES_TYPE } as const;
/** The channels without their defaults: an input that is blank until it is set, or an output. */
const bare = MATERIAL_ATTRIBUTES.map(({ id, name, type, colorHint }): MaterialPinDefinition => ({ id, name, type, ...(colorHint ? { colorHint } : {}) }));
const common = { category: "Material Attributes", domains: ["surface", "decal"], cost: 0 } as const;
const out: MaterialPinDefinition = { id: "out", name: "Material Attributes", type: ATTRIBUTES };

export const MATERIAL_ATTRIBUTE_NODES: readonly MaterialNodeDefinition[] = [
  { ...common, type: MAKE_ATTRIBUTES_TYPE, title: "Make Material Attributes", inputs: MATERIAL_ATTRIBUTES, outputs: [out] },
  { ...common, type: BREAK_ATTRIBUTES_TYPE, title: "Break Material Attributes", inputs: [{ id: "in", name: "Material Attributes", type: ATTRIBUTES, required: true }], outputs: bare },
  { ...common, type: SET_ATTRIBUTES_TYPE, title: "Set Material Attributes", inputs: [{ id: "in", name: "Material Attributes", type: ATTRIBUTES }, ...bare], outputs: [out] },
  {
    ...common, type: BLEND_ATTRIBUTES_TYPE, title: "Blend Material Attributes",
    inputs: [{ id: "a", name: "A", type: ATTRIBUTES, required: true }, { id: "b", name: "B", type: ATTRIBUTES, required: true }, { id: "alpha", name: "Alpha", type: FLOAT, defaultValue: [0.5] }], outputs: [out],
  },
];

/** What a Blend Material Attributes does with the channels of each stage. */
export const ATTRIBUTE_BLENDS = ["blend", "useA", "useB"] as const;
export type AttributeBlend = (typeof ATTRIBUTE_BLENDS)[number];
/** What it does with `channel`: World Position Offset goes by the vertex setting, every other one by the pixel setting. */
export function attributeBlend(properties: Readonly<Record<string, unknown>>, channel: string): AttributeBlend {
  const value = properties[channel === VERTEX_ATTRIBUTE ? "vertexBlend" : "pixelBlend"];
  return value === "useA" || value === "useB" ? value : "blend";
}

/** The setting Use Material Attributes, which the output node holds: it has one input then, for all of its channels. */
const USE = "useMaterialAttributes";
/** That input. */
export const OUTPUT_ATTRIBUTES_PIN = "attributes";
/** The output nodes that can take Material Attributes. */
export function takesMaterialAttributes(type: string): boolean {
  return type === "output.surface" || type === "output.decal";
}
export function outputUsesAttributes(node: Pick<MaterialGraphNode, "type" | "properties">): boolean {
  return takesMaterialAttributes(node.type) && node.properties[USE] === true;
}
export function usesMaterialAttributes(doc: Pick<MaterialDocument, "nodes">): boolean {
  return doc.nodes.some(outputUsesAttributes);
}
/** An output node's definition with the one input in place of its channels, where it takes Material Attributes. */
export function outputDefinition(node: Pick<MaterialGraphNode, "type" | "properties">, definition: MaterialNodeDefinition): MaterialNodeDefinition {
  return outputUsesAttributes(node) ? { ...definition, inputs: [{ id: OUTPUT_ATTRIBUTES_PIN, name: "Material Attributes", type: ATTRIBUTES }] } : definition;
}
export function withoutAttributes(properties: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(properties).filter(([key]) => key !== USE));
}

/** How far right of its Make Material Attributes the output node goes. */
const BESIDE = 360;
const typedOn = ([key]: [string, unknown]) => key.startsWith("default:");

/**
 * **Use Material Attributes**, turned on or off. What the output node had wired or typed in goes to a Make Material
 * Attributes in front of it, and comes back from one that feeds nothing else, so the Material looks the same either way.
 * Attributes that come from any other node have nothing to give back: turned off, their wire goes.
 */
export function setUseMaterialAttributes(doc: MaterialDocument, on: boolean): MaterialDocument {
  const output = doc.nodes.find((node) => takesMaterialAttributes(node.type));
  if (!output || outputUsesAttributes(output) === on) return doc;
  const change = (node: MaterialGraphNode) => ({ ...doc, nodes: doc.nodes.map((entry) => (entry.id === output.id ? node : entry)) });
  const into = doc.edges.filter((edge) => edge.targetNodeId === output.id), rest = doc.edges.filter((edge) => edge.targetNodeId !== output.id);
  if (on) {
    const typed = Object.fromEntries(Object.entries(output.properties).filter(typedOn));
    const kept = Object.fromEntries(Object.entries(output.properties).filter((entry) => !typedOn(entry)));
    if (!into.length && !Object.keys(typed).length) return change({ ...output, properties: { ...kept, [USE]: true } });
    let id = "attributes";
    for (let suffix = 2; doc.nodes.some((node) => node.id === id); suffix++) id = `attributes-${suffix}`;
    const made = { id, type: MAKE_ATTRIBUTES_TYPE, position: { ...output.position }, properties: typed };
    const moved = change({ ...output, position: { x: output.position.x + BESIDE, y: output.position.y }, properties: { ...kept, [USE]: true } });
    return {
      ...moved, nodes: [...moved.nodes, made],
      edges: [...doc.edges.map((edge) => (edge.targetNodeId === output.id ? { ...edge, targetNodeId: id } : edge)),
        { id: `${id}-${output.id}`, sourceNodeId: id, sourcePinId: "out", targetNodeId: output.id, targetPinId: OUTPUT_ATTRIBUTES_PIN }],
    };
  }
  const feed = into.find((edge) => edge.targetPinId === OUTPUT_ATTRIBUTES_PIN);
  const made = doc.nodes.find((node) => node.id === feed?.sourceNodeId && node.type === MAKE_ATTRIBUTES_TYPE);
  const properties = withoutAttributes(output.properties);
  if (!made || rest.some((edge) => edge.sourceNodeId === made.id)) return { ...change({ ...output, properties }), edges: rest };
  const back = change({ ...output, position: { ...made.position }, properties: { ...properties, ...Object.fromEntries(Object.entries(made.properties).filter(typedOn)) } });
  return {
    ...back, nodes: back.nodes.filter((node) => node.id !== made.id),
    edges: rest.map((edge): MaterialGraphEdge => (edge.targetNodeId === made.id ? { ...edge, targetNodeId: output.id } : edge)),
  };
}
