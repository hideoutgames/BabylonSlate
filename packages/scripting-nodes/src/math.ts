import {
  pin,
  type NodeDefinition,
  FLOAT,
  BOOL,
} from "@haptic/scripting";
import { numericOperatorNodes } from "./numeric-operators";
import { hoistedCall } from "./hoisted-helper";

/** The default Tolerance of every Nearly Equal node: the largest difference that still counts as equal. */
export const NEARLY_EQUAL_TOLERANCE = 0.0001;

/** One-input trig node: `expr` maps the input expression to the output expression. */
function trigNode(
  id: string,
  title: string,
  searchAliases: readonly string[],
  expr: (value: string) => string,
): NodeDefinition {
  return {
    id,
    searchAliases: [...searchAliases],
    title,
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: expr(ctx.input("in")) }),
  };
}

/** `value` held to -1..1, the domain of Asin and Acos: a dot product a rounding error above 1 reads as 1, not NaN. */
const unitRange = (value: string) => `Math.min(1, Math.max(-1, ${value}))`;
const toRadians = (value: string) => `((${value}) * Math.PI / 180)`;
const toDegrees = (value: string) => `((${value}) * 180 / Math.PI)`;

/** Atan2 of Y over X, in radians or degrees. */
function atan2Node(id: string, title: string, searchAliases: readonly string[], degrees: boolean): NodeDefinition {
  return {
    id,
    searchAliases: [...searchAliases],
    title,
    category: "math",
    pure: true,
    pins: () => [
      pin("y", "Y", "in", FLOAT),
      pin("x", "X", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => {
      const angle = `Math.atan2((${ctx.input("y")}), (${ctx.input("x")}))`;
      return { out: degrees ? toDegrees(angle) : angle };
    },
  };
}

/**
 * Trigonometry in radians and in degrees. The radian ids predate the degree
 * variants, so their titles say "(Radians)" and the old titles stay searchable.
 */
const TRIG_NODES: NodeDefinition[] = [
  trigNode("math.sin", "Sin (Radians)", ["sin", "sin(x)", "sine"], (value) => `Math.sin(${value})`),
  trigNode("math.sinDegrees", "Sin (Degrees)", ["sin", "sind", "sine degrees"], (value) => `Math.sin(${toRadians(value)})`),
  trigNode("math.cos", "Cos (Radians)", ["cos", "cos(x)", "cosine"], (value) => `Math.cos(${value})`),
  trigNode("math.cosDegrees", "Cos (Degrees)", ["cos", "cosd", "cosine degrees"], (value) => `Math.cos(${toRadians(value)})`),
  trigNode("math.tan", "Tan (Radians)", ["tan", "tan(x)", "tangent"], (value) => `Math.tan(${value})`),
  trigNode("math.tanDegrees", "Tan (Degrees)", ["tan", "tand", "tangent degrees"], (value) => `Math.tan(${toRadians(value)})`),
  trigNode("math.asin", "Asin (Radians)", ["asin", "asin(x)", "arcsine", "inverse sine"], (value) => `Math.asin(${unitRange(value)})`),
  trigNode("math.asinDegrees", "Asin (Degrees)", ["asin", "asind", "arcsine degrees"], (value) => toDegrees(`Math.asin(${unitRange(value)})`)),
  trigNode("math.acos", "Acos (Radians)", ["acos", "acos(x)", "arccosine", "inverse cosine"], (value) => `Math.acos(${unitRange(value)})`),
  trigNode("math.acosDegrees", "Acos (Degrees)", ["acos", "acosd", "arccosine degrees"], (value) => toDegrees(`Math.acos(${unitRange(value)})`)),
  trigNode("math.atan", "Atan (Radians)", ["atan", "atan(x)", "arctangent", "inverse tangent"], (value) => `Math.atan(${value})`),
  trigNode("math.atanDegrees", "Atan (Degrees)", ["atan", "atand", "arctangent degrees"], (value) => toDegrees(`Math.atan(${value})`)),
  atan2Node("math.atan2", "Atan2 (Radians)", ["atan2", "atan2(y,x)", "angle of vector"], false),
  atan2Node("math.atan2Degrees", "Atan2 (Degrees)", ["atan2", "atan2d", "angle of vector degrees"], true),
];

export const mathNodes: NodeDefinition[] = [
  ...numericOperatorNodes,
  {
    id: "math.abs",
    searchAliases: ["abs","abs(x)","|x|"],
    title: "Abs",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `Math.abs(${ctx.input("in")})` }),
  },
  {
    id: "math.pi",
    searchAliases: ["pi", "π", "3.14"],
    title: "Get PI",
    category: "math",
    pure: true,
    pins: () => [pin("out", "Out", "out", FLOAT)],
    codegen: () => ({ out: "Math.PI" }),
  },
  {
    id: "math.compare",
    searchAliases: ["≈","~=","approximately equal"],
    title: "Nearly Equal",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("tolerance", "Tolerance", "in", FLOAT, "data", true, NEARLY_EQUAL_TOLERANCE),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(Math.abs((${ctx.input("a")}) - (${ctx.input("b")})) <= (${ctx.input("tolerance")}))`,
    }),
  },
  {
    id: "math.equals",
    searchAliases: ["=","==","===","a == b"],
    title: "Equal",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("a")}) === (${ctx.input("b")}))`,
    }),
  },
  {
    id: "math.notEquals",
    searchAliases: ["!=","!==","≠","a != b"],
    title: "Not Equal",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("a")}) !== (${ctx.input("b")}))`,
    }),
  },
  {
    id: "math.greater",
    searchAliases: [">","a > b"],
    title: "Greater Than",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({ out: `((${ctx.input("a")}) > (${ctx.input("b")}))` }),
  },
  {
    id: "math.greaterEqual",
    searchAliases: [">=","≥","a >= b"],
    title: "Greater Or Equal",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("a")}) >= (${ctx.input("b")}))`,
    }),
  },
  {
    id: "math.less",
    searchAliases: ["<","a < b"],
    title: "Less Than",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({ out: `((${ctx.input("a")}) < (${ctx.input("b")}))` }),
  },
  {
    id: "math.lessEqual",
    searchAliases: ["<=","≤","a <= b"],
    title: "Less Or Equal",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("a")}) <= (${ctx.input("b")}))`,
    }),
  },
  {
    id: "boolean.and",
    searchAliases: ["&&","∧","a && b"],
    title: "And Bool",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", BOOL),
      pin("b", "B", "in", BOOL),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("a")}) && (${ctx.input("b")}))`,
    }),
  },
  {
    id: "boolean.or",
    searchAliases: ["||","∨","a || b"],
    title: "Or Bool",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", BOOL),
      pin("b", "B", "in", BOOL),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("a")}) || (${ctx.input("b")}))`,
    }),
  },
  {
    id: "boolean.not",
    searchAliases: ["!","¬","!x"],
    title: "Not Bool",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", BOOL),
      pin("out", "Out", "out", BOOL),
    ],
    codegen: (ctx) => ({ out: `!(${ctx.input("in")})` }),
  },
  {
    id: "math.lerp",
    searchAliases: ["lerp","mix(a,b,t)","lerp(a,b,t)","a+(b-a)*t"],
    title: "Lerp",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("alpha", "Alpha", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: hoistedCall(ctx, "__math_lerp", "a, b, t", "a + (b - a) * t", [
        ctx.input("a"),
        ctx.input("b"),
        ctx.input("alpha"),
      ]),
    }),
  },
  {
    id: "math.clamp",
    searchAliases: ["clamp(x,min,max)"],
    title: "Clamp",
    category: "math",
    pure: true,
    pins: () => [
      pin("value", "Value", "in", FLOAT),
      pin("min", "Min", "in", FLOAT, "data", true, 0),
      pin("max", "Max", "in", FLOAT, "data", true, 1),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `Math.min((${ctx.input("max")}), Math.max((${ctx.input("min")}), (${ctx.input("value")})))`,
    }),
  },
  {
    id: "math.min",
    searchAliases: ["min","min(a,b)"],
    title: "Min",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `Math.min((${ctx.input("a")}), (${ctx.input("b")}))`,
    }),
  },
  {
    id: "math.max",
    searchAliases: ["max","max(a,b)"],
    title: "Max",
    category: "math",
    pure: true,
    pins: () => [
      pin("a", "A", "in", FLOAT),
      pin("b", "B", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `Math.max((${ctx.input("a")}), (${ctx.input("b")}))`,
    }),
  },
  ...TRIG_NODES,
  {
    id: "math.degrees",
    searchAliases: ["degrees(x)","rad2deg","x * 180 / pi"],
    title: "Radians To Degrees",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("in")}) * 180 / Math.PI)`,
    }),
  },
  {
    id: "math.radians",
    searchAliases: ["radians(x)","deg2rad","x * pi / 180"],
    title: "Degrees To Radians",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `((${ctx.input("in")}) * Math.PI / 180)`,
    }),
  },
  {
    id: "math.floor",
    searchAliases: ["floor(x)","⌊x⌋"],
    title: "Floor",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `Math.floor(${ctx.input("in")})` }),
  },
  {
    id: "math.ceil",
    searchAliases: ["ceil","ceil(x)","⌈x⌉"],
    title: "Ceil",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `Math.ceil(${ctx.input("in")})` }),
  },
  {
    id: "math.round",
    searchAliases: ["round(x)"],
    title: "Round",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `Math.round(${ctx.input("in")})` }),
  },
  {
    id: "math.sign",
    searchAliases: ["sign(x)","sgn"],
    title: "Sign",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `Math.sign(${ctx.input("in")})` }),
  },
  {
    id: "math.power",
    searchAliases: ["^","**","pow","pow(a,b)","a^b","a**b"],
    title: "Power",
    category: "math",
    pure: true,
    pins: () => [
      pin("base", "Base", "in", FLOAT),
      pin("exp", "Exp", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    // A negative Base with a fractional Exp, or 0 with a negative one, has no real result: 0. A result
    // too large for a Float is Infinity, as it is for Exp and Multiply.
    codegen: (ctx) => ({
      out: hoistedCall(ctx, "__math_pow", "b, e", "{ const p = Math.pow(b, e); return Number.isNaN(p) || (b === 0 && e < 0) ? 0 : p; }", [ctx.input("base"), ctx.input("exp")]),
    }),
  },
  {
    id: "math.sqrt",
    searchAliases: ["√","sqrt","sqrt(x)","√x"],
    title: "Sqrt",
    category: "math",
    pure: true,
    pins: () => [
      pin("in", "In", "in", FLOAT),
      pin("out", "Out", "out", FLOAT),
    ],
    // A negative value has no real root: 0, like Natural Log outside its domain.
    codegen: (ctx) => ({ out: hoistedCall(ctx, "__math_sqrt", "v", "(v > 0 ? Math.sqrt(v) : 0)", [ctx.input("in")]) }),
  },
  {
    id: "math.random",
    title: "Random Float",
    category: "random",
    pure: true,
    pins: () => [pin("out", "Out", "out", FLOAT)],
    codegen: () => ({ out: `ctx.random.float()` }),
  },
  {
    id: "math.randomBool",
    title: "Random Bool",
    category: "random",
    pure: true,
    pins: () => [pin("out", "Out", "out", BOOL)],
    codegen: () => ({ out: `ctx.random.bool()` }),
  },
];
