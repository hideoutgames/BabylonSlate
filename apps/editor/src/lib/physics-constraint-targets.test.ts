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
