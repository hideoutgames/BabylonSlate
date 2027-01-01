import { describe, expect, it } from "vitest";
import { NodeRegistry, pin } from "./node-registry";
import { EXEC, FLOAT } from "./types";
import {
  collectLatentFunctions,
  isLatentFunctionKey,
  latentFunctionKey,
  latentSourcesFromSerializedGraph,
} from "./latent-functions";
import type { SerializedGraph } from "@haptic/core";

function registryWithLatentCatalog(): NodeRegistry {
  const registry = new NodeRegistry();
  registry.register({
    id: "timers.delay",
    title: "Delay",
    category: "timers",
    latent: true,
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
      pin("duration", "duration", "in", FLOAT),
    ],
    codegen: () => {},
  });
  registry.register({
    id: "debug.executeScript",
    title: "Execute Script",
    category: "debug",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: () => {},
  });
  registry.register({
    id: "functions.call",
    title: "Call",
    category: "functions",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: () => {},
  });
  registry.register({
    id: "debug.log",
    title: "Log",
    category: "debug",
    pins: () => [
      pin("execIn", "exec", "in", EXEC),
      pin("execOut", "then", "out", EXEC),
    ],
    codegen: () => {},
  });
  return registry;
}

describe("collectLatentFunctions", () => {
  it("marks a Function that contains Delay", () => {
    const registry = registryWithLatentCatalog();
    const latent = collectLatentFunctions(
      [
        {
          classId: "Hero",
          functionName: "Wait",
          nodes: [{ typeId: "timers.delay", properties: {} }],
        },
      ],
      registry,
    );
    expect(latent.has(latentFunctionKey("Hero", "Wait"))).toBe(true);
    expect(isLatentFunctionKey("Hero", "Wait", latent)).toBe(true);
  });

  it("does not mark a Function with only immediate nodes", () => {
    const registry = registryWithLatentCatalog();
    const latent = collectLatentFunctions(
      [
        {
          classId: "Hero",
          functionName: "Jump",
          nodes: [{ typeId: "debug.log", properties: {} }],
        },
      ],
      registry,
    );
    expect(latent.size).toBe(0);
    expect(isLatentFunctionKey("Hero", "Jump", latent)).toBe(false);
  });

  it("marks a Function that contains async ExecuteScript", () => {
    const registry = registryWithLatentCatalog();
    const latent = collectLatentFunctions(
      [
        {
          classId: "Hero",
          functionName: "Fetch",
          nodes: [
            {
              typeId: "debug.executeScript",
              properties: { async: true },
            },
          ],
        },
      ],
      registry,
    );
    expect(isLatentFunctionKey("Hero", "Fetch", latent)).toBe(true);
  });

  it("does not mark ExecuteScript without async", () => {
    const registry = registryWithLatentCatalog();
    const latent = collectLatentFunctions(
      [
        {
          classId: "Hero",
          functionName: "Compute",
          nodes: [
            {
              typeId: "debug.executeScript",
              properties: { async: false, body: "x = 1;" },
            },
          ],
        },
      ],
      registry,
    );
    expect(isLatentFunctionKey("Hero", "Compute", latent)).toBe(false);
  });

  it("propagates latency through nested Call Function", () => {
    const registry = registryWithLatentCatalog();
    const latent = collectLatentFunctions(
      [
        {
          classId: "Hero",
          functionName: "Wait",
          nodes: [{ typeId: "timers.delay", properties: {} }],
        },
        {
          classId: "Hero",
          functionName: "WaitThenJump",
          nodes: [
            {
              typeId: "functions.call",
              properties: { classId: "Hero", functionName: "Wait" },
            },
          ],
        },
      ],
      registry,
    );
    expect(isLatentFunctionKey("Hero", "Wait", latent)).toBe(true);
    expect(isLatentFunctionKey("Hero", "WaitThenJump", latent)).toBe(true);
  });

  it("walks parentClassId when the Call names a child class", () => {
    const registry = registryWithLatentCatalog();
    const latent = collectLatentFunctions(
      [
        {
          classId: "Actor",
          functionName: "Wait",
          nodes: [{ typeId: "timers.delay", properties: {} }],
        },
      ],
      registry,
      (classId) => (classId === "Hero" ? "Actor" : null),
    );
    expect(isLatentFunctionKey("Hero", "Wait", latent, (id) =>
      id === "Hero" ? "Actor" : null,
    )).toBe(true);
  });

  it("awaits a Call naming an ancestor when a subclass override is latent", () => {
    const registry = registryWithLatentCatalog();
    const parentOf = (classId: string) => (classId === "Hero" ? "Actor" : null);
    const latent = collectLatentFunctions(
      [
        { classId: "Actor", functionName: "Wait", nodes: [{ typeId: "debug.log", properties: {} }] },
        { classId: "Hero", functionName: "Wait", nodes: [{ typeId: "timers.delay", properties: {} }] },
      ],
      registry,
      parentOf,
    );
    expect(isLatentFunctionKey("Actor", "Wait", latent, parentOf)).toBe(true);
    expect(isLatentFunctionKey("Actor", "Jump", latent, parentOf)).toBe(false);
    expect(isLatentFunctionKey("Villain", "Wait", latent, (id) => (id === "Villain" ? "Actor" : null))).toBe(false);
  });

  it("propagates latency through Calls only to classes in an owner's lineage", () => {
    const registry = registryWithLatentCatalog();
    const call = (classId: string) => [
      { typeId: "functions.call", properties: { classId, functionName: "Wait" } },
    ];
    const delay = [{ typeId: "timers.delay", properties: {} }];
    const latent = collectLatentFunctions(
      [
        // Callers precede the latent owners, so they resolve on a later pass.
        { classId: "Hero", functionName: "Run", nodes: call("Hero") },
        { classId: "Rock", functionName: "Idle", nodes: call("Rock") },
        { classId: "Villain", functionName: "Wait", nodes: delay },
        { classId: "Actor", functionName: "Wait", nodes: delay },
      ],
      registry,
      (classId) => (classId === "Hero" ? "Actor" : null),
    );
    expect([...latent].sort()).toEqual(["Actor:Wait", "Hero:Run", "Villain:Wait"]);
  });

  it("uses the same ident as Call codegen for odd function names", () => {
    expect(latentFunctionKey("Hero", "2 Jump!")).toBe("Hero:_2_Jump_");
  });
});

describe("latentSourcesFromSerializedGraph", () => {
  it("maps function members to their functionGraphs nodes", () => {
    const graph: SerializedGraph = {
      nodes: [],
      edges: [],
      members: [
        { id: "fn-1", kind: "function", name: "Wait" },
        { id: "fn-2", kind: "function", name: "Jump" },
      ],
      functionGraphs: {
        "fn-1": {
          nodes: [
            {
              id: "delay",
              type: "timers.delay",
              position: { x: 0, y: 0 },
              data: { "default:duration": 0.25 },
            },
          ],
          edges: [],
        },
      },
    };
    const sources = latentSourcesFromSerializedGraph("Hero", graph);
    expect(sources).toEqual([
      {
        classId: "Hero",
        functionName: "Wait",
        memberId: "fn-1",
        nodes: [{ typeId: "timers.delay", properties: { "default:duration": 0.25 } }],
      },
      {
        classId: "Hero",
        functionName: "Jump",
        memberId: "fn-2",
        nodes: [],
      },
    ]);
  });
});
