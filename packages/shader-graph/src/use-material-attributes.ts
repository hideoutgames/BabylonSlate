import { materialNodeDefinition } from "./catalog";
import type { MaterialDocument, MaterialFunctionDocument, MaterialGraphEdge, MaterialGraphNode } from "./document";
import { setsAttribute, type GraphFrame } from "./graph-frame";
import { BREAK_ATTRIBUTES_TYPE, MAKE_ATTRIBUTES_TYPE, OUTPUT_ATTRIBUTES_PIN, outputUsesAttributes, takesMaterialAttributes, USE_ATTRIBUTES, withoutAttributes } from "./material-attributes";

/** How far apart the output node and the node put in front of it stand. */
const BESIDE = 360;
const typedOn = ([key]: [string, unknown]) => key.startsWith("default:");

/**
 * **Use Material Attributes**, turned on or off; the Material looks the same either way. Turned on, what the output node
 * had wired or typed in goes to a Make Material Attributes in front of it. Turned off, it comes back from a Make; any
 * other source is taken apart by a Break Material Attributes, wired for the channels that something sets, since an
 * unwired Normal or Alpha Clip is not the same as its default (Default Normals, and Opacity). `functions` are the
 * Material Functions the document calls: one that is missing may set every channel.
 */
export function setUseMaterialAttributes(doc: MaterialDocument, on: boolean, functions: Record<string, MaterialFunctionDocument> = {}): MaterialDocument {
  const output = doc.nodes.find((node) => takesMaterialAttributes(node.type));
  if (!output || outputUsesAttributes(output) === on) return doc;
  const change = (node: MaterialGraphNode) => ({ ...doc, nodes: doc.nodes.map((entry) => (entry.id === output.id ? node : entry)) });
  const into = doc.edges.filter((edge) => edge.targetNodeId === output.id), rest = doc.edges.filter((edge) => edge.targetNodeId !== output.id);
  const free = (ids: readonly { id: string }[], name: string) => {
    let id = name;
    for (let suffix = 2; ids.some((entry) => entry.id === id); suffix++) id = `${name}-${suffix}`;
    return id;
  };
  const beside = { x: output.position.x + BESIDE, y: output.position.y };
  if (on) {
    const typed = Object.fromEntries(Object.entries(output.properties).filter(typedOn));
    const kept = Object.fromEntries(Object.entries(output.properties).filter((entry) => !typedOn(entry)));
    if (!into.length && !Object.keys(typed).length) return change({ ...output, properties: { ...kept, [USE_ATTRIBUTES]: true } });
    const id = free(doc.nodes, "attributes"), made = { id, type: MAKE_ATTRIBUTES_TYPE, position: { ...output.position }, properties: typed };
    const moved = change({ ...output, position: beside, properties: { ...kept, [USE_ATTRIBUTES]: true } });
    return {
      ...moved, nodes: [...moved.nodes, made],
      edges: [...doc.edges.map((edge) => (edge.targetNodeId === output.id ? { ...edge, targetNodeId: id } : edge)),
        { id: `${id}-${output.id}`, sourceNodeId: id, sourcePinId: "out", targetNodeId: output.id, targetPinId: OUTPUT_ATTRIBUTES_PIN }],
    };
  }
  const properties = withoutAttributes(output.properties), feed = into.find((edge) => edge.targetPinId === OUTPUT_ATTRIBUTES_PIN);
  if (!feed) return { ...change({ ...output, properties }), edges: rest };
  const made = doc.nodes.find((node) => node.id === feed.sourceNodeId && node.type === MAKE_ATTRIBUTES_TYPE);
  if (made && !rest.some((edge) => edge.sourceNodeId === made.id)) {
    const back = change({ ...output, position: { ...made.position }, properties: { ...properties, ...Object.fromEntries(Object.entries(made.properties).filter(typedOn)) } });
    return {
      ...back, nodes: back.nodes.filter((node) => node.id !== made.id),
      edges: rest.map((edge): MaterialGraphEdge => (edge.targetNodeId === made.id ? { ...edge, targetNodeId: output.id } : edge)),
    };
  }
  const frame: GraphFrame = { graph: doc, functions, prefix: "", missingSets: true };
  const channels = (materialNodeDefinition(output.type)?.inputs ?? []).filter(({ id }) => setsAttribute(frame, output.id, OUTPUT_ATTRIBUTES_PIN, id));
  const id = free(doc.nodes, "channels"), apart = change({ ...output, position: beside, properties });
  const edges = [...rest, { ...feed, targetNodeId: id, targetPinId: "in" }];
  for (const { id: channel } of channels)
    edges.push({ id: free(edges, `${id}-${channel}`), sourceNodeId: id, sourcePinId: channel, targetNodeId: output.id, targetPinId: channel });
  return { ...apart, nodes: [...apart.nodes, { id, type: BREAK_ATTRIBUTES_TYPE, position: { ...output.position }, properties: {} }], edges };
}
