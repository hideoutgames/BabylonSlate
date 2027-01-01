import {
  BOOL,
  EXEC,
  FLOAT,
  ROTATOR,
  STRING,
  TAG,
  TAG_CONTAINER,
  TRANSFORM,
  VEC3,
  arrayOf,
  classRef,
  objectRef,
  pin,
  type CodegenContext,
  type GraphPin,
  type NodeDefinition,
} from "@haptic/scripting";
import { selfActorPin, subject } from "./self-pin";
import { teleportArgument, teleportPin } from "./teleport-pin";
import { wiredClassInput } from "./picked-input";

/**
 * Visibility, component transforms, actor offsets and rotations, actor Tags and class reads. Each
 * compiles to a `ctx` member in `runtime/src/script-object-members.ts`.
 */

const ZERO = "{ x: 0, y: 0, z: 0 }";
const ONE = "{ x: 1, y: 1, z: 1 }";
const IDENTITY = `{ position: ${ZERO}, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: ${ONE} }`;

const execPins = (): GraphPin[] => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)];
const componentTarget = (): GraphPin => subject(pin("target", "Target", "in", objectRef("ActorComponent")));
const input = (id: string, name: string, type: GraphPin["type"], defaultValue?: unknown): GraphPin =>
  pin(id, name, "in", type, "data", defaultValue !== undefined, defaultValue);

type Space = "relative" | "world";
type Channel = "position" | "rotation" | "scale" | "transform";
const SPACE_TITLE: Record<Space, string> = { relative: "Relative", world: "World" };
const CHANNELS: ReadonlyArray<{ channel: Channel; id: string; title: string; type: GraphPin["type"]; read: (transform: string) => string; fallback?: unknown }> = [
  { channel: "position", id: "Location", title: "Location", type: VEC3, read: (t) => `(${t}?.position ?? ${ZERO})`, fallback: { x: 0, y: 0, z: 0 } },
  { channel: "rotation", id: "Rotation", title: "Rotation", type: ROTATOR, read: (t) => `ctx.quatToRotator(${t}?.rotation)`, fallback: { pitch: 0, yaw: 0, roll: 0 } },
  { channel: "scale", id: "Scale", title: "Scale", type: VEC3, read: (t) => `(${t}?.scale ?? ${ONE})`, fallback: { x: 1, y: 1, z: 1 } },
  { channel: "transform", id: "Transform", title: "Transform", type: TRANSFORM, read: (t) => `(${t} ?? ${IDENTITY})` },
];

function componentTransformNodes(): NodeDefinition[] {
  const nodes: NodeDefinition[] = [];
  for (const space of ["relative", "world"] as const) {
    for (const entry of CHANNELS) {
      const title = `${SPACE_TITLE[space]} ${entry.title}`;
      nodes.push({
        id: `transform.getComponent${SPACE_TITLE[space]}${entry.id}`,
        title: `Get Component ${title}`,
        category: "transform",
        pure: true,
        pins: () => [componentTarget(), pin("out", title, "out", entry.type)],
        ...(entry.channel === "scale" ? { emptySubjectOutputs: { out: entry.fallback } } : {}),
        codegen: (ctx) => ({ out: entry.read(`ctx.componentTransform(${ctx.input("target")}, ${JSON.stringify(space)})`) }),
      });
      nodes.push({
        id: `transform.setComponent${SPACE_TITLE[space]}${entry.id}`,
        title: `Set Component ${title}`,
        category: "transform",
        pins: () => [...execPins(), componentTarget(), input("value", `New ${entry.title}`, entry.type, entry.fallback)],
        codegen: (ctx) => {
          ctx.emit(`ctx.setComponentTransform(${ctx.input("target")}, ${JSON.stringify(entry.channel)}, ${ctx.input("value")}, ${JSON.stringify(space)});`);
        },
      });
    }
  }
  for (const [axis, member] of [["Forward", "rotatorForward"], ["Right", "rotatorRight"], ["Up", "rotatorUp"]] as const) {
    nodes.push({
      id: `transform.component${axis}`,
      title: `Get Component ${axis} Vector`,
      category: "transform",
      pure: true,
      pins: () => [componentTarget(), pin("out", "Out", "out", VEC3)],
      codegen: (ctx) => ({ out: `ctx.${member}(ctx.quatToRotator(ctx.componentTransform(${ctx.input("target")}, "world")?.rotation))` }),
    });
  }
  return nodes;
}

function execNode(id: string, title: string, category: string, inputs: GraphPin[], statement: (ctx: CodegenContext) => string): NodeDefinition {
  return {
    id, title, category,
    pins: () => [...execPins(), ...inputs],
    codegen: (ctx) => {
      ctx.emit(statement(ctx));
    },
  };
}

export const sceneObjectNodes: NodeDefinition[] = [
  // Visibility
  execNode("actor.setHiddenInGame", "Set Actor Hidden in Game", "actor",
    [selfActorPin("target", "Target"), input("hidden", "New Hidden", BOOL, true)],
    (ctx) => `ctx.setActorHidden(${ctx.input("target")}, ${ctx.input("hidden")});`),
  {
    id: "actor.isHiddenInGame",
    title: "Is Actor Hidden in Game",
    category: "actor",
    pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("hidden", "Hidden", "out", BOOL)],
    codegen: (ctx) => ({ hidden: `ctx.isActorHidden(${ctx.input("target")})` }),
  },
  execNode("component.setVisibility", "Set Visibility", "component",
    [componentTarget(), input("visible", "New Visibility", BOOL, false), input("propagate", "Propagate to Children", BOOL, false)],
    (ctx) => `ctx.setComponentVisible(${ctx.input("target")}, ${ctx.input("visible")}, ${ctx.input("propagate")});`),
  {
    id: "component.isVisible",
    title: "Is Visible",
    category: "component",
    pure: true,
    pins: () => [componentTarget(), pin("visible", "Visible", "out", BOOL)],
    codegen: (ctx) => ({ visible: `ctx.isComponentVisible(${ctx.input("target")})` }),
  },
  // Component transforms
  ...componentTransformNodes(),
  // Actor offsets, rotations and distance
  {
    id: "transform.addLocalOffset",
    title: "Add Actor Local Offset",
    category: "transform",
    pins: () => [...execPins(), selfActorPin("target", "Target"), input("offset", "Delta Location", VEC3, { x: 0, y: 0, z: 0 }), teleportPin()],
    codegen: (ctx) => {
      const target = ctx.input("target");
      if (ctx.isWired("offset")) {
        const u = ctx.inputUnboxed?.("offset");
        if (u && u.kind === "vec3") {
          if (u.setup) ctx.emit(`${u.setup};`);
          ctx.emit(`ctx.addActorLocalOffsetXYZ(${target}, ${u.x}, ${u.y}, ${u.z}${teleportArgument(ctx)});`);
          return;
        }
      }
      ctx.emit(`ctx.addActorLocalOffset(${target}, ${ctx.input("offset")}${teleportArgument(ctx)});`);
    },
  },
  {
    id: "transform.addLocalRotation",
    title: "Add Actor Local Rotation",
    category: "transform",
    pins: () => [...execPins(), selfActorPin("target", "Target"), input("rotation", "Delta Rotation", ROTATOR, { pitch: 0, yaw: 0, roll: 0 }), teleportPin()],
    codegen: (ctx) => {
      const target = ctx.input("target");
      if (ctx.isWired("rotation")) {
        const u = ctx.inputUnboxed?.("rotation");
        if (u && u.kind === "rotator") {
          if (u.setup) ctx.emit(`${u.setup};`);
          ctx.emit(`ctx.addActorLocalRotationPYR(${target}, ${u.pitch}, ${u.yaw}, ${u.roll}${teleportArgument(ctx)});`);
          return;
        }
      }
      ctx.emit(`ctx.addActorLocalRotation(${target}, ${ctx.input("rotation")}${teleportArgument(ctx)});`);
    },
  },
  {
    id: "transform.addWorldRotation",
    title: "Add Actor World Rotation",
    category: "transform",
    pins: () => [...execPins(), selfActorPin("target", "Target"), input("rotation", "Delta Rotation", ROTATOR, { pitch: 0, yaw: 0, roll: 0 }), teleportPin()],
    codegen: (ctx) => {
      const target = ctx.input("target");
      if (ctx.isWired("rotation")) {
        const u = ctx.inputUnboxed?.("rotation");
        if (u && u.kind === "rotator") {
          if (u.setup) ctx.emit(`${u.setup};`);
          ctx.emit(`ctx.addActorWorldRotationPYR(${target}, ${u.pitch}, ${u.yaw}, ${u.roll}${teleportArgument(ctx)});`);
          return;
        }
      }
      ctx.emit(`ctx.addActorWorldRotation(${target}, ${ctx.input("rotation")}${teleportArgument(ctx)});`);
    },
  },
  execNode("transform.teleport", "Teleport", "transform",
    [selfActorPin("target", "Target"), input("location", "Dest Location", VEC3, { x: 0, y: 0, z: 0 }),
      input("rotation", "Dest Rotation", ROTATOR, { pitch: 0, yaw: 0, roll: 0 }), input("reset", "Reset Velocity", BOOL, false)],
    (ctx) => `ctx.teleportActor(${ctx.input("target")}, ${ctx.input("location")}, ${ctx.input("rotation")}, ${ctx.input("reset")});`),
  {
    id: "actor.getDistanceTo",
    title: "Get Distance to",
    category: "actor",
    pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("other", "Other Actor", "in", objectRef("Actor")), pin("distance", "Distance", "out", FLOAT)],
    codegen: (ctx) => ({ distance: `ctx.actorDistance(${ctx.input("target")}, ${ctx.input("other")})` }),
  },
  {
    id: "actor.getDirectionTo",
    title: "Get Direction to Actor",
    category: "actor",
    searchAliases: ["direction to", "look direction", "unit direction"],
    pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("other", "Other Actor", "in", objectRef("Actor")), pin("direction", "Direction", "out", VEC3)],
    codegen: (ctx) => ({ direction: `ctx.directionToActor(${ctx.input("target")}, ${ctx.input("other")})` }),
  },
  {
    id: "actor.findNearest",
    title: "Find Nearest Actor",
    category: "actor",
    searchAliases: ["closest actor", "nearest"],
    pure: true,
    pins: () => [
      pin("origin", "Origin", "in", VEC3),
      pin("actors", "Actors", "in", arrayOf(objectRef("Actor"))),
      pin("actor", "Actor", "out", objectRef("Actor")),
      pin("distance", "Distance", "out", FLOAT),
    ],
    codegen: (ctx) => {
      const call = `ctx.findNearestActor(${ctx.input("origin")}, ${ctx.input("actors")})`;
      const result = ctx.shared?.(call) ?? call;
      return { actor: `(${result}).actor`, distance: `(${result}).distance` };
    },
  },
  // Actor Tags
  {
    id: "tags.getActorTags",
    title: "Get Actor Tags",
    category: "tags",
    pure: true,
    pins: () => [selfActorPin("target", "Target"), pin("tags", "Tags", "out", TAG_CONTAINER)],
    codegen: (ctx) => ({ tags: `ctx.getActorTags(${ctx.input("target")})` }),
  },
  {
    id: "tags.actorHasTag",
    title: "Actor Has Tag",
    category: "tags",
    pure: true,
    pins: () => [selfActorPin("target", "Target"), input("tag", "Tag", TAG, 0), input("exact", "Exact Match", BOOL, false), pin("out", "Out", "out", BOOL)],
    codegen: (ctx) => ({ out: `__tags.has(ctx.getActorTags(${ctx.input("target")}), ${ctx.input("tag")}, ${ctx.input("exact")})` }),
  },
  execNode("tags.addActorTag", "Add Actor Tag", "tags",
    [selfActorPin("target", "Target"), input("tag", "Tag", TAG, 0)],
    (ctx) => `{ const __a = ${ctx.input("target")}; ctx.setActorTags(__a, __tags.add(ctx.getActorTags(__a), ${ctx.input("tag")})); }`),
  execNode("tags.removeActorTag", "Remove Actor Tag", "tags",
    [selfActorPin("target", "Target"), input("tag", "Tag", TAG, 0)],
    (ctx) => `{ const __a = ${ctx.input("target")}; ctx.setActorTags(__a, __tags.remove(ctx.getActorTags(__a), ${ctx.input("tag")})); }`),
  {
    id: "tags.getAllActorsWithTag",
    title: "Get All Actors With Tag",
    category: "tags",
    pure: true,
    pins: () => [input("tag", "Tag", TAG, 0), input("exact", "Exact Match", BOOL, false), pin("actors", "Actors", "out", arrayOf(objectRef("Actor")))],
    codegen: (ctx) => ({
      actors: `((__t, __e) => ctx.getAllActorsOfClass("Actor").filter((__a) => __tags.has(ctx.getActorTags(__a), __t, __e)))(${ctx.input("tag")}, ${ctx.input("exact")})`,
    }),
  },
  // Classes
  {
    id: "object.getClass",
    title: "Get Class",
    category: "object",
    pure: true,
    // None is an answer here, not a mistake: the pin is no subject.
    pins: () => [pin("object", "Object", "in", objectRef("Object")), pin("class", "Class", "out", classRef("Object"))],
    codegen: (ctx) => ({ class: `ctx.getObjectClass(${ctx.input("object")})` }),
  },
  {
    id: "object.classIsChildOf",
    title: "Class Is Child of",
    category: "object",
    pure: true,
    pins: () => [{ ...pin("testClass", "Test Class", "in", classRef("Object")), whenEmpty: "reads false" }, { ...pin("parentClass", "Parent Class", "in", classRef("Object")), whenEmpty: "reads false" }, pin("out", "Out", "out", BOOL)],
    codegen: (ctx) => ({
      out: `ctx.classIsChildOf(${wiredClassInput(ctx, "testClass", "answered false")}, ${wiredClassInput(ctx, "parentClass", "answered false")})`,
    }),
  },
  {
    id: "object.getDisplayName",
    title: "Get Display Name",
    category: "object",
    pure: true,
    // Any object answers (its name, else its Class), so every class with an object has it.
    targetClasses: ["Object"],
    pins: () => [subject(pin("object", "Target", "in", objectRef("Object"))), pin("name", "Name", "out", STRING)],
    codegen: (ctx) => ({ name: `ctx.getDisplayName(${ctx.input("object")})` }),
  },
];
