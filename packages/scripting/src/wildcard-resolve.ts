import { pinTypeDisplayName } from "./pin-type-display-name";
import { ANY_CLASS, isAssignable, pinTypeEquals, type ClassHierarchy, type PinType } from "./types";

export type WildcardPin = { id: string; type: PinType };
export type WildcardNode = { id: string; pins: WildcardPin[] };
export type WildcardEdge = {
  sourceNodeId: string;
  sourcePinId: string;
  targetNodeId: string;
  targetPinId: string;
};
export type WildcardGraph = {
  nodes: WildcardNode[];
  edges: WildcardEdge[];
};

export type WildcardConflict = {
  nodeId: string;
  pinId: string;
  relatedNodeId?: string;
  relatedPinId?: string;
  message: string;
};

export type WildcardResolveResult = {
  resolved: Map<string, PinType>;
  display: Map<string, PinType>;
  conflicts: WildcardConflict[];
};

export function pinTypeKey(nodeId: string, pinId: string): string {
  return `${nodeId}\0${pinId}`;
}

function varKey(nodeId: string, group: string): string {
  return `${nodeId}\0${group}`;
}

function isResolving(
  type: PinType,
): type is Extract<PinType, { kind: "resolvingWildcard" }> {
  return type.kind === "resolvingWildcard";
}

function isBoxed(type: PinType): boolean {
  return type.kind === "boxedWildcard";
}

function hasResolving(type: PinType): boolean {
  switch (type.kind) {
    case "resolvingWildcard":
      return true;
    case "array":
      return hasResolving(type.element);
    case "map":
      return hasResolving(type.key) || hasResolving(type.value);
    case "delegate":
      return type.inputs.some(hasResolving) || type.outputs.some(hasResolving);
    default:
      return false;
  }
}

function groupOf(type: PinType): string {
  return isResolving(type) ? (type.group ?? "T") : "T";
}

function substitute(
  type: PinType,
  nodeId: string,
  subst: Map<string, PinType>,
  conflicted: Set<string>,
): PinType {
  if (isResolving(type)) {
    const key = varKey(nodeId, groupOf(type));
    if (conflicted.has(key)) return type;
    return subst.get(key) ?? type;
  }
  if (type.kind === "array") {
    return {
      kind: "array",
      element: substitute(type.element, nodeId, subst, conflicted),
    };
  }
  if (type.kind === "map") {
    return {
      kind: "map",
      key: substitute(type.key, nodeId, subst, conflicted),
      value: substitute(type.value, nodeId, subst, conflicted),
    };
  }
  if (type.kind === "delegate") {
    return {
      kind: "delegate",
      inputs: type.inputs.map((entry) =>
        substitute(entry, nodeId, subst, conflicted),
      ),
      outputs: type.outputs.map((entry) =>
        substitute(entry, nodeId, subst, conflicted),
      ),
    };
  }
  return type;
}

/** The types wires brought to a (node, group) variable, in order, and its conflict while none of them takes all the others. */
type WiredTypes = { types: PinType[]; conflict?: WildcardConflict };

function bind(
  nodeId: string,
  group: string,
  type: PinType,
  subst: Map<string, PinType>,
  conflicted: Set<string>,
  wired: Map<string, WiredTypes>,
  hierarchy: ClassHierarchy,
  via: { pinId: string; relatedNodeId?: string; relatedPinId?: string },
  hard: boolean,
): boolean {
  if (isResolving(type) || isBoxed(type)) return false;
  const key = varKey(nodeId, group);
  if (conflicted.has(key)) return false;
  const seen = wired.get(key);
  if (!seen) {
    wired.set(key, { types: [type] });
    subst.set(key, type);
    return true;
  }
  if (!hard || seen.types.some((entry) => pinTypeEquals(entry, type))) return false;
  seen.types.push(type);
  const existing = subst.get(key)!;
  // The type that takes all the others (Float over Int, a Class over its children), so wire order cannot decide the type.
  const widest = seen.types.find((entry) => seen.types.every((other) => other === entry || isAssignable(other, entry, { hierarchy })));
  if (!widest) {
    seen.conflict ??= {
      nodeId,
      pinId: via.pinId,
      relatedNodeId: via.relatedNodeId,
      relatedPinId: via.relatedPinId,
      message: `Incompatible wildcard resolution: ${pinTypeDisplayName(existing)} vs ${pinTypeDisplayName(type)}`,
    };
    return false;
  }
  seen.conflict = undefined;
  if (widest === existing) return false;
  subst.set(key, widest);
  return true;
}

function bindFromTemplate(
  template: PinType,
  templateNode: string,
  observed: PinType,
  subst: Map<string, PinType>,
  conflicted: Set<string>,
  wired: Map<string, WiredTypes>,
  hierarchy: ClassHierarchy,
  via: { pinId: string; relatedNodeId?: string; relatedPinId?: string },
  hard: boolean,
): boolean {
  if (isResolving(template)) {
    if (isResolving(observed) || isBoxed(observed)) return false;
    return bind(
      templateNode,
      groupOf(template),
      observed,
      subst,
      conflicted,
      wired,
      hierarchy,
      via,
      hard,
    );
  }
  if (isBoxed(template) || isBoxed(observed)) return false;
  if (template.kind === "array" && observed.kind === "array") {
    return bindFromTemplate(
      template.element,
      templateNode,
      observed.element,
      subst,
      conflicted,
      wired,
      hierarchy,
      via,
      hard,
    );
  }
  if (template.kind === "map" && observed.kind === "map") {
    const keyChanged = bindFromTemplate(
      template.key,
      templateNode,
      observed.key,
      subst,
      conflicted,
      wired,
      hierarchy,
      via,
      hard,
    );
    const valueChanged = bindFromTemplate(
      template.value,
      templateNode,
      observed.value,
      subst,
      conflicted,
      wired,
      hierarchy,
      via,
      hard,
    );
    return keyChanged || valueChanged;
  }
  if (template.kind === "delegate" && observed.kind === "delegate") {
    const nIn = Math.min(template.inputs.length, observed.inputs.length);
    const nOut = Math.min(template.outputs.length, observed.outputs.length);
    let changed = false;
    for (let i = 0; i < nIn; i++) {
      changed =
        bindFromTemplate(
          template.inputs[i]!,
          templateNode,
          observed.inputs[i]!,
          subst,
          conflicted,
          wired,
          hierarchy,
          via,
          hard,
        ) || changed;
    }
    for (let i = 0; i < nOut; i++) {
      changed =
        bindFromTemplate(
          template.outputs[i]!,
          templateNode,
          observed.outputs[i]!,
          subst,
          conflicted,
          wired,
          hierarchy,
          via,
          hard,
        ) || changed;
    }
    return changed;
  }
  return false;
}

function findPin(
  nodes: Map<string, Map<string, PinType>>,
  nodeId: string,
  pinId: string,
): PinType | undefined {
  return nodes.get(nodeId)?.get(pinId);
}

/**
 * The concrete type of every wildcard pin. Object and Class references of one group must fit each other by `hierarchy`;
 * a caller that has none keeps the first class it meets and leaves judging them to validation, which has one.
 */
export function resolveWildcardPinTypes(
  graph: WildcardGraph,
  hierarchy: ClassHierarchy = ANY_CLASS,
): WildcardResolveResult {
  const pinTypes = new Map<string, Map<string, PinType>>();
  for (const node of graph.nodes) {
    const pins = new Map<string, PinType>();
    for (const pin of node.pins) {
      pins.set(pin.id, pin.type);
    }
    pinTypes.set(node.id, pins);
  }

  const subst = new Map<string, PinType>();
  const wired = new Map<string, WiredTypes>();
  const conflicted = new Set<string>();
  const conflicts: WildcardConflict[] = [];

  // Every productive pass binds, widens or conflicts a (node, group) variable,
  // so passes stay well under this; the bound only guards against a defect.
  const maxPasses = 16 * (graph.edges.length + 1);
  let changed = true;
  let passes = 0;
  while (changed && passes < maxPasses) {
    changed = false;
    passes += 1;
    for (const edge of graph.edges) {
      const sourceType = findPin(
        pinTypes,
        edge.sourceNodeId,
        edge.sourcePinId,
      );
      const targetType = findPin(
        pinTypes,
        edge.targetNodeId,
        edge.targetPinId,
      );
      if (!sourceType || !targetType) continue;
      const sourceObserved = substitute(
        sourceType,
        edge.sourceNodeId,
        subst,
        conflicted,
      );
      changed =
        bindFromTemplate(
          targetType,
          edge.targetNodeId,
          sourceObserved,
          subst,
          conflicted,
          wired,
          hierarchy,
          {
            pinId: edge.targetPinId,
            relatedNodeId: edge.sourceNodeId,
            relatedPinId: edge.sourcePinId,
          },
          true,
        ) || changed;
    }
    if (changed) continue;
    for (const edge of graph.edges) {
      const sourceType = findPin(
        pinTypes,
        edge.sourceNodeId,
        edge.sourcePinId,
      );
      const targetType = findPin(
        pinTypes,
        edge.targetNodeId,
        edge.targetPinId,
      );
      if (!sourceType || !targetType) continue;
      const targetObserved = substitute(
        targetType,
        edge.targetNodeId,
        subst,
        conflicted,
      );
      changed =
        bindFromTemplate(
          sourceType,
          edge.sourceNodeId,
          targetObserved,
          subst,
          conflicted,
          wired,
          hierarchy,
          {
            pinId: edge.sourcePinId,
            relatedNodeId: edge.targetNodeId,
            relatedPinId: edge.targetPinId,
          },
          false,
        ) || changed;
    }
    if (changed) continue;
    // Every wire was seen. A variable with a conflict has no type, and what it fed resolves again without it.
    for (const [key, { conflict }] of wired) {
      if (!conflict) continue;
      conflicted.add(key);
      conflicts.push(conflict);
      changed = true;
    }
    if (changed) {
      subst.clear();
      wired.clear();
      passes = 0;
    }
  }

  if (changed) {
    // Unsettled wildcards would pass isAssignable as compatible; block them.
    for (const edge of graph.edges) {
      const targetType = findPin(pinTypes, edge.targetNodeId, edge.targetPinId);
      if (!targetType || !hasResolving(substitute(targetType, edge.targetNodeId, subst, conflicted))) continue;
      conflicts.push({
        nodeId: edge.targetNodeId,
        pinId: edge.targetPinId,
        relatedNodeId: edge.sourceNodeId,
        relatedPinId: edge.sourcePinId,
        message: "Wildcard resolution did not settle",
      });
    }
  }

  // A wildcard bound to exec (a Reroute carrying an exec wire) cannot also feed or read data.
  for (const edge of graph.edges) {
    const sourceType = findPin(pinTypes, edge.sourceNodeId, edge.sourcePinId);
    const targetType = findPin(pinTypes, edge.targetNodeId, edge.targetPinId);
    if (!sourceType || !targetType) continue;
    const targetWildcard = isResolving(targetType);
    if (!targetWildcard && !isResolving(sourceType)) continue;
    const from = substitute(sourceType, edge.sourceNodeId, subst, conflicted);
    const to = substitute(targetType, edge.targetNodeId, subst, conflicted);
    if (isResolving(from) || isResolving(to) || (from.kind === "exec") === (to.kind === "exec")) continue;
    conflicts.push(targetWildcard
      ? {
          nodeId: edge.targetNodeId,
          pinId: edge.targetPinId,
          relatedNodeId: edge.sourceNodeId,
          relatedPinId: edge.sourcePinId,
          message: wildcardConnectMessage(from, to),
        }
      : {
          nodeId: edge.sourceNodeId,
          pinId: edge.sourcePinId,
          relatedNodeId: edge.targetNodeId,
          relatedPinId: edge.targetPinId,
          message: wildcardConnectMessage(from, to),
        });
  }

  const resolved = new Map<string, PinType>();
  const display = new Map<string, PinType>();

  const peerOf = new Map<string, { nodeId: string; pinId: string }>();
  for (const edge of graph.edges) {
    const sourceKey = pinTypeKey(edge.sourceNodeId, edge.sourcePinId);
    const targetKey = pinTypeKey(edge.targetNodeId, edge.targetPinId);
    if (!peerOf.has(sourceKey)) {
      peerOf.set(sourceKey, {
        nodeId: edge.targetNodeId,
        pinId: edge.targetPinId,
      });
    }
    if (!peerOf.has(targetKey)) {
      peerOf.set(targetKey, {
        nodeId: edge.sourceNodeId,
        pinId: edge.sourcePinId,
      });
    }
  }

  for (const node of graph.nodes) {
    for (const pin of node.pins) {
      const key = pinTypeKey(node.id, pin.id);
      const resolvedType = substitute(pin.type, node.id, subst, conflicted);
      resolved.set(key, resolvedType);
      let displayType = resolvedType;
      if (isBoxed(pin.type)) {
        const peer = peerOf.get(key);
        if (peer) {
          const peerDeclared = findPin(pinTypes, peer.nodeId, peer.pinId);
          if (peerDeclared) {
            displayType = substitute(
              peerDeclared,
              peer.nodeId,
              subst,
              conflicted,
            );
          }
        }
      }
      display.set(key, displayType);
    }
  }

  return { resolved, display, conflicts };
}

/** "Cannot connect an Exec pin to a Float pin." */
function wildcardConnectMessage(from: PinType, to: PinType): string {
  const name = (type: PinType) => {
    const text = pinTypeDisplayName(type);
    return `${/^[AEIOU]/.test(text) ? "an" : "a"} ${text}`;
  };
  return `Cannot connect ${name(from)} pin to ${name(to)} pin.`;
}
