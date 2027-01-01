import { describe, expect, it } from "vitest";
import { createActor } from "@haptic/core";
import { ENGINE_TIMER_HANDLE_STRUCT_ID, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();
const handleVariable = { variableName: "Timer", typeId: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID, implicitSelf: true };

/** Begin Play sets a looping Ping timer and keeps its handle in Timer; Ping logs, then optionally clears it through Timer. */
function timerGraph(clearOnFirst: boolean): LogicGraph {
  const nodes: GraphNode[] = [
    graphNode(registry, "begin", "flow.event.beginPlay"),
    graphNode(registry, "set", "timers.setTimerByEvent", { "default:time": 0.5, "default:looping": true }),
    graphNode(registry, "keep", "variables.set", handleVariable),
    graphNode(registry, "ping", "flow.event.custom", { name: "Ping", pins: [] }),
    graphNode(registry, "log", "debug.log", { category: "Ping", "default:message": "ping" }),
    graphNode(registry, "timer", "variables.get", handleVariable),
    graphNode(registry, "clear", "timers.clearAndInvalidateTimer"),
  ];
  const edges = [
    wire("begin", "execOut", "set", "execIn"), wire("ping", "OutputDelegate", "set", "event"),
    wire("set", "execOut", "keep", "execIn"), wire("set", "handle", "keep", "value"),
    wire("ping", "execOut", "log", "execIn"), wire("timer", "value", "clear", "handle"),
    ...(clearOnFirst ? [wire("log", "execOut", "clear", "execIn")] : []),
  ];
  return { id: "event-graph", kind: "event", nodes, edges };
}

async function play(clearOnFirst: boolean, ticks: number) {
  const scenario = await startGraphScenario({
    scripts: [compileClassScript({ registry, classId: "Clock", graph: timerGraph(clearOnFirst),
      variables: [{ name: "Timer", type: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID, defaultValue: { Id: 0 } }] })],
    actors: [createActor("clock", "Clock", { classId: "Clock" })],
    dt: 0.25,
  });
  await scenario.tick(ticks);
  const clock = scenario.runtime.getWorld().getActors()[0]!;
  scenario.stop();
  return { pings: scenario.logs("Ping").length, handle: clock.getVariable("$Timer"), diagnostics: scenario.diagnostics() };
}

describe("Timer nodes", () => {
  it("run an event every interval of game time through Set Timer by Event", async () => {
    const result = await play(false, 8);
    expect(result.diagnostics).toEqual([]);
    expect(result.pings).toBe(4);
    expect(result.handle).toEqual({ Id: expect.any(Number) });
    expect((result.handle as { Id: number }).Id).toBeGreaterThan(0);
  });

  it("log an error and set no timer when Set Timer by Event has no Event", async () => {
    const graph: LogicGraph = {
      id: "event-graph", kind: "event",
      nodes: [
        graphNode(registry, "begin", "flow.event.beginPlay"),
        graphNode(registry, "set", "timers.setTimerByEvent", { "default:time": 0.5 }),
        graphNode(registry, "keep", "variables.set", handleVariable),
      ],
      edges: [wire("begin", "execOut", "set", "execIn"), wire("set", "execOut", "keep", "execIn"), wire("set", "handle", "keep", "value")],
    };
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Clock", graph,
        variables: [{ name: "Timer", type: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID, defaultValue: { Id: 7 } }] })],
      actors: [createActor("clock", "Clock", { classId: "Clock" })],
      dt: 0.25,
    });
    await scenario.tick(1);
    const clock = scenario.runtime.getWorld().getActors()[0]!;
    scenario.stop();

    expect(scenario.logs("Script")).toEqual(["Clock: \"Event\" on Set Timer by Event is empty, so the node did nothing. Connect an object that exists, or check it with Is Valid first."]);
    // The nodes after it still run, with a handle that names no timer.
    expect((clock.getVariable("$Timer") as { Id?: number }).Id ?? 0).toBe(0);
  });

  it("end with the actor their event destroys, also when the frame still owes a short looping timer more runs", async () => {
    const nodes: GraphNode[] = [
      graphNode(registry, "begin", "flow.event.beginPlay"),
      graphNode(registry, "set", "timers.setTimerByEvent", { "default:time": 0.05, "default:looping": true }),
      graphNode(registry, "ping", "flow.event.custom", { name: "Ping", pins: [] }),
      graphNode(registry, "log", "debug.log", { category: "Ping", "default:message": "ping" }),
      graphNode(registry, "destroy", "actor.destroy"),
    ];
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Bullet", graph: { id: "event-graph", kind: "event", nodes, edges: [
        wire("begin", "execOut", "set", "execIn"), wire("ping", "OutputDelegate", "set", "event"),
        wire("ping", "execOut", "log", "execIn"), wire("log", "execOut", "destroy", "execIn"),
      ] } })],
      actors: [createActor("bullet", "Bullet", { classId: "Bullet" })],
      dt: 0.25,
    });
    await scenario.tick(2);
    scenario.stop();
    expect(scenario.logs("Ping")).toEqual(["ping"]);
  });

  it("stop for good and empty the handle variable with Clear and Invalidate Timer by Handle", async () => {
    const result = await play(true, 8);
    expect(result.diagnostics).toEqual([]);
    expect(result.pings).toBe(1);
    expect(result.handle).toEqual({ Id: 0 });
  });

  it("read a timer through its pause and after it ended, and stop its count with Pause and Unpause Timer by Handle", async () => {
    const reads = [["timerExists", "exists"], ["isTimerActive", "active"], ["isTimerPaused", "paused"], ["timerRemaining", "seconds"], ["timerElapsed", "seconds"]] as const;
    const nodes: GraphNode[] = [
      graphNode(registry, "begin", "flow.event.beginPlay"),
      graphNode(registry, "set", "timers.setTimerByEvent", { "default:time": 0.5, "default:firstDelay": 0.25 }),
      graphNode(registry, "keep", "variables.set", handleVariable),
      graphNode(registry, "ping", "flow.event.custom", { name: "Ping", pins: [] }),
      graphNode(registry, "log", "debug.log", { category: "Read", "default:message": "ping" }),
      graphNode(registry, "timer", "variables.get", handleVariable),
      graphNode(registry, "tick", "flow.event.tick"),
      ...reads.flatMap(([method]) => [graphNode(registry, method, `timers.${method}`), graphNode(registry, `log-${method}`, "debug.log", { category: "Read" })]),
      graphNode(registry, "frame", "time.getCurrentFrameCount"),
      graphNode(registry, "at", "flow.switchInt", { cases: [1, 3] }),
      graphNode(registry, "pause", "timers.pauseTimer"),
      graphNode(registry, "unpause", "timers.unpauseTimer"),
    ];
    const edges = [
      wire("begin", "execOut", "set", "execIn"), wire("ping", "OutputDelegate", "set", "event"), wire("ping", "execOut", "log", "execIn"),
      wire("set", "execOut", "keep", "execIn"), wire("set", "handle", "keep", "value"),
      ...reads.flatMap(([method, out], index) => [
        wire("timer", "value", method, "handle"), wire(method, out, `log-${method}`, "message"),
        wire(index === 0 ? "tick" : `log-${reads[index - 1]![0]}`, "execOut", `log-${method}`, "execIn"),
      ]),
      wire("log-timerElapsed", "execOut", "at", "execIn"), wire("frame", "frameCount", "at", "value"),
      wire("at", "case:1", "pause", "execIn"), wire("at", "case:3", "unpause", "execIn"),
      wire("timer", "value", "pause", "handle"), wire("timer", "value", "unpause", "handle"),
    ];
    const scenario = await startGraphScenario({
      scripts: [compileClassScript({ registry, classId: "Clock", graph: { id: "event-graph", kind: "event", nodes, edges },
        variables: [{ name: "Timer", type: "struct", typeClassId: ENGINE_TIMER_HANDLE_STRUCT_ID, defaultValue: { Id: 0 } }] })],
      actors: [createActor("clock", "Clock", { classId: "Clock" })],
      dt: 0.25,
    });
    const rows: string[] = [];
    for (let frame = 0; frame < 6; frame++) {
      const before = scenario.logs("Read").length;
      await scenario.tick();
      rows.push(scenario.logs("Read").slice(before).join(" "));
    }
    scenario.stop();
    // Exists, active, paused, remaining, elapsed. Paused in the second frame, on again in the fourth.
    expect(rows).toEqual([
      "true true false 0.75 0", "true true false 0.5 0.25", "true false true 0.5 0.25", "true false true 0.5 0.25",
      "true true false 0.25 0.5 ping", "false false false -1 -1",
    ]);
    expect(scenario.diagnostics()).toEqual([]);
  });
});
