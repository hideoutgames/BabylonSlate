import {
  pin,
  type NodeDefinition,
  EXEC,
  assetRef,
  objectRef,
} from "@haptic/scripting";
import { withPick } from "./picked-input";

const SCENE_ASSET = assetRef("Scene");
const MATERIAL_ASSET = assetRef("Material");
const MATERIAL_OBJECT = objectRef("MaterialObject");

export const sceneNodes: NodeDefinition[] = [
  {
    id: "scene.change",
    title: "Change Scene",
    searchAliases: ["load level", "open level"],
    category: "scene",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // A change to no Scene means nothing: with none the node changes nothing.
      { ...pin("scene", "scene", "in", SCENE_ASSET), requiredToRun: "change the Scene" },
    ],
    codegen: (ctx) => {
      ctx.emit(withPick(ctx, "scene", "changed nothing", (scene) => `ctx.changeScene(${scene});`));
    },
  },
  {
    id: "scene.registerPostProcess",
    title: "Register Scene Post-Processing",
    category: "scene",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      { ...pin("material", "Material", "in", MATERIAL_ASSET), requiredToRun: "register a pass" },
      pin("pass", "Pass", "out", MATERIAL_OBJECT),
    ],
    codegen: (ctx) => {
      const pass = ctx.output("pass");
      ctx.emit(withPick(ctx, "material", "registered nothing", (material) => `${pass} = ctx.registerScenePostProcess(${material});`,
        { name: pass, label: "Pass" }));
    },
  },
  {
    id: "scene.unregisterPostProcess",
    title: "Unregister Scene Post-Processing",
    category: "scene",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      { ...pin("material", "Material", "in", MATERIAL_ASSET), whenEmpty: "removes nothing" },
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.unregisterScenePostProcess(${ctx.input("material")});`);
    },
  },
];
