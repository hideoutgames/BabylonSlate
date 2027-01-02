import { Color3, Color4 } from "@babylonjs/core/Maths/math.color";
import { afterEach, expect, it, vi } from "vitest";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine, NullEngineOptions } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { type Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Scene } from "@babylonjs/core/scene";
import { SphericalPolynomial } from "@babylonjs/core/Maths/sphericalPolynomial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import { REFLECTION_PROBE_CLASS_ID, createActor, createDefaultScene, reflectionProbeBindings } from "@haptic/core";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { countMade } from "@haptic/test-kit/made-objects";
import { availableManagedRenderBytes, beginManagedRenderAllocation, managedRenderReservations } from "./managed-render-resources";
import { environmentPolynomial } from "./environment-irradiance";
import { createFilteredEnvironmentTarget, filterEnvironment } from "./environment-prefilter";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { DisplayConversion } from "./display-conversion";
import { sceneInstancePool } from "./instance-pool";
import { REFLECTION_PROBE_RECAPTURE_DELAY_MS, sceneReflectionProbes } from "./reflection-probes";
import { meshEnvironmentRevision } from "./mesh-environment";
import { drawOutsideSceneView } from "./render-target-capture";
import { setSceneFogColor, setSkyFog, skyHaze } from "./sky-fog";

// Capturing and filtering need a GPU; what the controller does with a published cube is what this covers.
vi.mock("./environment-prefilter", async (importOriginal) => ({
  ...await importOriginal<typeof import("./environment-prefilter")>(),
  createFilteredEnvironmentTarget: vi.fn(),
  filterEnvironment: vi.fn(),
}));
vi.mock("./environment-irradiance", async (importOriginal) => ({
  ...await importOriginal<typeof import("./environment-irradiance")>(),
  environmentPolynomial: vi.fn(),
}));
vi.mock("./render-target-capture", async (importOriginal) => ({
  ...await importOriginal<typeof import("./render-target-capture")>(),
  drawOutsideSceneView: vi.fn(),
}));

const disposers: Array<() => void> = [];
afterEach(() => {
  while (disposers.length) disposers.pop()!();
  vi.restoreAllMocks();
});

function fixture() {
  const options = new NullEngineOptions();
  // Babylon's headless WebGL2 option keeps real CPU-side uniform buffers, which frozen materials bind from.
  options.enableMultiview = true;
  const engine = new NullEngine(options);
  // The installed NullEngine builds a cube target's texture but never attaches it.
  const createCube = engine.createRenderTargetCubeTexture.bind(engine);
  engine.createRenderTargetCubeTexture = (...args) => {
    const target = createCube(...args);
    target.setTexture(engine.getLoadedTexturesCache().at(-1)!);
    return target;
  };
  const scene = new Scene(engine);
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  let now = 0;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const cube = (name: string) => {
    const internal = engine.createTexture(name, false, false, null);
    internal.isCube = true;
    internal._sphericalPolynomial = new SphericalPolynomial();
    const texture = new CubeTexture("", engine);
    texture._texture = internal;
    return texture;
  };
  vi.mocked(createFilteredEnvironmentTarget).mockImplementation(() => {
    const filtered = cube("filtered");
    const target = { texture: filtered.getInternalTexture() } as unknown as RenderTargetWrapper;
    return { cube: filtered, target, size: 64, release: () => filtered.dispose() };
  });
  vi.mocked(filterEnvironment).mockResolvedValue(undefined);
  vi.mocked(environmentPolynomial).mockImplementation(async () => new SphericalPolynomial());
  vi.mocked(drawOutsideSceneView).mockReturnValue(true);
  const material = new PBRMaterial("surface", scene);
  const inside = MeshBuilder.CreateBox("inside", { size: 100 }, scene);
  inside.material = material;
  const root = new TransformNode("probe actor", scene);
  const probes = sceneReflectionProbes(scene);
  probes.setStaticPredicate(() => true);
  const bindings = (size: [number, number, number]) => reflectionProbeBindings([
    { id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size, resolution: 64 } },
  ]);
  /** Let edits settle, then run one scene frame's probe update. */
  const frame = () => {
    now += REFLECTION_PROBE_RECAPTURE_DELAY_MS;
    scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  const publish = async (size: [number, number, number]) => {
    probes.upsert("actor", root, bindings(size));
    frame();
    await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  };
  return { scene, cube, material, inside, root, probes, frame, publish };
}

async function readyDefines(scene: Scene, material: PBRMaterial, mesh: Mesh): Promise<Record<string, unknown>> {
  // A new render id makes the material re-check the submesh instead of reusing this frame's answer.
  scene.incrementRenderId();
  const subMesh = mesh.subMeshes[0]!;
  await vi.waitFor(() => expect(material.isReadyForSubMesh(mesh, subMesh)).toBe(true));
  return subMesh.materialDefines as unknown as Record<string, unknown>;
}

/** Draw `mesh` in a new frame and return the projection box size its material's uniform buffer then holds. */
function boundReflectionSize(scene: Scene, material: PBRMaterial, mesh: Mesh): number[] {
  scene.activeCamera ??= new FreeCamera("camera", new Vector3(0, 0, -500), scene);
  scene.updateTransformMatrix(true);
  scene.resetCachedMaterial();
  material.bindForSubMesh(mesh.getWorldMatrix(), mesh, mesh.subMeshes[0]!);
  const ubo = material._uniformBuffer;
  const offset = (ubo as unknown as { _uniformLocations: Record<string, number> })._uniformLocations.vReflectionSize!;
  return [...ubo.getData().subarray(offset, offset + 3)];
}

it("projects reflections onto the probe's new box when its actor turns, even at the same volume and centre", async () => {
  const { scene, material, inside, root, frame, publish } = fixture();
  // The editor freezes its default material, which then rebinds its uniform buffer only when forced to.
  material.freeze();
  root.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI / 6, 0, 0);
  await publish([8, 2, 4]);
  await readyDefines(scene, material, inside);
  const before = boundReflectionSize(scene, material, inside);
  [8.928, 2, 7.464].forEach((extent, axis) => expect(before[axis]).toBeCloseTo(extent, 3));
  // Turning from 30 to 60 degrees swaps the world box's x and z extents.
  root.rotationQuaternion = Quaternion.RotationYawPitchRoll(Math.PI / 3, 0, 0);
  frame();
  await readyDefines(scene, material, inside);
  const after = boundReflectionSize(scene, material, inside);
  [7.464, 2, 8.928].forEach((extent, axis) => expect(after[axis]).toBeCloseTo(extent, 3));
});

it("recompiles meshes for a probe's cube when the first probe publishes and for the scene's when the last goes", async () => {
  const { scene, cube, material, inside, probes, publish } = fixture();
  // The scene's own cube has no box, so only a probe's cube compiles box projection.
  scene.environmentTexture = cube("sky");
  expect((await readyDefines(scene, material, inside)).USE_LOCAL_REFLECTIONMAP_CUBIC).toBe(false);
  await publish([800, 400, 800]);
  expect((await readyDefines(scene, material, inside)).USE_LOCAL_REFLECTIONMAP_CUBIC).toBe(true);
  probes.remove("actor");
  expect((await readyDefines(scene, material, inside)).USE_LOCAL_REFLECTIONMAP_CUBIC).toBe(false);
});

it("lights each shape of a batch by the probe around its own centre, where it stands, joins and moves", async () => {
  const { scene, cube, material, root, probes, frame, publish } = fixture();
  scene.environmentTexture = cube("sky");
  const pool = sceneInstancePool(scene);
  const box = (name: string, x: number) => {
    const member = pool.join({ geometry: { key: "primitive:box", build: (host, source) => MeshBuilder.CreateBox(source, { size: 100 }, host) },
      material, receiveShadows: true, renderingGroupId: 0 }, name);
    member.position.x = x;
    member.computeWorldMatrix(true);
    return member;
  };
  /** Whether the batch that draws `member` reflects a probe's cube, the only one with a box. */
  const inRoom = async (member: ReturnType<typeof box>) =>
    (await readyDefines(scene, material, member.sourceMesh)).USE_LOCAL_REFLECTIONMAP_CUBIC;
  // A room 50 m from the world's origin, where a batch's own mesh stands.
  root.position.x = 5_000;
  const wall = box("wall", 5_100), crate = box("crate", 0);
  await publish([800, 400, 800]);
  frame();
  expect([await inRoom(wall), await inRoom(crate)]).toEqual([true, false]);
  const lamp = box("lamp", 4_900);
  frame();
  expect(lamp.sourceMesh).toBe(wall.sourceMesh);
  crate.position.x = 5_050;
  crate.computeWorldMatrix(true);
  wall.position.x = 0;
  wall.computeWorldMatrix(true);
  frame();
  expect([await inRoom(crate), await inRoom(wall)]).toEqual([true, false]);
  expect(crate.sourceMesh).toBe(lamp.sourceMesh);
  probes.remove("actor");
  frame();
  expect(crate.sourceMesh).toBe(wall.sourceMesh);
  expect(await inRoom(crate)).toBe(false);
});

it("finds a batch's cube, and keeps a moving shape in its group, without allocating", async () => {
  const { scene, material, root, probes, frame } = fixture();
  const pool = sceneInstancePool(scene);
  const box = (name: string, x: number) => {
    const member = pool.join({ geometry: { key: "primitive:box", build: (host, source) => MeshBuilder.CreateBox(source, { size: 100 }, host) },
      material, receiveShadows: true, renderingGroupId: 0 }, name);
    member.position.x = x;
    member.computeWorldMatrix(true);
    return member;
  };
  const still = box("still", 5_000), moving = box("moving", 5_100);
  root.position.x = 5_000;
  probes.upsert("actor", root, reflectionProbeBindings(["near", "far"].map((id) =>
    ({ id, classId: REFLECTION_PROBE_CLASS_ID, properties: { size: id === "near" ? [800, 400, 800] : [4_000, 4_000, 4_000], resolution: 64 } }))));
  // One capture a frame.
  await vi.waitFor(() => {
    frame();
    expect(probes.diagnostics().map((probe) => probe.published)).toEqual([true, true]);
  });
  frame();
  const { resolve, groupMember } = probes as unknown as Record<"resolve" | "groupMember", (mesh: AbstractMesh) => unknown>;
  expect(resolve.call(probes, still.sourceMesh)).toBeInstanceOf(CubeTexture);
  // Once per batch and draw, and once per moved shape and frame.
  expect(allocatedBytesPerCall(() => { resolve.call(probes, still.sourceMesh); })).toBeLessThan(8);
  expect(allocatedBytesPerCall(() => { groupMember.call(probes, moving); })).toBeLessThan(8);
  expect(moving.sourceMesh).toBe(still.sourceMesh);
});

it("makes no list, iterator or table to move a frame's moving shapes to their groups", async () => {
  const { scene, material, root, probes, publish } = fixture();
  const pool = sceneInstancePool(scene);
  const members = Array.from({ length: 40 }, (_, index) => {
    const member = pool.join({ geometry: { key: "primitive:box", build: (host, source) => MeshBuilder.CreateBox(source, { size: 100 }, host) },
      material, receiveShadows: true, renderingGroupId: 0 }, `shape ${index}`);
    member.position.x = 5_000;
    return member;
  });
  root.position.x = 5_000;
  await publish([800, 400, 800]);
  let at = 0;
  const move = () => {
    at += 1;
    for (let index = 0; index < members.length; index += 1) { members[index]!.position.x = 5_000 + at; members[index]!.computeWorldMatrix(true); }
  };
  // Every list has its size.
  for (let frame = 0; frame < 3; frame += 1) { move(); probes.group(); }
  const batch = members[0]!.sourceMesh;
  move();
  const { sites } = countMade(() => probes.group());
  expect([...sites].filter(([site]) => site.includes("reflection-probes.ts"))).toEqual([]);
  expect(members.every(({ sourceMesh }) => sourceMesh === batch)).toBe(true);
  // Each that leaves the room is found.
  for (const member of members) { member.position.x = 0; member.computeWorldMatrix(true); }
  probes.group();
  expect(members.some(({ sourceMesh }) => sourceMesh === batch)).toBe(false);
});

it("lights nothing by a probe while its actor is hidden, and by the same cube once it shows", async () => {
  const { scene, cube, material, inside, probes, frame, publish } = fixture();
  scene.environmentTexture = cube("sky");
  await publish([800, 400, 800]);
  const captures = vi.mocked(drawOutsideSceneView).mock.calls.length;
  probes.setVisible("actor", false);
  expect((await readyDefines(scene, material, inside)).USE_LOCAL_REFLECTIONMAP_CUBIC).toBe(false);
  probes.setVisible("actor", true);
  frame();
  expect((await readyDefines(scene, material, inside)).USE_LOCAL_REFLECTIONMAP_CUBIC).toBe(true);
  expect(vi.mocked(drawOutsideSceneView).mock.calls.length).toBe(captures);
});

it("gives the scene's environment back once the last mesh a probe recorded is gone", async () => {
  const { inside, probes, frame, publish } = fixture();
  await publish([800, 400, 800]);
  inside.dispose();
  // Any edit asks for a new capture whatever the set.
  probes.markDirty(true);
  frame();
  expect(probes.diagnostics()[0]?.published).toBe(false);
});

/**
 * A capture's bytes at resolution 64: the raw cube's half-float colour with every mip of six faces, and the scene
 * colour target one face is drawn in, with its depth.
 */
const CAPTURE_BYTES_64 = 6 * 8 * (64 * 64 + 32 * 32 + 16 * 16 + 8 * 8 + 4 * 4 + 2 * 2 + 1) + 64 * 64 * (8 + 4);
const captureCube = (scene: Scene) => scene.textures.find((texture) => texture.name === "reflectionProbe:actor:probe");
const captureFace = (scene: Scene) => scene.textures.find((texture) => texture.name === "reflectionProbe:actor:probe:face");

it("frees a runtime probe's raw capture cube once its filtered cube publishes, and captures into a new one when the static scene changes", async () => {
  const { scene, probes, publish, frame } = fixture();
  const environment = () => managedRenderReservations(scene.getEngine()).categoryBytes.environment;
  await publish([800, 400, 800]);
  // Lighting reads the filtered cube alone: the raw half-float cube and its depth go with their lease.
  await vi.waitFor(() => expect(environment()).toBe(0));
  expect(captureCube(scene)).toBeUndefined();
  expect(captureFace(scene)).toBeUndefined();
  const draws = vi.mocked(drawOutsideSceneView).mock.calls.length;
  // Its filtering takes a while: the new cube is held until it finishes.
  let filtered!: () => void;
  vi.mocked(filterEnvironment).mockImplementationOnce(() => new Promise<void>((resolve) => { filtered = resolve; }));
  MeshBuilder.CreateBox("added", { size: 100 }, scene);
  frame();
  expect(vi.mocked(drawOutsideSceneView).mock.calls.length).toBe(draws + 1);
  expect(environment()).toBe(CAPTURE_BYTES_64);
  expect(captureCube(scene)).toBeDefined();
  expect(captureFace(scene)).toBeDefined();
  filtered();
  await vi.waitFor(() => expect(environment()).toBe(0));
  expect(captureCube(scene)).toBeUndefined();
  expect(probes.diagnostics()[0]?.published).toBe(true);
});

it("captures while the game keeps spawning meshes that no probe records, and once more only when the recorded ones change", async () => {
  const { scene, inside, root, probes } = fixture();
  probes.setStaticPredicate((mesh) => mesh === inside || mesh.name === "wall");
  probes.upsert("actor", root, reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [800, 400, 800], resolution: 64 } }]));
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const captures = () => vi.mocked(drawOutsideSceneView).mock.calls.length;
  /** A shot every half second for `seconds`, each gone after the next, and a frame after each. */
  const shoot = async (seconds: number) => {
    const before = captures();
    let last: Mesh | undefined;
    for (let shot = 0; shot < seconds * 2; shot += 1) {
      const next = MeshBuilder.CreateBox("projectile", { size: 5 }, scene);
      last?.dispose();
      last = next;
      now += 500;
      scene.onBeforeRenderObservable.notifyObservers(scene);
      await Promise.resolve();
    }
    return captures() - before;
  };
  expect(await shoot(10)).toBe(1);
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  expect(await shoot(10)).toBe(0);
  MeshBuilder.CreateBox("wall", { size: 100 }, scene);
  expect(await shoot(10)).toBe(1);
});

it("records a mesh whose geometry arrives after a set that kept changing was asked for", async () => {
  const { scene, root, inside, probes } = fixture();
  probes.setStaticPredicate((mesh) => mesh === inside || mesh.name === "wall");
  probes.upsert("actor", root, reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [800, 400, 800], resolution: 64 } }]));
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const captures = () => vi.mocked(drawOutsideSceneView).mock.calls.length;
  const frame = async () => {
    now += 100;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    await Promise.resolve();
  };
  for (let index = 0; index < 20; index++) await frame();
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  // Nothing is left to ask for, so a new wait starts with the shots.
  for (let index = 0; index < 10; index++) await frame();
  const before = captures();
  // Shots for longer than the wait, and among the last ones a wall that has no vertices until after it was asked for.
  let shot: Mesh | undefined, wall: Mesh | undefined;
  // The first of them removed starts it: Babylon reports an added mesh only in a later task.
  for (let index = 0; index < 31; index++) {
    shot?.dispose();
    shot = MeshBuilder.CreateBox("projectile", { size: 5 }, scene);
    if (index === 28) wall = new Mesh("wall", scene);
    await frame();
  }
  expect(captures()).toBe(before);
  VertexData.CreateBox({ size: 100 }).applyToMesh(wall!);
  for (let index = 0; index < 20; index++) await frame();
  expect(captures()).toBe(before + 1);
});

it("captures again at once from a restored graphics context, also when the loss failed the capture under way", async () => {
  const { scene, publish, probes } = fixture();
  const engine = scene.getEngine();
  const captures = () => vi.mocked(drawOutsideSceneView).mock.calls.length;
  await publish([800, 400, 800]);
  const before = captures();
  // The very next frame: nothing in the Scene changed that would have to settle.
  engine.onContextRestoredObservable.notifyObservers(engine);
  // Its cube is empty, so until the probe captured again its meshes reflect the scene's environment.
  expect(probes.diagnostics()[0]?.published).toBe(false);
  let fail!: (error: Error) => void;
  vi.mocked(filterEnvironment).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(captures()).toBe(before + 1);
  // Lost again while that capture is filtered: its failure, heard only after the restore, is not the probe's.
  engine.onContextRestoredObservable.notifyObservers(engine);
  fail(new Error("The context was lost"));
  await vi.waitFor(() => {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(captures()).toBe(before + 2);
  });
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
});

it("publishes nothing a lost graphics context filtered, and tries again while the budget refuses the restored one's capture", async () => {
  const { scene, inside, publish, probes, frame } = fixture();
  const engine = scene.getEngine();
  const captures = () => vi.mocked(drawOutsideSceneView).mock.calls.length;
  const restore = () => engine.onContextRestoredObservable.notifyObservers(engine);
  await publish([800, 400, 800]);
  await vi.waitFor(() => expect(managedRenderReservations(engine).categoryBytes.environment).toBe(0));
  const filler = beginManagedRenderAllocation(engine, availableManagedRenderBytes(engine))!;
  restore();
  const before = captures();
  frame();
  frame();
  expect(captures()).toBe(before);
  filler.release();
  let filtered!: () => void;
  vi.mocked(filterEnvironment).mockImplementationOnce(() => new Promise((resolve) => { filtered = resolve; }));
  frame();
  expect(captures()).toBe(before + 1);
  restore();
  filtered();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(probes.diagnostics()[0]?.published).toBe(false);
  frame();
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  expect(captures()).toBe(before + 2);
  // A cube drawn again where it shows already: what mirrors a mesh it lights draws again too.
  const revision = meshEnvironmentRevision(scene);
  MeshBuilder.CreateBox("added", { size: 100 }, scene).parent = inside;
  frame();
  await vi.waitFor(() => expect(meshEnvironmentRevision(scene)).toBeGreaterThan(revision));
});

it("follows a static set that never stops changing once per wait, each probe in turn", async () => {
  const { scene, root, probes } = fixture();
  probes.upsert("actor", root, reflectionProbeBindings(["a", "b", "c", "d", "e", "f"].map((id) => (
    { id, classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [800, 400, 800], resolution: 64 } }))));
  let now = performance.now();
  vi.spyOn(performance, "now").mockImplementation(() => now);
  const captures = () => vi.mocked(drawOutsideSceneView).mock.calls.length;
  const start = captures();
  // Filtering takes six frames, so with six probes the set changes before the last one shows it.
  const filtering: Array<{ due: number; done: () => void }> = [];
  let frames = 0;
  vi.mocked(filterEnvironment).mockImplementation(() => new Promise((done) => { filtering.push({ due: frames + 6, done }); }));
  const step = async () => {
    frames += 1;
    while (filtering[0] && filtering[0].due <= frames) filtering.shift()!.done();
    scene.onBeforeRenderObservable.notifyObservers(scene);
    for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
  };
  // 12 s at 60 frames a second, with a static mesh built again every 200 ms.
  let wall: Mesh | undefined;
  for (let frame = 0; frame < 720; frame += 1) {
    if (frame % 12 === 0) {
      const next = MeshBuilder.CreateBox("wall", { size: 10 }, scene);
      wall?.dispose();
      wall = next;
    }
    now += 1000 / 60;
    await step();
  }
  const during = captures() - start;
  expect(during).toBeGreaterThanOrEqual(18);
  expect(during).toBeLessThanOrEqual(24);
  // Settled, each shows the last of it.
  now += REFLECTION_PROBE_RECAPTURE_DELAY_MS;
  for (let frame = 0; frame < 30; frame += 1) await step();
  expect(captures() - start).toBe(during + 6);
});

/** Runs the capture's draw with the GPU work recorded in order instead of done. */
function recordedCapture(scene: Scene, conversionReady: boolean) {
  const engine = scene.getEngine();
  const order: string[] = [];
  const views: string[] = [];
  /** The meshes each check asked and each draw drew, by name. */
  const asked: string[] = [];
  const lists: string[] = [];
  /** What a sky past the far clip draws with in each face, and the view it leaves. */
  const skies: { view: string; farPlane: number }[] = [];
  const after: string[] = [];
  const rounded = (matrix: Matrix) => matrix.asArray().map((value) => Math.round(value)).join(",");
  const names = (texture: RenderTargetTexture) => (texture.renderList ?? []).map((mesh) => mesh.name).join(",");
  vi.mocked(drawOutsideSceneView).mockImplementation((_scene, run) => run());
  // As Babylon's own check: it announces a draw of the target, with nothing drawn, to ask its meshes.
  vi.spyOn(RenderTargetTexture.prototype, "isReadyForRendering").mockImplementation(function (this: RenderTargetTexture) {
    asked.push(names(this));
    this.onBeforeRenderObservable.notifyObservers(0);
    this.onAfterUnbindObservable.notifyObservers(this);
    return true;
  });
  vi.spyOn(RenderTargetTexture.prototype, "render").mockImplementation(function (this: RenderTargetTexture) {
    this.onBeforeRenderObservable.notifyObservers(0);
    views.push(rounded(scene.getViewMatrix()));
    lists.push(names(this));
    order.push(`draw ${this.name}`);
    // As Babylon draws a mesh that ignores the far clip: the view is reset with no far clip before it, and after it.
    const camera = scene.activeCamera;
    if (!camera) return;
    const farClip = camera.maxZ;
    camera.maxZ = 0;
    scene.updateTransformMatrix(true);
    skies.push({ view: rounded(scene.getViewMatrix()), farPlane: scene.getProjectionMatrix().m[10]! });
    camera.maxZ = farClip;
    scene.updateTransformMatrix(true);
    after.push(rounded(scene.getViewMatrix()));
  });
  vi.spyOn(engine, "bindFramebuffer").mockImplementation((target, face) => { order.push(`bind ${target.label ?? "cube"} face ${face}`); });
  vi.spyOn(engine, "unBindFramebuffer").mockImplementation(() => {});
  vi.spyOn(engine, "setDepthWrite").mockImplementation((enabled) => { if (order.at(-1) !== `depth writes: ${enabled}`) order.push(`depth writes: ${enabled}`); });
  vi.spyOn(engine, "generateMipMapsForCubemap").mockImplementation((texture) => { order.push(`mips ${texture.isCube ? "cube" : "other"}`); });
  vi.spyOn(DisplayConversion.prototype, "ready").mockImplementation((linear) => { order.push(`conversion from linear: ${linear}`); return conversionReady; });
  vi.spyOn(DisplayConversion.prototype, "draw").mockImplementation((source) => { order.push(`convert ${source.name}`); });
  return { order, views, asked, lists, skies, after };
}

it("captures the sky without the haze that distance fog lays over it in a view", async () => {
  const { scene, publish } = fixture();
  scene.fogEnabled = true;
  scene.fogMode = Scene.FOGMODE_EXP2;
  scene.fogDensity = 0.000015;
  setSceneFogColor(scene, Color3.Black(), true);
  setSkyFog(scene, { drawn: true }, { color: Color3.White(), glow: Color3.White(), toSun: Vector3.Up() });
  const hazes: unknown[] = [];
  vi.mocked(drawOutsideSceneView).mockImplementation(() => { hazes.push(skyHaze(scene)); return true; });
  await publish([800, 400, 800]);
  expect(hazes).toEqual([null]);
  expect(skyHaze(scene)).not.toBeNull();
});

it("keeps each face's own view around a sky that ignores the far clip, which draws without one", async () => {
  const { scene, publish } = fixture();
  scene.activeCamera = new FreeCamera("camera", new Vector3(300, 50, -500), scene);
  const { views, skies, after } = recordedCapture(scene, true);
  await publish([800, 400, 800]);
  expect(new Set(views).size).toBe(6);
  expect(skies.map((sky) => sky.view)).toEqual(views);
  expect(after).toEqual(views);
  for (const sky of skies) expect(sky.farPlane).toBe(1);
  // Afterwards the Scene answers for its camera again.
  scene.updateTransformMatrix(true);
  expect(scene.getViewMatrix().equals(scene.activeCamera.getViewMatrix())).toBe(true);
});

it("stores a Scene Linear view's faces as they are drawn where the cube can hold more than white", async () => {
  const { scene, publish } = fixture();
  scene.getEngine().getCaps().textureHalfFloatRender = true;
  scene.imageProcessingConfiguration.applyByPostProcess = true;
  const { order } = recordedCapture(scene, true);
  let stored: boolean | undefined;
  vi.mocked(filterEnvironment).mockImplementationOnce(async (_engine, source) => { stored = source.gammaSpace; });
  await publish([800, 400, 800]);
  expect(order[0]).toBe("conversion from linear: false");
  expect(stored).toBe(false);
});

it.each([
  ["Scene Linear, faces kept as drawn", true, true, [0.0509, 0.214, 0.5225, 1]],
  ["Scene Linear, faces stored for display", true, false, [0.0509, 0.214, 0.5225, 1]],
  ["display space", false, true, [0.25, 0.5, 0.75, 1]],
] as const)("clears each face with the Scene's background color of that moment, in the space the face draws in (%s)", async (_name, linear, halfFloat, cleared) => {
  const { scene, frame, publish } = fixture();
  const engine = scene.getEngine();
  Object.defineProperty(engine, "useExactSrgbConversions", { value: true });
  engine.getCaps().textureHalfFloatRender = halfFloat;
  scene.imageProcessingConfiguration.applyByPostProcess = linear;
  recordedCapture(scene, true);
  const clears: number[][] = [];
  const draw = vi.mocked(RenderTargetTexture.prototype.render).getMockImplementation()!;
  vi.mocked(RenderTargetTexture.prototype.render).mockImplementation(function (this: RenderTargetTexture, ...args) {
    clears.push(this.clearColor.asArray().map((channel) => Math.round(channel * 1e4) / 1e4));
    draw.apply(this, args);
  });
  scene.clearColor.set(0.25, 0.5, 0.75, 1);
  await publish([800, 400, 800]);
  expect(clears).toEqual(new Array(6).fill(cleared));
  // A later capture follows another color, one the Scene got as a new object too.
  scene.clearColor = new Color4(0, 1, 0, 1);
  MeshBuilder.CreateBox("added", { size: 100 }, scene);
  frame();
  expect(clears.slice(6)).toEqual(new Array(6).fill([0, 1, 0, 1]));
});

it("draws each face with the view's programs, then stores it display-referred in an eight-bit cube's face", async () => {
  const { scene, publish } = fixture();
  scene.getEngine().getCaps().textureHalfFloatRender = false;
  scene.imageProcessingConfiguration.applyByPostProcess = true;
  const { order, views } = recordedCapture(scene, true);
  await publish([800, 400, 800]);
  const face = "reflectionProbe:actor:probe:face";
  expect(order).toEqual([
    "conversion from linear: true",
    // A face's clear writes depth only where depth writes are on, whatever the pass before left.
    ...[0, 1, 2, 3, 4, 5].flatMap((index) => ["depth writes: true", `draw ${face}`, `bind cube face ${index}`, `convert ${face}`]),
    "mips cube",
    // The caller's own state, restored.
    "depth writes: true",
  ]);
  // Each draw looks along its own face's axis.
  expect(new Set(views).size).toBe(6);
  // The Scene keeps its own setting: nothing compiled for the capture alone.
  expect(scene.imageProcessingConfiguration.applyByPostProcess).toBe(true);
  const released = vi.spyOn(DisplayConversion.prototype, "dispose");
  scene.dispose();
  expect(released).toHaveBeenCalledTimes(1);
});

it("draws in each face only the meshes it sees, after asking all of them whether they are ready", async () => {
  const { scene, publish } = fixture();
  MeshBuilder.CreateBox("east", { size: 100 }, scene).position.x = 300;
  MeshBuilder.CreateBox("above", { size: 100 }, scene).position.y = 300;
  // A frame boundary: a mesh compares its transform once under a render id.
  scene.incrementRenderId();
  const { asked, lists } = recordedCapture(scene, true);
  await publish([800, 400, 800]);
  expect(asked).toEqual(["inside,east,above"]);
  // Faces look along +X, -X, -Y, +Y, +Z and -Z from the probe's centre, which the first box surrounds.
  expect(lists).toEqual(["inside,east", "inside", "inside", "inside,above", "inside", "inside"]);
});

it("captures again after a capture: the readiness check before the six draws announces a draw too", async () => {
  const { scene, publish, frame } = fixture();
  const { order } = recordedCapture(scene, true);
  const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
  await publish([800, 400, 800]);
  order.length = 0;
  MeshBuilder.CreateBox("added", { size: 100 }, scene);
  frame();
  expect(warned).not.toHaveBeenCalled();
  expect(order.filter((entry) => entry.startsWith("convert"))).toHaveLength(6);
});

it("copies faces a view that is not Scene Linear already drew for display, and waits for the pass to compile", async () => {
  const { scene, probes, root, frame } = fixture();
  const { order } = recordedCapture(scene, false);
  const filters = vi.mocked(filterEnvironment).mock.calls.length;
  probes.upsert("actor", root, reflectionProbeBindings([{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [800, 400, 800], resolution: 64 } }]));
  frame();
  // Not compiled yet: nothing is drawn and nothing filtered; the probe tries again.
  expect(order.filter((entry) => !entry.startsWith("depth writes"))).toEqual(["conversion from linear: false"]);
  expect(vi.mocked(filterEnvironment).mock.calls.length).toBe(filters);
  expect(probes.diagnostics()[0]?.published).toBe(false);
  vi.mocked(DisplayConversion.prototype.ready).mockReturnValue(true);
  frame();
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  expect(order.filter((entry) => entry.startsWith("convert"))).toHaveLength(6);
});

it("keeps a runtime probe published when the budget refuses its new capture cube, and recaptures once the budget has room", async () => {
  const { scene, probes, publish, frame } = fixture();
  const engine = scene.getEngine();
  await publish([800, 400, 800]);
  // Its first capture cube is already freed, so the filler leaves no room for a new one.
  await vi.waitFor(() => expect(managedRenderReservations(engine).categoryBytes.environment).toBe(0));
  const filler = beginManagedRenderAllocation(engine, availableManagedRenderBytes(engine))!;
  const draws = vi.mocked(drawOutsideSceneView).mock.calls.length;
  MeshBuilder.CreateBox("added", { size: 100 }, scene);
  frame();
  expect(vi.mocked(drawOutsideSceneView).mock.calls.length).toBe(draws);
  expect(probes.diagnostics()[0]?.published).toBe(true);
  // No forced recapture and no further static change: the refused capture retries on its own.
  filler.release();
  frame();
  expect(vi.mocked(drawOutsideSceneView).mock.calls.length).toBe(draws + 1);
  expect(captureCube(scene)).toBeDefined();
});

it("captures an edit made while the last capture was being filtered", async () => {
  const { scene, inside, probes, frame } = fixture();
  inside.parent = new Mesh("editorActor:actor", scene);
  const document = () => ({ ...createDefaultScene(), actors: [createActor("actor", "Probe", {
    components: [{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [800, 400, 800], resolution: 64 } }],
  })] });
  let filtered!: () => void;
  vi.mocked(filterEnvironment).mockImplementationOnce(() => new Promise((resolve) => { filtered = resolve; }));
  probes.syncAuthored(document());
  frame();
  const draws = vi.mocked(drawOutsideSceneView).mock.calls.length;
  probes.syncAuthored(document());
  filtered();
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  await new Promise((resolve) => setTimeout(resolve, 0));
  frame();
  expect(vi.mocked(drawOutsideSceneView).mock.calls.length).toBe(draws + 1);
});

it("captures an edit made while the last capture's filtering fails", async () => {
  const { probes, publish, frame } = fixture();
  await publish([800, 400, 800]);
  let fail!: (error: Error) => void;
  vi.mocked(filterEnvironment).mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  probes.markDirty(true);
  frame();
  const draws = vi.mocked(drawOutsideSceneView).mock.calls.length;
  probes.markDirty(true);
  fail(new Error("The filter's program did not compile"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  frame();
  expect(vi.mocked(drawOutsideSceneView).mock.calls.length).toBe(draws + 1);
});

it("keeps an editor probe's capture cube, which every settled document edit draws again", async () => {
  const { scene, inside, probes, frame } = fixture();
  inside.parent = new Mesh("editorActor:actor", scene);
  const document = createDefaultScene();
  document.actors.push(createActor("actor", "Probe", {
    components: [{ id: "probe", classId: REFLECTION_PROBE_CLASS_ID, properties: { size: [800, 400, 800], resolution: 64 } }],
  }));
  probes.syncAuthored(document);
  frame();
  await vi.waitFor(() => expect(probes.diagnostics()[0]?.published).toBe(true));
  // Past the capture's settling, where a runtime probe frees its cube.
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(managedRenderReservations(scene.getEngine()).categoryBytes.environment).toBe(CAPTURE_BYTES_64);
  expect(captureCube(scene)).toBeDefined();
});
