import {
  objectRef,
  BOOL,
  ENGINE_SCENE_STREAMING_STATE_ENUM_ID,
  enumRef,
  EXEC,
  FLOAT,
  pin,
  STRING,
  type NodeDefinition,
  type PinType,
} from "@haptic/scripting";
import { subject } from "./self-pin";

const TARGET = objectRef("SceneStreamingActor");

function query(method: string, title: string, result: PinType): NodeDefinition {
  return {
    id: `sceneStreaming.${method}`,
    title,
    category: "scene",
    pure: true,
    pins: () => [subject(pin("target", "Target", "in", TARGET)), pin("out", "Out", "out", result)],
    codegen: (ctx) => ({ out: `ctx.${method}(${ctx.input("target")})` }),
  };
}

function operation(method: string, title: string, blocking: boolean): NodeDefinition {
  return {
    id: `sceneStreaming.${method}`,
    title,
    category: "scene",
    latent: blocking,
    pins: () => [
      pin("execIn", "Exec", "in", EXEC),
      pin("execOut", "Then", "out", EXEC),
      subject(pin("target", "Target", "in", TARGET)),
    ],
    codegen: (ctx) => {
      ctx.emit(`${blocking ? "yield " : ""}ctx.${method}(${ctx.input("target")});`);
    },
  };
}

export const sceneStreamingNodes: NodeDefinition[] = [
  query("getTargetSceneName", "Get Target Scene Name", STRING),
  operation("loadSceneAsync", "Load Scene (Async)", false),
  operation("unloadSceneAsync", "Unload Scene (Async)", false),
  operation("loadSceneBlocking", "Load Scene (Blocking)", true),
  operation("unloadSceneBlocking", "Unload Scene (Blocking)", true),
  { ...operation("clearPersistentState", "Clear Persistent State", false), searchAliases: ["reset scene", "forget state", "streamed scene"] },
  query("isSceneLoaded", "Is Scene Loaded", BOOL),
  query("getSceneLoadProgress", "Get Scene Load Progress", FLOAT),
  query("getSceneState", "Get Scene State", enumRef(ENGINE_SCENE_STREAMING_STATE_ENUM_ID)),
];
