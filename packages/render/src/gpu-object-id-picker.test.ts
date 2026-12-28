import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { MaterialHelperGeometryRendering } from "@babylonjs/core/Materials/materialHelper.geometryrendering";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Viewport } from "@babylonjs/core/Maths/math.viewport";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { FrameGraph } from "@babylonjs/core/FrameGraph/frameGraph";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { compilePickAhead, gpuPickMesh, pickPixelProjection } from "./gpu-object-id-picker";
import { markSceneReadinessDirty } from "./scene-readiness-signal";

const WIDTH = 240;
const HEIGHT = 160;

/** Top-down `scene.pick` pixel coordinates of a projected point. */
function canvasPixel(ndc: Vector3) {
  return { x: ((ndc.x + 1) / 2) * WIDTH, y: ((1 - ndc.y) / 2) * HEIGHT };
}

describe("pickPixelProjection", () => {
  const projections = {
    perspective: Matrix.PerspectiveFovLH(0.8, WIDTH / HEIGHT, 0.1, 100),
    orthographic: Matrix.OrthoOffCenterLH(-3, 3, -2, 2, 0.1, 30),
  };

  for (const [mode, projection] of Object.entries(projections)) {
    it(`maps only the tapped ${mode} pixel onto the 1×1 target with unchanged depth`, () => {
      // View-space points near the corners and edges of the frame, off pixel boundaries.
      const points = [
        new Vector3(-2.951, 1.971, 7), new Vector3(2.961, -1.983, 7.5),
        new Vector3(2.903, 1.953, 7.2), new Vector3(-2.968, -0.41, 6.8), new Vector3(0.31, -1.991, 7),
      ];
      for (const point of points) {
        const ndc = Vector3.TransformCoordinates(point, projection);
        const pixel = canvasPixel(ndc);
        const px = Math.floor(pixel.x);
        const py = Math.floor(pixel.y);
        expect(px).toBeGreaterThanOrEqual(0);
        expect(px).toBeLessThan(WIDTH);
        expect(py).toBeGreaterThanOrEqual(0);
        expect(py).toBeLessThan(HEIGHT);

        const picked = Vector3.TransformCoordinates(point, pickPixelProjection(projection, px, py, WIDTH, HEIGHT));
        // Position within the tapped pixel becomes position within the target.
        expect(picked.x).toBeCloseTo(2 * (pixel.x - px - 0.5), 4);
        expect(picked.y).toBeCloseTo(-2 * (pixel.y - py - 0.5), 4);
        expect(Math.abs(picked.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(picked.y)).toBeLessThanOrEqual(1);
        expect(picked.z).toBeCloseTo(ndc.z, 6);

        // Neighbouring pixels fall outside the target.
        const right = Vector3.TransformCoordinates(point, pickPixelProjection(projection, px - 1, py, WIDTH, HEIGHT));
        const below = Vector3.TransformCoordinates(point, pickPixelProjection(projection, px, py - 1, WIDTH, HEIGHT));
        expect(right.x).toBeGreaterThan(1);
        expect(below.y).toBeLessThan(-1);
      }
    });
  }
});

const disposers: Array<() => void> = [];
afterEach(() => {
  vi.restoreAllMocks();
  while (disposers.length) disposers.pop()!();
});

/**
 * A Scene with three pickable boxes (ids 1-3 in creation order) on an engine
 * that can build the pick graph headless. The boxes stand one behind another
 * on the centre pixel's ray, so each reaches the tap unless a test moves it.
 * The one GPU boundary, the 1×1 read-back, returns whatever id `hit` names.
 * `floatingOrigin` makes the scene floating-origin, like the editor's engine.
 */
function pickFixture({ floatingOrigin = false } = {}) {
  const engine = adaptNullEngineFrameGraph(new NullEngine({
    renderWidth: WIDTH,
    renderHeight: HEIGHT,
    textureSize: 4,
    deterministicLockstep: false,
    lockstepMaxSteps: 1,
  }));
  Object.assign(engine.getCaps(), { maxDrawBuffers: 4, drawBuffersExtension: true });
  if (floatingOrigin) vi.spyOn(engine, "getCreationOptions").mockReturnValue({ useLargeWorldRendering: true });
  const scene = new Scene(engine);
  const camera = new FreeCamera("camera", new Vector3(0, 0, -8), scene);
  camera.setTarget(Vector3.Zero());
  scene.activeCamera = camera;
  const meshes = ["Left", "Middle", "Right"].map((name, index) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.position.z = (index - 1) * 2;
    mesh.computeWorldMatrix(true);
    mesh.material = new StandardMaterial(`${name} Material`, scene);
    return mesh;
  });
  scene.updateTransformMatrix();
  let id = 0;
  const writeHit = (buffer: ArrayBufferView) => {
    (buffer as Uint8Array).set([(id >> 16) & 255, (id >> 8) & 255, id & 255]);
    return buffer;
  };
  const readback = vi.spyOn(engine, "_readTexturePixels")
    .mockImplementation(async (_texture, _width, _height, _face, _level, buffer) => writeHit(buffer!));
  // CPU fallbacks are reported through console.warn; keep the test log clean and let tests read what was said.
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  return {
    engine, scene, camera, meshes, readback, writeHit, warn,
    hit: (value: number) => { id = value; },
    tap: () => gpuPickMesh(scene, WIDTH / 2, HEIGHT / 2),
    /** Babylon re-reads a world matrix once per render id and nothing here renders, so moving a mesh recomputes it. */
    place: (mesh: AbstractMesh, x: number) => { mesh.position.x = x; mesh.computeWorldMatrix(true); },
    /**
     * Live render pass ids of the pick graph: its object renderer and that
     * renderer's depth-peeling helper. A leaked or rebuilt graph changes them.
     */
    livePickPassIds: () => engine.getRenderPassNames().flatMap((name, id) =>
      name?.startsWith("GPU Pick") || name?.startsWith("DepthPeelingRenderer") ? [id] : []),
  };
}
type PickFixture = ReturnType<typeof pickFixture>;

/** Strict readiness probes (`mesh.isReady(true)`) each mesh receives; drawing only asks `isReady(false)`. */
function probeTracker(meshes: readonly AbstractMesh[]) {
  const spies = new Map<AbstractMesh, MockInstance<AbstractMesh["isReady"]>>();
  const watch = (mesh: AbstractMesh) => { spies.set(mesh, vi.spyOn(mesh, "isReady")); };
  meshes.forEach(watch);
  const strict = (mesh: AbstractMesh) => spies.get(mesh)!.mock.calls.filter(([complete]) => complete === true).length;
  return {
    watch,
    async probedDuring(action: () => Promise<unknown>) {
      const before = new Map([...spies.keys()].map((mesh) => [mesh, strict(mesh)]));
      await action();
      return [...spies.keys()].filter((mesh) => strict(mesh) > before.get(mesh)!).map((mesh) => mesh.name);
    },
  };
}

/**
 * Replace the 1×1 read-back with what the GPU would write: the id of the mesh nearest the camera
 * that actually reached a draw call in the pick pass. A mesh the pass skips (its variant is not
 * ready when drawn) leaves whatever lies behind it, which is how a stale mesh makes a tap select
 * the wrong actor. Each execution also records the view matrices the pass drew through.
 */
function readBackNearestDrawn(f: PickFixture) {
  const executions: Array<{ drawn: Mesh[]; views: Matrix[] }> = [];
  let current: { drawn: Mesh[]; views: Matrix[] } | undefined;
  const execute = FrameGraph.prototype.execute;
  vi.spyOn(FrameGraph.prototype, "execute").mockImplementation(function (this: FrameGraph) {
    current = { drawn: [], views: [] };
    executions.push(current);
    try { execute.call(this); } finally { current = undefined; }
  });
  const draw = Mesh.prototype._draw;
  vi.spyOn(Mesh.prototype, "_draw").mockImplementation(function (this: Mesh, subMesh, fillMode, instancesCount) {
    current?.drawn.push(this);
    return draw.call(this, subMesh, fillMode, instancesCount);
  });
  const setTransform = Scene.prototype.setTransformMatrix;
  vi.spyOn(Scene.prototype, "setTransformMatrix").mockImplementation(function (this: Scene, view, projection, ...rest) {
    if (current) current.views.push(view.clone());
    return setTransform.call(this, view, projection, ...rest);
  });
  f.readback.mockImplementation(async (_texture, _width, _height, _face, _level, buffer) => {
    // A level of detail is placed by its master.
    const reach = (mesh: Mesh) => Vector3.Distance(f.camera.position, (mesh._masterMesh ?? mesh).getAbsolutePosition());
    const nearest = [...(executions.at(-1)?.drawn ?? [])].sort((a, b) => reach(a) - reach(b))[0];
    // A level of detail is drawn for its master.
    f.hit(nearest ? f.meshes.indexOf((nearest._masterMesh ?? nearest) as Mesh) + 1 : 0);
    return f.writeHit(buffer!);
  });
  return executions;
}

/**
 * Babylon recompiles a changed material's variant asynchronously and a draw skips the mesh until it
 * lands. Calling the returned function makes the next two readiness answers for `mesh`'s material
 * "not ready", which stands in for that wait.
 */
function recompilesAfterChange(mesh: Mesh) {
  const material = mesh.material!;
  const isReady = material.isReadyForSubMesh.bind(material);
  let pending = 0;
  vi.spyOn(material, "isReadyForSubMesh").mockImplementation((...args) => {
    if (pending === 0) return isReady(...args);
    pending -= 1;
    return false;
  });
  return () => { pending = 2; };
}

describe("gpuPickMesh", () => {
  it("serves every tap from one persistent pass instead of building and leaking one per tap", async () => {
    const f = pickFixture();
    f.hit(2);
    expect((await f.tap())?.name).toBe("Middle");
    const built = f.livePickPassIds();
    expect(built.length).toBeGreaterThan(0);
    for (let tap = 0; tap < 2; tap += 1) expect((await f.tap())?.name).toBe("Middle");
    f.hit(0);
    expect(await f.tap()).toBeNull();
    expect(f.livePickPassIds()).toEqual(built);
    expect(f.scene.objectRenderers).toHaveLength(1);
  });

  it("writes ids for the current tap's pickable meshes, with a LOD level reporting its master, and keeps none while idle", async () => {
    const f = pickFixture();
    const lod = MeshBuilder.CreateBox("Middle LOD", {}, f.scene);
    lod.isPickable = false;
    f.meshes[1]!.addLODLevel(20, lod);
    const [left, middle, right] = f.meshes as [Mesh, Mesh, Mesh];
    const written = (mesh: AbstractMesh) =>
      MaterialHelperGeometryRendering.GetConfiguration(f.scene.objectRenderers[0]!.renderPassId)!.objectIdProvider!(mesh);
    // The numbering as the draw sees it.
    let probed: AbstractMesh[] = [left, middle, right, lod];
    const numbering: number[][] = [];
    const execute = FrameGraph.prototype.execute;
    vi.spyOn(FrameGraph.prototype, "execute").mockImplementation(function (this: FrameGraph) {
      numbering.push(probed.map(written));
      execute.call(this);
    });
    f.hit(3);
    expect((await f.tap())?.name).toBe("Right");
    expect(numbering).toEqual([[1, 2, 3, 2]]);
    // An idle pass holds no numbering, and with it no reference to every pickable mesh.
    expect(probed.map(written)).toEqual([0, 0, 0, 0]);

    // The persistent pass must not keep the previous tap's numbering.
    left.dispose();
    probed = [middle, right, lod];
    f.hit(1);
    expect((await f.tap())?.name).toBe("Middle");
    expect(numbering.at(-1)).toEqual([1, 2, 1]);
  });

  it("answers overlapping taps one at a time, each with its own read-back", async () => {
    const f = pickFixture();
    const execute = FrameGraph.prototype.execute;
    let awaitingReadback = 0;
    let deepest = 0;
    vi.spyOn(FrameGraph.prototype, "execute").mockImplementation(function (this: FrameGraph) {
      execute.call(this);
      deepest = Math.max(deepest, ++awaitingReadback);
    });
    const hits = [1, 3, 2];
    let read = 0;
    f.readback.mockImplementation(async (_texture, _width, _height, _face, _level, buffer) => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      awaitingReadback -= 1;
      f.hit(hits[read++]!);
      return f.writeHit(buffer!);
    });
    const results = await Promise.all([f.tap(), f.tap(), f.tap()]);
    expect(results.map((mesh) => mesh?.name)).toEqual(["Left", "Right", "Middle"]);
    // A second pass drawn before the first read-back would overwrite the shared 1×1 texel.
    expect(deepest).toBe(1);
  });

  describe("readiness", () => {
    it("strictly probes every mesh it draws on every tap, since a proof can go stale without any signal", async () => {
      const f = pickFixture();
      const probes = probeTracker(f.meshes);
      f.hit(2);
      await f.tap();
      for (let tap = 0; tap < 2; tap += 1)
        expect(await probes.probedDuring(async () => { await f.tap(); })).toEqual(["Left", "Middle", "Right"]);
    });

    it("probes and draws a mesh that was added since the last tap", async () => {
      const f = pickFixture();
      f.hit(2);
      await f.tap();
      const extra = MeshBuilder.CreateBox("Extra", {}, f.scene);
      extra.material = new StandardMaterial("Extra Material", f.scene);
      const probes = probeTracker([extra]);
      expect(await probes.probedDuring(async () => { await f.tap(); })).toEqual(["Extra"]);
    });

    it("answers undefined for the CPU fallback when a mesh is not ready in time, then recovers on the same pass", async () => {
      const f = pickFixture();
      let now = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      // Each strict probe of the stuck mesh costs 600 ms of the one-second budget.
      const stuck = vi.spyOn(f.meshes[1]!, "isReady").mockImplementation(() => { now += 600; return false; });
      f.hit(1);
      expect(await f.tap()).toBeUndefined();
      const built = f.livePickPassIds();
      expect(built.length).toBeGreaterThan(0);
      stuck.mockRestore();
      expect((await f.tap())?.name).toBe("Left");
      expect(f.livePickPassIds()).toEqual(built);
      expect(f.scene.objectRenderers).toHaveLength(1);
    });

    it("probes the meshes behind a waiting one ahead again on the next tap after one that gave up", async () => {
      const f = pickFixture();
      // A driver that links in parallel: while the pass waits on one mesh it probes the next ones ahead.
      f.engine.getCaps().parallelShaderCompile = { COMPLETION_STATUS_KHR: 0x91b1 };
      let now = 1_000;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      const [left] = f.meshes;
      // Strict probes each mesh still answers unready; each of Left's costs 600 ms of the one-second budget.
      const waits = new Map<AbstractMesh, number>(f.meshes.map((mesh) => [mesh, Infinity]));
      const probes: string[] = [];
      for (const mesh of f.meshes) {
        const isReady = mesh.isReady.bind(mesh);
        vi.spyOn(mesh, "isReady").mockImplementation((complete, ...rest) => {
          if (!complete) return isReady(complete, ...rest);
          const remaining = waits.get(mesh) ?? 0;
          probes.push(`${mesh.name} ${remaining > 0 ? "waits" : "ready"}`);
          if (remaining === 0) return isReady(complete, ...rest);
          waits.set(mesh, remaining - 1);
          if (mesh === left) now += 600;
          return false;
        });
      }
      // Nothing becomes ready: the tap gives up, after probing Middle and Right ahead.
      expect(await f.tap()).toBeUndefined();
      // Middle and Right are ready now and Left answers once more; changed readiness inputs make the next tap wait.
      waits.clear();
      waits.set(left!, 1);
      markSceneReadinessDirty(f.scene);
      probes.length = 0;
      f.hit(1);
      expect((await f.tap())?.name).toBe("Left");
      // While the pass waits on Left, it probes the meshes behind it ahead again.
      expect(probes.slice(0, 3)).toEqual(["Left waits", "Middle ready", "Right ready"]);
    });
  });

  describe("candidates", () => {
    /** Names of the meshes each pick pass draws, read once the graph has executed. */
    function drawnLists(f: PickFixture) {
      const drawn: string[][] = [];
      const execute = FrameGraph.prototype.execute;
      vi.spyOn(FrameGraph.prototype, "execute").mockImplementation(function (this: FrameGraph) {
        execute.call(this);
        drawn.push((f.scene.objectRenderers[0]!.renderList ?? []).map((mesh) => mesh.name));
      });
      return drawn;
    }

    it("draws and probes only the meshes that can reach the tapped pixel", async () => {
      const f = pickFixture();
      f.place(f.meshes[0]!, -3);
      f.place(f.meshes[2]!, 3);
      const probes = probeTracker(f.meshes);
      const drawn = drawnLists(f);
      f.hit(2);
      const picks: Array<AbstractMesh | null | undefined> = [];
      expect(await probes.probedDuring(async () => { picks.push(await f.tap()); })).toEqual(["Middle"]);
      // Ids still number every pickable mesh, so the read-back id keeps its meaning.
      expect(picks.map((mesh) => mesh?.name)).toEqual(["Middle"]);
      expect(drawn).toEqual([["Middle"]]);
    });

    it("lets a tap's own test hit meshes that are not pickable, and later taps without one still leave them out", async () => {
      // Play's meshes are never pickable.
      const f = pickFixture(), middle = f.meshes[1]!;
      for (const mesh of f.meshes) mesh.isPickable = false;
      const drawn = drawnLists(f);
      f.hit(1);
      expect(await gpuPickMesh(f.scene, WIDTH / 2, HEIGHT / 2, (mesh) => mesh === middle)).toBe(middle);
      expect(drawn).toEqual([["Middle"]]);
      expect(await f.tap()).toBeNull();
      expect(drawn).toHaveLength(1);
    });

    it("answers a tap on empty space without building or drawing a pass", async () => {
      const f = pickFixture();
      for (const mesh of f.meshes) f.place(mesh, 3);
      const drawn = drawnLists(f);
      expect(await f.tap()).toBeNull();
      expect(drawn).toEqual([]);
      expect(f.livePickPassIds()).toEqual([]);
    });

    it("still draws a displaced mesh whose static bounds miss the pixel, and finds its hit", async () => {
      const f = pickFixture();
      const displaced = f.meshes[2]!;
      f.place(displaced, 3);
      displaced.material!.metadata = { boundsPadding: 1 };
      f.place(f.meshes[0]!, -3);
      const drawn = drawnLists(f);
      f.hit(3);
      expect((await f.tap())?.name).toBe("Right");
      expect(drawn).toEqual([["Middle", "Right"]]);
    });

    describe("a mesh that outlasts the readiness wait", () => {
      function stuckMiddle(f: PickFixture) {
        let now = 1_000;
        vi.spyOn(performance, "now").mockImplementation(() => now);
        const middle = f.meshes[1]!;
        const stuckMaterial = middle.material;
        // Each strict probe costs 600 ms of the one-second budget, until the material is replaced.
        const probe = vi.spyOn(middle, "isReady").mockImplementation(() => {
          if (middle.material !== stuckMaterial) return true;
          now += 600;
          return false;
        });
        return { middle, probe, sleeps: vi.spyOn(globalThis, "setTimeout") };
      }
      /** How often the readiness wait slept between polls. */
      const pollSleeps = (sleeps: { mock: { calls: readonly (readonly unknown[])[] } }) => sleeps.mock.calls.filter((call) => call[1] === 16).length;

      it("takes the CPU ray at once on the next tap that needs it, without waiting again", async () => {
        const f = pickFixture();
        const { probe, sleeps } = stuckMiddle(f);
        expect(await f.tap()).toBeUndefined();
        const waited = pollSleeps(sleeps);
        const probed = probe.mock.calls.length;
        expect(waited).toBeGreaterThan(0);
        expect(await f.tap()).toBeUndefined();
        expect(pollSleeps(sleeps)).toBe(waited);
        // One probe, to notice if it became ready meanwhile.
        expect(probe.mock.calls.length - probed).toBeGreaterThan(0);
        expect(probe.mock.calls.length - probed).toBeLessThan(probed);
      });

      it("is waited for again, not skipped, once its material changes", async () => {
        const f = pickFixture();
        const { middle, probe } = stuckMiddle(f);
        expect(await f.tap()).toBeUndefined();
        const probed = probe.mock.calls.length;
        middle.material = new StandardMaterial("Replacement", f.scene);
        f.hit(2);
        expect((await f.tap())?.name).toBe("Middle");
        expect(probe.mock.calls.length).toBeGreaterThan(probed);
      });

      it("is waited for again once the scene's readiness inputs change", async () => {
        const f = pickFixture();
        const { sleeps } = stuckMiddle(f);
        expect(await f.tap()).toBeUndefined();
        const waited = pollSleeps(sleeps);
        markSceneReadinessDirty(f.scene);
        expect(await f.tap()).toBeUndefined();
        expect(pollSleeps(sleeps)).toBeGreaterThan(waited);
      });

      it("recovers on the next tap when it became ready by itself", async () => {
        const f = pickFixture();
        const { probe } = stuckMiddle(f);
        expect(await f.tap()).toBeUndefined();
        probe.mockRestore();
        f.hit(1);
        expect((await f.tap())?.name).toBe("Left");
      });

      it("does not hold up taps whose pixel it cannot reach", async () => {
        const f = pickFixture();
        const left = f.meshes[0]!;
        f.place(left, -3);
        vi.spyOn(left, "isReady").mockReturnValue(false);
        f.hit(2);
        expect((await f.tap())?.name).toBe("Middle");
      });
    });
  });

  describe("a mesh changed in place after the pass drew it", () => {
    // A skeleton created after the first tap would join the scene's skeleton list, which already ends
    // every readiness proof, so the rig exists beforehand and is only assigned later.
    const changes: Array<[string, (f: PickFixture, mesh: Mesh, rig: Skeleton) => void]> = [
      ["a define-changing markDirty", (_f, mesh) => mesh.material!.markDirty(true)],
      ["an existing skeleton is assigned", (_f, mesh, rig) => { mesh.skeleton = rig; }],
      ["a morph target manager is assigned", (f, mesh) => { mesh.morphTargetManager = new MorphTargetManager(f.scene); }],
      ["its vertex layout changes", (_f, mesh) => { mesh.setVerticesData(VertexBuffer.ColorKind, new Float32Array(mesh.getTotalVertices() * 4).fill(1)); }],
    ];

    it.each(changes)("is still the mesh a tap selects after %s", async (_name, change) => {
      const f = pickFixture();
      readBackNearestDrawn(f);
      const front = f.meshes[0]!;
      const rig = new Skeleton("rig", "rig", f.scene);
      const recompile = recompilesAfterChange(front);
      expect((await f.tap())?.name).toBe("Left");
      expect((await f.tap())?.name).toBe("Left");
      change(f, front, rig);
      recompile();
      // The mesh in front must still win: the tap may not draw around it and select what lies behind.
      expect((await f.tap())?.name).toBe("Left");
    });
  });

  describe("an actor showing a level of detail whose variant is not ready", () => {
    it("is waited for, so the tap still selects the actor instead of what lies behind it", async () => {
      const f = pickFixture();
      const executions = readBackNearestDrawn(f);
      const front = f.meshes[0]!;
      // The camera is 6 units from Left, so a level starting at 5 is the one a tap draws, not the master.
      const level = MeshBuilder.CreateBox("Left LOD", {}, f.scene);
      level.isPickable = false;
      level.material = new StandardMaterial("Left LOD Material", f.scene);
      front.addLODLevel(5, level);
      // A blocked level is skipped by the renderer's own readiness check and by Mesh.isReady(true)'s
      // LOD pass, which is not a complete check: only the pick can make sure its variant is there.
      recompilesAfterChange(level)();
      expect((await f.tap())?.name).toBe("Left");
      expect(executions.at(-1)!.drawn).toContain(level);
    });
  });

  it("picks the pixel of a preview's own target, not of an Engine buffer that no Scene has sized yet", async () => {
    const f = pickFixture();
    readBackNearestDrawn(f);
    vi.spyOn(f.engine, "getRenderWidth").mockReturnValue(8);
    vi.spyOn(f.engine, "getRenderHeight").mockReturnValue(8);
    f.camera.outputRenderTarget = new RenderTargetTexture("preview", { width: 800, height: 800 }, f.scene);
    f.scene.updateTransformMatrix(true);
    // The front box stands beside the tapped point, within the eighth of the view the Engine's own pixel would cover.
    f.place(f.meshes[0]!, 1);
    expect((await gpuPickMesh(f.scene, 4.1, 4.1))?.name).toBe("Middle");
  });

  describe("a tap made while an earlier one is still waiting", () => {
    it("projects through the camera it was made with, not the one that has moved since", async () => {
      const f = pickFixture();
      const executions = readBackNearestDrawn(f);
      const material = f.meshes[0]!.material!;
      const isReady = material.isReadyForSubMesh.bind(material);
      let released = false;
      vi.spyOn(material, "isReadyForSubMesh").mockImplementation((...args) => released && isReady(...args));
      const original = f.camera.getViewMatrix().clone();
      const first = f.tap();
      // The first tap is now polling for the front mesh.
      await new Promise((resolve) => setTimeout(resolve, 80));
      f.camera.position.z -= 4;
      const moved = f.camera.getViewMatrix(true).clone();
      const second = f.tap();
      released = true;
      expect((await Promise.all([first, second])).map((mesh) => mesh?.name)).toEqual(["Left", "Left"]);
      expect(original.equals(moved)).toBe(false);
      expect(executions).toHaveLength(2);
      expect(executions[0]!.views.length).toBeGreaterThan(0);
      expect(executions[0]!.views.every((view) => view.equals(original))).toBe(true);
      expect(executions[1]!.views.length).toBeGreaterThan(0);
      expect(executions[1]!.views.every((view) => view.equals(moved))).toBe(true);
    });
  });

  describe("falling back to the CPU ray", () => {
    /** A clock the test owns, started far from every other test's so the rate limit never carries over. */
    let epoch = 0;
    function ownClock() {
      epoch += 1e9;
      let now = epoch;
      vi.spyOn(performance, "now").mockImplementation(() => now);
      return { advance: (ms: number) => { now += ms; } };
    }
    const said = (f: PickFixture) => f.warn.mock.calls.map((call) => String(call[0]));

    it("says which mesh was not ready in time", async () => {
      const f = pickFixture();
      const clock = ownClock();
      vi.spyOn(f.meshes[1]!, "isReady").mockImplementation(() => { clock.advance(600); return false; });
      expect(await f.tap()).toBeUndefined();
      expect(said(f)).toHaveLength(1);
      expect(said(f)[0]).toMatch(/not ready/i);
      expect(said(f)[0]).toContain("Middle");
    });

    it("says why a failed read-back fell back", async () => {
      const f = pickFixture();
      ownClock();
      f.readback.mockRejectedValueOnce(new Error("device lost"));
      expect(await f.tap()).toBeUndefined();
      expect(said(f)).toHaveLength(1);
      expect(said(f)[0]).toContain("device lost");
    });

    it("says when the camera viewport is not full-frame", async () => {
      const f = pickFixture();
      ownClock();
      f.camera.viewport = new Viewport(0, 0, 0.5, 1);
      expect(await f.tap()).toBeUndefined();
      expect(said(f)).toHaveLength(1);
      expect(said(f)[0]).toMatch(/viewport/i);
    });

    it("says when a mesh that timed out earlier lies under the pixel", async () => {
      const f = pickFixture();
      const clock = ownClock();
      vi.spyOn(f.meshes[1]!, "isReady").mockImplementation(() => { clock.advance(600); return false; });
      expect(await f.tap()).toBeUndefined();
      clock.advance(10_000);
      expect(await f.tap()).toBeUndefined();
      expect(said(f)).toHaveLength(2);
      expect(said(f)[1]).toMatch(/earlier/i);
      expect(said(f)[1]).toContain("Middle");
    });

    it("reports a repeated cause once per interval", async () => {
      const f = pickFixture();
      const clock = ownClock();
      f.readback.mockRejectedValue(new Error("device lost"));
      await f.tap();
      clock.advance(100);
      await f.tap();
      expect(said(f)).toHaveLength(1);
      clock.advance(60_000);
      await f.tap();
      expect(said(f)).toHaveLength(2);
    });
  });

  it("draws in its own scene's floating-origin context, not the one of the scene that rendered last", async () => {
    const f = pickFixture({ floatingOrigin: true });
    // Between frames Babylon's context is the last scene to render, in the editor the gizmo layer, and it
    // recomputes every viewProjection a draw uploads from that scene's matrices: a pick drawn in it would
    // rasterise the full view into its 1×1 target. This scene stands for the gizmo layer.
    const gizmoLayer = new Scene(f.engine);
    disposers.push(() => gizmoLayer.dispose());
    gizmoLayer.activeCamera = new FreeCamera("gizmo camera", new Vector3(0, 0, -8), gizmoLayer);
    gizmoLayer.render();
    const context = FloatingOriginCurrentScene.getScene;
    expect(context()).toBe(gizmoLayer);

    const contexts: Array<Scene | undefined> = [];
    const setTransform = Scene.prototype.setTransformMatrix;
    vi.spyOn(Scene.prototype, "setTransformMatrix").mockImplementation(function (this: Scene, ...args) {
      if (this === f.scene) contexts.push(FloatingOriginCurrentScene.getScene());
      return setTransform.apply(this, args);
    });
    f.hit(2);
    expect((await f.tap())?.name).toBe("Middle");
    // The pass's init hook, the restore of the camera's matrices and every readiness probe.
    expect(contexts.length).toBeGreaterThan(0);
    expect(contexts.every((scene) => scene === f.scene)).toBe(true);
    expect(FloatingOriginCurrentScene.getScene).toBe(context);
  });

  describe("regular instances, which draw in one batch under their source's id", () => {
    /** The read-back writes the id the pass gives `mesh`, as the GPU does for the batch `mesh` is the source of. */
    function batchHit(f: PickFixture, mesh: AbstractMesh) {
      f.readback.mockImplementation(async (_texture, _width, _height, _face, _level, buffer) => {
        f.hit(MaterialHelperGeometryRendering.GetConfiguration(f.scene.objectRenderers[0]!.renderPassId)!.objectIdProvider!(mesh));
        return f.writeHit(buffer!);
      });
    }
    /** An instance of `source` (a glTF node instance) at `x`, `z`. */
    function instanceOf(source: Mesh, name: string, x: number, z: number) {
      const instance = source.createInstance(name);
      instance.position.set(x, 0, z);
      instance.computeWorldMatrix(true);
      return instance;
    }

    it("answers the instance the tapped pixel shows, not the source the batch drew as", async () => {
      const f = pickFixture();
      const right = f.meshes[2]!;
      // In front of every box on the centre pixel's ray, and one beside it.
      instanceOf(right, "Nearest Instance", 0, -5);
      instanceOf(right, "Beside Instance", 2.5, -5);
      batchHit(f, right);
      expect((await f.tap())?.name).toBe("Nearest Instance");
      // The source itself, nearer than its instances on the ray, is what the pixel shows.
      right.position.z = -6;
      right.computeWorldMatrix(true);
      expect((await f.tap())?.name).toBe("Right");
    });

    it("numbers a hidden source, which draws only its instances, and answers the instance", async () => {
      const f = pickFixture();
      const source = MeshBuilder.CreateBox("Hidden Source", {}, f.scene);
      source.material = new StandardMaterial("Hidden Source Material", f.scene);
      source.isVisible = false;
      source.isPickable = false;
      instanceOf(source, "Instance", 0, -5);
      batchHit(f, source);
      expect((await f.tap())?.name).toBe("Instance");
    });

    it("hands the tap to the CPU ray when the pixel's ray meets none of the batch", async () => {
      const f = pickFixture();
      const right = f.meshes[2]!;
      // Morphed, the batch is drawn wherever its bounds stand, and its id at a pixel its bind pose misses is a draw
      // the ray cannot place.
      right.morphTargetManager = new MorphTargetManager(f.scene);
      instanceOf(right, "Beside Instance", 3, -5);
      f.place(right, 3);
      batchHit(f, right);
      expect(await f.tap()).toBeUndefined();
      expect(f.warn).toHaveBeenCalledWith(expect.stringContaining("meets none of \"Right\"'s drawn instances"));
    });
  });

  describe("lifecycle", () => {
    it("falls back to the CPU ray after a failed read-back and rebuilds without leaking the failed pass", async () => {
      const f = pickFixture();
      f.readback.mockRejectedValueOnce(new Error("device lost"));
      expect(await f.tap()).toBeUndefined();
      expect(f.livePickPassIds()).toEqual([]);
      f.hit(2);
      expect((await f.tap())?.name).toBe("Middle");
      expect(f.livePickPassIds().length).toBeGreaterThan(0);
      expect(f.scene.objectRenderers).toHaveLength(1);
    });

    it("compiles what a tap at a pressed point draws without drawing, so that the tap compiles nothing", async () => {
      const f = pickFixture();
      // Off the pressed point, and its bounds say so: that tap does not draw it.
      f.place(f.meshes[2]!, 6);
      const execute = vi.spyOn(FrameGraph.prototype, "execute"), { probedDuring } = probeTracker(f.meshes);
      const press = async () => {
        compilePickAhead(f.scene, WIDTH / 2, HEIGHT / 2);
        await new Promise((resolve) => setTimeout(resolve, 20));
      };
      expect(await probedDuring(press)).not.toContain("Right");
      // Babylon asks for one Material after another; a later press finds the first ready.
      expect(await probedDuring(press)).toEqual(["Left", "Middle"]);
      expect(execute).not.toHaveBeenCalled();
      expect(f.readback).not.toHaveBeenCalled();
      await press();
      const compiled = vi.spyOn(f.engine, "createEffect"), passes = f.livePickPassIds();
      f.hit(1);
      expect((await f.tap())?.name).toBe("Left");
      expect(compiled).not.toHaveBeenCalled();
      expect(f.livePickPassIds()).toEqual(passes);
    });

    it("releases the pass with the scene", async () => {
      const f = pickFixture();
      f.hit(1);
      await f.tap();
      expect(f.livePickPassIds().length).toBeGreaterThan(0);
      f.scene.dispose();
      expect(f.livePickPassIds()).toEqual([]);
      expect(f.scene.objectRenderers).toHaveLength(0);
    });

    it("releases a pass whose scene is disposed while it is still building", async () => {
      const f = pickFixture();
      const build = FrameGraph.prototype.buildAsync;
      vi.spyOn(FrameGraph.prototype, "buildAsync").mockImplementation(async function (this: FrameGraph, waitForReadiness) {
        f.scene.dispose();
        return build.call(this, waitForReadiness);
      });
      f.hit(1);
      expect(await f.tap()).toBeUndefined();
      expect(f.livePickPassIds()).toEqual([]);
      expect(f.scene.objectRenderers).toHaveLength(0);
    });
  });
});
