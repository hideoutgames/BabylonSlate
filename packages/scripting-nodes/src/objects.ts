import { EXEC, classRef, objectRef, pin, type NodeDefinition } from "@haptic/scripting";
import { pinDefaultClassId } from "./selector-typed-output";

export const CREATE_OBJECT_NODE_ID = "object.create";
const COLLECT_GARBAGE_NODE_ID = "object.collectGarbage";

/** Create Object and Collect Garbage: objects that live while a reference reaches them. */
export const objectNodes: NodeDefinition[] = [
  {
    id: CREATE_OBJECT_NODE_ID,
    title: "Create Object",
    category: "object",
    // The Class picked on the node (`default:class`) types Object, or the Class wired in, as Cast does.
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("class", "Class", "in", classRef("Object")),
      pin("object", "Object", "out", objectRef(pinDefaultClassId(properties, "class", "Object"))),
    ],
    codegen: (ctx) => {
      ctx.emit(`${ctx.output("object")} = ctx.createObject(${ctx.input("class")});`);
    },
  },
  {
    id: COLLECT_GARBAGE_NODE_ID,
    title: "Collect Garbage",
    category: "object",
    pins: () => [pin("execIn", "exec", "in", EXEC), pin("execOut", "then", "out", EXEC)],
    codegen: (ctx) => {
      ctx.emit("ctx.collectGarbage();");
    },
  },
];
