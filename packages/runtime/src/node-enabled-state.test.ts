import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { createActor } from "@haptic/core";
import type { GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { ScriptHost } from "./script-host";
import { compileClassScript, graphNode, startGraphScenario, wire } from "./testing/graph-scenario";

const registry = createDefaultNodeRegistry();

const prints = (commands: readonly CommandMessage[]) =>
  commands.flatMap((command) => (command.type === "print" ? [command.message] : []));

/**
 * Hero: Begin Play → Print String "begin: <To Upper of 'quiet'>", and `tick` → Print String "tick".
 * `toUpper` and `tick` carry the given properties.
 */
function heroScript(tick: Record<string, unknown>, toUpper: Record<string, unknown> = {}, wireTick = true) {
  const nodes: GraphNode[] = [
    graphNode(registry, "begin", "flow.event.beginPlay"),
    graphNode(registry, "text", "literal.makeString", { "default:in": "quiet" }),
    graphNode(registry, "upper", "string.toUpper", toUpper),
    graphNode(registry, "beginPrint", "debug.printString"),
    graphNode(registry, "tick", "flow.event.tick", tick),
    graphNode(registry, "tickPrint", "debug.printString", { "default:inString": "tick" }),
  ];
  return compileClassScript({
    registry,
    classId: "Hero",
    graph: {
      id: "event-graph",
      kind: "event",
      nodes,
      edges: [
        wire("begin", "execOut", "beginPrint", "execIn"),
        wire("text", "out", "upper", "in"),
        wire("upper", "out", "beginPrint", "inString"),
        ...(wireTick ? [wire("tick", "execOut", "tickPrint", "execIn")] : []),
      ],
    },
  });
}

async function playPrints(script: ReturnType<typeof heroScript>): Promise<string[]> {
  const scenario = await startGraphScenario({
    scripts: [script],
    actors: [createActor("hero-1", "Hero", { classId: "Hero" })],
  });
  try {
    await scenario.tick(3);
    expect(scenario.diagnostics()).toEqual([]);
    return prints(scenario.commands);
  } finally {
    scenario.stop();
  }
}

async function ticks(script: ReturnType<typeof heroScript>): Promise<boolean> {
  const host = new ScriptHost({
    log: () => {},
    print: () => {},
    destroyActor: () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }),
    delay: async () => {},
    reportError: () => {},
  });
  await host.load(script);
  return host.classTicks("Hero");
}

describe("node enabled state in Play", () => {
  it("runs an enabled Event Tick every frame beside Begin Play", async () => {
    expect(await playPrints(heroScript({}))).toEqual(["QUIET", "tick", "tick", "tick"]);
    expect(await ticks(heroScript({}))).toBe(true);
  });

  it("never runs a disabled Event Tick, and its Class needs no tick, while Begin Play still runs", async () => {
    const script = heroScript({ enabledState: "disabled" });
    expect(await playPrints(script)).toEqual(["QUIET"]);
    expect(await ticks(script)).toBe(false);
  });

  it("never ticks an auto-disabled Event Tick that nothing is wired to", async () => {
    const script = heroScript({ autoDisabled: true }, {}, false);
    expect(script.entryPoints.map((entry) => entry.event)).toEqual(["onBeginPlay"]);
    expect(await ticks(script)).toBe(false);
    // A wire makes it an ordinary event, even with the mark left behind.
    expect(await playPrints(heroScript({ autoDisabled: true }))).toEqual(["QUIET", "tick", "tick", "tick"]);
  });

  it("skips a disabled node in a running chain and passes its input through to the reader", async () => {
    expect(await playPrints(heroScript({ enabledState: "disabled" }, { enabledState: "disabled" }))).toEqual(["quiet"]);
  });
});
