import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import {
  multiplyQuatsRaw,
  AFFINE_SHEAR_TOLERANCE,
  composeAffineTransform,
  createAffineTransform,
  decomposeAffineTransform,
  invertAffineTransform,
  multiplyAffineTransforms,
  type AffineTransform,
  type Quat,
  type Transform,
} from "@haptic/core";
import { ClassRegistry, World, type Actor } from "@haptic/object-model";
import {
  actorChainWorldTransform,
  actorWorldTransform,
  composeActorWorldTransforms,
  composeParentChildTransform,
  actorGuidIndex,
  relativeTransform,
  rotateVector,
  transformPointInto,
  WorldTransformComposer,
} from "./actor-world-transform";
import { rawTransforms, sameBits } from "./testing/raw-transforms";

type Node = { parent: number; transform: Transform };

const S = Math.SQRT1_2;
const quarterTurns: Quat[] = [
  { x: S, y: 0, z: 0, w: S },
  { x: 0, y: S, z: 0, w: S },
  { x: 0, y: 0, z: S, w: S },
];

function transform(
  position: [number, number, number],
  rotation: Quat,
  scale: [number, number, number],
): Transform {
  return {
    position: { x: position[0], y: position[1], z: position[2] },
    rotation,
    scale: { x: scale[0], y: scale[1], z: scale[2] },
  };
}

function spawnHierarchy(nodes: readonly Node[]): Actor[] {
  const world = new World({ seed: 1, dt: 1 / 60, classRegistry: new ClassRegistry() });
  return nodes.map((node, index) => {
    const actor = world.createActor({
      classId: "Actor",
      guid: `actor-${index}`,
      transform: structuredClone(node.transform),
      variables: node.parent >= 0 ? { parentId: `actor-${node.parent}` } : {},
    });
    world.spawnActorNow(actor);
    return actor;
  });
}

/** Authored world matrices: each local matrix times its parent's world matrix. */
function authoredWorlds(nodes: readonly Node[]): AffineTransform[] {
  const worlds: AffineTransform[] = [];
  nodes.forEach((node, index) => {
    const local = composeAffineTransform(node.transform);
    worlds[index] = node.parent >= 0 ? multiplyAffineTransforms(local, worlds[node.parent]!) : local;
  });
  return worlds;
}

function expectMatrixClose(actual: AffineTransform, expected: AffineTransform, rows = [0, 1, 2, 3], slack = 0): void {
  for (const row of rows) {
    for (let column = 0; column < 3; column++) {
      const index = row * 3 + column;
      const tolerance = 1e-9 * Math.max(1, Math.abs(expected[index]!)) + slack;
      expect(Math.abs(actual[index]! - expected[index]!)).toBeLessThan(tolerance);
    }
  }
}

const sign = fc.constantFrom(-1, 1);
const signedScale = fc.tuple(fc.double({ min: 0.25, max: 3, noNaN: true }), sign).map(([value, s]) => value * s);
const position = fc.double({ min: -10, max: 10, noNaN: true });
const axisAlignedRotation = fc
  .array(fc.constantFrom(...quarterTurns), { maxLength: 3 })
  .map((turns) => turns.reduce(multiplyQuatsRaw, { x: 0, y: 0, z: 0, w: 1 }));
const component = fc.double({ min: -1, max: 1, noNaN: true });
const anyRotation = fc
  .tuple(component, component, component, component)
  .filter(([x, y, z, w]) => Math.hypot(x, y, z, w) > 0.1)
  .map(([x, y, z, w]) => {
    const length = Math.hypot(x, y, z, w);
    return { x: x / length, y: y / length, z: z / length, w: w / length };
  });

function hierarchy(rotation: fc.Arbitrary<Quat>): fc.Arbitrary<Node[]> {
  return fc
    .array(
      fc.record({
        parent: fc.nat(),
        transform: fc
          .tuple(fc.tuple(position, position, position), rotation, fc.tuple(signedScale, signedScale, signedScale))
          .map(([p, r, s]) => transform(p, r, s)),
      }),
      { minLength: 2, maxLength: 6 },
    )
    // Each actor attaches to an earlier one (or none), so hierarchies are acyclic.
    .map((nodes) => nodes.map((node, index) => ({ ...node, parent: index === 0 ? -1 : (node.parent % (index + 1)) - 1 })));
}

describe("actor world transforms match the authored matrices", () => {
  it("permutes nonuniform parent scale onto a quarter-turned child", () => {
    // Parent scale (2, 1, 1); the child is turned 90 degrees about Z.
    const actors = spawnHierarchy([
      { parent: -1, transform: transform([0, 0, 0], { x: 0, y: 0, z: 0, w: 1 }, [2, 1, 1]) },
      { parent: 0, transform: transform([0, 0, 0], { x: 0, y: 0, z: S, w: S }, [1, 1, 1]) },
    ]);
    const index = actorGuidIndex(actors);
    const world = composeActorWorldTransforms((guid) => index.get(guid), [actors[1]!]).get("actor-1")!;
    expect(world.rotation).toEqual({ x: 0, y: 0, z: S, w: S });
    expect(world.scale.x).toBeCloseTo(1, 12);
    expect(world.scale.y).toBeCloseTo(2, 12);
    expect(world.scale.z).toBeCloseTo(1, 12);
    // Local X lands on world +Y with length 1; local Y on world -X with length 2.
    expectMatrixClose(composeAffineTransform(world), Float64Array.of(0, 1, 0, -2, 0, 0, 0, 0, 1, 0, 0, 0));
  });

  it("keeps descendants of a sheared actor exact and reports each sheared actor", () => {
    // Parent scale (2, 1, 1), a child turned 45 degrees about Z, and a grandchild at local (1, 0, 0).
    const actors = spawnHierarchy([
      { parent: -1, transform: transform([0, 0, 0], { x: 0, y: 0, z: 0, w: 1 }, [2, 1, 1]) },
      { parent: 0, transform: transform([0, 0, 0], { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) }, [1, 1, 1]) },
      { parent: 1, transform: transform([1, 0, 0], { x: 0, y: 0, z: 0, w: 1 }, [1, 1, 1]) },
    ]);
    const sheared: string[] = [];
    const index = actorGuidIndex(actors);
    const worlds = composeActorWorldTransforms((guid) => index.get(guid), actors, (actor) => sheared.push(actor.guid));
    const grandchild = worlds.get("actor-2")!.position;
    expect(grandchild.x).toBeCloseTo(1.414214, 6);
    expect(grandchild.y).toBeCloseTo(0.707107, 6);
    expect(grandchild.z).toBeCloseTo(0, 12);
    expect(sheared).toEqual(["actor-1", "actor-2"]);
    const chained = actorWorldTransform(actors[2]!, index)!.position;
    expect(chained.x).toBeCloseTo(1.414214, 6);
    expect(chained.y).toBeCloseTo(0.707107, 6);
  });

  it("composes axis-aligned hierarchies with signed nonuniform scale exactly", async () => {
    await fc.assert(
      fc.property(hierarchy(axisAlignedRotation), (nodes) => {
        const actors = spawnHierarchy(nodes);
        const expected = authoredWorlds(nodes);
        const index = actorGuidIndex(actors);
        const sheared: Actor[] = [];
        const worlds = composeActorWorldTransforms((guid) => index.get(guid), actors, (actor) => sheared.push(actor));
        expect(sheared).toEqual([]);
        actors.forEach((actor, i) => {
          expectMatrixClose(composeAffineTransform(worlds.get(actor.guid)!), expected[i]!);
          expectMatrixClose(composeAffineTransform(actorWorldTransform(actor, index)!), expected[i]!);
        });
      }),
      { numRuns: 200 },
    );
  });

  it("keeps every position exact through oblique hierarchies", async () => {
    await fc.assert(
      fc.property(hierarchy(anyRotation), (nodes) => {
        const actors = spawnHierarchy(nodes);
        const expected = authoredWorlds(nodes);
        const index = actorGuidIndex(actors);
        const worlds = composeActorWorldTransforms((guid) => index.get(guid), actors);
        // A basis within AFFINE_SHEAR_TOLERANCE of orthogonal counts as shear-free
        // and continues through its decomposed pose, so descendants may drift by
        // that tolerance times their lever arm (bounded here by the hierarchy's
        // largest world offset). Composition bugs differ by O(1).
        const extent = Math.max(1, ...expected.flatMap((world) => [world[9]!, world[10]!, world[11]!].map(Math.abs)));
        const slack = 10 * AFFINE_SHEAR_TOLERANCE * extent;
        actors.forEach((actor, i) => {
          expectMatrixClose(composeAffineTransform(worlds.get(actor.guid)!), expected[i]!, [3], slack);
          expectMatrixClose(composeAffineTransform(actorWorldTransform(actor, index)!), expected[i]!, [3], slack);
        });
      }),
      { numRuns: 200 },
    );
  });
});

it("hands out poses of plain objects, attached and sheared ones too, as a save or a comparison needs them", () => {
  // The second is sheared under the first's scale, so the third composes through its exact matrix.
  const actors = spawnHierarchy([
    { parent: -1, transform: transform([1, 2, 3], { x: 0, y: 0, z: 0, w: 1 }, [2, 1, 1]) },
    { parent: 0, transform: transform([4, 5, 6], { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) }, [1, 1, 1]) },
    { parent: 1, transform: transform([1, 0, 0], { x: 0, y: 0, z: 0, w: 1 }, [1, 1, 1]) },
  ]);
  const index = actorGuidIndex(actors), attached = actors.slice(1);
  const handed = [
    ...composeActorWorldTransforms((guid) => index.get(guid), actors).values(),
    ...attached.map((actor) => actorWorldTransform(actor, index)!),
    ...attached.map((actor) => actorChainWorldTransform(actor, (guid) => index.get(guid))!),
  ];
  for (const { position, rotation, scale } of handed) for (const part of [position, rotation, scale]) expect(Object.getPrototypeOf(part)).toBe(Object.prototype);
});

describe("WorldTransformComposer", () => {
  /** Fresh composition of the live world, with the actors it reports sheared. */
  function freshPoses(world: World): { poses: Map<string, Transform>; sheared: string[] } {
    const sheared: string[] = [];
    const poses = composeActorWorldTransforms((guid) => world.findActor(guid), world.getActors(), (actor) => sheared.push(actor.guid));
    return { poses, sheared };
  }

  function composeLive(composer: WorldTransformComposer, world: World) {
    const sheared: string[] = [];
    const poses = composer.compose((guid) => world.findActor(guid), world.getActors(), (actor) => sheared.push(actor.guid));
    return { poses, sheared };
  }

  // Reusing a composer every publish replaces per-actor allocation (about
  // eight objects per actor per frame) with in-place writes; no timing is asserted.
  it("rewrites the same pose objects in place and matches a fresh composition exactly", async () => {
    // Each actor's transform before and after an edit, so shear can appear or vanish between passes.
    const edited = hierarchy(anyRotation).chain((nodes) =>
      fc.tuple(fc.constant(nodes), fc.array(fc.tuple(fc.tuple(position, position, position), anyRotation,
        fc.tuple(signedScale, signedScale, signedScale)).map(([p, r, s]) => transform(p, r, s)),
      { minLength: nodes.length, maxLength: nodes.length })));
    await fc.assert(
      fc.property(edited, ([nodes, next]) => {
        const actors = spawnHierarchy(nodes);
        const world = actors[0]!.world as World;
        const composer = new WorldTransformComposer();
        const first = composeLive(composer, world);
        // toEqual compares numbers with Object.is, so poses must be bit-identical.
        expect(first).toEqual(freshPoses(world));
        const objects = new Map(first.poses);

        const again = composeLive(composer, world);
        expect(again).toEqual(freshPoses(world));
        for (const [guid, pose] of again.poses) expect(pose).toBe(objects.get(guid));

        actors.forEach((actor, index) => { actor.transform = structuredClone(next[index]!); });
        const moved = composeLive(composer, world);
        expect(moved).toEqual(freshPoses(world));
        for (const [guid, pose] of moved.poses) expect(pose).toBe(objects.get(guid));
      }),
      { numRuns: 200 },
    );
  });

  it("releases poses of removed actors and composes a returning guid afresh", () => {
    const actors = spawnHierarchy([
      { parent: -1, transform: transform([1, 2, 3], { x: 0, y: 0, z: 0, w: 1 }, [2, 1, 1]) },
      { parent: 0, transform: transform([1, 0, 0], { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) }, [1, 1, 1]) },
      { parent: 1, transform: transform([0, 1, 0], { x: 0, y: 0, z: 0, w: 1 }, [1, 1, 1]) },
    ]);
    const world = actors[0]!.world as World;
    const composer = new WorldTransformComposer();
    expect([...composeLive(composer, world).poses.keys()].sort()).toEqual(["actor-0", "actor-1", "actor-2"]);

    world.destroyActor("actor-1");
    world.destroyActor("actor-2");
    world.flushPending();
    const remaining = composeLive(composer, world);
    expect([...remaining.poses.keys()]).toEqual(["actor-0"]);
    expect(remaining).toEqual(freshPoses(world));

    // A new actor reusing a released guid (now unrotated, so unsheared) composes from scratch.
    world.spawnActorNow(world.createActor({
      classId: "Actor",
      guid: "actor-1",
      transform: transform([0, 0, 4], { x: 0, y: 0, z: 0, w: 1 }, [1, 1, 1]),
      variables: { parentId: "actor-0" },
    }));
    const returned = composeLive(composer, world);
    expect(returned).toEqual(freshPoses(world));
    expect(returned.sheared).toEqual([]);
  });
});

describe("relativeTransform", () => {
  it("inverts a mirrored parent with an oblique child", () => {
    const parent = transform([1, 2, 3], { x: 0, y: S, z: 0, w: S }, [-2, 2, 2]);
    const local = transform([0.5, -1, 2], { x: 0, y: 0, z: Math.sin(Math.PI / 8), w: Math.cos(Math.PI / 8) }, [1, 3, -1]);
    const world = composeParentChildTransform(parent, local);
    const back = relativeTransform(parent, world, local)!;
    expectMatrixClose(composeAffineTransform(back), composeAffineTransform(local));
    expect(back.scale.x).toBeCloseTo(1, 12);
    expect(back.scale.y).toBeCloseTo(3, 12);
    expect(back.scale.z).toBeCloseTo(-1, 12);
  });

  it("inverts axis-aligned children of nonuniform parents", async () => {
    const pose = fc
      .tuple(fc.tuple(position, position, position), fc.tuple(signedScale, signedScale, signedScale))
      .chain(([p, s]) => axisAlignedRotation.map((r) => transform(p, r, s)));
    await fc.assert(
      fc.property(pose, pose, (parent, local) => {
        const back = relativeTransform(parent, composeParentChildTransform(parent, local), local)!;
        expectMatrixClose(composeAffineTransform(back), composeAffineTransform(local));
        for (const axis of ["x", "y", "z"] as const) expect(back.scale[axis]).toBeCloseTo(local.scale[axis], 9);
      }),
      { numRuns: 200 },
    );
  });
});

/** The poses' own arithmetic before they took core's, by which each caller below is held to its former numbers. */
const former = {
  rotate({ x, y, z, w }: Quat, v: Transform["position"]): Transform["position"] {
    const ix = w * v.x + y * v.z - z * v.y;
    const iy = w * v.y + z * v.x - x * v.z;
    const iz = w * v.z + x * v.y - y * v.x;
    const iw = -x * v.x - y * v.y - z * v.z;
    return { x: ix * w + iw * -x + iy * -z - iz * -y, y: iy * w + iw * -y + iz * -x - ix * -z, z: iz * w + iw * -z + ix * -y - iy * -x };
  },
  multiply(a: Quat, b: Quat): Quat {
    return {
      x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
      y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
      z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
      w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
    };
  },
  inverse({ x, y, z, w }: Quat): Quat {
    const lengthSquared = x * x + y * y + z * z + w * w;
    return lengthSquared === 0 ? { x: 0, y: 0, z: 0, w: 1 } : { x: -x / lengthSquared, y: -y / lengthSquared, z: -z / lengthSquared, w: w / lengthSquared };
  },
  compose(parent: Transform, local: Transform): Transform {
    const { x: sx, y: sy, z: sz } = parent.scale, r = local.rotation;
    if ((sx === sy && sy === sz) || (r.x === 0 && r.y === 0 && r.z === 0)) {
      const turned = former.rotate(parent.rotation, { x: local.position.x * sx, y: local.position.y * sy, z: local.position.z * sz });
      return {
        position: { x: parent.position.x + turned.x, y: parent.position.y + turned.y, z: parent.position.z + turned.z },
        rotation: former.multiply(parent.rotation, r),
        scale: { x: sx * local.scale.x, y: sy * local.scale.y, z: sz * local.scale.z },
      };
    }
    const out = blank();
    decomposeAffineTransform(multiplyAffineTransforms(composeAffineTransform(local), composeAffineTransform(parent)), former.multiply(parent.rotation, r), out,
      { x: sx * local.scale.x, y: sy * local.scale.y, z: sz * local.scale.z });
    return out;
  },
  relative(parent: Transform, world: Transform): Transform | null {
    const { x: sx, y: sy, z: sz } = parent.scale, inverse = former.inverse(parent.rotation);
    if (sx === sy && sy === sz) {
      const offset = former.rotate(inverse, { x: world.position.x - parent.position.x, y: world.position.y - parent.position.y, z: world.position.z - parent.position.z });
      return {
        position: { x: offset.x / sx, y: offset.y / sx, z: offset.z / sx },
        rotation: former.multiply(inverse, world.rotation),
        scale: { x: world.scale.x / sx, y: world.scale.y / sx, z: world.scale.z / sx },
      };
    }
    const inverted = createAffineTransform();
    if (!invertAffineTransform(composeAffineTransform(parent), inverted)) return null;
    const out = blank();
    decomposeAffineTransform(multiplyAffineTransforms(composeAffineTransform(world), inverted), former.multiply(inverse, world.rotation), out,
      { x: world.scale.x * sx, y: world.scale.y * sy, z: world.scale.z * sz });
    return out;
  },
  /** The cables' and the dynamic mesh collision's, before they shared one: the position first in each sum. */
  point({ position: p, rotation: q, scale }: Transform, point: Transform["position"]): Transform["position"] {
    const x = point.x * scale.x, y = point.y * scale.y, z = point.z * scale.z;
    const ix = q.w * x + q.y * z - q.z * y, iy = q.w * y + q.z * x - q.x * z, iz = q.w * z + q.x * y - q.y * x, iw = -q.x * x - q.y * y - q.z * z;
    return { x: p.x + ix * q.w - iw * q.x - iy * q.z + iz * q.y, y: p.y + iy * q.w - iw * q.y - iz * q.x + ix * q.z, z: p.z + iz * q.w - iw * q.z - ix * q.y + iy * q.x };
  },
};
const blank = (): Transform => ({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } });

describe("the poses' numbers, to the last bit as they were", () => {
  it.each([["a uniform", true], ["a sheared", false]])("composes under %s parent and takes the pose back", (_name, uniform) => {
    const raw = rawTransforms(uniform ? 41 : 43);
    let taken = 0;
    for (let index = 0; index < 5_000; index += 1) {
      const parent = raw.transform(uniform), local = raw.transform();
      if (!sameBits(composeParentChildTransform(parent, local), former.compose(parent, local))) throw new Error(`Composition ${index} changed`);
      const now = relativeTransform(parent, local), was = former.relative(parent, local);
      if (now === null || was === null) expect(now).toBe(was);
      else if (sameBits(now, was)) taken += 1;
      else throw new Error(`Relative pose ${index} changed`);
    }
    expect(taken).toBeGreaterThan(4_000);
  });

  it("turns a vector", () => {
    const raw = rawTransforms(47);
    for (let index = 0; index < 5_000; index += 1) {
      const rotation = raw.rotation(), vector = raw.vector(200);
      if (!sameBits(rotateVector(rotation, vector), former.rotate(rotation, vector))) throw new Error(`Vector ${index} changed`);
    }
  });

  it("takes a point through a transform, in place too", () => {
    const raw = rawTransforms(53);
    for (let index = 0; index < 5_000; index += 1) {
      const through = raw.transform(index % 4 === 0), point = raw.vector(200), was = former.point(through, point), out = { x: 0, y: 0, z: 0 };
      transformPointInto(through, point, out);
      transformPointInto(through, point, point);
      if (!sameBits(out, was) || !sameBits(point, was)) throw new Error(`Point ${index} changed`);
    }
  });
});

describe("transformPointInto", () => {
  it("scales a point, then turns it, then moves it", () => {
    // A quarter turn about Y takes +X to -Z.
    const out = { x: 0, y: 0, z: 0 };
    transformPointInto(transform([10, 20, 30], { x: 0, y: S, z: 0, w: S }, [2, 1, 1]), { x: 3, y: 4, z: 0 }, out);
    expect(out.x).toBeCloseTo(10);
    expect(out.y).toBeCloseTo(24);
    expect(out.z).toBeCloseTo(24);
  });
});
