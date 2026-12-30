import { setFlagsFromString } from "node:v8";
import { afterAll, describe, expect, it } from "vitest";
import type { Transform } from "@haptic/core";
import { ClassRegistry, World, type Actor, type ActorComponent } from "@haptic/object-model";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { cableWorldPoint } from "./cable-sync";
import { springArmSocketOffset } from "./spring-arm-socket";
import { rawTransforms, sameBits } from "./testing/raw-transforms";

type Point = [number, number, number];

/** The Cable's own walk before it shared `transformPointInto`: each step written into the tuple it was given. */
function formerWorldPoint(world: World, actor: Actor, component: ActorComponent | null, point: readonly number[], out: Point, local: Point): boolean {
  out[0] = point[0]!; out[1] = point[1]!; out[2] = point[2]!;
  let current = component;
  let depth = 0;
  while (current) {
    if (++depth > 128) return false;
    formerTransformPoint(current.transform, out);
    const parentId = current.parentId;
    current = parentId ? formerFindComponent(actor, parentId) : null;
    const socket = current ? springArmSocketOffset(current) : null;
    if (socket) out[2] += socket[2];
  }
  local[0] = out[0]; local[1] = out[1]; local[2] = out[2];
  let owner: Actor | undefined = actor;
  while (owner) {
    if (++depth > 256 || owner.destroyed) return false;
    formerTransformPoint(owner.transform, out);
    const parentId = owner.getVariable("parentId");
    owner = typeof parentId === "string" ? world.findActor(parentId) : undefined;
  }
  return Number.isFinite(out[0]) && Number.isFinite(out[1]) && Number.isFinite(out[2]);
}
function formerFindComponent(actor: Actor, id: string): ActorComponent | null {
  for (const component of actor.components) {
    if (!component.destroyed && (component.guid === id || component.sourceId === id)) return component;
  }
  return null;
}
function formerTransformPoint(transform: Transform, point: Point): void {
  const x = point[0] * transform.scale.x, y = point[1] * transform.scale.y, z = point[2] * transform.scale.z;
  const q = transform.rotation;
  const ix = q.w * x + q.y * z - q.z * y;
  const iy = q.w * y + q.z * x - q.x * z;
  const iz = q.w * z + q.x * y - q.y * x;
  const iw = -q.x * x - q.y * y - q.z * z;
  point[0] = transform.position.x + ix * q.w - iw * q.x - iy * q.z + iz * q.y;
  point[1] = transform.position.y + iy * q.w - iw * q.y - iz * q.x + ix * q.z;
  point[2] = transform.position.z + iz * q.w - iw * q.z - ix * q.y + iy * q.x;
}

/** Three actors in a chain; the last holds a component under a spring arm. */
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
  return { world, actor, end };
}

describe("a cable's world point", () => {
  afterAll(() => { setFlagsFromString("--opt"); });

  // First in the file: V8 keeps what it has compiled, and the walk below its top tier could not be measured after another test.
  it("allocates nothing once compiled, and no object a step before that", () => {
    const { world, actor } = chain(), from = [1.5, 2.5, 3.5], out: Point = [0, 0, 0], local: Point = [0, 0, 0];
    const bytes = (worldPoint: typeof cableWorldPoint) => allocatedBytesPerCall(() => { worldPoint(world, actor, null, from, out, local); });
    // The lower tier first: what V8 has compiled once stays compiled.
    setFlagsFromString("--no-opt");
    // Each number worked out is allocated there, in the former walk too, and three more here for the point's last write.
    // An object at each of the walk's three steps would add 192 bytes.
    expect(bytes(cableWorldPoint) - bytes(formerWorldPoint)).toBeLessThan(100);
    setFlagsFromString("--opt");
    expect(bytes(cableWorldPoint)).toBeLessThan(4);
  });

  it("is the former walk's to the last bit, through actors, components and a spring arm", () => {
    const { world, actor, end } = chain(), raw = rawTransforms(59);
    const nodes = [...world.getActors(), ...actor.components];
    let live = 0;
    for (let index = 0; index < 2_000; index += 1) {
      for (const node of nodes) Object.assign(node.transform, raw.transform(index % 4 === 0));
      const from = Object.values(raw.vector(200)), now: Point = [1, 1, 1], nowLocal: Point = [1, 1, 1], was: Point = [2, 2, 2], wasLocal: Point = [2, 2, 2];
      const ok = cableWorldPoint(world, actor, end, from, now, nowLocal);
      expect(formerWorldPoint(world, actor, end, from, was, wasLocal)).toBe(ok);
      if (!sameBits([now, nowLocal], [was, wasLocal])) throw new Error(`World point ${index} changed`);
      if (ok) live += 1;
    }
    expect(live).toBe(2_000);
  });
});
