import {
  DEFAULT_MOVEMENT_PROPERTIES,
  holdToRange,
  MOVEMENT_RANGES,
  movementColliderCandidates,
  movementColliderComponent,
  parseMovementProperties,
  type SerializedComponent,
  type ValueRange,
} from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { prefabComponentLabel } from "../panels/add-component-catalog";
import { rowOptions } from "./component-property-row-helpers";
import type { ComponentPropertyContext } from "./component-property-rows";

/** Shared Movement controls for Scene Details and the Class/Prefab Inspector. */
export function movementPropertyRows(
  actorId: string,
  component: SerializedComponent,
  update: (property: string, value: unknown) => void,
  context: ComponentPropertyContext,
): PropertyRow[] {
  const properties = parseMovementProperties(component.properties);
  const defaults = DEFAULT_MOVEMENT_PROPERTIES;
  const id = (key: string) => `${actorId}-${component.id}-${key}`;
  const lengthRow = (row: PropertyRow): PropertyRow => (row.kind === "number" ? { ...row, sensitivity: 1 } : row);
  const number = (key: keyof typeof MOVEMENT_RANGES, label: string, description?: string, unit?: string, limits: ValueRange = {}): PropertyRow => {
    const range: ValueRange = { ...MOVEMENT_RANGES[key], ...limits };
    return {
      kind: "number", id: id(key), label, value: properties[key], defaultValue: defaults[key],
      min: range.min, max: range.max, unit, description, sensitivity: 0.01,
      onChange: (value) => update(key, holdToRange(value, range)),
    };
  };
  // The capsule Colliders beside this Movement; several with one label are told apart by their order.
  const capsules = movementColliderCandidates(context.actorComponents?.(actorId) ?? []);
  const collider = movementColliderComponent(capsules, properties.colliderComponentId);
  const labels = capsules.map((entry) => prefabComponentLabel(entry));
  const colliderOptions = [
    { value: "", label: "None" },
    ...capsules.map((entry, index) => ({
      value: entry.id,
      label: labels.indexOf(labels[index]!) === labels.lastIndexOf(labels[index]!)
        ? labels[index]! : `${labels[index]} ${labels.slice(0, index + 1).filter((label) => label === labels[index]).length}`,
    })),
    ...(properties.colliderComponentId && !collider ? [{ value: properties.colliderComponentId, label: "Missing Collider" }] : []),
  ];
  return [
    {
      kind: "boolean", id: id("enabled"), label: "Enabled", value: properties.enabled, defaultValue: defaults.enabled,
      description: "Connect a 2D Input Axis Held pin through Convert Input to Set Movement Input, and send zero on Released. Connect Input Action Started to Jump. Turning this off stops movement but keeps the capsule.",
      onChange: (value) => update("enabled", value),
    },
    lengthRow(number("maxSpeed", "Max Speed", "Maximum speed from movement input.")),
    lengthRow(number("acceleration", "Acceleration", "How quickly movement reaches its target speed.")),
    lengthRow(number("braking", "Braking", "How quickly movement slows when input stops.")),
    lengthRow(number("jumpSpeed", "Jump Speed", "Upward speed when a jump begins.")),
    number("gravityScale", "Gravity Scale", "Multiplier for the scene's gravity; 0 moves freely in every direction. A dynamic Rigid Body on the same actor uses its own Gravity Scale instead."),
    number("airControl", "Air Control", "Horizontal steering strength while airborne; 0 keeps momentum and 1 gives full control. Unused without gravity."),
    lengthRow(number("maxFallSpeed", "Max Fall Speed", "Maximum downward speed.")),
    ...(context.physicsWorld === "3d" ? [{
      kind: "enum" as const, id: id("inputSpace"), label: "Input Space", value: properties.inputSpace, defaultValue: defaults.inputSpace,
      options: rowOptions(component.classId, "inputSpace"),
      description: "Convert Input uses fixed world directions or directions relative to the actor.",
      onChange: (value: string) => update("inputSpace", value),
    }, number("inputYaw", "Input Yaw", "Convert Input turns directions around world Y. Set this from a graph for camera-relative controls.", "°")] : []),
    number("inputScale", "Input Scale", "Convert Input scales input strength before limiting it to full movement."),
    number("deadZone", "Dead Zone", "Convert Input ignores small values, then remaps the remaining range smoothly."),
    {
      kind: "enum", id: id("colliderComponentId"), label: "Collider", value: collider?.id ?? properties.colliderComponentId ?? "", defaultValue: "",
      options: colliderOptions,
      description: "A capsule Collider on this actor that gives Movement its capsule; None uses Radius and Height.",
      error: properties.colliderComponentId && !collider ? "This Collider is missing or is no capsule, so Movement uses Radius and Height." : undefined,
      onChange: (value) => update("colliderComponentId", value || null),
    },
    // The chosen Collider's capsule replaces these two.
    ...(collider ? [] : [
      lengthRow(number("radius", "Radius", "Capsule radius, centered on the actor. Actor scale and component transforms do not change it.", undefined, { max: properties.height / 2 })),
      lengthRow(number("height", "Height", "Total capsule height, including its rounded ends. World Y is up in both 2D and 3D.", undefined, { min: properties.radius * 2 })),
    ]),
    number("maxSlopeAngle", "Max Slope Angle", "Steepest surface treated as ground.", "°"),
    lengthRow(number("groundSnapDistance", "Ground Snap Distance", "Stay attached to nearby ground when walking down shallow changes in height. With a dynamic Rigid Body, how far below the actor still counts as ground.")),
    number("coyoteTime", "Coyote Time", "Allow a jump briefly after walking off an edge.", "s"),
    number("jumpBufferTime", "Jump Buffer Time", "Remember a jump pressed just before landing.", "s"),
    {
      kind: "boolean", id: id("keepBaseVelocity"), label: "Keep Base Velocity", value: properties.keepBaseVelocity, defaultValue: defaults.keepBaseVelocity,
      description: "Jumping or walking off moving ground adds its velocity.",
      onChange: (value) => update("keepBaseVelocity", value),
    },
    // Ground turns an actor about world Y, which a 2D world has no turn about.
    ...(context.physicsWorld === "3d" ? [{
      kind: "boolean" as const, id: id("turnWithBase"), label: "Turn With Base", value: properties.turnWithBase, defaultValue: defaults.turnWithBase,
      description: "Ground that turns under the actor turns its facing too.",
      onChange: (value: boolean) => update("turnWithBase", value),
    }] : []),
  ];
}
