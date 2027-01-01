import { expect, it } from "vitest";
import { createActor, createDefaultScene } from "@haptic/core";
import { physicsConstraintTargets } from "./physics-constraint-targets";

it("names each body's class as the class pickers do: an engine class in words, a project Class as it is", () => {
  const body = () => ({ components: [{ id: "body", classId: "RigidBodyComponent", properties: {} }] });
  const scene = { ...createDefaultScene("3d"), actors: [
    createActor("owner", "Owner", body()),
    createActor("crate", "Crate", { classId: "SceneLayerActor", ...body() }),
    createActor("door", "Door", { classId: "Sliding_Door", ...body() }),
  ] };
  expect(physicsConstraintTargets(scene, "owner").map(({ label, description }) => [label, description])).toEqual([["Crate", "Scene Layer Actor"], ["Door", "Sliding_Door"]]);
});

it.each([["3d", ["Hero", "Blob"]], ["2d", ["Hero"]]] as const)("offers every actor that physics gives a body of its own in a %s Scene, a walking character and a colliding Dynamic Runtime Mesh too", (world, offered) => {
  const scene = { ...createDefaultScene(world), actors: [
    createActor("owner", "Owner", {}),
    createActor("hero", "Hero", { components: [{ id: "motor", classId: "MovementComponent", properties: {} }] }),
    createActor("blob", "Blob", { components: [{ id: "mesh", classId: "DynamicRuntimeMeshComponent", properties: { enableCollision: true } }] }),
    createActor("ghost", "Ghost", { components: [{ id: "mesh", classId: "DynamicRuntimeMeshComponent", properties: { enableCollision: false } }] }),
    createActor("sign", "Sign", { components: [{ id: "text", classId: "Text3DComponent", properties: {} }] }),
  ] };
  expect(physicsConstraintTargets(scene, "owner").map(({ label }) => label)).toEqual(offered);
});
