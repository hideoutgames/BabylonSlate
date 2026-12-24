import { customGlslInterface, type MaterialDocument, type MaterialFunctionDocument } from "@haptic/shader-graph";

export type MaterialGraphDocument = MaterialDocument | MaterialFunctionDocument;

/**
 * Merges `properties` into a Material or Material Function node (`undefined` removes one), dropping the
 * wires of Custom GLSL pins the change removed. Returns the new document and
 * the edit's Undo merge key, or null when the node no longer exists.
 */
export function patchMaterialNodeProperties<T extends MaterialGraphDocument>(
  document: T,
  nodeId: string,
  properties: Record<string, unknown>,
): { document: T; mergeKey: string } | null {
  const node = document.nodes.find((entry) => entry.id === nodeId);
  if (!node) return null;
  const pins = node.type === "custom.glsl" && (properties.inputs || properties.outputs) ? customGlslInterface({ ...node.properties, ...properties }) : null;
  return {
    document: {
      ...document,
      ...(pins ? { edges: document.edges.filter((edge) => (edge.sourceNodeId !== node.id || pins.outputs.some((pin) => pin.id === edge.sourcePinId)) && (edge.targetNodeId !== node.id || pins.inputs.some((pin) => pin.id === edge.targetPinId))) } : {}),
      nodes: document.nodes.map((entry) =>
        entry.id === node.id
          ? { ...entry, properties: Object.fromEntries(Object.entries({ ...entry.properties, ...properties }).filter(([, value]) => value !== undefined)) }
          : entry,
      ),
    },
    mergeKey: `material-node:${node.id}:${Object.keys(properties).sort().join(",")}`,
  };
}
