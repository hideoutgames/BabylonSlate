/**
 * Test-build-only proof of the frame Normal Map bends in: a flat-coloured map on quads seen front-on through the
 * production scene view, with the node's Normal as the colour. Each quad's stored tangents are given on purpose, unlike
 * the ones its positions and UVs give, plain and through a mirrored scale, instances and thin instances (mirrored ones
 * too), bones, morph targets and a Lattice cage. A second proof lights the bent quads, on both their sides, and a third
 * draws one-sided ones that a cage mirrors from the front and from behind.
 */
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Engine } from "@babylonjs/core/Engines/engine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import "@babylonjs/core/Engines/Extensions/engine.readTexture";
import type { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Color4 } from "@babylonjs/core/Maths/math.color";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTarget } from "@babylonjs/core/Morph/morphTarget";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import "@babylonjs/core/Meshes/thinInstanceMesh";
import { Scene } from "@babylonjs/core/scene";
import { normalizeRenderEffectsSettings, normalizeRenderingQuality } from "@haptic/core";
import { applyAuthoredLightProperties, compileMaterialPlan, disposeMeshLatticeDeformer, setMeshLatticeDeformer, setSceneRenderSettings } from "@haptic/render";
import { sceneShadowController, setSceneBindsPreviousEffects, setUnlitMaterial, type SpatialEffectsGraph } from "@haptic/render/editor-proofs";
import { ForwardSceneFrameGraph } from "@haptic/render/framegraph-forward-scene";
import { SceneRenderCoordinator } from "@haptic/render/scene-render-coordinator";
import { createDefaultMaterialDocument, lowerMaterialDocument, materialPinDefaultPropertyKey } from "@haptic/shader-graph";
import "@haptic/render/babylon-registrations";

const SIZE = 64;
/** The map's one colour: a bend toward +U and, less, toward the image's top. */
const PACKED = [0.8, 0.65, 0.85] as const;

type Tangent = readonly [number, number, number, number];
interface Shape {
  name: string;
  tangent: Tangent | null;
  scale?: [number, number, number];
  through?: "instance" | "bone" | "two bones" | "morph" | "bending morph" | "lattice" | "mirroring lattice";
  /** The instance's own scale, which it would otherwise take from its mesh. */
  instanceScale?: [number, number, number];
  /** One thin instance for each entry, side by side, by its own scale. */
  thin?: readonly (readonly [number, number, number])[];
  /** The map's UV, wired into the node: twice the mesh's own, or the mesh's own as it is. */
  uv?: "tiled" | "own";
  behind?: true;
}
const along = (degrees: number, handedness: number): Tangent => [Math.cos(degrees * Math.PI / 180), Math.sin(degrees * Math.PI / 180), 0, handedness];
/** Babylon's quad faces its -Z with U along X and V, which grows away from the image's top, along Y. */
const OWN: Tangent = [1, 0, 0, 1];
const SHAPES: readonly Shape[] = [
  { name: "no tangents", tangent: null },
  { name: "tangents as the UVs give", tangent: OWN },
  { name: "turned in the surface", tangent: along(40, 1) },
  { name: "other handedness", tangent: along(40, -1) },
  { name: "turned, back face", tangent: along(40, 1), behind: true },
  { name: "no tangents, back face", tangent: null, behind: true },
  { name: "tangents as the UVs give, back face", tangent: OWN, behind: true },
  { name: "turned, scale -1", tangent: along(40, 1), scale: [-1, 1, 1] },
  { name: "no tangents, scale -1", tangent: null, scale: [-1, 1, 1] },
  { name: "tangents as the UVs give, scale -1", tangent: OWN, scale: [-1, 1, 1] },
  { name: "turned, instance", tangent: along(40, 1), through: "instance" },
  { name: "turned, bone", tangent: along(40, 1), through: "bone" },
  { name: "turned, morph target", tangent: OWN, through: "morph" },
  { name: "turned, a map with its own UV", tangent: along(40, 1), uv: "tiled" },
  { name: "turned, the UV node wired in", tangent: along(40, 1), uv: "own" },
  { name: "turned, two bones", tangent: along(40, 1), through: "two bones" },
  { name: "other handedness, two bones, scale -1", tangent: along(40, -1), through: "two bones", scale: [-1, 1, 1] },
  { name: "turned, instance, its scale -1", tangent: along(40, 1), through: "instance", instanceScale: [-1, 1, 1] },
  { name: "turned, scale -1, instance not mirrored", tangent: along(40, 1), through: "instance", scale: [-1, 1, 1], instanceScale: [1, 1, 1] },
  { name: "turned, thin instance, its scale -1", tangent: along(40, 1), thin: [[-1, 1, 1]] },
  { name: "no tangents, thin instance, its scale -1", tangent: null, thin: [[-1, 1, 1]] },
  { name: "turned, thin instances, one of them mirrored", tangent: along(40, 1), thin: [[1, 1, 1], [1, -1, 1]] },
  { name: "turned, scale -1, thin instances, one of them mirrored", tangent: along(40, 1), scale: [-1, 1, 1], thin: [[1, 1, 1], [-1, 1, 1]] },
  { name: "turned, morph target that bends the surface", tangent: along(40, 1), through: "bending morph" },
  { name: "turned, lattice", tangent: along(40, 1), through: "lattice" },
  { name: "turned, lattice that mirrors", tangent: along(40, 1), through: "mirroring lattice" },
  { name: "no tangents, lattice that mirrors", tangent: null, through: "mirroring lattice" },
  { name: "turned, scale -1, lattice that mirrors it back", tangent: along(40, 1), scale: [-1, 1, 1], through: "mirroring lattice" },
  { name: "no tangents, scale -1, lattice that mirrors it back", tangent: null, scale: [-1, 1, 1], through: "mirroring lattice" },
];
/** Two bones hold every vertex, the second bent this far from its bind pose about an axis of no one's own. */
const BEND = Matrix.RotationAxis(new Vector3(0.3, 1, 0.2).normalize(), -70 * Math.PI / 180);
const BEND_WEIGHT = 0.6;
/** What the cages do to the mesh's own space, by rows (what X, Y and Z become), as Babylon's matrices are. */
const SHEAR = Matrix.FromValues(1.5, 0, 0.2, 0, 0.25, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1);
const MIRROR = Matrix.Scaling(-1, 1, 1);
/** It keeps the UV axes square, as the direction expected without stored tangents takes them to be. */
const TURN = Matrix.RotationZ(25 * Math.PI / 180);
/** How the lit quads are mirrored: by the mesh's X scale, by a cage, by both (which cancel), or by neither. */
const LIT_BY: readonly (readonly [name: string, scale: number, turn: Matrix | null])[] = [
  ["", 1, null], [", scale -1", -1, null], [", lattice that turns", 1, TURN], [", lattice that mirrors", 1, MIRROR], [", scale -1, lattice that mirrors it back", -1, MIRROR],
];
/** `from` turned into `to` by `amount`, each value on its own, as skinning and morph targets blend. */
const blend = (from: Matrix, to: Matrix, amount: number) => Matrix.FromArray(from.asArray().map((value, index) => value + (to.m[index]! - value) * amount));

/** A cage around the quad that takes its space through `turn`, by `strength`. */
function cage(turn: Matrix, strength = 1) {
  const reach = 60, offsets: number[] = [];
  for (const z of [-reach, reach]) for (const y of [-reach, reach]) for (const x of [-reach, reach]) {
    const corner = new Vector3(x, y, z);
    offsets.push(...Vector3.TransformNormal(corner, turn).subtract(corner).asArray());
  }
  return { enabled: true, resolution: [2, 2, 2] as [number, number, number], strength, offsets, fitToMesh: false,
    boundsMin: [-reach, -reach, -reach] as [number, number, number], boundsMax: [reach, reach, reach] as [number, number, number] };
}

/**
 * The map's normal along a quad's `[x, y, z, handedness]`, carried to the world by `matrix`: the tangent goes along with
 * the surface, the normal stays square to it, and a matrix that mirrors turns the handedness over.
 */
function bentNormal([x, y, z, handedness]: Tangent, matrix: Matrix): number[] {
  const normal = Vector3.TransformNormal(new Vector3(0, 0, -1), Matrix.Transpose(Matrix.Invert(matrix))).normalize();
  const along = Vector3.TransformNormal(new Vector3(x, y, z), matrix);
  const t = along.subtract(normal.scale(Vector3.Dot(normal, along))).normalize();
  const b = Vector3.Cross(normal, t).scale(matrix.determinant() < 0 ? -handedness : handedness);
  const [r, g, up] = PACKED.map((value) => value * 2 - 1) as [number, number, number];
  return t.scale(r).add(b.scale(g)).add(normal.scale(up)).normalize().asArray();
}

/** Babylon encodes an Engine without `useExactSrgbConversions`, as this one is, by a power alone. */
const linear = (byte: number) => (byte / 255) ** 2.2;
/** The turn a bone and a morph target add, about the quad's facing. */
const POSE = 25 * Math.PI / 180;

function material(scene: Scene, uv: "none" | "tiled" | "own", lit = false, { twoSided = true, polished = false } = {}) {
  const doc = createDefaultMaterialDocument("Normal");
  if (!lit) doc.shadingModel = "unlit";
  doc.twoSided = twoSided;
  doc.edges = doc.edges.filter((edge) => edge.targetNodeId !== "output");
  const node = (id: string, type: string, defaults: Record<string, readonly number[]> = {}) =>
    doc.nodes.push({ id, type, position: { x: 0, y: 0 }, properties: Object.fromEntries(Object.entries(defaults).map(([pin, value]) => [materialPinDefaultPropertyKey(pin), [...value]])) });
  const wire = (sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string) =>
    doc.edges.push({ id: `${sourceNodeId}-${targetNodeId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId });
  node("bump", "shading.normalMap", { packed: PACKED });
  if (lit) {
    const output = doc.nodes.find((entry) => entry.id === "output")!.properties;
    // Rough, without a reflection of its own: what is left is as bright as the light is square to it.
    for (const [pin, value] of [["baseColor", [0.8, 0.8, 0.8]], ["roughness", [polished ? 0.05 : 1]], ["specular", [0]], ["metallic", [polished ? 1 : 0]]] as const) output[materialPinDefaultPropertyKey(pin)] = [...value];
    wire("bump", "normal", "output", "normal");
  } else {
    node("half", "math.multiply", { b: [0.5] });
    node("shown", "math.add", { b: [0.5] });
    wire("bump", "normal", "half", "a");
    wire("half", "out", "shown", "a");
    wire("shown", "out", "output", "baseColor");
  }
  if (uv !== "none") node("uv", "input.uv");
  if (uv === "own") wire("uv", "uv", "bump", "uv");
  if (uv === "tiled") {
    node("tile", "math.multiply", { b: [2] });
    wire("uv", "uv", "tile", "a");
    wire("tile", "out", "bump", "uv");
  }
  const lowered = lowerMaterialDocument(doc);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: `normal ${uv}${lit ? " lit" : ""}` });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  return compiled;
}

/** Runs `body` with a scene seen front-on through the production scene view: 100 units across, `SIZE` pixels. */
async function withView<T>(body: (scene: Scene, draw: (name: string) => Promise<void>, read: (x: number, y: number) => Promise<number[]>) => Promise<T>): Promise<T> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  const view = new SceneRenderCoordinator(scene);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -50;
    camera.orthoRight = camera.orthoTop = 50;
    scene.activeCamera = camera;
    return await body(scene, async (name) => {
      const deadline = performance.now() + 30_000;
      for (let settled = 0; settled < 2;) {
        engine.beginFrame();
        const result = view.render();
        engine.endFrame();
        settled = result.rendered && result.readyForPresentation ? settled + 1 : 0;
        if (performance.now() > deadline) throw new Error(`${name} did not draw`);
        await new Promise<void>((resolve) => setTimeout(resolve, 16));
      }
    }, async (x, y) => {
      const pixel = (value: number) => Math.round((value / 100 + 0.5) * SIZE);
      return Array.from(new Uint8Array((await engine.readPixels(pixel(x), pixel(y), 1, 1)).buffer).slice(0, 3), linear);
    });
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

export function runNormalMapTangentProof() {
  return withView(async (scene, draw, read) => {
    const materials = { none: material(scene, "none"), tiled: material(scene, "tiled"), own: material(scene, "own") };
    await Promise.all(Object.values(materials).map(({ ready }) => ready));
    const results: { name: string; shown: number[]; stored: number[] | null; derived: number[] }[] = [];
    for (const shape of SHAPES) {
      const mesh: Mesh = MeshBuilder.CreatePlane("plane", { size: 90, updatable: true }, scene);
      const count = mesh.getTotalVertices();
      const every = <T>(value: readonly T[]) => Array.from({ length: count }, () => value).flat();
      if (shape.tangent) mesh.setVerticesData(VertexBuffer.TangentKind, every(shape.tangent));
      if (shape.scale) mesh.scaling.fromArray(shape.scale);
      // Turned, so no axis of the mesh is one of the world's.
      mesh.rotation.set(0.35, shape.behind ? Math.PI + 0.3 : 0.3, 0.5);
      mesh.material = materials[shape.uv ?? "none"].material;
      let drawn: AbstractMesh = mesh;
      let pose = Matrix.Identity();
      let tangent = shape.tangent;
      let skeleton: Skeleton | undefined;
      const through = shape.through;
      if (through === "instance") {
        drawn = mesh.createInstance("instance");
        if (shape.instanceScale) drawn.scaling.fromArray(shape.instanceScale);
        drawn.rotation.set(-0.2, 0.4, 1.1);
        mesh.isVisible = false;
      } else if (through === "bone" || through === "two bones") {
        skeleton = new Skeleton("skeleton", "skeleton", scene);
        const root = new Bone("bone", skeleton, null, Matrix.Identity());
        mesh.skeleton = skeleton;
        if (through === "bone") {
          pose = Matrix.RotationZ(POSE);
          root.setRotationMatrix(pose);
        } else {
          new Bone("bent", skeleton, root, Matrix.Translation(8, 0, 0)).setRotationMatrix(BEND);
          pose = blend(Matrix.Identity(), BEND, BEND_WEIGHT);
        }
        mesh.numBoneInfluencers = through === "bone" ? 1 : 2;
        mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, every([0, 1, 0, 0]));
        mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, every(through === "bone" ? [1, 0, 0, 0] : [1 - BEND_WEIGHT, BEND_WEIGHT, 0, 0]));
      } else if (through === "morph" || through === "bending morph") {
        const target = new MorphTarget("target", through === "morph" ? 1 : BEND_WEIGHT, scene);
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!, normals = mesh.getVerticesData(VertexBuffer.NormalKind)!;
        if (through === "morph") {
          target.setPositions(positions);
          target.setNormals(normals);
          tangent = along(40, 1);
          target.setTangents(every(tangent.slice(0, 3)));
        } else {
          const bend = (values: ArrayLike<number>) => Array.from({ length: count }, (_, index) => Vector3.TransformNormal(Vector3.FromArray(values, index * 3), BEND).asArray()).flat();
          target.setPositions(bend(positions));
          target.setNormals(bend(normals));
          target.setTangents(bend(every(shape.tangent!.slice(0, 3))));
        }
        mesh.morphTargetManager = new MorphTargetManager(scene);
        mesh.morphTargetManager.addTarget(target);
      } else if (through) {
        pose = through === "lattice" ? SHEAR : MIRROR;
        setMeshLatticeDeformer(mesh, cage(pose));
      }
      const thin = shape.thin?.map((scale, index) => {
        const size = shape.thin!.length === 1 ? 1 : 0.4;
        return Matrix.Scaling(scale[0] * size, scale[1] * size, scale[2] * size).multiply(Matrix.RotationZ(0.3)).multiply(Matrix.Translation(shape.thin!.length === 1 ? 0 : index ? 24 : -24, 0, 0));
      });
      if (thin) {
        // One draw has one winding: a mesh whose instances all mirror says so, as Foliage's cells do.
        if (shape.thin!.every((scale) => scale[0] * scale[1] * scale[2] < 0)) mesh.sideOrientation = Material.ClockWiseSideOrientation;
        mesh.thinInstanceAdd(thin);
      }
      const world = pose.multiply(drawn.computeWorldMatrix(true));
      await draw(shape.name);
      for (const [index, matrix] of (thin?.map((own) => own.multiply(world)) ?? [world]).entries()) {
        const centre = thin ? matrix.getTranslation() : Vector3.Zero();
        const shown = (await read(centre.x, centre.y)).map((value) => (value - 0.5) * 2);
        let stored = tangent && bentNormal(tangent, matrix);
        if (through === "bending morph") {
          // A morph target blends the normal and the tangent themselves, not the matrix they came by.
          const world = drawn.getWorldMatrix(), amount = (x: number, y: number, z: number) => Vector3.TransformNormal(new Vector3(x, y, z), blend(Matrix.Identity(), BEND, BEND_WEIGHT));
          const n = Vector3.TransformNormal(amount(0, 0, -1), world).normalize(), t0 = Vector3.TransformNormal(amount(tangent![0], tangent![1], tangent![2]), world);
          const t = t0.subtract(n.scale(Vector3.Dot(n, t0))).normalize();
          const [r, g, up] = PACKED.map((value) => value * 2 - 1) as [number, number, number];
          stored = t.scale(r).add(Vector3.Cross(n, t).scale(g * tangent![3])).add(n.scale(up)).normalize().asArray();
        }
        results.push({ name: thin && thin.length > 1 ? `${shape.name}, ${index + 1}` : shape.name, shown, stored, derived: bentNormal(OWN, matrix) });
      }
      if (through === "lattice" || through === "mirroring lattice") disposeMeshLatticeDeformer(mesh);
      drawn.dispose();
      mesh.dispose();
      skeleton?.dispose();
    }
    for (const { dispose } of Object.values(materials)) dispose();
    return results;
  });
}

/**
 * The normal a two-sided lit Material is lit by, on the side the camera sees: how bright three suns make the quad, each as
 * far from the expected normal as the others, gives the direction back. A surface seen from behind is lit by its bent
 * normal turned round, so a bump is a dent there, as in the surface itself.
 */
export function runNormalMapLitProof() {
  return withView(async (scene, draw, read) => {
    const lit = material(scene, "none", true);
    await lit.ready;
    const sun = new DirectionalLight("sun", new Vector3(0, 0, 1), scene);
    const results: { name: string; shown: number[]; expected: number[]; unturned: number[] }[] = [];
    for (const [tangents, tangent] of [["no tangents", null], ["turned", along(40, 1)]] as const) {
      for (const [by, scale, turn] of LIT_BY) for (const behind of [false, true]) {
        const name = `${tangents}${by}, ${behind ? "back" : "front"}`;
        const mesh = MeshBuilder.CreatePlane("plane", { size: 90 }, scene);
        if (tangent) mesh.setVerticesData(VertexBuffer.TangentKind, Array.from({ length: mesh.getTotalVertices() }, () => tangent).flat());
        mesh.scaling.x = scale;
        mesh.rotation.set(0.15, behind ? Math.PI + 0.1 : 0.1, 0.5);
        mesh.material = lit.material;
        if (turn) setMeshLatticeDeformer(mesh, cage(turn));
        const own = mesh.computeWorldMatrix(true), world = turn ? turn.multiply(own) : own;
        const outward = Vector3.FromArray(bentNormal(tangent ?? OWN, world));
        const expected = behind ? outward.negate() : outward;
        const side = Vector3.Cross(expected, new Vector3(0, 1, 0)).normalize(), up = Vector3.Cross(side, expected);
        const toSuns = [0, 1, 2].map((index) => {
          const around = index * 2 * Math.PI / 3, tilt = 30 * Math.PI / 180;
          return expected.scale(Math.cos(tilt)).add(side.scale(Math.sin(tilt) * Math.cos(around))).add(up.scale(Math.sin(tilt) * Math.sin(around)));
        });
        sun.intensity = 0;
        await draw(name);
        const dark = (await read(0, 0))[1]!;
        sun.intensity = 2;
        const bright: number[] = [];
        for (const toSun of toSuns) {
          sun.direction = toSun.negate();
          await draw(name);
          bright.push((await read(0, 0))[1]! - dark);
        }
        // Three brightnesses are the normal's shares along three directions: their inverse gives it back.
        const [a, b, c] = toSuns as [Vector3, Vector3, Vector3];
        const shown = Vector3.Cross(b, c).scale(bright[0]!).add(Vector3.Cross(c, a).scale(bright[1]!)).add(Vector3.Cross(a, b).scale(bright[2]!)).scale(Math.sign(Vector3.Dot(a, Vector3.Cross(b, c))));
        // What it would be if only the surface turned round and not its bend.
        const flat = Vector3.TransformNormal(new Vector3(0, 0, -1), Matrix.Transpose(Matrix.Invert(world))).normalize();
        const unturned = outward.subtract(flat.scale(2 * Vector3.Dot(outward, flat)));
        results.push({ name, shown: shown.asArray(), expected: expected.asArray(), unturned: unturned.asArray() });
        if (turn) disposeMeshLatticeDeformer(mesh);
        mesh.dispose();
      }
    }
    lit.dispose();
    return results;
  });
}

/**
 * The normal an unlit Material, two-sided or one-sided, writes in the geometry pass, which ambient occlusion and
 * reflections read, and whether it writes any: quads seen from the front and from behind, mirrored as the lit ones are,
 * in one frame of the production frame graph.
 */
export async function runUnlitGeometryNormalProof(twoSided = true) {
  const width = 160, height = 96;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(width, height);
  const scene = new Scene(engine);
  const graph = new ForwardSceneFrameGraph(scene);
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -900), scene);
    camera.minZ = 10;
    camera.maxZ = 3000;
    scene.activeCamera = camera;
    setSceneRenderSettings(scene, {
      effects: normalizeRenderEffectsSettings({ ambientOcclusion: { enabled: true, radius: 60, strength: 1 }, reflections: { enabled: true, maxSteps: 16, thickness: 30 } }),
      quality: normalizeRenderingQuality({ postprocessing: { profile: "high", preset: "high" } }),
    });
    // Reflections write the normals, while a mesh in view reflects.
    const mirror = MeshBuilder.CreatePlane("mirror", { size: 30 }, scene);
    mirror.position.set(0, 0, 20);
    const polished = material(scene, "none", true, { polished: true });
    await polished.ready;
    mirror.material = polished.material;
    const quads = LIT_BY.flatMap(([by, scale, turn], column) => [false, true].map((behind) => {
      const mesh = MeshBuilder.CreatePlane("plane", { size: 80 }, scene);
      mesh.position.set((column - 2) * 120, behind ? -70 : 70, 0);
      mesh.scaling.x = scale;
      mesh.rotation.set(0.35, behind ? Math.PI + 0.3 : 0.3, 0.5);
      setUnlitMaterial(mesh, { textured: false, backFaceCulling: !twoSided, fog: false, role: "world" },
        { texture: null, color: [1, 1, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided });
      if (turn) setMeshLatticeDeformer(mesh, cage(turn));
      mesh.computeWorldMatrix(true);
      return { name: `${by.replace(/^, /, "") || "as it is"}, ${behind ? "back" : "front"}`, mesh, behind };
    }));
    const deadline = performance.now() + 30_000;
    const wait = async () => {
      if (performance.now() > deadline) throw new Error("The geometry pass did not draw");
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      await graph.prepare(camera);
    };
    await graph.prepare(camera);
    while (!graph.readiness(camera).ready) await wait();
    const internals = graph as unknown as { graph?: FrameGraph; effectsGraph?: { spatial?: SpatialEffectsGraph } };
    const geometry = internals.effectsGraph!.spatial!.geometry!;
    let normals: { values: ArrayLike<number>; width: number; height: number; scale: number } | undefined;
    const observer = geometry.onAfterTaskExecute.add(() => {
      const texture = internals.graph!.textureManager.getTextureFromHandle(geometry.geometryWorldNormalTexture)!;
      const values = engine._readTexturePixelsSync(texture, texture.width, texture.height) as Uint8Array | Float32Array;
      normals = { values, width: texture.width, height: texture.height, scale: values instanceof Uint8Array ? 1 / 255 : 1 };
    });
    for (let presented = 0; presented < 3;) {
      engine.beginFrame();
      let rendered: boolean;
      try { rendered = graph.render(camera, false).rendered !== false; } finally { engine.endFrame(); }
      if (rendered) presented++;
      else await wait();
    }
    geometry.onAfterTaskExecute.remove(observer);
    const drawn = normals!;
    return quads.map(({ name, mesh, behind }) => {
      const at = Vector3.Project(mesh.position, Matrix.IdentityReadOnly, scene.getTransformMatrix(), camera.viewport.toGlobal(drawn.width, drawn.height));
      // The rows of a read texture grow upward.
      const pixel = ((drawn.height - 1 - Math.floor(at.y)) * drawn.width + Math.floor(at.x)) * 4;
      const written = [0, 1, 2].map((channel) => drawn.values[pixel + channel]! * drawn.scale);
      disposeMeshLatticeDeformer(mesh);
      return { name, shown: written.map((value) => value * 2 - 1), drawn: written.some((value) => value > 0), behind };
    });
  } finally {
    graph.dispose();
    await graph.whenReleased();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * What a one-sided Material shows of a quad seen from the front and from behind: its own colour and the colour of the
 * same quad mirrored by its scale (or not at all, where a mirrored scale and a cage undo each other), which a cage that
 * mirrors the whole quad is to match. The last cases turn the cage to a mirror, and back, by its Strength alone.
 */
export function runOneSidedLatticeProof() {
  return withView(async (scene, draw, read) => {
    scene.clearColor = new Color4(0, 0, 0, 1);
    new DirectionalLight("sun", new Vector3(0.2, -0.3, 1), scene);
    const unlit = material(scene, "none", false, { twoSided: false }), lit = material(scene, "none", true, { twoSided: false });
    await Promise.all([unlit.ready, lit.ready]);
    const native = new StandardMaterial("native", scene);
    const results: { name: string; behind: boolean; shown: number[]; reference: number[] }[] = [];
    for (const [kind, surface] of [["unlit", unlit.material], ["lit", lit.material], ["native", native]] as const) for (const behind of [false, true]) {
      const quad = (scaleX: number) => {
        const mesh = MeshBuilder.CreatePlane("plane", { size: 90 }, scene);
        mesh.scaling.x = scaleX;
        mesh.rotation.set(0.15, behind ? Math.PI + 0.1 : 0.1, 0.5);
        mesh.material = surface;
        return mesh;
      };
      const seen = async (name: string) => { await draw(name); return read(0, 0); };
      const alone = async (scaleX: number) => {
        const mesh = quad(scaleX), shown = await seen(`${kind}, scale ${scaleX}`);
        mesh.dispose();
        return shown;
      };
      const plain = await alone(1), mirrored = await alone(-1), narrowed = await alone(0.5);
      const add = async (name: string, reference: number[]) => results.push({ name: `${kind}, ${name}, ${behind ? "back" : "front"}`, behind, shown: await seen(name), reference });

      const caged = quad(1);
      setMeshLatticeDeformer(caged, cage(MIRROR));
      await add("lattice that mirrors", mirrored);
      setMeshLatticeDeformer(caged, cage(MIRROR, 0.25));
      await add("lattice whose Strength no longer mirrors", narrowed);
      setMeshLatticeDeformer(caged, cage(MIRROR));
      await add("lattice whose Strength mirrors again", mirrored);
      const instance = caged.createInstance("instance");
      instance.parent = caged;
      instance.rotation.setAll(0);
      caged.isVisible = false;
      setMeshLatticeDeformer(caged, cage(MIRROR));
      await add("instance under a lattice that mirrors", mirrored);
      instance.scaling.x = -1;
      await add("mirrored instance under a lattice that mirrors", plain);
      instance.dispose();
      caged.isVisible = true;
      disposeMeshLatticeDeformer(caged);
      await add("lattice removed", plain);
      caged.dispose();

      const both = quad(-1);
      setMeshLatticeDeformer(both, cage(MIRROR));
      await add("scale -1 and lattice that mirrors", plain);
      disposeMeshLatticeDeformer(both);
      both.dispose();
    }
    native.dispose();
    unlit.dispose();
    lit.dispose();
    return results;
  });
}

/**
 * How bright a two-sided Material is on a quad a cage mirrors, beside the same quad mirrored by its scale, from the
 * front and from behind: Babylon's own Materials, flat and with a normal map, whose shaders read `gl_FrontFacing`
 * itself, and a frozen authored one, whose cage starts to mirror by its Strength alone.
 */
export function runTwoSidedLatticeProof() {
  return withView(async (scene, draw, read) => {
    scene.clearColor = new Color4(0, 0, 0, 1);
    new DirectionalLight("sun", new Vector3(0.2, -0.3, 1), scene);
    const bump = RawTexture.CreateRGBATexture(new Uint8Array([204, 166, 217, 255]), 1, 1, scene, false, false, Texture.NEAREST_SAMPLINGMODE);
    const native = <T extends StandardMaterial | PBRMaterial>(surface: T, bumped: boolean): T => {
      surface.backFaceCulling = false;
      surface.twoSidedLighting = true;
      if (surface instanceof PBRMaterial) { surface.metallic = 0; surface.roughness = 1; }
      if (bumped) surface.bumpTexture = bump;
      return surface;
    };
    const authored = material(scene, "none", true);
    await authored.ready;
    const surfaces: [string, Material][] = [
      ["Standard", native(new StandardMaterial("Standard", scene), false)], ["Standard with a normal map", native(new StandardMaterial("Bumped Standard", scene), true)],
      ["PBR", native(new PBRMaterial("PBR", scene), false)], ["PBR with a normal map", native(new PBRMaterial("Bumped PBR", scene), true)],
      ["frozen authored", authored.material],
    ];
    const results: { name: string; shown: number[]; reference: number[] }[] = [];
    for (const [kind, surface] of surfaces) for (const behind of [false, true]) {
      const name = `${kind}, ${behind ? "back" : "front"}`;
      const quad = () => {
        const mesh = MeshBuilder.CreatePlane("plane", { size: 90 }, scene);
        mesh.rotation.set(0.15, behind ? Math.PI + 0.1 : 0.1, 0.5);
        mesh.material = surface;
        return mesh;
      };
      const scaled = quad();
      scaled.scaling.x = -1;
      await draw(name);
      const reference = await read(0, 0);
      scaled.dispose();
      const caged = quad();
      if (surface === authored.material) {
        setMeshLatticeDeformer(caged, cage(MIRROR, 0.25));
        await draw(name);
        surface.freeze();
      }
      setMeshLatticeDeformer(caged, cage(MIRROR));
      await draw(name);
      results.push({ name, shown: await read(0, 0), reference });
      surface.unfreeze();
      disposeMeshLatticeDeformer(caged);
      caged.dispose();
    }
    for (const [, surface] of surfaces.slice(0, 4)) surface.dispose();
    bump.dispose();
    authored.dispose();
    return results;
  });
}

/**
 * What the steady frames of a world view show of a one-sided quad while the program of its new cage, which mirrors it,
 * compiles, and after: the quad as it was, drawn by its previous program, and then its mirror image. The compile is
 * held back by hand, since a software driver links inside the call.
 */
export async function runLatticeSwapProof() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SIZE;
  document.getElementById("root")!.append(canvas);
  const engine = new Engine(canvas, false, { preserveDrawingBuffer: true, stencil: true });
  engine.setSize(SIZE, SIZE);
  const scene = new Scene(engine);
  scene.clearColor = new Color4(0, 0, 0, 1);
  setSceneBindsPreviousEffects(scene);
  const view = new SceneRenderCoordinator(scene, { compileHolds: true });
  try {
    const camera = new FreeCamera("camera", new Vector3(0, 0, -300), scene);
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = camera.orthoBottom = -50;
    camera.orthoRight = camera.orthoTop = 50;
    scene.activeCamera = camera;
    const surface = material(scene, "none", false, { twoSided: false });
    await surface.ready;
    const quad = MeshBuilder.CreatePlane("plane", { size: 90 }, scene);
    quad.rotation.set(0.15, 0.1, 0.5);
    quad.material = surface.material;
    const frame = async (steady: boolean) => {
      engine.beginFrame();
      const { rendered } = view.render(!steady);
      engine.endFrame();
      await new Promise<void>((resolve) => setTimeout(resolve, 16));
      const pixels = await engine.readPixels(SIZE / 2, SIZE / 2, 1, 1);
      return { rendered, shown: Array.from(new Uint8Array(pixels.buffer).slice(0, 3), linear) };
    };
    const settle = async () => {
      for (let attempt = 0; attempt < 500; attempt++) {
        const { rendered, shown } = await frame(false);
        if (rendered && view.isReady()) return shown;
      }
      throw new Error("The view did not settle");
    };
    quad.scaling.x = -1;
    await settle();
    const mirrored = await settle();
    quad.scaling.x = 1;
    await settle();
    const plain = await settle();
    const waiting = new Set<Effect>();
    let holding = true;
    const create = engine.createEffect.bind(engine) as (...args: unknown[]) => Effect, known = new Set<Effect>();
    engine.createEffect = ((...args: unknown[]) => {
      const effect = create(...args);
      if (!known.has(effect) && holding && effect.defines.includes("#define HAPTIC_LATTICE")) {
        waiting.add(effect);
        const ready = effect.isReady.bind(effect);
        effect.isReady = () => !waiting.has(effect) && ready();
      }
      known.add(effect);
      return effect;
    }) as typeof engine.createEffect;
    setMeshLatticeDeformer(quad, cage(MIRROR));
    const held = [await frame(true), await frame(true), await frame(true)];
    const compiling = waiting.size;
    const programs = [...waiting];
    holding = false;
    waiting.clear();
    const released: typeof held = [];
    // The driver may link off the thread, as slowly as it likes: every frame until the quad draws its new program, and some after.
    // Asked outside a steady frame, the view is ready only once no mesh draws a previous program.
    const drawsNew = () => programs.every((program) => program.isReady()) && view.isReady();
    const deadline = performance.now() + 60_000;
    for (let after = 0; after < 5; after = drawsNew() ? after + 1 : 0) {
      if (performance.now() > deadline) throw new Error("The program with the cage was never drawn");
      released.push(await frame(true));
    }
    disposeMeshLatticeDeformer(quad);
    surface.dispose();
    return { plain, mirrored, compiling, held, released };
  } finally {
    view.dispose();
    scene.dispose();
    engine.dispose();
    canvas.remove();
  }
}

/**
 * The shadow on a floor seen from above of a one-sided triangle that stands out of view and that nothing, its scale or a
 * cage mirrors: how many of the floor's pixels it darkens, and in how many each shadow differs from the scaled one's.
 */
export function runLatticeShadowProof() {
  return withView(async (scene, draw) => {
    const camera = scene.activeCamera as FreeCamera, engine = scene.getEngine();
    // The sun stands at 45 degrees: a shadow falls as far to the right of its caster as the caster is high.
    camera.position.set(150, 400, 0);
    camera.setTarget(new Vector3(150, 0, 0.001));
    const surface = material(scene, "none", true, { twoSided: false });
    await surface.ready;
    const floor = MeshBuilder.CreateBox("floor", { width: 600, height: 10, depth: 600 }, scene);
    floor.position.y = -5;
    floor.material = surface.material;
    const sun = new DirectionalLight("sun", new Vector3(1, -1, 0).normalize(), scene);
    applyAuthoredLightProperties(sun, { color: [1, 1, 1], intensity: 3, castShadows: true, range: 4000, outerAngle: 70, innerAngle: 40 });
    const shadows = sceneShadowController(scene);
    shadows.setParticipation(floor, { castShadows: false, receiveShadows: true });
    const seen = async (name: string) => {
      for (let frame = 0; frame < 6; frame++) await draw(name);
      const pixels = new Uint8Array((await engine.readPixels(0, 0, SIZE, SIZE)).buffer);
      return Array.from({ length: SIZE * SIZE }, (_, pixel) => pixels[pixel * 4 + 1]!);
    };
    const open = await seen("no caster");
    const cast = async (name: string, scaleX: number, turn?: Matrix) => {
      const triangle = MeshBuilder.CreateDisc("triangle", { radius: 40, tessellation: 3 }, scene);
      // Its outside up, toward the sun, and turned so that its mirror image is another shape on the floor.
      triangle.rotation.set(Math.PI / 2, 0.4, 0);
      triangle.position.set(0, 150, 0);
      triangle.scaling.x = scaleX;
      triangle.material = surface.material;
      if (turn) setMeshLatticeDeformer(triangle, cage(turn));
      shadows.setParticipation(triangle, { castShadows: true });
      const shown = await seen(name);
      disposeMeshLatticeDeformer(triangle);
      triangle.dispose();
      return shown.map((value, pixel) => value < open[pixel]! * 0.75);
    };
    const plain = await cast("as it is", 1), scaled = await cast("scale -1", -1), caged = await cast("lattice that mirrors", 1, MIRROR);
    const count = (dark: boolean[]) => dark.filter(Boolean).length;
    const apart = (dark: boolean[]) => dark.filter((value, pixel) => value !== scaled[pixel]).length;
    surface.dispose();
    return { plain: count(plain), scaled: count(scaled), caged: count(caged), plainApart: apart(plain), cagedApart: apart(caged) };
  });
}

/**
 * Which halves show of a one-sided mesh of two quads, one in a cage that mirrors it and one out of the cage, seen from
 * the front and from behind. One draw has one winding, which is right for the half that holds the centre of the mesh's
 * bounds: the cage ends just short of the centre or just past it, between the two quads.
 */
export function runHalfCagedProof() {
  return withView(async (scene, draw, read) => {
    scene.clearColor = new Color4(0, 0, 0, 1);
    const surface = material(scene, "none", false, { twoSided: false });
    await surface.ready;
    const results: { centre: "in" | "out"; side: "front" | "back"; caged: boolean; out: boolean }[] = [];
    for (const centre of ["out", "in"] as const) for (const side of ["front", "back"] as const) {
      const halves = [-25, 25].map((x) => {
        const half = MeshBuilder.CreatePlane("half", { size: 40 }, scene);
        half.position.x = x;
        return half;
      });
      const mesh = Mesh.MergeMeshes(halves, true)!;
      mesh.rotation.y = side === "back" ? Math.PI : 0;
      mesh.material = surface.material;
      // Its controls change places from side to side: the half stays where it is, mirrored about its own middle.
      const end = centre === "in" ? 2 : -2, width = end + 50;
      const offsets = [-60, 60].flatMap(() => [-60, 60].flatMap(() => [width, 0, 0, -width, 0, 0]));
      setMeshLatticeDeformer(mesh, { enabled: true, resolution: [2, 2, 2], strength: 1, offsets, fitToMesh: false, boundsMin: [-50, -60, -60], boundsMax: [end, 60, 60] });
      await draw(`${side}, centre ${centre}`);
      const lit = async (x: number) => Math.max(...await read(side === "back" ? -x : x, 0)) > 0.02;
      results.push({ centre, side, caged: await lit(-25), out: await lit(25) });
      disposeMeshLatticeDeformer(mesh);
      mesh.dispose();
    }
    surface.dispose();
    return results;
  });
}
