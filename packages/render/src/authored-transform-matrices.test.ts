import { Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  composeAffineTransform,
  multiplyAffineTransforms,
  shearedActorIds,
  type AffineTransform,
  type SerializedActor,
  type SerializedTransform,
} from "@haptic/core";
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { authoredActorMatrices, authoredActorWorldTransform, authoredTransformMatrix } from "./authored-transform-matrices";

function actor(id: string, parentId: string | null, transform: SerializedTransform): SerializedActor {
  return { id, name: id, classId: "Actor", parentId, transform, visible: true, locked: false, components: [], folderId: null };
}

/** The runtime's pure-TS composition of authored actors, root first. */
function runtimeWorlds(actors: readonly SerializedActor[]): Map<string, AffineTransform> {
  const worlds = new Map<string, AffineTransform>();
  for (const entry of actors) {
    const [px, py, pz] = entry.transform.position;
    const [rx, ry, rz, rw] = entry.transform.rotation;
    const [sx, sy, sz] = entry.transform.scale;
    const local = composeAffineTransform({
      position: { x: px, y: py, z: pz }, rotation: { x: rx, y: ry, z: rz, w: rw }, scale: { x: sx, y: sy, z: sz },
    });
    const parent = entry.parentId ? worlds.get(entry.parentId) : undefined;
    worlds.set(entry.id, parent ? multiplyAffineTransforms(local, parent) : local);
  }
  return worlds;
}

const scale = fc.tuple(fc.double({ min: 0.25, max: 3, noNaN: true }), fc.constantFrom(-1, 1)).map(([value, sign]) => value * sign);
const component = fc.double({ min: -1, max: 1, noNaN: true });
const rotation = fc.tuple(component, component, component, component)
  .filter(([x, y, z, w]) => Math.hypot(x, y, z, w) > 0.1)
  .map(([x, y, z, w]): [number, number, number, number] => {
    const length = Math.hypot(x, y, z, w);
    return [x / length, y / length, z / length, w / length];
  });
const coordinate = fc.double({ min: -10, max: 10, noNaN: true });
const hierarchy = fc.array(fc.record({
  parent: fc.nat(),
  transform: fc.record({
    position: fc.tuple(coordinate, coordinate, coordinate),
    rotation,
    scale: fc.tuple(scale, scale, scale),
  }),
}), { minLength: 2, maxLength: 6 }).map((nodes) => nodes.map((node, index) => {
  const parent = index === 0 ? -1 : (node.parent % (index + 1)) - 1;
  return actor(`actor-${index}`, parent >= 0 ? `actor-${parent}` : null, node.transform);
}));

describe("authored actor matrices", () => {
  it("place a grandchild of a 45 degree child under nonuniform scale at the matrix position", () => {
    const turn: [number, number, number, number] = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
    const actors = [
      actor("parent", null, { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 1, 1] }),
      actor("child", "parent", { position: [0, 0, 0], rotation: turn, scale: [1, 1, 1] }),
      actor("grandchild", "child", { position: [1, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] }),
    ];
    const translation = authoredActorMatrices(actors)(actors[2]!).getTranslation();
    expect(translation.x).toBeCloseTo(1.414214, 6);
    expect(translation.y).toBeCloseTo(0.707107, 6);
    expect(translation.z).toBeCloseTo(0, 12);
    expect(shearedActorIds(actors)).toEqual(["child", "grandchild"]);
  });

  it("flag only attached actors whose axes are oblique", () => {
    const quarter: [number, number, number, number] = [0, 0, Math.SQRT1_2, Math.SQRT1_2];
    const oblique: [number, number, number, number] = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)];
    const actors = [
      actor("stretched", null, { position: [0, 0, 0], rotation: oblique, scale: [2, 1, 1] }),
      actor("quarter", "stretched", { position: [0, 0, 0], rotation: quarter, scale: [1, -3, 1] }),
      actor("uniform", null, { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [2, 2, 2] }),
      actor("turned", "uniform", { position: [0, 0, 0], rotation: oblique, scale: [1, 1, 1] }),
      actor("mirror", null, { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [-1, 1, 1] }),
      actor("mirrored", "mirror", { position: [0, 0, 0], rotation: oblique, scale: [1, 1, 1] }),
      actor("sheared", "stretched", { position: [0, 0, 0], rotation: oblique, scale: [1, 1, 1] }),
      actor("dangling", "missing", { position: [0, 0, 0], rotation: oblique, scale: [1, 1, 1] }),
    ];
    const world = authoredActorMatrices(actors);
    const axes = world(actors[6]!).m;
    // The authored matrix itself is sheared: its X and Y axes are not perpendicular.
    const x = new Vector3(axes[0]!, axes[1]!, axes[2]!), y = new Vector3(axes[4]!, axes[5]!, axes[6]!);
    expect(Math.abs(Vector3.Dot(x, y))).toBeGreaterThan(0.1);
    expect(shearedActorIds(actors)).toEqual(["sheared"]);
  });

  it("detach an actor under a flattened parent at its world position with the chain's rotation", () => {
    const turn = Quaternion.RotationAxis(new Vector3(0, 0, 1), 0.6), tilt = Quaternion.RotationAxis(new Vector3(1, 0, 0), 0.4);
    const quarter = Quaternion.RotationAxis(new Vector3(0, 0, 1), Math.PI / 2);
    const actors = [
      actor("flat", null, { position: [1, 2, 3], rotation: turn.asArray() as [number, number, number, number], scale: [2, 1, 0] }),
      actor("child", "flat", { position: [1, 0, 0], rotation: tilt.asArray() as [number, number, number, number], scale: [1, 3, 1] }),
      actor("mirrored flat", null, { position: [0, 1, 0], rotation: [0, 0, 0, 1], scale: [2, -1, 0] }),
      actor("quarter", "mirrored flat", { position: [1, 0, 0], rotation: quarter.asArray() as [number, number, number, number], scale: [1, 3, 1] }),
    ];
    const world = authoredActorMatrices(actors);
    // A tilt out of the flattened plane has no exact pose: each local axis keeps its world length.
    const detached = authoredActorWorldTransform(actors, actors[1]!);
    const position = world(actors[1]!).getTranslation();
    expect(detached.position).toEqual([expect.closeTo(position.x, 6), expect.closeTo(position.y, 6), expect.closeTo(position.z, 6)]);
    expect(detached.scale).toEqual([expect.closeTo(2, 6), expect.closeTo(3 * Math.cos(0.4), 6), expect.closeTo(Math.sin(0.4), 6)]);
    const expected = turn.multiply(tilt);
    expect(detached.rotation).toEqual(expected.asArray().map((value) => expect.closeTo(value, 6)));
    // A right-angle turn under a flattened, mirrored parent maps every local axis where the attached actor does.
    const attached = Array.from(world(actors[3]!).m);
    const copied = Array.from(authoredTransformMatrix(authoredActorWorldTransform(actors, actors[3]!)).m);
    expect(copied).toEqual(attached.map((value) => expect.closeTo(value, 5)));
  });

  it("match the runtime's matrix composition", async () => {
    await fc.assert(fc.property(hierarchy, (actors) => {
      const authored = authoredActorMatrices(actors);
      const runtime = runtimeWorlds(actors);
      for (const entry of actors) {
        // Babylon matrices hold float32 values.
        const m = authored(entry).m;
        const expected = runtime.get(entry.id)!;
        for (let row = 0; row < 4; row++) {
          for (let column = 0; column < 3; column++) {
            const value = expected[row * 3 + column]!;
            expect(Math.abs(m[row * 4 + column]! - value)).toBeLessThan(1e-5 * Math.max(1, Math.abs(value)));
          }
        }
      }
    }), { numRuns: 200 });
  });
});
