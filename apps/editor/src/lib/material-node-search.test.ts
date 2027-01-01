import { expect, it } from "vitest";
import { searchPaletteNodes, type PaletteNode } from "@haptic/graph-ui";
import { materialPaletteNodes, type MaterialDomain } from "@haptic/shader-graph";

/** Unreal Engine's Material Expressions and Material Functions, as Epic writes their names, by the node that does the same. */
const UNREAL_NAMES: Record<string, string> = {
  Constant: "const.float", Constant2Vector: "const.vec2", Constant3Vector: "const.vec3", Constant4Vector: "const.vec4",
  ScalarParameter: "param.float", VectorParameter: "param.color", TextureSample: "texture.sample", TextureCoordinate: "input.uv",
  Add: "math.add", Subtract: "math.subtract", Multiply: "math.multiply", Divide: "math.divide", Abs: "math.abs", Power: "math.pow",
  LinearInterpolate: "math.mix", "Linear Interpolate": "math.mix", Lerp: "math.mix", OneMinus: "math.oneMinus", Saturate: "math.saturate",
  Logarithm: "math.log", Logarithm2: "math.log2", Logarithm10: "math.log10", Exponential: "math.exp", Exponential2: "math.exp2",
  SquareRoot: "math.sqrt", Fmod: "math.mod", Frac: "math.fract", Ceil: "math.ceil", Truncate: "math.truncate", Min: "math.min", Max: "math.max",
  SmoothStep: "math.smoothstep", Step: "math.step", ConstantBiasScale: "math.biasScale", RemapValueRange: "math.remap", SphereMask: "math.sphereMask",
  Arctangent2: "math.atan2", DotProduct: "vector.dot", CrossProduct: "vector.cross", AppendVector: "vector.append", ComponentMask: "vector.mask",
  DeriveNormalZ: "vector.deriveNormalZ", RotateAboutAxis: "vector.rotateAboutAxis", If: "logic.if",
  Transform: "space.transformVector", TransformVector: "space.transformVector", TransformPosition: "space.transformPosition",
  VertexNormalWS: "input.worldNormal", PixelNormalWS: "input.worldNormal", VertexTangentWS: "input.worldTangent", AbsoluteWorldPosition: "input.worldPosition",
  CameraPositionWS: "input.cameraPosition", CameraVectorWS: "input.viewDirection", CameraVector: "input.viewDirection", ReflectionVectorWS: "input.reflectionVector",
  ObjectPositionWS: "input.objectPosition", ActorPositionWS: "input.objectPivot", ObjectPivotPoint: "input.objectPivot", StaticSwitch: "logic.staticSwitch", StaticSwitchParameter: "param.staticSwitch", StaticBoolParameter: "param.staticSwitch", QualitySwitch: "logic.qualitySwitch",
  ObjectBounds: "input.objectBounds", ObjectRadius: "input.objectRadius", ObjectOrientation: "input.objectOrientation", ObjectScale: "input.objectScale",
  TwoSidedSign: "input.twoSidedSign", ScreenPosition: "input.screenUv", ViewSize: "input.screenSize", PixelDepth: "input.pixelDepth", SceneDepth: "input.sceneDepth",
  VertexColor: "input.vertexColor", DepthFade: "input.depthFade", Panner: "texture.panner", Rotator: "texture.rotator", FlipBook: "texture.flipbook", BumpOffset: "texture.bumpOffset", "Parallax Mapping": "texture.bumpOffset",
  WorldAlignedTexture: "texture.triplanar", TextureProperty: "texture.size", "Texel Size": "texture.size", Fresnel: "shading.fresnel", BlendAngleCorrectedNormals: "shading.normalBlend", Desaturation: "color.desaturate",
  HueShift: "color.hueShift", BlackBody: "color.blackBody", CheapContrast: "color.contrast", CheapContrast_RGB: "color.contrast", Noise: "noise.levels", VectorNoise: "noise.vector",
  DDX: "derivative.ddx", DDY: "derivative.ddy", Custom: "custom.glsl", MaterialFunctionCall: "function.call",
  Blend_Screen: "color.blendScreen", Blend_Overlay: "color.blendOverlay", Blend_ColorBurn: "color.blendColorBurn", Blend_ColorDodge: "color.blendColorDodge",
  Blend_Difference: "color.blendDifference", Blend_Exclusion: "color.blendExclusion", Blend_HardLight: "color.blendHardLight", Blend_SoftLight: "color.blendSoftLight",
  Blend_LinearBurn: "color.blendLinearBurn", Blend_LinearDodge: "math.add", "Blend Linear Dodge": "math.add", Blend_LinearLight: "color.blendLinearLight",
  Blend_PinLight: "color.blendPinLight", Blend_Lighten: "math.max", Blend_Darken: "math.min", Blend_Multiply: "math.multiply",
  SceneColor: "input.sceneColor", ParticleColor: "input.particleColor",
  ParticlePositionWS: "input.particlePosition", ParticleDirection: "input.particleDirection", ParticleSpeed: "input.particleSpeed",
  ParticleRelativeTime: "input.particleRelativeTime", ParticleSize: "input.particleSize", DynamicParameter: "input.dynamicParameter",
};
const domainOf = (id: string): MaterialDomain => id === "input.sceneColor" ? "postProcess" : id.startsWith("input.particle") || id === "input.dynamicParameter" ? "particle" : "surface";

it("finds each Material node by the name Unreal Engine gives it", () => {
  const found = Object.fromEntries(Object.entries(UNREAL_NAMES).map(([name, id]) =>
    [name, searchPaletteNodes(materialPaletteNodes(domainOf(id)) as PaletteNode[], name)[0]?.id ?? "nothing"]));
  expect(found).toEqual(UNREAL_NAMES);
});
