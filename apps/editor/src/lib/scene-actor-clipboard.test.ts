import { describe, expect, it } from "vitest";
import { createActor, createDefaultScene, eulerDegreesToQuaternion, identitySerializedTransform } from "@haptic/core";
import { copySceneActors, pasteSceneActors } from "./scene-actor-clipboard";
import { duplicateSceneActors, withoutSceneActors } from "./place-actors";
import { EditorSessionState } from "./editor-session-state";

describe("actor clipboard", () => {
  it("remaps nested actor and component overrides while clearing external live references", () => {
    const source = createDefaultScene();
    source.actors = [
      createActor("actor-1", "Owner", { properties: {
        target: { guid: "actor-2", classId: "Actor" },
        outside: { guid: "outside", classId: "Actor" },
        nested: [{ kind: "objectRef", id: "actor-2" }],
        lookup: new Map([["target", { kind: "objectRef", guid: "target-mesh", classId: "MeshComponent" }]]),
        assetGuid: "actor-2", label: "actor-2",
      }, components: [{ id: "owner-mesh", classId: "MeshComponent", properties: {
        settings: { target: { guid: "actor-2", classId: "Actor" }, component: { guid: "target-mesh", classId: "MeshComponent" } },
        outside: { kind: "objectRef", guid: "outside-mesh", classId: "MeshComponent" },
        assetGuid: "actor-2", label: "outside",
      } }] }),
      createActor("actor-2", "Target", { components: [{ id: "target-mesh", classId: "MeshComponent", properties: {} }] }),
      createActor("outside", "Outside", { components: [{ id: "outside-mesh", classId: "MeshComponent", properties: {} }] }),
    ];
    const destination = { ...createDefaultScene(), actors: [createActor("actor-2", "Unrelated Destination Actor")] };
    const snapshot = copySceneActors(source, ["actor-1", "actor-2"]);
    const [owner, target] = pasteSceneActors(destination, snapshot);
    expect(owner!.properties).toEqual({
      target: { guid: target!.id, classId: "Actor" }, outside: null,
      nested: [{ kind: "objectRef", id: target!.id }],
      lookup: new Map([["target", { kind: "objectRef", guid: target!.components[0]!.id, classId: "MeshComponent" }]]),
      assetGuid: "actor-2", label: "actor-2",
    });
    expect(owner!.components[0]!.properties).toEqual({
      settings: { target: { guid: target!.id, classId: "Actor" }, component: { guid: target!.components[0]!.id, classId: "MeshComponent" } },
      outside: null, assetGuid: "actor-2", label: "outside",
    });
    expect(source.actors[0]!.properties!.outside).toEqual({ guid: "outside", classId: "Actor" });
    expect(snapshot[0]!.properties!.target).toEqual({ guid: "actor-2", classId: "Actor" });
  });

  it("keeps a detached subtree at its original world position, rotation and scale", () => {
    const source = createDefaultScene();
    const rotation = eulerDegreesToQuaternion([0, 0, 90]);
    source.actors = [
      createActor("parent", "Outside Parent", { transform: {
        position: [100, 0, 0], rotation, scale: [2, 2, 2],
      } }),
      createActor("root", "Copied Root", { parentId: "parent", transform: {
        ...identitySerializedTransform(), position: [2, 0, 0],
      } }),
      createActor("child", "Copied Child", { parentId: "root", transform: {
        ...identitySerializedTransform(), position: [0, 3, 0],
      } }),
    ];
    const [root, child] = copySceneActors(source, ["root"]);
    expect(root!.parentId).toBeNull();
    expect(root!.transform.position[0]).toBeCloseTo(100);
    expect(root!.transform.position[1]).toBeCloseTo(4);
    expect(root!.transform.scale).toEqual([2, 2, 2]);
    rotation.forEach((value, index) => expect(root!.transform.rotation[index]).toBeCloseTo(value));
    expect(child!.parentId).toBe("root");
    expect(child!.transform.position).toEqual([0, 3, 0]);
    expect(source.actors[1]!.transform.position).toEqual([2, 0, 0]);
  });

  it("keeps a pasted actor's name when it is free there, and numbers a clash as Duplicate does", () => {
    const source = createDefaultScene();
    source.actors = [createActor("a", "Lamp Copy"), createActor("b", "Door"), createActor("c", "Crate"), createActor("d", "Crate")];
    const copied = copySceneActors(source, ["a", "b", "c", "d"]);
    // Pasted ids may repeat ids of the destination: only names decide.
    const destination = { ...createDefaultScene(), actors: [createActor("a", "Door")] };
    expect(pasteSceneActors(destination, copied).map((actor) => actor.name)).toEqual(["Lamp Copy", "Door Copy", "Crate", "Crate Copy"]);
    expect(pasteSceneActors(source, copied.slice(1, 2)).map((actor) => actor.name)).toEqual(["Door Copy"]);
  });

  it("copies subtrees between scenes with new identities and internal references", () => {
    const source = createDefaultScene();
    source.actors = [
      createActor("actor-1", "Parent", { folderId: "source-folder", components: [
        { id: "focus-parent", classId: "2DFocusTargetComponent", properties: { focusRight: "actor-1" } },
      ] }),
      createActor("actor-2", "Child", { parentId: "actor-1", components: [
        { id: "cable", classId: "CableComponent", properties: { targetActorId: "actor-1", targetComponentId: null } },
        { id: "constraint", classId: "PhysicsConstraintComponent", properties: { targetActorId: "outside" } },
      ] }),
      createActor("outside", "Outside"),
    ];
    const store = new EditorSessionState();
    store.copyActors(copySceneActors(source, ["actor-1"]), false);
    source.actors[0]!.name = "Changed Later";
    const destination = createDefaultScene();
    destination.actors = [createActor("actor-1", "Destination")];
    const copies = pasteSceneActors(destination, store.readCopiedActors(false));
    const [parent, child] = copies;
    expect(copies).toHaveLength(2);
    expect(new Set([...destination.actors, ...copies].map((actor) => actor.id)).size).toBe(3);
    expect(parent).toMatchObject({ name: "Parent", parentId: null, folderId: null });
    expect(child).toMatchObject({ parentId: parent!.id, folderId: null });
    expect(child!.components[0]!.properties.targetActorId).toBe(parent!.id);
    expect(parent!.components[0]!.properties.focusRight).toBe(parent!.id);
    expect(child!.components[1]!.properties.targetActorId).toBeNull();
    expect(store.readCopiedActors(true)).toEqual([]);
    expect(new EditorSessionState().readCopiedActors(false)).toEqual([]);
    // Pasting never consumes or edits the snapshot.
    const repeated = pasteSceneActors({ ...destination, actors: [...destination.actors, ...copies] }, store.readCopiedActors(false));
    expect(repeated.map((actor) => actor.name)).toEqual(["Parent Copy", "Child Copy"]);
    expect(repeated[1]!.parentId).toBe(repeated[0]!.id);
  });

  describe("references that Keep Simulation Changes stored", () => {
    const friend = { $sceneValue: "reference", actorId: "friend" };
    const scene = () => ({ ...createDefaultScene(), actors: [
      { ...createActor("hero", "Hero", { components: [{ id: "body", classId: "MeshComponent", properties: {}, variables: { target: friend } }] }),
        variables: { target: friend, hand: { ...friend, componentId: "body" } } },
      createActor("friend", "Friend", { components: [{ id: "body", classId: "MeshComponent", properties: {} }] }),
    ] });

    it.each([
      ["Duplicate", () => duplicateSceneActors(scene(), ["hero", "friend"])],
      ["Paste", () => pasteSceneActors(scene(), copySceneActors(scene(), ["hero", "friend"]))],
    ])("follow the copies of a %s", (_name, copy) => {
      const [hero, other] = copy();
      const target = { $sceneValue: "reference", actorId: other!.id };
      expect(hero!.variables).toEqual({ target, hand: { ...target, componentId: other!.components[0]!.id } });
      expect(hero!.components[0]!.variables).toEqual({ target });
    });

    it("are emptied when their actor is not copied or is deleted, as Play refuses a missing target", () => {
      const [pasted] = pasteSceneActors(scene(), copySceneActors(scene(), ["hero"]));
      const before = { ...scene(), actors: [...scene().actors, createActor("other", "Other")] };
      const { actors } = withoutSceneActors(before, new Set(["friend"]));
      expect(actors.map((actor) => actor.id)).toEqual(["hero", "other"]);
      for (const hero of [pasted!, actors[0]!]) {
        expect(hero.variables).toEqual({ target: null, hand: null });
        expect(hero.components[0]!.variables).toEqual({ target: null });
      }
      // Actors that held no such reference are untouched, so the viewport keeps them.
      expect(actors[1]).toBe(before.actors[2]);
    });

    it("to an actor outside a Duplicate keep pointing at that actor", () => {
      const [hero] = duplicateSceneActors(scene(), ["hero"]);
      expect(hero!.variables).toEqual({ target: friend, hand: { ...friend, componentId: "body" } });
      expect(hero!.components[0]!.variables).toEqual({ target: friend });
    });

    it("to a component the actor no longer has are left as they are by Duplicate", () => {
      const stale = { ...friend, componentId: "gone" };
      const source = scene();
      source.actors[0]!.variables = { hand: stale } as never;
      expect(duplicateSceneActors(source, ["hero", "friend"])[0]!.variables).toEqual({ hand: stale });
    });
  });
});
