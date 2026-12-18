import {
  pin,
  type NodeDefinition,
  BOOL,
  COLOR,
  FLOAT,
  INT,
  QUAT,
  ROTATOR,
  STRING,
  VEC2,
  VEC3,
  VEC4,
  assetRef,
  classRef,
  type PinType,
} from "@haptic/scripting";
import { pinDefaultClassId } from "./selector-typed-output";

function makeLiteral(
  id: string,
  title: string,
  type: PinType,
  whenEmpty?: string,
): NodeDefinition {
  return {
    id,
    title,
    category: "literal",
    pure: true,
    referentiallyTransparent: true,
    pins: () => [
      { ...pin("in", "In", "in", type), ...(whenEmpty ? { whenEmpty } : {}) },
      pin("out", "Out", "out", type),
    ],
    codegen: (ctx) => ({ out: ctx.input("in") }),
  };
}

function toStringNode(
  id: string,
  title: string,
  type: PinType,
): NodeDefinition {
  return {
    id,
    title,
    category: "literal",
    pure: true,
    pins: () => [
      pin("in", "In", "in", type),
      pin("out", "Out", "out", STRING),
    ],
    codegen: (ctx) => ({
      out: `ctx.formatValue(${ctx.input("in")})`,
    }),
  };
}

export const literalNodes: NodeDefinition[] = [
  makeLiteral("literal.makeBool", "Make Bool", BOOL),
  makeLiteral("literal.makeInt", "Make Int", INT),
  makeLiteral("literal.makeFloat", "Make Float", FLOAT),
  makeLiteral("literal.makeString", "Make String", STRING),
  {
    id: "literal.makeClass",
    title: "Make Class",
    category: "literal",
    pure: true,
    referentiallyTransparent: true,
    // Out is typed as the Class picked on In, so it feeds a Class pin that needs it (Spawn Actor's).
    pins: (properties) => [
      pin("in", "In", "in", classRef("Object")),
      pin("out", "Out", "out", classRef(pinDefaultClassId(properties, "in", "Object"))),
    ],
    codegen: (ctx) => ({ out: ctx.input("in") }),
  },
  makeLiteral("literal.makeAsset", "Make Asset", assetRef(""), "outputs None"),
  makeLiteral("literal.makeQuat", "Make Quaternion (Literal)", QUAT),
  toStringNode("literal.toStringBool", "To String (Bool)", BOOL),
  toStringNode("literal.toStringInt", "To String (Int)", INT),
  toStringNode("literal.toStringFloat", "To String (Float)", FLOAT),
  toStringNode("literal.toStringVec2", "To String (Vector2)", VEC2),
  toStringNode("literal.toStringVec3", "To String (Vector3)", VEC3),
  toStringNode("literal.toStringVec4", "To String (Vector4)", VEC4),
  toStringNode("literal.toStringRotator", "To String (Rotator)", ROTATOR),
  toStringNode("literal.toStringColor", "To String (Color)", COLOR),
];
