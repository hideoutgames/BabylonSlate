import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { importModel, normalizeModelPayload, type ModelPayload, type ModelSimpleCollider } from "@haptic/assets";
import { boxMesh, sceneGlb, towerGlb, type FixtureNode } from "@haptic/assets/test-support/collision-glb";
import { createMeshComponent } from "@haptic/core";
import { convertObjToGlb } from "./convert-obj-to-glb";
import { convertFbxToGlb } from "./fbx-conversion";
import { attachMeshCollisionDashes } from "./mesh-collision-dashes";
import { loadModelContainer } from "./model-container";
import { createTestEngine } from "./test-support/test-engine";

const handles: Array<ReturnType<typeof createTestEngine>> = [];
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.scene.dispose();
    handle.engine.dispose();
  }
});

async function imported(bytes: Uint8Array): Promise<{ payload: ModelPayload; source: Uint8Array }> {
  const results = await importModel(bytes, { fileName: "rock.glb", existingGuids: new Set() });
  const model = results.find((result) => result.type === "Model")!;
  return { payload: normalizeModelPayload(model.payload), source: model.chunks[0]!.data };
}

function handle() {
  const created = createTestEngine();
  handles.push(created);
  return created;
}

async function drawnMeshes(source: Uint8Array) {
  const { scene } = handle();
  const container = await loadModelContainer(scene, source, "rock.glb");
  container.addAllToScene();
  return { container, drawn: container.meshes.filter((mesh) => mesh.getTotalVertices() > 0) };
}

/** A mesh's vertices as drawn, in centimetres (a preview's Import Scale of 100 applied). */
function drawnVertices(mesh: AbstractMesh): Vector3[] {
  const world = mesh.computeWorldMatrix(true);
  const data = mesh.getPositionData()!;
  return Array.from({ length: data.length / 3 }, (_, i) => Vector3.TransformCoordinates(Vector3.FromArray(data, i * 3), world).scaleInPlace(100));
}

/** The corners of a box, hull or triangle mesh collider in the Model's space. */
function colliderVertices(collider: ModelSimpleCollider): Vector3[] {
  if (collider.kind === "generated") return collider.points!.map(({ x, y, z }) => new Vector3(x, y, z));
  if (collider.kind === "mesh") return Array.from({ length: collider.positions!.length / 3 }, (_, i) => Vector3.FromArray(collider.positions!, i * 3));
  const { x, y, z } = collider.halfExtents!;
  const pose = Matrix.Compose(Vector3.One(), new Quaternion(...collider.rotation), new Vector3(...collider.position));
  return [-x, x].flatMap((i) => [-y, y].flatMap((j) => [-z, z].map((k) => Vector3.TransformCoordinates(new Vector3(i, j, k), pose))));
}

describe("a Model whose file carries collision meshes", () => {
  const turned: Partial<FixtureNode> = { translation: [1, 2, 3], rotation: [0.2, 0.4, 0.1, Math.sqrt(1 - 0.21)], scale: [1, 2, 0.5] };

  it.each([
    { name: "UBX_Rock" }, { name: "UCX_Rock" }, { name: "Rock-colonly" },
    { name: "Convex Rock", extras: { collision: "convex" } }, { name: "Mesh Rock", extras: { collision: "mesh" } },
  ])("loads without $name, whose collision outline lies on the mesh drawn with the same transform", async ({ name, extras }) => {
    const { payload, source } = await imported(sceneGlb([
      { name: "Rock", mesh: boxMesh([1, 0.5, 0.25]), ...turned },
      { name, extras, mesh: boxMesh([1, 0.5, 0.25]), ...turned },
    ]));
    const { container, drawn } = await drawnMeshes(source);
    expect(drawn.map((mesh) => mesh.name)).toEqual(["Rock"]);
    expect([...container.meshes, ...container.transformNodes].some((node) => node.name === name)).toBe(false);

    const owner = new Mesh("owner", handle().scene);
    const component = createMeshComponent("mesh", "box", "simple");
    component.properties.assetGuid = "rock";
    attachMeshCollisionDashes(owner, component, { modelPayloads: new Map([["rock", payload]]) } as Parameters<typeof attachMeshCollisionDashes>[2]);
    const outlines = owner.getChildMeshes(true);
    expect(outlines).toHaveLength(1);
    const rock = drawnVertices(drawn[0]!);
    const shape = colliderVertices(payload.simpleColliders[0]!);
    expect(shape).toHaveLength(8);
    for (const vertex of rock) expect(Math.min(...shape.map((corner) => Vector3.Distance(corner, vertex)))).toBeLessThan(0.01);
    // The outline is dashed: a gap may leave 8 cm of an edge's end out, and a dash is 1.8 cm thick.
    const outline = outlines[0]!.getHierarchyBoundingVectors(true);
    for (const axis of ["x", "y", "z"] as const) {
      expect(Math.abs(outline.min[axis] - Math.min(...rock.map((vertex) => vertex[axis])))).toBeLessThan(10);
      expect(Math.abs(outline.max[axis] - Math.max(...rock.map((vertex) => vertex[axis])))).toBeLessThan(10);
    }
  });

  it("draws a file of Tile3D's as the same file without collision", async () => {
    const [marked, plain] = await Promise.all([true, false].map(async (collision) => {
      const { source } = await imported(towerGlb({ collision }));
      const { container, drawn } = await drawnMeshes(source);
      return {
        nodes: [...container.meshes, ...container.transformNodes].map((node) => node.name).sort(),
        materials: container.materials.map((material) => material.name),
        vertices: drawn.map((mesh) => drawnVertices(mesh).map(String)),
      };
    }));
    // The tower and its arm: two boxes of 12 triangles.
    expect(plain!.vertices.map((vertices) => vertices.length)).toEqual([36, 36]);
    expect(marked).toEqual(plain);
  });

  it("outlines a triangle shape where it bends, so an opening shows, and complex collision by its hull", async () => {
    const { payload, source } = await imported(towerGlb());
    /** The middles of the dashes a Mesh shows; each dash is a box of 24 vertices. */
    const dashes = (mode: "simple" | "complex"): Vector3[] => {
      const owner = new Mesh("owner", handle().scene);
      const component = createMeshComponent("mesh", "box", mode);
      component.properties.assetGuid = "tower";
      attachMeshCollisionDashes(owner, component, { modelPayloads: new Map([["tower", payload]]), modelBytes: new Map([["tower", source]]) } as Parameters<typeof attachMeshCollisionDashes>[2]);
      return owner.getChildMeshes().flatMap((mesh) => {
        const vertices = mesh.getTotalVertices() > 0 ? drawnVertices(mesh) : [];
        return Array.from({ length: vertices.length / 24 }, (_, dash) =>
          vertices.slice(dash * 24, dash * 24 + 24).reduce((sum, vertex) => sum.addInPlace(vertex), Vector3.Zero()).scaleInPlace(1 / 24 / 100));
      });
    };
    // The arch stands from x -700 to -400, and its opening from -600 to -500 is 200 high.
    const arch = dashes("simple").filter(({ x }) => x < -390);
    for (const side of [0, 100]) {
      expect(arch.some(({ x, y, z }) => x > -599 && x < -501 && Math.abs(y - 200) < 1 && Math.abs(z - side) < 1)).toBe(true);
    }
    // No line crosses a flat side: each lies on two of the planes its blocks end at.
    const planes = [[-700, -600, -500, -400], [0, 200, 300], [0, 100]];
    const crossing = arch.filter((dash) => dash.asArray().filter((value, axis) => planes[axis]!.some((plane) => Math.abs(value - plane) < 1)).length < 2);
    expect(crossing).toEqual([]);
    // Complex collision is of the tower and its arm, which end at x -300.
    const complex = dashes("complex");
    expect(complex.length).toBeGreaterThan(0);
    expect(complex.every(({ x }) => x > -310)).toBe(true);
  });

  it("loads a file that requires the glTF physics extensions", async () => {
    const { payload, source } = await imported(sceneGlb([
      { name: "Rock", mesh: boxMesh([1, 1, 1]), extensions: { KHR_physics_rigid_bodies: { collider: { geometry: { shape: 0 } } } } },
    ], {
      extensionsUsed: ["KHR_physics_rigid_bodies", "KHR_implicit_shapes"],
      extensionsRequired: ["KHR_physics_rigid_bodies", "KHR_implicit_shapes"],
      extensions: { KHR_implicit_shapes: { shapes: [{ type: "sphere", sphere: { radius: 1 } }] } },
    }));
    expect(payload.simpleColliders).toMatchObject([{ kind: "sphere", radius: 100 }]);
    expect((await drawnMeshes(source)).drawn.map((mesh) => mesh.name)).toEqual(["Rock"]);
  });
});

/** A box as OBJ or FBX faces: 1-based corners, counter-clockwise from outside. */
const QUADS = [[1, 4, 3, 2], [5, 6, 7, 8], [1, 5, 8, 4], [2, 3, 7, 6], [4, 8, 7, 3], [1, 2, 6, 5]];

describe("collision meshes in files converted to GLB", () => {
  it("reads an OBJ object's name", async () => {
    const object = (name: string, half: [number, number, number], first: number) => {
      const { positions } = boxMesh(half, [0, 1, 0]);
      return [`o ${name}`, ...Array.from({ length: 8 }, (_, i) => `v ${positions.slice(i * 3, i * 3 + 3).join(" ")}`),
        ...QUADS.map((quad) => `f ${quad.map((corner) => corner + first).join(" ")}`)].join("\n");
    };
    const engine = new NullEngine();
    try {
      const glb = await convertObjToGlb(new TextEncoder().encode(`${object("Rock", [1, 1, 1], 0)}\n${object("UBX_Rock", [1, 2, 3], 8)}\n`), { engine, fileName: "rock.obj" });
      const { payload, source } = await imported(glb);
      expect(payload.simpleColliders).toMatchObject([{ kind: "box", name: "UBX_Rock" }]);
      expect(Object.values(payload.simpleColliders[0]!.halfExtents!).map(Math.round)).toEqual([100, 200, 300]);
      expect(payload.simpleColliders[0]!.position.map((value) => Math.round(value) + 0)).toEqual([0, 100, 0]);
      expect((await drawnMeshes(source)).drawn.map((mesh) => mesh.name)).toEqual(["Rock"]);
    } finally {
      engine.dispose();
    }
  });

  it("reads an FBX model's name, in the file's units", async () => {
    const model = (id: number, name: string, half: [number, number, number]) => {
      const { positions } = boxMesh(half);
      return `
  Geometry: ${id}, "Geometry::${name}", "Mesh" {
    Vertices: *24 { a: ${positions.join(",")} }
    PolygonVertexIndex: *24 { a: ${QUADS.flatMap(([a, b, c, d]) => [a! - 1, b! - 1, c! - 1, -d!]).join(",")} }
    GeometryVersion: 124
  }
  Model: ${id + 1}, "Model::${name}", "Mesh" {
    Version: 232
    Properties70:  { P: "Lcl Translation", "Lcl Translation", "", "A",0,50,0 }
  }`;
    };
    // An FBX of centimetres (UnitScaleFactor 1), Y up.
    const fbx = `; FBX 7.4.0 project file
FBXHeaderExtension:  { FBXHeaderVersion: 1003 FBXVersion: 7400 }
GlobalSettings:  { Version: 1000
  Properties70:  {
    P: "UpAxis", "int", "Integer", "",1
    P: "UpAxisSign", "int", "Integer", "",1
    P: "FrontAxis", "int", "Integer", "",2
    P: "FrontAxisSign", "int", "Integer", "",1
    P: "CoordAxis", "int", "Integer", "",0
    P: "CoordAxisSign", "int", "Integer", "",1
    P: "UnitScaleFactor", "double", "Number", "",1
  }
}
Objects:  {${model(10, "Rock", [20, 20, 20])}${model(20, "UBX_Rock", [10, 20, 30])}
}
Connections:  {
  C: "OO",11,0
  C: "OO",10,11
  C: "OO",21,0
  C: "OO",20,21
}
`;
    const { payload, source } = await imported(await convertFbxToGlb({ name: "rock.fbx", bytes: new TextEncoder().encode(fbx) }));
    expect(payload.simpleColliders).toMatchObject([{ kind: "box", name: "UBX_Rock" }]);
    expect(Object.values(payload.simpleColliders[0]!.halfExtents!).map(Math.round)).toEqual([10, 20, 30]);
    expect(payload.simpleColliders[0]!.position.map((value) => Math.round(value) + 0)).toEqual([0, 50, 0]);
    expect((await drawnMeshes(source)).drawn.map((mesh) => mesh.name)).toEqual(["Rock"]);
  });
});
