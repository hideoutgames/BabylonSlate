import {
  COLLIDER_RANGES,
  COLLISION_2D_BLOCKS,
  COLLISION_2D_BLOCKS_LABELS,
  parseCollision2DBlocks,
  holdToRange,
  parseRagdollProperties,
  RAGDOLL_RANGES,
  RIGID_BODY_RANGES,
  UNITS_PER_METRE,
  type SerializedComponent,
  type ValueRange,
} from "@haptic/core";
import { humanizePropertyLabel, type PropertyRow } from "@haptic/editor-kit";
import {
  COLLIDER_AFFECTS_NAVIGATION,
  parseColliderAffectsNavigation,
  parseColliderProperties,
  type AuthoredColliderShape,
  type ColliderAffectsNavigation,
} from "@haptic/physics";

const AFFECTS_NAVIGATION_LABELS: Readonly<Record<ColliderAffectsNavigation, string>> = { auto: "Auto", always: "Always", never: "Never" };
import { collisionRows } from "./collision-property-rows";
import {
  FINE_LENGTH_ROW,
  WORLD_LENGTH_ROW,
  asNumber,
  genericRows,
  guidValue,
  rowId,
  sliderRow,
  updateProperties,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "./component-property-row-helpers";
import { fittedColliderShape } from "./fitted-collider";

const MOTION_TYPES = ["static", "kinematic", "dynamic"] as const;
const SHAPE_KINDS_3D = ["box", "sphere", "capsule", "cylinder"] as const;
const SHAPE_KINDS_2D = ["box2d", "circle", "capsule2d", "sprite"] as const;
const SHAPE_KIND_LABELS: Readonly<Record<string, string>> = { sprite: "Sprite Collision" };
const ONLY_2D_KINDS = new Set(["box2d", "circle", "capsule2d", "polygon", "chain", "sprite"]);
const ONLY_3D_KINDS = new Set(["sphere", "capsule", "cylinder", "convex", "mesh"]);
const POINT_CLOUD_KINDS = new Set(["convex", "mesh", "polygon", "chain"]);
/** Physics rejects zero-sized primitives; sizes are unsigned. */
const MIN_COLLIDER_EXTENT = 0.001;
const colliderExtent = (value: number) =>
  Math.max(MIN_COLLIDER_EXTENT, Math.abs(value));

/** Half a metre in world units: a fallback shape's size when no sibling to fit it to. */
const HALF = 0.5 * UNITS_PER_METRE;
const QUARTER = 0.25 * UNITS_PER_METRE;

/** Authored rows keep object-per-vertex mesh data; physics packs it when parsing. */
function defaultShape(kind: string):
  | Exclude<AuthoredColliderShape, { kind: "mesh" }>
  | { kind: "mesh"; vertices: never[]; indices: never[] } {
  switch (kind) {
    case "sprite":
      return { kind: "sprite" };
    case "sphere":
      return { kind: "sphere", radius: HALF };
    case "capsule":
      return { kind: "capsule", radius: QUARTER, halfHeight: HALF };
    case "cylinder":
      return { kind: "cylinder", radius: HALF, height: 2 * HALF };
    case "box2d":
      return { kind: "box2d", halfExtents: { x: HALF, y: HALF } };
    case "circle":
      return { kind: "circle", radius: HALF };
    case "capsule2d":
      return { kind: "capsule2d", radius: QUARTER, halfHeight: HALF };
    case "convex":
      return { kind: "convex", points: [] };
    case "mesh":
      return { kind: "mesh", vertices: [], indices: [] };
    case "polygon":
      return { kind: "polygon", points: [] };
    case "chain":
      return { kind: "chain", points: [] };
    case "box":
    default:
      return { kind: "box", halfExtents: { x: HALF, y: HALF, z: HALF } };
  }
}

/** The world whose colliders have this stored shape: `physicsWorld`'s, unless only the other world's have its kind. */
function shapeWorld(shape: unknown, physicsWorld: "3d" | "2d"): "3d" | "2d" {
  const kind = String((shape as { kind?: unknown } | null | undefined)?.kind);
  if (physicsWorld === "3d") return ONLY_2D_KINDS.has(kind) ? "2d" : "3d";
  return ONLY_3D_KINDS.has(kind) ? "3d" : "2d";
}

function colliderShapeRows(
  actorId: string,
  component: SerializedComponent,
  update: (property: string, value: unknown) => void,
  physicsWorld: "3d" | "2d",
  siblings: readonly SerializedComponent[],
): PropertyRow[] {
  // A collider made for the other world still shows, with its own shape's rows, so it can be changed.
  const parsed = parseColliderProperties(component.properties, shapeWorld(component.properties.shape, physicsWorld), { validation: "authoring" });
  const shape = parsed.shape;
  const kinds: string[] =
    physicsWorld === "2d" ? [...SHAPE_KINDS_2D] : [...SHAPE_KINDS_3D];
  if (!kinds.includes(shape.kind)) {
    kinds.push(shape.kind);
  }
  const rows: PropertyRow[] = [
    {
      kind: "enum",
      id: rowId(actorId, component.id, "shape-kind"),
      label: "Shape Kind",
      value: shape.kind,
      defaultValue: parseColliderProperties({}, physicsWorld).shape.kind,
      options: kinds.map((kind) => ({ value: kind, label: SHAPE_KIND_LABELS[kind] ?? humanizePropertyLabel(kind) })),
      onChange: (next) =>
        update("shape", next === "sprite" ? defaultShape(next) : fittedColliderShape(next, siblings, component.parentId) ?? defaultShape(next)),
    },
  ];
  if (shape.kind === "sprite") {
    const hasSprite = siblings.some((sibling) => sibling.classId === "SpriteComponent" && guidValue(sibling.properties.assetGuid) !== null);
    if (!hasSprite) rows[0] = { ...rows[0]!, error: "Needs a Sprite component with a Sprite on this actor." };
  }
  // Sprite Collision shapes carry their own Blocks; every other 2D shape takes the Collider's.
  if (physicsWorld === "2d" && shape.kind !== "sprite") {
    rows.push({
      kind: "enum",
      id: rowId(actorId, component.id, "blocks"),
      label: "Blocks",
      value: parsed.blocks,
      defaultValue: "physicsAndLight",
      options: COLLISION_2D_BLOCKS.map((value) => ({ value, label: COLLISION_2D_BLOCKS_LABELS[value] })),
      onChange: (next) => update("blocks", parseCollision2DBlocks(next)),
    });
  }
  rows.push({
    kind: "enum",
    id: rowId(actorId, component.id, "affectsNavigation"),
    label: "Affects Navigation",
    // On a Ground NavMesh, Auto and Never both leave the bake to Mesh geometry, so the 3D tooltip says what Auto does.
    description: physicsWorld === "2d"
      ? "Auto: only colliders that stay in place (no dynamic or kinematic body, no Movement, no Nav Agent) wall a 2D NavMesh and take Drop."
      : "Auto: a Ground NavMesh takes only Mesh geometry; a 2D one takes colliders that stay in place as walls.",
    value: parsed.affectsNavigation,
    defaultValue: "auto",
    options: COLLIDER_AFFECTS_NAVIGATION.map((value) => ({ value, label: AFFECTS_NAVIGATION_LABELS[value] })),
    onChange: (next) => update("affectsNavigation", parseColliderAffectsNavigation(next)),
  });

  if (shape.kind === "box") {
    rows.push({
      kind: "vector3",
      id: rowId(actorId, component.id, "shape-half-extents"),
      label: "Half Extents",
      ...WORLD_LENGTH_ROW,
      value: [shape.halfExtents.x, shape.halfExtents.y, shape.halfExtents.z],
      defaultValue: [HALF, HALF, HALF],
      onChange: (value) =>
        update("shape", {
          kind: "box",
          halfExtents: {
            x: colliderExtent(value[0]),
            y: colliderExtent(value[1]),
            z: colliderExtent(value[2]),
          },
        }),
    });
  } else if (shape.kind === "box2d") {
    rows.push({
      kind: "vector3",
      id: rowId(actorId, component.id, "shape-half-extents"),
      label: "Half Extents",
      ...WORLD_LENGTH_ROW,
      value: [shape.halfExtents.x, shape.halfExtents.y, 0],
      defaultValue: [HALF, HALF, 0],
      axes: ["X", "Y"],
      onChange: (value) =>
        update("shape", {
          kind: "box2d",
          halfExtents: { x: colliderExtent(value[0]), y: colliderExtent(value[1]) },
        }),
    });
  } else if (shape.kind === "sphere" || shape.kind === "circle") {
    rows.push({
      kind: "number",
      id: rowId(actorId, component.id, "shape-radius"),
      label: "Radius",
      ...WORLD_LENGTH_ROW,
      value: shape.radius,
      min: MIN_COLLIDER_EXTENT,
      onChange: (radius) => update("shape", { ...shape, radius }),
    });
  } else if (shape.kind === "capsule" || shape.kind === "capsule2d") {
    rows.push(
      {
        kind: "number",
        id: rowId(actorId, component.id, "shape-radius"),
        label: "Radius",
        ...WORLD_LENGTH_ROW,
        value: shape.radius,
        min: MIN_COLLIDER_EXTENT,
        onChange: (radius) => update("shape", { ...shape, radius }),
      },
      {
        kind: "number",
        id: rowId(actorId, component.id, "shape-half-height"),
        label: "Half Height",
        ...WORLD_LENGTH_ROW,
        value: shape.halfHeight,
        min: 0,
        onChange: (halfHeight) => update("shape", { ...shape, halfHeight }),
      },
    );
  } else if (shape.kind === "cylinder") {
    rows.push(
      {
        kind: "number",
        id: rowId(actorId, component.id, "shape-radius"),
        label: "Radius",
        ...WORLD_LENGTH_ROW,
        value: shape.radius,
        min: MIN_COLLIDER_EXTENT,
        onChange: (radius) => update("shape", { ...shape, radius }),
      },
      {
        kind: "number",
        id: rowId(actorId, component.id, "shape-height"),
        label: "Height",
        ...WORLD_LENGTH_ROW,
        value: shape.height,
        min: MIN_COLLIDER_EXTENT,
        onChange: (height) => update("shape", { ...shape, height }),
      },
    );
  } else if (!POINT_CLOUD_KINDS.has(shape.kind)) {
    // Unknown primitive — no extra numeric fields.
  }

  return rows;
}

export function ragdollPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const parsed = parseRagdollProperties(component.properties);
  const defaults = parseRagdollProperties({});
  const number = (property: keyof typeof RAGDOLL_RANGES, label: string, description?: string): PropertyRow => {
    const { min, max }: ValueRange = RAGDOLL_RANGES[property];
    return {
      kind: "number", id: rowId(actorId, component.id, property), label,
      value: parsed[property], defaultValue: defaults[property], min, max, description,
      onChange: (value) => update(property, holdToRange(value, RAGDOLL_RANGES[property])),
    };
  };
  return [
    {
      kind: "boolean", id: rowId(actorId, component.id, "enabled"), label: "Enabled",
      value: parsed.enabled, defaultValue: false,
      disabled: context.physicsWorld !== "3d",
      description: context.physicsWorld === "3d"
        ? "Requires a Model with a skeleton. Enabling captures its current animation pose for physics; disabling resumes animation."
        : undefined,
      status: context.physicsWorld === "3d" ? undefined : "Ragdoll requires a 3D physics scene.",
      onChange: (value) => update("enabled", value),
    },
    number("totalMass", "Total Mass", "Mass shared across the selected bones, in kilograms."),
    { ...number("radius", "Bone Radius", "Collision radius of each bone."), ...FINE_LENGTH_ROW },
    { ...number("angularLimit", "Angular Limit", "Maximum rotation from the captured pose."), unit: "deg" },
    number("linearDamping", "Linear Damping"),
    number("angularDamping", "Angular Damping"),
    number("friction", "Friction"),
    number("restitution", "Restitution"),
    ...collisionRows(actorId, component, update, context),
  ];
}

/** Lock Position and Lock Rotation, X/Y/Z toggles each; in 2D, Lock Position X/Y and one Lock Rotation (about Z). */
function axisLockRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  physicsWorld: "3d" | "2d",
): PropertyRow[] {
  const flag = (key: string) => component.properties[key] === true;
  const mask = (prefix: string, axes: readonly string[]) =>
    axes.reduce((value, axis, bit) => (flag(`${prefix}${axis}`) ? value | (1 << bit) : value), 0);
  const write = (prefix: string, axes: readonly string[], value: number) =>
    updateProperties(update, axes.flatMap((axis, bit) => {
      const on = (value & (1 << bit)) !== 0;
      return on !== flag(`${prefix}${axis}`) ? [[`${prefix}${axis}`, on] as const] : [];
    }));
  const positionAxes = physicsWorld === "2d" ? ["X", "Y"] : ["X", "Y", "Z"];
  const rows: PropertyRow[] = [{
    kind: "flags",
    id: rowId(actorId, component.id, "lockPosition"),
    label: "Lock Position",
    value: mask("lockPosition", positionAxes),
    defaultValue: 0,
    bitCount: positionAxes.length,
    labels: positionAxes,
    onChange: (value) => write("lockPosition", positionAxes, value),
  }];
  rows.push(physicsWorld === "2d"
    ? {
      kind: "boolean",
      id: rowId(actorId, component.id, "lockRotationZ"),
      label: "Lock Rotation",
      value: flag("lockRotationZ"),
      defaultValue: false,
      onChange: (value) => update("lockRotationZ", value),
    }
    : {
      kind: "flags",
      id: rowId(actorId, component.id, "lockRotation"),
      label: "Lock Rotation",
      value: mask("lockRotation", ["X", "Y", "Z"]),
      defaultValue: 0,
      bitCount: 3,
      labels: ["X", "Y", "Z"],
      onChange: (value) => write("lockRotation", ["X", "Y", "Z"], value),
    });
  return rows;
}

const AXIS_LOCK_PROPERTIES = ["lockPositionX", "lockPositionY", "lockPositionZ", "lockRotationX", "lockRotationY", "lockRotationZ"];

export function rigidBodyPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const motionType =
    component.properties.motionType === "static" ||
    component.properties.motionType === "kinematic" ||
    component.properties.motionType === "dynamic"
      ? component.properties.motionType
      : "dynamic";
  const motionRow: PropertyRow = {
    kind: "enum",
    id: rowId(actorId, component.id, "motionType"),
    label: "Motion Type",
    value: motionType,
    options: MOTION_TYPES.map((type) => ({ value: type, label: type })),
    onChange: (next) => update("motionType", next),
  };
  const skip = new Set([
    "motionType",
    "mass",
    "gravityScale",
    "linearDamping",
    "angularDamping",
    ...AXIS_LOCK_PROPERTIES,
  ]);
  // A static body never moves, so mass, gravity, damping and locks do nothing.
  if (motionType === "static") {
    return [motionRow, ...genericRows(actorId, component, update, skip)];
  }
  return [
    motionRow,
    {
      kind: "number",
      id: rowId(actorId, component.id, "mass"),
      label: "Mass",
      value: asNumber(component.properties.mass, 1),
      // Physics needs a positive mass; zero or negative would vanish (NaN).
      min: RIGID_BODY_RANGES.mass.min,
      onChange: (next) => update("mass", holdToRange(next, RIGID_BODY_RANGES.mass)),
    },
    sliderRow(
      actorId,
      component.id,
      "gravityScale",
      "Gravity Scale",
      asNumber(component.properties.gravityScale, 1),
      0,
      10,
      update,
    ),
    sliderRow(
      actorId,
      component.id,
      "linearDamping",
      "Linear Damping",
      asNumber(component.properties.linearDamping, 0),
      RIGID_BODY_RANGES.linearDamping.min,
      10,
      update,
    ),
    sliderRow(
      actorId,
      component.id,
      "angularDamping",
      "Angular Damping",
      asNumber(component.properties.angularDamping, 0),
      RIGID_BODY_RANGES.angularDamping.min,
      10,
      update,
    ),
    // Only a Dynamic body moves under forces, so a Kinematic one hides the locks.
    ...(motionType === "dynamic" ? axisLockRows(actorId, component, update, context.physicsWorld) : []),
    ...genericRows(actorId, component, update, skip),
  ];
}

export function colliderPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: ComponentPropertyUpdate,
  context: ComponentPropertyContext,
): PropertyRow[] {
  return [
    ...colliderShapeRows(
      actorId,
      component,
      update,
      context.physicsWorld,
      context.actorComponents?.(actorId) ?? [],
    ),
    sliderRow(
      actorId,
      component.id,
      "friction",
      "Friction",
      asNumber(component.properties.friction, 0.5),
      COLLIDER_RANGES.friction.min,
      1,
      update,
    ),
    sliderRow(
      actorId,
      component.id,
      "restitution",
      "Restitution",
      asNumber(component.properties.restitution, 0),
      COLLIDER_RANGES.restitution.min,
      1,
      update,
    ),
    ...collisionRows(actorId, component, update, context),
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "isTrigger"),
      label: "Is Trigger",
      value: component.properties.isTrigger === true,
      defaultValue: false,
      onChange: (next) => update("isTrigger", next),
    },
    {
      kind: "boolean",
      id: rowId(actorId, component.id, "renderInGame"),
      label: "Render in Game",
      value: component.properties.renderInGame === true,
      defaultValue: false,
      onChange: (next) => update("renderInGame", next),
    },
    ...genericRows(
      actorId,
      component,
      update,
      new Set([
        "shape",
        "friction",
        "restitution",
        "collisionPreset",
        "layer",
        "mask",
        "overlapMask",
        "isTrigger",
        "renderInGame",
        "blocks",
        "affectsNavigation",
      ]),
    ),
  ];
}
