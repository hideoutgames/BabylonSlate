import { DEFORMER_MAX_COORDINATE, humanizePropertyLabel, isUIControl2DClass, LAYER_COMPONENT_CLASS_ID, parseDeformerProperties, PORTAL_CLASS_ID } from "@haptic/core";
import { Actor, ENGINE_CLASS_SCRIPT_APIS, engineScriptApiFor, GameInstance, LayerCamera, type ActorComponent, type EngineObject } from "@haptic/object-model";
import { particleParameterArg, particleParameterResult } from "./particle-parameter-bindings";
import { copyPlainData } from "./plain-data";
import { destroyedClassName, reportCodeMistake, UNKNOWN_COMPONENT_FUNCTION_DIAGNOSTIC_CODE } from "./destroyed-access";
import { isLivePortal } from "./portal-links";
import { asActor, asActorComponent, vec3Arg } from "./script-host-helpers";
import type { ScriptHostServices } from "./script-host-services";
import { splineComponentFunction } from "./spline-script";
import { componentTargetFunction } from "./component-targets";
import { isText2DAppearOperation } from "./text2d-appear-runtime";
import { componentVoiceId } from "./runtime-voices";

/** What each of a Portal's switches writes: the property, and its value. */
const PORTAL_SWITCHES: Readonly<Record<string, readonly [string, boolean]>> = {
  enablePortal: ["enabled", true], disablePortal: ["enabled", false],
  enablePortalTeleport: ["teleportEnabled", true], disablePortalTeleport: ["teleportEnabled", false],
};

/** What native component functions read from their `ScriptHost`. */
export interface ComponentFunctionHost {
  readonly services: ScriptHostServices;
  /** A Class's or Prefab's name as the editor shows it, from its loaded script; undefined for an engine class. */
  classDisplayName(classId: string): string | undefined;
  canInvokeOwner(owner: EngineObject): boolean;
  /** Sends what a component property already stored changes. */
  applyComponentVariable(component: ActorComponent, name: string, value: unknown): void;
  /** Stores a component property and sends what it changes; an unchanged value sends nothing (`unchangedComponentWrite`). */
  writeComponentVariable(component: ActorComponent, name: string, value: unknown): void;
}

/**
 * Whether `target` (a component, or an actor with functions of its own) may be told `name` now. An actor spawned from a Tick enters the world as that tick phase ends:
 * what it is told to do before then it does right after its Begin Play; a question has no answer yet.
 */
function admitted(host: ComponentFunctionHost, target: EngineObject, name: string, args: Record<string, unknown>): boolean {
  if (host.canInvokeOwner(target)) return true;
  if (!/^(is|get|convert)/.test(name)) {
    const asked = copyPlainData(args);
    host.services.runOnceSpawned?.(target, () => callNativeComponentFunction(host, target, name, asked));
  }
  return false;
}

const functionNames = new Map<string, ReadonlySet<string>>();

/** Whether engine class `classId` has a function of runtime name `name`: those its Call nodes call. */
function hasComponentFunction(classId: string, name: string): boolean {
  let names = functionNames.get(classId);
  if (!names) functionNames.set(classId, names = new Set(engineScriptApiFor(classId)?.functions?.map((fn) => fn.runtime)));
  return names.has(name);
}

let everyFunctionName: ReadonlySet<string> | null = null;

/** Whether any engine class has a function of runtime name `name`. */
function anyClassHasFunction(name: string): boolean {
  everyFunctionName ??= new Set(ENGINE_CLASS_SCRIPT_APIS.flatMap((api) => (api.functions ?? []).map((fn) => fn.runtime)));
  return everyFunctionName.has(name);
}

/** An object's class as messages name it: `Movement`, `2D Slider`, `Light Actor`, or a project class's own name. */
export function objectClassDisplayName(object: EngineObject, classDisplayName: (classId: string) => string | undefined): string {
  const name = destroyedClassName(object, classDisplayName);
  if (name !== object.classId || classDisplayName(object.classId)) return name;
  // A label that starts in lowercase is split into words.
  return humanizePropertyLabel(`${name.charAt(0).toLowerCase()}${name.slice(1).replace(/Component$/, "")}`);
}

/** Reports a name `target` has no function of, which only Code can pass: a graph's Call node names one of its functions. */
function unknownFunction(host: ComponentFunctionHost, target: EngineObject, name: string): Record<string, unknown> {
  reportCodeMistake(host.services, {
    severity: "error", code: UNKNOWN_COMPONENT_FUNCTION_DIAGNOSTIC_CODE,
    message: `${objectClassDisplayName(target, host.classDisplayName)} has no function "${name}", so nothing was called.`,
  });
  return { success: false };
}

/**
 * `ctx.callComponentFunction` on an engine component, plus Add Camera Offset on a Layer Camera, the two Scene Layer actor functions and the Game
 * Instance's two about its Scene, with the outputs its Call nodes read. The checks
 * run in order and the order is the precedence, including where the destroyed-component and owner
 * admission gates sit, so keep it one chain.
 */
export function callNativeComponentFunction(
  host: ComponentFunctionHost,
  target: EngineObject | null | undefined,
  name: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  if (target instanceof LayerCamera) {
    if (name !== "addLayerCameraOffset") return unknownFunction(host, target, name);
    const delta = args.delta as { x?: unknown; y?: unknown } | null | undefined;
    host.services.setLayerCamera?.(target, { x: target.state.x + Number(delta?.x), y: target.state.y + Number(delta?.y) });
    return {};
  }
  if (target instanceof Actor && name === "switchSceneLayerActor") {
    return { actor: admitted(host, target, name, args) ? host.services.switchSceneLayerActor?.(target, args.index) ?? null : null };
  }
  if (target instanceof Actor && name === "getCurrentSceneLayerActor") {
    return { actor: host.services.getCurrentSceneLayerActor?.(target) ?? null };
  }
  if (target instanceof GameInstance) {
    if (name === "getSceneLoadingProgress") return { progress: host.services.getSceneLoadingProgress?.() ?? 1 };
    if (name === "getSceneReference") {
      const scene = host.services.getSceneReference?.(target) ?? null;
      return { scene: scene && !scene.destroyed ? scene : null };
    }
  }
  const component = asActorComponent(target);
  if (!component) return target && !anyClassHasFunction(name) ? unknownFunction(host, target, name) : {};
  if (!hasComponentFunction(component.classId, name)) return unknownFunction(host, component, name);
  if (component.classId === LAYER_COMPONENT_CLASS_ID) {
    if (name === "getLayerActor") return { actor: host.services.getLayerActor?.(component) ?? null };
    if (name === "getLayerComponentSceneLayer") return { layer: host.services.getLayerComponentSceneLayer?.(component) ?? null };
    if (name === "requestLayerRedraw") {
      if (admitted(host, component, name, args)) host.services.requestLayerRedraw?.(component);
      return {};
    }
    const miss = { hit: false, layerLocation: { x: 0, y: 0 }, canvasPosition: { x: 0, y: 0 }, distance: 0 };
    if (name === "projectCursorToLayerComponent") return host.services.projectCursorToLayerComponent?.(component) ?? miss;
    if (name === "projectTouchToLayerComponent") {
      const finger = Number(args.finger);
      return host.services.projectTouchToLayerComponent?.(component, Number.isFinite(finger) ? Math.trunc(finger) : 0) ?? miss;
    }
  }
  if (component.classId === "2DRichTextComponent" && isText2DAppearOperation(name)) {
    if (admitted(host, component, name, args)) host.services.text2DAppear?.(component, name);
    return {};
  }
  if (component.classId === "2DRichTextComponent" && name === "refreshText") {
    if (admitted(host, component, name, args)) host.services.refreshRichText?.(component);
    return {};
  }
  if (name === "setFocusTarget") return { success: admitted(host, component, name, args) && host.services.setFocusTarget?.(component) === true };
  if (name === "clearFocusTarget") {
    if (admitted(host, component, name, args)) host.services.clearFocusTarget?.(component);
    return {};
  }
  if (name === "beginTextEditing") return { success: admitted(host, component, name, args) && host.services.beginTextEditing?.(component) === true };
  if (name === "endTextEditing") {
    if (admitted(host, component, name, args)) host.services.endTextEditing?.(component);
    return {};
  }
  if (name.startsWith("painter")) return { success: admitted(host, component, name, args) && host.services.paint2D?.(component, name, args) === true };
  if (isUIControl2DClass(component.classId)) return { success: admitted(host, component, name, args) && host.services.uiControlFunction?.(component, name, args) === true };
  if (component.classId === "DynamicRuntimeMeshComponent") {
    if (!admitted(host, component, name, args)) return { success: false };
    return host.services.dynamicMeshFunction?.(component, name, args) ?? { success: false };
  }
  if (component.classId === "DeformerComponent" &&
    (name === "setDeformerControlPointOffset" || name === "resetDeformerControlPoints")) {
    if (!admitted(host, component, name, args)) return { success: false };
    const properties = parseDeformerProperties({ resolution: component.getVariable("resolution"), offsets: component.getVariable("offsets") });
    if (name === "resetDeformerControlPoints") properties.offsets.fill(0);
    else {
      const index = args.index;
      const value = args.offset;
      const offset = Array.isArray(value) ? value : value && typeof value === "object"
        ? [(value as Record<string, unknown>).x, (value as Record<string, unknown>).y, (value as Record<string, unknown>).z] : [];
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= properties.offsets.length / 3 ||
        ![0, 1, 2].every((axis) => typeof offset[axis] === "number" && Number.isFinite(offset[axis]) && Math.abs(offset[axis]) <= DEFORMER_MAX_COORDINATE)) return { success: false };
      for (const axis of [0, 1, 2]) properties.offsets[index * 3 + axis] = offset[axis] as number;
    }
    component.setVariable("offsets", properties.offsets);
    host.applyComponentVariable(component, "offsets", properties.offsets);
    return { success: true };
  }
  if (component.classId === "SplineComponent") {
    const result = splineComponentFunction(component, name, args);
    if (result) return result;
  }
  if (component.classId === "MovementComponent") {
    if (!admitted(host, component, name, args)) return {};
    return host.services.movementFunction?.(component, name, args) ?? {};
  }
  // Property writes apply while the owner loads, like Set Variable; On
  // Text Changed of an actor spawned in this tick waits for its Begin Play. A destroyed component takes no write.
  if (component.destroyed) return {};
  if (component.classId === PORTAL_CLASS_ID) {
    const write = PORTAL_SWITCHES[name];
    if (write) host.writeComponentVariable(component, write[0], write[1]);
    if (name !== "linkPortal") return {};
    const target = args.linkTo ?? null;
    if (target !== null && !isLivePortal(target)) return { success: false };
    host.writeComponentVariable(component, "linkTo", target);
    return { success: true };
  }
  if (name === "setText") {
    host.writeComponentVariable(component, "text", String(args.text ?? ""));
    return {};
  }
  const targeted = componentTargetFunction(host, component, name, args);
  if (targeted) return targeted;
  if (name === "setConstraintTarget" && component.classId === "PhysicsConstraintComponent") {
    const actor = asActor(args.actor);
    if (args.actor != null && (!actor || actor.destroyed)) {
      if (actor) reportCodeMistake(host.services, {
        severity: "warning", code: "script.destroyed_input",
        message: "Set Connected Actor got a destroyed actor, so the Physics Constraint keeps its connection. Check the actor with Is Valid, or give it None to disconnect.",
      });
      return {};
    }
    const targetActorId = actor?.guid ?? "";
    component.setVariable("targetActorId", targetActorId);
    host.applyComponentVariable(component, "targetActorId", targetActorId);
    return {};
  }
  // Playback, camera, physics and navigation calls need an admitted owner.
  if (!admitted(host, component, name, args)) return {};
  if (name === "playAudio") {
    const owner = component.owner;
    const assetGuid = component.getVariable("audioAssetGuid");
    if (typeof assetGuid === "string" && assetGuid && owner) {
      host.services.playSound?.(assetGuid, Number(component.getVariable("volume") ?? 1), {
        emitterActorGuid: owner.guid,
        loop: component.getVariable("loop") === true,
        voiceId: componentVoiceId(component),
      });
    }
    return {};
  }
  if (name === "stopAudio") {
    host.services.stopSound?.(componentVoiceId(component));
    return {};
  }
  if (name === "playParticles" && component.owner) {
    host.services.setParticlePlaying?.(
      component.owner.guid,
      true,
      component.guid,
    );
    return {};
  }
  if (name === "isParticlesPlaying") {
    return { playing: !!component.owner && host.services.isParticlesPlaying?.(component.owner.guid, component.guid) === true };
  }
  if (name === "restartParticles" && component.owner) {
    host.services.setParticlePlaying?.(component.owner.guid, true, component.guid, true);
    return {};
  }
  if (name === "emitParticleBurst" && component.owner) {
    host.services.emitParticleBurst?.(component.owner.guid, Number(args.count), Number(args.slot ?? -1), component.guid);
    return {};
  }
  const particleParameter = /^(set|get)Particle(Float|Vector2|Vector3|Color)Parameter$/.exec(name);
  if (particleParameter || name === "resetParticleParameter") {
    const owner = component.owner;
    const parameterName = String(args.name ?? "");
    if (name === "resetParticleParameter") {
      return { success: !!owner && host.services.resetParticleParameter?.(owner.guid, parameterName, component.guid) === true };
    }
    const [, action, kind] = particleParameter!;
    if (action === "set") {
      if (owner) host.services.setParticleParameter?.(owner.guid, parameterName, particleParameterArg(kind!, args.value), component.guid);
      return {};
    }
    const result = (owner && host.services.getParticleParameter?.(owner.guid, parameterName, component.guid)) || { found: false, value: [] };
    return { found: result.found, value: particleParameterResult(kind!, result.value) };
  }
  if (name === "stopParticles" && component.owner) {
    host.services.setParticlePlaying?.(
      component.owner.guid,
      false,
      component.guid,
    );
    return {};
  }
  if (name === "possessCamera" && component.owner) {
    host.services.possessCamera?.(component);
    return {};
  }
  if (name === "addImpulse" && component.owner) {
    const impulse = vec3Arg(args.impulse);
    host.services.addImpulse?.(
      component.owner,
      impulse,
      Number(args.strength ?? 1),
      "Add Impulse",
    );
    return {};
  }
  if (name === "moveTo" && component.owner) {
    host.services.moveTo?.(component.owner, vec3Arg(args.destination));
    return {};
  }
  if (name === "stopMovement" && component.owner) {
    host.services.stopMovement?.(component.owner);
    return {};
  }
  return {};
}
