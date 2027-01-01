import { describe, expect, it } from "vitest";
import {
  DEFAULT_SPRING_ARM_PROPERTIES,
  parseSpringArmProperties,
  springArmChildOffset,
  stepSpringArmLag,
  stepSpringArmProbeLength,
  type SpringArmLag,
  type SpringArmPose,
} from "./spring-arm-component";
import { normalizeScene } from "./scene";

const IDENTITY: SpringArmPose["rotation"] = [0, 0, 0, 1];
const YAW_90: SpringArmPose["rotation"] = [0, Math.SQRT1_2, 0, Math.SQRT1_2];

function lagged(overrides: Partial<typeof DEFAULT_SPRING_ARM_PROPERTIES>) {
  return { ...DEFAULT_SPRING_ARM_PROPERTIES, enableLocationLag: true, enableRotationLag: true, ...overrides };
}

/** An arm that lags at `position`, unturned, toward a `target` that has stood where it is. */
const at = (position: SpringArmPose["position"], target: SpringArmPose): SpringArmLag => ({ position, rotation: IDENTITY, target });

describe("spring arm component", () => {
  it("bounds authored values and normalizes them on scene load", () => {
    expect(parseSpringArmProperties({ armLength: -3, locationLagSpeed: 0, rotationLagSpeed: 1e9, maxLocationLagDistance: -1, enableLocationLag: "yes" }))
      .toEqual({ ...DEFAULT_SPRING_ARM_PROPERTIES, armLength: 0, locationLagSpeed: 0.1, rotationLagSpeed: 100 });
    const scene = normalizeScene({ actors: [{ id: "hero", components: [
      { id: "arm", classId: "SpringArmComponent", properties: { armLength: 6, enableRotationLag: true, armLengthTypo: 1 } },
    ] }] });
    expect(scene.actors[0]!.components[0]!.properties).toEqual({ ...DEFAULT_SPRING_ARM_PROPERTIES, armLength: 6, enableRotationLag: true });
  });

  it("keeps the Camera Probe off by default and bounds its settings", () => {
    expect(parseSpringArmProperties({})).toMatchObject({
      cameraProbe: false, probeSize: 15, probeChannel: "Static", probeReturnSpeed: 10,
    });
    expect(parseSpringArmProperties({ cameraProbe: true, probeSize: 9999, probeChannel: "Solid", probeReturnSpeed: -4 }))
      .toMatchObject({ cameraProbe: true, probeSize: 500, probeChannel: "Solid", probeReturnSpeed: 0 });
    // Triggers is a trace channel, but the probe never hits triggers.
    expect(parseSpringArmProperties({ probeChannel: "Triggers", probeSize: 0 })).toMatchObject({ probeChannel: "Static", probeSize: 1 });
  });

  it("pulls the probed arm in at once and eases it back out", () => {
    expect(stepSpringArmProbeLength(null, 1.5, 10, 1 / 60)).toBe(1.5);
    expect(stepSpringArmProbeLength(4, 1.5, 10, 1 / 60)).toBe(1.5);
    // Back out from 1.5 toward 4 at speed 2 for 0.05 s: 2.5 * (1 - e^-0.1).
    expect(stepSpringArmProbeLength(1.5, 4, 2, 0.05)).toBeCloseTo(1.5 + 2.5 * (1 - Math.exp(-0.1)), 10);
    expect(stepSpringArmProbeLength(1.5, 4, 0, 0.05)).toBe(4);
    expect(stepSpringArmProbeLength(3.99995, 4, 2, 0.05)).toBe(4);
  });

  it("offsets children to the socket behind a spring arm parent only", () => {
    expect(springArmChildOffset({ classId: "SpringArmComponent", properties: { armLength: 2.5 } })).toEqual([0, 0, -2.5]);
    expect(springArmChildOffset({ classId: "MeshComponent", properties: { armLength: 2.5 } })).toBeNull();
    expect(springArmChildOffset(undefined)).toBeNull();
  });

  it("snaps on the first step and follows exactly when lag is disabled", () => {
    const target: SpringArmPose = { position: [4, 0, 0], rotation: YAW_90 };
    expect(stepSpringArmLag(null, target, 1 / 60, lagged({}))).toMatchObject(target);
    expect(stepSpringArmLag(at([0, 0, 0], target), target, 1 / 60, DEFAULT_SPRING_ARM_PROPERTIES)).toMatchObject(target);
  });

  it("closes the location gap exponentially regardless of frame rate", () => {
    const properties = lagged({ locationLagSpeed: 5, enableRotationLag: false });
    const target: SpringArmPose = { position: [10, 0, 0], rotation: IDENTITY }, start = at([0, 0, 0], target);
    const oneStep = stepSpringArmLag(start, target, 0.05, properties);
    const twoSteps = stepSpringArmLag(stepSpringArmLag(start, target, 0.025, properties), target, 0.025, properties);
    expect(oneStep.position[0]).toBeCloseTo(10 * (1 - Math.exp(-0.25)), 10);
    expect(twoSteps.position[0]).toBeCloseTo(oneStep.position[0], 10);
    expect(stepSpringArmLag(start, target, 0, properties).position).toEqual([0, 0, 0]);
  });

  it.each([
    ["15 frames a second", [1 / 15]], ["60 frames a second", [1 / 60]], ["240 frames a second", [1 / 240]], ["uneven frames", [1 / 144, 1 / 40, 1 / 90, 1 / 30]],
  ])("trails an actor that moves and turns evenly by its speed over the lag speed, at %s", (_rate, frames) => {
    const properties = lagged({ locationLagSpeed: 10, rotationLagSpeed: 5 });
    const pose = (t: number): SpringArmPose => ({ position: [500 * t, 0, 0], rotation: [0, Math.sin(t / 2), 0, Math.cos(t / 2)] });
    let lag = stepSpringArmLag(null, pose(0), 0, properties), time = 0;
    for (let frame = 0; time < 3; frame++) {
      const dt = frames[frame % frames.length]!;
      time += dt;
      lag = stepSpringArmLag(lag, pose(time), dt, properties);
      if (time < 2.5) continue;
      // 500 units a second behind a speed of 10, and 1 radian a second behind a speed of 5.
      expect(500 * time - lag.position[0]).toBeCloseTo(50, 3);
      expect(time - 2 * Math.atan2(lag.rotation[1], lag.rotation[3])).toBeCloseTo(0.2, 4);
    }
  });

  it("keeps the lagged pivot within the maximum lag distance", () => {
    const properties = lagged({ locationLagSpeed: 1, maxLocationLagDistance: 2, enableRotationLag: false });
    const target: SpringArmPose = { position: [0, 0, 10], rotation: IDENTITY };
    const next = stepSpringArmLag(at([0, 0, 0], target), target, 1 / 60, properties);
    expect(next.position[0]).toBe(0);
    expect(next.position[2]).toBeCloseTo(8, 10);
  });

  it("slerps rotation partway toward the target and keeps it normalized", () => {
    const properties = lagged({ rotationLagSpeed: Math.log(2) / 0.05, enableLocationLag: false });
    const target: SpringArmPose = { position: [1, 2, 3], rotation: YAW_90 };
    const next = stepSpringArmLag(at([0, 0, 0], target), target, 0.05, properties);
    expect(next.position).toEqual([1, 2, 3]);
    const yaw = 2 * Math.atan2(next.rotation[1], next.rotation[3]);
    expect(yaw).toBeCloseTo(Math.PI / 4, 6);
    expect(Math.hypot(...next.rotation)).toBeCloseTo(1, 10);
  });
});
