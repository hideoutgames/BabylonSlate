import {
  pin,
  type NodeDefinition,
  FLOAT,
  QUAT,
  ROTATOR,
  VEC3,
} from "@haptic/scripting";
import {
  bindUnboxedComponents,
  joinSetups,
  readEulerScratch,
  readVectorAsUnboxed,
  vecAxis,
  withSetup,
} from "./unboxed-helpers";

export const quatNodes: NodeDefinition[] = [
  {
    id: "quat.make",
    title: "Make Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("x", "X", "in", FLOAT),
      pin("y", "Y", "in", FLOAT),
      pin("z", "Z", "in", FLOAT),
      pin("w", "W", "in", FLOAT, "data", true, 1),
      pin("out", "Out", "out", QUAT),
    ],
    codegen: (ctx) => ({
      out: `{ x: ${ctx.input("x")}, y: ${ctx.input("y")}, z: ${ctx.input("z")}, w: ${ctx.input("w")} }`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) {
        return { out: { kind: "quat", x: ctx.input("x"), y: ctx.input("y"), z: ctx.input("z"), w: ctx.input("w") } };
      }
      return {
        out: bindUnboxedComponents(ctx, "quat", [ctx.input("x"), ctx.input("y"), ctx.input("z"), ctx.input("w")]),
      };
    },
  },
  {
    id: "quat.break",
    title: "Break Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("in", "In", "in", QUAT),
      pin("x", "X", "out", FLOAT),
      pin("y", "Y", "out", FLOAT),
      pin("z", "Z", "out", FLOAT),
      pin("w", "W", "out", FLOAT),
    ],
    codegen: (ctx) => {
      const u = ctx.inputUnboxed?.("in");
      if (u && u.kind === "quat") {
        return {
          x: withSetup(u.setup, u.x),
          y: withSetup(u.setup, u.y),
          z: withSetup(u.setup, u.z),
          w: withSetup(u.setup, u.w),
        };
      }
      const value = ctx.input("in");
      return {
        x: `(${value}).x`,
        y: `(${value}).y`,
        z: `(${value}).z`,
        w: `(${value}).w`,
      };
    },
  },
  {
    id: "quat.fromRotator",
    title: "Rotator to Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("in", "In", "in", ROTATOR),
      pin("out", "Out", "out", QUAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.rotatorToQuat(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const r = readVectorAsUnboxed(ctx, "in", "rotator");
      if (!r) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "quat",
          `ctx.rotatorToQuatScalar(${vecAxis(r, "pitch")}, ${vecAxis(r, "yaw")}, ${vecAxis(r, "roll")})`,
          r.setup,
        ),
      };
    },
  },
  {
    id: "quat.toRotator",
    title: "Quaternion to Rotator",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("in", "In", "in", QUAT),
      pin("out", "Out", "out", ROTATOR),
    ],
    codegen: (ctx) => ({
      out: `ctx.quatToRotator(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const q = readVectorAsUnboxed(ctx, "in", "quat");
      if (!q) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "rotator",
          `ctx.quatToRotatorScalar(${vecAxis(q, "x")}, ${vecAxis(q, "y")}, ${vecAxis(q, "z")}, ${vecAxis(q, "w")})`,
          q.setup,
        ),
      };
    },
  },
  {
    id: "quat.multiply",
    searchAliases: ["*","×","a * b"],
    title: "Multiply Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("a", "A", "in", QUAT),
      pin("b", "B", "in", QUAT),
      pin("out", "Out", "out", QUAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.multiplyQuats(${ctx.input("a")}, ${ctx.input("b")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const a = readVectorAsUnboxed(ctx, "a", "quat");
      const b = readVectorAsUnboxed(ctx, "b", "quat");
      if (!a || !b) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "quat",
          `ctx.multiplyQuatsScalar(${vecAxis(a, "x")}, ${vecAxis(a, "y")}, ${vecAxis(a, "z")}, ${vecAxis(a, "w")}, ${vecAxis(b, "x")}, ${vecAxis(b, "y")}, ${vecAxis(b, "z")}, ${vecAxis(b, "w")})`,
          joinSetups([a.setup, b.setup]),
        ),
      };
    },
  },
  {
    id: "quat.inverse",
    searchAliases: ["inverse(q)","q^-1"],
    title: "Inverse Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("in", "In", "in", QUAT),
      pin("out", "Out", "out", QUAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.inverseQuat(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const q = readVectorAsUnboxed(ctx, "in", "quat");
      if (!q) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "quat",
          `ctx.inverseQuatScalar(${vecAxis(q, "x")}, ${vecAxis(q, "y")}, ${vecAxis(q, "z")}, ${vecAxis(q, "w")})`,
          q.setup,
        ),
      };
    },
  },
  {
    id: "quat.slerp",
    searchAliases: ["slerp(a,b,t)"],
    title: "Slerp Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("a", "A", "in", QUAT),
      pin("b", "B", "in", QUAT),
      pin("alpha", "Alpha", "in", FLOAT),
      pin("out", "Out", "out", QUAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.slerpQuats(${ctx.input("a")}, ${ctx.input("b")}, ${ctx.input("alpha")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const a = readVectorAsUnboxed(ctx, "a", "quat");
      const b = readVectorAsUnboxed(ctx, "b", "quat");
      if (!a || !b) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "quat",
          `ctx.slerpQuatsScalar(${vecAxis(a, "x")}, ${vecAxis(a, "y")}, ${vecAxis(a, "z")}, ${vecAxis(a, "w")}, ${vecAxis(b, "x")}, ${vecAxis(b, "y")}, ${vecAxis(b, "z")}, ${vecAxis(b, "w")}, ${ctx.input("alpha")})`,
          joinSetups([a.setup, b.setup]),
        ),
      };
    },
  },
  {
    id: "quat.rotateVector",
    title: "Rotate Vector",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("quat", "Quaternion", "in", QUAT),
      pin("vector", "Vector", "in", VEC3),
      pin("out", "Out", "out", VEC3),
    ],
    codegen: (ctx) => ({
      out: `ctx.quatRotateVector(${ctx.input("quat")}, ${ctx.input("vector")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const q = readVectorAsUnboxed(ctx, "quat", "quat");
      const v = readVectorAsUnboxed(ctx, "vector", "vec3");
      if (!q || !v) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "vec3",
          `ctx.quatRotateVecScalar(${vecAxis(q, "x")}, ${vecAxis(q, "y")}, ${vecAxis(q, "z")}, ${vecAxis(q, "w")}, ${vecAxis(v, "x")}, ${vecAxis(v, "y")}, ${vecAxis(v, "z")})`,
          joinSetups([q.setup, v.setup]),
        ),
      };
    },
  },
  {
    id: "quat.normalize",
    searchAliases: ["normalize(q)"],
    title: "Normalize Quaternion",
    category: "quaternion",
    pure: true,
    pins: () => [
      pin("in", "In", "in", QUAT),
      pin("out", "Out", "out", QUAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.normalizeQuat(${ctx.input("in")})`,
    }),
    codegenUnboxed: (ctx) => {
      if (!ctx.allocTemp) return undefined;
      const q = readVectorAsUnboxed(ctx, "in", "quat");
      if (!q) return undefined;
      return {
        out: readEulerScratch(
          ctx,
          "quat",
          `ctx.normalizeQuatScalar(${vecAxis(q, "x")}, ${vecAxis(q, "y")}, ${vecAxis(q, "z")}, ${vecAxis(q, "w")})`,
          q.setup,
        ),
      };
    },
  },
];
