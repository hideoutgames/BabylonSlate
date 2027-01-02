import type { MaterialParameterValue } from "@haptic/core";
import type { MaterialBuildPlan, MaterialOperand, MaterialOperation } from "./lower";

type LightPlan = Pick<MaterialBuildPlan, "shadingModel" | "operations" | "outputs">;
type Read = (name: string) => MaterialParameterValue | null;
type Values = number[] | null;

const linear = (value: number): number => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
/** A Color's RGB in linear space, as the shader reads it; its alpha is a number. */
const linearColor = (value: readonly number[]): number[] => value.map((component, index) => index < 3 ? linear(component) : component);
/** The widening rule of wires (`convertMaterialValue`), written out so that this file stands alone in a game's own file. */
const widen = (value: readonly number[], count: number): number[] =>
  value.length === 1 ? new Array<number>(count).fill(value[0]!) : Array.from({ length: count }, (_, index) => value[index] ?? (index === 3 ? 1 : 0));
const COMPONENTS: Readonly<Record<string, number>> = { float: 1, vec2: 2, vec3: 3, vec4: 4, color: 4 };

/**
 * The linear color a Material's surface gives out, for Emit Light: its Emissive, and for an Unlit one its Base Color as
 * well, which it shows without any light. Known where fixed values and parameters alone decide it, multiplied, added or
 * subtracted; null where a texture, Time, UV or any other node does, which only the GPU works out. `read` gives a
 * parameter's value now; without it each parameter counts as its default.
 */
export function emittedLightColor(plan: LightPlan, read: Read = () => null): [number, number, number] | null {
  const operations = new Map(plan.operations.map((operation) => [operation.id, operation]));
  const parameter = (operation: MaterialOperation, pin: string): Values => {
    if (operation.properties.perInstance === true) return null;
    const now = read(String(operation.properties.name ?? "").trim());
    const held = now && "value" in now ? now.value : operation.properties.value;
    const value = typeof held === "number" ? [held] : Array.isArray(held) ? (held as number[]) : null;
    if (!value || operation.nodeType !== "param.color") return value && [...value];
    const color = linearColor(widen(value, 4));
    return pin === "a" ? [color[3]!] : pin === "rgb" ? color.slice(0, 3) : color;
  };
  const valueOf = (operand: MaterialOperand | undefined | null): Values => {
    if (!operand) return null;
    if (operand.kind === "constant") return operand.value;
    const operation = operations.get(operand.operationId);
    let value = operation ? resultOf(operation, operand.pinId) : null;
    for (const { to } of operand.conversions ?? []) value &&= widen(value, COMPONENTS[to] ?? value.length);
    return value;
  };
  const resultOf = (operation: MaterialOperation, pin: string): Values => {
    const { nodeType } = operation;
    if (nodeType.startsWith("const.")) {
      const value = operation.properties.value;
      if (!Array.isArray(value)) return null;
      return nodeType === "const.color" ? linearColor((value as number[]).slice(0, 3)) : [...(value as number[])];
    }
    if (nodeType.startsWith("param.") && nodeType !== "param.texture") return parameter(operation, pin);
    const combine = nodeType === "math.multiply" ? (a: number, b: number) => a * b
      : nodeType === "math.add" ? (a: number, b: number) => a + b
        : nodeType === "math.subtract" ? (a: number, b: number) => a - b : null;
    if (!combine) return null;
    const a = valueOf(operation.inputs.a), b = valueOf(operation.inputs.b);
    if (!a || !b) return null;
    const count = Math.max(a.length, b.length), left = widen(a, count), right = widen(b, count);
    return left.map((value, index) => combine(value, right[index]!));
  };
  const outputOf = (pin: string): Values => {
    const operand = plan.outputs[pin];
    if (!operand) return [0, 0, 0];
    const value = valueOf(operand);
    // A color picked on the pin itself is authored as it looks; a number wired there is taken as it is.
    return value && (operand.kind === "constant" && !operand.wired ? linearColor(widen(value, 3)) : widen(value, 3));
  };
  const emissive = outputOf("emissive"), base = plan.shadingModel === "unlit" ? outputOf("baseColor") : [0, 0, 0];
  if (!emissive || !base) return null;
  return [0, 1, 2].map((index) => Math.max(0, emissive[index]! + base[index]!)) as [number, number, number];
}
