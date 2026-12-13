import { describe, expect, it } from "vitest";
import type { SerializedPin } from "./graph-types";
import { readPinDefaultValue } from "./pin-default-preview";

function pin(type: SerializedPin["type"]): SerializedPin {
  return { id: "value", name: "Value", direction: "in", kind: "data", type };
}

/** A pin literal shorter than its pin shows widened by the engine's one rule, as Material lowering reads it. */
describe("pin literal widening", () => {
  it.each([
    ["a Vector2 literal on a Vector3 pin", { kind: "vec3" }, [0.3, 0.6], { x: 0.3, y: 0.6, z: 0 }],
    ["a Vector2 literal on a Vector4 pin", { kind: "vec4" }, [0.3, 0.6], { x: 0.3, y: 0.6, z: 0, w: 1 }],
    ["a Vector3 literal on a Vector4 pin", { kind: "vec4" }, [1, 2, 3], { x: 1, y: 2, z: 3, w: 1 }],
    ["a Vector3 literal on a Color pin", { kind: "color" }, [0.1, 0.2, 0.3], { x: 0.1, y: 0.2, z: 0.3, w: 1 }],
    ["a scalar on a Vector4 pin", { kind: "vec4" }, [0.5], { x: 0.5, y: 0.5, z: 0.5, w: 0.5 }],
    ["a Vector4 literal on a Vector2 pin", { kind: "vec2" }, [1, 2, 3, 4], { x: 1, y: 2 }],
  ] as const)("shows %s", (_label, type, stored, expected) => {
    expect(readPinDefaultValue(pin(type as SerializedPin["type"]), { "default:value": stored })).toEqual(expected);
  });
});
