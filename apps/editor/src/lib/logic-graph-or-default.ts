import { isAnimGraphDocumentKind, type SerializedGraph } from "@haptic/core";
import { createDefaultLogicGraphSerialized, defaultNodeRegistry } from "../services/graph-validation";
import { functionLibraryShowsEventGraphEmpty } from "./class-member-sections";
import { serializedGraphFromDocument } from "./logic-graph-document";

/** What the default graph of a logic graph host depends on, as `logicGraphHostClass` and the registry give it. */
export type LogicGraphDefaultHost = {
  parentClass: string | null;
  parentOf: (id: string) => string | null | undefined;
  /** The host asset's header type (`Class`, `Scene`, `SceneLayer`, …). */
  assetType?: string | null;
};

/**
 * The graph a host's Event Graph shows before its first edit: its seeded native events, auto-disabled until wired
 * (`createDefaultLogicGraphSerialized`, deterministic node ids). A Function Library has no Event Graph, so nothing.
 */
export function defaultLogicGraphForHost(host: LogicGraphDefaultHost): SerializedGraph {
  if (functionLibraryShowsEventGraphEmpty({ parentClass: host.parentClass, parentOf: host.parentOf })) {
    return { nodes: [], edges: [] };
  }
  return createDefaultLogicGraphSerialized(defaultNodeRegistry(), {
    parentClass: host.parentClass,
    parentOf: host.parentOf,
    assetType: host.assetType,
  });
}

/**
 * A document's logic graph, or, while it has none saved (a Scene or Scene Layer whose script was never edited), the
 * default graph its Event Graph shows. Every writer starts from this, so the first edit from anywhere (canvas, Class
 * panel, Inspector, pin menu) saves the seeded events with it instead of dropping them. Null without a document and
 * for a document kind that holds no logic graph (a Material, a Texture, …).
 */
export function logicGraphOrDefault(
  document: { ref: { kind: string }; content: unknown } | null | undefined,
  host: LogicGraphDefaultHost,
): SerializedGraph | null {
  if (!document) return null;
  const stored = serializedGraphFromDocument(document.ref.kind, document.content);
  if (stored) return stored;
  return LOGIC_GRAPH_KINDS.has(document.ref.kind) || isAnimGraphDocumentKind(document.ref.kind)
    ? defaultLogicGraphForHost(host)
    : null;
}

/** Document kinds whose logic graph `serializedGraphFromDocument` reads, besides the Animation Graphs. */
const LOGIC_GRAPH_KINDS: ReadonlySet<string> = new Set(["graph", "scene", "scene-layer"]);
