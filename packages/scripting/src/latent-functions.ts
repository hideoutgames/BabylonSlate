import type { SerializedGraph } from "@haptic/core";
import { jsIdent } from "./compile-events";
import type { NodeRegistry } from "./node-registry";
import { isUserDisabledNode } from "./node-enabled-state";

export function latentFunctionKey(
  classId: string,
  functionName: string,
): string {
  return `${classId}:${jsIdent(functionName)}`;
}

export type LatentFunctionSource = {
  classId: string;
  functionName: string;
  /** Latent whatever its nodes: a Code class's `async` method, which has no graph. */
  latent?: boolean;
  nodes: ReadonlyArray<{
    typeId: string;
    properties: Record<string, unknown>;
  }>;
};

const EXECUTE_SCRIPT = "debug.executeScript";
const CALL_FUNCTION = "functions.call";

function nodeIsLatentSource(
  node: { typeId: string; properties: Record<string, unknown> },
  registry: NodeRegistry,
  isLatentCall: (classId: string, functionName: string) => boolean,
  /** The parent of the Class whose function holds the node: Call <Function> Parent's, before the compile stamps it. */
  ownerParentClassId?: string | null,
): boolean {
  // A disabled node is never compiled, so it cannot make its function wait. A Development Only one
  // still counts: Play runs it, and a release export that strips it only leaves its callers
  // waiting on a function that returns at once, which `yield` handles.
  if (isUserDisabledNode(node)) return false;
  if (registry.get(node.typeId)?.latent) return true;
  if (node.typeId === EXECUTE_SCRIPT && node.properties.async === true) return true;
  // Call <Function> Parent waits on the parent's implementation, named by the parent Class it stamps.
  const classKey = node.typeId === CALL_FUNCTION ? "classId" : node.typeId === "functions.callParent" ? "parentClassId" : null;
  if (!classKey) return false;
  const classId =
    typeof node.properties[classKey] === "string" &&
    (node.properties[classKey] as string).trim()
      ? (node.properties[classKey] as string).trim()
      : classKey === "parentClassId" ? ownerParentClassId ?? "" : "";
  if (!classId) return false;
  const functionName =
    typeof node.properties.functionName === "string"
      ? node.properties.functionName
      : "fn";
  return isLatentCall(classId, functionName);
}

function inLineage(
  classId: string,
  ancestorId: string,
  parentOf?: (classId: string) => string | null | undefined,
): boolean {
  let current: string | null | undefined = classId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = parentOf?.(current) ?? null;
  }
  return false;
}

function sharesLineage(
  classId: string,
  owner: string,
  parentOf?: (classId: string) => string | null | undefined,
): boolean {
  return inLineage(classId, owner, parentOf) || inLineage(owner, classId, parentOf);
}

/**
 * A Call naming `classId` runs the nearest implementation in the receiver's
 * lineage: an inherited one, or a subclass override when the receiver is a
 * subclass instance. It must await when any of those is latent.
 */
export function isLatentFunctionKey(
  classId: string,
  functionName: string,
  latent: ReadonlySet<string>,
  parentOf?: (classId: string) => string | null | undefined,
): boolean {
  const ident = jsIdent(functionName);
  for (const key of latent) {
    // Idents never contain ":", so the last one separates the class id.
    const split = key.lastIndexOf(":");
    if (key.slice(split + 1) !== ident) continue;
    if (sharesLineage(classId, key.slice(0, split), parentOf)) return true;
  }
  return false;
}

/** Owner class ids of the latent keys, per function ident, in key order. */
type LatentOwners = Map<string, string[]>;

function addLatentOwner(owners: LatentOwners, key: string): void {
  const split = key.lastIndexOf(":");
  const ident = key.slice(split + 1);
  const list = owners.get(ident);
  if (list) list.push(key.slice(0, split));
  else owners.set(ident, [key.slice(0, split)]);
}

/** Fixpoint: Delay / async JS / `async` Code methods, then Calls to Functions already in the set. */
export function collectLatentFunctions(
  sources: readonly LatentFunctionSource[],
  registry: NodeRegistry,
  parentOf?: (classId: string) => string | null | undefined,
): Set<string> {
  const latent = new Set<string>();
  // Kept in step with `latent` so a Call only walks lineages of its own ident.
  const owners: LatentOwners = new Map();
  let changed = true;
  while (changed) {
    changed = false;
    const isLatentCall = (classId: string, functionName: string) =>
      owners
        .get(jsIdent(functionName))
        ?.some((owner) => sharesLineage(classId, owner, parentOf)) ?? false;
    for (const source of sources) {
      const key = latentFunctionKey(source.classId, source.functionName);
      if (latent.has(key)) continue;
      if (
        source.latent === true ||
        source.nodes.some((node) =>
          nodeIsLatentSource(node, registry, isLatentCall, parentOf?.(source.classId)),
        )
      ) {
        latent.add(key);
        addLatentOwner(owners, key);
        changed = true;
      }
    }
  }
  return latent;
}

function serializedNodeTypeId(node: {
  type: string;
  data: Record<string, unknown>;
}): string {
  return typeof node.data.__nodeType === "string"
    ? node.data.__nodeType
    : node.type;
}

export function latentSourcesFromSerializedGraph(
  classId: string,
  graph: Pick<SerializedGraph, "members" | "functionGraphs">,
): LatentFunctionSource[] {
  const sources: LatentFunctionSource[] = [];
  for (const member of graph.members ?? []) {
    if (member.kind !== "function" || !member.name) continue;
    const slice = graph.functionGraphs?.[member.id];
    sources.push({
      classId,
      functionName: member.name,
      // A Code header's `async` method (`classGraphFromHeaderPayload`) waits without a graph.
      ...(member.async === true ? { latent: true } : {}),
      nodes: (slice?.nodes ?? []).map((node) => ({
        typeId: serializedNodeTypeId(node),
        properties: { ...(node.data ?? {}) },
      })),
    });
  }
  return sources;
}
