import { describe, expect, it } from "vitest";
import { CODE_API_OUTSIDE_CALL, createCodeApiScope, type CodeApiCall } from "./code-api";
import type { ScriptContext } from "./script-context-types";

/** A scope over an empty stack whose one async call is running, and that call. */
function scope() {
  const call: CodeApiCall = { ctx: { self: null } as unknown as ScriptContext, instance: {} };
  const stack: CodeApiCall[] = [];
  return { call, stack, api: createCodeApiScope({ stack, running: (entry) => entry === call }) };
}

/** What a callback finds when it calls the API: the call's context, or the error. */
function probe(api: ReturnType<typeof scope>["api"]): unknown {
  try {
    return api.ctx();
  } catch (error) {
    return (error as Error).message;
  }
}

describe("the node API scope", () => {
  it("has no call while a Code instance is constructed, even inside another object's call", () => {
    const call: CodeApiCall = { ctx: { self: null } as unknown as ScriptContext, instance: {} };
    let constructing = false;
    const api = createCodeApiScope({ stack: [call], running: () => false, constructing: () => constructing });
    expect(api.ctx()).toBe(call.ctx);
    // A spawn in that call makes the new object's instance: its constructor runs before any call of its own.
    constructing = true;
    expect(probe(api)).toBe(CODE_API_OUTSIDE_CALL);
    expect(() => api.bindGlobalEvent("ge", () => undefined)).toThrow(CODE_API_OUTSIDE_CALL);
    constructing = false;
    expect(api.ctx()).toBe(call.ctx);
  });

  it("is the innermost synchronous call, and saves it before an await", () => {
    const { call, stack, api } = scope();
    expect(probe(api)).toBe(CODE_API_OUTSIDE_CALL);
    stack.push(call);
    expect(api.save()).toBe(call);
    expect(api.ctx()).toBe(call.ctx);
  });

  it("restores the saved call after an await until the next await lets go of it", async () => {
    const { call, api } = scope();
    const seen: unknown[] = [];
    // The resumed segment: `scope.resume(scope.save(), await scope.leave(…, waits))` restored the call, and its next
    // await lets go of it before suspending; a callback that runs after it in the same turn finds none.
    queueMicrotask(() => {
      api.resume(call, undefined);
      seen.push(["segment", probe(api)]);
      // A function it calls reaches its own first await: the code goes on with the call.
      api.leave(undefined, 0);
      seen.push(["called", probe(api)]);
      api.leave(undefined, 1);
      seen.push(["waiting", probe(api)]);
    });
    queueMicrotask(() => seen.push(["same turn", probe(api)]));
    for (let turn = 0; turn < 4; turn++) await Promise.resolve();
    expect(seen).toEqual([["segment", call.ctx], ["called", call.ctx], ["waiting", CODE_API_OUTSIDE_CALL], ["same turn", CODE_API_OUTSIDE_CALL]]);
  });

  it("keeps the call after a segment that ends the method, until the end of that microtask turn", async () => {
    const { call, api } = scope();
    const seen: unknown[] = [];
    // The method's last segment runs in a microtask; a callback queued after it in that turn, before the clear the
    // segment queued, still sees the call (the one case the scope cannot tell apart).
    queueMicrotask(() => {
      api.resume(call, undefined);
      queueMicrotask(() => seen.push(["next turn", probe(api)]));
    });
    queueMicrotask(() => seen.push(["same turn", probe(api)]));
    for (let turn = 0; turn < 4; turn++) await Promise.resolve();
    expect(seen).toEqual([["same turn", call.ctx], ["next turn", CODE_API_OUTSIDE_CALL]]);
  });

  it("never restores a call that has finished", () => {
    const { api } = scope();
    const finished: CodeApiCall = { ctx: {} as ScriptContext, instance: {} };
    api.resume(finished, undefined);
    expect(probe(api)).toBe(CODE_API_OUTSIDE_CALL);
  });
});
