import { afterAll, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { parseSpringArmProperties } from "@haptic/core";
import { neverOptimize, tracedAllocations } from "@haptic/test-kit/traced-allocations";
import { createPlaySpringArmRig, updateSpringArmRig, type SpringArmLagStore } from "./spring-arm";

const optimizeAgain = neverOptimize();
afterAll(optimizeAgain);

describe("what a frame of a Spring Arm makes", () => {
  it("is few objects also while its debug lines are drawn", () => {
    const engine = new NullEngine(), scene = new Scene(engine), root = new Mesh("root", scene), arm = new Mesh("arm", scene);
    arm.parent = root;
    const rig = createPlaySpringArmRig(root, arm, "arm", parseSpringArmProperties({ armLength: 300, enableLocationLag: true, enableRotationLag: true, drawDebugLag: true }));
    const store: SpringArmLagStore = new Map(), lines = rig.debug!.mesh;
    let at = 0;
    const frame = () => {
      root.position.x = at += 10;
      updateSpringArmRig(rig, store, 1 / 60);
    };
    for (let call = 0; call < 12; call += 1) frame();
    const first = lines.getVerticesData("position")![0]!;
    frame();
    expect(lines.getVerticesData("position")![0]).toBe(first + 10);
    const made = [...tracedAllocations(frame, 16).objects].sort((a, b) => b[1] - a[1]);
    expect(made.reduce((sum, [, count]) => sum + count, 0), made.map(([who, count]) => `${count} ${who}`).join("\n")).toBeLessThanOrEqual(40);
    engine.dispose();
  });
});
