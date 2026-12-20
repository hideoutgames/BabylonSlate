import {
  pin,
  type NodeDefinition,
  EXEC,
  FLOAT,
  INT,
  objectRef,
  classRef,
  type PinType,
  createWildcardNodes,
} from "@haptic/scripting";
import { pinDefaultClassId } from "./selector-typed-output";
import { wiredClassInput } from "./picked-input";

/**
 * Result is typed as the Class picked on the node (`default:class`), or
 * Object. Editor hydrate passes a wired Class pin's constraint through the
 * same key when it builds pins, so Result typing and the default class never
 * disagree.
 */
function castResultPinType(
  properties: Record<string, unknown>,
): PinType {
  return objectRef(pinDefaultClassId(properties, "class", "Object"));
}

function castPins(properties: Record<string, unknown>) {
  return [
    pin("execIn", "exec", "in", EXEC),
    pin("success", "success", "out", EXEC),
    pin("failed", "failed", "out", EXEC),
    pin("object", "object", "in", objectRef("Object")),
    { ...pin("class", "class", "in", classRef("Object")), whenEmpty: "never casts" },
    pin("result", "result", "out", castResultPinType(properties)),
  ];
}

function castCodegen(
  ctx: Parameters<NodeDefinition["codegen"]>[0],
): void {
  const result = ctx.output("result");
  const id = ctx.node.id.replace(/[^A-Za-z0-9_$]/g, "_");
  const object = `__castObject_${id}`;
  const ok = `__castOk_${id}`;
  // Read the object once so the class test and Result see the same instance.
  ctx.emit(`const ${object} = ${ctx.input("object")};`);
  ctx.emit(`const ${ok} = ctx.isA(${object}, ${wiredClassInput(ctx, "class", "cast nothing and ran Failed")});`);
  ctx.emit(`${result} = ${ok} ? ${object} : null;`);
  ctx.branch?.(ok, "success", "failed");
}

export const castingNodes: NodeDefinition[] = [
  {
    id: "casting.intToFloat",
    title: "Int to Float",
    category: "casting",
    pure: true,
    pins: () => [
      pin("in", "in", "in", INT),
      pin("out", "out", "out", FLOAT),
    ],
    codegen: (ctx) => ({ out: `(${ctx.input("in")})` }),
  },
  {
    id: "casting.floatToInt",
    title: "Float to Int",
    category: "casting",
    pure: true,
    pins: () => [
      pin("in", "in", "in", FLOAT),
      pin("out", "out", "out", INT),
    ],
    // Truncate toward zero without int32 wrapping; non-finite input is 0.
    codegen: (ctx) => ({
      out: `((v) => (Number.isFinite(v) ? Math.trunc(v) : 0))(${ctx.input("in")})`,
    }),
  },
  {
    id: "casting.cast",
    title: "Cast to Object",
    category: "casting",
    pins: castPins,
    codegen: castCodegen,
  },
  ...createWildcardNodes(),
];
