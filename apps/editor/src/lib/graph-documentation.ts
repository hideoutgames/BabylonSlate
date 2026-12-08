import type { GraphDocumentation } from "@haptic/graph-ui";

/**
 * Which node reference each graph editor's nodes belong to, so their titles and pins show the descriptions of their
 * documentation pages and Open Documentation finds those pages. Stable objects: the graph editor memoizes on them.
 */

/** Class, Scene Script and Animation Graph rule, event and pose graphs: nodes keyed by their node type. */
export const SCRIPT_GRAPH_DOCUMENTATION: GraphDocumentation = { graph: "script" };

export const MATERIAL_GRAPH_DOCUMENTATION: GraphDocumentation = { graph: "material" };

export const PARTICLE_GRAPH_DOCUMENTATION: GraphDocumentation = { graph: "particle" };

/** Behaviour Tree cards carry their node class in `classId`. */
export const BEHAVIOUR_TREE_DOCUMENTATION: GraphDocumentation = {
  graph: "behaviour-tree",
  nodeId: (_nodeType, data) => (typeof data.classId === "string" ? data.classId : null),
};
