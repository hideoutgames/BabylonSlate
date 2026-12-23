import { Camera } from "@babylonjs/core/Cameras/camera";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { afterEach, describe, expect, it, vi } from "vitest";
import { trackFirstDraws } from "./first-draw-stats";
import { markEditorHelperMesh } from "./helper-mesh";
import { createPrimitiveMesh } from "./scene-component-mesh";
import { applyAssignMesh, createSnapshotSceneBinding } from "./snapshot-apply";
import { RENDERING_GROUP } from "./sorting";
import { normalizeRenderingQuality } from "@haptic/core";
import { setSceneRenderSettings } from "./scene-render-mode";
import {
  allowSceneOcclusionCulling, OCCLUDER_TRIANGLE_BUDGET, primitiveOccluderShape, sceneOcclusionBuffer, sceneOcclusionCulling,
  sceneOcclusionDiagnostics, setOccluderMode, setSceneOcclusionFrozen, registerModelOccluder, verifyKeptOcclusionBuffers, ViewOcclusion,
  forceOcclusionEveryFrame,
} from "./view-occlusion";
import { OcclusionBuffer } from "./occlusion-raster";

const engines: NullEngine[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const engine of engines.splice(0)) engine.dispose();
});

/** Worlds measure in centimetres, as the 1.5 m primitive boxes do: positions below are written in metres. */
const M = 100;

/** A camera at the origin looking down +Z, a 9 m wall 5 m ahead, and boxes behind and beside it. */
function view({ rightHanded = false } = {}) {
  const engine = new NullEngine({ renderWidth: 512, renderHeight: 256, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  const scene = new Scene(engine);
  scene.useRightHandedSystem = rightHanded;
  const camera = new UniversalCamera("camera", Vector3.Zero(), scene);
  if (rightHanded) camera.setTarget(new Vector3(0, 0, 5 * M));
  camera.minZ = 0.1 * M;
  camera.maxZ = 1000 * M;
  scene.activeCamera = camera;
  allowSceneOcclusionCulling(scene, "setting");
  occlusionSetting(scene, true);
  const world = (mesh: Mesh) => {
    mesh.renderingGroupId = RENDERING_GROUP.world;
    return mesh;
  };
  const wall = world(createPrimitiveMesh(scene, "wall", "box"));
  wall.position.set(0, 0, 5 * M);
  wall.scaling.set(6, 4, 0.2);
  const hidden = world(createPrimitiveMesh(scene, "hidden", "box"));
  hidden.position.set(0, 0, 12 * M);
  const beside = world(createPrimitiveMesh(scene, "beside", "box"));
  beside.position.set(9 * M, 0, 12 * M);
  const meshes: AbstractMesh[] = [wall, hidden, beside];
  const occlusion = new ViewOcclusion();
  /** Filters `list` after a frame of the scene, which gives each mesh its colour pass Effect (the first-draw rule). */
  const filter = (list: readonly AbstractMesh[] = meshes) => {
    scene.render();
    return occlusion.filter(list, camera, camera.renderPassId);
  };
  return { engine, scene, camera, wall, hidden, beside, meshes, occlusion, filter, world };
}

const names = (meshes: readonly AbstractMesh[]) => meshes.map((mesh) => mesh.name);

/** Sets the Occlusion Culling quality setting of `scene`'s project. */
function occlusionSetting(scene: Scene, occlusionCulling: boolean): void {
  setSceneRenderSettings(scene, { quality: normalizeRenderingQuality({}), occlusionCulling });
}

describe("primitiveOccluderShape", () => {
  const min = [-0.75, -0.75, -0.75], max = [0.75, 0.75, 0.75];

  it("is the box itself for a box, inscribed for a sphere and a cylinder, flat and single-sided for a plane", () => {
    expect(primitiveOccluderShape("box", min, max)).toEqual({ min: [-0.75, -0.75, -0.75], max: [0.75, 0.75, 0.75], singleSided: false });
    const sphere = primitiveOccluderShape("sphere", min, max)!;
    // Each corner within the sphere's radius.
    expect(Math.hypot(...sphere.max)).toBeLessThan(0.75);
    const cylinder = primitiveOccluderShape("cylinder", [-0.5, -0.75, -0.5], [0.5, 0.75, 0.5])!;
    expect(Math.hypot(cylinder.max[0], cylinder.max[2])).toBeLessThan(0.5);
    expect(cylinder.max[1]).toBe(0.75);
    expect(primitiveOccluderShape("plane", [-0.75, -0.75, 0], [0.75, 0.75, 0])).toMatchObject({ singleSided: true });
  });

  it("is none for a ground, a sprite or a marker", () => {
    for (const kind of ["ground", "sprite", "tilemap", "pivot"]) expect(primitiveOccluderShape(kind, min, max)).toBeNull();
  });
});

describe("ViewOcclusion", () => {
  it("leaves a box hidden behind a wall out of its own list, and keeps the input list as it was", () => {
    const { meshes, filter, occlusion } = view();
    const input = [...meshes];
    const kept = filter();
    expect(names(kept)).toEqual(["wall", "beside"]);
    expect(kept).not.toBe(meshes);
    expect(meshes).toEqual(input);
    // The far crate is too small on screen to draw as an occluder.
    expect(occlusion.diagnostics).toMatchObject({ tested: 3, culled: 1, occluders: 2, triangles: 24 });
  });

  it("follows the Occluder a lone Play mesh is assigned with", () => {
    const { scene, wall, hidden, beside, filter } = view();
    const binding = createSnapshotSceneBinding();
    const hides = (occluder?: "always" | "never") => {
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "box", meshAssetGuid: null, primaryComponentId: "mesh",
        castShadows: true, receiveShadows: true, ...(occluder ? { occluder } : {}) });
      const root = binding.meshes.get(1)!;
      root.position.copyFrom(wall.position);
      root.scaling.copyFrom(wall.scaling);
      return !names(filter([root, hidden, beside])).includes("hidden");
    };
    wall.setEnabled(false);
    expect([hides(), hides("never"), hides("always"), hides()]).toEqual([true, false, true, true]);
  });

  it("rewrites its own list in place for the passes drawing it, so Babylon runs no pass over the Scene's meshes", () => {
    const { scene, beside, filter } = view();
    const kept = filter();
    expect(names(kept)).toEqual(["wall", "beside"]);
    // An object pass draws the list, and Babylon observes it from then on.
    const pass = new ObjectRenderer("objects", scene);
    pass.renderList = kept as AbstractMesh[];
    const lightDirty = vi.spyOn(beside, "_markSubMeshesAsLightDirty");
    expect(filter()).toBe(kept);
    expect(names(kept)).toEqual(["wall", "beside"]);
    // The box beside the wall moves behind it: the list shrinks.
    beside.position.set(1.5 * M, 0, 12 * M);
    expect(filter()).toBe(kept);
    expect(names(kept)).toEqual(["wall"]);
    beside.position.set(9 * M, 0, 12 * M);
    expect(names(filter())).toEqual(["wall", "beside"]);
    expect(lightDirty).not.toHaveBeenCalled();
    pass.dispose();
  });

  it("culls only in a Scene allowed to and while the Occlusion Culling setting is on, and reports the last frame", () => {
    const { scene, meshes, filter } = view();
    expect(sceneOcclusionCulling(scene)).toBe(true);
    expect(filter()).not.toBe(meshes);
    expect(sceneOcclusionDiagnostics(scene)).toMatchObject({ tested: 3, culled: 1 });
    occlusionSetting(scene, false);
    expect(filter()).toBe(meshes);
    expect(sceneOcclusionDiagnostics(scene)).toBeNull();
    occlusionSetting(scene, true);
    allowSceneOcclusionCulling(scene, "never");
    expect(filter()).toBe(meshes);
    expect(sceneOcclusionCulling(scene)).toBe(false);
  });

  it("culls in the editor viewport's \"always\" access whatever the setting", () => {
    const { scene, meshes, filter } = view();
    occlusionSetting(scene, false);
    allowSceneOcclusionCulling(scene, "always");
    expect(names(filter())).toEqual(["wall", "beside"]);
    allowSceneOcclusionCulling(scene, "never");
    expect(filter()).toBe(meshes);
  });

  it("frozen, keeps testing against the view it last drew while the camera turns away", () => {
    const { scene, camera, hidden, filter, occlusion } = view();
    expect(names(filter())).toEqual(["wall", "beside"]);
    setSceneOcclusionFrozen(scene, true);
    // Moved behind the hidden box, looking back at it with nothing between: the frozen view still hides it.
    camera.position.set(0, 0, 22 * M);
    camera.setTarget(hidden.position);
    expect(names(filter())).toEqual(["wall", "beside"]);
    expect(occlusion.diagnostics).toMatchObject({ culled: 1, occluders: 2 });
    setSceneOcclusionFrozen(scene, false);
    expect(names(filter())).toContain("hidden");
  });

  it("hands the overlay its buffer, nearest occluder depths at the top row first, only while it culls", () => {
    const { scene, filter } = view();
    filter();
    const buffer = sceneOcclusionBuffer(scene)!;
    expect({ width: buffer.width, height: buffer.height }).toEqual({ width: 256, height: 128 });
    // The wall's near side, 4.85 m away, fills the middle; a corner sees past it.
    expect(buffer.depth[64 * 256 + 128]).toBeCloseTo(4.85 * M, 1);
    expect(buffer.depth[0]).toBe(Infinity);
    occlusionSetting(scene, false);
    expect(sceneOcclusionBuffer(scene)).toBeNull();
  });

  it("returns the input list itself when nothing is hidden", () => {
    const { wall, beside, filter } = view();
    const list = [wall, beside];
    expect(filter(list)).toBe(list);
  });

  it("culls nothing while the scene does not, for an orthographic camera, or in a frame drawn without view culling", () => {
    const off = view();
    occlusionSetting(off.scene, false);
    expect(off.filter()).toBe(off.meshes);
    const ortho = view();
    ortho.camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    expect(ortho.filter()).toBe(ortho.meshes);
    const start = view();
    start.scene.skipFrustumClipping = true;
    expect(start.filter()).toBe(start.meshes);
  });

  it("keeps meshes the view draws whatever it shows", () => {
    const cases: Array<[string, (mesh: Mesh) => void]> = [
      ["always selected", (mesh) => { mesh.alwaysSelectAsActiveMesh = true; }],
      ["in a later rendering group", (mesh) => { mesh.renderingGroupId = RENDERING_GROUP.foreground; }],
      ["an editor helper", (mesh) => markEditorHelperMesh(mesh)],
      ["with its own depth function", (mesh) => {
        const material = new StandardMaterial("xray", mesh.getScene());
        material.depthFunction = 519;
        mesh.material = material;
      }],
      ["infinitely distant", (mesh) => { mesh.infiniteDistance = true; }],
    ];
    for (const [name, change] of cases) {
      const { hidden, filter } = view();
      change(hidden);
      expect(names(filter()), name).toContain("hidden");
    }
  });

  it("hides behind no blended, alpha-tested or single-sided wall, nor one in another rendering group", () => {
    const cases: Array<[string, (wall: Mesh) => void]> = [
      ["blended", (wall) => {
        const material = new StandardMaterial("glass", wall.getScene());
        material.alpha = 0.5;
        wall.material = material;
      }],
      ["see-through", (wall) => { wall.visibility = 0.5; }],
      ["in the background group", (wall) => { wall.renderingGroupId = RENDERING_GROUP.background; }],
    ];
    for (const [name, change] of cases) {
      const { wall, filter } = view();
      change(wall);
      expect(names(filter()), name).toContain("hidden");
    }
  });

  it("hides behind a plane only with back-face culling off", () => {
    const { scene, hidden, beside, filter, world } = view();
    const plane = world(createPrimitiveMesh(scene, "plane", "plane"));
    plane.position.set(0, 0, 5 * M);
    plane.scaling.set(6, 4, 1);
    const material = new StandardMaterial("sheet", scene);
    plane.material = material;
    expect(names(filter([plane, hidden, beside]))).toContain("hidden");
    material.backFaceCulling = false;
    expect(names(filter([plane, hidden, beside]))).not.toContain("hidden");
  });

  it("culls an instance by its own bounds, and an instance of an occluder occludes", () => {
    const { scene, wall, hidden, filter } = view();
    const instance = hidden.createInstance("hidden-instance");
    instance.renderingGroupId = RENDERING_GROUP.world;
    instance.position.set(9 * M, 0, 12 * M);
    const behind = hidden.createInstance("behind-instance");
    behind.renderingGroupId = RENDERING_GROUP.world;
    behind.position.set(0, 0, 14 * M);
    expect(names(filter([wall, hidden, instance, behind]))).toEqual(["wall", "hidden-instance"]);
    // The wall as an instance of a box occluder.
    const source = createPrimitiveMesh(scene, "source", "box");
    source.renderingGroupId = RENDERING_GROUP.world;
    const copy = source.createInstance("wall-instance");
    copy.renderingGroupId = RENDERING_GROUP.world;
    copy.position.set(0, 0, 5 * M);
    copy.scaling.set(6, 4, 0.2);
    expect(names(filter([copy, hidden]))).toEqual(["wall-instance"]);
  });

  it("keeps a mesh whose colour pass Effect has not drawn yet, so its first draw does not wait for it to come into view", () => {
    /** Filters after a frame, with the hidden box's colour pass Effect one its Engine never drew with. */
    const withFreshEffect = ({ scene, hidden, meshes, occlusion, camera }: ReturnType<typeof view>) => {
      scene.render();
      const subMesh = hidden.subMeshes[0]!;
      const fresh = vi.spyOn(subMesh, "_getDrawWrapper").mockReturnValue({ effect: {} as Effect } as ReturnType<typeof subMesh._getDrawWrapper>);
      try {
        return names(occlusion.filter(meshes, camera, camera.renderPassId));
      } finally {
        fresh.mockRestore();
      }
    };
    const tracked = view();
    trackFirstDraws(tracked.engine);
    expect(withFreshEffect(tracked)).toContain("hidden");
    // Once its Effect has drawn, it is culled.
    expect(names(tracked.filter())).not.toContain("hidden");
    // An Engine whose draws are not tracked: the rule never applies.
    expect(withFreshEffect(view())).not.toContain("hidden");
  });

  it.each<[string, boolean, (setup: ReturnType<typeof view>) => void]>([
    ["", false, () => {}],
    [" mirrored", false, ({ wall }) => { wall.scaling.x = -6; }],
    [" in a right-handed scene", true, () => {}],
  ])("draws a box occluder's front faces only%s: the buffer holds its near side", (_, rightHanded, change) => {
    const setup = view({ rightHanded });
    change(setup);
    expect(names(setup.filter())).not.toContain("hidden");
    // The wall's faces toward the camera lie 4.85 m away, its back 5.15 m.
    const buffer = (setup.occlusion as unknown as { buffer: { depthAt(x: number, y: number): number } }).buffer;
    expect(buffer.depthAt(128, 64)).toBeCloseTo(4.85 * M, 1);
  });

  it("follows a mesh's Occluder: Never hides nothing, Always occludes even when small on screen", () => {
    const never = view();
    setOccluderMode(never.wall, "never");
    expect(names(never.filter())).toContain("hidden");
    // A post far away, too small on screen to draw as an occluder, right in front of a smaller box.
    const small = view();
    small.wall.position.set(0, 0, 60 * M);
    small.wall.scaling.set(4, 4, 0.2);
    small.hidden.position.set(0, 0, 70 * M);
    small.hidden.scaling.set(0.4, 0.4, 0.4);
    expect(names(small.filter())).toContain("hidden");
    setOccluderMode(small.wall, "always");
    expect(names(small.filter())).not.toContain("hidden");
  });

  it("draws a Model's baked box in its actor's space, and not while the camera is inside the model's bounds", () => {
    const { scene, camera, hidden, beside, filter } = view();
    // A model: an actor root at 5 m with a mesh under it; its baked box spans the wall's extent.
    const root = new TransformNode("model-root", scene);
    root.position.set(0, 0, 5 * M);
    const part = MeshBuilder.CreateBox("model-part", { width: 9 * M, height: 6 * M, depth: 0.3 * M }, scene);
    part.parent = root;
    part.renderingGroupId = RENDERING_GROUP.world;
    registerModelOccluder(root, { min: [-4.4 * M, -2.9 * M, -0.1 * M], max: [4.4 * M, 2.9 * M, 0.1 * M], boundsMin: [-4.5 * M, -3 * M, -0.15 * M], boundsMax: [4.5 * M, 3 * M, 0.15 * M] });
    expect(names(filter([part, hidden, beside]))).toEqual(["model-part", "beside"]);
    // A viewer inside the model's bounds is never shown its box.
    camera.position.set(0, 0, 5 * M);
    expect(names(filter([part, hidden, beside]))).toContain("hidden");
    // A see-through part of the model (its glass) stops the box occluding.
    camera.position.set(0, 0, 0);
    const glass = MeshBuilder.CreateBox("model-glass", { size: M }, scene);
    glass.parent = root;
    glass.renderingGroupId = RENDERING_GROUP.world;
    const material = new StandardMaterial("glass", scene);
    material.alpha = 0.4;
    glass.material = material;
    registerModelOccluder(root, { min: [-4.4 * M, -2.9 * M, -0.1 * M], max: [4.4 * M, 2.9 * M, 0.1 * M], boundsMin: [-4.5 * M, -3 * M, -0.15 * M], boundsMax: [4.5 * M, 3 * M, 0.15 * M] });
    expect(names(filter([part, glass, hidden, beside]))).toContain("hidden");
  });

  it("draws the largest occluders first, up to the triangle budget", () => {
    const { scene, wall, hidden, filter, occlusion, world } = view();
    const small: AbstractMesh[] = [];
    for (let index = 0; index < OCCLUDER_TRIANGLE_BUDGET / 12 + 20; index++) {
      const mesh = world(createPrimitiveMesh(scene, `post-${index}`, "box"));
      mesh.position.set((-40 + (index % 40) * 2) * M, -6 * M, (30 + Math.floor(index / 40) * 2) * M);
      small.push(mesh);
    }
    expect(names(filter([...small, wall, hidden]))).not.toContain("hidden");
    expect(occlusion.diagnostics.triangles).toBeLessThanOrEqual(OCCLUDER_TRIANGLE_BUDGET);
  });
});

describe("ViewOcclusion backing off while it culls nothing", () => {
  afterEach(() => forceOcclusionEveryFrame(false));

  /** Whether each of `frames` filtered frames skipped the filter. */
  const idleFrames = (filter: () => unknown, occlusion: ViewOcclusion, frames: number) =>
    Array.from({ length: frames }, () => { filter(); return occlusion.diagnostics.idle; });

  it("skips after four quiet runs, then probes after 2, 4, 8, 16 and at most 32 skipped frames", () => {
    const { wall, beside, filter, occlusion } = view();
    const list = [wall, beside];
    const idle = idleFrames(() => filter(list), occlusion, 4 + 2 + 1 + 4 + 1 + 8 + 1 + 16 + 1 + 32 + 1 + 32 + 1);
    // Runs (false) and skips (true), frame by frame.
    const expected = [
      false, false, false, false, ...Array(2).fill(true), false, ...Array(4).fill(true), false, ...Array(8).fill(true), false,
      ...Array(16).fill(true), false, ...Array(32).fill(true), false, ...Array(32).fill(true), false,
    ];
    expect(idle).toEqual(expected);
    expect(occlusion.diagnostics).toMatchObject({ backOff: 32, skippedFrames: 94 });
  });

  it("passes the frustum's list on unfiltered while idle, keeping the last run's counts", () => {
    const { wall, hidden, beside, filter, occlusion } = view();
    const quiet = [wall, beside];
    for (let run = 0; run < 4; run++) filter(quiet);
    const rasterize = vi.spyOn(OcclusionBuffer.prototype, "rasterize");
    // The hidden box enters the list while the filter is idle: it is drawn, as with occlusion off.
    const list = [wall, hidden, beside];
    expect(filter(list)).toBe(list);
    expect(occlusion.diagnostics).toMatchObject({ idle: true, culled: 0, tested: 2, ms: 0 });
    expect(occlusion.culled.size).toBe(0);
    expect(rasterize).not.toHaveBeenCalled();
  });

  it("returns to every frame as soon as a probe culls", () => {
    const { wall, hidden, beside, filter, occlusion } = view();
    const list = [wall, hidden, beside];
    hidden.position.set(-9 * M, 0, 12 * M);
    // Four quiet runs, then the first of two idle frames.
    for (let frame = 0; frame < 5; frame++) filter(list);
    expect(occlusion.diagnostics.idle).toBe(true);
    // Behind the wall again: drawn on the idle frame left, then the probe culls it, and the filter runs every frame.
    hidden.position.set(0, 0, 12 * M);
    const idle = idleFrames(() => filter(list), occlusion, 8);
    expect(idle).toEqual([true, false, false, false, false, false, false, false]);
    expect(names(filter(list))).toEqual(["wall", "beside"]);
    expect(occlusion.diagnostics.backOff).toBe(0);
  });

  it("backs off per view: a view that culls keeps running while another idles", () => {
    const { camera, wall, hidden, beside, filter, occlusion } = view();
    const other = new ViewOcclusion();
    const quiet = [wall, beside], culling = [wall, hidden, beside];
    for (let frame = 0; frame < 6; frame++) {
      filter(quiet);
      expect(names(other.filter(culling, camera, camera.renderPassId))).toEqual(["wall", "beside"]);
    }
    expect(occlusion.diagnostics.idle).toBe(true);
    expect(other.diagnostics).toMatchObject({ idle: false, backOff: 0, skippedFrames: 0 });
  });

  it("runs every frame while forced, and while frozen", () => {
    const { scene, wall, beside, filter, occlusion } = view();
    forceOcclusionEveryFrame(true);
    expect(idleFrames(() => filter([wall, beside]), occlusion, 12)).not.toContain(true);
    forceOcclusionEveryFrame(false);
    setSceneOcclusionFrozen(scene, true);
    expect(idleFrames(() => filter([wall, beside]), occlusion, 12)).not.toContain(true);
    setSceneOcclusionFrozen(scene, false);
  });
});

describe("ViewOcclusion's kept buffer", () => {
  afterEach(() => verifyKeptOcclusionBuffers(false));

  it("keeps the buffer while the occluders and the view are unchanged, with the same list and counts", () => {
    const { filter, occlusion } = view();
    const rasterize = vi.spyOn(OcclusionBuffer.prototype, "rasterize");
    expect(names(filter())).toEqual(["wall", "beside"]);
    expect(rasterize).toHaveBeenCalledTimes(2);
    expect(names(filter())).toEqual(["wall", "beside"]);
    expect(names(filter())).toEqual(["wall", "beside"]);
    expect(rasterize).toHaveBeenCalledTimes(2);
    expect(occlusion.diagnostics).toMatchObject({ tested: 3, culled: 1, occluders: 2, triangles: 24, keptBuffers: 2 });
  });

  it("draws again when an occluder moves, so a mesh it no longer hides comes back", () => {
    const { wall, filter, occlusion } = view();
    const rasterize = vi.spyOn(OcclusionBuffer.prototype, "rasterize");
    expect(names(filter())).toEqual(["wall", "beside"]);
    wall.position.set(20 * M, 0, 5 * M);
    expect(names(filter())).toEqual(["wall", "hidden", "beside"]);
    expect(rasterize.mock.calls.length).toBeGreaterThan(2);
    expect(occlusion.diagnostics.keptBuffers).toBe(0);
  });

  it("draws again when the camera moves, and when the occluders it draws change", () => {
    const { camera, hidden, beside, wall, filter, occlusion } = view();
    expect(names(filter())).toEqual(["wall", "beside"]);
    // Sideways past the wall's edge: the hidden box shows.
    camera.position.set(9 * M, 0, 0);
    expect(names(filter())).toContain("hidden");
    camera.position.set(0, 0, 0);
    expect(names(filter())).toEqual(["wall", "beside"]);
    // Without the wall in the list nothing hides the box.
    const list = [hidden, beside];
    expect(filter(list)).toBe(list);
    // The wall back: drawn afresh, not kept from two frames ago.
    expect(names(filter([wall, hidden, beside]))).toEqual(["wall", "beside"]);
    expect(occlusion.diagnostics.keptBuffers).toBe(0);
  });

  it("while verifying, draws a kept buffer's occluders again and counts no mismatch", () => {
    const { filter, occlusion } = view();
    verifyKeptOcclusionBuffers(true);
    const rasterize = vi.spyOn(OcclusionBuffer.prototype, "rasterize");
    filter();
    expect(names(filter())).toEqual(["wall", "beside"]);
    expect(rasterize).toHaveBeenCalledTimes(4);
    expect(occlusion.diagnostics).toMatchObject({ keptBuffers: 1, keptChecks: 1, keptMismatches: 0, culled: 1, occluders: 2 });
  });
});
