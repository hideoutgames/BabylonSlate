import {
  REACHED_OUTPUT_KEY,
  pin,
  defaultValueLiteral,
  localVariableIdent,
  objectRef,
  pinTypeForVariable,
  type CodegenContext,
  type GraphPin,
  type PinType,
} from "@haptic/scripting";
import { declaredValueUnit, defaultActorClassForComponent, mapDefaultLiteral } from "@haptic/core";
import { selfPin, subject } from "./self-pin";
import { missingValue } from "./type-default";
import { hoistedCall } from "./hoisted-helper";

export {
  localVariableIdent,
  pinTypeForMember,
  pinTypeForVariable,
  typeIdFromPinType,
  typeClassIdFromPinType,
  keepsTypeClassId,
  isStructOrEnumTypeId,
  normalizeVariableContainer,
  variableTypeFromPinType,
} from "@haptic/scripting";

export type MemberPinRow = {
  /** The row's id (`GraphClassMemberPin.id`): its pins' id. */
  id?: string;
  name?: string;
  typeId?: string;
  typeClassId?: string;
  direction?: string;
  container?: string;
  keyTypeId?: string;
  keyTypeClassId?: string;
  unit?: string;
  /** Function inputs: Pass-By-Reference (`GraphClassMemberPin.byReference`). */
  byReference?: boolean;
  /** Engine function inputs: None is a value to pass (`EngineScriptPin.emptyIsValue`). */
  emptyIsValue?: boolean;
};

/** A function input row passed by reference. */
export function isByReferenceRow(row: MemberPinRow): boolean {
  return row.byReference === true && (row.direction ?? "in") === "in" && row.typeId !== "exec";
}

/** A signature input's display unit, carried onto its pin for the literal field. */
export function memberPinUnit(row: MemberPinRow): { unit?: string } {
  const unit = declaredValueUnit(row.typeId, row.unit);
  return unit ? { unit } : {};
}

/**
 * The component class a default actor class's generated wrapper forwards to (`forwardComponentClassId`, copied from
 * the catalog onto the node), or undefined for any other member node.
 */
export function forwardComponentClassId(properties: Record<string, unknown>): string | undefined {
  const value = properties.forwardComponentClassId;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * A wrapper's Target as its component: the actor's first component of `componentClassId` (a subclass matches), else
 * undefined after an error naming what was missing, so the member reads and writes nothing, as with an empty Target.
 * The actor itself being empty is the Target's subject guard's to report.
 */
export function forwardedTargetExpr(actorExpr: string, componentClassId: string, memberTitle: string): string {
  const row = defaultActorClassForComponent(componentClassId);
  const actorTitle = row?.title ?? componentClassId;
  const componentTitle = (row?.title ?? componentClassId).replace(/ Actor$/, "");
  const message = `"Target" of ${memberTitle} has no ${componentTitle} component, so the node did nothing. ` +
    `Connect a ${actorTitle} that has one.`;
  // No location: the report is placed at the node running, on the stack.
  return `(ctx.getComponent(${actorExpr}, ${JSON.stringify(componentClassId)}) ?? ctx.nullAccess(null, ${JSON.stringify(message)}))`;
}

/**
 * Target of a member Call node. A member of the graph's own class (implicitSelf)
 * reads Self while the pin is unwired, so another instance can be wired in;
 * a member of another class needs the object to be wired.
 */
export function memberTargetPin(
  properties: Record<string, unknown>,
  name: string,
  classId: string,
): GraphPin {
  return properties.implicitSelf === true
    ? selfPin("target", name, objectRef(classId))
    : subject(pin("target", name, "in", objectRef(classId)));
}

/**
 * Property key for an object literal or destructuring pattern. `__proto__`
 * is computed, because a plain or quoted `__proto__` key in a literal sets
 * the prototype instead of storing a field.
 */
export function objectLiteralKey(name: string): string {
  if (name === "__proto__") return `[${JSON.stringify(name)}]`;
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(name) ? name : JSON.stringify(name);
}

/**
 * Statement assigning a call's returned fields to output slots. A field the
 * result omits keeps the output type's default instead of `undefined`.
 */
export function assignResultFields(
  ctx: Pick<CodegenContext, "defaultLiteral" | "hoist">,
  outputs: ReadonlyArray<{ key: string; slot: string; type: PinType }>,
  call: string,
  /** The variable that takes the execution output the call reached (`REACHED_OUTPUT_KEY`). */
  reached?: string,
): string {
  const fields = [
    ...outputs.map((output) => `${objectLiteralKey(output.key)}: ${output.slot} = ${missingValue(ctx, output.type)}`),
    ...(reached ? [`${REACHED_OUTPUT_KEY}: ${reached}`] : []),
  ].join(", ");
  // An output named like something every object inherits (`constructor`) is read only where the result holds it itself.
  const inherited = outputs.some((output) => output.key in Object.prototype);
  const result = inherited ? hoistedCall(ctx, "__ownMembers", "v", "Object.assign(Object.create(null), v)", [call]) : `${call} ?? {}`;
  return `({ ${fields} } = ${result});`;
}

export function memberPinRows(properties: Record<string, unknown>): MemberPinRow[] {
  return Array.isArray(properties.pins)
    ? (properties.pins as MemberPinRow[])
    : [];
}

/** Fixed pins on member event entry and Call Parent nodes. */
export const EXEC_PIN_IDS: ReadonlySet<string> = new Set(["execIn", "execOut"]);
/** Fixed pins on member Call nodes; an argument may not take the Target pin's id. */
export const CALL_PIN_IDS: ReadonlySet<string> = new Set([
  "execIn",
  "execOut",
  "target",
]);

/**
 * Pin id for a signature row. The row name stays the display name and the
 * argument key. A name equal to one of the node's fixed pin ids gets a suffix,
 * so an argument called `target` cannot share the Target pin's id.
 */
export function memberArgPinId(
  name: string,
  fixedIds: ReadonlySet<string>,
): string {
  return fixedIds.has(name) ? `${name}__arg` : name;
}

/**
 * Pin id for a signature row: its id, so a renamed row keeps its wires and typed values; a row without one (an
 * engine-owned signature) its name. The name stays the display name and the argument key.
 */
export function memberRowPinId(
  row: Pick<MemberPinRow, "id" | "name">,
  fixedIds: ReadonlySet<string>,
): string {
  const id = typeof row.id === "string" && row.id ? row.id : row.name ?? "";
  return memberArgPinId(id, fixedIds);
}

export function dataMemberPins(
  properties: Record<string, unknown>,
  direction: "in" | "out",
  fixedIds: ReadonlySet<string>,
) {
  return memberPinRows(properties).flatMap((row) => {
    if (!row || typeof row.name !== "string" || row.name.length === 0) {
      return [];
    }
    if (row.typeId === "exec") return [];
    return [
      {
        ...pin(
          memberRowPinId(row, fixedIds),
          row.name,
          direction,
          pinTypeForVariable(row),
        ),
        ...(direction === "in" ? memberPinUnit(row) : {}),
      },
    ];
  });
}

export function localVariablePreamble(
  locals: ReadonlyArray<{
    name: string;
    typeId?: string;
    typeClassId?: string;
    container?: string;
    keyTypeId?: string;
    keyTypeClassId?: string;
    defaultValue?: unknown;
  }>,
): string[] {
  return locals.map((local) => {
    const ident = localVariableIdent(local.name);
    const type = pinTypeForVariable({
      typeId: local.typeId,
      typeClassId: local.typeClassId,
      container: local.container,
      keyTypeId: local.keyTypeId,
      keyTypeClassId: local.keyTypeClassId,
    });
    const value =
      type.kind === "map"
        ? mapDefaultLiteral(local.defaultValue)
        : local.defaultValue !== undefined
          ? JSON.stringify(local.defaultValue)
          : defaultValueLiteral(type);
    return `  let ${ident} = ${value};`;
  });
}
