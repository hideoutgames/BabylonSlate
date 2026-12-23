import { expect, it } from "vitest";
import type { SerializedComponent } from "@haptic/core";
import { fittedColliderTransform } from "./fitted-collider";

const IDENTITY: [number, number, number, number] = [0, 0, 0, 1];
const QUARTER_TURN: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
/** A box Mesh 30 along the X axis of an arm at X 100, turned a quarter and doubled: 60 above the arm. */
const COMPONENTS: SerializedComponent[] = [
  { id: "arm", classId: "SceneComponent", properties: {}, transform: { position: [100, 0, 0], rotation: QUARTER_TURN, scale: [2, 2, 2] } },
  { id: "body", classId: "MeshComponent", properties: { meshKind: "box" }, parentId: "arm", transform: { position: [30, 0, 0], rotation: IDENTITY, scale: [1, 1, 1] } },
  { id: "other", classId: "SceneComponent", properties: {}, transform: { position: [0, 10, 0], rotation: IDENTITY, scale: [1, 1, 1] } },
];

function expectNear(actual: readonly number[], expected: readonly number[]) {
  expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 4));
}

it.each([
  ["the actor origin", null, [100, 60, 0], QUARTER_TURN],
  ["another component", "other", [100, 50, 0], QUARTER_TURN],
  ["the Mesh's parent", "arm", [30, 0, 0], IDENTITY],
  ["the Mesh", "body", [0, 0, 0], IDENTITY],
])("places a Collider under %s on the Mesh", (_, parentId, position, rotation) => {
  const transform = fittedColliderTransform(COMPONENTS, parentId);
  expectNear(transform.position, position);
  expectNear(transform.rotation, rotation);
  // The shape holds the Mesh's scale.
  expect(transform.scale).toEqual([1, 1, 1]);
});

it("leaves a Collider at its parent's origin when the actor has no Mesh of a known size", () => {
  const model = { ...COMPONENTS[1]!, properties: { assetGuid: "hero" } };
  expect(fittedColliderTransform([COMPONENTS[0]!, model], null)).toEqual({ position: [0, 0, 0], rotation: IDENTITY, scale: [1, 1, 1] });
});
