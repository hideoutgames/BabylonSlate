import { humanizePropertyLabel } from "@haptic/editor-kit";
import { pinTypeEquals, type PinType } from "@haptic/scripting";
import {
  hasSerializedPins,
  type PaletteNode,
  type SerializedPin,
} from "./graph-types";
import type { PinTypeNames } from "./pin-default-preview";
import { graphDistanceScale } from "./graph-distance-scale";

/**
 * Cancel zone (client px at the default zoom, scaled by `graphDistanceScale`): a pin-drag release closer than this to
 * the source pin or a compatible pin breaks the dragged pin's wires instead of opening Add Node, and the live wire
 * hides its Add Node hint.
 */
export const CONNECT_END_CANCEL_PX = 80;

/**
 * Snap radius (client px at the default zoom, scaled like the cancel zone): in `zone-add-node` mode a release this
 * close to a compatible pin on another node connects. It stays wider than the cancel zone, so a release near a
 * target pin connects rather than breaking wires.
 */
export const CONNECT_END_SNAP_PX = 96;

/** The cancel zone's on-screen radius at `zoom`. */
export function connectEndCancelPx(zoom: number): number {
  return CONNECT_END_CANCEL_PX * graphDistanceScale(zoom);
}

/** The zone-add-node snap radius on screen at `zoom`. */
export function connectEndSnapPx(zoom: number): number {
  return CONNECT_END_SNAP_PX * graphDistanceScale(zoom);
}

export type SafeConnectPinRef = {
  nodeId: string;
  pinId: string;
};

export type ConnectEndDecision = {
  hasTargetHandle: boolean;
  pointerOverNode: boolean;
  pointer: { x: number; y: number };
  safePins: Array<{ x: number; y: number }>;
  /** Compatible non-source pin centers; zone-add-node snap-connects within `connectEndSnapPx(zoom)` of one. */
  snapPins?: Array<{ x: number; y: number }>;
  /** The canvas zoom, which scales the cancel and snap distances. */
  zoom: number;
};

export type ConnectEndBreakDecision = ConnectEndDecision & {
  pointerOverSourceHandle: boolean;
};

type PinEdgeRef = {
  id?: string;
  source: string;
  target: string;
  sourceHandle?: string | null;
  targetHandle?: string | null;
};

export type ConnectPinLookup = (
  nodeId: string,
  pinId: string,
) => SerializedPin | undefined;

/** Exec pins fan-in and fan-out. Data inputs are exclusive. Missing pins do not strip. */
export function pinAllowsMultipleIncoming(
  pin: SerializedPin | undefined,
): boolean {
  if (!pin) return true;
  return pin.kind === "exec";
}

/**
 * Outputs fan out unless the host flags them `singleLink`. A pose or frame output feeds one input, as in Unreal (Save
 * Cached Pose reuses a pose). Missing pins do not strip.
 */
function pinAllowsMultipleOutgoing(
  pin: SerializedPin | undefined,
): boolean {
  return pin?.singleLink !== true && !(pin && isStructuralPinKind(pin.type.kind));
}

function sameDirectedPair(left: PinEdgeRef, right: PinEdgeRef): boolean {
  return left.source === right.source && left.target === right.target;
}

function sameTopology(left: PinEdgeRef, right: PinEdgeRef): boolean {
  return (
    sameDirectedPair(left, right) &&
    (left.sourceHandle ?? "") === (right.sourceHandle ?? "") &&
    (left.targetHandle ?? "") === (right.targetHandle ?? "")
  );
}

export type OrientedConnection = {
  source: string;
  target: string;
  sourceHandle: string;
  targetHandle: string;
};

/** Swap an input-first drag so the output pin is always `source`. */
export function orientConnectionByPins(
  connection: {
    source?: string | null;
    target?: string | null;
    sourceHandle?: string | null;
    targetHandle?: string | null;
  },
  pinFor: ConnectPinLookup,
): OrientedConnection | null {
  const source = connection.source;
  const target = connection.target;
  const sourceHandle = connection.sourceHandle;
  const targetHandle = connection.targetHandle;
  if (!source || !target || !sourceHandle || !targetHandle) return null;
  const sourcePin = pinFor(source, sourceHandle);
  const targetPin = pinFor(target, targetHandle);
  if (!sourcePin || !targetPin) {
    return { source, target, sourceHandle, targetHandle };
  }
  if (sourcePin.direction === targetPin.direction) return null;
  if (sourcePin.direction === "out") {
    return { source, target, sourceHandle, targetHandle };
  }
  return {
    source: target,
    target: source,
    sourceHandle: targetHandle,
    targetHandle: sourceHandle,
  };
}

export type ConnectionNormalizer = (
  connection: OrientedConnection,
) => OrientedConnection | null;

/**
 * Orient to output→input, then run an optional host rewrite (Animation Graph
 * handle migration). Host rewrite still runs when stacked same-side plates
 * look same-direction so `left-out` can become `left-in`.
 */
export function finalizeOrientedConnection(
  connection: {
    source?: string | null;
    target?: string | null;
    sourceHandle?: string | null;
    targetHandle?: string | null;
  },
  pinFor: ConnectPinLookup,
  normalize?: ConnectionNormalizer,
): OrientedConnection | null {
  const oriented = orientConnectionByPins(connection, pinFor);
  const fallback =
    connection.source &&
    connection.target &&
    connection.sourceHandle &&
    connection.targetHandle
      ? {
          source: connection.source,
          target: connection.target,
          sourceHandle: connection.sourceHandle,
          targetHandle: connection.targetHandle,
        }
      : null;
  const base = oriented ?? fallback;
  if (!base) return null;
  if (!normalize) return oriented;
  const normalized = normalize(base);
  if (
    !normalized?.source ||
    !normalized.target ||
    !normalized.sourceHandle ||
    !normalized.targetHandle
  ) {
    return null;
  }
  const again = orientConnectionByPins(normalized, pinFor);
  if (again) return again;
  const sourcePin = pinFor(normalized.source, normalized.sourceHandle);
  const targetPin = pinFor(normalized.target, normalized.targetHandle);
  if (sourcePin && targetPin) return null;
  return normalized;
}

function directedEdgeId(edge: OrientedConnection): string {
  return `e:${edge.source}:${edge.sourceHandle}:${edge.target}:${edge.targetHandle}`;
}

/**
 * Which ends of an oriented wire drop their other wires when it connects (`edgesAfterConnect`):
 * an exclusive input, every input with `replaceIncoming`, a single-link output, or an exec output
 * with `singleExecOutput`.
 */
export function connectReplacesEnds(
  next: PinEdgeRef,
  pinFor: ConnectPinLookup,
  options?: { replaceIncoming?: boolean; singleExecOutput?: boolean },
): { source: boolean; target: boolean } {
  const storedTarget = pinFor(next.target, next.targetHandle ?? "");
  const storedSource = pinFor(next.source, next.sourceHandle ?? "");
  // An unbound any-kind pin (a Reroute's) wired to exec carries exec from now on.
  const targetPin = withConnectedKind(storedTarget, storedSource);
  const sourcePin = withConnectedKind(storedSource, storedTarget);
  return {
    source:
      !pinAllowsMultipleOutgoing(sourcePin) ||
      (options?.singleExecOutput === true && sourcePin?.kind === "exec"),
    target: options?.replaceIncoming === true || !pinAllowsMultipleIncoming(targetPin),
  };
}

export function edgesAfterConnect<T extends PinEdgeRef>(
  edges: readonly T[],
  next: T,
  pinFor: ConnectPinLookup,
  options?: {
    replaceIncoming?: boolean;
    uniqueDirectedPair?: boolean;
    /** Scripting graphs: an exec output drives one wire; a new one replaces it. */
    singleExecOutput?: boolean;
  },
): T[] {
  const oriented = orientConnectionByPins(next, pinFor);
  if (
    next.source &&
    next.target &&
    next.sourceHandle &&
    next.targetHandle &&
    pinFor(next.source, next.sourceHandle) &&
    pinFor(next.target, next.targetHandle) &&
    oriented === null
  ) {
    return [...edges];
  }
  const candidate: T = oriented
    ? {
        ...next,
        source: oriented.source,
        target: oriented.target,
        sourceHandle: oriented.sourceHandle,
        targetHandle: oriented.targetHandle,
        id:
          next.source === oriented.source &&
          next.target === oriented.target &&
          (next.sourceHandle ?? "") === oriented.sourceHandle &&
          (next.targetHandle ?? "") === oriented.targetHandle
            ? (next.id ?? directedEdgeId(oriented))
            : directedEdgeId(oriented),
      }
    : next;
  if (candidate.id && edges.some((edge) => edge.id === candidate.id)) {
    return [...edges];
  }
  if (edges.some((edge) => sameTopology(edge, candidate))) {
    return [...edges];
  }
  if (options?.uniqueDirectedPair === true) {
    const pairIndex = edges.findIndex((edge) =>
      sameDirectedPair(edge, candidate),
    );
    if (pairIndex >= 0) {
      const current = edges[pairIndex]!;
      const updated = [
        ...edges.slice(0, pairIndex),
        {
          ...current,
          source: candidate.source,
          target: candidate.target,
          sourceHandle: candidate.sourceHandle,
          targetHandle: candidate.targetHandle,
          id: current.id ?? candidate.id,
        },
        ...edges.slice(pairIndex + 1),
      ];
      return updated;
    }
  }
  const { source: exclusiveSource, target: exclusiveTarget } = connectReplacesEnds(candidate, pinFor, options);
  // A new wire replaces the old one on an exclusive input or single-link output.
  const kept = edges.filter(
    (edge) =>
      !(
        exclusiveTarget &&
        edge.target === candidate.target &&
        edge.targetHandle === candidate.targetHandle
      ) &&
      !(
        exclusiveSource &&
        edge.source === candidate.source &&
        edge.sourceHandle === candidate.sourceHandle
      ),
  );
  const id =
    candidate.id ??
    `e:${candidate.source}:${candidate.sourceHandle ?? ""}:${candidate.target}:${candidate.targetHandle ?? ""}`;
  return [...kept, { ...candidate, id }];
}

/** Moved to core so the compiler can name entry points; the canvas keeps importing it here. */
export { displayNodeTitle } from "@haptic/core";

/**
 * Overlay a resolved display type onto a declared pin for connect / Add Node.
 * A boxed wildcard keeps its declared type: it accepts any value, and its
 * display type (the wired peer's type) only colours it. Does not mutate the
 * stored pin.
 */
export function pinWithDisplayType(
  pin: SerializedPin,
  displayType: SerializedPin["type"] | undefined,
): SerializedPin {
  if (!displayType || pin.type.kind === "boxedWildcard") return pin;
  const kind = effectivePinKind(pin, displayType);
  return kind === pin.kind ? { ...pin, type: displayType } : { ...pin, kind, type: displayType };
}

/**
 * The kind a pin connects as: an `anyKind` pin (a Reroute's) is exec while its display type is
 * exec, else data; every other pin keeps its declared kind.
 */
export function effectivePinKind(
  pin: Pick<SerializedPin, "kind" | "anyKind">,
  displayType: SerializedPin["type"] | undefined,
): SerializedPin["kind"] {
  return pin.anyKind === true && displayType?.kind === "exec" ? "exec" : pin.kind;
}

/** An `anyKind` pin that no wire has bound yet: it still connects to any data, and to exec unless held to data. */
export function isUnboundAnyKindPin(pin: SerializedPin): boolean {
  return pin.anyKind === true && pin.kind === "data" && isWildcardType(pin.type);
}

/**
 * Whether an unbound any-kind pin can still take an exec wire: not when its knot, or a knot chained
 * to it, is already wired to a pin that only carries data (`displayPinTypesForGraph` marks its
 * display type `dataOnly`), since exec could then never reach that pin.
 */
export function anyKindTakesExec(pin: SerializedPin): boolean {
  return isUnboundAnyKindPin(pin) && pin.type.dataOnly !== true;
}

/** `pin` as it connects to `peer`: an unbound any-kind pin meeting exec becomes exec. */
function withConnectedKind(
  pin: SerializedPin | undefined,
  peer: SerializedPin | undefined,
): SerializedPin | undefined {
  if (!pin || !peer || !anyKindTakesExec(pin) || peer.kind !== "exec") return pin;
  return { ...pin, kind: "exec", type: { kind: "exec" } };
}

/**
 * Host-supplied connection rule. Material graphs allow automatic numeric width conversions pin, which the default exact-kind rule would reject.
 */
export type PinCompatibilityRule = (
  outgoing: SerializedPin,
  incoming: SerializedPin,
) => boolean;

/** Animation Graph pose and frame pins. */
export function isStructuralPinKind(kind: string): boolean {
  return kind === "pose" || kind === "frame";
}

export function pinsAreCompatible(
  source: SerializedPin,
  target: SerializedPin,
  rule?: PinCompatibilityRule,
): boolean {
  if (source.direction === target.direction) return false;
  const outgoing = source.direction === "out" ? source : target;
  const incoming = source.direction === "in" ? source : target;
  if (outgoing.kind !== incoming.kind) {
    // An unbound any-kind pin (a Reroute's) still takes an exec wire, unless its chain is held to data.
    return anyKindTakesExec(outgoing.kind === "exec" ? incoming : outgoing);
  }
  if (outgoing.kind === "exec") return true;
  // Poses and frames are structure, not values: they meet only their own kind, never a wildcard or a conversion.
  if (isStructuralPinKind(outgoing.type.kind) || isStructuralPinKind(incoming.type.kind)) {
    return outgoing.type.kind === incoming.type.kind;
  }
  // An unbound any-kind pin takes any value; a host rule judges it once it is bound.
  if (isUnboundAnyKindPin(outgoing) || isUnboundAnyKindPin(incoming)) return true;
  if (rule) return rule(outgoing, incoming);
  if (outgoing.type.kind === incoming.type.kind) return true;
  return (
    outgoing.type.kind.toLowerCase().includes("wildcard") ||
    incoming.type.kind.toLowerCase().includes("wildcard")
  );
}

const PIN_TYPE_LABEL: Record<string, string> = {
  exec: "Exec",
  bool: "Bool",
  int: "Int",
  float: "Float",
  string: "String",
  tag: "Tag",
  vec2: "Vector2",
  vec3: "Vector3",
  vec4: "Vector4",
  rotator: "Rotator",
  quat: "Quaternion",
  color: "Color",
  paletteColor: "Palette Color",
  transform: "Transform",
  objectRef: "Object",
  classRef: "Class",
  assetRef: "Asset",
  structRef: "Structure",
  enumRef: "Enum",
  delegate: "Delegate",
  boxedWildcard: "Wildcard",
  pose: "Pose",
  frame: "Frame",
  resolvingWildcard: "Wildcard",
  wildcard: "Wildcard",
};

type PinTypeLike = { kind: string; [key: string]: unknown };

function pinTypeText(value: unknown): string {
  return typeof value === "string" ? value.trim().replace(/^engine:/, "") : "";
}

/** The type as a player of the editor reads it: `Float`, `Vector3`, `Door`, `Class (Door)`. */
export function pinTypeDisplayName(
  type: PinTypeLike,
  names?: PinTypeNames,
): string {
  switch (type.kind) {
    case "array":
      return `${pinTypeDisplayName(type.element as PinTypeLike, names)} Array`;
    case "map":
      return `${pinTypeDisplayName(type.key as PinTypeLike, names)} to ${pinTypeDisplayName(type.value as PinTypeLike, names)} Map`;
    case "objectRef":
      return pinTypeText(type.classId) || PIN_TYPE_LABEL.objectRef!;
    case "classRef": {
      const classId = pinTypeText(type.classId);
      return classId ? `${PIN_TYPE_LABEL[type.kind]} (${classId})` : PIN_TYPE_LABEL[type.kind]!;
    }
    case "assetRef":
      return pinTypeText(type.assetType) || PIN_TYPE_LABEL.assetRef!;
    case "structRef":
    case "enumRef": {
      const guid = typeof type.guid === "string" ? type.guid.trim() : "";
      return names?.[guid] ?? (pinTypeText(guid) || PIN_TYPE_LABEL[type.kind]!);
    }
    case "delegate": {
      // A delegate is told apart by what it takes: `Delegate (Float, Actor)`.
      const inputs = Array.isArray(type.inputs) ? (type.inputs as PinTypeLike[]) : [];
      return inputs.length === 0
        ? `${PIN_TYPE_LABEL.delegate} (No Inputs)`
        : `${PIN_TYPE_LABEL.delegate} (${inputs.map((input) => pinTypeDisplayName(input, names)).join(", ")})`;
    }
    default:
      return PIN_TYPE_LABEL[type.kind] ?? humanizePropertyLabel(type.kind);
  }
}

/**
 * Why `pinsAreCompatible` refuses two pins, worded for the person dragging the
 * wire; null when it accepts them. The output is named first whichever pin
 * the drag started from.
 */
export function pinRefusalReason(
  source: SerializedPin,
  target: SerializedPin,
  rule?: PinCompatibilityRule,
  names?: PinTypeNames,
): string | null {
  if (pinsAreCompatible(source, target, rule)) return null;
  if (source.direction === target.direction) {
    return "Connect an output to an input";
  }
  const outgoing = source.direction === "out" ? source : target;
  const incoming = source.direction === "in" ? source : target;
  const from = pinTypeDisplayName(outgoing.type, names);
  const to = pinTypeDisplayName(incoming.type, names);
  return from === to
    ? "These pins can't connect"
    : `${from} does not connect to ${to}`;
}

/**
 * Whether wiring `next` drops another wire from the same exec output.
 * Scripting graphs drive one wire per exec output (`singleExecOutput`), so the
 * old one goes quietly unless the person is told.
 */
export function replacesExecOutputWire(
  edges: readonly PinEdgeRef[],
  next: OrientedConnection,
  pinFor: ConnectPinLookup,
): boolean {
  const source = withConnectedKind(
    pinFor(next.source, next.sourceHandle),
    pinFor(next.target, next.targetHandle),
  );
  if (source?.kind !== "exec") return false;
  return edges.some(
    (edge) =>
      edge.source === next.source &&
      (edge.sourceHandle ?? "") === next.sourceHandle &&
      !(
        edge.target === next.target &&
        (edge.targetHandle ?? "") === next.targetHandle
      ),
  );
}

export function firstCompatiblePin(
  pins: SerializedPin[] | undefined,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): SerializedPin | undefined {
  const list = pins ?? [];
  const preferredId = oppositeSideHandleId(dragged.id);
  if (preferredId) {
    const preferred = list.find(
      (pin) => pin.id === preferredId && pinsAreCompatible(dragged, pin, rule),
    );
    if (preferred) return preferred;
  }
  return list.find((pin) => pinsAreCompatible(dragged, pin, rule));
}

const OPPOSITE_SIDE: Record<string, string> = {
  top: "bottom",
  right: "left",
  bottom: "top",
  left: "right",
};

export function oppositeSideHandleId(pinId: string): string | undefined {
  const match = /^(top|right|bottom|left)-(in|out)$/.exec(pinId);
  if (!match) return undefined;
  const side = match[1]!;
  const direction = match[2]!;
  const oppositeSide = OPPOSITE_SIDE[side];
  if (!oppositeSide) return undefined;
  return `${oppositeSide}-${direction === "out" ? "in" : "out"}`;
}

/** The row's Target input (`PaletteNode.targetPinId`), if it declares one. */
function paletteTargetPin(node: PaletteNode): SerializedPin | undefined {
  if (!node.targetPinId) return undefined;
  return node.pins?.find((pin) => pin.id === node.targetPinId && pin.direction === "in");
}

/** Whether `dragged` supplies the row's Target. An unresolved wildcard names no object, so it never does. */
function draggedReachesTarget(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): SerializedPin | undefined {
  const target = paletteTargetPin(node);
  if (!target || isWildcardType(dragged.type)) return undefined;
  return pinsAreCompatible(dragged, target, rule) ? target : undefined;
}

/**
 * Host class-hierarchy rule for Add Node, called with the dragged pin's class
 * first and the Cast To row's class second: true when they are the same class
 * or one inherits from the other (up or down, never sideways).
 */
export type ClassRelationRule = (draggedClass: string, castClass: string) => boolean;

/**
 * Whether a Cast To row (`default:class`) is listed for a dragged object or
 * class reference: never Cast To Object (every class already is one), else
 * when `classesRelated` relates the classes. Without the rule, and for other
 * rows and pins, everything passes.
 */
function castRowRelated(
  node: PaletteNode,
  dragged: SerializedPin,
  classesRelated?: ClassRelationRule,
): boolean {
  if (!classesRelated || !isCastCatalog(node)) return true;
  const kind = dragged.type.kind;
  if (kind !== "objectRef" && kind !== "classRef") return true;
  const castClass = stringData(node.defaultData, "default:class") || "Object";
  if (castClass === "Object") return false;
  return classesRelated(classIdOf(dragged.type) ?? "Object", castClass);
}

/** Member categories that read `Class …` for a row of the dragged pin's type. */
const CLASS_MEMBER_CATEGORIES = new Set(["variables", "functions", "eventDispatchers"]);

/**
 * The `Class …` category key Add Node shows for a row that belongs to the
 * dragged pin's type, or undefined. A member row (Variables, Functions, Event
 * Dispatchers) belongs to it when the host names its declaring class
 * (`memberOfClassId`), its Target is typed as that class and the dragged output
 * supplies that Target, so the dragged class is the owner or inherits from it.
 * A row whose object input merely takes any object (Create Event) never does.
 * A Structure's Make / Break rows belong to a dragged pin of that Structure
 * and read `Class Variables`.
 */
export function paletteClassMemberCategory(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): string | undefined {
  const guid = typeof dragged.type.guid === "string" ? dragged.type.guid.trim() : "";
  if (guid && dragged.type.kind === "structRef" && isPreferredStructNode(node, guid)) {
    return "Class Variables";
  }
  const owner = node.memberOfClassId;
  if (!owner || !CLASS_MEMBER_CATEGORIES.has(node.category) || dragged.direction !== "out") return undefined;
  const target = draggedReachesTarget(node, dragged, rule);
  if (!target || classIdOf(target.type) !== owner) return undefined;
  return `Class ${humanizePropertyLabel(node.category)}`;
}

/**
 * Whether a pin-filtered Add Node lists `node` for `dragged`. A row whose
 * Target must be wired (it does not read Self) is listed only when the dragged
 * pin connects to that Target; any other row needs one compatible pin. A row
 * naming `dragConnectPinIds` needs the dragged pin to connect to one of those.
 * A Cast To row also needs its class related to the dragged pin's
 * (`classesRelated`).
 */
function paletteRowAcceptsPin(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
  classesRelated?: ClassRelationRule,
): boolean {
  if (!castRowRelated(node, dragged, classesRelated)) return false;
  if (node.dragConnectPinIds) return firstCompatiblePin(dragConnectPins(node), dragged, rule) !== undefined;
  const target = paletteTargetPin(node);
  if (target && target.selfWhenUnwired !== true) {
    return draggedReachesTarget(node, dragged, rule) !== undefined;
  }
  return firstCompatiblePin(node.pins, dragged, rule) !== undefined;
}

/** The row's pins a dragged pin may connect to: only `dragConnectPinIds` when the row names them. */
function dragConnectPins(node: PaletteNode): SerializedPin[] | undefined {
  const ids = node.dragConnectPinIds;
  return ids ? node.pins?.filter((pin) => ids.includes(pin.id)) : node.pins;
}

/**
 * The pin on a new Add Node row that `dragged` wires to: one of its
 * `dragConnectPinIds` when it names them, else its Target when the drag
 * reaches it, else the first compatible pin.
 */
export function paletteConnectPin(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): SerializedPin | undefined {
  if (node.dragConnectPinIds) return firstCompatiblePin(dragConnectPins(node), dragged, rule);
  return draggedReachesTarget(node, dragged, rule) ?? firstCompatiblePin(node.pins, dragged, rule);
}

export function filterPaletteForPin(
  nodes: PaletteNode[],
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
  sourcePins?: SerializedPin[],
  classesRelated?: ClassRelationRule,
): PaletteNode[] {
  return nodes
    .map((node, index) => ({ node, index }))
    .filter(({ node }) => paletteRowAcceptsPin(node, dragged, rule, classesRelated))
    .map((entry) => ({ ...entry, score: paletteRelevanceScore(entry.node, dragged, rule, sourcePins) }))
    .sort((left, right) => compareRelevance(right.score, left.score) || left.index - right.index)
    .map(({ node }) => node);
}

/**
 * Pin-drag relevance as bands compared in order, so each band strictly
 * dominates every band after it whatever their ranges: catalog preference
 * (0–2), Target affinity (0–2), row weight (0–9), type match quality (0–4),
 * class affinity (0–4), matching pin count. Weight sits above type quality so
 * a Material's staples (generic math pins) lead rows that merely share the
 * dragged pin's exact type; weightless rows (Script, Particle) keep the order
 * the later bands give them.
 */
function paletteRelevanceScore(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
  sourcePins?: SerializedPin[],
): readonly number[] {
  return [
    catalogPreferenceScore(node, dragged),
    targetAffinity(node, dragged, rule),
    paletteWeight(node),
    primaryMatchQuality(node, dragged, rule),
    objectClassAffinity(node, dragged, rule),
    matchingPinCount(node, dragged, sourcePins, rule),
  ];
}

function compareRelevance(left: readonly number[], right: readonly number[]): number {
  for (let band = 0; band < left.length; band++) {
    const difference = left[band]! - right[band]!;
    if (difference !== 0) return difference;
  }
  return 0;
}

/** `PaletteNode.weight` as an integer 0–9; unset or invalid reads 0. */
export function paletteWeight(node: PaletteNode): number {
  const weight = node.weight;
  return typeof weight === "number" && Number.isFinite(weight) ? Math.min(9, Math.max(0, Math.round(weight))) : 0;
}

function isWildcardType(type: { kind: string }): boolean {
  return type.kind.toLowerCase().includes("wildcard");
}

function typeMatchQuality(
  source: SerializedPin,
  target: SerializedPin,
  rule?: PinCompatibilityRule,
): number {
  if (!pinsAreCompatible(source, target, rule)) return 0;
  const outgoing = source.direction === "out" ? source : target;
  const incoming = source.direction === "in" ? source : target;
  if (outgoing.kind === "exec" && incoming.kind === "exec") return 4;
  if (isWildcardType(outgoing.type) || isWildcardType(incoming.type)) return 1;
  if (pinTypeEquals(outgoing.type as PinType, incoming.type as PinType)) {
    return 4;
  }
  if (outgoing.type.kind === incoming.type.kind) return 3;
  return 2;
}

function primaryMatchQuality(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): number {
  let best = 0;
  for (const pin of node.pins ?? []) {
    const quality = typeMatchQuality(dragged, pin, rule);
    if (quality > best) best = quality;
  }
  return best;
}

function classIdOf(type: SerializedPin["type"]): string | undefined {
  const classId = type.classId;
  return typeof classId === "string" && classId.trim() ? classId.trim() : undefined;
}

/**
 * The dragged object's own members first (2: the Target is its exact class),
 * then rows whose Target it reaches through a parent class (1).
 */
function targetAffinity(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): number {
  const target = draggedReachesTarget(node, dragged, rule);
  if (!target) return 0;
  const draggedClass = classIdOf(dragged.type);
  return draggedClass && classIdOf(target.type) === draggedClass ? 2 : 1;
}

function stringData(data: Record<string, unknown> | undefined, key: string): string {
  const value = data?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

function isMemberCatalog(node: PaletteNode): boolean {
  const typeId = catalogTypeId(node);
  return (
    typeId.startsWith("variables.") ||
    typeId === "functions.call" ||
    typeId === "interface.call"
  );
}

function isCastCatalog(node: PaletteNode): boolean {
  return catalogTypeId(node) === "casting.cast";
}

function objectClassAffinity(
  node: PaletteNode,
  dragged: SerializedPin,
  rule?: PinCompatibilityRule,
): number {
  const draggedClass = classIdOf(dragged.type);
  if (!draggedClass) return 0;
  const memberClass = stringData(node.defaultData, "classId");
  const castClass = stringData(node.defaultData, "default:class");
  if (isMemberCatalog(node) && memberClass === draggedClass) return 4;
  if (isCastCatalog(node) && castClass === draggedClass) return 3;
  for (const pin of node.pins ?? []) {
    if (!pinsAreCompatible(dragged, pin, rule)) continue;
    if (classIdOf(pin.type) === draggedClass) return 2;
  }
  if (isMemberCatalog(node) && memberClass && memberClass !== draggedClass) {
    const pins = node.pins ?? [];
    const target =
      pins.find((pin) => pin.id === "target") ??
      pins.find((pin) => classIdOf(pin.type));
    if (target && pinsAreCompatible(dragged, target, rule)) return 1;
  }
  return 0;
}

function matchingPinCount(
  node: PaletteNode,
  dragged: SerializedPin,
  sourcePins: SerializedPin[] | undefined,
  rule?: PinCompatibilityRule,
): number {
  const pool = sourcePins?.length ? sourcePins : [dragged];
  const sources = pool.some((pin) => pin.id === dragged.id)
    ? pool
    : [dragged, ...pool];
  const candidatePins = node.pins ?? [];
  const used = new Set<number>();
  let count = 0;
  for (const source of sources) {
    let bestIndex = -1;
    let bestQuality = -1;
    for (let index = 0; index < candidatePins.length; index++) {
      if (used.has(index)) continue;
      const quality = typeMatchQuality(source, candidatePins[index]!, rule);
      if (quality > 0 && quality > bestQuality) {
        bestQuality = quality;
        bestIndex = index;
      }
    }
    if (bestIndex >= 0) {
      used.add(bestIndex);
      count += 1;
    }
  }
  return count;
}

function catalogPreferenceScore(
  node: PaletteNode,
  dragged: SerializedPin,
): number {
  const kind = dragged.type.kind;
  const guid =
    typeof dragged.type.guid === "string" ? dragged.type.guid.trim() : "";
  if (guid && kind === "structRef" && isPreferredStructNode(node, guid)) {
    return 2;
  }
  if (guid && kind === "enumRef" && isPreferredEnumNode(node, guid)) {
    return 2;
  }
  if (
    kind === "rotator" &&
    (node.id === "struct.makeRotator" || node.id === "struct.breakRotator")
  ) {
    return 2;
  }
  if (
    kind === "color" &&
    (node.id === "struct.makeColor" || node.id === "struct.breakColor")
  ) {
    return 2;
  }
  if (kind === "paletteColor" && (node.id === "colorPalettes.getColor" || node.id === "colorPalettes.make")) {
    return 2;
  }
  if (
    kind === "transform" &&
    (node.id === "struct.makeTransform" || node.id === "struct.breakTransform")
  ) {
    return 2;
  }
  if (
    kind === "quat" &&
    (node.id === "quat.make" || node.id === "quat.break")
  ) {
    return 2;
  }
  if (node.id === literalMakeIdForKind(kind)) {
    return 2;
  }
  if (kind === "int" && catalogTypeId(node) === "flow.switchInt") {
    return 2;
  }
  if (kind === "string" && catalogTypeId(node) === "flow.switchString") {
    return 2;
  }
  return 0;
}

function literalMakeIdForKind(kind: string): string | undefined {
  switch (kind) {
    case "bool":
      return "literal.makeBool";
    case "int":
      return "literal.makeInt";
    case "float":
      return "literal.makeFloat";
    case "string":
      return "literal.makeString";
    case "classRef":
      return "literal.makeClass";
    case "assetRef":
      return "literal.makeAsset";
    case "quat":
      return "literal.makeQuat";
    default:
      return undefined;
  }
}

function catalogTypeId(node: PaletteNode): string {
  return node.nodeType ?? node.id.split(":")[0]!;
}

function isPreferredStructNode(node: PaletteNode, guid: string): boolean {
  const typeId = catalogTypeId(node);
  if (typeId !== "struct.make" && typeId !== "struct.break") return false;
  if (node.id === `${typeId}:${guid}`) return true;
  return node.defaultData?.structGuid === guid;
}

function isPreferredEnumNode(node: PaletteNode, guid: string): boolean {
  const typeId = catalogTypeId(node);
  if (
    typeId !== "enum.make" &&
    typeId !== "enum.equals" &&
    typeId !== "enum.notEquals" &&
    typeId !== "enum.toString" &&
    typeId !== "enum.switch" &&
    typeId !== "enum.select"
  ) {
    return false;
  }
  if (node.id === `${typeId}:${guid}`) return true;
  return node.defaultData?.enumGuid === guid;
}

export function isNearSourcePin(
  from: { x: number; y: number },
  to: { x: number; y: number },
  thresholdPx: number,
): boolean {
  return Math.hypot(to.x - from.x, to.y - from.y) < thresholdPx;
}

export type SnapConnectPin = {
  nodeId: string;
  pinId: string;
  x: number;
  y: number;
};

/** The closest compatible pin on another node within the snap radius at `zoom`. */
export function nearestSnapConnectPin(
  pointer: { x: number; y: number },
  source: { nodeId: string; pinId: string },
  pins: readonly SnapConnectPin[],
  zoom: number,
): { nodeId: string; pinId: string } | undefined {
  const radius = connectEndSnapPx(zoom);
  let best: { nodeId: string; pinId: string; dist: number } | undefined;
  for (const pin of pins) {
    if (pin.nodeId === source.nodeId) continue;
    const dist = Math.hypot(pin.x - pointer.x, pin.y - pointer.y);
    if (dist >= radius) continue;
    if (!best || dist < best.dist) {
      best = { nodeId: pin.nodeId, pinId: pin.pinId, dist };
    }
  }
  return best ? { nodeId: best.nodeId, pinId: best.pinId } : undefined;
}

export function collectSafeConnectPins(
  nodes: Array<{ id: string; pins?: SerializedPin[] }>,
  draggedNodeId: string,
  draggedPin: SerializedPin,
  rule?: PinCompatibilityRule,
): SafeConnectPinRef[] {
  const refs: SafeConnectPinRef[] = [
    { nodeId: draggedNodeId, pinId: draggedPin.id },
  ];
  for (const node of nodes) {
    for (const pin of node.pins ?? []) {
      if (node.id === draggedNodeId && pin.id === draggedPin.id) continue;
      if (pinsAreCompatible(draggedPin, pin, rule)) {
        refs.push({ nodeId: node.id, pinId: pin.id });
      }
    }
  }
  return refs;
}

/**
 * Safe pins judged by resolved wildcard types, so the rubber-band hint and the
 * release both follow what the graph would actually connect.
 */
export function collectDisplayConnectPins(
  nodes: Array<{ id: string; data?: Record<string, unknown> }>,
  draggedNodeId: string,
  draggedPin: SerializedPin,
  displayType: (nodeId: string, pinId: string) => SerializedPin["type"] | undefined,
  rule?: PinCompatibilityRule,
): SafeConnectPinRef[] {
  return collectSafeConnectPins(
    nodePinLists(nodes).map((node) => ({
      ...node,
      pins: node.pins?.map((pin) =>
        pinWithDisplayType(pin, displayType(node.id, pin.id)),
      ),
    })),
    draggedNodeId,
    pinWithDisplayType(draggedPin, displayType(draggedNodeId, draggedPin.id)),
    rule,
  );
}

export function connectEventPointerId(event: Event | {
  pointerId?: number;
  changedTouches?: ArrayLike<{ identifier: number }>;
}): number {
  const pointerId = (event as { pointerId?: number }).pointerId;
  if (typeof pointerId === "number" && pointerId !== 0) {
    return pointerId;
  }
  const touch = (event as { changedTouches?: ArrayLike<{ identifier: number }> })
    .changedTouches?.[0];
  if (touch && typeof touch.identifier === "number") return touch.identifier;
  return 1;
}

export type ConnectEndMode = "default" | "add-node" | "zone-add-node";

export type SecondaryCancelPointer = {
  connectionActive: boolean;
  dragPointerId: number | null;
  eventPointerId: number;
  inAddNodeZone: boolean;
};

export function shouldCancelConnectOnSecondaryPointer({
  connectionActive,
  dragPointerId,
  eventPointerId,
  inAddNodeZone,
}: SecondaryCancelPointer): boolean {
  if (!connectionActive || !inAddNodeZone) return false;
  if (dragPointerId == null) return false;
  return eventPointerId !== dragPointerId;
}

export type SecondaryAddNodeCancelPointer = {
  connectionActive: boolean;
  dragPointerId: number | null;
  eventPointerId: number;
  mode: ConnectEndMode;
};

export function shouldCancelConnectionOnSecondaryPointer({
  connectionActive,
  dragPointerId,
  eventPointerId,
  mode,
}: SecondaryAddNodeCancelPointer): boolean {
  if (mode !== "add-node") return false;
  if (!connectionActive) return false;
  if (dragPointerId == null) return false;
  return eventPointerId !== dragPointerId;
}

export function shouldOpenAddNodeOnConnectEnd({
  hasTargetHandle,
  pointerOverNode,
  pointer,
  safePins,
  zoom,
}: ConnectEndDecision): boolean {
  if (hasTargetHandle || pointerOverNode) return false;
  const threshold = connectEndCancelPx(zoom);
  return !safePins.some((pin) => isNearSourcePin(pin, pointer, threshold));
}

export type ConnectEndAction = "add-node" | "break" | "none" | "connect";

function isNearSnapPin(decision: ConnectEndDecision): boolean {
  const threshold = connectEndSnapPx(decision.zoom);
  return (decision.snapPins ?? []).some((pin) =>
    isNearSourcePin(pin, decision.pointer, threshold),
  );
}

export function connectEndAction(
  decision: ConnectEndBreakDecision,
  mode: ConnectEndMode = "default",
): ConnectEndAction {
  if (decision.hasTargetHandle) return "none";
  if (mode === "add-node") {
    if (decision.pointerOverNode) return "none";
    return "add-node";
  }
  // Zone Add Node snap-connects onto a nearby compatible pin, then releases as the default mode does.
  if (mode === "zone-add-node" && isNearSnapPin(decision)) return "connect";
  if (shouldOpenAddNodeOnConnectEnd(decision)) return "add-node";
  if (shouldBreakPinConnectionsOnConnectEnd(decision)) return "break";
  return "none";
}

/**
 * The decision a connect drag from `source` would take if released at `pointer` (client coordinates), from the
 * mounted canvas under `root` at `zoom`: `located` holds the screen centres of the pins the dragged pin may connect
 * to. The release and a second pointer during the drag both read it, so they agree on where Add Node opens.
 */
export function connectEndDecisionAt(
  root: ParentNode,
  pointer: { x: number; y: number },
  source: { nodeId: string; pinId: string },
  hasTargetHandle: boolean,
  located: readonly SnapConnectPin[],
  zoom: number,
): ConnectEndBreakDecision {
  return {
    zoom,
    hasTargetHandle,
    pointerOverNode: isClientPointOverGraphNode(pointer, root),
    pointerOverSourceHandle: isClientPointOverHandle(pointer, source.nodeId, source.pinId, root),
    pointer,
    safePins: located.map((entry) => ({ x: entry.x, y: entry.y })),
    snapPins: located
      .filter((entry) => entry.nodeId !== source.nodeId)
      .map((entry) => ({ x: entry.x, y: entry.y })),
  };
}

export function shouldBreakPinConnectionsOnConnectEnd(
  decision: ConnectEndBreakDecision,
): boolean {
  if (decision.hasTargetHandle || decision.pointerOverSourceHandle) {
    return false;
  }
  if (shouldOpenAddNodeOnConnectEnd(decision)) return false;
  return true;
}

export function edgeTouchesPin(
  edge: PinEdgeRef,
  nodeId: string,
  pinId: string,
): boolean {
  return (
    (edge.source === nodeId && edge.sourceHandle === pinId) ||
    (edge.target === nodeId && edge.targetHandle === pinId)
  );
}

export function edgesTouchingNodes<T extends PinEdgeRef>(
  edges: readonly T[],
  nodeIds: ReadonlySet<string>,
): T[] {
  return edges.filter(
    (edge) => nodeIds.has(edge.source) || nodeIds.has(edge.target),
  );
}

export function nodePinLists(
  nodes: Array<{ id: string; data?: Record<string, unknown> }>,
): Array<{ id: string; pins?: SerializedPin[] }> {
  return nodes.map((node) => ({
    id: node.id,
    pins: hasSerializedPins(node.data) ? node.data.__pins : undefined,
  }));
}

export function screenPinsForSafeRefs(
  root: ParentNode,
  refs: SafeConnectPinRef[],
): SnapConnectPin[] {
  // One pass over the mounted handles; this runs on every rubber-band move.
  const handles = new Map<string, Element>();
  for (const entry of root.querySelectorAll(".react-flow__handle")) {
    const key = `${entry.getAttribute("data-nodeid")}\u0000${entry.getAttribute("data-handleid")}`;
    if (!handles.has(key)) handles.set(key, entry);
  }
  const pins: SnapConnectPin[] = [];
  for (const ref of refs) {
    const handle = handles.get(`${ref.nodeId}\u0000${ref.pinId}`);
    if (!handle) continue;
    const rect = handle.getBoundingClientRect();
    pins.push({
      nodeId: ref.nodeId,
      pinId: ref.pinId,
      x: rect.left + rect.width / 2,
      y: rect.top + rect.height / 2,
    });
  }
  return pins;
}

export function screenCentersForSafePins(
  root: ParentNode,
  refs: SafeConnectPinRef[],
): Array<{ x: number; y: number }> {
  return screenPinsForSafeRefs(root, refs).map((pin) => ({
    x: pin.x,
    y: pin.y,
  }));
}

export function isClientPointOverGraphNode(
  pointer: { x: number; y: number },
  root: ParentNode = document,
): boolean {
  const nodes = Array.from(root.querySelectorAll(".react-flow__node"));
  for (const node of nodes) {
    const rect = node.getBoundingClientRect();
    if (
      pointer.x >= rect.left &&
      pointer.x <= rect.right &&
      pointer.y >= rect.top &&
      pointer.y <= rect.bottom
    ) {
      return true;
    }
  }
  return false;
}

/** The id of the topmost graph node under a client point, or null. */
export function graphNodeIdAtClientPoint(
  pointer: { x: number; y: number },
  root: ParentNode = document,
): string | null {
  const nodes = Array.from(root.querySelectorAll(".react-flow__node"));
  // Later nodes paint over earlier ones.
  for (const node of nodes.reverse()) {
    const rect = node.getBoundingClientRect();
    if (
      pointer.x >= rect.left &&
      pointer.x <= rect.right &&
      pointer.y >= rect.top &&
      pointer.y <= rect.bottom
    ) {
      return node.getAttribute("data-id");
    }
  }
  return null;
}

export function isClientPointOverHandle(
  pointer: { x: number; y: number },
  nodeId: string,
  pinId: string,
  root: ParentNode = document,
): boolean {
  const handles = Array.from(root.querySelectorAll(".react-flow__handle"));
  const handle = handles.find(
    (entry) =>
      entry.getAttribute("data-nodeid") === nodeId &&
      entry.getAttribute("data-handleid") === pinId,
  );
  if (!handle) return false;
  const rect = handle.getBoundingClientRect();
  return (
    pointer.x >= rect.left &&
    pointer.x <= rect.right &&
    pointer.y >= rect.top &&
    pointer.y <= rect.bottom
  );
}

export function containerPointerToClient(
  pointer: { x: number; y: number },
  container: Element,
): { x: number; y: number } {
  const rect = container.getBoundingClientRect();
  return { x: rect.left + pointer.x, y: rect.top + pointer.y };
}
