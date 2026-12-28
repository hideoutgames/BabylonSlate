import { describe, expect, it } from "vitest";
import { createActor, createMeshComponent, createSceneStreamingActor, type SerializedActor } from "@haptic/core";
import { actorLabelParts, actorTypeLabel, sceneActorLabels, type ActorLabelNames } from "./scene-actor-labels";

const names: ActorLabelNames = {
  classAssetName: (classId) => (classId === "class-hero" ? "Hero" : undefined),
  assetName: (guid) => ({ "prefab-crate": "Crate", "model-rock": "Rock", "sound-boom": "Explosion" })[guid],
};
const cube = (name: string, id = "cube"): SerializedActor => createActor(id, name, { components: [createMeshComponent(`${id}-mesh`, "box")] });
const panel = (name: string): SerializedActor =>
  createActor("panel", name, { classId: "SceneLayerActor", components: [{ id: "p", classId: "2DPanelComponent", properties: {} }] });
const label = (actor: SerializedActor) => {
  const parts = actorLabelParts(actor, names);
  return parts.detail ? `${parts.name} ${parts.detail}` : parts.name;
};

describe("actorTypeLabel", () => {
  it.each([
    ["a Class instance: its Class asset", createActor("h", "Bob", { classId: "class-hero", components: [createMeshComponent("m", "box")] }), "Hero"],
    ["a Prefab instance: its Prefab", createActor("c", "Box", { prefabGuid: "prefab-crate", components: [createMeshComponent("m", "box")] }), "Crate"],
    ["an engine actor class", createSceneStreamingActor("s", "cave", "Cave"), "Scene Streaming Actor"],
    ["a plain actor: its first engine component", cube("Wall"), "Mesh"],
    ["a Scene Layer actor: its first engine component", panel("Wall"), "2D Panel"],
    ["a plain actor with no components", createActor("e", "Empty"), "Actor"],
    // A default actor reads as its component, as the plain actor it replaces did.
    ["a 2D Text Actor: its 2D Text", createActor("t", "Title", { classId: "2DTextActor", components: [{ id: "t", classId: "2DTextComponent", properties: {} }] }), "2D Text"],
    ["a Mesh Actor: its Mesh", createActor("m", "Wall", { classId: "MeshActor", components: [createMeshComponent("m", "box")] }), "Mesh"],
  ])("names %s", (_label, actor, expected) => {
    expect(actorTypeLabel(actor, names)).toBe(expected);
  });
});

describe("actorLabelParts", () => {
  it.each([
    ["a Place Actors name", cube("Box"), "Box"],
    ["a shape's lowercase mesh kind", cube("box"), "box"],
    ["a numbered Place Actors name", panel("2D Panel 3"), "2D Panel 3"],
    ["a default light", createActor("l", "Point Light", { components: [{ id: "l", classId: "LightComponent", properties: {} }] }), "Point Light"],
    ["a Light Actor's Place Actors name", createActor("l", "Point Light", { classId: "LightActor", components: [{ id: "l", classId: "LightComponent", properties: {} }] }), "Point Light"],
    ["a copy's name", cube("Box Copy 2"), "Box Copy 2"],
    ["a numbered actor's copy", cube("Box 2 Copy"), "Box 2 Copy"],
    ["a numbered actor's later copy", cube("Box 2 Copy 3"), "Box 2 Copy 3"],
    ["the type label in another case", cube("MESH"), "MESH"],
    ["a Class asset name", createActor("h", "Hero 2", { classId: "class-hero" }), "Hero 2"],
    ["the asset it was made from", createActor("a", "Explosion", { components: [{ id: "a", classId: "AudioComponent", properties: { audioAssetGuid: "sound-boom" } }] }), "Explosion"],
    ["the Scene it streams", createSceneStreamingActor("s", "cave", "Cave"), "Cave"],
  ])("shows %s alone", (_label, actor, expected) => {
    expect(label(actor)).toBe(expected);
  });

  it.each([
    ["a renamed shape", cube("Wall"), "Wall (Mesh)"],
    ["a renamed Scene Layer actor", panel("Title Bar"), "Title Bar (2D Panel)"],
    ["a renamed Class instance", createActor("h", "Bob", { classId: "class-hero" }), "Bob (Hero)"],
    ["a numbered custom name", cube("Wall 2"), "Wall 2 (Mesh)"],
    ["a custom name's numbered copy", cube("Wall 2 Copy"), "Wall 2 Copy (Mesh)"],
  ])("follows %s with its type", (_label, actor, expected) => {
    expect(label(actor)).toBe(expected);
    expect(actorLabelParts(actor, names).name).toBe(actor.name);
  });
});

describe("sceneActorLabels", () => {
  it("tells apart actors that share a name after the type, and only those", () => {
    const labels = sceneActorLabels({ actors: [cube("Wall", "a"), cube("Wall", "b"), cube("Box", "c")] }, names);
    expect([...labels.values()].map((entry) => entry.label)).toEqual(["Wall (Mesh) (a)", "Wall (Mesh) (b)", "Box"]);
    expect(labels.get("a")).toMatchObject({ name: "Wall", detail: "(Mesh)" });
  });
});
