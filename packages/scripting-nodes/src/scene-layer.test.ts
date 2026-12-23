import { describe, expect, it, beforeEach, afterEach } from "vitest";
import {
  clearValidationRules,
  compileGraph,
  validateGraphs,
  type GraphNode,
  type LogicGraph,
  type NodeRegistry,
} from "@haptic/scripting";
import { createDefaultNodeRegistry } from "./index";
import { registerMaterialPinDomainValidationRules } from "./material-pin-domains";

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

describe("scene-layer nodes", () => {
  beforeEach(() => {
    clearValidationRules();
    registerMaterialPinDomainValidationRules();
  });
  afterEach(() => {
    clearValidationRules();
  });

  it("waits for Create Scene Layer preparation before continuing execution", async () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "create", "scene-layer.create", { "default:asset": "hud", "default:zOrder": 3 }),
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "create",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => Promise<void>;
    let ready!: () => void;
    let finished = false;
    const operation = onBeginPlay({ createSceneLayerAsync: (guid: string, zOrder: number) => {
      expect([guid, zOrder]).toEqual(["hud", 3]);
      return new Promise(resolve => { ready = () => resolve({ guid: "hud-instance" }); });
    } }).then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    ready();
    await operation;
    expect(finished).toBe(true);
  });

  it("writes a grid cell and Fill Empty Space into the slot block, and reads them back from Get Layout Slot", async () => {
    const registry = createDefaultNodeRegistry();
    expect(registry.get("scene-layer.getLayoutSlot")!.pins({}).filter((entry) => entry.direction === "out").map((entry) => entry.name))
      .toEqual(["Horizontal Alignment", "Vertical Alignment", "Padding", "Size", "Fill Weight", "Fill Empty Space", "Row", "Column", "Row Span", "Column Span", "Slot Name"]);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "cell", "scene-layer.setSlotCell", { "default:row": 1, "default:column": 2, "default:rowSpan": 1, "default:columnSpan": 3 }),
        node(registry, "fill", "scene-layer.setSlotFillEmptySpace", { "default:fillEmptySpace": true }),
        node(registry, "name", "scene-layer.setSlotName", { "default:slotName": "Content" }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "cell", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "cell", sourcePinId: "execOut", targetNodeId: "fill", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "fill", sourcePinId: "execOut", targetNodeId: "name", targetPinId: "execIn" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => Promise<void>;
    const writes: unknown[] = [];
    const self = { guid: "self" };
    await onBeginPlay({ self, setLayoutBlock: (target: unknown, block: string, fields: unknown) => writes.push([target, block, fields]) });
    expect(writes).toEqual([
      [self, "slot", { row: 1, column: 2, rowSpan: 1, columnSpan: 3 }],
      [self, "slot", { fillEmptySpace: true }],
      [self, "slot", { slotName: "Content" }],
    ]);
  });

  it.each([
    ["scene-layer.registerPostProcess", "material", "surface", "Needs a Post-Process Material; this is a Surface Material."],
    ["scene-layer.unregisterPostProcess", "material", "surface", "Needs a Post-Process Material; this is a Surface Material."],
    ["scene.registerPostProcess", "material", "surface", "Needs a Post-Process Material; this is a Surface Material."],
    ["scene.unregisterPostProcess", "material", "surface", "Needs a Post-Process Material; this is a Surface Material."],
    ["decals.spawn", "material", "surface", "Needs a Decal Material; this is a Surface Material."],
    ["material.setMaterialInstance", "instance", "decal", "Needs a Surface Material; this is a Decal Material."],
    ["material.setMaterialInstance", "instance", "ui", "Needs a Surface Material; this is a User Interface Material."],
  ])(
    "errors when %s's %s pin holds a %s Material",
    (typeId, pinId, domain, message) => {
      const registry = createDefaultNodeRegistry();
      const graph: LogicGraph = {
        id: "g",
        kind: "event",
        nodes: [
          node(registry, "begin", "flow.event.beginPlay"),
          node(registry, "reg", typeId, {
            [`default:${pinId}`]: "held",
          }),
        ],
        edges: [
          { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
        ],
      };
      const diagnostics = validateGraphs([graph], {
        assetGuid: "a",
        materialDomains: { held: domain },
      });
      expect(diagnostics.filter((entry) => entry.code === "material.pinDomain").map((entry) => [entry.pinId, entry.message]))
        .toEqual([[pinId, message]]);
    },
  );

  it.each([
    ["decals.spawn", "material", "decal"],
    ["material.setMaterialInstance", "instance", "surface"],
  ])("accepts a %s %s pin holding a %s Material", (typeId, pinId, domain) => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "reg", typeId, { [`default:${pinId}`]: "held" }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
      ],
    };
    const diagnostics = validateGraphs([graph], { assetGuid: "a", materialDomains: { held: domain } });
    expect(diagnostics.filter((entry) => entry.code === "material.pinDomain")).toEqual([]);
  });

  it.each([
    ["scene.registerPostProcess", "registerScenePostProcess", "scene.unregisterPostProcess", "unregisterScenePostProcess"],
    // The Scene Layer nodes name no layer: every layer shares one stack.
    ["scene-layer.registerPostProcess", "registerSceneLayerPostProcess", "scene-layer.unregisterPostProcess", "unregisterSceneLayerPostProcess"],
  ] as const)("hands %s's new pass to the next node as its Material Object", (typeId, method, unregisterTypeId, unregisterMethod) => {
    const registry = createDefaultNodeRegistry();
    expect(registry.get(typeId)!.pins({}).map((entry) => entry.id)).toEqual(["execIn", "execOut", "material", "pass"]);
    expect(registry.get(unregisterTypeId)!.pins({}).map((entry) => entry.id)).toEqual(["execIn", "execOut", "material"]);
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "reg", typeId, { "default:material": "night" }),
        node(registry, "set", "material.setFloatParameter", { "default:name": "Darkness", "default:value": 0.6 }),
        node(registry, "unreg", unregisterTypeId, { "default:material": "day" }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "reg", sourcePinId: "execOut", targetNodeId: "set", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "reg", sourcePinId: "pass", targetNodeId: "set", targetPinId: "material" },
        { id: "e4", sourceNodeId: "set", sourcePinId: "execOut", targetNodeId: "unreg", targetPinId: "execIn" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => unknown;
    const pass = { guid: "pass-material" };
    const calls: unknown[][] = [];
    void onBeginPlay({
      [method]: (...args: unknown[]) => { calls.push(["register", ...args]); return pass; },
      setMaterialFloatParameter: (...args: unknown[]) => calls.push(["set", ...args]),
      [unregisterMethod]: (...args: unknown[]) => calls.push(["unregister", ...args]),
      self: { guid: "hero" },
    });
    expect(calls).toEqual([
      ["register", "night"],
      ["set", pass, "Darkness", 0.6],
      ["unregister", "day"],
    ]);
  });

  it("reads and writes an actor's and a layer's Z-Order, the actor Self while unwired", () => {
    const registry = createDefaultNodeRegistry();
    for (const typeId of ["scene-layer.getActorZOrder", "scene-layer.setActorZOrder", "scene-layer.getSceneLayerZOrder", "scene-layer.setSceneLayerZOrder"]) {
      const zOrder = registry.get(typeId)!.pins({}).find((entry) => entry.id === "zOrder")!;
      expect([zOrder.name, zOrder.type]).toEqual(["Z-Order", { kind: "int" }]);
    }
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "setActor", "scene-layer.setActorZOrder", { "default:zOrder": 99 }),
        node(registry, "owning", "scene-layer.getOwningSceneLayer"),
        node(registry, "getActor", "scene-layer.getActorZOrder"),
        node(registry, "setLayer", "scene-layer.setSceneLayerZOrder"),
        node(registry, "getLayer", "scene-layer.getSceneLayerZOrder"),
        node(registry, "setAgain", "scene-layer.setActorZOrder"),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "setActor", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "setActor", sourcePinId: "execOut", targetNodeId: "setLayer", targetPinId: "execIn" },
        { id: "e3", sourceNodeId: "owning", sourcePinId: "out", targetNodeId: "setLayer", targetPinId: "layer" },
        { id: "e4", sourceNodeId: "getActor", sourcePinId: "zOrder", targetNodeId: "setLayer", targetPinId: "zOrder" },
        { id: "e5", sourceNodeId: "setLayer", sourcePinId: "execOut", targetNodeId: "setAgain", targetPinId: "execIn" },
        { id: "e6", sourceNodeId: "owning", sourcePinId: "out", targetNodeId: "getLayer", targetPinId: "layer" },
        { id: "e7", sourceNodeId: "getLayer", sourcePinId: "zOrder", targetNodeId: "setAgain", targetPinId: "zOrder" },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry });
    const body = compiled.source.replace(/export\s+(async\s+)?function\s+/g, "$1function ");
    const onBeginPlay = new Function(`${body}\nreturn onBeginPlay;`)() as (ctx: unknown) => unknown;
    const self = { guid: "hero" }, layer = { guid: "hud" };
    const orders = new Map<object, number>([[self, 0], [layer, -2]]);
    const calls: unknown[][] = [];
    void onBeginPlay({
      self,
      getOwningSceneLayer: (actor: unknown) => actor === self ? layer : null,
      getActorZOrder: (actor: object) => orders.get(actor),
      setActorZOrder: (actor: object, order: number) => { calls.push(["actor", actor, order]); orders.set(actor, order); },
      getSceneLayerZOrder: (target: object) => orders.get(target),
      setSceneLayerZOrder: (target: object, order: number) => { calls.push(["layer", target, order]); orders.set(target, order); },
    });
    expect(calls).toEqual([["actor", self, 99], ["layer", layer, 99], ["actor", self, 99]]);
  });

  it("accepts a postProcess material on Register Scene Layer Post-processing", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "reg", "scene-layer.registerPostProcess", {
          "default:material": "bloom",
        }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
      ],
    };
    const diagnostics = validateGraphs([graph], {
      assetGuid: "a",
      materialDomains: { bloom: "postProcess" },
    });
    expect(
      diagnostics.filter((entry) => entry.code === "material.pinDomain"),
    ).toEqual([]);
  });

  it("ignores the stored Material when the pin is wired", () => {
    const registry = createDefaultNodeRegistry();
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        node(registry, "begin", "flow.event.beginPlay"),
        node(registry, "asset", "material.getMaterialAsset"),
        node(registry, "reg", "scene-layer.registerPostProcess", {
          "default:material": "bloom",
        }),
      ],
      edges: [
        { id: "e1", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "reg", targetPinId: "execIn" },
        { id: "e2", sourceNodeId: "asset", sourcePinId: "asset", targetNodeId: "reg", targetPinId: "material" },
      ],
    };
    const diagnostics = validateGraphs([graph], {
      assetGuid: "a",
      materialDomains: { bloom: "surface" },
    });
    expect(
      diagnostics.filter((entry) => entry.code === "material.pinDomain"),
    ).toEqual([]);
  });
});

it("leaves the size limits and Fill Weight a node is not given at what an element without them has", () => {
  const registry = createDefaultNodeRegistry();
  const chain = [
    node(registry, "begin", "flow.event.beginPlay"),
    node(registry, "limits", "scene-layer.setSizeLimits", { "default:maxWidth": 300 }),
    node(registry, "typed", "scene-layer.setSizeLimits", { "default:minWidth": 0, "default:maxWidth": 0, "default:minHeight": 0, "default:maxHeight": 0 }),
    node(registry, "size", "scene-layer.setSlotSize", { "default:size": "fill" }),
  ];
  const { source } = compileGraph({ id: "g", kind: "event", nodes: chain, edges: chain.slice(1).map((entry, index) => ({
    id: `x${index}`, sourceNodeId: chain[index]!.id, sourcePinId: "execOut", targetNodeId: entry.id, targetPinId: "execIn",
  })) }, { assetGuid: "a", registry });
  const written = [...source.matchAll(/setLayoutBlock\([^{]*(\{[^}]*\})/g)].map(([, fields]) => fields);
  // As Get Size Limits and Get Layout Slot read an element nothing was set on: no limit (-1) and a weight of 1.
  expect(written).toEqual([
    "{ minWidth: -1, maxWidth: 300, minHeight: -1, maxHeight: -1 }",
    "{ minWidth: 0, maxWidth: 0, minHeight: 0, maxHeight: 0 }",
    '{ size: "fill", fillWeight: 1 }',
  ]);
});

describe("scene-layer option inputs", () => {
  beforeEach(() => clearValidationRules());
  afterEach(() => clearValidationRules());

  it("warns on a typed option the node does not know and leaves known, empty and wired values alone", () => {
    const registry = createDefaultNodeRegistry();
    const chain = [
      node(registry, "begin", "flow.event.beginPlay"),
      node(registry, "visibility", "scene-layer.setVisibility", { "default:visibility": "Hidden" }),
      node(registry, "size", "scene-layer.setSlotSize", { "default:size": "Fill", "default:fillWeight": 1 }),
      node(registry, "align", "scene-layer.setSlotAlignment", { "default:horizontalAlignment": "center", "default:verticalAlignment": "middle" }),
      node(registry, "clip", "scene-layer.setClipping", { "default:clipping": "clip" }),
      node(registry, "wired", "scene-layer.setVisibility"),
    ];
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [...chain, node(registry, "read", "scene-layer.getVisibility")],
      edges: [
        ...chain.slice(1).map((entry, index) => ({
          id: `x${index}`, sourceNodeId: chain[index]!.id, sourcePinId: "execOut", targetNodeId: entry.id, targetPinId: "execIn",
        })),
        { id: "v", sourceNodeId: "read", sourcePinId: "visibility", targetNodeId: "wired", targetPinId: "visibility" },
      ],
    };
    const diagnostics = validateGraphs([graph], { assetGuid: "a" }, { registry })
      .filter((entry) => entry.code === "sceneLayer.unknown_option")
      .map((entry) => [entry.severity, entry.nodeId, entry.pinId, entry.message]);
    expect(diagnostics).toEqual([
      ["warning", "visibility", "visibility", "\"Visibility\" on Set Element Visibility is \"Hidden\", which it does not know, so the node changes nothing. Use visible, collapsed, hidden, hitTestInvisible or selfHitTestInvisible."],
      ["warning", "size", "size", "\"Size\" on Set Slot Size is \"Fill\", which it does not know, so the node changes nothing. Use auto or fill."],
      ["warning", "align", "verticalAlignment", "\"Vertical Alignment\" on Set Slot Alignment is \"middle\", which it does not know, so the node changes nothing. Use top, center, bottom or fill."],
    ]);
  });
});
