import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine, NullEngineOptions } from "@babylonjs/core/Engines/nullEngine";
import { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { Scene } from "@babylonjs/core/scene";
import { REFLECTION_PROBE_CLASS_ID, reflectionProbeBindings } from "@haptic/core";
import { createDefaultMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { afterEach, expect, it, vi } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { sceneInstancePool } from "./instance-pool";
import { MaterialLibrary } from "./material-library";
import { compilesForCube } from "./mesh-environment";
import { sceneReflectionProbes } from "./reflection-probes";
import { onSceneReadinessDirty } from "./scene-readiness-signal";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { RENDERING_GROUP } from "./sorting";
import { setSceneWorldSpriteBatching, worldSpriteBatcher } from "./world-sprite-batcher";

const disposers: Array<() => void> = [];
afterEach(() => { vi.restoreAllMocks(); while (disposers.length) disposers.pop()!(); });

/** A view along Z of two rooms 10 units wide, each with a published Reflection Probe: `left` about -20 and `right` about 20. */
function rooms() {
  const options = new NullEngineOptions();
  options.renderWidth = 80; options.renderHeight = 64;
  const engine = adaptNullEngineFrameGraph(new NullEngine(options));
  engine.getCaps().instancedArrays = true;
  engine.getCaps().textureLOD = true;
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -60), scene);
  const renderer = new SceneRenderCoordinator(scene);
  disposers.push(() => { renderer.dispose(); scene.dispose(); engine.dispose(); });
  const probes = sceneReflectionProbes(scene), cubes: Record<string, CubeTexture> = {}, roots: Record<string, TransformNode> = {};
  for (const [name, x] of [["left", -20], ["right", 20]] as const) {
    const root = roots[name] = new TransformNode(name, scene);
    root.position.x = x;
    root.computeWorldMatrix(true);
    probes.upsert(name, root, reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [10, 10, 10], resolution: 64 } }]));
  }
  /** Capturing needs a GPU: what its publishing sets. */
  const publish = () => {
    const internals = probes as unknown as { probes: Map<string, Array<{ published: boolean; failed: boolean }>>; republish(): void };
    for (const [name, [probe]] of internals.probes) {
      const view = cubes[name] = new CubeTexture("", engine);
      view.name = name;
      view._texture = Object.assign(engine.createTexture(name, false, false, null), { isCube: true, _sphericalPolynomial: new SphericalPolynomial() });
      view.boundingBoxSize = Vector3.One();
      Object.assign(probe!, { published: true, failed: true, target: { capture: null, filtered: { release: () => {} }, view, sceneUbos: [] } });
    }
    internals.republish();
  };
  const bound: string[] = [], setTexture = Effect.prototype.setTexture;
  vi.spyOn(Effect.prototype, "setTexture").mockImplementation(function (this: Effect, channel, texture) {
    if (channel === "hapticEnvironmentSampler" || channel === "reflectionSampler") bound.push(Object.keys(cubes).find((name) => cubes[name] === texture) ?? "the Scene's own");
    return setTexture.call(this, channel, texture);
  });
  /** A frame: whether it is shown, and the cube that its draws bound last. */
  const frame = () => { bound.length = 0; const { rendered } = renderer.render(false); return { shown: rendered, lit: bound.at(-1) }; };
  return { engine, scene, renderer, roots, publish, frame };
}
type View = ReturnType<typeof rooms>;

/** The Material of a Material asset: a grey surface, or one that `edit` made of it. */
function asset({ scene }: Pick<View, "scene">, edit: (document: MaterialDocument) => void = () => {}): Material {
  const document = createDefaultMaterialDocument("Surface");
  edit(document);
  const acquired = new MaterialLibrary().acquire(scene, "surface", document);
  if (!acquired.ok) throw new Error(`The Material was not made: ${JSON.stringify(acquired)}`);
  return acquired.material;
}
/** Its Emissive is the Color of a node that reads the environment. */
const shows = (type: string) => (document: MaterialDocument) => {
  const output = document.nodes.find((node) => node.type === "output.surface")!;
  document.nodes.push({ id: "sample", type, position: { x: 0, y: 0 }, properties: {} });
  document.edges.push({ id: "e-sample", sourceNodeId: "sample", sourcePinId: "color", targetNodeId: output.id, targetPinId: "emissive" });
};
const box = ({ scene }: View, material: Material): Mesh => { const mesh = MeshBuilder.CreateBox("walker", { size: 1 }, scene); mesh.material = material; return mesh; };

const walkers: Array<[string, (view: View) => AbstractMesh | TransformNode]> = [
  ["a mesh with a Material asset", (view) => box(view, asset(view))],
  ["a mesh with a frozen Material", (view) => { const mesh = box(view, asset(view)); mesh.material!.freeze(); return mesh; }],
  ["a batched Sprite", ({ scene }) => {
    setSceneWorldSpriteBatching(scene, true);
    const root = new Mesh("walker", scene), image = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, scene);
    root.renderingGroupId = RENDERING_GROUP.world;
    image.isReady = () => true;
    (worldSpriteBatcher(scene).attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "3d" }).primary as unknown as { texture: unknown }).texture = image;
    return root;
  }],
  ["a shape that draws with others", (view) => sceneInstancePool(view.scene).join({
    geometry: { key: "primitive:box", build: (owner, name) => MeshBuilder.CreateBox(name, { size: 1 }, owner) }, material: asset(view), receiveShadows: true, renderingGroupId: 0,
  }, "walker")],
];

it.each(walkers)("shows every frame as %s walks from one Reflection Probe's room to another's, lit by the room it is in from the first on", async (name, make) => {
  const view = rooms(), { scene, renderer, roots, publish, frame } = view, walker = make(view);
  const steady = () => vi.waitFor(async () => { await renderer.prepare(); expect([frame().shown, frame().shown]).toEqual([true, true]); });
  walker.position.x = -20;
  walker.computeWorldMatrix(true);
  await steady();
  publish();
  await steady();
  const marks: string[] = [], off = onSceneReadinessDirty(scene, (reason) => marks.push(reason));
  const at = (node: TransformNode, x: number) => { node.position.x = x; node.computeWorldMatrix(true); return frame(); };
  let unshown = 0;
  const own = "the Scene's own", seen: Array<string | undefined> = [];
  for (const [node, places] of [[walker, [-20, -18, 0, 0, 20, 21, -20, 0]], [roots.right!, [20, 0, 0, 20]]] as const) for (const x of places) {
    const { shown, lit } = at(node, x);
    if (!shown) unshown += 1;
    seen.push(lit);
  }
  off();
  expect(unshown).toBe(0);
  expect(marks).not.toContain("reflectionProbes");
  // The last four: the right room's probe comes to where the walker stands, and leaves. A batch's box tells its room, and
  // holds where its Sprite has been: what lights it is asked of the batch.
  expect(name === "a batched Sprite" ? seen.slice(0, 3) : seen).toEqual(["left", "left", own, own, "right", "right", "left", own, own, "right", "right", own].slice(0, name === "a batched Sprite" ? 3 : 12));
});

it("knows the Materials that draw with another program for another cube", async () => {
  const { engine, scene } = rooms(), cube = (name: string) => {
    const texture = new CubeTexture("", engine);
    texture._texture = Object.assign(engine.createTexture(name, false, false, null), { isCube: true, isReady: true, _sphericalPolynomial: new SphericalPolynomial() });
    return texture;
  };
  const sky = cube("sky"), probe = cube("probe");
  probe.boundingBoxSize = new Vector3(4, 3, 4);
  /** The program `material` draws a box with under each environment. */
  const programs = async (material: Material) => {
    const mesh = box({ scene } as View, material), made: string[] = [];
    for (const environment of [null, sky, probe]) {
      scene.environmentTexture = environment;
      // A Material answers once for each render.
      scene.incrementRenderId();
      material.markDirty(true);
      await vi.waitFor(() => expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true));
      made.push(mesh.subMeshes[0]!.effect!.defines);
    }
    mesh.dispose();
    return { comes: made[0] !== made[1], changes: made[1] !== made[2] };
  };
  const told = (material: Material) => ({ comes: compilesForCube(material, null, sky), changes: compilesForCube(material, sky, probe) });
  const lit = asset({ scene }), sample = asset({ scene }, shows("input.environmentSample")), water = asset({ scene }, shows("input.waterReflection")), pbr = new PBRMaterial("surface", scene), parts = new MultiMaterial("parts", scene);
  expect([await programs(lit), told(lit)]).toEqual([{ comes: false, changes: false }, { comes: false, changes: false }]);
  for (const material of [sample, water]) expect([await programs(material), told(material)]).toEqual([{ comes: true, changes: false }, { comes: true, changes: false }]);
  expect([await programs(pbr), told(pbr)]).toEqual([{ comes: true, changes: true }, { comes: true, changes: true }]);
  parts.subMaterials = [lit, null, sample];
  expect(told(parts)).toEqual({ comes: true, changes: false });
  expect(compilesForCube(null, null, sky)).toBe(false);
});
