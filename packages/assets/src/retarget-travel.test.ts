import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { glbRestNodes, retargetTravelRatio, type RigRestNode } from "./retarget-travel";

const kaykit = (path: string) => new Uint8Array(readFileSync(new URL(`../../../engine-content/kaykit-assets/${path}`, import.meta.url)));
const rig = (...nodes: Array<[string, number, RigRestNode["position"]]>): RigRestNode[] =>
  nodes.map(([name, parent, position]) => ({ name, parent, position }));

describe("retargetTravelRatio", () => {
  it("is the ratio of the hips' rest heights, both ways between a medium and a large character", () => {
    const medium = glbRestNodes(kaykit("Adventurers/Rig_Medium_General.glb"));
    const large = glbRestNodes(kaykit("Character Animations/Mannequin_Large.glb"));
    const hips = (nodes: RigRestNode[]) => nodes.find(({ name }) => name === "hips")!.position[1];
    expect(hips(large)).toBeGreaterThan(2 * hips(medium));
    expect(retargetTravelRatio(medium, large)).toBeCloseTo(hips(large) / hips(medium), 9);
    expect(retargetTravelRatio(large, medium)).toBeCloseTo(hips(medium) / hips(large), 9);
  });

  it("passes over a root on the ground and a small branch beside the body", () => {
    const body = (size: number, handle: number) => rig(["root", -1, [0, 0, 0]], ["ik", 0, [0, handle, 0]], ["hips", 0, [0, size, 0]], ["spine", 2, [0, size * 2, 0]]);
    expect(retargetTravelRatio(body(10, 5), body(30, 5))).toBe(3);
  });

  it("compares the reach of rigs that lie on the ground, and is 1 for rigs that share nothing", () => {
    const tail = (size: number) => rig(["base", -1, [0, 0, 0]], ["tip", 0, [size, 0, 0]]);
    expect(retargetTravelRatio(tail(2), tail(5))).toBe(2.5);
    expect(retargetTravelRatio(tail(2), rig(["wheel", -1, [0, 3, 0]]))).toBe(1);
  });
});
