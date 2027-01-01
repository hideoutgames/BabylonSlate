import { describe, expect, it } from "vitest";
import {
  compileGraph,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
  validateGraphs,
} from "@haptic/scripting";
import { audioNodes, createDefaultNodeRegistry } from "./index";

function node(
  registry: NodeRegistry,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return {
    id,
    typeId,
    position: { x: 0, y: 0 },
    pins: def.pins(properties),
    properties,
  };
}

describe("audio nodes", () => {
  it("compiled Play Sound Attached passes its asset, what it is attached to, and volume", () => {
    expect(audioNodes.map((n) => n.id)).toContain("audio.playAttached");
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "play", "audio.playAttached", { "default:asset": "jump.wav", "default:volume": 0.5 }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "play",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    expect(compiled.source).toContain("ctx.playSoundAttached");
    const body = compiled.source.replace(
      /export\s+(async\s+)?function\s+/g,
      "$1function ",
    );
    const mod = new Function(`${body}\nreturn { onBeginPlay };`)() as {
      onBeginPlay: (ctx: unknown) => void;
    };
    const plays: Array<[string, number]> = [];
    mod.onBeginPlay({
      playSoundAttached: (asset: string, _to: unknown, _bone: unknown, _at: unknown, _turn: unknown, _type: unknown, _stop: unknown, volume: number) => {
        plays.push([asset, volume]);
      },
    });
    expect(plays).toEqual([["jump.wav", 0.5]]);
  });

  it("is an error in Play Sound at Location whose Location is neither wired nor set, and not one whose Location is the origin as typed", () => {
    const registry = createDefaultNodeRegistry();
    const problems = (properties: Record<string, unknown>, wired = false) => validateGraphs([{
      id: "g", kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay"), node(registry, "play", "audio.playAtLocation", { "default:asset": "shot", ...properties }), node(registry, "where", "transform.getLocation")],
      edges: [{ id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "play", targetPinId: "execIn" },
        ...(wired ? [{ id: "e2", sourceNodeId: "where", sourcePinId: "location", targetNodeId: "play", targetPinId: "location" }] : [])],
    }], { assetGuid: "a" }, { registry }).filter((entry) => entry.nodeId === "play").map((entry) => [entry.severity, entry.message]);
    expect(problems({})).toEqual([["error", "\"Location\" on Play Sound at Location is not set, so the node cannot play anywhere. Type a value, or wire one into it."]]);
    expect([problems({ "default:location": { x: 0, y: 0, z: 0 } }), problems({}, true)]).toEqual([[], []]);
  });

  it("compiles Play Sound 2D into a play with no place", () => {
    const registry = createDefaultNodeRegistry();
    const def = registry.get("audio.play2D")!;
    expect([def.title, def.pins({}).map((pin) => `${pin.direction} ${pin.name}`)]).toEqual(["Play Sound 2D",
      ["in exec", "out then", "in Sound", "in Volume", "in Pitch Multiplier", "out Handle"]]);
    const compiled = compileGraph({
      id: "g", kind: "event",
      nodes: [node(registry, "begin", "flow.event.beginPlay"), node(registry, "play", "audio.play2D", { "default:asset": "click", "default:volume": 7, "default:pitch": 2 })],
      edges: [{ id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "play", targetPinId: "execIn" }],
    }, { assetGuid: "a", registry });
    const mod = new Function(`${compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ")}\nreturn { onBeginPlay };`)() as { onBeginPlay(ctx: unknown): void };
    const plays: unknown[][] = [];
    mod.onBeginPlay({ playSound2D: (...args: unknown[]) => { plays.push(args); } });
    // As the other play nodes, a volume is held to 0..1.
    expect(plays).toEqual([["click", 1, 2]]);
  });

  it("Play Sound Attached uses an Audio assetRef pin and defaults volume to 1", () => {
    const registry = createDefaultNodeRegistry();
    const def = registry.get("audio.playAttached");
    expect(def).toBeTruthy();
    const assetPin = def!.pins({}).find((pin) => pin.id === "asset");
    expect(assetPin?.type).toEqual({ kind: "assetRef", assetType: "Audio" });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "play", "audio.playAttached", { "default:asset": "audio-1" }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "play",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(
      /export\s+(async\s+)?function\s+/g,
      "$1function ",
    );
    const mod = new Function(`${body}\nreturn { onBeginPlay };`)() as {
      onBeginPlay: (ctx: unknown) => void;
    };
    const plays: Array<[string, number]> = [];
    mod.onBeginPlay({
      playSoundAttached: (asset: string, _to: unknown, _bone: unknown, _at: unknown, _turn: unknown, _type: unknown, _stop: unknown, volume: number) => {
        plays.push([asset, volume]);
      },
    });
    expect(plays).toEqual([["audio-1", 1]]);
  });

  it("compiled Set Channel Volume and Set Global Volume clamp 0..1", () => {
    expect(audioNodes.map((n) => n.id)).toEqual(
      expect.arrayContaining([
        "audio.playAttached",
        "audio.setChannelVolume",
        "audio.setGlobalVolume",
      ]),
    );
    const registry = createDefaultNodeRegistry();
    const channelPin = registry
      .get("audio.setChannelVolume")
      ?.pins({})
      .find((pin) => pin.id === "channel");
    expect(channelPin?.type).toEqual({
      kind: "assetRef",
      assetType: "AudioChannel",
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "channel", "audio.setChannelVolume", {
          "default:channel": "ch-1",
          "default:volume": 2,
        }),
        node(registry, "global", "audio.setGlobalVolume", {
          "default:volume": -0.5,
        }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "channel",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "channel",
          sourcePinId: "execOut",
          targetNodeId: "global",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(
      /export\s+(async\s+)?function\s+/g,
      "$1function ",
    );
    const mod = new Function(`${body}\nreturn { onBeginPlay };`)() as {
      onBeginPlay: (ctx: unknown) => void;
    };
    const channels: Array<[string, number]> = [];
    const globals: number[] = [];
    mod.onBeginPlay({
      setChannelVolume: (channel: string, volume: number) => {
        channels.push([channel, volume]);
      },
      setGlobalVolume: (volume: number) => {
        globals.push(volume);
      },
    });
    expect(channels).toEqual([["ch-1", 1]]);
    expect(globals).toEqual([0]);
  });
});
