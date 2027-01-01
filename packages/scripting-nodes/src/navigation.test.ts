import { describe, expect, it } from "vitest";
import {
  compileGraph,
  type CodegenContext,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { navigationNodes } from "./navigation";

function emitCtx(typeId: string): { ctx: CodegenContext; emits: string[] } {
  const emits: string[] = [];
  return {
    emits,
    ctx: {
      graph: { id: "g", kind: "event", nodes: [], edges: [] },
      node: {
        id: "n1",
        typeId,
        position: { x: 0, y: 0 },
        pins: [],
        properties: {},
      },
      indent: "  ",
      input: (name) => name,
      isWired: () => false,
      output: (name) => `_out_${name}`,
      emit: (s) => {
        emits.push(s);
      },
      hoist: () => {},
      requestAsync: () => {},
    },
  };
}

describe("navigation nodes", () => {
  it("emits ctx.moveTo and ctx.findPathTo", () => {
    const move = navigationNodes.find((node) => node.id === "navigation.moveTo")!;
    const { ctx, emits } = emitCtx("navigation.moveTo");
    move.codegen(ctx);
    expect(emits.join("\n")).toContain("ctx.moveTo(");
    const find = navigationNodes.find((node) => node.id === "navigation.findPathTo")!;
    const second = emitCtx("navigation.findPathTo");
    find.codegen(second.ctx);
    expect(second.emits.join("\n")).toContain("ctx.findPathTo(");
  });

  it("compiles FindPathTo onto the same tick", () => {
    const registry = createDefaultNodeRegistry();
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [
          {
            id: "entry",
            typeId: "flow.event.beginPlay",
            position: { x: 0, y: 0 },
            pins: registry.get("flow.event.beginPlay")!.pins({}),
            properties: {},
          },
          {
            id: "find",
            typeId: "navigation.findPathTo",
            position: { x: 80, y: 0 },
            pins: registry.get("navigation.findPathTo")!.pins({}),
            properties: {},
          },
        ],
        edges: [
          {
            id: "e1",
            sourceNodeId: "entry",
            sourcePinId: "execOut",
            targetNodeId: "find",
            targetPinId: "execIn",
          },
        ],
      },
      { assetGuid: "a", registry },
    );
    expect(compiled.source).toContain("ctx.findPathTo");
  });

  it.each([
    ["navigation.getClosestNavigablePoint", "closest", "getClosestNavigablePoint"],
    ["navigation.getRandomPointInRadius", "point", "getRandomPointInRadius"],
  ] as const)("%s reports Found and keeps the point a Vector3", (typeId, pointPin, method) => {
    const registry = createDefaultNodeRegistry();
    const node = (id: string, type: string) => ({
      id, typeId: type, position: { x: 0, y: 0 }, pins: registry.get(type)!.pins({}), properties: {},
    });
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [node("entry", "flow.event.beginPlay"), node("query", typeId), node("logFound", "debug.log"), node("logPoint", "debug.log")],
        edges: [
          { id: "e1", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "query", targetPinId: "execIn" },
          { id: "e2", sourceNodeId: "query", sourcePinId: "execOut", targetNodeId: "logFound", targetPinId: "execIn" },
          { id: "e3", sourceNodeId: "logFound", sourcePinId: "execOut", targetNodeId: "logPoint", targetPinId: "execIn" },
          { id: "e4", sourceNodeId: "query", sourcePinId: "found", targetNodeId: "logFound", targetPinId: "message" },
          { id: "e5", sourceNodeId: "query", sourcePinId: pointPin, targetNodeId: "logPoint", targetPinId: "message" },
        ],
      },
      { assetGuid: "a", registry },
    );
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void;
    const run = (result: unknown) => {
      const logs: unknown[] = [];
      onBeginPlay({
        [method]: () => result,
        formatValue: (value: unknown) => value,
        log: (_severity: string, _category: string, value: unknown) => logs.push(value),
      });
      return logs;
    };
    expect(run(null)).toEqual([false, { x: 0, y: 0, z: 0 }]);
    expect(run({ x: 1, y: 2, z: 3 })).toEqual([true, { x: 1, y: 2, z: 3 }]);
  });

  describe("Move to's two exec outputs", () => {
    const registry = createDefaultNodeRegistry();
    const node = (id: string, type: string, properties: Record<string, unknown> = {}) => ({
      id, typeId: type, position: { x: 0, y: 0 }, pins: registry.get(type)!.pins(properties), properties,
    });
    const edge = (source: string, sourcePin: string, target: string, targetPin: string) =>
      ({ id: `${source}.${sourcePin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
    /**
     * Begin Play → Move to; a log of Result on the first output, and on On Finished when `finished`. `wired` connects
     * Target to Get Owner.
     */
    function compileMove(finished: boolean, wired = false) {
      return compileGraph({
        id: "g",
        kind: "event",
        nodes: [
          node("entry", "flow.event.beginPlay"),
          node("move", "navigation.moveTo"),
          node("then", "debug.log", { category: "Then" }),
          ...(wired ? [node("owner", "actor.getOwner")] : []),
          ...(finished ? [node("done", "debug.log", { category: "Done" })] : []),
        ],
        edges: [
          edge("entry", "execOut", "move", "execIn"),
          edge("move", "execOut", "then", "execIn"),
          edge("move", "result", "then", "message"),
          ...(wired ? [edge("owner", "out", "move", "target")] : []),
          ...(finished ? [edge("move", "onFinished", "done", "execIn"), edge("move", "result", "done", "message")] : []),
        ],
      }, { assetGuid: "a", registry });
    }
    function run(compiled: ReturnType<typeof compileGraph>, owner: () => { destroyed?: boolean } | null = () => null) {
      const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
      const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => unknown;
      const logs: string[] = [];
      const moves: unknown[][] = [];
      const waiting = new Map<number, (result: string) => void>();
      const delays: Array<() => void> = [];
      const entry = onBeginPlay({
        // Target is unwired: the actor running the graph.
        self: { guid: "walker" },
        getOwner: owner,
        nullAccess: () => logs.push("null"),
        destroyedAccess: () => logs.push("destroyed"),
        moveTo: (...args: unknown[]) => 6 + moves.push(args),
        waitMoveTo: (handle: number) => ({ then: (resolve: (value: string) => void) => { waiting.set(handle, resolve); } }),
        delay: () => ({ then: (resolve: () => void) => { delays.push(resolve); } }),
        formatValue: (value: unknown) => value,
        log: (_severity: string, category: string, value: unknown) => logs.push(`${category}: ${String(value)}`),
      });
      return { logs, moves, delays, entry, finish: (result: string, move = 1) => waiting.get(6 + move)?.(result) };
    }

    it("compiles to the plain call, waiting for nothing, while On Finished is unwired", () => {
      const compiled = compileMove(false);
      expect(compiled.entryPoints.find((point) => point.event === "onBeginPlay")?.isAsync).toBe(false);
      const { logs, moves } = run(compiled);
      expect(moves.map((args) => args.length)).toEqual([2]);
      expect(logs).toEqual(["Then: None"]);
    });

    it("runs the first output at once with Result None and On Finished with the move's result when it ends", () => {
      const compiled = compileMove(true);
      expect(compiled.entryPoints.find((point) => point.event === "onBeginPlay")?.isAsync).toBe(true);
      const { logs, moves, entry, finish } = run(compiled);
      expect(moves.map((args) => args[2])).toEqual([true]);
      expect(logs).toEqual(["Then: None"]);
      let ended = false;
      (entry as PromiseLike<unknown>).then(() => { ended = true; });
      expect(ended).toBe(false);
      finish("Success");
      expect(logs).toEqual(["Then: None", "Done: Success"]);
      expect(ended).toBe(true);
    });

    it.each([true, false])("runs the first output and then On Finished when Target is None or destroyed, with On Finished wired: %s", (finished) => {
      const compiled = compileMove(finished, true);
      for (const [owner, report] of [[null, "null"], [{ destroyed: true }, "destroyed"]] as const) {
        const { logs, moves, finish } = run(compiled, () => owner);
        expect(logs).toEqual([report, "Then: None"]);
        // The move is the runtime's to refuse: it is over, and says so in the next tick.
        expect(moves.map((args) => [args[0], args[2]])).toEqual([[owner, finished ? true : undefined]]);
        finish("Aborted");
        expect(logs).toEqual([report, "Then: None", ...(finished ? ["Done: Aborted"] : [])]);
      }
      const alive = { destroyed: false };
      const { logs, moves, finish } = run(compiled, () => alive);
      expect(moves.map((args) => args[0])).toEqual([alive]);
      finish("Success");
      expect(logs).toEqual(["Then: None", ...(finished ? ["Done: Success"] : [])]);
    });

    it("reads no old Result when Target was destroyed since the node last ran", () => {
      // On Finished leads back to the node, whose Target is gone by then.
      const graph = compileGraph({
        id: "g", kind: "event",
        nodes: [
          node("entry", "flow.event.beginPlay"), node("move", "navigation.moveTo"), node("owner", "actor.getOwner"),
          node("then", "debug.log", { category: "Then" }),
        ],
        edges: [
          edge("entry", "execOut", "move", "execIn"), edge("owner", "out", "move", "target"), edge("move", "execOut", "then", "execIn"),
          edge("move", "result", "then", "message"), edge("move", "onFinished", "move", "execIn"),
        ],
      }, { assetGuid: "a", registry });
      const target = { destroyed: false };
      const { logs, moves, entry, finish } = run(graph, () => target);
      let ended = false;
      (entry as PromiseLike<unknown>).then(() => { ended = true; });
      target.destroyed = true;
      finish("Success");
      expect([logs, moves.length, ended]).toEqual([["Then: None", "destroyed", "Then: None"], 2, false]);
    });

    it("ends once On Finished has run for each of two moves of one node that were on their way at once", () => {
      // Both outputs of First lead to Second, whose first output waits for a Delay.
      const { logs, delays, entry, finish } = run(compileGraph({
        id: "g",
        kind: "event",
        nodes: [
          node("entry", "flow.event.beginPlay"), node("first", "navigation.moveTo"), node("second", "navigation.moveTo"),
          node("delay", "timers.delay"), node("done", "debug.log", { category: "Done" }),
        ],
        edges: [
          edge("entry", "execOut", "first", "execIn"), edge("first", "execOut", "second", "execIn"), edge("first", "onFinished", "second", "execIn"),
          edge("second", "execOut", "delay", "execIn"), edge("second", "onFinished", "done", "execIn"), edge("second", "result", "done", "message"),
        ],
      }, { assetGuid: "a", registry }));
      let ended = false;
      (entry as PromiseLike<unknown>).then(() => { ended = true; });
      finish("Success", 1);
      for (const resume of delays) resume();
      finish("Success", 3);
      expect([logs, ended]).toEqual([["Done: Success"], false]);
      finish("Aborted", 2);
      expect([logs, ended]).toEqual([["Done: Success", "Done: Aborted"], true]);
    });
  });

  it("Add Obstacle sends a box when Kind is unwired", () => {
    const registry = createDefaultNodeRegistry();
    const node = (id: string, type: string) => ({
      id, typeId: type, position: { x: 0, y: 0 }, pins: registry.get(type)!.pins({}), properties: {},
    });
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [node("entry", "flow.event.beginPlay"), node("add", "navigation.addObstacle")],
        edges: [{ id: "e1", sourceNodeId: "entry", sourcePinId: "execOut", targetNodeId: "add", targetPinId: "execIn" }],
      },
      { assetGuid: "a", registry },
    );
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const kinds: unknown[] = [];
    (new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => void)({
      addObstacle: (kind: unknown) => {
        kinds.push(kind);
        return "obstacle-1";
      },
    });
    expect(kinds).toEqual(["box"]);
  });
});
