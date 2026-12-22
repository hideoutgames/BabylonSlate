import type { CodeBaseMemberResult } from "@haptic/object-model";
import type { ScriptContext } from "./script-context-types";
import { copyValue } from "./code-values";
import { isThenable } from "./tick-wait";

/**
 * What the engine reads from a method's result: an engine member's (`CodeBaseMemberResult`), or an interface function's
 * several outputs, each output pin from the result's field.
 */
export type CodeCallResult = CodeBaseMemberResult | { kind: "outputs"; outputs: ReadonlyArray<{ field: string; output: string }> };

/**
 * What a compiled Code entry point passes with each call: the Code class whose export runs (the instance is that
 * class's for `ctx.self`, or a class's own instance when the engine calls it without one of its objects: a Behaviour
 * Tree node on its actor, a Debug Command, a Function Library, an Editor Utility Object) and what the engine reads
 * from the method's result.
 */
export interface CodeCall {
  classId: string;
  result?: CodeCallResult;
  /**
   * A graph's Call of an `async` method, which waits for it: the caller goes on once the Promise settles, with its
   * value; a failure is reported as the method's error and ends the caller there (`CodeClassTable.invoke`).
   */
  latent?: true;
}

/** Hands one settled result to the engine; returns what the entry point returns. */
function deliverValue(ctx: ScriptContext, result: CodeCallResult, value: unknown): unknown {
  switch (result.kind) {
    case "output":
      return { [result.output]: copyValue(value) };
    case "outputs": {
      const fields = value !== null && typeof value === "object" ? value as Record<string, unknown> : {};
      const outputs: Record<string, unknown> = {};
      for (const { field, output } of result.outputs) outputs[output] = copyValue(fields[field]);
      return outputs;
    }
    case "btStatus":
      // "running" (or nothing) leaves the task running; a later call, or an async method settling, finishes it.
      if (value === "success" || value === "failure") ctx.btFinish(value);
      return value;
    case "btCondition":
      if (value !== undefined) ctx.btEvaluate(Boolean(value));
      return value;
    case "commandOutput":
      if (typeof value === "string") ctx.reportCommand(true, value);
      return value;
  }
}

/**
 * The entry point's return value for a Code method's `value`: unchanged with no result to read, else handed to the
 * engine (`deliverValue`), after it settles when the method is `async`. An `async` Behaviour Tree task finishes when
 * its Promise resolves, as a latent graph task's Finish Execute does.
 */
export function deliverCodeResult(ctx: ScriptContext, result: CodeCallResult | undefined, value: unknown): unknown {
  if (!result) return value;
  if (!isThenable(value)) return deliverValue(ctx, result, value);
  return {
    then: (resolve: (settled: unknown) => unknown, reject?: (error: unknown) => unknown) =>
      value.then((settled) => resolve(deliverValue(ctx, result, settled)), reject),
  };
}

/** What a Code method returns when it misses: the engine's own reading of an absent result. */
export function missingCodeResult(result: CodeCallResult | undefined): unknown {
  return result?.kind === "output" || result?.kind === "outputs" ? {} : undefined;
}
