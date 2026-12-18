import {
  pin,
  type CodegenContext,
  type NodeDefinition,
  type PinType,
  BOOL,
  ROTATOR,
  VEC2,
  VEC3,
  VEC4,
  objectRef,
} from "@haptic/scripting";
import { hoistedCall } from "./hoisted-helper";
import { ROTATOR_AXIS_DELTA_HELPER } from "./rotator";

/**
 * One exact-equality type: the Equal and Not Equal nodes it gets. `same` returns the expression that is true when the
 * two operands are equal; Not Equal negates it, so the pair can never disagree.
 */
type EqualityType = {
  /** Equal's id; Not Equal's is the same with `equals` replaced by `notEquals`. */
  id: string;
  /** The type word in the titles: `Equal <label>`, `Not Equal <label>`. */
  label: string;
  category: string;
  type: PinType;
  /** An unwired operand is None rather than a required input (object references only). */
  optional?: boolean;
  same: (ctx: Pick<CodegenContext, "hoist">, a: string, b: string) => string;
};

const vectorSame = (axes: readonly string[]) => (ctx: Pick<CodegenContext, "hoist">, a: string, b: string) =>
  hoistedCall(ctx, `__eq_vec${axes.length}`, "a, b", axes.map((axis) => `a?.${axis} === b?.${axis}`).join(" && "), [a, b]);

/**
 * The exact Equal / Not Equal family beyond the numbers (`math.equals`), String, Enum, Tag and Palette Color, which keep
 * their own definitions. Every type here gets both nodes from this one table.
 */
const EQUALITY_TYPES: readonly EqualityType[] = [
  { id: "boolean.equals", label: "Bool", category: "math", type: BOOL, same: (_ctx, a, b) => `((${a}) === (${b}))` },
  { id: "vector.equals2", label: "Vector2", category: "vector", type: VEC2, same: vectorSame(["x", "y"]) },
  { id: "vector.equals", label: "Vector3", category: "vector", type: VEC3, same: vectorSame(["x", "y", "z"]) },
  { id: "vector.equals4", label: "Vector4", category: "vector", type: VEC4, same: vectorSame(["x", "y", "z", "w"]) },
  {
    // Nearly Equal Rotator with no tolerance: each axis wraps to one turn, so 0 and 360 degrees are equal.
    id: "rotator.equals", label: "Rotator", category: "rotator", type: ROTATOR,
    same: (ctx, a, b) => {
      ctx.hoist(ROTATOR_AXIS_DELTA_HELPER);
      return hoistedCall(ctx, "__rot_equal", "a, b",
        "__rot_axisDelta(a?.pitch - b?.pitch) === 0 && __rot_axisDelta(a?.yaw - b?.yaw) === 0 && __rot_axisDelta(a?.roll - b?.roll) === 0",
        [a, b]);
    },
  },
  {
    // The same object, read as Is Valid reads a reference: an empty one and one holding a destroyed object are both None.
    id: "object.equals", label: "Object", category: "object", type: objectRef("Object"), optional: true,
    same: (ctx, a, b) => hoistedCall(ctx, "__haptic_sameObject", "a, b",
      "(a != null && a.destroyed !== true ? a : null) === (b != null && b.destroyed !== true ? b : null)", [a, b]),
  },
];

function equalityNode(spec: EqualityType, negate: boolean): NodeDefinition {
  return {
    id: negate ? spec.id.replace("equals", "notEquals") : spec.id,
    title: `${negate ? "Not Equal" : "Equal"} ${spec.label}`,
    searchAliases: negate ? ["!=", "≠", "a != b"] : ["=", "==", "a == b"],
    category: spec.category,
    pure: true,
    pins: () => [
      pin("a", "A", "in", spec.type, "data", spec.optional === true),
      pin("b", "B", "in", spec.type, "data", spec.optional === true),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => {
      const same = spec.same(ctx, ctx.input("a"), ctx.input("b"));
      return { out: negate ? `!(${same})` : same };
    },
  };
}

/** Equal and Not Equal for Bool, Vector2, Vector3, Vector4, Rotator and object references. */
export const equalityNodes: NodeDefinition[] = EQUALITY_TYPES.flatMap((spec) => [equalityNode(spec, false), equalityNode(spec, true)]);
