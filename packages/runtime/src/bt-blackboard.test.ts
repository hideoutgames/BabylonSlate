import { describe, expect, it } from "vitest";
import { Actor, ActorComponent, ClassRegistry, EngineObject, World } from "@haptic/object-model";
import { blackboardTargetPosition, copyBlackboard, sameBlackboard } from "./bt-blackboard";

/** A hang cannot be interrupted, but a copy that takes exponentially long fails here on any run that finishes. */
const QUICK = { timeout: 2_000 };

const unchangedAfterCopy = (board: Record<string, unknown>) => sameBlackboard(copyBlackboard(board), board);

describe("Blackboard baseline copy", () => {
  it("compares acyclic plain data by content, including NaN and nested edits", () => {
    const board = { list: [1, [2, Number.NaN]] as [number, number[]], nested: { name: "x", tags: ["a"] }, flag: undefined };
    const copy = copyBlackboard(board);
    expect(sameBlackboard(copy, board)).toBe(true);
    board.nested.tags.push("b");
    expect(sameBlackboard(copy, board)).toBe(false);
    const again = copyBlackboard(board);
    board.list[1][0] = 3;
    expect(sameBlackboard(again, board)).toBe(false);
  });

  it("compares live objects by identity, never by their contents", () => {
    const actor = new EngineObject({ classId: "Actor", guid: "a" });
    const board = { target: actor };
    expect(sameBlackboard(copyBlackboard(board), board)).toBe(true);
    expect(sameBlackboard(copyBlackboard(board), { target: new EngineObject({ classId: "Actor", guid: "a" }) })).toBe(false);
  });

  it("never claims unchanged a value with a Map, a class instance or a function", () => {
    class Point { x = 1; }
    for (const value of [new Map([["a", 1]]), new Point(), () => 1, new Date(0)]) {
      expect(unchangedAfterCopy({ value }), String(value)).toBe(false);
    }
  });

  it("leaves a throwing getter to sanitizing instead of throwing from the tick", () => {
    const board = { get boom(): number { throw new Error("getter"); } };
    expect(() => copyBlackboard(board)).not.toThrow();
    expect(unchangedAfterCopy(board)).toBe(false);
  });

  it("does not loop on an object with several references back to itself", QUICK, () => {
    const node: Record<string, unknown> = {};
    node.self = node;
    node.other = node;
    expect(unchangedAfterCopy({ node })).toBe(false);
  });

  it("does not blow up on a doubly linked chain", QUICK, () => {
    const chain: Array<Record<string, unknown>> = Array.from({ length: 40 }, (_, index) => ({ index }));
    chain.forEach((node, index) => {
      if (index > 0) node.prev = chain[index - 1];
      if (index < chain.length - 1) node.next = chain[index + 1];
    });
    expect(unchangedAfterCopy({ head: chain[0] })).toBe(false);
  });

  it("does not blow up on a tree whose nodes point at their parent and siblings", QUICK, () => {
    type Node = { depth: number; parent?: Node; children: Node[] };
    const build = (depth: number, parent?: Node): Node => {
      const node: Node = { depth, parent, children: [] };
      if (depth < 6) node.children.push(build(depth + 1, node), build(depth + 1, node));
      return node;
    };
    expect(unchangedAfterCopy({ root: build(0) })).toBe(false);
  });

  it("does not expand an acyclic structure that shares its nodes exponentially", QUICK, () => {
    let node: Record<string, unknown> = { leaf: 1 };
    for (let level = 0; level < 40; level++) node = { left: node, right: node };
    expect(unchangedAfterCopy({ node })).toBe(false);
  });
});

describe("blackboardTargetPosition", () => {
  it("resolves unparented and parented component guids via componentByGuid, ignores sourceId, and returns null for destroyed actors", () => {
    const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
    const parentActor = world.spawnActorNow(new Actor({
      guid: "parent-actor",
      classId: "Actor",
      transform: { position: { x: 10, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
    }));
    const childActor = world.spawnActorNow(new Actor({
      guid: "child-actor",
      classId: "Actor",
      variables: { parentId: parentActor.guid },
      transform: { position: { x: 2, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
    }));
    const rootComp = new ActorComponent({
      guid: "comp-root-guid",
      sourceId: "prefab-root-source",
      classId: "MeshComponent",
      transform: { position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 2, y: 1, z: 1 } },
    });
    childActor.attachComponent(rootComp);
    const nestedComp = new ActorComponent({
      guid: "comp-nested-guid",
      sourceId: "prefab-nested-source",
      parentId: rootComp.guid,
      classId: "MeshComponent",
      transform: { position: { x: 0.5, y: 0, z: -1 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } },
    });
    childActor.attachComponent(nestedComp);

    // Unparented component resolves identically by live ref and by { guid }.
    const expectedRoot = { x: 13, y: 3, z: 3 };
    expect(blackboardTargetPosition(rootComp, world)).toEqual(expectedRoot);
    expect(blackboardTargetPosition({ guid: rootComp.guid }, world)).toEqual(expectedRoot);

    // Parented component applies parent scale (2 on X) identically by live ref and by { guid }.
    const expectedNested = { x: 14, y: 3, z: 2 };
    expect(blackboardTargetPosition(nestedComp, world)).toEqual(expectedNested);
    expect(blackboardTargetPosition({ guid: nestedComp.guid }, world)).toEqual(expectedNested);

    // Under a Spring Arm it is at the arm's socket, where it is drawn.
    const arm = new ActorComponent({ guid: "arm", classId: "SpringArmComponent", variables: { armLength: 300 } });
    childActor.attachComponent(arm);
    const carried = new ActorComponent({ guid: "carried", classId: "MeshComponent", parentId: "arm" });
    childActor.attachComponent(carried);
    expect(blackboardTargetPosition(carried, world)).toEqual({ x: 12, y: 1, z: -300 });

    // Component lookup indexes strictly by component.guid, never prefab sourceId.
    expect(blackboardTargetPosition({ guid: "prefab-root-source" }, world)).toBeNull();
    expect(blackboardTargetPosition({ guid: "prefab-nested-source" }, world)).toBeNull();

    // Tuple and plain vector targets work without requiring an actor/component lookup.
    expect(blackboardTargetPosition([4, 5, 6], world)).toEqual({ x: 4, y: 5, z: 6 });
    expect(blackboardTargetPosition([4, Number.NaN, 6], world)).toBeNull();

    // Destroying the actor makes both its actor guid and its component guids resolve to null.
    world.destroyActor(childActor.guid);
    world.flushPending();
    expect(blackboardTargetPosition({ guid: childActor.guid }, world)).toBeNull();
    expect(blackboardTargetPosition({ guid: rootComp.guid }, world)).toBeNull();
    expect(blackboardTargetPosition({ guid: nestedComp.guid }, world)).toBeNull();
  });
});
