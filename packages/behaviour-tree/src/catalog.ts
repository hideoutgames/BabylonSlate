import { lowercaseShortPrepositions, UNITS_PER_METRE } from "@haptic/core";
import { builtinClassId } from "./builtins";
import type { PinType } from "@haptic/scripting";
import type { BtNodeKind } from "./types";

export type BtCatalogKind = BtNodeKind | "decorator" | "service";

export type BtCatalogEntry = {
  classId: string;
  title: string;
  category: "Composites" | "Tasks" | "Decorators" | "Services";
  kind: BtCatalogKind;
};

export type BtPropertyFieldKind =
  | "number"
  | "text"
  | "enum"
  | "blackboardKey"
  | "boolean"
  | "vector3"
  | "asset";

export type BtPropertyField = {
  id: string;
  label: string;
  kind: BtPropertyFieldKind;
  key: string;
  options?: Array<{ value: string; label: string }>;
  min?: number;
  max?: number;
  assetType?: string;
  blackboardKeyKinds?: readonly PinType["kind"][];
};

const BT_COMPARE_OPS: Array<{ value: string; label: string }> = [
  { value: "eq", label: "Equal" },
  { value: "neq", label: "Not Equal" },
  { value: "gt", label: "Greater" },
  { value: "gte", label: "Greater or Equal" },
  { value: "lt", label: "Less" },
  { value: "lte", label: "Less or Equal" },
];

const TITLES: Record<string, string> = {
  "bt.composite.selector": "Selector",
  "bt.composite.sequence": "Sequence",
  "bt.composite.parallel": "Parallel",
  "bt.task.succeed": "Succeed",
  "bt.task.fail": "Fail",
  "bt.task.wait": "Wait",
  "bt.task.setBlackboard": "Set Blackboard",
  "bt.task.moveTo": "Move to",
  "bt.task.moveToBlackboardKey": "Move to Blackboard Key",
  "bt.task.rotateToFace": "Rotate to Face",
  "bt.task.playAnimation": "Play Animation",
  "bt.task.playSound": "Play Sound",
  "bt.decorator.blackboardIsSet": "Blackboard Is Set",
  "bt.decorator.compareBlackboardValue": "Compare Blackboard Value",
  "bt.decorator.loop": "Loop",
  "bt.decorator.cooldown": "Cooldown",
  "bt.decorator.timeLimit": "Time Limit",
  "bt.service.setBlackboard": "Set Blackboard",
};

function titleCaseSegment(raw: string): string {
  const stripped = raw.replace(
    /^(BTTask_|BTDecorator_|BTService_|BTComposite_)/i,
    "",
  );
  return lowercaseShortPrepositions(stripped
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .map((word) => {
      if (word.toLowerCase() === "ms") return "MS";
      return word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" "));
}

export function titleForBtClassId(classId: string): string {
  const canonical = builtinClassId(classId);
  if (TITLES[canonical]) return TITLES[canonical]!;
  const last = canonical.includes(".")
    ? canonical.slice(canonical.lastIndexOf(".") + 1)
    : canonical;
  return titleCaseSegment(last);
}

function entry(
  classId: string,
  category: BtCatalogEntry["category"],
  kind: BtCatalogKind,
): BtCatalogEntry {
  return { classId, title: titleForBtClassId(classId), category, kind };
}

export const BT_COMPOSITE_CATALOG: BtCatalogEntry[] = [
  entry("bt.composite.selector", "Composites", "selector"),
  entry("bt.composite.sequence", "Composites", "sequence"),
  entry("bt.composite.parallel", "Composites", "parallel"),
];

export const BT_TASK_CATALOG: BtCatalogEntry[] = [
  entry("bt.task.succeed", "Tasks", "task"),
  entry("bt.task.fail", "Tasks", "task"),
  entry("bt.task.wait", "Tasks", "task"),
  entry("bt.task.setBlackboard", "Tasks", "task"),
  entry("bt.task.moveTo", "Tasks", "task"),
  entry("bt.task.moveToBlackboardKey", "Tasks", "task"),
  entry("bt.task.rotateToFace", "Tasks", "task"),
  entry("bt.task.playAnimation", "Tasks", "task"),
  entry("bt.task.playSound", "Tasks", "task"),
];

export const BT_DECORATOR_CATALOG: BtCatalogEntry[] = [
  entry("bt.decorator.blackboardIsSet", "Decorators", "decorator"),
  entry("bt.decorator.compareBlackboardValue", "Decorators", "decorator"),
  entry("bt.decorator.loop", "Decorators", "decorator"),
  entry("bt.decorator.cooldown", "Decorators", "decorator"),
  entry("bt.decorator.timeLimit", "Decorators", "decorator"),
];

export const BT_SERVICE_CATALOG: BtCatalogEntry[] = [
  entry("bt.service.setBlackboard", "Services", "service"),
];

function field(
  id: string,
  label: string,
  kind: BtPropertyFieldKind,
  key: string,
  extra?: Partial<BtPropertyField>,
): BtPropertyField {
  return { id, label, kind, key, ...extra };
}

const EMPTY_FIELDS: readonly BtPropertyField[] = Object.freeze([]);
const DURATION_MS_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("durationMs", "Duration MS", "number", "durationMs", { min: 0 })),
]);
const SET_BLACKBOARD_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("key", "Key", "blackboardKey", "key")),
  Object.freeze(field("value", "Value", "text", "value")),
]);
const MOVE_TO_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("destination", "Destination", "vector3", "destination")),
  Object.freeze(field("acceptRadius", "Accept Radius", "number", "acceptRadius", { min: 0 })),
]);
const MOVE_TO_BLACKBOARD_KEY_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(
    field("key", "Blackboard Key", "blackboardKey", "key", {
      blackboardKeyKinds: ["vec2", "vec3", "objectRef"],
    }),
  ),
  Object.freeze(field("acceptRadius", "Accept Radius", "number", "acceptRadius", { min: 0 })),
]);
const ROTATE_TO_FACE_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("target", "Target", "vector3", "target")),
]);
const CLIP_KIND_OPTIONS = Object.freeze([
  Object.freeze({ value: "animation", label: "Animation" }),
  Object.freeze({ value: "sprite", label: "Sprite Animation" }),
]);
const PLAY_ANIMATION_FIELDS_ANIM: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("clipKind", "Clip Kind", "enum", "clipKind", { options: [...CLIP_KIND_OPTIONS] })),
  Object.freeze(field("clipAssetGuid", "Clip Asset", "asset", "clipAssetGuid", { assetType: "Animation" })),
]);
const PLAY_ANIMATION_FIELDS_SPRITE: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("clipKind", "Clip Kind", "enum", "clipKind", { options: [...CLIP_KIND_OPTIONS] })),
  Object.freeze(field("clipAssetGuid", "Clip Asset", "asset", "clipAssetGuid", { assetType: "SpriteAnimation" })),
]);
const PLAY_SOUND_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("audioAssetGuid", "Audio", "asset", "audioAssetGuid", { assetType: "Audio" })),
  Object.freeze(field("volume", "Volume", "number", "volume", { min: 0, max: 1 })),
]);
const BLACKBOARD_IS_SET_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("key", "Key", "blackboardKey", "key")),
]);
const COMPARE_BLACKBOARD_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("key", "Key", "blackboardKey", "key")),
  Object.freeze(field("op", "Op", "enum", "op", { options: BT_COMPARE_OPS })),
  Object.freeze(field("value", "Value", "text", "value")),
]);
const LOOP_FIELDS: readonly BtPropertyField[] = Object.freeze([
  Object.freeze(field("numLoops", "Num Loops", "number", "numLoops", { min: 0 })),
]);

const BLACKBOARD_VALUE_NODES: ReadonlySet<string> = new Set([
  "bt.task.setBlackboard", "bt.service.setBlackboard", "bt.decorator.compareBlackboardValue",
]);

/** Whether a decorator's condition can change, so an Abort Mode can act on it: a Loop's and a Time Limit's always pass. */
export function decoratorTakesAbortMode(classId: string): boolean {
  const canonical = builtinClassId(classId);
  return canonical !== "bt.decorator.loop" && canonical !== "bt.decorator.timeLimit";
}

/** Whether a built-in node's `value` is one of the type its Blackboard `key` has. */
export function holdsBlackboardValue(classId: string): boolean {
  return BLACKBOARD_VALUE_NODES.has(builtinClassId(classId));
}

export function propertyFieldsForClassId(
  classId: string,
  properties: Record<string, unknown> = {},
): readonly BtPropertyField[] {
  switch (builtinClassId(classId)) {
    case "bt.task.wait":
    case "bt.decorator.cooldown":
    case "bt.decorator.timeLimit":
      return DURATION_MS_FIELDS;
    case "bt.task.setBlackboard":
    case "bt.service.setBlackboard":
      return SET_BLACKBOARD_FIELDS;
    case "bt.task.moveTo":
      return MOVE_TO_FIELDS;
    case "bt.task.moveToBlackboardKey":
      return MOVE_TO_BLACKBOARD_KEY_FIELDS;
    case "bt.task.rotateToFace":
      return ROTATE_TO_FACE_FIELDS;
    case "bt.task.playAnimation":
      return properties.clipKind === "sprite" ? PLAY_ANIMATION_FIELDS_SPRITE : PLAY_ANIMATION_FIELDS_ANIM;
    case "bt.task.playSound":
      return PLAY_SOUND_FIELDS;
    case "bt.decorator.blackboardIsSet":
      return BLACKBOARD_IS_SET_FIELDS;
    case "bt.decorator.compareBlackboardValue":
      return COMPARE_BLACKBOARD_FIELDS;
    case "bt.decorator.loop":
      return LOOP_FIELDS;
    default:
      return EMPTY_FIELDS;
  }
}

export function defaultPropertiesForClassId(classId: string): Record<string, unknown> {
  switch (builtinClassId(classId)) {
    case "bt.task.wait":
      return { durationMs: 1000 };
    case "bt.decorator.cooldown":
    case "bt.decorator.timeLimit":
      return { durationMs: 1000 };
    case "bt.task.setBlackboard":
    case "bt.service.setBlackboard":
      return { key: "", value: true };
    case "bt.task.moveTo":
      return { destination: { x: 0, y: 0, z: 0 }, acceptRadius: 0.5 * UNITS_PER_METRE };
    case "bt.task.moveToBlackboardKey":
      return { key: "", acceptRadius: 0.5 * UNITS_PER_METRE };
    case "bt.task.rotateToFace":
      return { target: { x: 0, y: 0, z: 1 } };
    case "bt.task.playAnimation":
      return { clipKind: "animation", clipAssetGuid: "" };
    case "bt.task.playSound":
      return { audioAssetGuid: "", volume: 1 };
    case "bt.decorator.blackboardIsSet":
      return { key: "" };
    case "bt.decorator.compareBlackboardValue":
      return { key: "", op: "eq", value: "" };
    case "bt.decorator.loop":
      return { numLoops: 0 };
    default:
      return {};
  }
}

/**
 * A node's properties after its Class changes: the new Class's defaults, keeping each setting that both Classes have
 * under the same name and of the same kind (Accept Radius, Duration, a Key). An asset must be of the type the new
 * setting takes, and a Blackboard key of a type it takes (`keyKind`); a value set for a key goes with the key.
 */
export function propertiesForChangedClass(
  from: { classId: string; properties: Record<string, unknown> },
  classId: string,
  keyKind: (key: string) => PinType["kind"] | undefined,
): Record<string, unknown> {
  const next = defaultPropertiesForClassId(classId);
  const before = new Map(propertyFieldsForClassId(from.classId, from.properties).map((entry) => [entry.key, entry]));
  const kept = new Set<string>();
  const fields = propertyFieldsForClassId(classId, next);
  for (const target of fields) {
    const source = before.get(target.key);
    const value = from.properties[target.key];
    if (!source || value === undefined || source.kind !== target.kind || source.assetType !== target.assetType) continue;
    if (target.blackboardKeyKinds) {
      const kind = keyKind(String(value));
      if (!kind || !target.blackboardKeyKinds.includes(kind)) continue;
    }
    if (target.options && !target.options.some((option) => option.value === value)) continue;
    next[target.key] = value;
    kept.add(target.key);
  }
  if (holdsBlackboardValue(classId) && !kept.has("key")) next.value = defaultPropertiesForClassId(classId).value;
  return next;
}

export function kindForCatalogClassId(
  classId: string,
  parentOf?: (id: string) => string | null | undefined,
): BtNodeKind {
  let current: string | null | undefined = classId;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    const canonical = builtinClassId(current);
    if (canonical === "bt.composite.selector") return "selector";
    if (canonical === "bt.composite.sequence") return "sequence";
    if (canonical === "bt.composite.parallel") return "parallel";
    if (current === "BTComposite") return "sequence";
    current = parentOf?.(current) ?? null;
  }
  return "task";
}
