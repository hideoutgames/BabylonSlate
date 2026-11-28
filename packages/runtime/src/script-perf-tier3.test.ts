import { describe, expect, it } from "vitest";
import { combineRotators, lerpRotator, quatToRotator, rotatorToQuat } from "@haptic/core";
import { compileGraph, type GraphEdge, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { createInProcessRuntime } from "./driver";

function makeNode(
  registry: ReturnType<typeof createDefaultNodeRegistry>,
  id: string,
  typeId: string,
  properties: Record<string, unknown> = {},
): GraphNode {
  const def = registry.get(typeId);
  if (!def) throw new Error(`missing node ${typeId}`);
  return { id, typeId, position: { x: 0, y: 0 }, pins: def.pins(properties), properties };
}

function edge(id: string, sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string): GraphEdge {
  return { id, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

describe("Tier 3 scripting optimizations: unboxed rotator/quat/color & scalar actor transforms", () => {
  it("matches boxed rotator and local/world transform math bit-for-bit across unparented and parented actors", async () => {
    const registry = createDefaultNodeRegistry();

    // Unboxed rotation chain: GetRotation -> Combine(15, 30, 5) -> Lerp(target, 0.5) -> SetRotation -> AddLocalOffset -> AddLocalRotation -> AddWorldRotation
    const graph: LogicGraph = {
      id: "rotTick",
      kind: "event",
      nodes: [
        makeNode(registry, "tick", "flow.event.tick"),
        makeNode(registry, "getRot", "transform.getRotation"),
        makeNode(registry, "stepRot", "struct.makeRotator", { "default:pitch": 15, "default:yaw": 30, "default:roll": 5 }),
        makeNode(registry, "comb", "rotator.combine"),
        makeNode(registry, "goalRot", "struct.makeRotator", { "default:pitch": -10, "default:yaw": 120, "default:roll": 20 }),
        makeNode(registry, "lerp", "rotator.lerp", { "default:alpha": 0.5 }),
        makeNode(registry, "setRot", "transform.setRotation"),
        makeNode(registry, "offset", "vector.make3", { "default:x": 1, "default:y": 2, "default:z": 3 }),
        makeNode(registry, "addLocOff", "transform.addLocalOffset"),
        makeNode(registry, "localDelta", "struct.makeRotator", { "default:pitch": 5, "default:yaw": 10, "default:roll": -3 }),
        makeNode(registry, "addLocRot", "transform.addLocalRotation"),
        makeNode(registry, "worldDelta", "struct.makeRotator", { "default:pitch": 0, "default:yaw": 25, "default:roll": 0 }),
        makeNode(registry, "addWldRot", "transform.addWorldRotation"),
      ],
      edges: [
        edge("x1", "tick", "execOut", "setRot", "execIn"),
        edge("x2", "setRot", "execOut", "addLocOff", "execIn"),
        edge("x3", "addLocOff", "execOut", "addLocRot", "execIn"),
        edge("x4", "addLocRot", "execOut", "addWldRot", "execIn"),
        edge("d1", "getRot", "out", "comb", "a"),
        edge("d2", "stepRot", "out", "comb", "b"),
        edge("d3", "comb", "out", "lerp", "a"),
        edge("d4", "goalRot", "out", "lerp", "b"),
        edge("d5", "lerp", "out", "setRot", "rotation"),
        edge("d6", "offset", "out", "addLocOff", "offset"),
        edge("d7", "localDelta", "out", "addLocRot", "rotation"),
        edge("d8", "worldDelta", "out", "addWldRot", "rotation"),
      ],
    };

    const compiled = compileGraph(graph, { assetGuid: "rot-1", registry, instrumentInfiniteLoops: true });
    expect(compiled.source).toContain("ctx.setActorRotationPYR(");
    expect(compiled.source).toContain("ctx.addActorLocalOffsetXYZ(");
    expect(compiled.source).toContain("ctx.addActorLocalRotationPYR(");
    expect(compiled.source).toContain("ctx.addActorWorldRotationPYR(");

    // Reference boxed script performing the exact same sequence.
    const boxedSource = `export function onTick(ctx) {
      const r0 = ctx.quatToRotator(ctx.self.transform.rotation);
      const c = ctx.combineRotators(r0, { pitch: 15, yaw: 30, roll: 5 });
      const l = ctx.lerpRotator(c, { pitch: -10, yaw: 120, roll: 20 }, 0.5);
      ctx.setActorRotation(ctx.self, l);
      ctx.addActorLocalOffset(ctx.self, { x: 1, y: 2, z: 3 });
      ctx.addActorLocalRotation(ctx.self, { pitch: 5, yaw: 10, roll: -3 });
      ctx.addActorWorldRotation(ctx.self, { pitch: 0, yaw: 25, roll: 0 });
    }`;

    const runtime = createInProcessRuntime({ seed: 1 });
    await runtime.loadScripts([
      {
        assetGuid: "rot-1",
        classId: "UnboxedMover",
        parentClassId: "Actor",
        source: compiled.source,
        anchors: compiled.anchors,
        entryPoints: compiled.entryPoints,
      },
      {
        assetGuid: "rot-2",
        classId: "BoxedMover",
        parentClassId: "Actor",
        source: boxedSource,
        anchors: [],
        entryPoints: [{ name: "onTick", event: "onTick", isAsync: false }],
      },
      {
        assetGuid: "rot-parent",
        classId: "ParentActor",
        parentClassId: "Actor",
        source: "",
        anchors: [],
        entryPoints: [],
      },
    ]);

    const parent = runtime.spawnScriptedActor({ classId: "ParentActor" })!;
    const parentQ = rotatorToQuat({ pitch: 20, yaw: 75, roll: -15 });
    Object.assign(parent.transform.rotation, parentQ);

    const unboxedRoot = runtime.spawnScriptedActor({ classId: "UnboxedMover" })!;
    const boxedRoot = runtime.spawnScriptedActor({ classId: "BoxedMover" })!;
    const unboxedChild = runtime.spawnScriptedActor({ classId: "UnboxedMover", variables: { parentId: parent.guid } })!;
    const boxedChild = runtime.spawnScriptedActor({ classId: "BoxedMover", variables: { parentId: parent.guid } })!;
    runtime.start();

    for (let i = 0; i < 10; i++) runtime.tick();

    expect(unboxedRoot.transform.position).toEqual(boxedRoot.transform.position);
    expect(unboxedRoot.transform.rotation).toEqual(boxedRoot.transform.rotation);
    expect(unboxedChild.transform.position).toEqual(boxedChild.transform.position);
    expect(unboxedChild.transform.rotation).toEqual(boxedChild.transform.rotation);

    // Sanity check math moved non-trivially from identity.
    const rootRot = quatToRotator(unboxedRoot.transform.rotation);
    expect(Math.abs(rootRot.yaw) + Math.abs(rootRot.pitch) + Math.abs(rootRot.roll)).toBeGreaterThan(1);
    expect(combineRotators({ pitch: 0, yaw: 45, roll: 0 }, { pitch: 0, yaw: 45, roll: 0 }).yaw).toBeCloseTo(90, 5);
    expect(lerpRotator({ pitch: 0, yaw: 0, roll: 0 }, { pitch: 0, yaw: 90, roll: 0 }, 0.5).yaw).toBeCloseTo(45, 5);
    runtime.stop();
  });
});
