/**
 * The names an engine object already answers to as a JavaScript object: every member of the object-model classes'
 * prototypes (`getVariable`, `destroyed`, `transform`, …), every own property their constructors define (`guid`,
 * `classId`, `variables`, `owner`, `world`, `components`, …), `Object.prototype`'s, and the names JavaScript and
 * common libraries look up by duck typing (`then`, `toJSON`, …). The runtime never installs a Code member accessor
 * under one of these names (`code-object-members.ts` in the runtime), and the Code compiler warns about a public
 * member of an object class named like one, which another object's reference therefore cannot reach.
 */
import { CurveObject } from "./curve-object";
import {
  Actor,
  ActorComponent,
  EngineObject,
  GameInstance,
  GameSubsystem,
  LayerCamera,
  MaterialObject,
  PostProcessMaterialObject,
  Scene,
  SceneCameraManager,
  SceneLayer,
  SceneLayerActorSwitcher,
  SceneLayerPostProcessing,
  SceneStreamingActor,
  SceneSubsystem,
} from "./objects";
import { TimelineClipInstance, TimelineClipObject } from "./timeline-clip-object";
import { TimelineObject } from "./timeline-object";

/**
 * Names looked up on any object by duck typing: a thenable's `then` (a Promise resolved with an engine object reads
 * it), `toJSON` (`JSON.stringify`), conversions, and what test and UI libraries probe.
 */
const DUCK_TYPED_NAMES: readonly string[] = [
  "then", "catch", "finally", "toJSON", "constructor", "valueOf", "toString", "toLocaleString", "prototype", "__proto__",
  "inspect", "asymmetricMatch", "$$typeof", "nodeType", "length", "call", "apply", "bind",
];

/**
 * One object of every object-model class, made as the engine makes it, so the own properties its constructor defines
 * are read from the real class rather than listed by hand. A class added to the object model belongs here.
 */
export function sampleEngineObjects(): EngineObject[] {
  const actor = new Actor({ classId: "Actor" });
  const component = new ActorComponent({ classId: "ActorComponent" });
  const scene = new Scene({ assetGuid: "sample-scene", sceneName: "Sample" });
  const clip = { id: "clip", playRate: 1, loopMode: "once" } as unknown as ConstructorParameters<typeof TimelineClipObject>[0];
  return [
    new EngineObject({ classId: "Object" }),
    actor,
    new SceneLayerActorSwitcher({ classId: "SceneLayerActorSwitcher" }),
    new SceneStreamingActor({ classId: "SceneStreamingActor" }),
    component,
    new MaterialObject(component, "sample-material", 0),
    new LayerCamera(actor),
    new SceneCameraManager(),
    new SceneLayer({ assetGuid: "sample-layer", zOrder: 0 }),
    scene,
    new SceneLayerPostProcessing(),
    new PostProcessMaterialObject(scene, { materialGuid: "sample-material" } as unknown as ConstructorParameters<typeof PostProcessMaterialObject>[1]),
    new GameInstance({ classId: "GameInstance" }),
    new GameSubsystem({ classId: "GameSubsystem", guid: "sample-game-subsystem" }),
    new SceneSubsystem({ classId: "SceneSubsystem", guid: "sample-scene-subsystem", scene }),
    new CurveObject("float", "sample-curve", null),
    new TimelineObject("sample-timeline"),
    new TimelineClipObject(clip, scene),
    new TimelineClipInstance(clip, scene, "TimelineClip", "sample-clip", new Map(), "sample-clip-instance"),
  ];
}

/** `object`'s own property names and those on its prototype chain below `Object.prototype`. */
function memberNamesOf(object: object, into: Set<string>): Set<string> {
  for (let level: object | null = object; level && level !== Object.prototype; level = Object.getPrototypeOf(level) as object | null) {
    for (const name of Object.getOwnPropertyNames(level)) into.add(name);
  }
  return into;
}

let reserved: ReadonlySet<string> | null = null;

/** Every name `isEngineObjectMemberName` reserves, computed once from the classes. */
export function engineObjectMemberNames(): ReadonlySet<string> {
  if (reserved) return reserved;
  const names = new Set<string>(DUCK_TYPED_NAMES);
  for (let prototype: object | null = Object.prototype; prototype; prototype = null) {
    for (const name of Object.getOwnPropertyNames(prototype)) names.add(name);
  }
  for (const object of sampleEngineObjects()) memberNamesOf(object, names);
  reserved = names;
  return names;
}

/**
 * Whether `name` is a member an engine object already has (or a duck-typed name): Code cannot reach another object's
 * Code or graph member of that name through the object's reference, because the engine's own wins.
 */
export function isEngineObjectMemberName(name: string): boolean {
  return engineObjectMemberNames().has(name);
}

let componentNames: ReadonlySet<string> | null = null;

/** Whether `name` is a member every component already has as a JavaScript object (`owner`, `transform`), or duck-typed. */
export function isComponentMemberName(name: string): boolean {
  componentNames ??= memberNamesOf(new ActorComponent({ classId: "ActorComponent" }), new Set([
    // No component is probed for a `length`, which water components have.
    ...Object.getOwnPropertyNames(Object.prototype), ...DUCK_TYPED_NAMES.filter((entry) => entry !== "length"),
  ]));
  return componentNames.has(name);
}

/**
 * Whether `name` is reserved on some engine object (`isEngineObjectMemberName`) but free on a component: another
 * class's own member (a Curve Object's `kind`, a Scene Layer's `zOrder`), or `length`. A component's reference can
 * answer to it (a Light's `kind`, a Water Lake's `length`), and no other object's does.
 */
export function isComponentOnlyMemberName(name: string): boolean {
  return isEngineObjectMemberName(name) && !isComponentMemberName(name);
}
