import { describe, expect, it } from "vitest";
import { compileGraph, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";

type NodeSpec = [id: string, typeId: string, properties?: Record<string, unknown>];
type EdgeSpec = [source: string, sourcePin: string, target: string, targetPin: string];

function runBeginPlay(nodes: NodeSpec[], edges: EdgeSpec[], ctx: Record<string, unknown>): void {
  const registry = createDefaultNodeRegistry();
  const graph: LogicGraph = {
    id: "g",
    kind: "event",
    nodes: [["begin", "flow.event.beginPlay"] as NodeSpec, ...nodes].map(([id, typeId, properties = {}]) => ({
      id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties,
    })),
    edges: edges.map(([sourceNodeId, sourcePinId, targetNodeId, targetPinId], index) => ({
      id: `e${index}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId,
    })),
  };
  const body = compileGraph(graph, { assetGuid: "a", registry }).source
    .replace(/export\s+(async\s+)?function\s+/g, "$1function ");
  (new Function(`${body}\nreturn onBeginPlay;`)() as (context: unknown) => void)(ctx);
}

describe("scalability nodes", () => {
  it("Set Render Scale writes one sample of Scale as the scale", () => {
    let samples = 0;
    const requests: unknown[] = [];
    runBeginPlay(
      [["roll", "math.random"], ["scale", "scalability.setRenderScale"]],
      [["begin", "execOut", "scale", "execIn"], ["roll", "out", "scale", "scale"]],
      { random: { float: () => (samples += 1) / 4 }, requestScalability: (request: unknown) => requests.push(request) },
    );
    expect(samples).toBe(1);
    expect(requests).toEqual([
      { kind: "patch", render: { quality: { resolution: { scale: 0.25 } } } },
    ]);
  });

  it.each([
    ["scalability.setAntiAliasingQuality", { "default:quality": "low" },
      { kind: "patch", render: { quality: { postprocessing: { antiAliasingQuality: "low" } } } }],
    ["scalability.setAntiAliasingMethod", { "default:method": "off" }, { kind: "patch", render: { antiAliasing: { method: "off" } } }],
    ["scalability.setOcclusionCulling", { "default:enabled": false }, { kind: "patch", render: { occlusionCulling: false } }],
    ["scalability.setPixelArtEnabled", {}, { kind: "patch", render: { pixelArt: { enabled: true } } }],
    ["scalability.setPixelArtEnabled", { "default:enabled": false }, { kind: "patch", render: { pixelArt: { enabled: false } } }],
    ["scalability.setPixelArtStyle", {}, { kind: "patch", render: { pixelArt: { style: "world" } } }],
    ["scalability.setPixelArtStyle", { "default:style": "screen" }, { kind: "patch", render: { pixelArt: { style: "screen" } } }],
    ["scalability.setPixelArtOutlines", { "default:enabled": false, "default:width": 2 },
      { kind: "patch", render: { pixelArt: { outlinesEnabled: false, outlineColor: [0.03, 0.03, 0.03], outlineWidth: 2 } } }],
  ] as const)("%s requests its setting where the session keeps it", (typeId, properties, expected) => {
    const requests: unknown[] = [];
    runBeginPlay([["set", typeId, properties]], [["begin", "execOut", "set", "execIn"]],
      { requestScalability: (request: unknown) => requests.push(request) });
    expect(requests).toEqual([expected]);
  });

  it("Set Anti-Aliasing Quality and Method default to the highest quality and MSAA", () => {
    const registry = createDefaultNodeRegistry();
    const defaultOf = (typeId: string, pin: string) => registry.get(typeId)!.pins({}).find((entry) => entry.id === pin)?.defaultValue;
    expect(defaultOf("scalability.setAntiAliasingQuality", "quality")).toBe("high");
    expect(defaultOf("scalability.setAntiAliasingMethod", "method")).toBe("msaa");
    expect(registry.get("scalability.setAntiAliasing")).toBeUndefined();
  });

  it.each([
    ["scalability.setVignetteColor", (request: { render: { effects: { vignette: { color: unknown } } } }) => request.render.effects.vignette.color],
    ["scalability.setCelOutlines", (request: { render: { cel: { outlineColor: unknown } } }) => request.render.cel.outlineColor],
    ["scalability.setPixelArtOutlines", (request: { render: { pixelArt: { outlineColor: unknown } } }) => request.render.pixelArt.outlineColor],
  ] as const)("%s sends the RGB of one read of a changing Color", (typeId, colorOf) => {
    let samples = 0;
    const requests: unknown[] = [];
    runBeginPlay(
      [...(["r", "g", "b", "a"] as const).map((channel): NodeSpec => [`r${channel}`, "math.random"]),
        ["make", "struct.makeColor"], ["set", typeId]],
      [["begin", "execOut", "set", "execIn"], ["make", "out", "set", "color"],
        ...(["r", "g", "b", "a"] as const).map((channel): EdgeSpec => [`r${channel}`, "out", "make", channel])],
      { random: { float: () => (samples += 1) }, requestScalability: (request: unknown) => requests.push(request) },
    );
    expect(samples).toBe(4);
    expect(requests.map((request) => colorOf(request as never))).toEqual([[1, 2, 3]]);
  });

  it("Get Effective Scalability reads one snapshot for every output a statement uses", () => {
    let reads = 0;
    const logs: unknown[] = [];
    runBeginPlay(
      [["get", "scalability.getEffective"], ["same", "color.nearlyEqual"], ["log", "debug.log"], ["logReady", "debug.log"]],
      [["begin", "execOut", "log", "execIn"], ["log", "execOut", "logReady", "execIn"],
        ["get", "vignetteColor", "same", "a"], ["get", "outlineColor", "same", "b"],
        ["same", "out", "log", "message"], ["get", "ready", "logReady", "message"]],
      {
        getScalability: () => {
          reads += 1;
          return { requested: { render: {} }, effective: { render: { effects: { vignette: { color: [1, 0, 0] } }, cel: { outlineColor: [0.03, 0.03, 0.03] } } } };
        },
        formatValue: (value: unknown) => value,
        log: (_severity: string, _category: string, value: unknown) => logs.push(value),
      },
    );
    expect({ reads, logs }).toEqual({ reads: 2, logs: [false, true] });
  });
});
