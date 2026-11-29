/**
 * Nodes whose operand types are node properties (Add, Subtract, Multiply, Divide, Modulo, Negate:
 * `aType`, `bType`, `inType`). A call cannot set a property, so each such node becomes one function
 * compiled once per operand-type combination, which picks the compiled form by its arguments: a
 * number is a Float, an object with `w` a Vector4, with `z` a Vector3, else a Vector2. Integers are
 * numbers in code, so two Integers take the Float form.
 */
export interface NodeApiVariant {
  /** Node properties of each form, most common first. */
  properties: ReadonlyArray<Record<string, unknown>>;
  /** Each parameter's type as signatures show it. */
  paramType: string;
  returnType: string;
}

const VECTORS = ["vec2", "vec3", "vec4"] as const;

/** Float and Float, each vector with itself, and each vector with a Float on either side. */
const BINARY: NodeApiVariant = {
  properties: [
    { aType: "float", bType: "float" },
    ...VECTORS.map((type) => ({ aType: type, bType: type })),
    ...VECTORS.map((type) => ({ aType: type, bType: "float" })),
    ...VECTORS.map((type) => ({ aType: "float", bType: type })),
  ],
  paramType: "Float | Vector",
  returnType: "Float | Vector",
};

export const NODE_API_VARIANTS: Readonly<Record<string, NodeApiVariant>> = {
  "math.add": BINARY,
  "math.sub": BINARY,
  "math.mul": BINARY,
  "math.div": BINARY,
  "math.mod": { properties: [{ aType: "float", bType: "float" }], paramType: "Float", returnType: "Float" },
  "math.negate": {
    properties: [{ inType: "float" }, ...VECTORS.map((type) => ({ inType: type }))],
    paramType: "Float | Vector",
    returnType: "Float | Vector",
  },
};

/**
 * One function choosing among compiled forms by the kinds of its arguments (`kinds`, pin type
 * kinds in parameter order). An argument list no form takes throws a TypeError naming the kinds.
 */
export function variantDispatcher(forms: ReadonlyArray<{ kinds: readonly string[]; source: string }>): string {
  const arity = forms[0]?.kinds.length ?? 0;
  const params = Array.from({ length: arity }, (_, index) => `__arg_${index}`);
  const tests = forms.map((form, index) => {
    const condition = form.kinds.map((kind, param) => `__k${param} === ${JSON.stringify(kind === "int" ? "float" : kind)}`).join(" && ");
    return `    if (${condition}) return __form${index}(ctx, ${params.join(", ")});`;
  });
  return [
    "(() => {",
    ...forms.map((form, index) => `  const __form${index} = ${form.source.split("\n").join("\n  ")};`),
    '  const __kind = (v) => typeof v === "number" ? "float" : v !== null && typeof v === "object" ? ("w" in v ? "vec4" : "z" in v ? "vec3" : "vec2") : typeof v;',
    `  return function (ctx, ${params.join(", ")}) {`,
    `    ${params.map((param, index) => `const __k${index} = __kind(${param});`).join(" ")}`,
    ...tests,
    `    throw new TypeError("No form of this function takes " + [${params.map((_, index) => `__k${index}`).join(", ")}].join(" and ") + ".");`,
    "  };",
    "})()",
  ].join("\n");
}
