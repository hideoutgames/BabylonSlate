import {
  pin,
  type NodeDefinition,
  type PinType,
  EXEC,
  RESOLVING_WILDCARD,
  objectRef,
  pinTypeForVariable,
  mayBeCowContainer,
} from "@haptic/scripting";
import { declaredValueUnit } from "@haptic/core";
import { hoistCowHelpers, outputPinType, shareIfContainerType } from "./cow-helpers";
import { hoistedCall } from "./hoisted-helper";
import { missingValue } from "./type-default";
import { forwardComponentClassId, forwardedTargetExpr, localVariableIdent } from "./member-pins";
import { subject } from "./self-pin";

/** The variable's display unit, stamped on its node, for the Set value literal. */
function variableUnit(properties: Record<string, unknown>): { unit?: string } {
  const unit = declaredValueUnit(typeof properties.typeId === "string" ? properties.typeId : "float", properties.unit);
  return unit ? { unit } : {};
}

function variablePinType(properties: Record<string, unknown>) {
  return pinTypeForVariable({
    typeId:
      typeof properties.typeId === "string" ? properties.typeId : "float",
    typeClassId:
      typeof properties.typeClassId === "string"
        ? properties.typeClassId
        : undefined,
    container:
      typeof properties.container === "string"
        ? properties.container
        : undefined,
    keyTypeId:
      typeof properties.keyTypeId === "string"
        ? properties.keyTypeId
        : undefined,
    keyTypeClassId:
      typeof properties.keyTypeClassId === "string"
        ? properties.keyTypeClassId
        : undefined,
    signature: Array.isArray(properties.signature) ? properties.signature : undefined,
  });
}

function variableNameOf(properties: Record<string, unknown>): string {
  return typeof properties.variableName === "string" &&
    properties.variableName.trim()
    ? properties.variableName.trim()
    : "Value";
}

/** A variable of the graph's own class has no Target: it is Self. Another class's needs an object. */
function targetPins(properties: Record<string, unknown>) {
  if (properties.implicitSelf === true) return [];
  const classId =
    typeof properties.classId === "string" && properties.classId.trim()
      ? properties.classId.trim()
      : "Object";
  return [subject(pin("target", "target", "in", objectRef(classId)))];
}

function usesImplicitSelf(
  ctx: Parameters<NonNullable<NodeDefinition["codegen"]>>[0],
): boolean {
  return !ctx.node.pins.some(
    (entry) => entry.id === "target" && entry.direction === "in",
  );
}

function storeKeyOf(properties: Record<string, unknown>, name: string): string {
  const propertyKey = properties.propertyKey;
  return typeof propertyKey === "string" && propertyKey.length > 0
    ? propertyKey
    : name;
}

/**
 * The object a default actor's wrapper variable lives on: the Target's (or, on the actor's own Class, Self's)
 * forwarded component. Undefined for any other variable node.
 */
function forwardedOwnerExpr(
  ctx: Parameters<NonNullable<NodeDefinition["codegen"]>>[0],
  name: string,
): string | undefined {
  const forward = forwardComponentClassId(ctx.node.properties);
  if (!forward) return undefined;
  const target = usesImplicitSelf(ctx) ? "ctx.self" : ctx.input("target");
  return forwardedTargetExpr(target, forward, String(ctx.node.properties.title ?? name));
}

/** The fields of each value an engine component may store as an array of numbers, as its Inspector saves it. */
const STORED_AS_ARRAY: Partial<Record<PinType["kind"], readonly string[]>> = {
  vec2: ["x", "y"], vec3: ["x", "y", "z"], vec4: ["x", "y", "z", "w"], quat: ["x", "y", "z", "w"], color: ["x", "y", "z", "w"],
};

/**
 * An engine property as its pin's value. A component's saved vector or color is an array, a graph's an object with
 * fields, which Set writes and every other node reads; a color saved without alpha is opaque. A text setting that names
 * nothing (a Cable's Target Actor ID, an automatic Focus Up) is saved as null and reads as empty text.
 */
function enginePropertyExpr(ctx: Parameters<NonNullable<NodeDefinition["codegen"]>>[0], read: string): string {
  if (!ctx.node.properties.propertyKey) return read;
  const kind = outputPinType(ctx, "value")?.kind;
  if (kind === "string") return `(${read} ?? "")`;
  const fields = kind ? STORED_AS_ARRAY[kind] : undefined;
  if (!fields) return read;
  const values = fields.map((field, index) => `${field}: v[${index}] ?? ${field === "w" ? 1 : 0}`).join(", ");
  return hoistedCall(ctx, `__fromArray_${fields.join("")}`, "v", `Array.isArray(v) ? { ${values} } : v`, [read]);
}

function memberGetExpr(
  ctx: Parameters<NonNullable<NodeDefinition["codegen"]>>[0],
  name: string,
): string {
  return enginePropertyExpr(ctx, storedMemberExpr(ctx, name));
}

function storedMemberExpr(
  ctx: Parameters<NonNullable<NodeDefinition["codegen"]>>[0],
  name: string,
): string {
  const forwarded = forwardedOwnerExpr(ctx, name);
  // `ctx.getVariableFrom` makes its reader an owner of an array or Map, unless told that it only looks at it.
  const looks = ctx.onlyLooksAtContainer ? ", false" : "";
  if (forwarded) {
    const quoted = JSON.stringify(storeKeyOf(ctx.node.properties, name));
    const valueType = ctx.node.pins.find((entry) => entry.id === "value" && entry.direction === "out")?.type;
    // A missing component reads the value's type default, as an empty Target does.
    return `(ctx.getVariableFrom(${forwarded}, ${quoted}${looks}) ?? ${valueType ? missingValue(ctx, valueType) : "null"})`;
  }
  const componentId = ctx.node.properties.componentId;
  const target = usesImplicitSelf(ctx) ? "ctx.self" : ctx.input("target");
  if (typeof componentId === "string" && componentId.length > 0) {
    return `ctx.getComponentById(${target}, ${JSON.stringify(componentId)})`;
  }
  const quoted = JSON.stringify(storeKeyOf(ctx.node.properties, name));
  // An array or Map that stays in use goes through `__cowShare`; a vector or Structure is asked for only in a project with Code.
  if (usesImplicitSelf(ctx)) return `ctx.${ctx.mustShareContainer && !mayBeCowContainer(outputPinType(ctx, "value")) ? "keepVariable" : "getVariable"}(${quoted})`;
  return `ctx.getVariableFrom(${target}, ${quoted}${looks})`;
}

export const variableNodes: NodeDefinition[] = [
  {
    id: "variables.get",
    title: "Get Variable",
    category: "variables",
    pure: true,
    pins: (properties) => {
      const name = variableNameOf(properties);
      return [
        ...targetPins(properties),
        { ...pin(
          "value",
          name,
          "out",
          variablePinType(properties),
        // A default actor's wrapper reads through its component, so it is no storage a reference input can write.
        ), ...(!properties.getOnly && !properties.componentId && !forwardComponentClassId(properties)
          ? { reference: "writable" as const } : {}) },
      ];
    },
    codegen: (ctx) => {
      const name = variableNameOf(ctx.node.properties);
      const expr =
        ctx.node.properties.scope === "local"
          ? localVariableIdent(name)
          : memberGetExpr(ctx, name);
      if (ctx.mustShareContainer && mayBeCowContainer(outputPinType(ctx, "value"))) {
        hoistCowHelpers(ctx);
        return { value: `__cowShare(${expr})` };
      }
      return { value: expr };
    },
  },
  {
    id: "variables.set",
    title: "Set Variable",
    category: "variables",
    pins: (properties) => {
      const name = variableNameOf(properties);
      const type = variablePinType(properties);
      return [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        ...targetPins(properties),
        { ...pin("value", name, "in", type), ...variableUnit(properties) },
        pin("out", name, "out", type),
      ];
    },
    codegen: (ctx) => {
      const name = variableNameOf(ctx.node.properties);
      // Pin names follow the variable name, which may equal a fixed pin's
      // name or id (`exec`, `then`, `target`); look up by id.
      const out = ctx.output("out");
      // A wired Out gives an array or map a second owner besides the variable: mark it shared so
      // neither is mutated in place. An unwired Out keeps a linear self-update in place.
      const outType = ctx.node.pins.find((entry) => entry.id === "out" && entry.direction === "out")?.type;
      const shareOut =
        (outType?.kind === "array" || outType?.kind === "map") && ctx.hasOutputConsumer?.("out") === true;
      if (shareOut) hoistCowHelpers(ctx);
      const value = shareOut ? `__cowShare(${ctx.input("value")})` : ctx.input("value");
      if (ctx.node.properties.scope === "local") {
        const ident = localVariableIdent(name);
        ctx.emit(`${ident} = ${value};`);
        ctx.emit(`${out} = ${ident};`);
        return;
      }
      const quoted = JSON.stringify(storeKeyOf(ctx.node.properties, name));
      // Evaluate the value once: the stored value and the output are one sample.
      ctx.emit(`${out} = ${value};`);
      const forwarded = forwardedOwnerExpr(ctx, name);
      if (forwarded) {
        ctx.emit(`ctx.setVariableOn(${forwarded}, ${quoted}, ${out});`);
      } else if (usesImplicitSelf(ctx) && ctx.node.properties.propertyKey) {
        // An engine property takes effect as it is written (a Scene's Gravity), so Self is written as any object is.
        ctx.emit(`ctx.setVariableOn(ctx.self, ${quoted}, ${out});`);
      } else if (usesImplicitSelf(ctx)) {
        ctx.emit(`ctx.setVariable(${quoted}, ${out});`);
      } else {
        ctx.emit(
          `ctx.setVariableOn(${ctx.input("target")}, ${quoted}, ${out});`,
        );
      }
    },
  },
  {
    id: "variables.setByRef",
    title: "Set By-Ref Var",
    category: "variables",
    searchAliases: ["set by reference", "by ref", "reference", "assign"],
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      { ...pin("target", "Target", "in", RESOLVING_WILDCARD), reference: "required" as const },
      pin("value", "Value", "in", RESOLVING_WILDCARD),
      pin("out", "Value", "out", RESOLVING_WILDCARD),
    ],
    codegen: (ctx) => {
      // Evaluate the value once: the stored value and the output are one sample.
      const out = ctx.output("out");
      const value = ctx.input("value");
      // A wired Out is a second owner of an array or map, as on Set Variable.
      const shareOut = ctx.hasOutputConsumer?.("out") === true;
      ctx.emit(`${out} = ${shareOut ? shareIfContainerType(ctx, outputPinType(ctx, "out"), value) : value};`);
      const reference = ctx.ownedReference?.("target") ?? ctx.reference?.("target");
      if (reference) ctx.emit(`(${reference})?.set(${out});`);
    },
  },
  {
    id: "variables.getValidated",
    title: "Validated Get",
    category: "variables",
    pins: (properties) => {
      const name = variableNameOf(properties);
      return [
        pin("execIn", "exec", "in", EXEC),
        pin("isValid", "Is Valid", "out", EXEC),
        pin("notValid", "Not Valid", "out", EXEC),
        ...targetPins(properties),
        pin("value", name, "out", variablePinType(properties)),
      ];
    },
    codegen: (ctx) => {
      const name = variableNameOf(ctx.node.properties);
      const value = ctx.output("value");
      const expr =
        ctx.node.properties.scope === "local"
          ? localVariableIdent(name)
          : memberGetExpr(ctx, name);
      // The output is a second owner of the stored array or map: never a linear self-update's read.
      const valueType = ctx.node.pins.find((entry) => entry.id === "value" && entry.direction === "out")?.type;
      if (valueType?.kind === "array" || valueType?.kind === "map") {
        hoistCowHelpers(ctx);
        ctx.emit(`${value} = __cowShare(${expr});`);
        return;
      }
      ctx.emit(`${value} = ${expr};`);
    },
  },
];
