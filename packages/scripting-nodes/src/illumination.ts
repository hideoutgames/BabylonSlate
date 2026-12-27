import {
  pin,
  type NodeDefinition,
  EXEC,
  FLOAT,
  BOOL,
  COLOR,
  VEC2,
  VEC3,
  objectRef,
  enumRef,
  ENGINE_EASING_CURVE_ENUM_ID,
} from "@haptic/scripting";
import { componentTargetPin } from "./self-pin";


export const illuminationNodes: NodeDefinition[] = [
  {
    id: "camera.possess",
    title: "Possess Camera",
    category: "camera",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // Self while unwired; a wired None reaches the runtime instead of being skipped as a missing subject.
      { ...pin("target", "target", "in", objectRef("Actor"), "data", true), selfWhenUnwired: true },
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.possessCamera(${ctx.input("target")});`);
    },
  },
  {
    id: "camera.possessWithBlend",
    title: "Possess Camera With Blend",
    category: "camera",
    searchAliases: ["blend camera", "camera transition", "view target", "set view target with blend", "possess camera"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      { ...pin("target", "target", "in", objectRef("Actor"), "data", true), selfWhenUnwired: true },
      pin("blendTime", "Blend Time", "in", FLOAT, "data", true, 1),
      pin("blendFunction", "Blend Function", "in", enumRef(ENGINE_EASING_CURVE_ENUM_ID), "data", true, "linear"),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.possessCameraWithBlend(${ctx.input("target")}, ${ctx.input("blendTime")}, ${ctx.input("blendFunction")});`);
    },
  },
  {
    id: "camera.getSceneCameraManager",
    title: "Get Scene Camera Manager",
    category: "camera",
    pure: true,
    pins: () => [pin("out", "Scene Camera Manager", "out", objectRef("SceneCameraManager"))],
    codegen: () => ({ out: "ctx.getSceneCameraManager()" }),
  },
  {
    // Through the view the main Scene is drawn with, in game view pixels (Get Cursor Position's).
    id: "camera.projectWorldToScreen",
    title: "Project World to Screen",
    category: "camera",
    pure: true,
    searchAliases: ["world to screen", "screen position", "convert world location to screen location"],
    pins: () => [
      pin("worldLocation", "World Location", "in", VEC3),
      pin("screenPosition", "Screen Position", "out", VEC2),
      pin("behindCamera", "Behind Camera", "out", BOOL),
    ],
    codegen: (ctx) => {
      const call = `ctx.projectWorldToScreen(${ctx.input("worldLocation")})`;
      const projected = ctx.shared?.(call) ?? call;
      return { screenPosition: `${projected}.screenPosition`, behindCamera: `${projected}.behindCamera` };
    },
  },
  {
    // The ray Project Cursor to Scene casts through a screen point, without the trace.
    id: "camera.deprojectScreenToWorld",
    title: "Deproject Screen to World",
    category: "camera",
    pure: true,
    searchAliases: ["screen to world", "convert screen location to world space", "unproject"],
    pins: () => [
      pin("screenPosition", "Screen Position", "in", VEC2),
      pin("worldOrigin", "World Origin", "out", VEC3),
      pin("worldDirection", "World Direction", "out", VEC3),
      pin("worldLocation", "World Location", "out", VEC3),
    ],
    codegen: (ctx) => {
      const call = `ctx.deprojectScreenToWorld(${ctx.input("screenPosition")})`;
      const ray = ctx.shared?.(call) ?? call;
      return { worldOrigin: `${ray}.worldOrigin`, worldDirection: `${ray}.worldDirection`, worldLocation: `${ray}.worldLocation` };
    },
  },
  {
    id: "camera.getFieldOfView",
    title: "Get Field of View",
    category: "camera",
    pure: true,
    pins: () => [
      componentTargetPin("target", "target", "CameraComponent"),
      pin("out", "fov", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.getCameraFieldOfView(${ctx.input("target")})`,
    }),
  },
  {
    id: "camera.setFieldOfView",
    title: "Set Field of View",
    category: "camera",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      componentTargetPin("target", "target", "CameraComponent"),
      pin("fov", "fov", "in", FLOAT),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setCameraFieldOfView(${ctx.input("target")}, ${ctx.input("fov")});`,
      );
    },
  },
  {
    id: "camera.getOrthographicSize",
    title: "Get Orthographic Size",
    category: "camera",
    pure: true,
    pins: () => [
      componentTargetPin("target", "target", "CameraComponent"),
      pin("out", "size", "out", FLOAT),
    ],
    codegen: (ctx) => ({
      out: `ctx.getCameraOrthographicSize(${ctx.input("target")})`,
    }),
  },
  {
    id: "camera.setOrthographicSize",
    title: "Set Orthographic Size",
    category: "camera",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      componentTargetPin("target", "target", "CameraComponent"),
      pin("size", "size", "in", FLOAT),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setCameraOrthographicSize(${ctx.input("target")}, ${ctx.input("size")});`,
      );
    },
  },
  {
    id: "light.getEnabled",
    title: "Is Light Enabled",
    category: "light",
    pure: true,
    pins: () => [
      componentTargetPin("target", "Target", "LightComponent"),
      pin("out", "Enabled", "out", BOOL),
    ],
    codegen: (ctx) => ({ out: `ctx.isLightEnabled(${ctx.input("target")})` }),
  },
  {
    id: "light.getColor",
    title: "Get Light Color",
    category: "light",
    pure: true,
    pins: () => [
      componentTargetPin("target", "Target", "LightComponent"),
      pin("out", "Color", "out", COLOR),
    ],
    codegen: (ctx) => ({ out: `ctx.getLightColor(${ctx.input("target")})` }),
  },
  {
    id: "light.getIntensity",
    title: "Get Light Intensity",
    category: "light",
    pure: true,
    pins: () => [
      componentTargetPin("target", "Target", "LightComponent"),
      pin("out", "Intensity", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `ctx.getLightIntensity(${ctx.input("target")})` }),
  },
  {
    id: "light.setEnabled",
    title: "Set Light Enabled",
    category: "light",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      componentTargetPin("target", "target", "LightComponent"),
      pin("enabled", "enabled", "in", BOOL),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setLightEnabled(${ctx.input("target")}, ${ctx.input("enabled")});`,
      );
    },
  },
  {
    id: "light.setColor",
    title: "Set Light Color",
    category: "light",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      componentTargetPin("target", "target", "LightComponent"),
      pin("color", "color", "in", COLOR, "data", true, { x: 1, y: 1, z: 1, w: 1 }),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setLightColor(${ctx.input("target")}, ${ctx.input("color")});`,
      );
    },
  },
  {
    id: "light.setIntensity",
    title: "Set Light Intensity",
    category: "light",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      componentTargetPin("target", "target", "LightComponent"),
      pin("intensity", "intensity", "in", FLOAT),
    ],
    codegen: (ctx) => {
      ctx.emit(
        `ctx.setLightIntensity(${ctx.input("target")}, ${ctx.input("intensity")});`,
      );
    },
  },
];
