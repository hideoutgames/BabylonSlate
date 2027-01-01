import { describe, expect, it } from "vitest";
import { compileGraph } from "./compile";
import type { LogicGraph } from "./ir";
import { NodeRegistry, pin } from "./node-registry";
import {
  EXEC,
  FLOAT,
  COLOR,
  assetRef,
  classRef,
  objectRef,
  BOXED_WILDCARD,
} from "./types";

function registry(): NodeRegistry {
  const nodes = new NodeRegistry();
  nodes.register({
    id: "flow.event.beginPlay",
    title: "Event Begin Play",
    category: "flow",
    pins: () => [pin("execOut", "then", "out", EXEC)],
    codegen: () => {},
  });
  nodes.register({
    id: "actor.destroy",
    title: "Destroy Actor",
    category: "actor",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("target", "target", "in", objectRef("Actor")),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.destroyActor(${ctx.input("target")});`);
    },
  });
  nodes.register({
    id: "actor.spawn",
    title: "Spawn Actor",
    category: "actor",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("classId", "classId", "in", classRef("Actor")),
      pin("out", "out", "out", objectRef("Actor")),
    ],
    codegen: (ctx) => {
      const out = ctx.output("out");
      ctx.emit(`${out} = ctx.spawnActor(${ctx.input("classId")});`);
    },
  });
  nodes.register({
    id: "debug.print",
    title: "Print",
    category: "debug",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("value", "value", "in", BOXED_WILDCARD),
    ],
    codegen: (ctx) => {
      ctx.emit(`ctx.print(${ctx.input("value")});`);
    },
  });
  return nodes;
}

describe("compile pinExpr defaults", () => {
  it("ignores an illegal objectRef stored default and emits null", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "destroy",
          typeId: "actor.destroy",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("target", "target", "in", objectRef("Actor")),
          ],
          properties: { "default:target": "Hero" },
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "destroy",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry: registry() });
    expect(compiled.source).toContain("ctx.destroyActor(null)");
    expect(compiled.source).not.toContain('"Hero"');
  });

  it("compiles a classRef Spawn Actor default to a class id string", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "spawn",
          typeId: "actor.spawn",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("classId", "classId", "in", classRef("Actor")),
            pin("out", "out", "out", objectRef("Actor")),
          ],
          properties: { "default:classId": "Pawn" },
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "spawn",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry: registry() });
    expect(compiled.source).toContain('ctx.spawnActor("Pawn")');
  });

  it("compiles an assetRef default to a guid string", () => {
    const nodes = registry();
    nodes.register({
      id: "audio.playAttached",
      title: "Play Sound Attached",
      category: "audio",
      pins: () => [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("asset", "asset", "in", assetRef("Audio")),
      ],
      codegen: (ctx) => {
        ctx.emit(`ctx.playSoundAttached(${ctx.input("asset")});`);
      },
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "play",
          typeId: "audio.playAttached",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("asset", "asset", "in", assetRef("Audio")),
          ],
          properties: { "default:asset": "audio-1" },
        },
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
    const compiled = compileGraph(graph, { assetGuid: "a", registry: nodes });
    expect(compiled.source).toContain('ctx.playSoundAttached("audio-1")');
  });

  it("still compiles a stored boxedWildcard Print value", () => {
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "print",
          typeId: "debug.print",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("value", "value", "in", BOXED_WILDCARD),
          ],
          properties: { "default:value": "jumped" },
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "print",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry: registry() });
    expect(compiled.source).toContain('ctx.print("jumped")');
    expect(compiled.source).not.toContain('tag: "null"');
  });

  it("compiles a wire from a missing node as the input's type default", () => {
    const nodes = registry();
    const compiled = compileGraph(
      {
        id: "g",
        kind: "event",
        nodes: [
          { id: "begin", typeId: "flow.event.beginPlay", position: { x: 0, y: 0 }, pins: [pin("execOut", "then", "out", EXEC)], properties: {} },
          { id: "spawn", typeId: "actor.spawn", position: { x: 200, y: 0 }, pins: nodes.get("actor.spawn")!.pins({}), properties: {} },
        ],
        edges: [
          { id: "exec", sourceNodeId: "begin", sourcePinId: "execOut", targetNodeId: "spawn", targetPinId: "execIn" },
          { id: "dangling", sourceNodeId: "deleted", sourcePinId: "out", targetNodeId: "spawn", targetPinId: "classId" },
        ],
      },
      { assetGuid: "a", registry: nodes },
    );
    // An empty Class is no Class, never the pin type's base Class.
    expect(compiled.source).toContain('ctx.spawnActor("")');
  });

  it("uses catalog pin defaultValue when the serialized pin has none", () => {
    const nodes = registry();
    nodes.register({
      id: "debug.announce",
      title: "Announce",
      category: "debug",
      pins: () => [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("duration", "Duration", "in", FLOAT, "data", true, 2),
        pin("color", "Color", "in", COLOR, "data", true, {
          x: 1,
          y: 1,
          z: 1,
          w: 1,
        }),
      ],
      codegen: (ctx) => {
        ctx.emit(
          `ctx.print("x", "", ${ctx.input("duration")}, ${ctx.input("color")});`,
        );
      },
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "announce",
          typeId: "debug.announce",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("duration", "Duration", "in", FLOAT, "data", true),
            pin("color", "Color", "in", COLOR, "data", true),
          ],
          properties: {},
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "announce",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry: nodes });
    expect(compiled.source).toContain('Object.freeze({"x":1,"y":1,"z":1,"w":1})');
    expect(compiled.source).toMatch(/ctx\.print\("x", "", 2, __c_/);
    expect(compiled.source).not.toContain("ctx.print(\"x\", \"\", 0,");
  });

  it("prefers a stored pin default over the catalog defaultValue", () => {
    const nodes = registry();
    nodes.register({
      id: "debug.announce",
      title: "Announce",
      category: "debug",
      pins: () => [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("duration", "Duration", "in", FLOAT, "data", true, 2),
      ],
      codegen: (ctx) => {
        ctx.emit(`ctx.wait(${ctx.input("duration")});`);
      },
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "announce",
          typeId: "debug.announce",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("duration", "Duration", "in", FLOAT, "data", true),
          ],
          properties: { "default:duration": 5 },
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "announce",
          targetPinId: "execIn",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry: nodes });
    expect(compiled.source).toContain("ctx.wait(5)");
  });

  it("keys impure output temps by pin id when the display name is Title Case", () => {
    const nodes = new NodeRegistry();
    nodes.register({
      id: "flow.event.beginPlay",
      title: "Event Begin Play",
      category: "flow",
      pins: () => [pin("execOut", "then", "out", EXEC)],
      codegen: () => {},
    });
    nodes.register({
      id: "container.append",
      title: "Append",
      category: "array",
      pins: () => [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("out", "Out", "out", BOXED_WILDCARD),
      ],
      codegen: (ctx) => {
        const out = ctx.output("out");
        ctx.emit(`${out} = ["ok"];`);
      },
    });
    nodes.register({
      id: "debug.print",
      title: "Print",
      category: "debug",
      pins: () => [
        pin("execIn", "exec", "in", EXEC),
        pin("execOut", "then", "out", EXEC),
        pin("value", "Value", "in", BOXED_WILDCARD),
      ],
      codegen: (ctx) => {
        ctx.emit(`ctx.print(${ctx.input("value")});`);
      },
    });
    const graph: LogicGraph = {
      id: "g",
      kind: "event",
      nodes: [
        {
          id: "begin",
          typeId: "flow.event.beginPlay",
          position: { x: 0, y: 0 },
          pins: [pin("execOut", "then", "out", EXEC)],
          properties: {},
        },
        {
          id: "append",
          typeId: "container.append",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("out", "Out", "out", BOXED_WILDCARD),
          ],
          properties: {},
        },
        {
          id: "print",
          typeId: "debug.print",
          position: { x: 0, y: 0 },
          pins: [
            pin("execIn", "exec", "in", EXEC),
            pin("execOut", "then", "out", EXEC),
            pin("value", "Value", "in", BOXED_WILDCARD),
          ],
          properties: {},
        },
      ],
      edges: [
        {
          id: "e1",
          sourceNodeId: "begin",
          sourcePinId: "execOut",
          targetNodeId: "append",
          targetPinId: "execIn",
        },
        {
          id: "e2",
          sourceNodeId: "append",
          sourcePinId: "execOut",
          targetNodeId: "print",
          targetPinId: "execIn",
        },
        {
          id: "e3",
          sourceNodeId: "append",
          sourcePinId: "out",
          targetNodeId: "print",
          targetPinId: "value",
        },
      ],
    };
    const compiled = compileGraph(graph, { assetGuid: "a", registry: nodes });
    expect(compiled.source).toContain("let _n_append_out");
    expect(compiled.source).toContain("_n_append_out = [\"ok\"];");
    expect(compiled.source).toContain("ctx.print(_n_append_out)");
    expect(compiled.source).not.toContain("_n_append_Out");
  });
});
