import {
  pin,
  type NodeDefinition,
  BOOL,
  FLOAT,
  ROTATOR,
  VEC3,
} from "@haptic/scripting";
import { hoistedCall } from "./hoisted-helper";
import { NEARLY_EQUAL_TOLERANCE } from "./math";
import {
  joinSetups,
  readEulerScratch,
  readVectorAsUnboxed,
  vecAxis,
  withSetup,
} from "./unboxed-helpers";

type Ctx = Parameters<NodeDefinition["codegen"]>[0];

/** Module-scope helper: how far apart two angles are in degrees, wrapped to one turn (0 and 360 are 0 apart). */
export const ROTATOR_AXIS_DELTA_HELPER = "var __rot_axisDelta = (x) => Math.abs((((x % 360) + 540) % 360) - 180);";

function rotatorAxisUnboxed(ctx: Ctx, vx: number, vy: number, vz: number) {
  if (!ctx.allocTemp) return undefined;
  const r = readVectorAsUnboxed(ctx, "in", "rotator");
  if (!r) return undefined;
  return {
    out: readEulerScratch(
      ctx,
      "vec3",
      `ctx.rotatorAxisScalar(${vecAxis(r, "pitch")}, ${vecAxis(r, "yaw")}, ${vecAxis(r, "roll")}, ${vx}, ${vy}, ${vz})`,
      r.setup,
    ),
  };
}

export const rotatorNodes: NodeDefinition[] = [
  {
    id: "rotator.combine",
    title: "Combine Rotators",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("a", "A", "in", ROTATOR),
      pin("b", "B", "in", ROTATOR),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.combineRotators(${ctx.input("a")}, ${ctx.input("b")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const a = readVectorAsUnboxed(ctx, "a", "rotator");
      const b = readVectorAsUnboxed(ctx, "b", "rotator");
      if (!a || !b) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.combineRotatorsScalar(${vecAxis(a, "pitch")}, ${vecAxis(a, "yaw")}, ${vecAxis(a, "roll")}, ${vecAxis(b, "pitch")}, ${vecAxis(b, "yaw")}, ${vecAxis(b, "roll")})`,
          joinSetups([a.setup, b.setup]),
        ),
      };
    },
  },
  {
    id: "rotator.delta",
    title: "Delta Rotator",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("from", "From", "in", ROTATOR),
      pin("to", "To", "in", ROTATOR),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.deltaRotator(${ctx.input("from")}, ${ctx.input("to")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const from = readVectorAsUnboxed(ctx, "from", "rotator");
      const to = readVectorAsUnboxed(ctx, "to", "rotator");
      if (!from || !to) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.deltaRotatorScalar(${vecAxis(from, "pitch")}, ${vecAxis(from, "yaw")}, ${vecAxis(from, "roll")}, ${vecAxis(to, "pitch")}, ${vecAxis(to, "yaw")}, ${vecAxis(to, "roll")})`,
          joinSetups([from.setup, to.setup]),
        ),
      };
    },
  },
  {
    id: "rotator.inverse",
    title: "Inverse Rotator",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("in", "In", "in", ROTATOR),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.inverseRotator(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const r = readVectorAsUnboxed(ctx, "in", "rotator");
      if (!r) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.inverseRotatorScalar(${vecAxis(r, "pitch")}, ${vecAxis(r, "yaw")}, ${vecAxis(r, "roll")})`,
          r.setup,
        ),
      };
    },
  },
  {
    id: "rotator.lerp",
    searchAliases: ["lerp(a,b,t)"],
    title: "Lerp Rotator",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("a", "A", "in", ROTATOR),
      pin("b", "B", "in", ROTATOR),
      pin("alpha", "Alpha", "in", FLOAT),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.lerpRotator(${ctx.input("a")}, ${ctx.input("b")}, ${ctx.input("alpha")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const a = readVectorAsUnboxed(ctx, "a", "rotator");
      const b = readVectorAsUnboxed(ctx, "b", "rotator");
      if (!a || !b) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.lerpRotatorScalar(${vecAxis(a, "pitch")}, ${vecAxis(a, "yaw")}, ${vecAxis(a, "roll")}, ${vecAxis(b, "pitch")}, ${vecAxis(b, "yaw")}, ${vecAxis(b, "roll")}, ${ctx.input("alpha")})`,
          joinSetups([a.setup, b.setup]),
        ),
      };
    },
  },
  {
    id: "rotator.forward",
    title: "Get Forward Vector",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("in", "In", "in", ROTATOR),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: `ctx.rotatorForward(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => rotatorAxisUnboxed(ctx, 0, 0, 1),
  },
  {
    id: "rotator.right",
    title: "Get Right Vector",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("in", "In", "in", ROTATOR),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: `ctx.rotatorRight(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => rotatorAxisUnboxed(ctx, 1, 0, 0),
  },
  {
    id: "rotator.up",
    title: "Get Up Vector",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("in", "In", "in", ROTATOR),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: `ctx.rotatorUp(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => rotatorAxisUnboxed(ctx, 0, 1, 0),
  },
  {
    id: "rotator.lookAt",
    title: "Find Look at Rotation",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("from", "From", "in", VEC3),
      pin("target", "Target", "in", VEC3),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.lookAtRotator(${ctx.input("from")}, ${ctx.input("target")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const from = readVectorAsUnboxed(ctx, "from", "vec3");
      const target = readVectorAsUnboxed(ctx, "target", "vec3");
      if (!from || !target) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.lookAtRotatorScalar(${vecAxis(from, "x")}, ${vecAxis(from, "y")}, ${vecAxis(from, "z")}, ${vecAxis(target, "x")}, ${vecAxis(target, "y")}, ${vecAxis(target, "z")})`,
          joinSetups([from.setup, target.setup]),
        ),
      };
    },
  },
  {
    id: "rotator.nearlyEqual",
    searchAliases: ["≈","~="],
    title: "Nearly Equal Rotator",
    category: "rotator",
    pure: true,
    pins: () => [
      pin("a", "A", "in", ROTATOR),
      pin("b", "B", "in", ROTATOR),
      pin("tolerance", "Tolerance", "in", FLOAT, "data", true, NEARLY_EQUAL_TOLERANCE),
      pin("out", "Out", "out", BOOL),
    ],
    // Each axis difference wraps to [-180, 180), so 0 and 360 are equal. Tolerance is in degrees.
    codegen: (ctx) => {
      ctx.hoist(ROTATOR_AXIS_DELTA_HELPER);
      if (ctx.allocTemp && ((ctx.isWired("a") && ctx.inputUnboxed?.("a")) || (ctx.isWired("b") && ctx.inputUnboxed?.("b")))) {
        const a = readVectorAsUnboxed(ctx, "a", "rotator");
        const b = readVectorAsUnboxed(ctx, "b", "rotator");
        if (a && b) {
          const t = ctx.allocTemp();
          const tAssign = `${t} = (${ctx.input("tolerance")})`;
          const cond =
            `__rot_axisDelta(${vecAxis(a, "pitch")} - ${vecAxis(b, "pitch")}) <= ${t} && ` +
            `__rot_axisDelta(${vecAxis(a, "yaw")} - ${vecAxis(b, "yaw")}) <= ${t} && ` +
            `__rot_axisDelta(${vecAxis(a, "roll")} - ${vecAxis(b, "roll")}) <= ${t}`;
          return { out: withSetup(joinSetups([a.setup, b.setup, tAssign]), cond) };
        }
      }
      return {
        out: hoistedCall(
          ctx,
          "__rot_nearlyEqual",
          "a, b, t",
          "__rot_axisDelta(a?.pitch - b?.pitch) <= t && __rot_axisDelta(a?.yaw - b?.yaw) <= t && __rot_axisDelta(a?.roll - b?.roll) <= t",
          [ctx.input("a"), ctx.input("b"), ctx.input("tolerance")],
        ),
      };
    },
  },
];
