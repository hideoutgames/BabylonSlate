import type { SerializedGraph } from "@haptic/core";

/** Event Input Action and Event Input Axis: listener nodes named after the Input they listen to. */
export function isInputEventNodeType(typeId: string): boolean {
  return typeId === "input.actionEvent" || typeId === "input.axisEvent";
}

/**
 * An Event Input node's title: `Event <Input>` while its unwired Input Binding names an Input,
 * else `Event Input Action` / `Event Input Axis`. The one rule the canvas refresh and every
 * graph commit apply, so a stored node always carries the title its binding gives it.
 */
export function inputEventTitle(typeId: string, data: Record<string, unknown>, wired: boolean): string {
  const generic = typeId === "input.actionEvent" ? "Event Input Action" : "Event Input Axis";
  if (wired) return generic;
  const binding = data["default:binding"] as { Input?: { Name?: unknown } } | undefined;
  const name = typeof binding?.Input?.Name === "string" ? binding.Input.Name.trim() : "";
  return name ? `Event ${name}` : generic;
}

/**
 * Stores each Event Input node's title with the binding that names it, in the same change: a pick
 * on the pin or in the Inspector writes only the binding, and readers of the stored graph (the
 * Inspector heading, the Class panel, search) must not show the previous Input until a later edit.
 */
export function storeInputEventTitles(graph: SerializedGraph): SerializedGraph {
  let changed = false;
  const nodes = graph.nodes.map((node) => {
    if (!isInputEventNodeType(node.type)) return node;
    const wired = graph.edges.some((edge) => edge.target === node.id && edge.targetHandle === "binding");
    const title = inputEventTitle(node.type, node.data as Record<string, unknown>, wired);
    if (node.data.title === title) return node;
    changed = true;
    return { ...node, data: { ...node.data, title } };
  });
  return changed ? { ...graph, nodes } : graph;
}
