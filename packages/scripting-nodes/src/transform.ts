import {
  pin,
  type NodeDefinition,
  type UnboxedVector,
  EXEC,
  VEC3,
  TRANSFORM,
  ROTATOR,
} from "@haptic/scripting";
import { hoistedCall } from "./hoisted-helper";
import { selfActorPin } from "./self-pin";
import { teleportArgument, teleportPin } from "./teleport-pin";
import { readEulerScratch } from "./unboxed-helpers";

type Ctx = Parameters<NodeDefinition["codegen"]>[0];

/** The original size: what a scale input holds until it is set, so a new Set node never shrinks its actor to nothing. */
const UNIT_SCALE = { x: 1, y: 1, z: 1 };

/**
 * The pose an actor getter reads: `scriptTransform`, which for a top-level Scene Layer actor is its design pose (the
 * space Set Actor Location writes) wherever its anchors placed it, and `transform` for any other object.
 */
const POSE = (a: string) => `(${a}?.scriptTransform ?? ${a}?.transform)`;

/**
 * The actor getters return copies. The runtime moves an actor by writing into its transform's own
 * position, rotation and scale objects, so a value that aliased one would follow the actor: a
 * stored start location would always equal the current one.
 */
const actorVector = (ctx: Ctx, field: "position" | "scale", fallback: number): string =>
  hoistedCall(ctx, `__xf_${field}`, "a",
    `{ const v = ${POSE("a")}?.${field}; return v ? { x: v.x, y: v.y, z: v.z } : { x: ${fallback}, y: ${fallback}, z: ${fallback} }; }`,
    [ctx.input("target")]);

const actorVectorUnboxed = (ctx: Ctx, field: "position" | "scale", fallback: number): Record<string, UnboxedVector> | undefined => {
  if (!ctx.allocTemp) return undefined;
  const v = ctx.allocTemp();
  const x = ctx.allocTemp();
  const y = ctx.allocTemp();
  const z = ctx.allocTemp();
  const setup = `(${v} = (${ctx.input("target")}), ${v} = ${POSE(v)}?.${field}, ${x} = ${v} ? ${v}.x : ${fallback}, ${y} = ${v} ? ${v}.y : ${fallback}, ${z} = ${v} ? ${v}.z : ${fallback})`;
  return { out: { kind: "vec3", x, y, z, setup } };
};

const actorTransform = (ctx: Ctx): string =>
  hoistedCall(ctx, "__xf_transform", "a",
    `{ const t = ${POSE("a")}; return { position: { x: 0, y: 0, z: 0, ...t?.position }, rotation: { x: 0, y: 0, z: 0, w: 1, ...t?.rotation }, scale: { x: 1, y: 1, z: 1, ...t?.scale } }; }`,
    [ctx.input("target")]);

/**
 * Inline quaternion basis formulas matching `quatRotateVector(q, axis)` bit-for-bit,
 * skipping `{ x, y, z }` input literal allocation and skipping `Math.sqrt` for unit quats.
 */
const QUAT_BASIS_HELPERS =
  "var __xf_axis_x=0,__xf_axis_y=0,__xf_axis_z=0," +
  `__xf_quatBasis=(a,axis)=>{const q=${POSE("a")}?.rotation;` +
  "if(!q){__xf_axis_x=axis===0?1:0;__xf_axis_y=axis===1?1:0;__xf_axis_z=axis===2?1:0;return;}" +
  "let x=Number(q.x??0),y=Number(q.y??0),z=Number(q.z??0),w=Number(q.w??1);" +
  "const ls=x*x+y*y+z*z+w*w;" +
  "if(ls<=1e-16){x=0;y=0;z=0;w=1;}else if(Math.abs(ls-1)>1e-6){const inv=1/Math.sqrt(ls);x*=inv;y*=inv;z*=inv;w*=inv;}" +
  "if(axis===2){__xf_axis_x=2*(w*y+z*x);__xf_axis_y=2*(y*z-w*x);__xf_axis_z=1-2*(x*x+y*y);}" +
  "else if(axis===0){__xf_axis_x=1-2*(y*y+z*z);__xf_axis_y=2*(x*y+w*z);__xf_axis_z=2*(x*z-w*y);}" +
  "else{__xf_axis_x=2*(x*y-w*z);__xf_axis_y=1-2*(x*x+z*z);__xf_axis_z=2*(y*z+w*x);}}," +
  "__xf_forward=(a)=>{__xf_quatBasis(a,2);return{x:__xf_axis_x,y:__xf_axis_y,z:__xf_axis_z};}," +
  "__xf_right=(a)=>{__xf_quatBasis(a,0);return{x:__xf_axis_x,y:__xf_axis_y,z:__xf_axis_z};}," +
  "__xf_up=(a)=>{__xf_quatBasis(a,1);return{x:__xf_axis_x,y:__xf_axis_y,z:__xf_axis_z};};";

const actorAxis = (ctx: Ctx, helper: "__xf_forward" | "__xf_right" | "__xf_up"): string => {
  ctx.hoist(QUAT_BASIS_HELPERS);
  return `${helper}(${ctx.input("target")})`;
};

const actorAxisUnboxed = (ctx: Ctx, axisIndex: 0 | 1 | 2): Record<string, UnboxedVector> | undefined => {
  if (!ctx.allocTemp) return undefined;
  ctx.hoist(QUAT_BASIS_HELPERS);
  const x = ctx.allocTemp();
  const y = ctx.allocTemp();
  const z = ctx.allocTemp();
  const setup = `(__xf_quatBasis(${ctx.input("target")}, ${axisIndex}), ${x} = __xf_axis_x, ${y} = __xf_axis_y, ${z} = __xf_axis_z)`;
  return { out: { kind: "vec3", x, y, z, setup } };
};

function emitActorVec3Setter(
  ctx: Ctx,
  pinName: string,
  boxedMethod: "setActorLocation" | "addActorWorldOffset" | "setActorScale",
  xyzMethod: "setActorLocationXYZ" | "addActorWorldOffsetXYZ" | "setActorScaleXYZ",
  teleport = "",
): void {
  const target = ctx.input("target");
  if (ctx.isWired(pinName)) {
    const u = ctx.inputUnboxed?.(pinName);
    if (u && u.kind === "vec3") {
      if (u.setup) ctx.emit(`${u.setup};`);
      ctx.emit(`ctx.${xyzMethod}(${target}, ${u.x}, ${u.y}, ${u.z}${teleport});`);
      return;
    }
  }
  ctx.emit(`ctx.${boxedMethod}(${target}, ${ctx.input(pinName)}${teleport});`);
}

export const transformNodes: NodeDefinition[] = [
  {
    id: "transform.getLocation",
    title: "Get Actor Location",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({ out: actorVector(ctx, "position", 0) }),
    codegenUnboxed: (ctx) => actorVectorUnboxed(ctx, "position", 0),
  },
  {
    id: "transform.setLocation",
    title: "Set Actor Location",
    category: "transform",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("location", "Location", "in", VEC3),
      teleportPin(),
    ],
    codegen: (ctx) => {
      emitActorVec3Setter(ctx, "location", "setActorLocation", "setActorLocationXYZ", teleportArgument(ctx));
    },
  },
  {
    id: "transform.getRotation",
    title: "Get Actor Rotation",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.quatToRotator(${hoistedCall(ctx, "__xf_rotation", "a", `${POSE("a")}?.rotation`, [ctx.input("target")])})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const q = ctx.allocTemp();
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.quatToRotatorScalar(${q}?.x ?? 0, ${q}?.y ?? 0, ${q}?.z ?? 0, ${q}?.w ?? 1)`,
          `${q} = (${ctx.input("target")}), ${q} = ${POSE(q)}?.rotation`,
        ),
      };
    },
  },
  {
    id: "transform.setRotation",
    title: "Set Actor Rotation",
    category: "transform",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("rotation", "Rotation", "in", ROTATOR),
      teleportPin(),
    ],
    codegen: (ctx) => {
      const target = ctx.input("target");
      if (ctx.isWired("rotation")) {
        const u = ctx.inputUnboxed?.("rotation");
        if (u && u.kind === "rotator") {
          if (u.setup) ctx.emit(`${u.setup};`);
          ctx.emit(`ctx.setActorRotationPYR(${target}, ${u.pitch}, ${u.yaw}, ${u.roll}${teleportArgument(ctx)});`);
          return;
        }
      }
      ctx.emit(`ctx.setActorRotation(${target}, ${ctx.input("rotation")}${teleportArgument(ctx)});`);
    },
  },
  {
    id: "transform.getScale",
    title: "Get Actor Scale",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", VEC3),
    ],
    emptySubjectOutputs: { out: { x: 1, y: 1, z: 1 } },
    codegen: (ctx) => ({ out: actorVector(ctx, "scale", 1) }),
    codegenUnboxed: (ctx) => actorVectorUnboxed(ctx, "scale", 1),
  },
  {
    id: "transform.setScale",
    title: "Set Actor Scale",
    category: "transform",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("scale", "Scale", "in", VEC3, "data", false, UNIT_SCALE),
    ],
    codegen: (ctx) => {
      emitActorVec3Setter(ctx, "scale", "setActorScale", "setActorScaleXYZ");
    },
  },
  {
    id: "transform.get",
    title: "Get Actor Transform",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", TRANSFORM),
    ],
    codegen: (ctx) => ({ out: actorTransform(ctx) }),
  },
  {
    id: "transform.set",
    title: "Set Actor Transform",
    category: "transform",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("transform", "Transform", "in", TRANSFORM),
      teleportPin(),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setActorTransform(${ctx.input("target")}, ${ctx.input("transform")}${teleportArgument(ctx)});`,
      );
    },
  },
  {
    id: "transform.forward",
    title: "Get Actor Forward Vector",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: actorAxis(ctx, "__xf_forward"),
    }),
    codegenUnboxed: (ctx) => actorAxisUnboxed(ctx, 2),
  },
  {
    id: "transform.right",
    title: "Get Actor Right Vector",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: actorAxis(ctx, "__xf_right"),
    }),
    codegenUnboxed: (ctx) => actorAxisUnboxed(ctx, 0),
  },
  {
    id: "transform.up",
    title: "Get Actor Up Vector",
    category: "transform",
    pure: true,
    pins: () => [
      selfActorPin("target", "Target"),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: actorAxis(ctx, "__xf_up"),
    }),
    codegenUnboxed: (ctx) => actorAxisUnboxed(ctx, 1),
  },
  {
    id: "transform.addWorldOffset",
    title: "Add Actor World Offset",
    category: "transform",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("target", "Target"),
      pin("offset", "Offset", "in", VEC3),
      teleportPin(),
    ],
    codegen: (ctx) => {
      emitActorVec3Setter(ctx, "offset", "addActorWorldOffset", "addActorWorldOffsetXYZ", teleportArgument(ctx));
    },
  },
  ...worldTransformNodes(),
];

/**
 * Get / Set Actor World Location, Rotation and Scale: in world space through every parent, where the plain nodes
 * are relative to the parent (`ctx.getActorWorld*` / `ctx.setActorWorld*`).
 */
function worldTransformNodes(): NodeDefinition[] {
  const channels = [
    { id: "Location", pinId: "location", type: VEC3, empty: { x: 0, y: 0, z: 0 } },
    { id: "Rotation", pinId: "rotation", type: ROTATOR, empty: { pitch: 0, yaw: 0, roll: 0 } },
    { id: "Scale", pinId: "scale", type: VEC3, empty: UNIT_SCALE, start: UNIT_SCALE },
  ] as const;
  return channels.flatMap((channel): NodeDefinition[] => [
    {
      id: `transform.getWorld${channel.id}`,
      title: `Get Actor World ${channel.id}`,
      category: "transform",
      pure: true,
      pins: () => [selfActorPin("target", "Target"), pin("out", "Out", "out", channel.type)],
      emptySubjectOutputs: { out: channel.empty },
      codegen: (ctx) => ({ out: `ctx.getActorWorld${channel.id}(${ctx.input("target")})` }),
    },
    {
      id: `transform.setWorld${channel.id}`,
      title: `Set Actor World ${channel.id}`,
      category: "transform",
      pins: () => [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        selfActorPin("target", "Target"),
        pin(channel.pinId, channel.id, "in", channel.type, "data", false, "start" in channel ? channel.start : undefined),
        ...(channel.id === "Scale" ? [] : [teleportPin()]),
      ],
      codegen: (ctx) => {
        ctx.emit(`ctx.setActorWorld${channel.id}(${ctx.input("target")}, ${ctx.input(channel.pinId)}${channel.id === "Scale" ? "" : teleportArgument(ctx)});`);
      },
    },
  ]);
}
