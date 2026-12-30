import { setFlagsFromString } from "node:v8";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Transform } from "@haptic/core";
import { ClassRegistry, World } from "@haptic/object-model";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { cableWorldPoint } from "./cable-sync";
import { formerWorldPoint } from "./testing/former-cable-walk";
import { rawTransforms, sameBits } from "./testing/raw-transforms";

type Point = [number, number, number];

const NOT_FINITE = [Infinity, -Infinity, NaN];

/** Three actors in a chain; the last holds a component, and one under a spring arm. */
function chain() {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  const pose = (x: number): Transform => ({ position: { x, y: 1.25, z: 2.75 }, rotation: { x: 0, y: 0.6, z: 0, w: 0.8 }, scale: { x: 1.5, y: 1.25, z: 1.75 } });
  for (let index = 0; index < 3; index++)
    world.spawnActorNow(world.createActor({ classId: "Actor", guid: `actor-${index}`, transform: pose(index + 0.5), variables: index ? { parentId: `actor-${index - 1}` } : {} }));
  const actor = world.findActor("actor-2")!;
  const arm = world.createComponent({ classId: "SpringArmComponent", guid: "arm", transform: pose(7.5), variables: { armLength: 35.5 } });
  const end = world.createComponent({ classId: "MeshComponent", guid: "end", transform: pose(8.5), parentId: "arm" });
  actor.attachComponent(arm);
  actor.attachComponent(end);
  actor.attachComponent(world.createComponent({ classId: "MeshComponent", guid: "mesh", transform: pose(9.5) }));
  return { world, actor, end };
}

/**
 * Bytes a call of the walk and of the former one allocate, in modules loaded anew: V8 keeps what it has compiled, so a tier
 * is measured only on functions no other tier has compiled yet.
 */
async function walkBytes(...flags: string[]) {
  for (const flag of flags) setFlagsFromString(flag);
  vi.resetModules();
  const now = await import("./cable-sync"), before = await import("./testing/former-cable-walk");
  const { world, actor } = chain(), mesh = actor.components.find((component) => component.guid === "mesh")!;
  const from = [1.5, 2.5, 3.5], out: Point = [0, 0, 0], local: Point = [0, 0, 0];
  const bytes = (worldPoint: typeof cableWorldPoint) => allocatedBytesPerCall(() => { worldPoint(world, actor, mesh, from, out, local); });
  return { now: bytes(now.cableWorldPoint), former: bytes(before.formerWorldPoint) };
}

describe("a cable's world point", () => {
  afterEach(() => { for (const flag of ["--opt", "--maglev"]) setFlagsFromString(flag); });

  // The walk of a component and three actors. V8 allocates each number it works out below its top tier, so there the walk is
  // held to the former one, which made no object: one at each of the four steps would add 256 bytes.
  it("allocates no more than the former walk in V8's lower tiers", async () => {
    const { now, former } = await walkBytes("--no-opt", "--no-maglev");
    expect(now - former).toBeLessThan(8);
  });

  it("allocates no more than the former walk in V8's middle tier, Maglev, or below it in a build without one", async () => {
    const { now, former } = await walkBytes("--no-opt");
    expect(now - former).toBeLessThan(8);
  });

  it("allocates nothing in V8's top tier", async () => {
    expect((await walkBytes("--no-maglev")).now).toBeLessThan(4);
  });

  it("is the former walk's to the last bit, through actors, components and a spring arm", () => {
    const { world, actor, end } = chain(), raw = rawTransforms(59);
    const nodes = [...world.getActors(), ...actor.components];
    let live = 0;
    for (let index = 0; index < 2_000; index += 1) {
      for (const node of nodes) Object.assign(node.transform, raw.transform(index % 4 === 0));
      const odd = NOT_FINITE[index % 10];
      if (odd !== undefined) actor.transform.position.y = odd;
      const from = Object.values(raw.vector(200)), now: Point = [1, 1, 1], nowLocal: Point = [1, 1, 1], was: Point = [2, 2, 2], wasLocal: Point = [2, 2, 2];
      const ok = cableWorldPoint(world, actor, end, from, now, nowLocal);
      expect(formerWorldPoint(world, actor, end, from, was, wasLocal)).toBe(ok);
      if (!sameBits([now, nowLocal], [was, wasLocal])) throw new Error(`World point ${index} changed`);
      if (ok) live += 1;
    }
    expect(live).toBe(2_000 - 200 * NOT_FINITE.length);
  });
});
