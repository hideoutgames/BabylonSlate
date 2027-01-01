import type { MaterialNodeDefinition } from "./catalog";
import type { MaterialGraphNode } from "./document";
import { componentCount, type MaterialValueType } from "./types";

/** What GLSL of one's own takes: numbers, and pictures as inputs. Cubes are for Cube Texture Sample alone. */
export type CustomGlslPinType = Exclude<MaterialValueType, "textureCube">;

export interface CustomGlslPin {
  id: string;
  name: string;
  type: CustomGlslPinType;
}

export interface CustomGlslInterface {
  inputs: CustomGlslPin[];
  outputs: CustomGlslPin[];
}

/** Pin IDs belong to graph links; names belong to the authored GLSL scope. */
export function customGlslInterface(properties: Record<string, unknown>): CustomGlslInterface {
  const read = (value: unknown): CustomGlslPin[] => Array.isArray(value)
    ? value.filter((pin): pin is CustomGlslPin => !!pin && typeof pin === "object"
      && typeof pin.id === "string" && typeof pin.name === "string"
      && ["float", "vec2", "vec3", "vec4", "texture"].includes(pin.type))
    : [];
  return { inputs: read(properties.inputs), outputs: read(properties.outputs) };
}

export function newCustomGlslProperties(): Record<string, unknown> {
  return {
    inputs: [{ id: "a", name: "A", type: "float" }, { id: "b", name: "B", type: "float" }],
    outputs: [{ id: "out", name: "Result", type: "float" }],
    body: "return A + B;",
  };
}

/** `dFdx`, `dFdy`, `fwidth` and their `Coarse` / `Fine` variants. */
const DERIVATIVE = /\b(?:dFdx|dFdy|fwidth)(?:Coarse|Fine)?\b/;
const FRAGMENT_ONLY = /\b(?:(?:dFdx|dFdy|fwidth)(?:Coarse|Fine)?|discard)\b/;

export function customGlslDefinition(node: MaterialGraphNode, base: MaterialNodeDefinition): MaterialNodeDefinition {
  const pins = customGlslInterface(node.properties);
  const code = glslWithoutComments(String(node.properties.body ?? ""));
  return {
    ...base,
    ...(DERIVATIVE.test(code) ? { requires: ["derivatives"] as const } : {}),
    inputs: pins.inputs.map((pin) => ({ ...pin, type: { kind: pin.type }, ...(pin.type === "texture" ? {} : { defaultValue: Array(componentCount(pin.type)).fill(0) as number[] }) })),
    outputs: pins.outputs.map((pin) => ({ ...pin, type: { kind: pin.type } })),
    // Derivatives and discard cannot be evaluated by the vertex shader.
    ...(FRAGMENT_ONLY.test(code) ? { stages: ["fragment"] as const } : {}),
  };
}

/** Blank out comments, keeping line breaks. An unterminated block comment is left in place. */
function glslWithoutComments(body: string): string {
  return body.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, " "));
}

const RESERVED = new Set("attribute const uniform varying layout centroid flat smooth noperspective break continue do for while switch case default if else in out inout float double int void bool true false invariant discard return mat2 mat3 mat4 vec2 vec3 vec4 ivec2 ivec3 ivec4 bvec2 bvec3 bvec4 uint uvec2 uvec3 uvec4 lowp mediump highp precision sampler2D samplerCube struct".split(" "));

export function customGlslInterfaceError(properties: Record<string, unknown>): string | null {
  const pins = customGlslInterface(properties);
  if (!Array.isArray(properties.inputs) || !Array.isArray(properties.outputs)
    || pins.inputs.length !== properties.inputs.length || pins.outputs.length !== properties.outputs.length) {
    return "A Custom GLSL input or output is not valid: each needs a name and a Float, Vector or Texture type. Delete it and add it again.";
  }
  if (!pins.outputs.length) return "Custom GLSL has no primary output. Set its Return Name and Return Type.";
  if (pins.outputs.some((pin) => pin.type === "texture")) return "Custom GLSL takes Textures only as inputs. Change the output's type, or make it an input.";
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const pin of [...pins.inputs, ...pins.outputs]) {
    if (!pin.id || ids.has(pin.id)) return "Two Custom GLSL inputs or outputs are the same pin. Delete one of them.";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(pin.name) || pin.name.startsWith("gl_") || pin.name.includes("__") || RESERVED.has(pin.name)) {
      return `"${pin.name}" cannot be a GLSL variable name. Rename it with letters, digits and underscores, not starting with a digit or gl_.`;
    }
    if (names.has(pin.name)) return `Custom GLSL declares "${pin.name}" more than once. Rename one of them.`;
    ids.add(pin.id);
    names.add(pin.name);
  }
  return null;
}

export function customGlslFunctionBodyError(body: string): string | null {
  if (!body.trim()) return "Custom GLSL has no Function Body. Write one that returns the primary output.";
  if (body.length > 16384) return "The Custom GLSL Function Body is longer than 16384 characters. Shorten it, or split it across nodes.";
  const code = glslWithoutComments(body);
  // The body sits inside a generated function; an open comment would swallow its closing brace.
  if (code.includes("/*")) return "The Custom GLSL Function Body has a block comment that never ends. Close it with */.";
  if (/#|\b(uniform|attribute|varying|precision|layout|[iu]?sampler(?:1D|2D|3D|Cube|2DRect|Buffer|2DMS)(?:Array)?(?:Shadow)?|gl_\w*)\b/.test(code)) {
    return "The Custom GLSL Function Body uses a shader global, a sampler declaration or a preprocessor directive. Use input and output pins instead.";
  }
  if (!/\breturn\b\s*[^;\s]/.test(code)) return "The Custom GLSL Function Body returns nothing. Return a value for the primary output.";
  let depth = 0;
  for (const char of code) {
    if (char === "{") depth++;
    if (char === "}" && --depth < 0) return "The Custom GLSL Function Body has a } with no matching {. Remove it, or add the missing {.";
  }
  return depth === 0 ? null : "The Custom GLSL Function Body has a { with no matching }. Add the missing }.";
}
