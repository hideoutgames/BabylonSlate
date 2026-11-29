import {
  pin,
  type GraphPin,
  type NodeDefinition,
  EXEC,
  FLOAT,
  INT,
  VEC2,
  assetRef,
  objectRef,
} from "@haptic/scripting";
import { selfActorPin, selfPin, subject } from "./self-pin";
import { pinDefaultSceneLayerClassId } from "./selector-typed-output";

const LAYER = objectRef("SceneLayer");
const SCENE_LAYER_ASSET = assetRef("SceneLayer");
const MATERIAL_ASSET = assetRef("Material");
/** A Scene Layer actor or one of its components; unwired, the object running the graph. */
const renderTarget = (): GraphPin => selfPin("target", "Target", objectRef("Object"));
const RENDER_TRANSFORM_VALUES = [
  { channel: "translation", id: "Translation", title: "Translation", type: VEC2, fallback: { x: 0, y: 0 } },
  { channel: "rotation", id: "Rotation", title: "Rotation", type: FLOAT, fallback: 0 },
  { channel: "scale", id: "Scale", title: "Scale", type: VEC2, fallback: { x: 1, y: 1 } },
  { channel: "shear", id: "Shear", title: "Shear", type: VEC2, fallback: { x: 0, y: 0 } },
  { channel: "pivot", id: "Pivot", title: "Pivot", type: VEC2, fallback: { x: 0.5, y: 0.5 } },
] as const;

/** Render Transform: what a Scene Layer actor or component draws, never its layout or hit area (`ctx.*RenderTransform*`). */
const renderTransformNodes: NodeDefinition[] = [
  {
    id: "scene-layer.getRenderTransform",
    title: "Get Render Transform",
    category: "scene-layer",
    pure: true,
    pins: () => [renderTarget(), ...RENDER_TRANSFORM_VALUES.map((entry) => pin(entry.channel, entry.title, "out", entry.type))],
    codegen: (ctx) => Object.fromEntries(RENDER_TRANSFORM_VALUES.map((entry) =>
      [entry.channel, `ctx.getRenderTransform(${ctx.input("target")}).${entry.channel}`])),
  },
  {
    id: "scene-layer.setRenderTransform",
    title: "Set Render Transform",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      renderTarget(),
      ...RENDER_TRANSFORM_VALUES.map((entry) => pin(entry.channel, entry.title, "in", entry.type, "data", true, entry.fallback)),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setRenderTransform(${ctx.input("target")}, ${RENDER_TRANSFORM_VALUES.map((entry) => ctx.input(entry.channel)).join(", ")});`);
    },
  },
  ...RENDER_TRANSFORM_VALUES.map((entry): NodeDefinition => ({
    id: `scene-layer.setRenderTransform${entry.id}`,
    title: `Set Render Transform ${entry.title}`,
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      renderTarget(),
      pin("value", `New ${entry.title}`, "in", entry.type, "data", true, entry.fallback),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.setRenderTransformValue(${ctx.input("target")}, ${JSON.stringify(entry.channel)}, ${ctx.input("value")});`);
    },
  })),
];

export const sceneLayerNodes: NodeDefinition[] = [
  ...renderTransformNodes,
  {
    id: "scene-layer.create",
    title: "Create Scene Layer",
    category: "scene-layer",
    latent: true,
    // Layer is typed as the picked asset's Scene Layer class (`SceneLayer:<guid>`), a subclass of SceneLayer.
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("asset", "Asset", "in", SCENE_LAYER_ASSET),
      pin("zOrder", "Z-Order", "in", INT),
      pin("out", "Layer", "out", objectRef(pinDefaultSceneLayerClassId(properties, "asset"))),
    ],
    codegen: (ctx) => {
      const out = ctx.output("out");
      ctx.emit(
        `${out} = (yield ctx.createSceneLayerAsync(${ctx.input("asset")}, ${ctx.input("zOrder")}));`,
      );
    },
  },
  {
    id: "scene-layer.remove",
    title: "Remove Scene Layer",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("layer", "Layer", "in", LAYER)),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.removeSceneLayer(${ctx.input("layer")});`);
    },
  },
  {
    id: "scene-layer.clear",
    title: "Clear Scene Layer",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.clearSceneLayers();`);
    },
  },
  {
    id: "scene-layer.registerPostProcess",
    title: "Register Scene Layer Post-Processing",
    description: "Adds a post-process Material after the passes every Scene Layer shares and returns the new pass's Material Object.",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("material", "Material", "in", MATERIAL_ASSET),
      pin("pass", "Pass", "out", objectRef("MaterialObject")),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `${ctx.output("pass")} = ctx.registerSceneLayerPostProcess(${ctx.input("material")});`,
      );
    },
  },
  {
    id: "scene-layer.unregisterPostProcess",
    title: "Unregister Scene Layer Post-Processing",
    description: "Removes the first pass that uses a Material from the post-processing every Scene Layer shares.",
    category: "scene-layer",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("material", "Material", "in", MATERIAL_ASSET),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.unregisterSceneLayerPostProcess(${ctx.input("material")});`,
      );
    },
  },
  {
    id: "scene-layer.getOwningSceneLayer",
    title: "Get Owning Scene Layer",
    category: "scene-layer",
    pure: true,
    pins: () => [
      selfActorPin("actor", "Actor"),
      pin("out", "Layer", "out", LAYER),
    ],
    codegen: (ctx) => ({
      out: `ctx.getOwningSceneLayer(${ctx.input("actor")})`,
    }),
  },
];
