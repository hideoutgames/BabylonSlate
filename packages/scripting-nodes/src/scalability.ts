import { DEFAULT_WATER_STYLE } from "@haptic/core";
import { pin, enumRef, structRef, BOOL, FLOAT, INT, COLOR, EXEC, type NodeDefinition, type GraphPin, type CodegenContext } from "@haptic/scripting";

const result = () => pin("result", "Result", "out", structRef("engine:ScalabilityResult"));
const exec = () => [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC)];
const input = (name: string, label: string, type: GraphPin["type"], defaultValue?: unknown): GraphPin =>
  ({ ...pin(name, label, "in", type), ...(defaultValue !== undefined ? { defaultValue } : {}) });
function setter(id: string, title: string, inputs: GraphPin[], request: (ctx: CodegenContext) => string): NodeDefinition {
  return { id: `scalability.${id}`, title, category: "scalability", pins: () => [...exec(), ...inputs, result()],
    codegen: (ctx) => ctx.emit(`${ctx.output("result")} = ctx.requestScalability(${request(ctx)});`) };
}
function setting(id: string, title: string, type: string, path: string[]): NodeDefinition {
  return setter(id, title, [input("settings", "Settings", structRef(`engine:${type}`))], (ctx) => {
    const settings = type === "CelShading" || type === "PixelArt" ? `((s) => ({ ...s, ...(s?.outlineColor === undefined ? {} : { outlineColor: Array.isArray(s.outlineColor) ? s.outlineColor : [s.outlineColor.x, s.outlineColor.y, s.outlineColor.z] }) }))(${ctx.input("settings")})` : ctx.input("settings");
    const body = path.reduceRight((value, key) => `{ ${key}: ${value} }`, settings);
    return `{ kind: "patch", render: ${body} }`;
  });
}
/** RGB tuple of a graph Color, reading the color once. */
const rgbTuple = (color: string) => `((c) => [c.x, c.y, c.z])(${color})`;
/** Core serializes RGB tuples; graph Color fields use the native x/y/z/w value. */
const graphSnapshot = (expression: string) => `((s) => { if (!s) return s; const color = (c) => ({ x: c?.[0] ?? 0.03, y: c?.[1] ?? 0.03, z: c?.[2] ?? 0.03, w: 1 }); const value = (v) => !v ? v : ({ ...v, render: { ...v.render, cel: { ...v.render.cel, outlineColor: color(v.render.cel?.outlineColor) }, pixelArt: { ...v.render.pixelArt, outlineColor: color(v.render.pixelArt?.outlineColor) } } }); return { ...s, requested: value(s.requested), effective: value(s.effective) }; })(${expression})`;
export const scalabilityNodes: NodeDefinition[] = [
  { id: "scalability.getEffective", title: "Get Effective Scalability", category: "scalability", pure: true,
    pins: () => [pin("settings", "Settings", "out", structRef("engine:ScalabilitySnapshot")), pin("ready", "Ready", "out", BOOL),
      pin("vignetteColor", "Vignette Color", "out", COLOR), pin("outlineColor", "CEL Outline Color", "out", COLOR)],
    // Every output of one statement reads the same snapshot.
    codegen: (ctx) => {
      const s = ctx.shared?.("ctx.getScalability()") ?? "ctx.getScalability()";
      return { settings: graphSnapshot(s), ready: `(${s}?.effective != null)`,
        vignetteColor: `((c) => ({ x: c?.[0] ?? 0, y: c?.[1] ?? 0, z: c?.[2] ?? 0, w: 1 }))(${s}?.effective?.render.effects?.vignette.color)`,
        outlineColor: `((c) => ({ x: c?.[0] ?? 0.03, y: c?.[1] ?? 0.03, z: c?.[2] ?? 0.03, w: 1 }))(${s}?.effective?.render.cel?.outlineColor)` };
    } },
  setter("setPreset", "Set Scalability Preset",
    [input("preset", "Preset", enumRef("engine:ScalabilityPreset"), "medium")], (ctx) => `{ kind: "preset", preset: ${ctx.input("preset")} }`),
  setter("setRenderScale", "Set Render Scale",
    [input("scale", "Scale", FLOAT, 1)], (ctx) => `{ kind: "patch", render: { quality: { resolution: { scale: ${ctx.input("scale")} } } } }`),
  setter("setResolution", "Set Render Resolution",
    [input("width", "Width", INT, 1920), input("height", "Height", INT, 1080)], (ctx) => `{ kind: "patch", render: { width: ${ctx.input("width")}, height: ${ctx.input("height")}, customResolution: true, blackBars: true } }`),
  setter("setFrameCap", "Set Frame Cap",
    [input("fps", "Frames per Second", FLOAT, 60)], (ctx) => `{ kind: "patch", frameCap: ${ctx.input("fps")} }`),
  setter("setShadowsEnabled", "Set Shadows Enabled",
    [input("enabled", "Enabled", BOOL, true)], (ctx) => `{ kind: "patch", render: { shadows: { enabled: ${ctx.input("enabled")} } } }`),
  setter("setAntiAliasingQuality", "Set Anti-Aliasing Quality",
    [input("quality", "Quality", enumRef("engine:AntiAliasingQuality"), "high")],
    (ctx) => `{ kind: "patch", render: { quality: { postprocessing: { antiAliasingQuality: ${ctx.input("quality")} } } } }`),
  setter("setAntiAliasingMethod", "Set Anti-Aliasing Method",
    [input("method", "Method", enumRef("engine:AntiAliasingMethod"), "msaa")],
    (ctx) => `{ kind: "patch", render: { antiAliasing: { method: ${ctx.input("method")} } } }`),
  setter("setOcclusionCulling", "Set Occlusion Culling",
    [input("enabled", "Enabled", BOOL, true)], (ctx) => `{ kind: "patch", render: { occlusionCulling: ${ctx.input("enabled")} } }`),
  setter("setVignetteColor", "Set Vignette Color",
    [input("color", "Color", COLOR, { x: 0, y: 0, z: 0, w: 1 })], (ctx) => `{ kind: "patch", render: { effects: { vignette: { color: ${rgbTuple(ctx.input("color"))} } } } }`),
  setter("setRenderMode", "Set Render Mode",
    [input("mode", "Mode", enumRef("engine:RenderMode"), "pbr")], (ctx) => `{ kind: "patch", render: { mode: ${ctx.input("mode")} } }`),
  setting("setResolutionQuality", "Set Resolution Quality", "ResolutionQuality", ["quality", "resolution"]),
  setting("setShadowQuality", "Set Shadow Quality", "ShadowQuality", ["shadows"]),
  setting("setShadowAppearance", "Set Shadow Appearance", "ShadowAppearance", ["shadows"]),
  setting("setLightingQuality", "Set Lighting Quality", "LightingQuality", ["quality", "lighting"]),
  setting("setTextureQuality", "Set Texture Quality", "TextureQuality", ["quality", "textures"]),
  setting("setMaterialQuality", "Set Material Quality", "MaterialQuality", ["quality", "materials"]),
  setting("setGeometryQuality", "Set Geometry Quality", "GeometryQuality", ["quality", "geometry"]),
  setting("setWaterQuality", "Set Water Quality", "WaterQuality", ["quality", "water"]),
  setter("setWaterStyle", "Set Water Style",
    [input("style", "Style", enumRef("engine:WaterStyle"), DEFAULT_WATER_STYLE)], (ctx) => `{ kind: "patch", render: { water: { style: ${ctx.input("style")} } } }`),
  setting("setPostProcessingQuality", "Set Post-Processing Quality", "PostProcessingQuality", ["quality", "postprocessing"]),
  setting("setEffects", "Set Rendering Effects", "RenderEffects", ["effects"]),
  setting("setCelShading", "Set CEL Shading", "CelShading", ["cel"]),
  setter("setCelOutlines", "Set CEL Outlines",
    [input("enabled", "Enabled", BOOL, true), input("color", "Color", COLOR, { x: 0.03, y: 0.03, z: 0.03, w: 1 }), input("width", "Width", FLOAT, 1)],
    (ctx) => `{ kind: "patch", render: { cel: { outlinesEnabled: ${ctx.input("enabled")}, outlineColor: ${rgbTuple(ctx.input("color"))}, outlineWidth: ${ctx.input("width")} } } }`),
  setting("setPixelArt", "Set Pixel Art", "PixelArt", ["pixelArt"]),
  setter("setPixelArtEnabled", "Set Pixel Art Enabled",
    [input("enabled", "Enabled", BOOL, true)], (ctx) => `{ kind: "patch", render: { pixelArt: { enabled: ${ctx.input("enabled")} } } }`),
  setter("setPixelArtStyle", "Set Pixel Art Style",
    [input("style", "Style", enumRef("engine:PixelArtStyle"), "world")], (ctx) => `{ kind: "patch", render: { pixelArt: { style: ${ctx.input("style")} } } }`),
  setter("setPixelArtOutlines", "Set Pixel Art Outlines",
    [input("enabled", "Enabled", BOOL, true), input("color", "Color", COLOR, { x: 0.03, y: 0.03, z: 0.03, w: 1 }), input("width", "Width", INT, 1)],
    (ctx) => `{ kind: "patch", render: { pixelArt: { outlinesEnabled: ${ctx.input("enabled")}, outlineColor: ${rgbTuple(ctx.input("color"))}, outlineWidth: ${ctx.input("width")} } } }`),
  setting("setEnvironmentLighting", "Set Environment Lighting", "EnvironmentLighting", ["environmentLighting"]),
  setter("reset", "Reset Scalability to Defaults", [], () => `{ kind: "reset" }`),
  { id: "flow.event.scalabilityChanged", title: "Event On Scalability Changed", category: "scalability", pure: true,
    pins: () => [pin("execOut", "Then", "out", EXEC), pin("settings", "Settings", "out", structRef("engine:ScalabilitySnapshot"))],
    codegen: () => ({ settings: graphSnapshot("ctx.args.settings") }) },
];
