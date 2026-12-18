import {
  defaultTimelineValue,
  overlayActorVisibility,
  overlayVisibilityDrawn,
  parseOverlayVisualStyle,
  quaternionToEulerDegrees,
  supportsOverlayOpacity,
  timelineValueTypeFor,
  type GraphClassMember,
  type SerializedActor,
  type SerializedComponent,
  type SerializedGraph,
  type TimelinePropertyTrack,
  type TimelineValueType,
} from "@haptic/core";
import { humanizePropertyLabel, walkAncestry } from "@haptic/editor-kit";
import { engineScriptApiFor, isTimelineAnimatableComponentProperty } from "@haptic/object-model";
import { defaultComponentAuthoringProperties } from "@haptic/runtime/component-authoring";
import { componentTypeLabel } from "../panels/add-component-catalog";
import { componentPropertyRows, type ComponentPropertyContext } from "./component-property-rows";

/**
 * What Add Track offers for one actor: its transform and visibility, its
 * Class variables, and the properties of its components that Play applies
 * live (`isTimelineAnimatableComponentProperty`).
 */

export type TimelineTrackTarget = TimelinePropertyTrack["target"];

export interface TimelinePropertyEntry {
  target: TimelineTrackTarget;
  valueType: TimelineValueType;
  /** The type Add Track names: `enum` for a text property the Inspector edits as a choice list, else `valueType`. */
  displayType: string;
  label: string;
}

export interface TimelinePropertyGroup {
  /** `actor`, `variables`, or `component:<id>`. */
  id: string;
  kind: "actor" | "variables" | "component";
  label: string;
  componentClassId?: string;
  entries: TimelinePropertyEntry[];
}

export interface TimelinePropertyContext {
  /** Class graphs by class id, for Class variables (inherited ones included). */
  graphs: Readonly<Record<string, SerializedGraph>>;
  parentOf: (classId: string) => string | null | undefined;
  /** The actor Class's name, for the Class variables heading. */
  classLabel?: string;
}

/** One key per target, used to tell which properties already have a track. */
export function timelineTargetKey(target: TimelineTrackTarget): string {
  return `${target.kind}:${target.componentId ?? ""}:${target.property}`;
}

const ACTOR_ENTRIES: readonly TimelinePropertyEntry[] = [
  { target: { kind: "transform", property: "location" }, valueType: "vec3", displayType: "vec3", label: "Location" },
  { target: { kind: "transform", property: "rotation" }, valueType: "rotator", displayType: "rotator", label: "Rotation" },
  { target: { kind: "transform", property: "scale" }, valueType: "vec3", displayType: "vec3", label: "Scale" },
  { target: { kind: "visible", property: "visible" }, valueType: "bool", displayType: "bool", label: "Visible" },
];

/** A Class variable as a track names it: its member id, else (an engine variable) its name. */
export function timelineVariableKey(member: Pick<GraphClassMember, "id" | "name" | "propertyKey">): string {
  return member.propertyKey || !member.id ? member.name : member.id;
}

function classVariables(classId: string, context: TimelinePropertyContext) {
  const seen = new Set<string>();
  const variables: Array<{ key: string; name: string; valueType: TimelineValueType; defaultValue: unknown }> = [];
  // Nearest class first, so a child's Class Default would win over an ancestor's declaration.
  for (const id of walkAncestry(classId, context.parentOf)) {
    for (const member of context.graphs[id]?.members ?? []) {
      const key = timelineVariableKey(member);
      if (member.kind !== "variable" || member.functionId || seen.has(key)) continue;
      if ((member.container ?? "single") !== "single") continue;
      const valueType = timelineValueTypeFor(member.typeId);
      if (!valueType) continue;
      seen.add(key);
      variables.push({ key, name: member.name, valueType, defaultValue: member.defaultValue });
    }
  }
  return variables;
}

/** The Class variable (of any type) a variable track names, nearest Class first; undefined when it was deleted. */
export function timelineTrackVariable(classId: string, property: string, context: TimelinePropertyContext): GraphClassMember | undefined {
  for (const id of walkAncestry(classId, context.parentOf)) {
    const member = context.graphs[id]?.members?.find((entry) => entry.kind === "variable" && !entry.functionId && timelineVariableKey(entry) === property);
    if (member) return member;
  }
  return undefined;
}

/** The label a component shows in Add Track and the track list: its name, or its class. */
export function timelineComponentLabel(component: Pick<SerializedComponent, "classId" | "name">): string {
  return component.name?.trim() || componentTypeLabel(component.classId);
}

/** Only what the row builders need to tell a choice list apart; no asset or layer names. */
const CHOICE_ROWS_CONTEXT: ComponentPropertyContext = {
  sortingLayers: [], collisionLayers: [], assetLabel: () => undefined, physicsWorld: "3d", onPickAsset: () => {},
};

/** The component's properties its Inspector rows edit as a choice list (an enum row whose id ends with the key). */
function inspectorChoiceProperties(actorId: string, component: SerializedComponent): Set<string> {
  const prefix = `${actorId}-${component.id}-`;
  return new Set(componentPropertyRows(actorId, component, () => {}, CHOICE_ROWS_CONTEXT)
    .filter((row) => row.kind === "enum" && row.id.startsWith(prefix))
    .map((row) => row.id.slice(prefix.length)));
}

export function timelinePropertyGroups(actor: SerializedActor, context: TimelinePropertyContext): TimelinePropertyGroup[] {
  const groups: TimelinePropertyGroup[] = [{ id: "actor", kind: "actor", label: "Actor", entries: [...ACTOR_ENTRIES] }];
  const variables = classVariables(actor.classId, context);
  if (variables.length > 0) {
    groups.push({
      id: "variables",
      kind: "variables",
      label: `${context.classLabel ?? humanizePropertyLabel(actor.classId)} (Class Variables)`,
      entries: variables.map((variable) => ({
        target: { kind: "variable", property: variable.key },
        valueType: variable.valueType,
        displayType: variable.valueType,
        label: humanizePropertyLabel(variable.name),
      })),
    });
  }
  for (const component of actor.components) {
    const choices = inspectorChoiceProperties(actor.id, component);
    const entries = (engineScriptApiFor(component.classId)?.variables ?? [])
      .filter((variable) => isTimelineAnimatableComponentProperty(component.classId, variable))
      .map((variable): TimelinePropertyEntry => {
        const valueType = timelineValueTypeFor(variable.typeId)!;
        return {
          target: { kind: "component", componentId: component.id, property: variable.propertyKey },
          valueType,
          displayType: valueType === "string" && choices.has(variable.propertyKey) ? "enum" : valueType,
          label: variable.name,
        };
      });
    if (entries.length === 0) continue;
    groups.push({
      id: `component:${component.id}`,
      kind: "component",
      label: `${timelineComponentLabel(component)} (${componentTypeLabel(component.classId)} Component)`,
      componentClassId: component.classId,
      entries,
    });
  }
  return groups;
}

/**
 * Why a track cannot animate: `missing_target` when its actor or component
 * no longer exists (Play skips it), `property_unavailable` when the property
 * can no longer be animated or its type changed.
 */
export type TimelineTrackProblem = "missing_target" | "property_unavailable";

export function timelineTrackProblem(
  actor: SerializedActor | undefined,
  track: { target: TimelineTrackTarget; valueType: TimelineValueType },
  entries: ReadonlyMap<string, TimelinePropertyEntry>,
): TimelineTrackProblem | undefined {
  if (!actor) return "missing_target";
  if (track.target.kind === "component" && !actor.components.some((component) => component.id === track.target.componentId)) return "missing_target";
  const entry = entries.get(timelineTargetKey(track.target));
  return !entry || entry.valueType !== track.valueType ? "property_unavailable" : undefined;
}

/** What a track's problem means, for its row's tooltip. */
export function timelineTrackProblemText(problem: TimelineTrackProblem): string {
  return problem === "missing_target"
    ? "Its actor or component no longer exists. Play skips it."
    : "Its property can no longer be animated, or its type changed.";
}

/** Every property an actor's tracks can target, by `timelineTargetKey`. */
export function timelinePropertyEntries(actor: SerializedActor | undefined, context: TimelinePropertyContext): Map<string, TimelinePropertyEntry> {
  const entries = new Map<string, TimelinePropertyEntry>();
  if (!actor) return entries;
  for (const group of timelinePropertyGroups(actor, context)) for (const entry of group.entries) entries.set(timelineTargetKey(entry.target), entry);
  return entries;
}

const num = (value: unknown, fallback = 0) => (typeof value === "number" && Number.isFinite(value) ? value : fallback);

/** A stored value (array or script object) as a key value of `valueType`. */
export function timelineKeyValue(valueType: TimelineValueType, stored: unknown): unknown {
  if (stored === undefined) return defaultTimelineValue(valueType);
  const list = Array.isArray(stored) ? stored : null;
  const object = stored && typeof stored === "object" && !list ? (stored as Record<string, unknown>) : null;
  const pick = (index: number, name: string, fallback = 0) => num(list ? list[index] : object?.[name], fallback);
  switch (valueType) {
    case "float": return num(stored);
    case "int": return Math.round(num(stored));
    case "bool": return stored === true;
    case "vec2": return { x: pick(0, "x"), y: pick(1, "y") };
    case "vec3": return { x: pick(0, "x"), y: pick(1, "y"), z: pick(2, "z") };
    case "rotator": return { pitch: pick(0, "pitch"), yaw: pick(1, "yaw"), roll: pick(2, "roll") };
    case "color": return { x: pick(0, "x"), y: pick(1, "y"), z: pick(2, "z"), w: pick(3, "w", 1) };
    case "asset": return typeof stored === "string" ? stored : null;
    default: return typeof stored === "string" ? stored : String(stored ?? "");
  }
}

/**
 * The value a target has in the document (not in a clip), as a key value: what
 * a new key records when the track has no keys to evaluate.
 */
export function authoredTimelineValue(
  actor: SerializedActor,
  target: TimelineTrackTarget,
  valueType: TimelineValueType,
  context: TimelinePropertyContext,
): unknown {
  switch (target.kind) {
    case "transform": {
      const { position, rotation, scale } = actor.transform;
      if (target.property === "rotation") {
        const [pitch, yaw, roll] = quaternionToEulerDegrees(rotation);
        return { pitch, yaw, roll };
      }
      return timelineKeyValue("vec3", target.property === "scale" ? scale : position);
    }
    case "visible":
      // A Scene Layer actor's Visible track reads its Visibility: drawn or not.
      return actor.visible !== false && overlayVisibilityDrawn(overlayActorVisibility(actor));
    case "variable": {
      const stored = actor.variables?.[target.property];
      if (stored !== undefined) return timelineKeyValue(valueType, stored);
      const variable = classVariables(actor.classId, context).find((entry) => entry.key === target.property);
      return timelineKeyValue(valueType, variable?.defaultValue);
    }
    case "component": {
      const component = actor.components.find((entry) => entry.id === target.componentId);
      if (!component) return defaultTimelineValue(valueType);
      const defaults = {
        ...(supportsOverlayOpacity(component.classId) ? parseOverlayVisualStyle({}) : {}),
        ...defaultComponentAuthoringProperties(component.classId),
      } as Record<string, unknown>;
      const stored = component.properties[target.property] ?? defaults[target.property];
      return timelineKeyValue(valueType, stored);
    }
  }
}
