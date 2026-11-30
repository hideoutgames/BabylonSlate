import { pin, enumRef, structRef, BOOL, FLOAT, INT, COLOR, EXEC, type NodeDefinition, type GraphPin, type CodegenContext } from "@haptic/scripting";

const result = () => pin("result", "Result", "out", structRef("engine:ScalabilityResult"));
const exec = () => [pin("execIn", "Exec", "in", EXEC), pin("execOut", "Then", "out", EXEC)];
const input = (name: string, label: string, type: GraphPin["type"], defaultValue?: unknown): GraphPin =>
  ({ ...pin(name, label, "in", type), ...(defaultValue !== undefined ? { defaultValue } : {}) });
function setter(id: string, title: string, description: string, inputs: GraphPin[], request: (ctx: CodegenContext) => string): NodeDefinition {
  return { id: `scalability.${id}`, title, description, category: "scalability", pins: () => [...exec(), ...inputs, result()],
    codegen: (ctx) => ctx.emit(`${ctx.output("result")} = ctx.requestScalability(${request(ctx)});`) };
}
function setting(id: string, title: string, description: string, type: string, path: string[]): NodeDefinition {
  return setter(id, title, description, [input("settings", "Settings", structRef(`engine:${type}`))], (ctx) => {
    const settings = type === "CelShading" ? `((s) => ({ ...s, ...(s?.outlineColor === undefined ? {} : { outlineColor: Array.isArray(s.outlineColor) ? s.outlineColor : [s.outlineColor.x, s.outlineColor.y, s.outlineColor.z] }) }))(${ctx.input("settings")})` : ctx.input("settings");
    const body = path.reduceRight((value, key) => `{ ${key}: ${value} }`, settings);
    return `{ kind: "patch", render: ${body} }`;
  });
}
/** RGB tuple of a graph Color, reading the color once. */
const rgbTuple = (color: string) => `((c) => [c.x, c.y, c.z])(${color})`;
/** Core serializes RGB tuples; graph Color fields use the native x/y/z/w value. */
const graphSnapshot = (expression: string) => `((s) => { if (!s) return s; const value = (v) => !v ? v : ({ ...v, render: { ...v.render, cel: { ...v.render.cel, outlineColor: ((c) => ({ x: c?.[0] ?? 0.03, y: c?.[1] ?? 0.03, z: c?.[2] ?? 0.03, w: 1 }))(v.render.cel?.outlineColor) } } }); return { ...s, requested: value(s.requested), effective: value(s.effective) }; })(${expression})`;
export const scalabilityNodes: NodeDefinition[] = [
  { id: "scalability.getEffective", title: "Get Effective Scalability", category: "scalability", pure: true,
    description: "Read requested and last renderer-confirmed settings. Ready is false before the first ready frame; pending or failed requests retain the previous effective values.",
    pins: () => [pin("settings", "Settings", "out", structRef("engine:ScalabilitySnapshot")), pin("ready", "Ready", "out", BOOL),
      pin("vignetteColor", "Vignette Color", "out", COLOR), pin("outlineColor", "CEL Outline Color", "out", COLOR)],
    // Every output of one statement reads the same snapshot.
    codegen: (ctx) => {
      const s = ctx.shared?.("ctx.getScalability()") ?? "ctx.getScalability()";
      return { settings: graphSnapshot(s), ready: `(${s}?.effective != null)`,
        vignetteColor: `((c) => ({ x: c?.[0] ?? 0, y: c?.[1] ?? 0, z: c?.[2] ?? 0, w: 1 }))(${s}?.effective?.render.effects?.vignette.color)`,
        outlineColor: `((c) => ({ x: c?.[0] ?? 0.03, y: c?.[1] ?? 0.03, z: c?.[2] ?? 0.03, w: 1 }))(${s}?.effective?.render.cel?.outlineColor)` };
    } },
  setter("setPreset", "Set Scalability Preset", "Apply a session quality tier. CEL/PBR, outline appearance, artistic effects, the Anti-Aliasing Method, shadow appearance and Occlusion Culling remain independently authored.",
    [input("preset", "Preset", enumRef("engine:ScalabilityPreset"), "medium")], (ctx) => `{ kind: "preset", preset: ${ctx.input("preset")} }`),
  setter("setRenderScale", "Set Render Scale", "Set the 3D world render scale (0.25 to 1). Wait for the settings-changed event for effective values.",
    [input("scale", "Scale", FLOAT, 1)], (ctx) => `{ kind: "patch", render: { quality: { resolution: { scale: ${ctx.input("scale")} } } } }`),
  setter("setResolution", "Set Render Resolution", "Lock the output dimensions with letterboxing. Reset Scalability To Defaults restores the authored output policy.",
    [input("width", "Width", INT, 1920), input("height", "Height", INT, 1080)], (ctx) => `{ kind: "patch", render: { width: ${ctx.input("width")}, height: ${ctx.input("height")}, customResolution: true, blackBars: true } }`),
  setter("setFrameCap", "Set Frame Cap", "Cap the game's frames per second, which also sets how often game logic runs; 0 follows the display's refresh rate. A cap runs at the fastest even division of the refresh rate at or below it. The physics rate is unchanged.",
    [input("fps", "Frames Per Second", FLOAT, 60)], (ctx) => `{ kind: "patch", frameCap: ${ctx.input("fps")} }`),
  setter("setShadowsEnabled", "Set Shadows Enabled", "Enable or disable shadows for this session while retaining shadow settings.",
    [input("enabled", "Enabled", BOOL, true)], (ctx) => `{ kind: "patch", render: { shadows: { enabled: ${ctx.input("enabled")} } } }`),
  setter("setAntiAliasingQuality", "Set Anti-Aliasing Quality", "Set how much the project's Anti-Aliasing Method may cost for this session: with MSAA, Low draws FXAA, Medium 2 samples and High 4. FXAA and Off ignore it. The view prepares its replacement graph before acknowledging the request.",
    [input("quality", "Quality", enumRef("engine:AntiAliasingQuality"), "high")],
    (ctx) => `{ kind: "patch", render: { quality: { postprocessing: { antiAliasingQuality: ${ctx.input("quality")} } } } }`),
  setter("setAntiAliasingMethod", "Set Anti-Aliasing Method", "Override the project's Anti-Aliasing Method for this session: MSAA, FXAA or off. Quality presets leave it; Reset Scalability To Defaults returns to the project's. The view prepares its replacement graph before acknowledging the request.",
    [input("method", "Method", enumRef("engine:AntiAliasingMethod"), "msaa")],
    (ctx) => `{ kind: "patch", render: { antiAliasing: { method: ${ctx.input("method")} } } }`),
  setter("setOcclusionCulling", "Set Occlusion Culling", "Override the project's Occlusion Culling for this session. Quality presets leave it; Reset Scalability To Defaults returns to the project's.",
    [input("enabled", "Enabled", BOOL, true)], (ctx) => `{ kind: "patch", render: { occlusionCulling: ${ctx.input("enabled")} } }`),
  setter("setVignetteColor", "Set Vignette Color", "Set the display-space vignette tint without changing its enablement or weight.",
    [input("color", "Color", COLOR, { x: 0, y: 0, z: 0, w: 1 })], (ctx) => `{ kind: "patch", render: { effects: { vignette: { color: ${rgbTuple(ctx.input("color"))} } } } }`),
  setter("setRenderMode", "Set Render Mode", "Switch PBR/CEL for this session through the shared material owner. The result remains pending until ready.",
    [input("mode", "Mode", enumRef("engine:RenderMode"), "pbr")], (ctx) => `{ kind: "patch", render: { mode: ${ctx.input("mode")} } }`),
  setting("setResolutionQuality", "Set Resolution Quality", "Configure the 3D world render scale for this session.", "ResolutionQuality", ["quality", "resolution"]),
  setting("setShadowQuality", "Set Shadow Quality", "Configure shadow maps, filter quality, distance and local admission. Resource changes prepare at a frame boundary.", "ShadowQuality", ["shadows"]),
  setting("setShadowAppearance", "Set Shadow Appearance", "Override the project's shadow filter, contact hardening, bias and distance fade for this session, over the Scene's. Quality presets leave them; Reset Scalability To Defaults returns to the Scene's or the project's.", "ShadowAppearance", ["shadows"]),
  setting("setLightingQuality", "Set Lighting Quality", "Choose automatic or explicit local-light admission within the current quality tier.", "LightingQuality", ["quality", "lighting"]),
  setting("setTextureQuality", "Set Texture Quality", "Set texture LOD bias, anisotropy and the managed byte budget. Device anisotropy limits appear in effective readback.", "TextureQuality", ["quality", "textures"]),
  setting("setGeometryQuality", "Set Geometry Quality", "Enable automatic Model LOD, scale the distance at which simplified levels take over, and cap what Mirrors draw live. Applies without reloading models.", "GeometryQuality", ["quality", "geometry"]),
  setting("setWaterQuality", "Set Water Quality", "Cap render-only water cost: shading detail, mesh density, contact resolution, refraction, reflections and FFT detail. Buoyancy and surface queries are unchanged. Device limits appear in effective readback.", "WaterQuality", ["quality", "water"]),
  setting("setPostProcessingQuality", "Set Post Processing Quality", "Scale passes that opt into scalable resolution and set the Anti-Aliasing Quality. Artistic effect enablement and the Anti-Aliasing Method remain independent.", "PostProcessingQuality", ["quality", "postprocessing"]),
  setting("setEffects", "Set Rendering Effects", "Configure the supported color pipeline, tone mapping, exposure, bloom and vignette for this session.", "RenderEffects", ["effects"]),
  setting("setCelShading", "Set CEL Shading", "Change CEL banding, specular, light mixing and outlines without changing project defaults.", "CelShading", ["cel"]),
  setter("setCelOutlines", "Set CEL Outlines", "Set strictly occluded global CEL outlines. Component styles and editor selection remain independent.",
    [input("enabled", "Enabled", BOOL, true), input("color", "Color", COLOR, { x: 0.03, y: 0.03, z: 0.03, w: 1 }), input("width", "Width", FLOAT, 1)],
    (ctx) => `{ kind: "patch", render: { cel: { outlinesEnabled: ${ctx.input("enabled")}, outlineColor: ${rgbTuple(ctx.input("color"))}, outlineWidth: ${ctx.input("width")} } } }`),
  setting("setEnvironmentLighting", "Set Environment Lighting", "Change IBL enablement, intensity, orientation and CEL strength. Environment assets remain authored scene data.", "EnvironmentLighting", ["environmentLighting"]),
  setter("reset", "Reset Scalability To Defaults", "Return to the values the session started with: the project's rendering settings (its Anti-Aliasing Method among them) with this device's Scalability in the editor, the values baked at packaging in a packaged game. Scene overrides apply again. Persistent player preferences are separate.", [], () => `{ kind: "reset" }`),
  { id: "flow.event.scalabilityChanged", title: "Event On Scalability Changed", category: "scalability", pure: true,
    description: "Runs when the renderer confirms or rejects the latest request. Read the result and effective settings; stale completions are ignored.",
    pins: () => [pin("execOut", "Then", "out", EXEC), pin("settings", "Settings", "out", structRef("engine:ScalabilitySnapshot"))],
    codegen: () => ({ settings: graphSnapshot("ctx.args.settings") }) },
];
