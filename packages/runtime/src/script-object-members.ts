import { optionNames } from "./scene-layer-layout-script";
import {
  ACTOR_TAGS_PROPERTY,
  EULER_SCRATCH,
  eulerToQuatScratch,
  normalizeQuatScratch,
  normalizeTagContainer,
  quatToRotator,
  normalizeOverlayVisibility,
  OVERLAY_VISIBILITY_STATES,
  overlayVisibilityFromVisible,
  rotatorToQuat,
  type OverlayVisibility,
  type RotatorObject,
  type TagContainer,
  type Transform,
  type Vec3,
} from "@haptic/core";
import { Actor, ActorComponent, EngineObject, writeObservedPosition, writeObservedRotation, writeObservedScale } from "@haptic/object-model";
import {
  actorChainWorldTransform, actorLocalPoseForWorld, actorParentGuid, copyTransform, inverseQuaternionInto,
} from "./actor-world-transform";
import type { HostContextMembers } from "./script-context-types";
import { asActor, asActorComponent, finiteRotator, finiteVector, moveBody, transformTarget } from "./script-host-helpers";
import type { ScriptHostServices } from "./script-host-services";
import { propertyTweenReference } from "./tween-targets";
import { RENDER_TRANSFORM_CHANNEL_TYPES, scriptRenderTransform, writeRenderTransform } from "./render-transform-writes";
import { componentWorldTransform } from "./tween-transforms";
import { hasLayerVisibility, layerVisibilityDrawn, layerVisibilityOf, writeLayerVisibility } from "./scene-layer-visibility";

type ObjectMemberKey =
  | "setActorHidden" | "isActorHidden" | "setComponentVisible" | "isComponentVisible" | "getElementVisibility" | "setElementVisibility"
  | "componentTransform" | "setComponentTransform" | "actorDistance"
  | "getRenderTransform" | "setRenderTransform" | "setRenderTransformValue"
  | "addActorLocalOffset" | "addActorLocalOffsetXYZ"
  | "addActorLocalRotation" | "addActorLocalRotationPYR"
  | "addActorWorldRotation" | "addActorWorldRotationPYR"
  | "getActorWorldLocation" | "setActorWorldLocation" | "getActorWorldRotation" | "setActorWorldRotation"
  | "getActorWorldScale" | "setActorWorldScale" | "findNearestActor" | "directionToActor"
  | "teleportActor" | "getActorTags" | "setActorTags"
  | "getObjectClass" | "classIsChildOf" | "getDisplayName";

const INV_PARENT_SCRATCH: Transform["rotation"] = { x: 0, y: 0, z: 0, w: 1 };

const TRANSFORM_VALUE_TYPES = { position: "vec3", rotation: "rotator", scale: "vec3", transform: "transform" } as const;

/** A live component that has a place in its actor (not a 2D anchor or a Movement Component). */
function spatialComponent(target: unknown): ActorComponent | null {
  const component = asActorComponent(target);
  return component && !component.destroyed && component.owner && !component.owner.destroyed ? component : null;
}

/** The component and every component attached below it on the same actor. */
function withDescendants(component: ActorComponent): ActorComponent[] {
  const owner = component.owner;
  if (!owner) return [component];
  const result = [component];
  const ids = new Set([component.guid, component.sourceId].filter((id): id is string => Boolean(id)));
  for (let grew = true; grew;) {
    grew = false;
    for (const candidate of owner.components) {
      if (result.includes(candidate) || candidate.destroyed || !candidate.parentId || !ids.has(candidate.parentId)) continue;
      result.push(candidate);
      ids.add(candidate.guid);
      if (candidate.sourceId) ids.add(candidate.sourceId);
      grew = true;
    }
  }
  return result;
}

/**
 * Visibility, component transforms, actor offsets and rotations, actor Tags and class reads
 * (`scripting-nodes`: actor, component, transform, tags and object groups).
 */
export function createObjectMembers(services: ScriptHostServices): Pick<HostContextMembers, ObjectMemberKey> {
  const findActor = (guid: string) => services.findActor?.(guid);
  // Set Element Visibility names it does not know, each reported once.
  const unknownVisibilities = new Set<string>();
  const worldOf = (actor: Actor): Transform | null => actorChainWorldTransform(actor, findActor);
  /** The frame an actor's transform is relative to: its parent actor's world pose, or undefined without a parent in the world. */
  const parentPose = (actor: Actor): Transform | null | undefined => {
    const parentId = actorParentGuid(actor);
    const parent = parentId ? findActor(parentId) : undefined;
    return parent && worldOf(parent);
  };
  const addActorLocalOffsetXYZ = (actor: unknown, dx: number, dy: number, dz: number, teleport?: boolean): void => {
    const target = transformTarget(actor);
    if (!target || !Number.isFinite(dx) || !Number.isFinite(dy) || !Number.isFinite(dz)) return;
    // Local axes are the actor's own rotation; its scale does not stretch the offset.
    const r = target.transform.rotation;
    const ix = r.w * dx + r.y * dz - r.z * dy;
    const iy = r.w * dy + r.z * dx - r.x * dz;
    const iz = r.w * dz + r.x * dy - r.y * dx;
    const iw = -r.x * dx - r.y * dy - r.z * dz;
    const nx = target.transform.position.x + (ix * r.w + iw * -r.x + iy * -r.z - iz * -r.y);
    const ny = target.transform.position.y + (iy * r.w + iw * -r.y + iz * -r.x - ix * -r.z);
    const nz = target.transform.position.z + (iz * r.w + iw * -r.z + ix * -r.y - iy * -r.x);
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) return;
    writeObservedPosition(target.transform, nx, ny, nz);
    moveBody(services, target, teleport);
  };
  const addActorLocalRotationPYR = (actor: unknown, pitch: number, yaw: number, roll: number, teleport?: boolean): void => {
    const target = transformTarget(actor);
    if (!target || !Number.isFinite(pitch) || !Number.isFinite(yaw) || !Number.isFinite(roll)) return;
    eulerToQuatScratch(pitch, yaw, roll);
    const bx = EULER_SCRATCH.x, by = EULER_SCRATCH.y, bz = EULER_SCRATCH.z, bw = EULER_SCRATCH.w;
    const a = target.transform.rotation;
    const px = a.w * bx + a.x * bw + a.y * bz - a.z * by;
    const py = a.w * by - a.x * bz + a.y * bw + a.z * bx;
    const pz = a.w * bz + a.x * by - a.y * bx + a.z * bw;
    const pw = a.w * bw - a.x * bx - a.y * by - a.z * bz;
    normalizeQuatScratch(px, py, pz, pw);
    writeObservedRotation(target.transform, EULER_SCRATCH.x, EULER_SCRATCH.y, EULER_SCRATCH.z, EULER_SCRATCH.w);
    moveBody(services, target, teleport);
  };
  const addActorWorldRotationPYR = (actor: unknown, pitch: number, yaw: number, roll: number, teleport?: boolean): void => {
    const target = transformTarget(actor);
    if (!target || !Number.isFinite(pitch) || !Number.isFinite(yaw) || !Number.isFinite(roll)) return;
    eulerToQuatScratch(pitch, yaw, roll);
    let dx = EULER_SCRATCH.x, dy = EULER_SCRATCH.y, dz = EULER_SCRATCH.z, dw = EULER_SCRATCH.w;
    const frame = parentPose(target);
    if (frame === null) return;
    if (frame) {
      const { rotation: parent, scale } = frame;
      // World delta in the parent's frame: parent⁻¹ × delta × parent, applied before the local rotation.
      const inv = inverseQuaternionInto(parent, INV_PARENT_SCRATCH);
      const tx = inv.w * dx + inv.x * dw + inv.y * dz - inv.z * dy;
      const ty = inv.w * dy - inv.x * dz + inv.y * dw + inv.z * dx;
      const tz = inv.w * dz + inv.x * dy - inv.y * dx + inv.z * dw;
      const tw = inv.w * dw - inv.x * dx - inv.y * dy - inv.z * dz;
      dx = tw * parent.x + tx * parent.w + ty * parent.z - tz * parent.y;
      dy = tw * parent.y - tx * parent.z + ty * parent.w + tz * parent.x;
      dz = tw * parent.z + tx * parent.y - ty * parent.x + tz * parent.w;
      dw = tw * parent.w - tx * parent.x - ty * parent.y - tz * parent.z;
      // A mirrored parent turns the child's axes over, so the delta turns the other way about each of them that flips.
      // An uneven scale only skews what is drawn: solving its matrix for the rotation would stop turning after a while.
      const flipX = scale.x < 0, flipY = scale.y < 0, flipZ = scale.z < 0;
      if (flipY !== flipZ) dx = -dx;
      if (flipX !== flipZ) dy = -dy;
      if (flipX !== flipY) dz = -dz;
    }
    const r = target.transform.rotation;
    const px = dw * r.x + dx * r.w + dy * r.z - dz * r.y;
    const py = dw * r.y - dx * r.z + dy * r.w + dz * r.x;
    const pz = dw * r.z + dx * r.y - dy * r.x + dz * r.w;
    const pw = dw * r.w - dx * r.x - dy * r.y - dz * r.z;
    normalizeQuatScratch(px, py, pz, pw);
    writeObservedRotation(target.transform, EULER_SCRATCH.x, EULER_SCRATCH.y, EULER_SCRATCH.z, EULER_SCRATCH.w);
    moveBody(services, target, teleport);
  };
  /**
   * An actor's world pose: its own (script) pose without a parent, else composed through its ancestors. Null for a
   * missing or destroyed actor or a parent cycle.
   */
  const worldPose = (actor: unknown): Transform | null => {
    const target = asActor(actor);
    if (!target || target.destroyed) return null;
    return actorParentGuid(target) === null ? target.scriptTransform : worldOf(target);
  };
  /** Writes one channel of the parent-relative pose that puts `actor` at a world pose differing from its own only there. */
  const setWorldChannel = (actor: unknown, channel: "position" | "rotation" | "scale", value: Vec3 | Transform["rotation"], teleport?: boolean): void => {
    const target = transformTarget(actor);
    const current = target && worldPose(target);
    if (!target || !current) return;
    const local = actorLocalPoseForWorld(target, { ...copyTransform(current), [channel]: value }, findActor);
    if (!local) return;
    const v = local[channel] as Record<"x" | "y" | "z" | "w", number>;
    if (channel === "position") writeObservedPosition(target.transform, v.x, v.y, v.z);
    else if (channel === "scale") writeObservedScale(target.transform, v.x, v.y, v.z);
    else writeObservedRotation(target.transform, v.x, v.y, v.z, v.w);
    moveBody(services, target, teleport);
  };
  /** A Visibility decides what its element's layer lays out, so what reads the layout later this frame needs a new one. */
  const setLayerVisibility = (element: Actor | ActorComponent, state: OverlayVisibility) =>
    writeLayerVisibility(element, state, (name, value) => {
      element.setVariable(name, value);
      services.requestSceneLayerLayout?.();
    });
  return {
    // On a Scene Layer element the Bool nodes read and write its Visibility: hidden is Collapsed, shown Visible.
    setActorHidden: (actor, hidden) => {
      const target = asActor(actor);
      if (!target || target.destroyed) return;
      if (hasLayerVisibility(target)) setLayerVisibility(target, overlayVisibilityFromVisible(hidden !== true));
      else target.setVariable("visible", hidden !== true);
    },
    isActorHidden: (actor) => {
      const target = asActor(actor);
      return !!target && (hasLayerVisibility(target) ? !layerVisibilityDrawn(target) : target.getVariable("visible") === false);
    },
    setComponentVisible: (target, visible, propagate) => {
      const component = spatialComponent(target);
      if (!component) return;
      for (const entry of propagate === true ? withDescendants(component) : [component]) {
        if (hasLayerVisibility(entry)) { setLayerVisibility(entry, overlayVisibilityFromVisible(visible === true)); continue; }
        if ((entry.getVariable("visible") !== false) === (visible === true)) continue;
        entry.setVariable("visible", visible === true);
        services.refreshComponent?.(entry, "visible");
      }
    },
    isComponentVisible: (target) => {
      const component = asActorComponent(target);
      if (!component) return false;
      return hasLayerVisibility(component) ? layerVisibilityDrawn(component) : component.getVariable("visible") !== false;
    },
    getElementVisibility: (target) => {
      const element = asActor(target) ?? asActorComponent(target);
      return element && hasLayerVisibility(element) ? layerVisibilityOf(element) : "visible";
    },
    setElementVisibility: (target, value) => {
      const element = asActor(target) ?? asActorComponent(target);
      if (typeof value === "string" && value !== "" && !(OVERLAY_VISIBILITY_STATES as readonly string[]).includes(value) && !unknownVisibilities.has(value)) {
        unknownVisibilities.add(value);
        services.log("warning", "Script", `Set Element Visibility does not know "${value}", so it changes nothing. Use ${optionNames(OVERLAY_VISIBILITY_STATES)}.`);
      }
      if (!element || element.destroyed || !hasLayerVisibility(element) || !(OVERLAY_VISIBILITY_STATES as readonly unknown[]).includes(value)) return;
      setLayerVisibility(element, normalizeOverlayVisibility(value));
    },
    componentTransform: (target, space) => {
      const component = spatialComponent(target);
      if (!component) return null;
      return space === "world" ? componentWorldTransform(component, findActor) : copyTransform(component.transform);
    },
    setComponentTransform: (target, channel, value, space) => {
      const component = spatialComponent(target);
      const type = TRANSFORM_VALUE_TYPES[channel];
      if (!component || !type) return;
      propertyTweenReference(component, `component.${channel}`, type, space === "world" ? "world" : "local", services)?.set(value);
    },
    getRenderTransform: (target) => scriptRenderTransform(target),
    setRenderTransform: (target, translation, rotation, scale, shear, pivot) => {
      writeRenderTransform(target, { translation, rotation, scale, shear, pivot }, services);
    },
    setRenderTransformValue: (target, channel, value) => {
      const type = RENDER_TRANSFORM_CHANNEL_TYPES[channel];
      if (type) propertyTweenReference(target, `renderTransform.${channel}`, type, undefined, services)?.set(value);
    },
    findNearestActor: (origin, actors) => {
      const point = finiteVector(origin as Parameters<typeof finiteVector>[0], 0);
      let nearest: Actor | null = null;
      let best = Infinity;
      if (point && Array.isArray(actors)) {
        for (const entry of actors) {
          const actor = asActor(entry);
          if (!actor || actor.destroyed) continue;
          const at = actorParentGuid(actor) === null ? actor.transform.position : worldOf(actor)?.position;
          if (!at) continue;
          const distance = Math.hypot(at.x - point.x, at.y - point.y, at.z - point.z);
          // The first of equally near actors wins.
          if (distance < best) {
            best = distance;
            nearest = actor;
          }
        }
      }
      return { actor: nearest, distance: nearest ? best : 0 };
    },
    directionToActor: (a, b) => {
      const from = asActor(a);
      const to = asActor(b);
      if (!from || from.destroyed || !to || to.destroyed) return { x: 0, y: 0, z: 0 };
      const start = actorParentGuid(from) === null ? from.transform.position : worldOf(from)?.position;
      const end = actorParentGuid(to) === null ? to.transform.position : worldOf(to)?.position;
      if (!start || !end) return { x: 0, y: 0, z: 0 };
      const dx = end.x - start.x, dy = end.y - start.y, dz = end.z - start.z;
      const length = Math.hypot(dx, dy, dz);
      return length > 0 ? { x: dx / length, y: dy / length, z: dz / length } : { x: 0, y: 0, z: 0 };
    },
    actorDistance: (a, b) => {
      const from = asActor(a);
      const to = asActor(b);
      if (!from || from.destroyed || !to || to.destroyed) return 0;
      const start = actorParentGuid(from) === null ? from.transform.position : worldOf(from)?.position;
      const end = actorParentGuid(to) === null ? to.transform.position : worldOf(to)?.position;
      return start && end ? Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z) : 0;
    },
    addActorLocalOffset: (actor, offset, teleport) => {
      const delta = finiteVector(offset, 0);
      if (delta) addActorLocalOffsetXYZ(actor, delta.x, delta.y, delta.z, teleport);
    },
    addActorLocalOffsetXYZ,
    addActorLocalRotation: (actor, rotation, teleport) => {
      const rotator = finiteRotator(rotation);
      if (rotator) addActorLocalRotationPYR(actor, rotator.pitch, rotator.yaw, rotator.roll, teleport);
    },
    addActorLocalRotationPYR,
    addActorWorldRotation: (actor, rotation, teleport) => {
      const rotator = finiteRotator(rotation);
      if (rotator) addActorWorldRotationPYR(actor, rotator.pitch, rotator.yaw, rotator.roll, teleport);
    },
    addActorWorldRotationPYR,
    getActorWorldLocation: (actor): Vec3 => {
      const position = worldPose(actor)?.position;
      return position ? { x: position.x, y: position.y, z: position.z } : { x: 0, y: 0, z: 0 };
    },
    setActorWorldLocation: (actor, location, teleport) => {
      const position = finiteVector(location, 0);
      if (position) setWorldChannel(actor, "position", position, teleport);
    },
    getActorWorldRotation: (actor): RotatorObject => {
      const rotation = worldPose(actor)?.rotation;
      return rotation ? quatToRotator(rotation) : { pitch: 0, yaw: 0, roll: 0 };
    },
    setActorWorldRotation: (actor, rotation, teleport) => {
      const rotator = finiteRotator(rotation);
      if (rotator) setWorldChannel(actor, "rotation", rotatorToQuat(rotator), teleport);
    },
    // With a parent whose scale is not uniform and a turned actor, the world scale is the nearest pose's (the basis is sheared).
    getActorWorldScale: (actor): Vec3 => {
      const scale = worldPose(actor)?.scale;
      return scale ? { x: scale.x, y: scale.y, z: scale.z } : { x: 1, y: 1, z: 1 };
    },
    setActorWorldScale: (actor, scale) => {
      const next = finiteVector(scale, 1);
      if (next) setWorldChannel(actor, "scale", next);
    },
    teleportActor: (actor, location, rotation, resetVelocity) => {
      const target = transformTarget(actor);
      const position = finiteVector(location, 0);
      const rotator = finiteRotator(rotation);
      if (!target || !position || !rotator) return;
      Object.assign(target.transform.position, position);
      Object.assign(target.transform.rotation, rotatorToQuat(rotator));
      services.teleportActor?.(target, { velocity: resetVelocity === true ? "reset" : "preserve" });
      services.notePoseJump?.(target);
    },
    getActorTags: (actor) => normalizeTagContainer(asActor(actor)?.getVariable(ACTOR_TAGS_PROPERTY)),
    setActorTags: (actor, tags) => {
      const target = asActor(actor);
      if (target && !target.destroyed) target.setVariable(ACTOR_TAGS_PROPERTY, normalizeTagContainer(tags) satisfies TagContainer);
    },
    getObjectClass: (object) =>
      object instanceof EngineObject && !object.destroyed && object.classId ? object.classId : null,
    classIsChildOf: (classId, parentClassId) => {
      const id = typeof classId === "string" ? classId.trim() : "";
      const parent = typeof parentClassId === "string" ? parentClassId.trim() : "";
      if (!id || !parent) return false;
      return id === parent || (services.classRegistry?.isA(id, parent) ?? false);
    },
    getDisplayName: (object) => {
      if (!(object instanceof EngineObject) || object.destroyed) return "";
      // An actor or component shows its name; any other object, and an unnamed one, its class.
      const name = object instanceof ActorComponent ? object.displayName : object instanceof Actor ? object.getVariable("name") : undefined;
      return typeof name === "string" && name.trim() ? name : object.classId ?? "";
    },
  };
}
