import { materialPinDefaultPropertyKey, materialPinTypePropertyKey } from "@haptic/shader-graph";

/** What the conversion takes a non-metal to reflect head on, which Haptic's Specular gives at its default. */
const DIELECTRIC = 0.04;
const EPSILON = 1e-6;
/** How bright a color looks: sqrt(0.299 r² + 0.587 g² + 0.114 b²), so the length of the color times these. */
const BRIGHTNESS = [0.299, 0.587, 0.114].map(Math.sqrt);

const clamp01 = (value: number) => Math.min(Math.max(value, 0), 1);
const brightness = (color: readonly number[]) => Math.hypot(...color.map((value, axis) => value * BRIGHTNESS[axis]!));

/**
 * The base color and metalness that reflect as a diffuse and a specular color do: the conversion in Khronos' notes on
 * KHR_materials_pbrSpecularGlossiness. A metal is a dark diffuse under a bright specular color; the metalness solves for
 * the share of each that keeps both.
 */
export function metalFromSpecular(diffuse: readonly number[], specular: readonly number[]): { baseColor: number[]; metallic: number } {
  const oneMinusStrength = 1 - Math.max(...specular), shine = brightness(specular);
  const b = brightness(diffuse) * oneMinusStrength / (1 - DIELECTRIC) + shine - 2 * DIELECTRIC;
  const metallic = shine < DIELECTRIC ? 0
    : clamp01((-b + Math.sqrt(Math.max(b * b + 4 * DIELECTRIC * (shine - DIELECTRIC), 0))) / (2 * DIELECTRIC));
  return { metallic, baseColor: diffuse.map((value, axis) => {
    const fromDiffuse = value * oneMinusStrength / (1 - DIELECTRIC) / Math.max(1 - metallic, EPSILON);
    const fromSpecular = (specular[axis]! - DIELECTRIC * (1 - metallic)) / Math.max(metallic, EPSILON);
    return clamp01(fromDiffuse + (fromSpecular - fromDiffuse) * metallic * metallic);
  }) };
}

export interface GraphPin { node: string; pin: string }
interface GraphBuilder {
  add: (id: string, type: string, properties?: Record<string, unknown>) => string;
  wire: (from: string, pin: string, target: string, input: string) => void;
}

/** {@link metalFromSpecular} for each pixel: the nodes that work it out of the two colors, and where its results are. */
export function metalFromSpecularNodes({ add, wire }: GraphBuilder, diffuse: GraphPin, specular: GraphPin): { baseColor: GraphPin; metallic: GraphPin } {
  /** A node of `type` whose inputs are wires, or numbers typed on them; one number acts on a whole color. */
  const node = (id: string, type: string, inputs: Record<string, GraphPin | number | readonly number[]>): GraphPin => {
    const name = `metal-${id}`, wires = Object.entries(inputs).filter((entry): entry is [string, GraphPin] => typeof entry[1] === "object" && "node" in entry[1]);
    add(name, type, Object.fromEntries(Object.entries(inputs).flatMap(([pin, value]) => typeof value === "number" ? [[materialPinDefaultPropertyKey(pin), [value]]]
      : Array.isArray(value) ? [[materialPinDefaultPropertyKey(pin), value], [materialPinTypePropertyKey(pin), "vec3"]] : [])));
    for (const [pin, from] of wires) wire(from.node, from.pin, name, pin);
    return { node: name, pin: "out" };
  };
  const bright = (id: string, color: GraphPin) => node(`${id}-brightness`, "vector.length", { value: node(`${id}-weights`, "math.multiply", { a: color, b: BRIGHTNESS }) });
  const axes = { node: node("specular-channels", "vector.split", { value: specular }).node };
  const strongest = node("strongest", "math.max", { a: node("red-green", "math.max", { a: { ...axes, pin: "x" }, b: { ...axes, pin: "y" } }), b: { ...axes, pin: "z" } });
  const kept = node("diffuse-share", "math.divide", { a: node("rest", "math.oneMinus", { value: strongest }), b: 1 - DIELECTRIC });
  const shine = bright("specular", specular);
  const b = node("b", "math.add", {
    a: node("diffuse-kept", "math.multiply", { a: bright("diffuse", diffuse), b: kept }),
    b: node("over-twice", "math.subtract", { a: shine, b: 2 * DIELECTRIC }),
  });
  const root = node("root", "math.sqrt", { value: node("positive", "math.max", { b: 0, a: node("under-root", "math.add", {
    a: node("b-squared", "math.multiply", { a: b, b }),
    b: node("four-a-c", "math.multiply", { a: node("over", "math.subtract", { a: shine, b: DIELECTRIC }), b: 4 * DIELECTRIC }),
  }) }) });
  const solved = node("solved", "math.saturate", { value: node("over-two-a", "math.divide", { a: node("minus-b", "math.subtract", { a: root, b }), b: 2 * DIELECTRIC }) });
  // Less than a non-metal's reflection is no metal, whatever the equation gives.
  const metallic = node("metallic", "math.multiply", { a: solved, b: node("reflects", "math.step", { edge: DIELECTRIC, value: shine }) });
  const rest = node("non-metal", "math.oneMinus", { value: metallic });
  const fromDiffuse = node("from-diffuse", "math.divide", { a: node("diffuse-part", "math.multiply", { a: diffuse, b: kept }), b: node("non-metal-floor", "math.max", { a: rest, b: EPSILON }) });
  const fromSpecular = node("from-specular", "math.divide", {
    a: node("specular-part", "math.subtract", { a: specular, b: node("non-metal-reflection", "math.multiply", { a: rest, b: DIELECTRIC }) }),
    b: node("metal-floor", "math.max", { a: metallic, b: EPSILON }),
  });
  const mixed = node("mix", "math.mix", { a: fromDiffuse, b: fromSpecular, alpha: node("metallic-squared", "math.multiply", { a: metallic, b: metallic }) });
  return { metallic, baseColor: node("base-color", "math.saturate", { value: mixed }) };
}
