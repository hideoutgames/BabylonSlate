import {
  DEFAULT_MOVEMENT_PROPERTIES,
  movementColliderCandidates,
  movementColliderComponent,
  parseMovementProperties,
  type MovementProperties,
  type SerializedComponent,
} from "@haptic/core";
import type { PropertyRow } from "@haptic/editor-kit";
import { prefabComponentLabel } from "../panels/add-component-catalog";
import type { ComponentPropertyContext } from "./component-property-rows";

type NumericProperty = {
  [Key in keyof MovementProperties]: MovementProperties[Key] extends number ? Key : never;
}[keyof MovementProperties];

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
  const number = (
    key: NumericProperty,
    label: string,
    min: number,
    description?: string,
    max?: number,
    unit?: string,
  ): PropertyRow => ({
    kind: "number", id: id(key), label, value: properties[key], defaultValue: defaults[key],
    min, max, unit, description, sensitivity: 0.01,
    onChange: (value) => update(key, Math.max(min, Math.min(max ?? Infinity, value))),
  });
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
    lengthRow(number("maxSpeed", "Max Speed", 0, "Maximum speed from movement input.")),
    lengthRow(number("acceleration", "Acceleration", 0, "How quickly movement reaches its target speed.")),
    lengthRow(number("braking", "Braking", 0, "How quickly movement slows when input stops.")),
    lengthRow(number("jumpSpeed", "Jump Speed", 0, "Upward speed when a jump begins.")),
    number("gravityScale", "Gravity Scale", 0, "Multiplier for the scene's gravity; 0 moves freely in every direction. A dynamic Rigid Body on the same actor uses its own Gravity Scale instead."),
    number("airControl", "Air Control", 0, "Horizontal steering strength while airborne; 0 keeps momentum and 1 gives full control. Unused without gravity.", 1),
    lengthRow(number("maxFallSpeed", "Max Fall Speed", 0, "Maximum downward speed.")),
    ...(context.physicsWorld === "3d" ? [{
      kind: "enum" as const, id: id("inputSpace"), label: "Input Space", value: properties.inputSpace, defaultValue: defaults.inputSpace,
      options: [{ value: "world", label: "World" }, { value: "actor", label: "Actor" }],
      description: "Convert Input uses fixed world directions or directions relative to the actor.",
      onChange: (value: string) => update("inputSpace", value),
    }, number("inputYaw", "Input Yaw", -Number.MAX_VALUE, "Convert Input turns directions around world Y. Set this from a graph for camera-relative controls.", undefined, "°")] : []),
    number("inputScale", "Input Scale", 0, "Convert Input scales input strength before limiting it to full movement."),
    number("deadZone", "Dead Zone", 0, "Convert Input ignores small values, then remaps the remaining range smoothly.", 0.999),
    {
      kind: "enum", id: id("colliderComponentId"), label: "Collider", value: collider?.id ?? properties.colliderComponentId ?? "", defaultValue: "",
      options: colliderOptions,
      description: "A capsule Collider on this actor that gives Movement its capsule; None uses Radius and Height.",
      error: properties.colliderComponentId && !collider ? "This Collider is missing or is no capsule, so Movement uses Radius and Height." : undefined,
      onChange: (value) => update("colliderComponentId", value || null),
    },
    // The chosen Collider's capsule replaces these two.
    ...(collider ? [] : [
      lengthRow(number("radius", "Radius", 0.001, "Capsule radius, centered on the actor. Actor scale and component transforms do not change it.", properties.height / 2)),
      lengthRow(number("height", "Height", properties.radius * 2, "Total capsule height, including its rounded ends. World Y is up in both 2D and 3D.", undefined)),
    ]),
    number("maxSlopeAngle", "Max Slope Angle", 0, "Steepest surface treated as ground.", 89.9, "°"),
    lengthRow(number("groundSnapDistance", "Ground Snap Distance", 0, "Stay attached to nearby ground when walking down shallow changes in height. With a dynamic Rigid Body, how far below the actor still counts as ground.", undefined)),
    number("coyoteTime", "Coyote Time", 0, "Allow a jump briefly after walking off an edge.", undefined, "s"),
    number("jumpBufferTime", "Jump Buffer Time", 0, "Remember a jump pressed just before landing.", undefined, "s"),
  ];
}
