import { afterEach, expect, it, vi } from "vitest";
import { createPhysicsBackend, type LineTraceOptions, type PhysicsBackend } from "./index";
import { loadHavokModule } from "./havok-loader";

/** Numbers from 0 to 1 that repeat for a seed. */
function random(seed: number): () => number {
  let state = seed;
  return () => (state = (state * 1664525 + 1013904223) >>> 0) / 2 ** 32;
}

type Ball = { body: string; actor: string; x: number; y: number; z: number; radius: number; trigger: boolean };

let backend: PhysicsBackend | null = null;
afterEach(() => {
  vi.restoreAllMocks();
  backend?.dispose();
  backend = null;
});

/** 300 bodies of one to three spheres, some of them triggers, some hosted for another actor. */
async function balls(seed: number): Promise<Ball[]> {
  backend = await createPhysicsBackend({ kind: "3d", gravity: { x: 0, y: 0, z: 0 } });
  const next = random(seed), made: Ball[] = [];
  for (let index = 0; index < 300; index += 1) {
    const at = { x: next() * 2000, y: next() * 300, z: next() * 2000 };
    backend.createBody({ id: `b${index}`, actorId: `a${index}`, motionType: "static", mass: 0, linearDamping: 0, angularDamping: 0, gravityScale: 0,
      transform: { position: at, rotation: { x: 0, y: 0, z: 0, w: 1 } } });
    const count = 1 + Math.floor(next() * 3);
    const own = Array.from({ length: count }, (_, part) => {
      const offset = { x: part * 40, y: 0, z: next() * 40 }, radius = 10 + next() * 60, trigger = next() < 0.3;
      const actor = part > 0 && next() < 0.3 ? `guest${index}` : `a${index}`;
      made.push({ body: `b${index}`, actor, x: at.x + offset.x, y: at.y, z: at.z + offset.z, radius, trigger });
      return { id: `b${index}:${part}`, bodyId: `b${index}`, actorId: actor, shape: { kind: "sphere" as const, radius }, translation: offset,
        friction: 0, restitution: 0, isTrigger: trigger, layer: 1, mask: index % 9 ? 0xffffffff : 0 };
    });
    backend.applyColliderChanges(`b${index}`, { upsert: own, remove: [] });
  }
  backend.step(1 / 60);
  return made;
}

it.each([3, 4])("finds every shape in range, however many there are, and filters them (seed %i)", async (seed) => {
  const made = await balls(seed), next = random(seed + 100);
  const havok = await loadHavokModule();
  const asked = vi.spyOn(havok, "HP_World_PointProximityWithCollector");
  const kept = new Set(made.filter((_, index) => index % 11 === 0).map(({ actor }) => actor));
  const filters: Array<LineTraceOptions | undefined> = [
    undefined, { includeTriggers: false }, { onlyTriggers: true }, { ignoreActorIds: ["a1", "a2", "guest3"] },
    // Past 16 shapes an ignored owner is hidden only once a query reaches it.
    { ignoreActorSet: kept }, { ignoreActorSet: kept, onlyTriggers: true }, { ignoreActorSet: kept, includeTriggers: false },
  ];
  let most = 0, none = 0;
  for (let index = 0; index < 140; index += 1) {
    const at = { x: next() * 2000, y: next() * 300, z: next() * 2000 }, radius = [5, 80, 300, 900][index % 4]!;
    const options = filters[index % filters.length];
    const margins = made.map((ball) => radius + ball.radius - Math.hypot(ball.x - at.x, ball.y - at.y, ball.z - at.z));
    // Havok's 32-bit metres decide a graze: skip a query with one.
    if (margins.some((margin) => Math.abs(margin) < 0.1)) continue;
    const ignored = new Set([...options?.ignoreActorIds ?? [], ...options?.ignoreActorSet ?? []]);
    const expected = new Set(made.filter((ball, at) => margins[at]! > 0 && !ignored.has(ball.actor) &&
      (options?.onlyTriggers ? ball.trigger : options?.includeTriggers !== false || !ball.trigger)).map((ball) => `${ball.actor}@${ball.body}`));
    asked.mockClear();
    const found = backend!.sphereOverlap(at, radius, options);
    const owners = found.actorIds.map((actor, at) => `${actor}@${found.bodyIds[at]}`);
    expect(owners.length).toBe(new Set(owners).size);
    expect([...owners].sort()).toEqual([...expected].sort());
    // Few shapes in range are found in one question to Havok, not one for each.
    if (margins.filter((margin) => margin > 0).length < 32) expect(asked).toHaveBeenCalledTimes(1);
    most = Math.max(most, expected.size);
    if (expected.size === 0) none += 1;
  }
  expect(most).toBeGreaterThan(64);
  expect(none).toBeGreaterThan(5);
  // Nothing a query hid stays hidden.
  const everything = backend!.sphereOverlap({ x: 1000, y: 0, z: 1000 }, 5000);
  expect(new Set(everything.actorIds)).toEqual(new Set(made.map(({ actor }) => actor)));
});
