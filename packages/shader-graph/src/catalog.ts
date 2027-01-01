import { lowercaseShortPrepositions, UNITS_PER_METRE } from "@haptic/core";
import { QUALITY_SWITCH_PINS, QUALITY_SWITCH_TYPE, STATIC_SWITCH_PARAMETER_TYPE, STATIC_SWITCH_TYPE } from "./static-switch";
import { isNumericType, type MaterialValueType } from "./types";

/**
 * Surface shades a mesh; post-process shades a camera pass; particle shades GPUParticleSystem quads; text shades
 * 2D Text glyphs; decal shades the scene's opaque surfaces inside a Decal component's box, projected along its local
 * -Y; ui (User Interface) shades the quads of Scene Layer 2D components; portal cuts the opening of a Portal component,
 * which shows what lies through it.
 */
export type MaterialDomain = "surface" | "landscape" | "postProcess" | "particle" | "text" | "decal" | "ui" | "portal";

export function parseMaterialDomain(value: unknown): MaterialDomain {
  if (
    value === "postProcess" || value === "particle" || value === "landscape" || value === "text" || value === "decal" ||
    value === "ui" || value === "portal"
  ) {
    return value;
  }
  return "surface";
}

export type MaterialStage = "vertex" | "fragment";

/**
 * Device features a node needs. The render backend maps these onto engine caps
 * so an unsupported node reports a diagnostic instead of emitting bad source.
 */
export type MaterialCapability =
  | "derivatives"
  | "textureLod"
  | "sceneDepth"
  | "sceneNormal"
  | "vertexTexture";

/**
 * `wildcard` is a Named Reroute pin: it takes whatever type is wired into the declaration, Texture
 * included, with no conversion at the reroute (`createTypeResolver` gives it the concrete type).
 */
export type MaterialPinType =
  | { kind: MaterialValueType }
  | { kind: "generic"; group?: string }
  | { kind: "wildcard" };

export interface MaterialPinDefinition {
  id: string;
  /** Title Case display name (`.agents/rules/display-names.md`). */
  name: string;
  type: MaterialPinType;
  /** Literal used when nothing is wired in. Length matches the resolved type. */
  defaultValue?: number[];
  /** Required inputs raise `material.missingInput` when unwired and undefaulted. */
  required?: boolean;
  /** Renders the pin with a color swatch and color picker in Details. */
  colorHint?: boolean;
  /** Legal stages of an output, where they are fewer than its node's. */
  stages?: readonly MaterialStage[];
}

export interface MaterialNodeDefinition {
  type: string;
  title: string;
  category: string;
  /** Additional names, operators and formulas accepted by Add Node search. */
  searchAliases?: readonly string[];
  /** Legal domains. Undefined means the node works in every domain; Landscape takes Surface's unless `notInLandscape`. */
  domains?: readonly MaterialDomain[];
  /** A Surface node a Landscape Material cannot use. */
  notInLandscape?: boolean;
  /** Legal stages. Undefined means the node works in both. */
  stages?: readonly MaterialStage[];
  requires?: readonly MaterialCapability[];
  inputs: readonly MaterialPinDefinition[];
  outputs: readonly MaterialPinDefinition[];
  /** Relative ALU weight used by cost classification, not a time estimate. */
  cost: number;
  /** Texture fetches contributed by one instance of this node. */
  samples?: number;
  /** Terminal node for its domain. */
  terminal?: MaterialDomain;
}

const GENERIC: MaterialPinType = { kind: "generic" };
const FLOAT: MaterialPinType = { kind: "float" };
const VEC2: MaterialPinType = { kind: "vec2" };
const VEC3: MaterialPinType = { kind: "vec3" };
const VEC4: MaterialPinType = { kind: "vec4" };
const TEXTURE: MaterialPinType = { kind: "texture" };
const CUBE_TEXTURE: MaterialPinType = { kind: "textureCube" };
const WILDCARD: MaterialPinType = { kind: "wildcard" };

/** A Named Reroute declaration: one input of any type, no output, named `properties.name`. */
export const NAMED_REROUTE_DECLARATION_TYPE = "reroute.declaration";
/** A Named Reroute usage: one output carrying its declaration's input (`properties.declarationId`). */
export const NAMED_REROUTE_USAGE_TYPE = "reroute.usage";

export const PER_INSTANCE_RANDOM_TYPE = "input.perInstanceRandom";

export function isNamedRerouteDeclarationType(type: string): boolean {
  return type === NAMED_REROUTE_DECLARATION_TYPE;
}

export function isNamedRerouteUsageType(type: string): boolean {
  return type === NAMED_REROUTE_USAGE_TYPE;
}

/** A declaration's trimmed name, or "" when blank. */
export function namedRerouteName(node: { properties: Readonly<Record<string, unknown>> }): string {
  return typeof node.properties.name === "string" ? node.properties.name.trim() : "";
}

/** The declaration node id a usage reads, or "" when unset. */
export function namedRerouteDeclarationId(node: { properties: Readonly<Record<string, unknown>> }): string {
  return typeof node.properties.declarationId === "string" ? node.properties.declarationId : "";
}

const MATERIAL_SEARCH_ALIASES: Readonly<Record<string, readonly string[]>> = {
  "math.add": ["+","a + b","plus","sum","linear dodge","blend mode","blend linear dodge"],
  "math.subtract": ["-","−","a - b","minus"],
  "math.multiply": ["*","×","·","a * b","a × b","product","blend multiply"],
  "math.divide": ["/","÷","a / b","quotient"],
  "math.negate": ["-","−","-x","negation"],
  "math.reciprocal": ["1/x","1 / x","inverse"],
  "math.radians": ["radians(x)","deg2rad","x * pi / 180","radians"],
  "math.degrees": ["degrees(x)","rad2deg","x * 180 / pi","degrees"],
  "math.sin": ["sin","sin(x)","sine"],
  "math.cos": ["cos","cos(x)","cosine"],
  "math.tan": ["tan","tan(x)","tangent"],
  "math.asin": ["asin","asin(x)","inverse sine","arcsine"],
  "math.acos": ["acos","acos(x)","inverse cosine","arccosine"],
  "math.atan": ["atan","atan(x)","inverse tangent","arctangent"],
  "math.atan2": ["atan2","atan2(y,x)","arctangent 2"],
  "math.sinDegrees": ["sin","sind","sine degrees"],
  "math.cosDegrees": ["cos","cosd","cosine degrees"],
  "math.tanDegrees": ["tan","tand","tangent degrees"],
  "math.asinDegrees": ["asin","asind","arcsine degrees"],
  "math.acosDegrees": ["acos","acosd","arccosine degrees"],
  "math.atanDegrees": ["atan","atand","arctangent degrees"],
  "math.atan2Degrees": ["atan2","atan2d","arctangent 2 degrees"],
  "math.pow": ["^","**","pow","pow(a,b)","a^b","a**b"],
  "math.exp": ["exp","exp(x)","e^x"],
  "math.exp2": ["exp2","exp2(x)","2^x","exponential 2"],
  "math.log": ["log","ln","log(x)","ln(x)"],
  "math.log2": ["log2","log2(x)","logarithm 2"],
  "math.log10": ["log10","log10(x)","decimal logarithm","logarithm 10"],
  "math.biasScale": ["bias","scale and bias","(x + bias) * scale","pack normal"],
  "math.sqrt": ["√","sqrt","sqrt(x)","√x"],
  "math.inverseSqrt": ["inversesqrt","rsqrt","1/sqrt(x)","1/√x"],
  "math.abs": ["abs","abs(x)","|x|"],
  "math.sign": ["sign(x)","sgn"],
  "math.floor": ["floor(x)","⌊x⌋"],
  "math.ceil": ["ceil","ceil(x)","⌈x⌉"],
  "math.round": ["round(x)"],
  "math.fract": ["fract","frac","fract(x)","x-floor(x)"],
  "math.truncate": ["trunc","trunc(x)","integer part","remove decimals","int"],
  "math.mod": ["%","mod","fmod","a % b","mod(a,b)","remainder"],
  "math.min": ["min","min(a,b)","darken","blend darken"],
  "math.max": ["max","max(a,b)","lighten","blend lighten"],
  "math.clamp": ["clamp(x,min,max)"],
  "math.mix": ["lerp","mix(a,b,t)","lerp(a,b,t)","a+(b-a)*t","linear interpolate"],
  "math.step": ["step(edge,x)"],
  "math.smoothstep": ["smoothstep","smoothstep(a,b,x)"],
  "vector.normalize": ["normalize(x)","x/length(x)"],
  "vector.reflect": ["reflect(i,n)"],
  // Names from other engines and shading languages.
  "math.oneMinus": ["1-x","1 - x","one minus","invert","complement","oneminus"],
  "math.remap": ["remap(x,a,b,c,d)","map range","remap range","fit","remap value range"],
  "math.sphereMask": ["spheremask","radial mask","distance mask","falloff","circle mask","radial gradient"],
  "math.saturate": ["clamp(x,0,1)","saturate(x)","clamp01","clamp 0 1"],
  "vector.combine": ["append","make","merge","make vector","float2","float3","float4"],
  "vector.split": ["break","separate","components","break vector"],
  "vector.mask": ["mask","component mask","channel"],
  "vector.swizzle": ["reorder","rearrange","channels","xzy","bgr"],
  "input.objectPosition": ["object position ws","bounds center","object center"],
  "input.perInstanceRandom": ["random per instance","object random","actor random","random value","variation","vary","seed"],
  "input.objectPivot": ["actor position","pivot","object origin","actor position ws","object pivot point"],
  "input.objectBounds": ["object size","bounding box","box extent","object local bounds"],
  "input.objectRadius": ["bounding sphere","bounds radius"],
  "input.screenUv": ["screen position","pixel position","viewport uv"],
  "texture.triplanar": ["tri-planar","world aligned texture","box mapping"],
  "vector.length": ["magnitude","length(x)"],
  "vector.cross": ["cross","cross(a,b)","a × b"],
  "logic.select": ["if","branch","ternary","switch","condition ? a : b"],
  "vector.append": ["append","join","concatenate","make vector","combine"],
  "vector.deriveNormalZ": ["reconstruct normal","normal from xy","two channel normal"],
  "vector.rotateAboutAxis": ["rotate","spin","world position offset","turn"],
  "space.transformVector": ["transform","transform vector","change space","tangent to world","world to tangent","world to view","local to world","world to local"],
  "space.transformPosition": ["transform position","change space","local to world","world to local","world to view"],
  "color.hueShift": ["hue","rotate hue","recolor"],
  "color.blackBody": ["temperature","kelvin","fire","heat","lava"],
  "input.objectOrientation": ["up vector","object up","object rotation"],
  "input.objectScale": ["object size","world scale"],
  "input.reflectionVector": ["reflection","reflected view","cubemap","reflect camera","reflection vector ws"],
  "input.twoSidedSign": ["front face","back face","two sided","inside"],
  "logic.if": ["compare","branch","switch","a > b","a = b","a < b"],
  "logic.staticSwitch": ["switch","branch","compile time","static bool"],
  "logic.qualitySwitch": ["quality level","scalability","material quality level","low","medium","high","ultra"],
  "param.staticSwitch": ["switch parameter","static bool parameter","feature toggle","variant","permutation"],
  "logic.equal": ["=","==","===","a == b","compare"],
  "logic.notEqual": ["!=","!==","≠","a != b","compare"],
  "logic.lessThan": ["<","a < b","compare"],
  "logic.greaterThan": [">","a > b","compare"],
  "logic.lessOrEqual": ["<=","≤","a <= b","compare"],
  "logic.greaterOrEqual": [">=","≥","a >= b","compare"],
  "logic.and": ["&&","and","both"],
  "logic.or": ["||","or","either"],
  "logic.not": ["!","not","invert mask"],
  "texture.panner": ["scroll","scroll uv","pan"],
  "texture.size": ["texture property","texel size","texture width","texture height","texture resolution","texture dimensions"],
  "texture.rotator": ["rotate uv","spin"],
  "texture.bumpOffset": ["parallax","parallax mapping","height map","fake depth","relief"],
  "texture.flipbook": ["sprite sheet","sub uv","animation frames","atlas"],
  "shading.normalBlend": ["blend normals","combine normals","detail normal","blend angle corrected normals"],
  "color.luminance": ["brightness","luma","grayscale","greyscale"],
  "color.contrast": ["cheap contrast","cheap contrast rgb"],
  "color.posterize": ["quantize","steps","banding"],
  "color.blendScreen": ["screen","blend mode"],
  "color.blendOverlay": ["overlay","blend mode"],
  "color.blendColorBurn": ["burn","blend mode"],
  "color.blendColorDodge": ["dodge","blend mode"],
  "color.blendDifference": ["difference","blend mode"],
  "color.blendExclusion": ["exclusion","blend mode"],
  "color.blendHardLight": ["hard light","blend mode"],
  "color.blendSoftLight": ["soft light","blend mode"],
  "color.blendLinearBurn": ["linear burn","burn","blend mode"],
  "color.blendLinearLight": ["linear light","blend mode"],
  "color.blendPinLight": ["pin light","blend mode"],
  "color.rgbToHsl": ["hsv","hue","saturation","rgb to hsv"],
  "color.hslToRgb": ["hsv","hue","saturation","hsv to rgb"],
  "texture.transformUv": ["tiling","offset","scale uv","tile"],
  "texture.sample": ["texture 2d","sample texture","tex2d","texture2d"],
  "texture.sampleLod": ["texture 2d lod","sample level","mip"],
  "texture.sampleBias": ["mip bias","mip value mode","mipmap bias","tex2dbias","sharpen texture","blur texture"],
  "texture.sampleDerivatives": ["mip value mode","derivative","texture 2d grad","tex2dgrad","texturegrad","gradient sample","ddx ddy","no seams"],
  "texture.sampleCube": ["cubemap","cube map","texture cube","texcube","texture sample parameter cube","environment map","reflection map","skybox","hdri"],
  "input.uv": ["texcoord","texture coordinate","uv0","uv1"],
  "input.viewDirection": ["camera vector","view vector","eye","camera vector ws"],
  "input.worldPosition": ["absolute world position","position ws"],
  "input.vertexColor": ["vertex colour","color attribute"],
  "input.particlePosition": ["particle position ws","particle location"],
  "input.particleDirection": ["particle velocity"],
  "input.particleSpeed": ["particle velocity"],
  "input.particleRelativeTime": ["particle age","normalized age","particle life","lifetime"],
  "input.dynamicParameter": ["dynamic material parameter","particle parameter"],
  "input.particleSize": ["particle width","particle height","particle radius"],
  "input.time": ["game time","seconds","elapsed"],
  "shading.fresnel": ["rim","rim light","edge glow"],
  "shading.normalMap": ["unpack normal","tangent normal","bump"],
  "color.desaturate": ["saturation","grayscale","greyscale","luminance","desaturation"],
  "color.gradient": ["ramp","color ramp","gradient map"],
  "param.float": ["scalar parameter","float property"],
  "param.color": ["color property","tint","vector parameter"],
  "param.texture": ["texture object","texture 2d property","sampler"],
  "param.textureCube": ["texture object","cubemap","cube map","cubemap property","texture sample parameter cube","environment map","reflection map","skybox","hdri"],
  "custom.glsl": ["custom expression","custom function","code","shader code"],
  "noise.perlin": ["gradient noise","noise"],
  "const.color": ["rgb","colour"],
  "derivative.fwidth": ["fwidth","filter width"],
  "input.cameraPosition": ["camera position ws"],
  "input.worldNormal": ["vertex normal ws","pixel normal ws"],
  "input.worldTangent": ["vertex tangent ws"],
  "input.screenSize": ["view size"],
  "const.float": ["constant"],
  "const.vec2": ["constant 2 vector"],
  "const.vec3": ["constant 3 vector"],
  "const.vec4": ["constant 4 vector"],
  "function.call": ["material function call"],
};

/**
 * Generic math node. Inputs default to `0` unless `defaults` names another
 * value: a divisor, exponent or upper bound of `0` would make an unwired node
 * undefined (division by zero, `pow(0, 0)`, an empty Clamp or Remap range).
 */
function generic(
  type: string,
  title: string,
  category: string,
  inputs: readonly string[],
  cost = 1,
  defaults: Readonly<Record<string, number>> = {},
): MaterialNodeDefinition {
  return {
    type,
    title,
    category,
    searchAliases: MATERIAL_SEARCH_ALIASES[type],
    cost,
    inputs: inputs.map((id) => ({
      id,
      name: titleCasePin(id),
      type: GENERIC,
      defaultValue: [defaults[id] ?? 0],
    })),
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  };
}

function unaryGeneric(
  type: string,
  title: string,
  category = "Math",
  cost = 1,
  defaultValue = 0,
): MaterialNodeDefinition {
  return generic(type, title, category, ["value"], cost, { value: defaultValue });
}

/** A blend of two colors, per channel. `blend` starts at the value that leaves Base as it is. */
function blendMode(type: string, title: string, cost: number, blend: number): MaterialNodeDefinition {
  return generic(type, title, "Color", ["base", "blend"], cost, { blend });
}

function titleCasePin(id: string): string {
  const spaced = id.replace(/([a-z0-9])([A-Z])/g, "$1 $2");
  return lowercaseShortPrepositions(spaced.charAt(0).toUpperCase() + spaced.slice(1));
}

const CONSTANT_NODES: MaterialNodeDefinition[] = [
  {
    type: "const.float",
    title: "Float",
    category: "Constants",
    searchAliases: ["V1", "Vec1", "Vector 1", "Scalar"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "const.vec2",
    title: "Vector2",
    category: "Constants",
    searchAliases: ["V2", "Vec2", "Float2"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC2 }],
  },
  {
    type: "const.vec3",
    title: "Vector3",
    category: "Constants",
    searchAliases: ["V3", "Vec3", "Float3"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC3 }],
  },
  {
    type: "const.vec4",
    title: "Vector4",
    category: "Constants",
    searchAliases: ["V4", "Vec4", "Float4"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC4 }],
  },
  {
    type: "const.color",
    title: "Color",
    category: "Constants",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC3, colorHint: true }],
  },
  {
    type: STATIC_SWITCH_PARAMETER_TYPE,
    title: "Static Switch Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [
      { id: "whenTrue", name: "True", type: GENERIC, defaultValue: [0] },
      { id: "whenFalse", name: "False", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "param.float",
    title: "Float Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "param.vec2",
    title: "Vector2 Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC2 }],
  },
  {
    type: "param.vec3",
    title: "Vector3 Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC3 }],
  },
  {
    // Four raw components. A Color Parameter's RGB is converted from sRGB to linear; this is passed as it is.
    type: "param.vec4",
    title: "Vector4 Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: VEC4 }],
  },
  {
    type: "param.color",
    title: "Color Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [
      { id: "out", name: "RGBA", type: VEC4, colorHint: true },
      { id: "rgb", name: "RGB", type: VEC3, colorHint: true },
      { id: "a", name: "A", type: FLOAT },
    ],
  },
  {
    type: "param.texture",
    title: "Texture Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: TEXTURE }],
  },
  {
    type: "param.textureCube",
    title: "Cube Texture Parameter",
    category: "Parameter",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: CUBE_TEXTURE }],
  },
  {
    // Outputs follow the selected parameter's type (`materialGlobalParameterDefinition`).
    type: "global.parameter",
    title: "Global Parameter",
    category: "Parameter",
    searchAliases: ["Global", "Global Parameter Collection"],
    cost: 0,
    inputs: [],
    outputs: [],
  },
];

const INPUT_NODES: MaterialNodeDefinition[] = [
  { type: "input.vertexNormal", title: "Vertex Normal (Local)", category: "Input", domains: ["surface"], cost: 0, inputs: [], outputs: [{ id: "normal", name: "Normal", type: VEC3 }] },
  { type: "input.vertexPosition", title: "Vertex Position (Local)", category: "Input", domains: ["surface"], cost: 0, inputs: [], outputs: [{ id: "position", name: "Position", type: VEC3 }] },
  {
    // Mesh, particle quad, glyph and User Interface element UVs, and a decal's projected coordinates (its box's local X
    // and Z, 0 to 1). A post-process quad has no UV attribute; it reads Screen UV instead.
    type: "input.uv",
    title: "UV",
    category: "Input",
    domains: ["surface", "particle", "text", "decal", "ui", "portal"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "uv", name: "UV", type: VEC2 }],
  },
  {
    type: "input.time",
    title: "Time",
    category: "Input",
    cost: 0,
    inputs: [],
    outputs: [{ id: "time", name: "Time", type: FLOAT }],
  },
  {
    type: "input.waterSurface",
    title: "Water Surface",
    category: "Input",
    searchAliases: ["water", "foam", "shore", "waves", "flow"],
    domains: ["surface"],
    inputs: [],
    outputs: [
      { id: "waveHeight", name: "Wave Height", type: FLOAT },
      { id: "bankDistance", name: "Bank Distance", type: FLOAT },
      { id: "waterDepth", name: "Water Depth", type: FLOAT },
      { id: "time", name: "Simulation Time", type: FLOAT },
      { id: "flow", name: "Local Flow", type: VEC3 },
    ],
    cost: 0,
  },
  {
    // The FFT ocean for Custom Material water: the water mesh keeps a static rest grid and the graph applies the waves
    // (Offset into World Position Offset); Normal, Wave Height, Crest Foam and Subsurface are per pixel where the fragment
    // reads them.
    type: "input.waterWaves",
    title: "Water Waves",
    category: "Input",
    searchAliases: ["water", "waves", "gerstner", "swell", "ocean", "displacement", "fft", "whitecap", "foam", "normal", "subsurface", "scattering"],
    domains: ["surface"],
    inputs: [],
    outputs: [
      { id: "offset", name: "Offset", type: VEC3 },
      { id: "height", name: "Wave Height", type: FLOAT },
      { id: "normal", name: "Normal", type: VEC3 },
      { id: "crestFoam", name: "Crest Foam", type: FLOAT, stages: ["fragment"] },
      { id: "subsurface", name: "Subsurface", type: FLOAT, stages: ["fragment"] },
      { id: "time", name: "Simulation Time", type: FLOAT },
    ],
    cost: 8,
  },
  {
    // The water nodes shade Custom Material water as built-in water does; on other meshes they output neutral values.
    type: "input.waterColors",
    title: "Water Colors",
    category: "Input",
    searchAliases: ["water", "color", "shallow", "deep", "foam", "opacity", "tint", "light", "brightness"],
    domains: ["surface"],
    stages: ["fragment"],
    inputs: [],
    outputs: [
      { id: "shallowColor", name: "Shallow Color", type: VEC3, colorHint: true },
      { id: "deepColor", name: "Deep Color", type: VEC3, colorHint: true },
      { id: "foamColor", name: "Foam Color", type: VEC3, colorHint: true },
      { id: "opacity", name: "Opacity", type: FLOAT },
      { id: "sceneLight", name: "Scene Light", type: FLOAT },
    ],
    cost: 0,
  },
  {
    type: "input.waterFoam",
    title: "Water Foam",
    category: "Input",
    searchAliases: ["water", "foam", "whitecap", "shore", "shoreline", "contact", "ocean"],
    domains: ["surface"],
    stages: ["fragment"],
    inputs: [],
    outputs: [
      { id: "foam", name: "Foam", type: FLOAT },
      { id: "crestFoam", name: "Crest Foam", type: FLOAT },
      { id: "shoreFoam", name: "Shore Foam", type: FLOAT },
      { id: "contactFoam", name: "Contact Foam", type: FLOAT },
    ],
    cost: 6,
  },
  {
    type: "input.waterDepthFade",
    title: "Water Depth Fade",
    category: "Input",
    searchAliases: ["water", "depth", "fade", "shallow", "shoreline", "absorption", "soft", "transmittance", "clear"],
    domains: ["surface"],
    stages: ["fragment"],
    inputs: [{ id: "distance", name: "Distance", type: FLOAT }],
    outputs: [
      { id: "depth", name: "Depth", type: FLOAT },
      { id: "fade", name: "Fade", type: FLOAT },
      { id: "transmittance", name: "Transmittance", type: VEC3 },
      { id: "edgeFade", name: "Edge Fade", type: FLOAT },
      { id: "scatter", name: "Shallow Scatter", type: FLOAT },
    ],
    cost: 4,
  },
  {
    type: "input.waterSceneColor",
    title: "Water Scene Color",
    category: "Input",
    searchAliases: ["water", "scene", "refraction", "behind", "underwater", "background", "screen"],
    domains: ["surface"],
    stages: ["fragment"],
    inputs: [
      { id: "normal", name: "Normal", type: VEC3 },
      { id: "refraction", name: "Refraction", type: FLOAT },
    ],
    outputs: [
      { id: "color", name: "Color", type: VEC3, colorHint: true },
      { id: "available", name: "Available", type: FLOAT },
    ],
    cost: 6,
  },
  {
    type: "input.waterReflection",
    title: "Water Reflection",
    category: "Input",
    searchAliases: ["water", "reflection", "sky", "environment", "fresnel", "mirror", "ssr"],
    domains: ["surface"],
    stages: ["fragment"],
    inputs: [
      { id: "normal", name: "Normal", type: VEC3 },
      { id: "roughness", name: "Roughness", type: FLOAT },
    ],
    outputs: [
      { id: "color", name: "Color", type: VEC3, colorHint: true },
      { id: "fresnel", name: "Fresnel", type: FLOAT },
      { id: "shadingNormal", name: "Normal", type: VEC3 },
      { id: "shadingRoughness", name: "Roughness", type: FLOAT },
      { id: "sparkle", name: "Sparkle", type: FLOAT },
    ],
    cost: 10,
  },
  {
    type: "input.vertexColor",
    title: "Vertex Color",
    category: "Input",
    domains: ["surface"],
    cost: 0,
    inputs: [],
    outputs: [
      { id: "color", name: "RGBA", type: VEC4, colorHint: true },
      { id: "rgb", name: "RGB", type: VEC3, colorHint: true },
      { id: "a", name: "A", type: FLOAT },
    ],
  },
  {
    // The middle of what the mesh's component draws, in the scene: the same for every pixel of one mesh or instance.
    type: "input.objectPosition",
    title: "Object Position",
    category: "Input",
    domains: ["surface", "decal"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "position", name: "Position", type: VEC3 }],
  },
  {
    // Each component's own number, the same wherever it is read: an attribute of what draws it (`instance-parameters.ts`).
    type: PER_INSTANCE_RANDOM_TYPE,
    title: "Per Instance Random",
    category: "Input",
    domains: ["surface"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "random", name: "Random", type: FLOAT }],
  },
  {
    type: "input.objectPivot",
    title: "Object Pivot",
    category: "Input",
    domains: ["surface", "decal"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "position", name: "Position", type: VEC3 }],
  },
  {
    type: "input.objectBounds",
    title: "Object Bounds",
    category: "Input",
    domains: ["surface"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "extent", name: "Extent", type: VEC3 }],
  },
  {
    type: "input.objectRadius",
    title: "Object Radius",
    category: "Input",
    domains: ["surface"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "radius", name: "Radius", type: FLOAT }],
  },
  {
    type: "input.objectOrientation",
    title: "Object Orientation",
    category: "Input",
    domains: ["surface"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "up", name: "Up", type: VEC3 }],
  },
  {
    type: "input.objectScale",
    title: "Object Scale",
    category: "Input",
    domains: ["surface"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "scale", name: "Scale", type: VEC3 }],
  },
  {
    type: "input.reflectionVector",
    title: "Reflection Vector",
    category: "Input",
    domains: ["surface", "decal"],
    cost: 2,
    // No default: unwired, the surface's own normal.
    inputs: [{ id: "normal", name: "Normal", type: VEC3 }],
    outputs: [{ id: "direction", name: "Direction", type: VEC3 }],
  },
  {
    type: "input.twoSidedSign",
    title: "Two Sided Sign",
    category: "Input",
    domains: ["surface"],
    stages: ["fragment"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "sign", name: "Sign", type: FLOAT }],
  },
  {
    type: "input.worldPosition",
    title: "World Position",
    category: "Input",
    domains: ["surface", "decal", "portal"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "position", name: "Position", type: VEC3 }],
  },
  {
    type: "input.worldNormal",
    title: "World Normal",
    category: "Input",
    domains: ["surface", "decal"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "normal", name: "Normal", type: VEC3 }],
  },
  {
    type: "input.worldTangent",
    title: "World Tangent",
    category: "Input",
    domains: ["surface", "decal"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "tangent", name: "Tangent", type: VEC3 }],
  },
  {
    type: "input.viewDirection",
    title: "View Direction",
    category: "Input",
    domains: ["surface", "decal"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "direction", name: "Direction", type: VEC3 }],
  },
  {
    type: "input.cameraPosition",
    title: "Camera Position",
    category: "Input",
    domains: ["surface", "postProcess", "decal"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "position", name: "Position", type: VEC3 }],
  },
  {
    // The pixel's place on the screen, 0 to 1 from the top left, in every domain.
    type: "input.screenUv",
    title: "Screen UV",
    category: "Input",
    stages: ["fragment"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "uv", name: "UV", type: VEC2 }],
  },
  {
    // In a Surface Material: the solid scene behind it, which its view copies for it (`material-scene-color.ts`). It needs
    // a Blend Mode that draws after that (`material.sceneColorBlend`); a Landscape has none.
    type: "input.sceneColor",
    title: "Scene Color",
    category: "Input",
    searchAliases: ["behind", "background", "glass", "refraction", "screen texture", "grab pass", "heat haze"],
    domains: ["surface", "postProcess"],
    notInLandscape: true,
    stages: ["fragment"],
    cost: 2,
    samples: 1,
    inputs: [{ id: "uv", name: "UV", type: VEC2 }],
    outputs: [
      { id: "color", name: "RGBA", type: VEC4, colorHint: true },
      { id: "rgb", name: "RGB", type: VEC3, colorHint: true },
      { id: "a", name: "A", type: FLOAT },
    ],
  },
  {
    // The reflection a Mirror component drew, read at the surface's own screen position; black on any other mesh.
    type: "input.mirrorReflection",
    title: "Mirror Reflection",
    category: "Input",
    searchAliases: ["mirror", "reflection", "planar", "reflect", "ripple"],
    domains: ["surface"],
    stages: ["fragment"],
    cost: 3,
    samples: 1,
    inputs: [{ id: "offset", name: "Offset", type: VEC2, defaultValue: [0, 0] }],
    outputs: [{ id: "color", name: "Color", type: VEC3, colorHint: true }],
  },
  {
    type: "input.environmentSample",
    title: "Environment Sample",
    category: "Input",
    domains: ["surface", "postProcess"],
    stages: ["fragment"],
    cost: 2,
    samples: 1,
    inputs: [
      { id: "direction", name: "Direction", type: VEC3, defaultValue: [0, 0, 1] },
      { id: "roughness", name: "Roughness", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "color", name: "Linear Radiance", type: VEC3, colorHint: true }],
  },
  {
    // In a Surface Material: the scene behind the surface, which the view draws late (`readsSceneDepth`). A Landscape is
    // what other surfaces read the depth of, so it cannot be drawn after it.
    type: "input.sceneDepth",
    title: "Scene Depth",
    category: "Input",
    searchAliases: ["behind", "background", "z buffer"],
    domains: ["surface", "postProcess"],
    notInLandscape: true,
    stages: ["fragment"],
    requires: ["sceneDepth"],
    cost: 2,
    samples: 1,
    inputs: [{ id: "uv", name: "UV", type: VEC2 }],
    outputs: [
      { id: "depth", name: "Depth", type: FLOAT },
      { id: "distance", name: "Distance", type: FLOAT },
    ],
  },
  {
    type: "input.pixelDepth",
    title: "Pixel Depth",
    category: "Input",
    searchAliases: ["surface depth", "camera distance", "view depth", "z"],
    domains: ["surface"],
    stages: ["fragment"],
    cost: 2,
    inputs: [],
    outputs: [
      { id: "depth", name: "Depth", type: FLOAT },
      { id: "distance", name: "Distance", type: FLOAT },
    ],
  },
  {
    type: "input.depthFade",
    title: "Depth Fade",
    category: "Input",
    searchAliases: ["foam", "shoreline", "contact", "intersection", "soft", "edge", "behind", "force field"],
    domains: ["surface"],
    notInLandscape: true,
    stages: ["fragment"],
    requires: ["sceneDepth"],
    cost: 4,
    samples: 1,
    inputs: [{ id: "distance", name: "Distance", type: FLOAT, defaultValue: [100] }],
    outputs: [{ id: "fade", name: "Fade", type: FLOAT }],
  },
  {
    type: "input.sceneNormal",
    title: "Scene Normal",
    category: "Input",
    domains: ["postProcess"],
    stages: ["fragment"],
    requires: ["sceneNormal"],
    cost: 2,
    samples: 1,
    inputs: [{ id: "uv", name: "UV", type: VEC2 }],
    outputs: [{ id: "normal", name: "Normal", type: VEC3 }],
  },
  {
    type: "input.screenSize",
    title: "Screen Size",
    category: "Input",
    // Babylon's block exists in the fragment stage only.
    stages: ["fragment"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "size", name: "Size", type: VEC2 }],
  },
  {
    type: "input.particleColor",
    title: "Particle Color",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 0,
    inputs: [],
    outputs: [
      { id: "color", name: "RGBA", type: VEC4, colorHint: true },
      { id: "rgb", name: "RGB", type: VEC3, colorHint: true },
      { id: "a", name: "A", type: FLOAT },
    ],
  },
  // The particle a pixel belongs to, the same over all of it.
  {
    type: "input.particlePosition",
    title: "Particle Position",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "position", name: "Position", type: VEC3 }],
  },
  {
    type: "input.particleDirection",
    title: "Particle Direction",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "direction", name: "Direction", type: VEC3 }],
  },
  {
    type: "input.particleSpeed",
    title: "Particle Speed",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 1,
    inputs: [],
    outputs: [{ id: "speed", name: "Speed", type: FLOAT }],
  },
  {
    type: "input.particleRelativeTime",
    title: "Particle Relative Time",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "time", name: "Time", type: FLOAT }],
  },
  {
    type: "input.particleSize",
    title: "Particle Size",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 0,
    inputs: [],
    outputs: [{ id: "size", name: "Size", type: VEC2 }],
  },
  {
    type: "input.dynamicParameter",
    title: "Dynamic Parameter",
    category: "Input",
    domains: ["particle"],
    stages: ["fragment"],
    cost: 0,
    inputs: [{ id: "default", name: "Default Value", type: VEC4, defaultValue: [1, 1, 1, 1] }],
    outputs: [1, 2, 3, 4].map((number) => ({ id: `param${number}`, name: `Param ${number}`, type: FLOAT })),
  },
];

const MATH_NODES: MaterialNodeDefinition[] = [
  generic("math.add", "Add", "Math", ["a", "b"]),
  generic("math.subtract", "Subtract", "Math", ["a", "b"]),
  // B = 1 is the identity: a Multiply with only A wired passes A through instead of going black.
  generic("math.multiply", "Multiply", "Math", ["a", "b"], 1, { b: 1 }),
  generic("math.divide", "Divide", "Math", ["a", "b"], 1, { b: 1 }),
  unaryGeneric("math.negate", "Negate"),
  unaryGeneric("math.reciprocal", "Reciprocal", "Math", 1, 1),
  unaryGeneric("math.radians", "Degrees to Radians"),
  unaryGeneric("math.degrees", "Radians to Degrees"),
  unaryGeneric("math.sin", "Sine (Radians)", "Math", 2),
  unaryGeneric("math.sinDegrees", "Sine (Degrees)", "Math", 3),
  unaryGeneric("math.cos", "Cosine (Radians)", "Math", 2),
  unaryGeneric("math.cosDegrees", "Cosine (Degrees)", "Math", 3),
  unaryGeneric("math.tan", "Tangent (Radians)", "Math", 3),
  unaryGeneric("math.tanDegrees", "Tangent (Degrees)", "Math", 4),
  unaryGeneric("math.asin", "Arcsine (Radians)", "Math", 3),
  unaryGeneric("math.asinDegrees", "Arcsine (Degrees)", "Math", 4),
  unaryGeneric("math.acos", "Arccosine (Radians)", "Math", 3),
  unaryGeneric("math.acosDegrees", "Arccosine (Degrees)", "Math", 4),
  unaryGeneric("math.atan", "Arctangent (Radians)", "Math", 3),
  unaryGeneric("math.atanDegrees", "Arctangent (Degrees)", "Math", 4),
  generic("math.atan2", "Arctangent 2 (Radians)", "Math", ["y", "x"], 4, { x: 1 }),
  generic("math.atan2Degrees", "Arctangent 2 (Degrees)", "Math", ["y", "x"], 5, { x: 1 }),
  generic("math.pow", "Power", "Math", ["base", "exponent"], 3, { exponent: 1 }),
  unaryGeneric("math.exp", "Exponential", "Math", 2),
  unaryGeneric("math.exp2", "Exponential (Base 2)", "Math", 2),
  unaryGeneric("math.log", "Logarithm", "Math", 2, 1),
  unaryGeneric("math.log2", "Logarithm (Base 2)", "Math", 2, 1),
  unaryGeneric("math.log10", "Logarithm (Base 10)", "Math", 2, 1),
  unaryGeneric("math.sqrt", "Square Root", "Math", 2),
  unaryGeneric("math.inverseSqrt", "Inverse Square Root", "Math", 2, 1),
  unaryGeneric("math.abs", "Absolute"),
  unaryGeneric("math.sign", "Sign"),
  unaryGeneric("math.floor", "Floor"),
  unaryGeneric("math.ceil", "Ceiling"),
  unaryGeneric("math.round", "Round"),
  unaryGeneric("math.fract", "Fraction"),
  // Toward zero, sign(x) × floor(|x|): -2.7 becomes -2, where Floor gives -3.
  unaryGeneric("math.truncate", "Truncate", "Math", 2),
  generic("math.mod", "Modulo", "Math", ["a", "b"], 2, { b: 1 }),
  generic("math.min", "Minimum", "Math", ["a", "b"]),
  generic("math.max", "Maximum", "Math", ["a", "b"]),
  generic("math.clamp", "Clamp", "Math", ["value", "min", "max"], 2, { max: 1 }),
  unaryGeneric("math.saturate", "Saturate"),
  unaryGeneric("math.oneMinus", "One Minus"),
  generic("math.mix", "Mix", "Math", ["a", "b", "alpha"], 2, { b: 1, alpha: 0.5 }),
  generic("math.step", "Step", "Math", ["edge", "value"]),
  generic(
    "math.smoothstep",
    "Smooth Step",
    "Math",
    ["edgeA", "edgeB", "value"],
    3,
    { edgeB: 1 },
  ),
  // Its defaults turn -1 to 1 into 0 to 1.
  generic("math.biasScale", "Constant Bias Scale", "Math", ["value", "bias", "scale"], 1, { bias: 1, scale: 0.5 }),
  generic("math.remap", "Remap", "Math", ["value", "fromMin", "fromMax", "toMin", "toMax"], 3, { fromMax: 1, toMax: 1 }),
  {
    // Unreal's SphereMask with Hardness 0 to 1: saturate((1 - |A - B| / Radius) / (1 - Hardness)), 1 at B, 0 at Radius.
    type: "math.sphereMask",
    title: "Sphere Mask",
    category: "Math",
    cost: 6,
    inputs: [
      { id: "a", name: "A", type: GENERIC, defaultValue: [0] },
      { id: "b", name: "B", type: GENERIC, defaultValue: [0] },
      { id: "radius", name: "Radius", type: FLOAT, defaultValue: [0.5] },
      { id: "hardness", name: "Hardness", type: FLOAT, defaultValue: [0.5] },
    ],
    outputs: [{ id: "out", name: "Mask", type: FLOAT }],
  },
];

const NOISE_NODES: MaterialNodeDefinition[] = [
  {
    type: "noise.levels",
    title: "Noise",
    category: "Noise",
    searchAliases: ["fractal noise", "fbm", "turbulence", "octaves", "value noise", "clouds"],
    // For one level of Simplex; `noiseCost` gives it for the settings, as for Vector Noise.
    cost: 32,
    inputs: [
      // No default: unwired, the compiler feeds it the mesh or screen UV, as the other noises.
      { id: "position", name: "Position", type: VEC3 },
      { id: "scale", name: "Scale", type: FLOAT, defaultValue: [1] },
      { id: "levelScale", name: "Level Scale", type: FLOAT, defaultValue: [2] },
      { id: "outputMin", name: "Output Min", type: FLOAT, defaultValue: [-1] },
      { id: "outputMax", name: "Output Max", type: FLOAT, defaultValue: [1] },
      { id: "filterWidth", name: "Filter Width", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Value", type: FLOAT }],
  },
  {
    type: "noise.vector",
    title: "Vector Noise",
    category: "Noise",
    searchAliases: ["curl noise", "cell noise", "cellnoise", "random color", "noise gradient", "flow"],
    cost: 4,
    inputs: [{ id: "position", name: "Position", type: VEC3 }],
    outputs: [
      { id: "xyz", name: "XYZ", type: VEC3 },
      { id: "w", name: "W", type: FLOAT },
    ],
  },
  {
    type: "noise.perlin",
    title: "Perlin Noise",
    category: "Noise",
    searchAliases: ["PerlinNoise", "simplex", "Simplex Perlin 3D"],
    cost: 32,
    // No default: unwired, the compiler feeds it the mesh or screen UV, as Voronoi's UV.
    inputs: [{ id: "coordinates", name: "Coordinates", type: VEC3 }],
    outputs: [{ id: "out", name: "Value", type: FLOAT }],
  },
  {
    type: "noise.voronoi",
    title: "Voronoi Noise",
    category: "Noise",
    searchAliases: ["VoronoiNoise", "cellular", "cells"],
    cost: 48,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "offset", name: "Offset", type: FLOAT, defaultValue: [0] },
      { id: "density", name: "Density", type: FLOAT, defaultValue: [5] },
    ],
    outputs: [
      { id: "out", name: "Value", type: FLOAT },
      { id: "cells", name: "Cells", type: FLOAT },
    ],
  },
  {
    type: "noise.worley",
    title: "Worley Noise",
    category: "Noise",
    searchAliases: ["WorleyNoise", "cellular", "Worley 3D"],
    cost: 64,
    inputs: [
      { id: "coordinates", name: "Coordinates", type: VEC3 },
      { id: "jitter", name: "Jitter", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [
      { id: "out", name: "Distances", type: VEC2 },
      { id: "f1", name: "F1", type: FLOAT },
      { id: "f2", name: "F2", type: FLOAT },
    ],
  },
];

const VECTOR_NODES: MaterialNodeDefinition[] = [
  {
    type: "vector.dot",
    searchAliases: ["·","dot","dot(a,b)","a · b"],
    title: "Dot Product",
    category: "Vector",
    cost: 1,
    inputs: [
      { id: "a", name: "A", type: GENERIC, defaultValue: [0] },
      { id: "b", name: "B", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "vector.cross",
    searchAliases: ["×","cross","cross(a,b)","a × b"],
    title: "Cross Product",
    category: "Vector",
    cost: 2,
    inputs: [
      { id: "a", name: "A", type: VEC3, defaultValue: [0, 0, 0] },
      { id: "b", name: "B", type: VEC3, defaultValue: [0, 0, 0] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC3 }],
  },
  {
    type: "vector.length",
    searchAliases: ["length(x)","magnitude","|v|"],
    title: "Length",
    category: "Vector",
    cost: 2,
    inputs: [{ id: "value", name: "Value", type: GENERIC, defaultValue: [0] }],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "vector.distance",
    searchAliases: ["distance(a,b)","length(a-b)"],
    title: "Distance",
    category: "Vector",
    cost: 2,
    inputs: [
      { id: "a", name: "A", type: GENERIC, defaultValue: [0] },
      { id: "b", name: "B", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  unaryGeneric("vector.normalize", "Normalize", "Vector", 3),
  generic("vector.reflect", "Reflect", "Vector", ["incident", "normal"], 3),
  {
    type: "vector.refract", title: "Refract", category: "Vector", cost: 4,
    searchAliases: ["refract(i,n,eta)"],
    inputs: [
      { id: "incident", name: "Incident", type: VEC3, defaultValue: [0, 0, -1] },
      { id: "normal", name: "Normal", type: VEC3, defaultValue: [0, 0, 1] },
      { id: "eta", name: "Eta", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC3 }],
  },
  // Its pins follow what is wired into them (`appendVectorDefinition`).
  generic("vector.append", "Append Vector", "Vector", ["a", "b"], 0),
  {
    type: "vector.deriveNormalZ",
    title: "Derive Normal Z",
    category: "Vector",
    cost: 2,
    inputs: [{ id: "xy", name: "XY", type: VEC2, defaultValue: [0, 0] }],
    outputs: [{ id: "out", name: "Normal", type: VEC3 }],
  },
  {
    type: "vector.rotateAboutAxis",
    title: "Rotate About Axis",
    category: "Vector",
    cost: 6,
    inputs: [
      { id: "axis", name: "Rotation Axis", type: VEC3, defaultValue: [0, 1, 0] },
      { id: "angle", name: "Angle (Degrees)", type: FLOAT, defaultValue: [0] },
      { id: "pivot", name: "Pivot Point", type: VEC3, defaultValue: [0, 0, 0] },
      { id: "position", name: "Position", type: VEC3, defaultValue: [0, 0, 0] },
    ],
    outputs: [{ id: "out", name: "Offset", type: VEC3 }],
  },
  // Not of the `vector.` family, whose nodes give what their inputs alone say: these read the mesh and the camera.
  {
    type: "space.transformVector",
    title: "Vector Transform (Tangent to World)",
    category: "Vector",
    domains: ["surface", "decal", "postProcess"],
    cost: 6,
    inputs: [{ id: "value", name: "Vector", type: VEC3, defaultValue: [0, 0, 1] }],
    outputs: [{ id: "out", name: "Vector", type: VEC3 }],
  },
  {
    type: "space.transformPosition",
    title: "Position Transform (Local to World)",
    category: "Vector",
    domains: ["surface", "decal"],
    cost: 6,
    inputs: [{ id: "value", name: "Position", type: VEC3, defaultValue: [0, 0, 0] }],
    outputs: [{ id: "out", name: "Position", type: VEC3 }],
  },
  {
    type: "vector.combine",
    title: "Combine",
    category: "Vector",
    cost: 0,
    inputs: [
      { id: "x", name: "X", type: FLOAT, defaultValue: [0] },
      { id: "y", name: "Y", type: FLOAT, defaultValue: [0] },
      { id: "z", name: "Z", type: FLOAT, defaultValue: [0] },
      { id: "w", name: "W", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [
      { id: "xy", name: "XY", type: VEC2 },
      { id: "xyz", name: "XYZ", type: VEC3 },
      { id: "xyzw", name: "XYZW", type: VEC4 },
    ],
  },
  {
    type: "vector.mask", title: "Component Mask (X)", category: "Vector", cost: 0,
    inputs: [{ id: "value", name: "Value", type: VEC4, defaultValue: [0, 0, 0, 0] }],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    // The output follows the Components property (`swizzleDefinition`).
    type: "vector.swizzle", title: "Swizzle (XYZ)", category: "Vector", cost: 0,
    inputs: [{ id: "value", name: "Value", type: VEC4, defaultValue: [0, 0, 0, 0] }],
    outputs: [{ id: "out", name: "Out", type: VEC3 }],
  },
  {
    type: "vector.split",
    title: "Split",
    category: "Vector",
    cost: 0,
    inputs: [{ id: "value", name: "Value", type: VEC4, defaultValue: [0, 0, 0, 0] }],
    outputs: [
      { id: "x", name: "X", type: FLOAT },
      { id: "y", name: "Y", type: FLOAT },
      { id: "z", name: "Z", type: FLOAT },
      { id: "w", name: "W", type: FLOAT },
    ],
  },
];

const LOGIC_NODES: MaterialNodeDefinition[] = [
  generic("logic.equal", "Equal", "Logic", ["a", "b"]),
  generic("logic.notEqual", "Not Equal", "Logic", ["a", "b"]),
  generic("logic.lessThan", "Less Than", "Logic", ["a", "b"]),
  generic("logic.greaterThan", "Greater Than", "Logic", ["a", "b"]),
  generic("logic.lessOrEqual", "Less or Equal", "Logic", ["a", "b"]),
  generic("logic.greaterOrEqual", "Greater or Equal", "Logic", ["a", "b"]),
  // Masks: a value above 0.5 is true, as Select reads its Condition, and the result is 1 or 0.
  generic("logic.and", "And", "Logic", ["a", "b"]),
  generic("logic.or", "Or", "Logic", ["a", "b"]),
  unaryGeneric("logic.not", "Not", "Logic"),
  {
    type: "logic.select",
    searchAliases: ["?:", "condition ? a : b"],
    title: "Select",
    category: "Logic",
    cost: 1,
    inputs: [
      // A Float picks the whole value; a vector picks each component by its own.
      { id: "condition", name: "Condition", type: GENERIC, defaultValue: [0] },
      { id: "whenTrue", name: "When True", type: GENERIC, defaultValue: [0] },
      { id: "whenFalse", name: "When False", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    // Chosen while the Material compiles: the input it does not take is not in the shader.
    type: STATIC_SWITCH_TYPE,
    title: "Static Switch",
    category: "Logic",
    cost: 0,
    inputs: [
      { id: "whenTrue", name: "True", type: GENERIC, defaultValue: [0] },
      { id: "whenFalse", name: "False", type: GENERIC, defaultValue: [0] },
      { id: "value", name: "Value", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: QUALITY_SWITCH_TYPE,
    title: "Quality Switch",
    category: "Logic",
    cost: 0,
    // No default but Default's: a level without a wire or a value of its own takes that one.
    inputs: QUALITY_SWITCH_PINS.map(({ id, name }) => ({ id, name, type: GENERIC, ...(id === "default" ? { defaultValue: [0] } : {}) })),
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "logic.if",
    title: "If",
    category: "Logic",
    cost: 1,
    inputs: [
      { id: "a", name: "A", type: FLOAT, defaultValue: [0] },
      { id: "b", name: "B", type: FLOAT, defaultValue: [0] },
      { id: "greater", name: "A > B", type: GENERIC, defaultValue: [0] },
      // No default: unwired, A = B gives what A > B does.
      { id: "equal", name: "A = B", type: GENERIC },
      { id: "less", name: "A < B", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
];

const DERIVATIVE_NODES: MaterialNodeDefinition[] = [
  {
    type: "derivative.ddx",
    searchAliases: ["dFdx","ddx(x)","d/dx"],
    title: "DDX",
    category: "Derivative",
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 2,
    inputs: [{ id: "value", name: "Value", type: GENERIC, defaultValue: [0] }],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "derivative.ddy",
    searchAliases: ["dFdy","ddy(x)","d/dy"],
    title: "DDY",
    category: "Derivative",
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 2,
    inputs: [{ id: "value", name: "Value", type: GENERIC, defaultValue: [0] }],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "derivative.fwidth",
    searchAliases: ["fwidth(x)","abs(ddx(x))+abs(ddy(x))"],
    title: "Fwidth",
    category: "Derivative",
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 3,
    inputs: [{ id: "value", name: "Value", type: GENERIC, defaultValue: [0] }],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
];

const SAMPLED: MaterialPinDefinition[] = [
  { id: "rgba", name: "RGBA", type: VEC4, colorHint: true },
  { id: "rgb", name: "RGB", type: VEC3, colorHint: true },
  { id: "r", name: "R", type: FLOAT },
  { id: "g", name: "G", type: FLOAT },
  { id: "b", name: "B", type: FLOAT },
  { id: "a", name: "A", type: FLOAT },
];

const TEXTURE_NODES: MaterialNodeDefinition[] = [
  {
    type: "texture.sample",
    title: "Texture Sample",
    category: "Texture",
    cost: 8,
    samples: 1,
    inputs: [
      { id: "texture", name: "Texture", type: TEXTURE },
      { id: "uv", name: "UV", type: VEC2 },
    ],
    outputs: [...SAMPLED, { id: "textureOut", name: "Texture", type: TEXTURE }],
  },
  {
    type: "texture.sampleLod",
    title: "Texture Sample LOD",
    category: "Texture",
    requires: ["textureLod"],
    cost: 8,
    samples: 1,
    inputs: [
      { id: "texture", name: "Texture", type: TEXTURE },
      { id: "uv", name: "UV", type: VEC2 },
      { id: "lod", name: "LOD", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [...SAMPLED, { id: "textureOut", name: "Texture", type: TEXTURE }],
  },
  {
    type: "texture.sampleBias",
    title: "Texture Sample Bias",
    category: "Texture",
    // A bias is on the level the GPU picks from pixel to pixel.
    stages: ["fragment"],
    cost: 8,
    samples: 1,
    inputs: [
      { id: "texture", name: "Texture", type: TEXTURE },
      { id: "uv", name: "UV", type: VEC2 },
      { id: "bias", name: "Mip Bias", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [...SAMPLED, { id: "textureOut", name: "Texture", type: TEXTURE }],
  },
  {
    type: "texture.sampleDerivatives",
    title: "Texture Sample Derivatives",
    category: "Texture",
    cost: 10,
    samples: 1,
    inputs: [
      { id: "texture", name: "Texture", type: TEXTURE },
      { id: "uv", name: "UV", type: VEC2 },
      { id: "ddx", name: "DDX(UV)", type: VEC2, required: true },
      { id: "ddy", name: "DDY(UV)", type: VEC2, required: true },
    ],
    outputs: [...SAMPLED, { id: "textureOut", name: "Texture", type: TEXTURE }],
  },
  {
    type: "texture.sampleCube",
    title: "Cube Texture Sample",
    category: "Texture",
    cost: 8,
    samples: 1,
    inputs: [
      { id: "texture", name: "Texture", type: CUBE_TEXTURE },
      { id: "direction", name: "Direction", type: VEC3, required: true },
      { id: "lod", name: "LOD", type: FLOAT },
    ],
    outputs: [...SAMPLED, { id: "textureOut", name: "Texture", type: CUBE_TEXTURE }],
  },
  {
    type: "texture.size",
    title: "Texture Size",
    category: "Texture",
    cost: 0,
    inputs: [{ id: "texture", name: "Texture", type: TEXTURE }],
    outputs: [
      { id: "size", name: "Size", type: VEC2 },
      { id: "texelSize", name: "Texel Size", type: VEC2 },
    ],
  },
  {
    type: "texture.transformUv",
    title: "Transform UV",
    category: "Texture",
    cost: 2,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "tiling", name: "Tiling", type: VEC2, defaultValue: [1, 1] },
      { id: "rotation", name: "Rotation (Degrees)", type: FLOAT, defaultValue: [0] },
      { id: "offset", name: "Offset", type: VEC2, defaultValue: [0, 0] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC2 }],
  },
  {
    type: "texture.panner",
    title: "Panner",
    category: "Texture",
    cost: 2,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "speed", name: "Speed", type: VEC2, defaultValue: [0.1, 0] },
      // No default: unwired, the node reads the game's Time.
      { id: "time", name: "Time", type: FLOAT },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC2 }],
  },
  {
    type: "texture.rotator",
    title: "Rotator",
    category: "Texture",
    cost: 3,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "center", name: "Center", type: VEC2, defaultValue: [0.5, 0.5] },
      { id: "angle", name: "Angle (Degrees)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC2 }],
  },
  {
    type: "texture.bumpOffset",
    title: "Bump Offset",
    category: "Texture",
    domains: ["surface", "decal"],
    stages: ["fragment"],
    cost: 6,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "height", name: "Height", type: FLOAT, defaultValue: [0.5] },
      { id: "heightRatio", name: "Height Ratio", type: FLOAT, defaultValue: [0.05] },
      { id: "referencePlane", name: "Reference Plane", type: FLOAT, defaultValue: [0.5] },
    ],
    outputs: [{ id: "out", name: "UV", type: VEC2 }],
  },
  {
    type: "texture.flipbook",
    title: "Flipbook",
    category: "Texture",
    cost: 6,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "columns", name: "Columns", type: FLOAT, defaultValue: [4] },
      { id: "rows", name: "Rows", type: FLOAT, defaultValue: [4] },
      { id: "frame", name: "Frame", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC2 }],
  },
  {
    // Three samples projected along the world axes and blended by the normal: no UVs and no stretching.
    type: "texture.triplanar",
    title: "Triplanar",
    category: "Texture",
    domains: ["surface", "decal"],
    stages: ["fragment"],
    cost: 8,
    samples: 3,
    inputs: [
      { id: "texture", name: "Texture", type: TEXTURE },
      // Repeats per world unit: once a metre.
      { id: "scale", name: "Scale", type: FLOAT, defaultValue: [1 / UNITS_PER_METRE] },
      { id: "sharpness", name: "Sharpness", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [
      { id: "rgba", name: "RGBA", type: VEC4, colorHint: true },
      { id: "rgb", name: "RGB", type: VEC3, colorHint: true },
      { id: "a", name: "A", type: FLOAT },
    ],
  },
];

const SHADING_NODES: MaterialNodeDefinition[] = [
  {
    type: "shading.fresnel",
    title: "Fresnel",
    category: "Shading",
    domains: ["surface", "decal", "portal"],
    cost: 6,
    inputs: [
      { id: "exponent", name: "Exponent", type: FLOAT, defaultValue: [5] },
      { id: "baseReflectFraction", name: "Base Reflect Fraction", type: FLOAT, defaultValue: [0.04] },
      // No default: unwired, the compiler feeds it the surface's world normal.
      { id: "normal", name: "Normal", type: VEC3 },
    ],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "shading.normalMap",
    title: "Normal Map",
    category: "Shading",
    domains: ["surface", "decal"],
    stages: ["fragment"],
    cost: 5,
    inputs: [
      // The flat tangent-space normal: an unwired Normal Map leaves the surface normal as it is.
      { id: "packed", name: "Packed", type: VEC3, defaultValue: [0.5, 0.5, 1] },
      { id: "uv", name: "UV", type: VEC2 },
      { id: "strength", name: "Strength", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "normal", name: "Normal", type: VEC3 }],
  },
  {
    type: "shading.normalBlend",
    title: "Normal Blend",
    category: "Shading",
    cost: 4,
    inputs: [
      // Two packed normal map colours; the flat normal leaves the other as it is.
      { id: "a", name: "A", type: VEC3, defaultValue: [0.5, 0.5, 1] },
      { id: "b", name: "B", type: VEC3, defaultValue: [0.5, 0.5, 1] },
    ],
    outputs: [{ id: "out", name: "Packed", type: VEC3 }],
  },
  {
    type: "color.desaturate",
    title: "Desaturate",
    category: "Color",
    cost: 3,
    inputs: [
      { id: "color", name: "Color", type: VEC3, colorHint: true, defaultValue: [1, 1, 1] },
      { id: "level", name: "Level", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC3, colorHint: true }],
  },
  {
    type: "color.gradient",
    title: "Gradient",
    category: "Color",
    cost: 3,
    inputs: [{ id: "value", name: "Value", type: FLOAT, defaultValue: [0] }],
    outputs: [{ id: "out", name: "Out", type: VEC3, colorHint: true }],
  },
  {
    type: "color.luminance",
    title: "Luminance",
    category: "Color",
    cost: 1,
    inputs: [{ id: "color", name: "Color", type: VEC3, colorHint: true, defaultValue: [1, 1, 1] }],
    outputs: [{ id: "out", name: "Out", type: FLOAT }],
  },
  {
    type: "color.contrast",
    title: "Contrast",
    category: "Color",
    cost: 2,
    inputs: [
      { id: "color", name: "Color", type: VEC3, colorHint: true, defaultValue: [1, 1, 1] },
      { id: "contrast", name: "Contrast", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC3, colorHint: true }],
  },
  {
    type: "color.posterize",
    title: "Posterize",
    category: "Color",
    cost: 2,
    inputs: [
      { id: "value", name: "Value", type: GENERIC, defaultValue: [0] },
      { id: "steps", name: "Steps", type: FLOAT, defaultValue: [4] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "color.blendScreen",
    title: "Blend Screen",
    category: "Color",
    cost: 3,
    inputs: [
      { id: "base", name: "Base", type: GENERIC, defaultValue: [0] },
      { id: "blend", name: "Blend", type: GENERIC, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "color.blendOverlay",
    title: "Blend Overlay",
    category: "Color",
    cost: 5,
    inputs: [
      { id: "base", name: "Base", type: GENERIC, defaultValue: [0.5] },
      { id: "blend", name: "Blend", type: GENERIC, defaultValue: [0.5] },
    ],
    outputs: [{ id: "out", name: "Out", type: GENERIC }],
  },
  {
    type: "color.hueShift",
    title: "Hue Shift",
    category: "Color",
    cost: 5,
    inputs: [
      { id: "color", name: "Color", type: VEC3, colorHint: true, defaultValue: [1, 1, 1] },
      { id: "shift", name: "Shift", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "out", name: "Out", type: VEC3, colorHint: true }],
  },
  {
    type: "color.blackBody",
    title: "Black Body",
    category: "Color",
    cost: 6,
    inputs: [{ id: "temperature", name: "Temperature", type: FLOAT, defaultValue: [2500] }],
    outputs: [{ id: "out", name: "Out", type: VEC3, colorHint: true }],
  },
  blendMode("color.blendColorBurn", "Blend Color Burn", 3, 1),
  blendMode("color.blendColorDodge", "Blend Color Dodge", 3, 0),
  blendMode("color.blendDifference", "Blend Difference", 2, 0),
  blendMode("color.blendExclusion", "Blend Exclusion", 3, 0),
  blendMode("color.blendHardLight", "Blend Hard Light", 5, 0.5),
  blendMode("color.blendSoftLight", "Blend Soft Light", 5, 0.5),
  blendMode("color.blendLinearBurn", "Blend Linear Burn", 2, 1),
  blendMode("color.blendLinearLight", "Blend Linear Light", 2, 0.5),
  blendMode("color.blendPinLight", "Blend Pin Light", 5, 0.5),
  {
    type: "color.rgbToHsl",
    title: "RGB to HSL",
    category: "Color",
    cost: 6,
    inputs: [{ id: "color", name: "RGB", type: VEC3, colorHint: true, defaultValue: [1, 1, 1] }],
    outputs: [{ id: "out", name: "HSL", type: VEC3 }],
  },
  {
    type: "color.hslToRgb",
    title: "HSL to RGB",
    category: "Color",
    cost: 6,
    inputs: [{ id: "hsl", name: "HSL", type: VEC3, defaultValue: [0, 0, 1] }],
    outputs: [{ id: "out", name: "RGB", type: VEC3, colorHint: true }],
  },
];

/**
 * Restricted escape hatch. The body is a GLSL expression over the declared
 * inputs only: the compiler generates the function name and signature, so a
 * snippet cannot declare globals, uniforms, samplers or stage outputs. Custom
 * nodes are GLSL-only and always compile behind the manual Render button.
 */
const CUSTOM_NODES: MaterialNodeDefinition[] = [
  {
    type: "custom.glsl",
    title: "Custom GLSL",
    category: "Custom",
    cost: 16,
    // Pins come from each node's typed interface (`customGlslDefinition`).
    inputs: [],
    outputs: [],
  },
];

const FUNCTION_NODES: MaterialNodeDefinition[] = [
  {
    type: "function.call",
    title: "Material Function",
    category: "Functions",
    cost: 0,
    inputs: [],
    outputs: [],
  },
  {
    type: "function.input",
    title: "Function Inputs",
    category: "Functions",
    cost: 0,
    inputs: [],
    outputs: [],
  },
  {
    type: "function.output",
    title: "Function Outputs",
    category: "Functions",
    cost: 0,
    inputs: [],
    outputs: [],
  },
];

/**
 * Named Reroutes collapse in lowering: a usage reads its declaration's wired source, so the plan
 * never holds either node. Add Node lists them per graph (`namedReroutePaletteNodes`), not here.
 */
const REROUTE_NODES: MaterialNodeDefinition[] = [
  {
    type: NAMED_REROUTE_DECLARATION_TYPE,
    title: "Named Reroute",
    category: "Reroute",
    cost: 0,
    inputs: [{ id: "in", name: "In", type: WILDCARD }],
    outputs: [],
  },
  {
    type: NAMED_REROUTE_USAGE_TYPE,
    title: "Named Reroute Usage",
    category: "Reroute",
    cost: 0,
    inputs: [],
    outputs: [{ id: "out", name: "Out", type: WILDCARD }],
  },
];

const OUTPUT_NODES: MaterialNodeDefinition[] = [
  {
    type: "output.ui",
    title: "User Interface Output",
    category: "Output",
    searchAliases: ["widget", "hud", "ui"],
    domains: ["ui"],
    terminal: "ui",
    cost: 0,
    inputs: [
      { id: "color", name: "Color", type: VEC3, colorHint: true, defaultValue: [1, 1, 1] },
      { id: "opacity", name: "Opacity", type: FLOAT, defaultValue: [1] },
    ],
    outputs: [],
  },
  {
    type: "output.text",
    title: "Text Output",
    category: "Output",
    domains: ["text"],
    terminal: "text",
    cost: 0,
    inputs: [
      { id: "color", name: "Color", type: VEC4, colorHint: true, defaultValue: [1, 1, 1, 1] },
    ],
    outputs: [],
  },
  {
    type: "output.surface",
    title: "Material Output",
    category: "Output",
    domains: ["surface"],
    terminal: "surface",
    cost: 0,
    inputs: [
      {
        id: "baseColor",
        name: "Base Color",
        type: VEC3,
        colorHint: true,
        defaultValue: [0.8, 0.8, 0.8],
      },
      { id: "metallic", name: "Metallic", type: FLOAT, defaultValue: [0] },
      { id: "specular", name: "Specular", type: FLOAT, defaultValue: [0.5] },
      { id: "roughness", name: "Roughness", type: FLOAT, defaultValue: [0.5] },
      { id: "environmentInfluence", name: "Environment Influence", type: FLOAT, defaultValue: [1] },
      { id: "normal", name: "Normal", type: VEC3 },
      {
        id: "emissive",
        name: "Emissive",
        type: VEC3,
        colorHint: true,
        defaultValue: [0, 0, 0],
      },
      { id: "opacity", name: "Opacity", type: FLOAT, defaultValue: [1] },
      { id: "alphaClip", name: "Alpha Clip", type: FLOAT },
      {
        id: "worldPositionOffset",
        name: "World Position Offset",
        type: VEC3,
        defaultValue: [0, 0, 0],
      },
    ],
    outputs: [],
  },
  {
    type: "output.postProcess",
    title: "Post-Process Output",
    category: "Output",
    domains: ["postProcess"],
    terminal: "postProcess",
    cost: 0,
    inputs: [
      {
        id: "color",
        name: "Color",
        type: VEC4,
        colorHint: true,
        defaultValue: [0, 0, 0, 1],
      },
    ],
    outputs: [],
  },
  {
    type: "output.particle",
    title: "Particle Output",
    category: "Output",
    domains: ["particle"],
    terminal: "particle",
    cost: 0,
    inputs: [
      {
        id: "color",
        name: "Color",
        type: VEC4,
        colorHint: true,
        defaultValue: [1, 1, 1, 1],
      },
    ],
    outputs: [],
  },
];

/**
 * The Decal domain's output. Every pin is optional: an unwired pin draws its default. Base Color, Normal, Roughness and
 * Metallic shade a lit decal (Shading Model PBR); an unlit one draws Base Color plus Emissive. Normal is a world-space
 * normal, as the Normal Map node gives. A Decal component's Tint multiplies Base Color and Emissive; its Opacity and the
 * box's edge and angle fade multiply Opacity.
 */
const DECAL_OUTPUT_NODE: MaterialNodeDefinition = {
  type: "output.decal",
  title: "Decal Output",
  category: "Output",
  domains: ["decal"],
  terminal: "decal",
  cost: 0,
  inputs: [
    { id: "baseColor", name: "Base Color", type: VEC3, colorHint: true, defaultValue: [0.8, 0.8, 0.8] },
    { id: "opacity", name: "Opacity", type: FLOAT, defaultValue: [1] },
    { id: "normal", name: "Normal", type: VEC3 },
    { id: "roughness", name: "Roughness", type: FLOAT, defaultValue: [0.5] },
    { id: "metallic", name: "Metallic", type: FLOAT, defaultValue: [0] },
    { id: "emissive", name: "Emissive", type: VEC3, colorHint: true, defaultValue: [0, 0, 0] },
  ],
  outputs: [],
};

/**
 * The Portal domain's output. The view through the portal is always drawn; Mask cuts the opening's shape out of it (by
 * Alpha Cutoff under Masked, as coverage under Translucent), Emissive adds light over it, and Offset shifts where each
 * pixel reads it, as a share of the screen.
 */
const PORTAL_OUTPUT_NODE: MaterialNodeDefinition = {
  type: "output.portal",
  title: "Portal Output",
  category: "Output",
  domains: ["portal"],
  terminal: "portal",
  cost: 1,
  inputs: [
    { id: "mask", name: "Mask", type: FLOAT, defaultValue: [1] },
    { id: "emissive", name: "Emissive", type: VEC3, colorHint: true, defaultValue: [0, 0, 0] },
    { id: "offset", name: "Offset", type: VEC2, defaultValue: [0, 0] },
  ],
  outputs: [],
};

const LANDSCAPE_NODES: MaterialNodeDefinition[] = [
  { type: "landscape.uv", title: "Landscape Coordinates", category: "Landscape", domains: ["landscape"], cost: 1,
    // Repeats per world unit: once every 10 metres.
    inputs: [{ id: "scale", name: "Tiling", type: FLOAT, defaultValue: [0.1 / UNITS_PER_METRE] }], outputs: [{ id: "uv", name: "UV", type: VEC2 }] },
  { type: "landscape.height", title: "Landscape Height", category: "Landscape", domains: ["landscape"], cost: 0,
    inputs: [], outputs: [{ id: "height", name: "Height", type: FLOAT }] },
  { type: "landscape.slope", title: "Landscape Slope", category: "Landscape", domains: ["landscape"], cost: 3,
    inputs: [], outputs: [{ id: "slope", name: "Slope", type: FLOAT }] },
  { type: "landscape.layers", title: "Landscape Paint Layers", category: "Landscape", domains: ["landscape"], cost: 0,
    inputs: [], outputs: [1, 2, 3, 4].map((n) => ({ id: `layer${n}`, name: `Layer ${n}`, type: FLOAT })) },
];

/**
 * User Interface nodes. UV and positions start at the element's top left, y down, like UV and Screen UV; "pixels" are
 * pixels of the target being drawn into (the screen in Play). Position, Size and UV pins have no default: unwired,
 * the compiler feeds them the element's own values (Element Position, Element Size, Element UV). Every node
 * antialiases over one pixel, which needs screen-space derivatives.
 */
const UI_NODES: MaterialNodeDefinition[] = [
  {
    type: "input.ui",
    title: "User Interface Input",
    category: "User Interface",
    searchAliases: ["widget", "hud", "ui", "element"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 4,
    inputs: [],
    outputs: [
      { id: "elementUv", name: "Element UV", type: VEC2 },
      { id: "elementSize", name: "Element Size (Pixels)", type: VEC2 },
      { id: "elementPosition", name: "Element Position (Pixels)", type: VEC2 },
      { id: "screenUv", name: "Screen UV", type: VEC2 },
      { id: "screenSize", name: "Screen Size (Pixels)", type: VEC2 },
      { id: "screenPosition", name: "Screen Position (Pixels)", type: VEC2 },
    ],
  },
  {
    type: "ui.roundedRectangle",
    title: "Rounded Rectangle",
    category: "User Interface",
    searchAliases: ["rounded box", "sdf", "panel", "rectangle", "border", "capsule", "pill"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 14,
    inputs: [
      { id: "position", name: "Position (Pixels)", type: VEC2 },
      { id: "size", name: "Size (Pixels)", type: VEC2 },
      // Top left, top right, bottom right, bottom left; each clamped to half the shorter side.
      { id: "radius", name: "Corner Radius (Pixels)", type: VEC4, defaultValue: [8, 8, 8, 8] },
      { id: "border", name: "Border Width (Pixels)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [
      { id: "fill", name: "Fill", type: FLOAT },
      { id: "borderMask", name: "Border", type: FLOAT },
      { id: "distance", name: "Distance (Pixels)", type: FLOAT },
    ],
  },
  {
    type: "ui.ellipse",
    title: "Ellipse",
    category: "User Interface",
    searchAliases: ["circle", "disc", "oval", "sdf"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 12,
    inputs: [
      { id: "position", name: "Position (Pixels)", type: VEC2 },
      { id: "size", name: "Size (Pixels)", type: VEC2 },
      { id: "border", name: "Border Width (Pixels)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [
      { id: "fill", name: "Fill", type: FLOAT },
      { id: "borderMask", name: "Border", type: FLOAT },
      { id: "distance", name: "Distance (Pixels)", type: FLOAT },
    ],
  },
  {
    // A regular polygon with its corners on the ellipse that fits Size.
    type: "ui.polygon",
    title: "Polygon",
    category: "User Interface",
    searchAliases: ["triangle", "pentagon", "hexagon", "octagon", "ngon", "regular polygon", "sdf"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 20,
    inputs: [
      { id: "position", name: "Position (Pixels)", type: VEC2 },
      { id: "size", name: "Size (Pixels)", type: VEC2 },
      // Rounded to a whole number, at least 3.
      { id: "sides", name: "Sides", type: FLOAT, defaultValue: [6] },
      { id: "radius", name: "Corner Radius (Pixels)", type: FLOAT, defaultValue: [0] },
      // 0 puts a corner up, positive is clockwise.
      { id: "rotation", name: "Rotation (Degrees)", type: FLOAT, defaultValue: [0] },
      { id: "border", name: "Border Width (Pixels)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [
      { id: "fill", name: "Fill", type: FLOAT },
      { id: "borderMask", name: "Border", type: FLOAT },
      { id: "distance", name: "Distance (Pixels)", type: FLOAT },
    ],
  },
  {
    // A star with its outer points on the ellipse that fits Size.
    type: "ui.star",
    title: "Star",
    category: "User Interface",
    searchAliases: ["star", "burst", "sdf"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 20,
    inputs: [
      { id: "position", name: "Position (Pixels)", type: VEC2 },
      { id: "size", name: "Size (Pixels)", type: VEC2 },
      // Rounded to a whole number, at least 3.
      { id: "points", name: "Points", type: FLOAT, defaultValue: [5] },
      // The inner corners' distance from the centre as a share of the outer points', 0.05 to 1.
      { id: "innerRadius", name: "Inner Radius", type: FLOAT, defaultValue: [0.5] },
      // 0 puts a point up, positive is clockwise.
      { id: "rotation", name: "Rotation (Degrees)", type: FLOAT, defaultValue: [0] },
      { id: "border", name: "Border Width (Pixels)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [
      { id: "fill", name: "Fill", type: FLOAT },
      { id: "borderMask", name: "Border", type: FLOAT },
      { id: "distance", name: "Distance (Pixels)", type: FLOAT },
    ],
  },
  {
    // A segment from Start to End with round caps, Thickness wide.
    type: "ui.line",
    title: "Line",
    category: "User Interface",
    searchAliases: ["segment", "capsule line", "stroke", "sdf"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 8,
    inputs: [
      { id: "position", name: "Position (Pixels)", type: VEC2 },
      { id: "start", name: "Start (Pixels)", type: VEC2, defaultValue: [0, 0] },
      { id: "end", name: "End (Pixels)", type: VEC2, defaultValue: [100, 100] },
      { id: "thickness", name: "Thickness (Pixels)", type: FLOAT, defaultValue: [4] },
      { id: "border", name: "Border Width (Pixels)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [
      { id: "fill", name: "Fill", type: FLOAT },
      { id: "borderMask", name: "Border", type: FLOAT },
      { id: "distance", name: "Distance (Pixels)", type: FLOAT },
    ],
  },
  {
    type: "ui.linearProgress",
    title: "Linear Progress",
    category: "User Interface",
    searchAliases: ["progress bar", "fill", "health bar", "bar"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 6,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "progress", name: "Progress", type: FLOAT, defaultValue: [0.5] },
      // The fill grows along it: (0, 1) fills upward, negative values reverse.
      { id: "direction", name: "Direction", type: VEC2, defaultValue: [1, 0] },
    ],
    outputs: [{ id: "mask", name: "Mask", type: FLOAT }],
  },
  {
    type: "ui.radialProgress",
    title: "Radial Progress",
    category: "User Interface",
    searchAliases: ["cooldown", "pie", "radial", "clock", "progress"],
    domains: ["ui"],
    stages: ["fragment"],
    requires: ["derivatives"],
    cost: 10,
    inputs: [
      { id: "uv", name: "UV", type: VEC2 },
      { id: "progress", name: "Progress", type: FLOAT, defaultValue: [0.5] },
      // 0 is up, positive is clockwise.
      { id: "startAngle", name: "Start Angle (Degrees)", type: FLOAT, defaultValue: [0] },
    ],
    outputs: [{ id: "mask", name: "Mask", type: FLOAT }],
  },
];

/** A node's own aliases plus the table's, so any node can be listed there. */
function withSearchAliases(definition: MaterialNodeDefinition): MaterialNodeDefinition {
  const listed = MATERIAL_SEARCH_ALIASES[definition.type];
  if (!listed || listed === definition.searchAliases) return definition;
  return { ...definition, searchAliases: [...(definition.searchAliases ?? []), ...listed] };
}

export const MATERIAL_CATALOG: readonly MaterialNodeDefinition[] = [
  ...LANDSCAPE_NODES,
  ...UI_NODES,
  ...CONSTANT_NODES,
  ...INPUT_NODES,
  ...MATH_NODES,
  ...NOISE_NODES,
  ...VECTOR_NODES,
  ...LOGIC_NODES,
  ...DERIVATIVE_NODES,
  ...TEXTURE_NODES,
  ...SHADING_NODES,
  ...CUSTOM_NODES,
  ...FUNCTION_NODES,
  ...REROUTE_NODES,
  ...OUTPUT_NODES,
  DECAL_OUTPUT_NODE,
  PORTAL_OUTPUT_NODE,
].map(withSearchAliases);

const BY_TYPE = new Map(
  MATERIAL_CATALOG.map((definition) => [definition.type, definition]),
);

export function materialNodeDefinition(
  type: string,
): MaterialNodeDefinition | undefined {
  return BY_TYPE.get(type);
}

/** The nodes that sample a picture at a UV, each picking the mip level another way. */
const TEXTURE_SAMPLE_NODE_TYPES: ReadonlySet<string> = new Set(["texture.sample", "texture.sampleLod", "texture.sampleBias", "texture.sampleDerivatives"]);

export function materialNodeSamplesTexture(type: string): boolean {
  return TEXTURE_SAMPLE_NODE_TYPES.has(type);
}

/** Whether a node hands the texture it reads on, by its Texture output. */
export function materialNodeHandsTextureOn(type: string): boolean {
  return materialNodeSamplesTexture(type) || type === "texture.sampleCube";
}

/** The nodes whose texture is a cube. */
const CUBE_TEXTURE_NODE_TYPES: ReadonlySet<string> = new Set(["param.textureCube", "texture.sampleCube"]);

/**
 * Node types whose own `textureGuid` (picked in the Inspector) is a texture: the default of a Texture Parameter or Cube
 * Texture Parameter, and what the samples sample while their Texture pin is unwired. Every other Texture input (Triplanar,
 * Texture Size, a Material Function call's) takes only a wire, so a guid left on such a node is neither validated, bound nor a
 * dependency.
 */
const TEXTURE_ASSET_NODE_TYPES: ReadonlySet<string> = new Set(["param.texture", ...TEXTURE_SAMPLE_NODE_TYPES, ...CUBE_TEXTURE_NODE_TYPES]);

export function materialNodeTakesTextureAsset(type: string): boolean {
  return TEXTURE_ASSET_NODE_TYPES.has(type);
}

/** Whether the texture of such a node is a cube, which no other node can read. */
export function materialNodeTakesCubeTexture(type: string): boolean {
  return CUBE_TEXTURE_NODE_TYPES.has(type);
}

/** Whether a node shows what lies behind the surface: an Opaque or Masked one is itself part of that (`material.sceneColorBlend`). */
export function materialNodeNeedsSeeThrough(type: string): boolean {
  return type === "input.sceneColor";
}

/**
 * Whether an input with nothing typed or wired uses a value of the node's own (the element's size, the surface's normal,
 * the mesh UV) instead of 0: a number input the catalog declares no default for. Its fields are blank until a value is
 * typed. A Material Function's inputs and outputs are not in the catalog, and read 0.
 */
export function materialInputIsBlankWhenUnset(type: string, pinId: string): boolean {
  const pin = BY_TYPE.get(type)?.inputs.find((entry) => entry.id === pinId);
  return pin !== undefined && pin.defaultValue === undefined && (pin.type.kind === "generic" || isNumericType(pin.type.kind));
}

export function nodeIsLegalInDomain(
  type: string,
  domain: MaterialDomain,
): boolean {
  const definition = BY_TYPE.get(type);
  if (!definition) return false;
  if (domain === "landscape" && definition.notInLandscape) return false;
  return definition.domains ? definition.domains.includes(domain) || (domain === "landscape" && definition.domains.includes("surface")) : true;
}

export function nodeIsLegalInStage(
  type: string,
  stage: MaterialStage,
): boolean {
  const definition = BY_TYPE.get(type);
  if (!definition) return false;
  return definition.stages ? definition.stages.includes(stage) : true;
}

/**
 * Palette rows for one domain. Function plumbing nodes are hydrated per host; Named Reroutes are
 * listed per graph by `namedReroutePaletteNodes`.
 */
export function materialPaletteEntries(
  domain: MaterialDomain,
): MaterialNodeDefinition[] {
  return MATERIAL_CATALOG.filter(
    (definition) =>
      definition.type !== "function.input" &&
      definition.type !== "function.output" &&
      definition.category !== "Reroute" &&
      nodeIsLegalInDomain(definition.type, domain),
  );
}

export function terminalNodeTypeFor(domain: MaterialDomain): string {
  if (domain === "text") return "output.text";
  if (domain === "ui") return "output.ui";
  if (domain === "postProcess") return "output.postProcess";
  if (domain === "particle") return "output.particle";
  if (domain === "decal") return "output.decal";
  if (domain === "portal") return "output.portal";
  return "output.surface";
}
