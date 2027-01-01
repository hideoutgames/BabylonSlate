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

/** A Script Interface's method, by its id where it is known, else by its name. */
export type InterfaceMethodRef = { interfaceGuid: string; methodId?: string; method?: string };

/** The keys a method that waits has in a set of latent functions: no Class has such an id, so a Call never finds one. */
function interfaceMethodKeys({ interfaceGuid, methodId, method }: InterfaceMethodRef): string[] {
  return [methodId && `interface ${interfaceGuid} id:${methodId}`, method && `interface ${interfaceGuid} name:${jsIdent(method)}`].filter((key) => key !== undefined && key !== "") as string[];
}

/**
 * Whether Call Interface of `ref` can have to wait: an implementation of it does, in any Class, since a call's Target can
 * be any object. Calling one that does not wait then still goes on at once.
 */
export function isLatentInterfaceMethod(ref: InterfaceMethodRef, latent: ReadonlySet<string>): boolean {
  return interfaceMethodKeys(ref).some((key) => latent.has(key));
}

/** The method a Call Interface node calls. */
export function calledInterfaceMethod(properties: Record<string, unknown>): InterfaceMethodRef {
  const text = (key: string) => typeof properties[key] === "string" ? properties[key] as string : "";
  return { interfaceGuid: text("interfaceGuid"), methodId: text("methodId"), method: text("method") };
}

export type LatentFunctionSource = {
  classId: string;
  functionName: string;
  /** The function's member id, by which an override names it (`overrides`). */
  memberId?: string;
  overrides?: { classId: string; memberId: string };
  /** The interface method it implements. */
  implements?: InterfaceMethodRef;
  /** Latent whatever its nodes: a Code class's `async` method, which has no graph. */
  latent?: boolean;
  nodes: ReadonlyArray<{
    typeId: string;
    properties: Record<string, unknown>;
  }>;
};

const EXECUTE_SCRIPT = "debug.executeScript";
const CALL_FUNCTION = "functions.call";
/** Catalog id of Call Interface. */
export const CALL_INTERFACE = "interface.call";

function nodeIsLatentSource(
  node: { typeId: string; properties: Record<string, unknown> },
  registry: NodeRegistry,
  isLatentCall: (classId: string, functionName: string) => boolean,
  latent: ReadonlySet<string>,
  /** The parent of the Class whose function holds the node: Call <Function> Parent's, before the compile stamps it. */
  ownerParentClassId?: string | null,
): boolean {
  // A disabled node is never compiled, so it cannot make its function wait. A Development Only one
  // still counts: Play runs it, and a release export that strips it only leaves its callers
  // waiting on a function that returns at once, which `yield` handles.
  if (isUserDisabledNode(node)) return false;
  if (registry.get(node.typeId)?.latent) return true;
  if (node.typeId === EXECUTE_SCRIPT && node.properties.async === true) return true;
  if (node.typeId === CALL_INTERFACE) return isLatentInterfaceMethod(calledInterfaceMethod(node.properties), latent);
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

/**
 * The interface method a function runs for: its own, or that of the implementation it overrides, found by the override's
 * member id, or by name in the Class's parents (a Code method that overrides one names no interface).
 */
function implementedMethods(
  sources: readonly LatentFunctionSource[],
  parentOf?: (classId: string) => string | null | undefined,
): (source: LatentFunctionSource) => InterfaceMethodRef | undefined {
  const byMember = new Map<string, InterfaceMethodRef>(), byName = new Map<string, InterfaceMethodRef>();
  for (const { classId, memberId, functionName, implements: method } of sources) {
    if (!method) continue;
    if (memberId) byMember.set(`${classId}:${memberId}`, method);
    byName.set(latentFunctionKey(classId, functionName), method);
  }
  return (source) => {
    if (source.implements || byName.size === 0) return source.implements;
    const named = source.overrides && byMember.get(`${source.overrides.classId}:${source.overrides.memberId}`);
    if (named) return named;
    const seen = new Set<string>([source.classId]);
    for (let parent = parentOf?.(source.classId); parent && !seen.has(parent); parent = parentOf?.(parent)) {
      const method = byName.get(latentFunctionKey(parent, source.functionName));
      if (method) return method;
      seen.add(parent);
    }
    return undefined;
  };
}

/**
 * Fixpoint: Delay / async JS / `async` Code methods, then Calls to Functions already in the set. It holds the interface
 * methods an implementation of which waits too (`isLatentInterfaceMethod`), an override of one in a child Class included.
 */
export function collectLatentFunctions(
  sources: readonly LatentFunctionSource[],
  registry: NodeRegistry,
  parentOf?: (classId: string) => string | null | undefined,
): Set<string> {
  const latent = new Set<string>();
  // Kept in step with `latent` so a Call only walks lineages of its own ident.
  const owners: LatentOwners = new Map();
  const methodOf = implementedMethods(sources, parentOf);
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
          nodeIsLatentSource(node, registry, isLatentCall, latent, parentOf?.(source.classId)),
        )
      ) {
        latent.add(key);
        addLatentOwner(owners, key);
        const method = methodOf(source);
        if (method) for (const methodKey of interfaceMethodKeys(method)) latent.add(methodKey);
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
      memberId: member.id,
      ...(member.overrides ? { overrides: member.overrides } : {}),
      ...(member.implementsInterface ? { implements: { interfaceGuid: member.implementsInterface.assetGuid, methodId: member.implementsInterface.methodId, method: member.name } } : {}),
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
