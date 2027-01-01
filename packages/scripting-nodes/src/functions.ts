import {
  BY_REFERENCE_ARGS_KEY,
  ENTERED_INPUT_KEY,
  jsIdent,
  pin,
  type CodegenContext,
  type NodeDefinition,
  EXEC,
} from "@haptic/scripting";
import {
  CALL_PIN_IDS,
  assignResultFields,
  forwardComponentClassId,
  forwardedTargetExpr,
  isByReferenceRow,
  memberRowPinId,
  memberPinRows,
  memberPinUnit,
  memberTargetPin,
  objectLiteralKey,
  type MemberPinRow,
  pinTypeForVariable,
} from "./member-pins";
import { ownMember } from "./hoisted-helper";
import { shareIfContainerType } from "./cow-helpers";
import { missingValue } from "./type-default";

/** A Call of a Pure function (`pure` copied from its member): no exec pins, evaluated where its outputs are read. */
function isPureCall(properties: Record<string, unknown>): boolean {
  return properties.pure === true;
}

/** Catalog id of Call <Function> Parent. */
export const CALL_PARENT_FUNCTION_NODE_ID = "functions.callParent";

/** Call <Function> Parent's title, as Call <Event> Parent's: `Call Describe Parent`. */
export function callParentFunctionTitle(functionName: string): string {
  const name = functionName.trim();
  return name ? `Call ${name} Parent` : "Call Parent Function";
}

/** The argument that tells a function with several execution inputs which one this Call was entered by; the first needs no telling. */
function enteredInput(ctx: CodegenContext): string[] {
  const entries = ctx.node.pins.filter((pinDef) => pinDef.direction === "in" && pinDef.kind === "exec");
  const entered = entries.findIndex((pinDef) => pinDef.id === ctx.enteredBy);
  return entered > 0 ? [`${ENTERED_INPUT_KEY}: ${JSON.stringify(entries[entered]!.name)}`] : [];
}

/** Runs `call`, reads the function's outputs off its result and goes on from the execution output the run reached. */
function emitFunctionCall(ctx: CodegenContext, call: string): void {
  const leaving = ctx.node.pins.filter((pinDef) => pinDef.direction === "out");
  const values = leaving.filter((pinDef) => pinDef.kind === "data"), [first, ...others] = leaving.filter((pinDef) => pinDef.kind === "exec");
  const reached = first && others.length > 0 && ctx.selectOutput ? ctx.allocTemp?.() : undefined;
  if (values.length === 0 && !reached) {
    ctx.emit(`${call};`);
    return;
  }
  ctx.emit(assignResultFields(ctx, values.map((pinDef) => ({ key: pinDef.name, slot: ctx.output(pinDef.id), type: pinDef.type })), call, reached));
  if (reached) ctx.selectOutput!(reached, others.map((pinDef) => ({ literal: JSON.stringify(pinDef.name), pinId: pinDef.id })), first!.id);
}

export const functionCallNodes: NodeDefinition[] = [
  {
    id: "functions.call",
    title: "Call",
    category: "functions",
    declaredPinOrder: true,
    pureWhen: isPureCall,
    pins: (properties) => {
      const classId =
        typeof properties.classId === "string" && properties.classId.trim()
          ? properties.classId.trim()
          : "Object";
      // A Function Library call names its class, so it has no Target.
      const targetPin =
        properties.static === true
          ? []
          : [memberTargetPin(properties, "target", classId)];
      const rows = memberPinRows(properties).filter(
        (row): row is MemberPinRow & { name: string } =>
          Boolean(row) && typeof row.name === "string" && row.name.length > 0,
      );
      const pure = isPureCall(properties);
      const hasExec = rows.some((row) => row.typeId === "exec");
      // Signature order per side, so reordering in the Inspector moves pins
      // on the Call node too. Target follows any leading exec inputs.
      const sidePins = (direction: "in" | "out") =>
        rows
          .filter((row) => (row.direction === "out" ? "out" : "in") === direction)
          // A Pure function's exec pins run its own graph; its Calls have none.
          .filter((row) => !pure || row.typeId !== "exec")
          .map((row) => ({
            ...pin(
              memberRowPinId(row, CALL_PIN_IDS),
              row.name,
              direction,
              row.typeId === "exec" ? EXEC : pinTypeForVariable(row),
            ),
            ...(direction === "in" ? memberPinUnit(row) : {}),
            ...(direction === "in" && row.emptyIsValue === true ? { emptyIsValue: true } : {}),
            // A Pass-By-Reference input takes a writable variable, as Assign Tag's Target does.
            ...(direction === "in" && isByReferenceRow(row) ? { reference: "required" as const } : {}),
          }));
      const inputs = hasExec || pure
        ? sidePins("in")
        : [pin("execIn", "exec", "in", EXEC), ...sidePins("in")];
      const outputs = hasExec || pure
        ? sidePins("out")
        : [pin("execOut", "then", "out", EXEC), ...sidePins("out")];
      let targetIndex = 0;
      while (inputs[targetIndex]?.kind === "exec") targetIndex += 1;
      inputs.splice(targetIndex, 0, ...targetPin);
      return [...inputs, ...outputs];
    },
    codegen: (ctx) => {
      const raw =
        typeof ctx.node.properties.functionName === "string"
          ? ctx.node.properties.functionName
          : "fn";
      const runtime =
        typeof ctx.node.properties.runtime === "string" &&
        ctx.node.properties.runtime.trim()
          ? ctx.node.properties.runtime.trim()
          : "";
      const functionName = runtime || jsIdent(raw);
      const classId =
        typeof ctx.node.properties.classId === "string" &&
        ctx.node.properties.classId.trim()
          ? ctx.node.properties.classId.trim()
          : "Object";
      const forward = forwardComponentClassId(ctx.node.properties);
      const targetExpr =
        ctx.node.properties.static === true
          ? JSON.stringify(classId)
          : forward
            // A default actor's wrapper calls its component's function.
            ? forwardedTargetExpr(ctx.input("target"), forward, raw)
            : ctx.input("target");
      const args = enteredInput(ctx);
      const references: string[] = [];
      const byReference = new Set(
        memberPinRows(ctx.node.properties).filter(isByReferenceRow).map((row) => row.name),
      );
      for (const pinDef of ctx.node.pins) {
        if (
          pinDef.direction !== "in" ||
          pinDef.kind === "exec" ||
          pinDef.id === "target"
        ) {
          continue;
        }
        const value = ctx.input(pinDef.id);
        args.push(`${objectLiteralKey(pinDef.name)}: ${byReference.has(pinDef.name) ? value : shareIfContainerType(ctx, pinDef.type, value)}`);
        if (byReference.has(pinDef.name) && ctx.reference) {
          references.push(`${objectLiteralKey(pinDef.name)}: ${ctx.reference(pinDef.id)}`);
        }
      }
      // The function reads and writes these through its Input node; the values above stay for callers that read args.
      if (references.length > 0) args.push(`${BY_REFERENCE_ARGS_KEY}: { ${references.join(", ")} }`);
      const argsArg = args.length > 0 ? `, { ${args.join(", ")} }` : "";
      const invoked = runtime
        ? `ctx.callComponentFunction(${targetExpr}, ${JSON.stringify(runtime)}${argsArg})`
        : `ctx.invokeFunction(${targetExpr}, ${JSON.stringify(functionName)}${argsArg})`;
      const outPins = ctx.node.pins.filter(
        (pinDef) => pinDef.direction === "out" && pinDef.kind === "data",
      );
      // A Pure Call runs once per statement that reads it; its outputs read one result.
      if (isPureCall(ctx.node.properties)) {
        const result = ctx.shared?.(invoked) ?? invoked;
        return Object.fromEntries(outPins.map((pinDef) => [
          pinDef.id,
          `${ownMember(ctx, result, pinDef.name)} ?? ${missingValue(ctx, pinDef.type)}`,
        ]));
      }
      const latent =
        !runtime && ctx.isLatentFunction?.(classId, functionName) === true;
      if (latent) ctx.requestAsync();
      emitFunctionCall(ctx, latent ? `(yield ${invoked})` : invoked);
    },
  },
  {
    // Inside an override: runs the function's nearest implementation above the Class that owns the graph, on Self,
    // and returns its outputs. `memberId` names the original declaration; the compile writes the parent Class
    // (`parentClassId`), the function's current name and its pins in (`member-reference-stamp.ts`).
    id: CALL_PARENT_FUNCTION_NODE_ID,
    title: "Call Parent Function",
    category: "functions",
    declaredPinOrder: true,
    pureWhen: isPureCall,
    // Its pins are a Call's on Self: the function's signature, with no Target.
    pins: (properties) => functionCallNodes[0]!.pins({ ...properties, static: true }),
    codegen: (ctx) => {
      const raw = typeof ctx.node.properties.functionName === "string" ? ctx.node.properties.functionName : "fn";
      const functionName = jsIdent(raw);
      const parentClassId = typeof ctx.node.properties.parentClassId === "string" && ctx.node.properties.parentClassId.trim()
        ? ctx.node.properties.parentClassId.trim()
        : "";
      const args = enteredInput(ctx);
      const references: string[] = [];
      const byReference = new Set(memberPinRows(ctx.node.properties).filter(isByReferenceRow).map((row) => row.name));
      for (const pinDef of ctx.node.pins) {
        if (pinDef.direction !== "in" || pinDef.kind === "exec") continue;
        const value = ctx.input(pinDef.id);
        args.push(`${objectLiteralKey(pinDef.name)}: ${byReference.has(pinDef.name) ? value : shareIfContainerType(ctx, pinDef.type, value)}`);
        if (byReference.has(pinDef.name) && ctx.reference) {
          references.push(`${objectLiteralKey(pinDef.name)}: ${ctx.reference(pinDef.id)}`);
        }
      }
      if (references.length > 0) args.push(`${BY_REFERENCE_ARGS_KEY}: { ${references.join(", ")} }`);
      const argsArg = args.length > 0 ? `, { ${args.join(", ")} }` : "";
      const invoked = `ctx.invokeParentFunction(${JSON.stringify(parentClassId)}, ${JSON.stringify(functionName)}${argsArg})`;
      const outPins = ctx.node.pins.filter((pinDef) => pinDef.direction === "out" && pinDef.kind === "data");
      if (isPureCall(ctx.node.properties)) {
        const result = ctx.shared?.(invoked) ?? invoked;
        return Object.fromEntries(outPins.map((pinDef) => [
          pinDef.id,
          `${ownMember(ctx, result, pinDef.name)} ?? ${missingValue(ctx, pinDef.type)}`,
        ]));
      }
      // The parent's implementation waits when the function is latent anywhere in the lineage.
      const latent = parentClassId !== "" && ctx.isLatentFunction?.(parentClassId, functionName) === true;
      if (latent) ctx.requestAsync();
      emitFunctionCall(ctx, latent ? `(yield ${invoked})` : invoked);
    },
  },
];
