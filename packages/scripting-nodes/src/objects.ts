import { EXEC, classRef, objectRef, pin, type NodeDefinition } from "@haptic/scripting";
import { pinDefaultClassId } from "./selector-typed-output";
import { spawnVariablePin, spawnVariableRows, spawnVariableValues } from "./actor";
import { withPick } from "./picked-input";

export const CREATE_OBJECT_NODE_ID = "object.create";
const COLLECT_GARBAGE_NODE_ID = "object.collectGarbage";

/** Create Object and Collect Garbage: objects that live while a reference reaches them. */
export const objectNodes: NodeDefinition[] = [
  {
    id: CREATE_OBJECT_NODE_ID,
    title: "Create Object",
    category: "object",
    // The Class picked on the node (`default:class`) types Object, or the Class wired in, as Cast does. A picked
    // Class adds one input per Expose on Spawn variable (`spawnVariables`), set before its On Init runs.
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      // The Class decides what is created: with none the node creates nothing.
      { ...pin("class", "Class", "in", classRef("Object")), requiredToRun: "create anything" },
      ...spawnVariableRows(properties).map(spawnVariablePin),
      pin("object", "Object", "out", objectRef(pinDefaultClassId(properties, "class", "Object"))),
    ],
    codegen: (ctx) => {
      const values = spawnVariableValues(ctx);
      const out = ctx.output("object");
      ctx.emit(withPick(ctx, "class", "created nothing", (classId) =>
        `${out} = ctx.${values ? "$" : ""}createObject(${[classId, ...(values ? [values] : [])].join(", ")});`, { name: out, label: "Object" }));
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
