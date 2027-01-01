import { COMPONENT_TWEEN_PROPERTIES, ENGINE_DEFAULT_ACTOR_CLASSES } from "@haptic/core";
import {
  pin, EXEC, FLOAT, INT, VEC2, VEC3, VEC4, ROTATOR, QUAT, COLOR, TRANSFORM,
  objectRef, enumRef, defaultJsValue,
  ENGINE_EASING_CURVE_ENUM_ID, ENGINE_TWEEN_SPACE_ENUM_ID,
  type GraphPin, type NodeDefinition, type PinType,
} from "@haptic/scripting";
import { SCENE_LAYER_ELEMENT_CLASSES, selfActorPin, selfPin, subject } from "./self-pin";

const curve = enumRef(ENGINE_EASING_CURVE_ENUM_ID);
const space = enumRef(ENGINE_TWEEN_SPACE_ENUM_ID);
const actor = objectRef("Actor");
const component = objectRef("ActorComponent");
const layerCamera = objectRef("LayerCamera");
const scrollBox = objectRef("2DScrollBoxComponent");
/** A Scene Layer actor or component (Render Transform tweens); unwired, the object running the graph. */
const renderTarget = objectRef("Object");
const identityTransform = {
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  scale: { x: 1, y: 1, z: 1 },
};

/** The output that runs at once as the tween starts, and the one that runs as it ends. */
const STARTED = "started", COMPLETED = "execOut";

/**
 * A property tween's Target. It also takes the default actors whose component has the property (the runtime tweens
 * that component) and, for Scroll Offset, the lists that scroll like a 2D Scroll Box.
 */
function componentTarget(type: PinType, property: string): GraphPin {
  const takes = COMPONENT_TWEEN_PROPERTIES[property]?.takes;
  const holders = takes ? ENGINE_DEFAULT_ACTOR_CLASSES.filter((entry) => takes(entry.componentClassId)) : [];
  const accepts = holders.flatMap((entry) => (type === scrollBox ? [entry.componentClassId, entry.classId] : [entry.classId]).map((id) => objectRef(id)));
  return { ...subject(pin("target", "Target", "in", type)), ...(accepts.length > 0 ? { accepts } : {}) };
}

function tweenNode(
  id: string, title: string, value: PinType, target?: PinType,
  property?: string, transformSpace = false,
  // A color starts opaque: one picked on the pin keeps the default's alpha.
  initial: unknown = value.kind === "transform" ? identityTransform : value.kind === "color" ? { x: 1, y: 1, z: 1, w: 1 } : defaultJsValue(value),
): NodeDefinition {
  return {
    id: `tween.${id}`, title: `Tween ${title}`, category: "tween",
    // Latent only while Completed is wired. Code calls it for the whole tween.
    latent: true, latentOutput: COMPLETED, nodeApiOmits: [STARTED], runsWithoutSubject: true,
    ...(target === renderTarget ? { targetClasses: SCENE_LAYER_ELEMENT_CLASSES } : {}),
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin(STARTED, "then", "out", EXEC),
      { ...pin(COMPLETED, "Completed", "out", EXEC), runsWhenSkipped: true as const },
      target === actor ? selfActorPin("target", "Target")
        : target === renderTarget ? selfPin("target", "Target", renderTarget)
        : target ? componentTarget(target, property!)
        : { ...pin("target", "Target", "in", value), reference: "required" as const },
      pin("a", "A", "in", value, "data", true, initial),
      pin("b", "B", "in", value, "data", true, initial),
      pin("duration", "Duration", "in", FLOAT, "data", true, 2),
      pin("curve", "Curve", "in", curve, "data", true, "linear"),
      ...(transformSpace ? [pin("space", "Space", "in", space, "data", true, "local")] : []),
    ],
    codegen: (ctx) => {
      if (!ctx.continueIf || (!target && !ctx.reference)) {
        throw new Error("Tween nodes require a compiler with writable references and conditional latent completion");
      }
      const args = `${JSON.stringify(value.kind)}, ${ctx.input("a")}, ${ctx.input("b")}, ${ctx.input("duration")}, ${ctx.input("curve")}`;
      const call = target
        ? `ctx.tweenProperty(${ctx.input("target")}, ${JSON.stringify(property)}, ${args}${transformSpace ? `, ${ctx.input("space")}` : ""})`
        : `ctx.tweenValue(${ctx.ownedReference?.("target") ?? ctx.reference!("target")}, ${args})`;
      // Nothing waits for it then, so what fails while it runs is reported here.
      if (!ctx.hasOutputConsumer?.(COMPLETED)) ctx.emit(`${call}.then(undefined, (error) => ctx.$chainFailed(error));`);
      else if (ctx.waitBeside && ctx.hasOutputConsumer(STARTED)) ctx.waitBeside(`(yield ${call})`, COMPLETED, STARTED);
      else ctx.continueIf(`(yield ${call})`);
    },
  };
}

export const tweenNodes: NodeDefinition[] = [
  tweenNode("float", "Float", FLOAT),
  tweenNode("integer", "Int", INT),
  tweenNode("vector2", "Vector2", VEC2),
  tweenNode("vector3", "Vector3", VEC3),
  tweenNode("vector4", "Vector4", VEC4),
  tweenNode("rotator", "Rotator", ROTATOR),
  tweenNode("quaternion", "Quaternion", QUAT),
  tweenNode("color", "Color", COLOR),
  tweenNode("transform", "Transform", TRANSFORM),
  tweenNode("actorPosition", "Actor Location", VEC3, actor, "actor.position", true),
  tweenNode("actorRotation", "Actor Rotation", ROTATOR, actor, "actor.rotation", true),
  tweenNode("actorScale", "Actor Scale", VEC3, actor, "actor.scale", true, { x: 1, y: 1, z: 1 }),
  tweenNode("actorTransform", "Actor Transform", TRANSFORM, actor, "actor.transform", true),
  tweenNode("componentPosition", "Component Location", VEC3, component, "component.position", true),
  tweenNode("componentRotation", "Component Rotation", ROTATOR, component, "component.rotation", true),
  tweenNode("componentScale", "Component Scale", VEC3, component, "component.scale", true, { x: 1, y: 1, z: 1 }),
  tweenNode("componentTransform", "Component Transform", TRANSFORM, component, "component.transform", true),
  tweenNode("opacity", "2D Opacity", FLOAT, component, "overlay.opacity"),
  tweenNode("tint", "2D Tint", COLOR, component, "overlay.tint"),
  tweenNode("scrollOffset", "Scroll Offset", VEC2, scrollBox, "scroll.offset"),
  tweenNode("layoutSize", "Layout Size", VEC2, component, "layout.size"),
  tweenNode("textFontSize", "Text Font Size", FLOAT, component, "text.fontSize"),
  tweenNode("textColor", "Text Color", COLOR, component, "text.color"),
  tweenNode("textOutline", "Text Outline", FLOAT, component, "text.outline"),
  tweenNode("textOutlineColor", "Text Outline Color", COLOR, component, "text.outlineColor"),
  tweenNode("textWrapSize", "Text Wrap Size", VEC2, component, "text.wrapSize"),
  tweenNode("renderTransformTranslation", "Render Transform Translation", VEC2, renderTarget, "renderTransform.translation"),
  tweenNode("renderTransformRotation", "Render Transform Rotation", FLOAT, renderTarget, "renderTransform.rotation"),
  tweenNode("renderTransformScale", "Render Transform Scale", VEC2, renderTarget, "renderTransform.scale", false, { x: 1, y: 1 }),
  tweenNode("renderTransformShear", "Render Transform Shear", VEC2, renderTarget, "renderTransform.shear"),
  tweenNode("layerCameraLocation", "Layer Camera Location", VEC2, layerCamera, "layerCamera.location"),
  tweenNode("layerCameraRotation", "Layer Camera Rotation", FLOAT, layerCamera, "layerCamera.rotation"),
  tweenNode("layerCameraZoom", "Layer Camera Zoom", FLOAT, layerCamera, "layerCamera.zoom", false, 1),
];
