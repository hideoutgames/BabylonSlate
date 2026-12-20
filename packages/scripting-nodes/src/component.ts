import {
  pin,
  type NodeDefinition,
  EXEC,
  arrayOf,
  classRef,
  objectRef,
  BOOL,
  TRANSFORM,
} from "@haptic/scripting";
import { withPick } from "./picked-input";
import { selfActorPin, selfPin, subject } from "./self-pin";
import { pinDefaultClassId } from "./selector-typed-output";
import { wiredClassInput } from "./picked-input";

/** The component Class picked on the Class pin, or Actor Component; Out is typed as it. */
const pickedComponentClass = (properties: Record<string, unknown>) =>
  pinDefaultClassId(properties, "classId", "ActorComponent");

export const componentNodes: NodeDefinition[] = [
  {
    id: "component.getFirstOfType",
    title: "Get First Component of Type",
    category: "component",
    pure: true,
    pins: (properties) => [
      { ...pin("classId", "Class", "in", classRef("ActorComponent")), whenEmpty: "finds nothing" },
      pin("out", "Out", "out", objectRef(pickedComponentClass(properties))),
    ],
    codegen: (ctx) => ({
      out: `ctx.getFirstComponentOfType(${wiredClassInput(ctx, "classId", "found nothing and its Out is None")})`,
    }),
  },
  {
    id: "component.getAllOfType",
    title: "Get All Components of Type",
    category: "component",
    pure: true,
    pins: (properties) => [
      { ...pin("classId", "Class", "in", classRef("ActorComponent")), whenEmpty: "finds nothing" },
      pin("out", "Out", "out", arrayOf(objectRef(pickedComponentClass(properties)))),
    ],
    codegen: (ctx) => ({
      out: `ctx.getAllComponentsOfType(${wiredClassInput(ctx, "classId", "found nothing and its Out is an empty Array")})`,
    }),
  },
  {
    id: "component.get",
    title: "Get Component",
    category: "component",
    pure: true,
    pins: (properties) => [
      selfActorPin("actor", "Target"),
      { ...pin("classId", "Class", "in", classRef("ActorComponent")), whenEmpty: "finds nothing" },
      pin("out", "out", "out", objectRef(pickedComponentClass(properties))),
    ],
    codegen: (ctx) => ({
      out: `ctx.getComponent(${ctx.input("actor")}, ${wiredClassInput(ctx, "classId", "found nothing and its Out is None")})`,
    }),
  },
  {
    id: "component.getNamed",
    title: "Get Component Ref",
    category: "component",
    pure: true,
    pins: (properties) => {
      const classId =
        typeof properties.componentClassId === "string" &&
        properties.componentClassId.trim()
          ? properties.componentClassId.trim()
          : "ActorComponent";
      return [
        properties.implicitSelf === true
          ? selfPin("actor", "Target", objectRef("Actor"))
          : subject(pin("actor", "Target", "in", objectRef("Actor"))),
        pin("out", "out", "out", objectRef(classId)),
      ];
    },
    codegen: (ctx) => {
      const classId =
        typeof ctx.node.properties.componentClassId === "string" &&
        ctx.node.properties.componentClassId.trim()
          ? ctx.node.properties.componentClassId.trim()
          : "ActorComponent";
      return {
        out: `ctx.getComponent(${ctx.input("actor")}, ${JSON.stringify(classId)})`,
      };
    },
  },
  {
    id: "component.has",
    title: "Has Component",
    category: "component",
    pure: true,
    pins: () => [
      selfActorPin("actor", "Target"),
      { ...pin("classId", "Class", "in", classRef("ActorComponent")), whenEmpty: "reads false" },
      pin("out", "out", "out", BOOL),
    ],
    codegen: (ctx) => ({
      out: `(ctx.getComponent(${ctx.input("actor")}, ${wiredClassInput(ctx, "classId", "found nothing and its Out is false")}) != null)`,
    }),
  },
  {
    id: "component.add",
    title: "Add Component",
    category: "component",
    pins: (properties) => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      selfActorPin("actor", "Target"),
      { ...pin("classId", "Class", "in", classRef("ActorComponent")), requiredToRun: "add a component" },
      pin("transform", "Transform", "in", TRANSFORM, "data", true),
      pin("out", "out", "out", objectRef(pickedComponentClass(properties))),
    ],
    codegen: (ctx) => {
      const out = ctx.output("out");
      ctx.emit(withPick(ctx, "classId", "added nothing", (classId) =>
        `${out} = ctx.addComponent(${ctx.input("actor")}, ${classId}, ${ctx.input("transform")});`, { name: out, label: "Out" }));
    },
  },
  {
    id: "component.remove",
    title: "Remove Component",
    searchAliases: ["destroy component", "delete component"],
    category: "component",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      subject(pin("target", "Target", "in", objectRef("ActorComponent"))),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.removeComponent(${ctx.input("target")});`);
    },
  },
];
