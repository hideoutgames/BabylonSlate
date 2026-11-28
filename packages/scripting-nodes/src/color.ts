import {
  pin,
  type NodeDefinition,
  type UnboxedVector,
  BOOL,
  COLOR,
  FLOAT,
} from "@haptic/scripting";
import { hoistedCall } from "./hoisted-helper";
import { NEARLY_EQUAL_TOLERANCE } from "./math";
import {
  bindUnboxedComponents,
  boxUnboxedVector,
  joinSetups,
  readVectorAsUnboxed,
  vecAxis,
  withSetup,
} from "./unboxed-helpers";

/**
 * Color channels. Each node binds its color inputs once, so an impure color
 * is read once and every channel comes from the same value.
 */
const CHANNELS = ["x", "y", "z", "w"] as const;

type Ctx = Parameters<NodeDefinition["codegen"]>[0];

function colorLerpUnboxed(ctx: Ctx): UnboxedVector | undefined {
  if (!ctx.allocTemp) return undefined;
  const a = readVectorAsUnboxed(ctx, "a", "color");
  const b = readVectorAsUnboxed(ctx, "b", "color");
  if (!a || !b) return undefined;
  const t = ctx.allocTemp();
  const tAssign = `${t} = (${ctx.input("alpha")})`;
  const exprs = CHANNELS.map((c) => {
    const av = vecAxis(a, c);
    const bv = vecAxis(b, c);
    return `${av} + (${bv} - ${av}) * ${t}`;
  });
  return bindUnboxedComponents(ctx, "color", exprs, joinSetups([a.setup, b.setup, tAssign]));
}

function colorMultiplyUnboxed(ctx: Ctx): UnboxedVector | undefined {
  if (!ctx.allocTemp) return undefined;
  const a = readVectorAsUnboxed(ctx, "a", "color");
  const b = readVectorAsUnboxed(ctx, "b", "color");
  if (!a || !b) return undefined;
  const exprs = CHANNELS.map((c) => `${vecAxis(a, c)} * ${vecAxis(b, c)}`);
  return bindUnboxedComponents(ctx, "color", exprs, joinSetups([a.setup, b.setup]));
}

export const colorNodes: NodeDefinition[] = [
  {
    id: "color.lerp",
    searchAliases: ["mix","mix(a,b,t)","lerp(a,b,t)"],
    title: "Lerp Color",
    category: "color",
    pure: true,
    pins: () => [
      pin("a", "A", "in", COLOR),
      pin("b", "B", "in", COLOR),
      pin("alpha", "Alpha", "in", FLOAT),
      pin("out", "Out", "out", COLOR),
    ],
    codegen: (ctx) => {
      if (ctx.allocTemp && ((ctx.isWired("a") && ctx.inputUnboxed?.("a")) || (ctx.isWired("b") && ctx.inputUnboxed?.("b")))) {
        const unboxed = colorLerpUnboxed(ctx);
        if (unboxed) return { out: boxUnboxedVector(unboxed) };
      }
      return {
        out: hoistedCall(
          ctx,
          "__color_lerp",
          "a, b, t",
          `({ ${CHANNELS.map((c) => `${c}: a.${c} + (b.${c} - a.${c}) * t`).join(", ")} })`,
          [ctx.input("a"), ctx.input("b"), ctx.input("alpha")],
        ),
      };
    },
    codegenUnboxed: (ctx) => {
      const out = colorLerpUnboxed(ctx);
      return out ? { out } : undefined;
    },
  },
  {
    id: "color.multiply",
    searchAliases: ["*","×","a * b"],
    title: "Multiply Color",
    category: "color",
    pure: true,
    pins: () => [
      pin("a", "A", "in", COLOR),
      pin("b", "B", "in", COLOR),
      pin("out", "Out", "out", COLOR),
    ],
    codegen: (ctx) => {
      if (ctx.allocTemp && ((ctx.isWired("a") && ctx.inputUnboxed?.("a")) || (ctx.isWired("b") && ctx.inputUnboxed?.("b")))) {
        const unboxed = colorMultiplyUnboxed(ctx);
        if (unboxed) return { out: boxUnboxedVector(unboxed) };
      }
      return {
        out: hoistedCall(
          ctx,
          "__color_multiply",
          "a, b",
          `({ ${CHANNELS.map((c) => `${c}: a.${c} * b.${c}`).join(", ")} })`,
          [ctx.input("a"), ctx.input("b")],
        ),
      };
    },
    codegenUnboxed: (ctx) => {
      const out = colorMultiplyUnboxed(ctx);
      return out ? { out } : undefined;
    },
  },
  {
    id: "color.nearlyEqual",
    searchAliases: ["≈","~="],
    title: "Nearly Equal Color",
    category: "color",
    pure: true,
    pins: () => [
      pin("a", "A", "in", COLOR),
      pin("b", "B", "in", COLOR),
      pin("tolerance", "Tolerance", "in", FLOAT, "data", true, NEARLY_EQUAL_TOLERANCE),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => {
      if (ctx.allocTemp && ((ctx.isWired("a") && ctx.inputUnboxed?.("a")) || (ctx.isWired("b") && ctx.inputUnboxed?.("b")))) {
        const a = readVectorAsUnboxed(ctx, "a", "color");
        const b = readVectorAsUnboxed(ctx, "b", "color");
        if (a && b) {
          const t = ctx.allocTemp();
          const tAssign = `${t} = (${ctx.input("tolerance")})`;
          const cond = CHANNELS.map((c) => `Math.abs(${vecAxis(a, c)} - ${vecAxis(b, c)}) <= ${t}`).join(" && ");
          return { out: withSetup(joinSetups([a.setup, b.setup, tAssign]), cond) };
        }
      }
      return {
        out: hoistedCall(
          ctx,
          "__color_nearlyEqual",
          "a, b, t",
          CHANNELS.map((c) => `Math.abs(a.${c} - b.${c}) <= t`).join(" && "),
          [ctx.input("a"), ctx.input("b"), ctx.input("tolerance")],
        ),
      };
    },
  },
];
