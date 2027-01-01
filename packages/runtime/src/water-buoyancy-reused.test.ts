import { describe, expect, it } from "vitest";
import {
  createDefaultWaterDefinition, normalizeWaterBuoyancy, quatRotateVector, UNITS_PER_METRE, waterBankFadeLength, waterBankGain, waterSpectrum, waterSpectrumDrift,
  type Transform, type Vec3, type WaterBodyProperties, type WaterDefinition,
} from "@haptic/core";
import { Actor, ActorComponent } from "@haptic/object-model";
import type { PhysicsBackend } from "@haptic/physics";
import { composeParentChildTransform } from "./actor-world-transform";
import { componentActorTransform } from "./component-actor-transform";
import { WaterWorld, type WaterWorldSample } from "./water-world";

const M = UNITS_PER_METRE, WETNESS_SECONDS = 8;

/**
 * `WaterWorld.applyBuoyancy` as it was with new objects for every support, sample and vector, kept to compare with: the
 * impulses floating objects get must stay the same to the last bit.
 */
class ReferenceBuoyancy {
  private readonly wetness = new WeakMap<ActorComponent, Float64Array>();
  private readonly water: WaterWorld;
  constructor(water: WaterWorld) { this.water = water; }
  apply(actor: Actor, bodyId: string, backend: PhysicsBackend, mass: number, gravity: number, dt: number): void {
    const component = actor.components.find((c) => c.classId === "WaterBuoyancyComponent")!;
    const props = normalizeWaterBuoyancy(Object.fromEntries(component.variables));
    const pose = backend.getBodyTransform(bodyId)!, velocity = backend.getBodyVelocity(bodyId)!;
    const transform = composeParentChildTransform({ ...actor.transform, ...pose } as Transform, componentActorTransform(component));
    const height = props.height * Math.abs(transform.scale.y);
    if (height < 1e-6) return;
    const supports: Array<{ point: Vec3; r: Vec3; sample: WaterWorldSample; drag: number; stiffness: number; maximumLift: number; response: { linear: Vec3; angular: Vec3 } }> = [];
    const wetted: Array<{ point: Vec3; sample: WaterWorldSample; water: { definition: WaterDefinition; body: WaterBodyProperties }; submerged: number; index: number }> = [];
    let wetness = this.wetness.get(component);
    const fresh = !wetness;
    wetness ??= new Float64Array(4);
    this.wetness.set(component, wetness);
    const sampled = () => (this.water as unknown as { stepState: { sampled: (typeof wetted)[number]["water"] | null } }).stepState.sampled;
    let index = -1;
    for (const x of [-0.5, 0.5]) for (const z of [-0.5, 0.5]) {
      index++;
      const offset = quatRotateVector(transform.rotation, {
        x: (props.offset[0] + x * props.width) * transform.scale.x, y: props.offset[1] * transform.scale.y, z: (props.offset[2] + z * props.length) * transform.scale.z,
      });
      const point = { x: transform.position.x + offset.x, y: transform.position.y + offset.y, z: transform.position.z + offset.z };
      const sample = this.water.sample(point, props.waterActorId);
      const found = sample.found && sampled() !== null && sample.depth <= sample.waterDepth + height / 2;
      const submerged = found ? Math.max(0, Math.min(sample.waterDepth, sample.depth + height / 2) - Math.max(0, sample.depth - height / 2)) / height : 0;
      const previous = wetness[index]!;
      wetness[index] = fresh ? submerged : Math.max(submerged, previous + (submerged - previous) * Math.min(1, dt / WETNESS_SECONDS));
      if (submerged > 0) wetted.push({ point, sample, water: sampled()!, submerged, index });
    }
    const coupling = wetted.reduce((sum, entry) => sum + wetness[entry.index]!, 0) * Math.min(1, props.drag * dt) / (4 * dt);
    for (const { point, sample, water, submerged, index } of wetted) {
      const drift = waterSpectrumDrift(waterSpectrum(water.definition), water.body.waveScale, coupling, { x: 0, z: 0 });
      let fade = 1;
      if (water.body.kind !== "global") {
        const gain = new Float64Array(2);
        waterBankGain(sample.edgeDistance, waterBankFadeLength(water.definition, water.body.waveScale), gain);
        fade = gain[0]! * gain[0]!;
      }
      sample.velocity.x += drift.x * fade; sample.velocity.z += drift.z * fade;
      const volume = props.volume > 0 ? props.volume * Math.abs(transform.scale.x * transform.scale.y * transform.scale.z) : 2 * mass / sample.density;
      const response = backend.getBodyImpulseResponse?.(bodyId, { x: 0, y: 1, z: 0 }, point);
      const center = response?.centerOfMass ?? pose.position;
      const r = { x: point.x - center.x, y: point.y - center.y, z: point.z - center.z };
      const a = velocity.angular, v = velocity.linear, drag = mass * Math.min(1, props.drag * dt) * submerged / 4, spin = props.angularDrag;
      const lift = sample.density * volume * Math.max(0, gravity) / 4;
      supports.push({
        point, r, sample, drag, stiffness: lift / height,
        maximumLift: lift * Math.min(1, sample.waterDepth / height, (sample.waterDepth - sample.depth + height / 2) / height) * dt,
        response: response ?? { linear: { x: 0, y: 1 / mass, z: 0 }, angular: { x: -r.z / (mass * M * M), y: 0, z: r.x / (mass * M * M) } },
      });
      const sideways = mass * Math.min(1, props.drag * dt) * wetness[index]! / 4;
      backend.addImpulseAtPoint(bodyId, {
        x: (sample.velocity.x - v.x - spin * (a.y * r.z - a.z * r.y)) * sideways, y: 0, z: (sample.velocity.z - v.z - spin * (a.x * r.y - a.y * r.x)) * sideways,
      }, point);
    }
    if (!supports.length) return;
    const afterDrag = backend.getBodyVelocity(bodyId)!, count = supports.length;
    const linear = new Float64Array(16), angular = new Float64Array(16), freeLinear = new Float64Array(4), freeAngular = new Float64Array(4), impulses = new Float64Array(4);
    for (let i = 0; i < count; i++) {
      const { r, sample } = supports[i]!;
      for (let j = 0; j < count; j++) {
        const { response } = supports[j]!;
        linear[i * 4 + j] = response.linear.y;
        angular[i * 4 + j] = response.angular.z * r.x - response.angular.x * r.z;
      }
      freeLinear[i] = afterDrag.linear.y - sample.velocity.y - Math.max(0, gravity) * dt;
      freeAngular[i] = afterDrag.angular.z * r.x - afterDrag.angular.x * r.z;
    }
    for (let iteration = 0; iteration < 32; iteration++) {
      let change = 0;
      for (let n = 0; n < count; n++) {
        const i = iteration % 2 ? count - n - 1 : n, support = supports[i]!, row = i * 4;
        let relative = freeLinear[i]! + freeAngular[i]!, dragVelocity = freeLinear[i]! + props.angularDrag * freeAngular[i]!;
        for (let j = 0; j < count; j++) if (j !== i) {
          relative += (linear[row + j]! + angular[row + j]!) * impulses[j]!;
          dragVelocity += (linear[row + j]! + props.angularDrag * angular[row + j]!) * impulses[j]!;
        }
        const dragFactor = 1 + support.drag * (linear[row + i]! + props.angularDrag * angular[row + i]!), dragImpulse = -support.drag * dragVelocity;
        const next = Math.max(dragImpulse / dragFactor, Math.min(
          (support.maximumLift + dragImpulse) / dragFactor,
          (support.stiffness * dt * (support.sample.depth + height / 2 - relative * dt) + dragImpulse) / (dragFactor + support.stiffness * dt * dt * (linear[row + i]! + angular[row + i]!)),
        ));
        change = Math.max(change, Math.abs(next - impulses[i]!));
        impulses[i] = next;
      }
      if (change < mass * 1e-7 * UNITS_PER_METRE) break;
    }
    for (let i = 0; i < count; i++) backend.addImpulseAtPoint(bodyId, { x: 0, y: impulses[i]!, z: 0 }, supports[i]!.point);
  }
}

describe("Water buoyancy's kept supports", () => {
  it("give every floating object the impulses new supports gave, over seams, banks, slopes and dry land", () => {
    let state = 9;
    const random = (low: number, high: number) => { state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff; return low + (high - low) * state / 0x7fffffff; };
    const spin = () => { const q = { x: random(-0.4, 0.4), y: random(-1, 1), z: random(-0.4, 0.4), w: random(0.2, 1) }, n = Math.hypot(q.x, q.y, q.z, q.w); return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n }; };
    const vector = (reach: number): Vec3 => ({ x: random(-reach, reach), y: random(-reach, reach), z: random(-reach, reach) });
    const place = (actor: Actor, x: number, y: number, z: number) => { Object.assign(actor.transform.position, { x: x * M, y: y * M, z: z * M }); return actor; };
    const body = (guid: string, classId: string, variables: Record<string, unknown>) => {
      const actor = new Actor({ guid, classId: "Actor" });
      actor.attachComponent(new ActorComponent({ classId, variables }));
      return actor;
    };
    const waters = [
      place(body("ocean", "WaterOceanComponent", { assetGuid: "calm", width: 40 * M, length: 40 * M }), -10, 0, 0),
      place(body("lake", "WaterLakeComponent", { assetGuid: "rough", width: 24 * M, length: 24 * M, depth: 2 * M }), 20, 0.1, 0),
      place(body("river", "WaterRiverComponent", { assetGuid: "calm", width: 6 * M, flowSpeed: 2 * M, points: [[0, 0, 0], [2 * M, -M, 15 * M], [0, -2 * M, 30 * M]] }), 0, 3, 30),
    ];
    const floats = Array.from({ length: 6 }, (_, i) => {
      const actor = body(`float-${i}`, "WaterBuoyancyComponent", {
        width: random(0.5, 3) * M, length: random(0.5, 3) * M, height: random(0.2, 1.5) * M, drag: random(0, 6), angularDrag: random(0, 1),
        ...(i % 2 ? { volume: random(0.1, 2) } : {}), ...(i === 5 ? { waterActorId: "lake" } : {}),
      });
      if (i === 3) Object.assign(actor.transform.scale, { x: 2, y: 0.5, z: -1 });
      return actor;
    });
    const water = new WaterWorld();
    water.setContent({
      calm: { ...createDefaultWaterDefinition(), waveHeight: 0.2 * M },
      rough: { ...createDefaultWaterDefinition(), waveHeight: 0.6 * M, waveLength: 12 * M, steepness: 1, waveSeed: 7 },
    });
    const reference = new ReferenceBuoyancy(water);
    let pushed = 0, dry = 0, partly = 0;
    for (let tick = 0; tick < 500; tick++) {
      water.update([...waters, ...floats], tick / 60);
      for (const [i, actor] of floats.entries()) {
        const pose = { position: { x: random(-35, 35) * M, y: random(-1.5, 1.5) * M, z: random(-22, 40) * M }, rotation: spin() }, mass = random(1, 500);
        const velocities = [0, 1].map(() => ({ linear: vector(3 * M), angular: vector(2), centerOfMass: { ...pose.position } }));
        // Every other object is on a backend without inertia queries.
        const inertia = i % 2 ? null : () => ({ linear: { x: 0, y: 1 / mass, z: 0 }, angular: { x: 1e-5 / mass, y: 0, z: -2e-5 / mass }, centerOfMass: { x: pose.position.x + 3, y: pose.position.y, z: pose.position.z - 2 } });
        const record = (apply: (backend: PhysicsBackend) => void) => {
          const pushes: number[][] = [];
          let reads = 0;
          apply({
            kind: "3d", getBodyTransform: () => structuredClone(pose), getBodyVelocity: () => structuredClone(velocities[reads++]!),
            ...(inertia ? { getBodyImpulseResponse: inertia } : {}),
            addImpulseAtPoint: (_: string, impulse: Vec3, point: Vec3) => { pushes.push([impulse.x, impulse.y, impulse.z, point.x, point.y, point.z]); },
          } as unknown as PhysicsBackend);
          return pushes;
        };
        const wanted = record((backend) => reference.apply(actor, "body", backend, mass, 9.81 * M, 1 / 60));
        const given = record((backend) => water.applyBuoyancy(actor, "body", backend, mass, 9.81 * M, 1, 1 / 60));
        expect(given.length).toBe(wanted.length);
        // `toStrictEqual` tells the signs of zero apart, as `Object.is` does.
        expect(given).toStrictEqual(wanted);
        if (wanted.length === 0) dry++; else pushed++;
        if (wanted.length > 0 && wanted.length < 8) partly++;
      }
    }
    expect(Math.min(pushed, dry, partly)).toBeGreaterThan(200);
    // The coverage run on a CI runner takes many times longer over these loops than a plain run does.
  }, 30_000);

  it("answers a query with a sample of its own, which later queries and buoyancy leave alone", () => {
    const lake = new Actor({ guid: "lake", classId: "Actor" });
    lake.attachComponent(new ActorComponent({ classId: "WaterLakeComponent", variables: { width: 10 * M, length: 10 * M } }));
    const water = new WaterWorld();
    water.setContent({});
    const first = water.query([lake], 1, { x: 0, y: -M, z: 0 }), kept = structuredClone(first);
    expect(first.found).toBe(true);
    expect(water.query([lake], 1, { x: 50 * M, y: 0, z: 0 }).found).toBe(false);
    water.query([lake], 2, { x: M, y: -2 * M, z: M });
    expect(first).toStrictEqual(kept);
  });
});
