import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { REFLECTION_PROBE_CLASS_ID, reflectionProbeBindings } from "@haptic/core";
import { afterEach, expect, it, vi } from "vitest";
import { createFilteredEnvironmentTarget, filterEnvironment } from "./environment-prefilter";
import { environmentPolynomial } from "./environment-irradiance";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { REFLECTION_PROBE_RECAPTURE_DELAY_MS, sceneReflectionProbes } from "./reflection-probes";
import { drawOutsideSceneView } from "./render-target-capture";
import { onSceneReadinessDirty } from "./scene-readiness-signal";
import { SceneRenderCoordinator } from "./scene-render-coordinator";
import { RENDERING_GROUP } from "./sorting";
import { sceneCoverPlanner } from "./sprite-cover-order";
import { batchedSpriteOf, setSceneWorldSpriteBatching, worldSpriteBatcher } from "./world-sprite-batcher";

// Capturing and filtering need a GPU; which cube each draw takes is what this covers.
vi.mock("./environment-prefilter", async (importOriginal) => ({ ...await importOriginal<typeof import("./environment-prefilter")>(), createFilteredEnvironmentTarget: vi.fn(), filterEnvironment: vi.fn() }));
vi.mock("./environment-irradiance", async (importOriginal) => ({ ...await importOriginal<typeof import("./environment-irradiance")>(), environmentPolynomial: vi.fn() }));
vi.mock("./render-target-capture", async (importOriginal) => ({ ...await importOriginal<typeof import("./render-target-capture")>(), drawOutsideSceneView: vi.fn() }));

let dispose: (() => void) | undefined;
afterEach(() => { vi.restoreAllMocks(); dispose?.(); dispose = undefined; });

/** Two rooms of 600 units beside the world's origin, each with a Reflection Probe, and batched 3D shaded Sprites seen along Z. */
async function rooms() {
  const engine = adaptNullEngineFrameGraph(createHeadlessEngine());
  engine.getCaps().instancedArrays = true;
  const createCube = engine.createRenderTargetCubeTexture.bind(engine);
  engine.createRenderTargetCubeTexture = (...args) => { const target = createCube(...args); target.setTexture(engine.getLoadedTexturesCache().at(-1)!); return target; };
  const scene = new Scene(engine), camera = new UniversalCamera("camera", new Vector3(0, 0, -1000), scene);
  dispose = () => { scene.dispose(); engine.dispose(); };
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 450; camera.orthoBottom = -450;
  scene.activeCamera = camera;
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.mocked(createFilteredEnvironmentTarget).mockImplementation(() => {
    const internal = engine.createTexture("filtered", false, false, null);
    internal.isCube = true;
    internal._sphericalPolynomial = new SphericalPolynomial();
    const cube = new CubeTexture("", engine);
    cube._texture = internal;
    return { cube, target: { texture: internal } as unknown as RenderTargetWrapper, size: 64, release: () => cube.dispose() };
  });
  vi.mocked(filterEnvironment).mockResolvedValue(undefined);
  vi.mocked(environmentPolynomial).mockImplementation(async () => new SphericalPolynomial());
  vi.mocked(drawOutsideSceneView).mockReturnValue(true);
  const probes = sceneReflectionProbes(scene);
  const wall = MeshBuilder.CreateBox("wall", { size: 100 }, scene);
  wall.position.z = 400;
  wall.material = new PBRMaterial("wall", scene);
  probes.setStaticPredicate((mesh) => mesh === wall);
  for (const [name, x] of [["left", -400], ["right", 400]] as const) {
    const root = new TransformNode(name, scene);
    root.position.x = x;
    root.computeWorldMatrix(true);
    probes.upsert(name, root, reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [600, 600, 600], resolution: 64 } }]));
  }
  await vi.waitFor(() => {
    now += REFLECTION_PROBE_RECAPTURE_DELAY_MS;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(probes.diagnostics().map(({ published }) => published)).toEqual([true, true]);
  });
  const resolve = (mesh: AbstractMesh) => (probes as unknown as { resolve(mesh: AbstractMesh): CubeTexture | null }).resolve(mesh);
  /** The room whose probe lights `mesh`. */
  const roomOf = (mesh: AbstractMesh) => {
    const view = resolve(mesh);
    const all = [...(probes as unknown as { probes: Map<string, Array<{ target: { view: CubeTexture } | null }>> }).probes];
    return all.find(([, [probe]]) => view && probe!.target?.view === view)?.[0] ?? "the Scene's own";
  };

  setSceneWorldSpriteBatching(scene, true);
  const batcher = worldSpriteBatcher(scene), textures = new Map<string, RawTexture>();
  /** A Sprite 100 units wide at `x`, which blends with `alpha` below 1. */
  const add = (name: string, image: string, x: number, order: number, alpha = 1): Mesh => {
    const root = new Mesh(name, scene);
    root.position.x = x;
    root.scaling.set(100, 100, 1);
    root.alphaIndex = order;
    root.renderingGroupId = RENDERING_GROUP.world;
    let texture = textures.get(image);
    if (!texture) { textures.set(image, texture = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, scene)); texture.isReady = () => true; }
    const handle = batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "3d" });
    (handle.primary as unknown as { texture: unknown }).texture = texture;
    if (alpha < 1) handle.setLook({ tint: [1, 1, 1, alpha], flipX: false, flipY: false });
    return root;
  };
  /** What a frame draws once more, in order: the image of each such draw, the room whose probe lights it, and that of the batch the Sprites are in. */
  const frame = () => {
    scene.incrementRenderId();
    batcher.flush();
    return drawn();
  };
  const drawn = () => {
    const plan = sceneCoverPlanner(scene)!(camera)! as unknown as { drawCount: number; drawMeshes: AbstractMesh[]; drawCopies: boolean[] };
    const { copies } = batcher as unknown as { copies: Array<{ mesh: AbstractMesh; members: Array<{ batch: { mesh: AbstractMesh } }>; texture: unknown }> };
    return plan.drawMeshes.slice(0, plan.drawCount).flatMap((mesh) => {
      const copy = copies.find((entry) => entry.mesh === mesh);
      return copy ? [{ image: [...textures].find(([, texture]) => texture === copy.texture)![0], light: roomOf(mesh), batch: roomOf(copy.members[0]!.batch.mesh), mesh: mesh.name }] : [];
    });
  };
  /** The room whose probe lights the batch that `root` is in. */
  const lit = (root: Mesh) => { scene.incrementRenderId(); batcher.flush(); return roomOf((batchedSpriteOf(root)!.primary as unknown as { batch: { mesh: AbstractMesh } }).batch.mesh); };
  return { scene, add, frame, drawn, lit };
}
const told = (draws: Array<{ image: string; light: string; batch: string }>) => draws.map(({ image, light, batch }) => [image, light, batch]);

it("lights a batched Sprite that walks from one room to the next by the probe of the room it is in", async () => {
  const { add, lit } = await rooms();
  const walker = add("walker", "red", -400, 1);
  const seen = [lit(walker)];
  for (const x of [-250, 0, 250, 400, -400]) { walker.position.x = x; seen.push(lit(walker)); }
  expect(seen).toEqual(["left", "left", "the Scene's own", "right", "right", "left"]);
});

it("lights what draws once more over a see-through Sprite by the probe that lights its batch, also as the middle of the batch comes to lie in another room", async () => {
  const { add, frame } = await rooms();
  add("glass a", "glass", -400, 0, 0.5);
  add("glass b", "glass", 400, 0, 0.5);
  // Beside each cover another Sprite of its image that covers nothing, so that the cover draws as a copy and not as its batch.
  add("cover a", "red", -370, 1);
  const walker = add("beside a", "red", -250, 1);
  add("cover b", "blue", 430, 2); add("beside b", "blue", 550, 2);
  expect(told(frame())).toEqual([["red", "left", "left"], ["blue", "right", "right"]]);
  walker.position.x = 1_500;
  expect(told(frame())).toEqual([["red", "right", "right"], ["blue", "right", "right"]]);
});

it("keeps each one's probe as others come before it and go, which would have every mesh of the Scene asked anew whether it is ready", async () => {
  const { scene, add, frame } = await rooms();
  const first = add("glass a", "glass", 2_000, 0, 0.5);
  add("glass b", "glass", -400, 0, 0.5);
  add("glass c", "glass", 400, 0, 0.5);
  add("cover a", "red", -370, 1); add("beside a", "red", -250, 1);
  add("cover b", "blue", 430, 2); add("beside b", "blue", 550, 2);
  // Before both in the order, and in no room.
  add("cover c", "green", 30, 0.5); add("beside c", "green", 130, 0.5); add("beside d", "green", -130, 0.5);
  const before = frame();
  expect(told(before)).toEqual([["red", "left", "left"], ["blue", "right", "right"]]);
  const marked = vi.fn();
  const off = onSceneReadinessDirty(scene, marked);
  for (const x of [0, 2_000, 0, 2_000]) {
    first.position.x = x;
    const draws = frame();
    expect(told(draws)).toEqual([...(x ? [] : [["green", "the Scene's own", "the Scene's own"]]), ["red", "left", "left"], ["blue", "right", "right"]]);
    expect(draws.slice(-2).map(({ mesh }) => mesh)).toEqual(before.map(({ mesh }) => mesh));
  }
  expect(marked.mock.calls.filter(([reason]) => reason === "reflectionProbes")).toEqual([]);
  off();
});

it("shows every frame in which a cover draws from another batch, or comes back after none was covered", async () => {
  const { scene, add, drawn } = await rooms();
  const light = { red: "left", blue: "right", green: "the Scene's own" } as const, images = ["red", "blue", "green"] as const;
  const glasses = [add("glass a", "glass", -400, 0, 0.5), add("glass b", "glass", 400, 0, 0.5), add("glass c", "glass", 0, 0, 0.5)];
  add("cover a", "red", -370, 1); add("beside a", "red", -250, 1);
  add("cover b", "blue", 430, 2); add("beside b", "blue", 550, 2);
  add("cover c", "green", 30, 3); add("beside c", "green", -30, 3).position.y = -200;
  const renderer = new SceneRenderCoordinator(scene);
  /** Whether a frame is shown in which the cover of `image` lies over its glass, and no other. */
  const shows = (image?: typeof images[number]) => {
    glasses.forEach((glass, index) => { glass.position.y = images[index] === image ? 0 : 200; });
    return renderer.render(false).rendered;
  };
  await vi.waitFor(async () => { await renderer.prepare(); expect([shows(), shows()]).toEqual([true, true]); });
  const marked = vi.fn(), off = onSceneReadinessDirty(scene, marked);
  for (const image of ["red", "red", "blue", "blue", "green", "red", undefined, "blue", undefined, undefined, "red", "green", undefined, "blue"] as const) {
    // A mark inside the draw leaves the frame unshown.
    expect([image, shows(image), ...told(drawn())]).toEqual([image, true, ...(image ? [[image, light[image], light[image]]] : [])]);
  }
  expect(marked.mock.calls.filter(([reason]) => reason === "reflectionProbes")).toEqual([]);
  off();
  renderer.dispose();
});
