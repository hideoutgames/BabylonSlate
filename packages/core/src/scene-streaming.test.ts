import { describe, expect, it } from "vitest";
import { createActor, normalizeScene } from "./scene";
import { cloneSceneStreamingActorsSteps, remapSceneStreamingReferences, sceneStreamingDistance } from "./scene-streaming";
import { createDefaultRenderTargetCaptureProperties } from "./render-target";

/** Run the runtime's stepwise clone to completion. */
function cloneSceneStreamingActors(...args: Parameters<typeof cloneSceneStreamingActorsSteps>) {
  const steps = cloneSceneStreamingActorsSteps(...args);
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

describe("scene streaming instances", () => {
  it("honors explicit cleared references without changing unmapped assets or labels", () => {
    const ids = new Map<string, string | null>([["inside", "copied"], ["outside", null]]);
    expect(remapSceneStreamingReferences({
      nested: [{ guid: "inside", classId: "Actor" }, { guid: "outside", classId: "Actor" }],
      map: new Map([["key", { kind: "objectRef", id: "outside-component" }]]),
      targetActorId: "outside", actorIds: ["inside", "outside", "unmapped"],
      assetGuid: "outside", label: "outside",
    }, ids, new Map())).toEqual({
      nested: [{ guid: "copied", classId: "Actor" }, null],
      map: new Map([["key", { kind: "objectRef", id: "outside-component" }]]),
      targetActorId: null, actorIds: ["copied", "unmapped"],
      assetGuid: "outside", label: "outside",
    });
  });

  it("isolates two copies, attaches roots to their own origin, and remaps local references without changing assets", () => {
    const source = [
      createActor("door", "Door", {
        components: [{ id: "switch", classId: "MeshComponent", sourceId: "prefab-mesh", properties: {
          assetGuid: "switch",
          targetActorId: "switch",
          label: "switch",
          nested: [{ guid: "switch", classId: "Actor" }, { guid: "switch", classId: "MeshComponent" }],
        } }],
      }),
      createActor("switch", "Switch", { parentId: "door", components: [
        { id: "switch", classId: "MeshComponent", properties: {} },
        { id: "light", classId: "LightComponent", parentId: "switch", properties: {} },
      ] }),
    ];
    const first = cloneSceneStreamingActors(source, { instanceId: "one", parentActorId: "origin-one" });
    const second = cloneSceneStreamingActors(source, { instanceId: "two", parentActorId: "origin-two" });
    expect(first.actors[0]?.parentId).toBe("origin-one");
    expect(second.actors[0]?.parentId).toBe("origin-two");
    expect(first.actors[1]?.parentId).toBe(first.actors[0]?.id);
    expect(first.actors.map((actor) => actor.id).some((id) => second.actors.some((actor) => actor.id === id))).toBe(false);
    expect(first.actors[0]?.components[0]?.id).not.toBe(first.actors[1]?.components[0]?.id);
    expect(first.actors[1]?.components[1]?.parentId).toBe(first.actors[1]?.components[0]?.id);
    expect(first.actors[0]?.components[0]?.properties).toEqual({
      assetGuid: "switch",
      targetActorId: first.actors[1]?.id,
      label: "switch",
      nested: [{ guid: first.actors[1]?.id, classId: "Actor" }, { guid: first.actors[0]?.components[0]?.id, classId: "MeshComponent" }],
    });
    expect(first.actors[0]?.components[0]?.sourceId).toBe("prefab-mesh");
    first.actors[0]!.transform.position[0] = 42;
    expect(source[0]?.transform.position[0]).toBe(0);
    expect(second.actors[0]?.transform.position[0]).toBe(0);
    expect(source[0]?.components[0]?.properties.targetActorId).toBe("switch");
  });

  it("points stored object references at the streamed copies, resolving a component through the actor it belongs to", () => {
    const friend = { $sceneValue: "reference", actorId: "friend" };
    // Both actors number their components alike, so only the actor tells which "body" is meant.
    const body = { id: "body", classId: "MeshComponent", properties: {} };
    const source = [
      { ...createActor("hero", "Hero", { components: [{ ...body, variables: { target: friend } }] }),
        properties: { target: friend }, variables: { target: friend, mesh: { ...friend, componentId: "body" } } },
      createActor("friend", "Friend", { components: [body] }),
    ];
    const steps = cloneSceneStreamingActorsSteps(source, { instanceId: "i", parentActorId: "stream" });
    let step = steps.next();
    while (!step.done) step = steps.next();
    const [hero, other] = step.value.actors;
    const target = { $sceneValue: "reference", actorId: other!.id };
    expect(hero!.variables).toEqual({ target, mesh: { ...target, componentId: other!.components[0]!.id } });
    expect(hero!.properties).toEqual({ target });
    expect(hero!.components[0]!.variables).toEqual({ target });
  });

  it("normalizes a saved streaming component before it reaches asset resolution", () => {
    const scene = normalizeScene({ actors: [{ id: "stream", classId: "SceneStreamingActor", components: [
      { id: "stream-component", classId: "SceneStreamingComponent", properties: { sceneGuid: "  scene-a  ", sceneName: 42, autoLoad: "yes", boundsSize: [-1, 300], loadDistance: 4000, unloadDistance: 100, unloadDelay: -2 } },
    ] }] });
    expect(scene.actors[0]?.components[0]?.properties).toEqual({
      sceneGuid: "scene-a", sceneName: "", persistentState: false, autoLoad: false, boundsCenter: [0, 0, 0], boundsSize: [0, 300, 1000], boundsEdited: false,
      loadDistance: 4000, unloadDistance: 100, unloadDelay: 0,
    });
  });

  it("measures how far a point is from a streamed Scene's box where its streaming actor puts it", () => {
    const bounds = { boundsCenter: [0, 0, 50] as [number, number, number], boundsSize: [20, 40, 100] as [number, number, number] };
    // Turned a quarter to the right and twice as large: 200 along the world's +X from 1000, 40 wide, 80 high.
    const origin = { position: { x: 1000, y: 0, z: 0 }, rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 }, scale: { x: 2, y: 2, z: 2 } };
    const from = (x: number, y: number, z: number, flat = false) => sceneStreamingDistance(origin, bounds, { x, y, z }, flat);
    expect(from(1100, 0, 0)).toBe(0);
    expect(from(1250, 0, 0)).toBeCloseTo(50, 6);
    expect(from(970, 80, 0)).toBeCloseTo(50, 6);
    expect(from(1100, 0, 50)).toBeCloseTo(30, 6);
    expect(sceneStreamingDistance({ ...origin, rotation: { x: 0, y: 0, z: 0, w: 1 } }, bounds, { x: 1030, y: 0, z: 9999 }, true)).toBeCloseTo(10, 6);
  });

  it("keeps capture filters local to each streamed instance without remapping the render target asset", () => {
    const source = [
      createActor("capture", "Capture", { classId: "RenderTargetCapture", components: [{
        id: "subject", classId: "RenderTargetCaptureComponent", properties: {
          ...createDefaultRenderTargetCaptureProperties(),
          renderTargetGuid: "subject", captureOnlyActors: true, actorIds: ["subject", "capture", "external"],
        },
      }] }),
      createActor("subject", "Subject"),
    ];
    const first = cloneSceneStreamingActors(source, { instanceId: "first", parentActorId: "left" });
    const second = cloneSceneStreamingActors(source, { instanceId: "second", parentActorId: "right" });
    for (const { actors } of [first, second]) {
      expect(actors[0]!.components[0]!.properties.actorIds).toEqual([actors[1]!.id, actors[0]!.id, "external"]);
      expect(actors[0]!.components[0]!.properties.renderTargetGuid).toBe("subject");
    }
    expect(first.actors[0]!.components[0]!.properties.actorIds).not.toEqual(second.actors[0]!.components[0]!.properties.actorIds);
    expect(source[0]!.components[0]!.properties.actorIds).toEqual(["subject", "capture", "external"]);
  });

  it("rejects ambiguous actor identities before producing a partially remapped instance", () => {
    expect(() => cloneSceneStreamingActors([createActor("same", "First"), createActor("same", "Second")], {
      instanceId: "one", parentActorId: "origin",
    })).toThrow("Duplicate scene actor id");
  });
});
