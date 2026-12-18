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

/** Color To HSV's helper: Hue in degrees 0 to 360 (0 for a grey), Saturation and Value as the channels give them. */
const RGB_TO_HSV_BODY =
  "{ const r = Number(c?.x) || 0, g = Number(c?.y) || 0, b = Number(c?.z) || 0; " +
  "const max = Math.max(r, g, b), d = max - Math.min(r, g, b); " +
  "let h = d === 0 ? 0 : max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4; " +
  "h *= 60; if (h < 0) h += 360; " +
  "return { h, s: max > 0 ? d / max : 0, v: max, a: c?.w ?? 1 }; }";

/** HSV To Color's helper: Hue wraps to one turn, Saturation and Value are held to 0..1. */
const HSV_TO_RGB_BODY =
  "{ const hh = ((((Number(h) || 0) % 360) + 360) % 360) / 60; " +
  "const ss = Math.min(1, Math.max(0, Number(s) || 0)), vv = Math.min(1, Math.max(0, Number(v) || 0)); " +
  "const c = vv * ss, x = c * (1 - Math.abs((hh % 2) - 1)), m = vv - c; " +
  "const [r, g, b] = hh < 1 ? [c, x, 0] : hh < 2 ? [x, c, 0] : hh < 3 ? [0, c, x] : hh < 4 ? [0, x, c] : hh < 5 ? [x, 0, c] : [c, 0, x]; " +
  "return { x: r + m, y: g + m, z: b + m, w: Number(a) }; }";

export const colorNodes: NodeDefinition[] = [
  {
    id: "color.toHsv",
    title: "Color To HSV",
    category: "color",
    searchAliases: ["rgb to hsv", "hue", "saturation"],
    pure: true,
    pins: () => [
      pin("color", "Color", "in", COLOR),
      pin("hue", "Hue", "out", FLOAT),
      pin("saturation", "Saturation", "out", FLOAT),
      pin("value", "Value", "out", FLOAT),
      pin("alpha", "Alpha", "out", FLOAT),
    ],
    codegen: (ctx) => {
      ctx.hoist(`var __color_toHsv = (c) => ${RGB_TO_HSV_BODY};`);
      const call = `__color_toHsv(${ctx.input("color")})`;
      const hsv = ctx.shared?.(call) ?? call;
      return { hue: `(${hsv}).h`, saturation: `(${hsv}).s`, value: `(${hsv}).v`, alpha: `(${hsv}).a` };
    },
  },
  {
    id: "color.fromHsv",
    title: "HSV To Color",
    category: "color",
    searchAliases: ["hsv to rgb", "hue", "make color from hue"],
    pure: true,
    pins: () => [
      pin("hue", "Hue", "in", FLOAT),
      pin("saturation", "Saturation", "in", FLOAT, "data", true, 1),
      pin("value", "Value", "in", FLOAT, "data", true, 1),
      pin("alpha", "Alpha", "in", FLOAT, "data", true, 1),
      pin("color", "Color", "out", COLOR),
    ],
    codegen: (ctx) => ({
      color: hoistedCall(ctx, "__color_fromHsv", "h, s, v, a", HSV_TO_RGB_BODY,
        [ctx.input("hue"), ctx.input("saturation"), ctx.input("value"), ctx.input("alpha")]),
    }),
  },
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
