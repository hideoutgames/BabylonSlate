import {
  animGraphMembersFromVariables,
  createDefaultAnimGraph,
  decorateTransitionRuleGraph,
  findReverseTransition,
  parseAnimGraphDocument,
  resolveAnimGraphClips,
  validateAnimGraph,
  type AnimClipCatalogEntry,
  type AnimGraphDimension,
  type AnimGraphDocument,
} from "@haptic/anim-graph";
import type { IndexedAsset } from "@haptic/assets";
import type { SerializedGraph } from "@haptic/core";
import type { Diagnostic } from "@haptic/scripting";
import { validateSerializedGraph } from "../services/graph-validation";
import type { HydrateGraphOptions } from "../services/graph-node-refresh";
import { animClipCatalogFromAssets } from "./anim-clip-catalog";
import { animGraphDiagnosticsId, animRuleGraphDiagnosticsId, animStateGraphDiagnosticsId } from "./anim-graph-diagnostics";
import { animScriptRows, withoutVariableDefaults } from "./anim-graph-variables";
import type { typeSchemasFromGraphAssets } from "./logic-graph-document";

/** Asset types a state clip, its label or its skeleton check (an Animation's Model) can name. */
const CLIP_CATALOG_TYPES: ReadonlySet<string> = new Set([
  "Animation",
  "BlendSpace",
  "Model",
  "SpriteBlendSpace",
  "SpriteAnimation",
]);

export function animGraphClipCatalog(assets: readonly IndexedAsset[]): AnimClipCatalogEntry[] {
  return animClipCatalogFromAssets(assets.filter((asset) => CLIP_CATALOG_TYPES.has(asset.header.type)));
}

export function asAnimGraph(
  payload: Record<string, unknown>,
  catalog: readonly AnimClipCatalogEntry[] = [],
  dimension: AnimGraphDimension = "3d",
): AnimGraphDocument {
  return resolveAnimGraphClips(
    parseAnimGraphDocument(payload, dimension) ?? createDefaultAnimGraph("Locomotion", { dimension }),
    catalog,
  );
}

/** The graph's Variables as its rules and state graphs validate against them. */
function validationMembers(members: ReturnType<typeof animGraphMembersFromVariables>) {
  return members.map((member) => ({
    id: member.id,
    name: member.name,
    kind: "variable" as const,
    classId: "AnimGraph",
    typeId: member.typeId ?? "bool",
    typeClassId: member.typeClassId,
  }));
}

export interface AnimGraphCheckContext {
  documentId: string;
  dimension: AnimGraphDimension;
  catalog: readonly AnimClipCatalogEntry[];
  schemas: ReturnType<typeof typeSchemasFromGraphAssets>;
  dataAssets: HydrateGraphOptions["dataAssets"];
}

/**
 * Every problem of an Animation Graph's State Machine, transition rules and state graphs, open in a tab or not, each
 * under its own graph id. The Animation Object's script is checked as every script is (`scriptGraphDiagnostics`).
 */
export function animGraphDocumentDiagnostics(doc: AnimGraphDocument, context: AnimGraphCheckContext): Diagnostic[] {
  const { documentId, schemas, dataAssets } = context;
  const members = animGraphMembersFromVariables(doc.variables);
  // As stored: hydration drops a wire whose ends no longer fit (two different Enums) from the canvas, but the game
  // still compiles it. The variables themselves are `validateAnimGraph`'s to check, once.
  const validateGraph = (graph: SerializedGraph, graphId: string) => animScriptRows(validateSerializedGraph(
    withoutVariableDefaults({ ...graph, members }),
    { ...schemas, dataAssets, assetGuid: documentId, graphId, members: validationMembers(members), animationGraph: true },
  ));
  const { states, transitions } = doc.stateMachine;
  return [
    ...validateAnimGraph(doc, context.catalog, { dimension: context.dimension, enums: schemas.enums }).map((row): Diagnostic => ({
      severity: row.severity,
      code: row.code,
      message: row.message,
      assetGuid: documentId,
      graphId: animGraphDiagnosticsId(documentId),
      nodeId: row.nodeId,
    })),
    ...transitions.flatMap((transition) => transition.ruleGraph ? validateGraph(
      decorateTransitionRuleGraph(transition.ruleGraph, !findReverseTransition(transitions, transition.fromStateId, transition.toStateId)),
      animRuleGraphDiagnosticsId(documentId, transition.id),
    ) : []),
    ...states.flatMap((state) => state.stateGraph
      ? validateGraph(state.stateGraph, animStateGraphDiagnosticsId(documentId, state.id)) : []),
  ];
}
