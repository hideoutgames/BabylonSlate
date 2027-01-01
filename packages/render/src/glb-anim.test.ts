import { installAssetBytes, normalizeModelPayload } from "@haptic/assets";
import { AnimatorAvatar } from "@babylonjs/core/Animations/animatorAvatar";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { MorphTargetManager } from "@babylonjs/core/Morph/morphTargetManager";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { encodeGlbJsonBin, glbRestNodes, retargetTravelRatio, splitGlbJsonBin } from "@haptic/assets";
import { readFileSync } from "node:fs";
import { applyAnimStateToScene, sceneAnimHostFromBinding } from "./anim-apply";
import { applyPoseClip, poseRigFor } from "./anim-pose";
import { markInstanceSource } from "./instance-source";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import { nativePreparationForEngine } from "./native-preparation";
import {
  accountedGeometryBytesForScene,
  acquireGlbContainer,
  animationRetargetMatchingClips,
  beginSlotModelAnimLoad,
  createModelActorRoot,
  invalidateSlotAnimLoad,
  prepareInstanceMaterials,
  reportGlbLoadFailure,
} from "./glb-anim";
import { SCENE_SHADER_WARM_TIMEOUT_MS, SCENE_THREAD_HELD_BUDGET_MS } from "./stall-deadline";
import { installTimerClock } from "./virtual-clock-test-fixtures";
import { meshFileAxes, meshFileMatrix } from "./mesh-file-axes";
import { parentContainerRoots } from "./model-container";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import {
  encodeMorphTriangleGlb,
  encodeParentedAnimatedTriangleGlb,
  encodeSkinnedRigGlb,
  encodeTranslatedTetrahedronGlb,
  encodeTriangleGlb,
  encodeUvSphereGlb,
  encodeAnimatedTriangleGlb,
  encodeScaledArmatureGlb,
} from "./glb-test-fixtures";
import { accountedGeometryBytes } from "./perf-ceilings";
import {
  applySnapshotToScene,
  createSnapshotSceneBinding,
} from "./snapshot-apply";
import { visualMeshes } from "./visual-meshes";

describe("parentContainerRoots", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  it("parents a parentless TransformNode so descendant meshes follow actor TRS", () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const slot = MeshBuilder.CreateBox("actor-2", { size: 1 }, scene);
    const gltfRoot = new TransformNode("__root__", scene);
    const skinned = MeshBuilder.CreateBox("skinned", { size: 1 }, scene);
    skinned.parent = gltfRoot;
    parentContainerRoots(slot, {
      rootNodes: [gltfRoot],
      transformNodes: [gltfRoot],
      meshes: [skinned],
    });
    expect(gltfRoot.parent).toBe(slot);
    expect(skinned.isDescendantOf(slot)).toBe(true);
    const binding = createSnapshotSceneBinding();
    binding.meshes.set(2, slot);
    applySnapshotToScene(scene, binding, {
      frameId: 1,
      tickIndex: 1,
      actorCount: 1,
      actors: [
        {
          slotId: 2,
          position: { x: 10, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0, w: 1 },
          scale: { x: 1, y: 1, z: 1 },
          flags: 1,
        },
      ],
    });
    skinned.computeWorldMatrix(true);
    expect(skinned.getAbsolutePosition().x).toBeCloseTo(10);
  });
});

describe("animationRetargetMatchingClips", () => {
  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  it("keeps every hierarchy clip that shares node names and drops missing clip names", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const split = splitGlbJsonBin(encodeParentedAnimatedTriangleGlb("Idle"))!;
    const animations = split.json.animations as Record<string, unknown>[];
    animations.push({ ...animations[0], name: "Run" });
    const bytes = encodeGlbJsonBin(split.json, split.bin);
    expect(
      await animationRetargetMatchingClips(handle.engine, bytes, bytes, ["Idle", "Walk", "Run"]),
    ).toEqual(new Set(["Idle", "Run"]));
  });

  it("matches no clip when the target GLB has no matching nodes", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    expect(
      await animationRetargetMatchingClips(
        handle.engine,
        encodeParentedAnimatedTriangleGlb("Idle"),
        encodeTriangleGlb(),
        ["Idle"],
      ),
    ).toEqual(new Set());
  });
});

describe("beginSlotModelAnimLoad", () => {
  it("coalesces concurrent actor loads and leaves static instances free of animation work", async () => {
    const handle = createTestEngine();
    const binding = createSnapshotSceneBinding();
    const root = createModelActorRoot(handle.scene, "actor");
    const bytes = encodeParentedAnimatedTriangleGlb("Idle");
    try {
      await Promise.all([
        beginSlotModelAnimLoad(handle.scene, binding, 1, "model", installAssetBytes(bytes), root),
        beginSlotModelAnimLoad(handle.scene, binding, 2, "model", installAssetBytes(bytes), root),
      ]);
      expect(visualMeshes(root)).toHaveLength(1);
      expect(handle.scene.animatables).toHaveLength(0);
      // Posing never starts the clip's AnimationGroup.
      const clips = binding.slotPoseClips!.get(1)!;
      applyPoseClip(poseRigFor(clips), clips[0]!, (clips[0]!.from + clips[0]!.to) / 2);
      expect(handle.scene.animatables).toHaveLength(0);
      root.dispose();
      expect(handle.scene.animatables).toHaveLength(0);
      expect(handle.scene.animationGroups).toHaveLength(0);
    } finally { handle.scene.dispose(); handle.engine.dispose(); }
  });

  const handles: Array<{ engine: { dispose: () => void }; scene: { dispose: () => void } }> =
    [];

  afterEach(() => {
    while (handles.length > 0) {
      const handle = handles.pop();
      handle?.scene.dispose();
      handle?.engine.dispose();
    }
  });

  type Layer = [clipName: string, normalisedTime: number, weight: number];
  // Both clips move part y from 0 to 1; only Second also moves root y.
  async function loadCrossfadeModel() {
    const handle = createTestEngine();
    handles.push(handle);
    new FreeCamera("camera", new Vector3(0, 0, -5), handle.scene);
    const binding = createSnapshotSceneBinding();
    const root = createModelActorRoot(handle.scene, "actor");
    const split = splitGlbJsonBin(encodeParentedAnimatedTriangleGlb("First"))!;
    const animations = split.json.animations as Array<{ name: string; channels: unknown[] }>;
    animations.push({
      ...animations[0]!,
      name: "Second",
      channels: [...animations[0]!.channels, { sampler: 0, target: { node: 0, path: "translation" } }],
    });
    await beginSlotModelAnimLoad(handle.scene, binding, 1, "model", installAssetBytes(encodeGlbJsonBin(split.json, split.bin)), root);
    const host = sceneAnimHostFromBinding(binding);
    const part = visualMeshes(root)[0]!;
    return {
      scene: handle.scene,
      apply: (layers: Layer[]) => {
        const [clipName, normalisedTime] = layers[layers.length - 1]!;
        applyAnimStateToScene(host, {
          type: "animState",
          slotId: 1,
          stateId: `s${layers.length - 1}`,
          normalisedTime,
          blendWeights: Object.fromEntries(layers.map(([, , weight], index) => [`s${index}`, weight])),
          clipName,
          clipKind: "animation",
          clipAssetGuid: "model",
          layers: layers.map(([clipName, normalisedTime, weight], index) => ({
            stateId: `s${index}`, clipAssetGuid: "model", clipName, clipKind: "animation", normalisedTime, weight,
          })),
        });
      },
      pose: () => [part.position.y, (part.parent as TransformNode).position.y],
      root,
    };
  }

  it.each<[string, Layer[][], number, number]>([
    ["mixes crossfade layers by weight", [[["First", 1, 0.5], ["Second", 0.5, 0.5]]], 0.75, 0.25],
    ["keeps the outgoing pose when the incoming layer has no weight", [[["First", 1, 1], ["Second", 0.5, 0]]], 1, 0],
    ["blends a clip two states play at two times", [[["First", 0.25, 0.5], ["First", 0.75, 0.5]]], 0.5, 0],
    ["poses only the latest crossfade of a slot", [
      [["First", 1, 0.2], ["Second", 0.5, 0.8]],
      [["First", 1, 0.5], ["Second", 0.5, 0.5]],
    ], 0.75, 0.25],
    ["rests what a crossfade's successor does not play", [
      [["First", 1, 0.5], ["Second", 0.5, 0.5]],
      [["First", 1, 1]],
    ], 1, 0],
    ["rests what the next clip does not play", [[["Second", 0.5, 1]], [["First", 1, 1]]], 1, 0],
    ["fills a lone layer's missing weight from the rest pose", [[["First", 1, 0.5]]], 0.5, 0],
  ])("%s", async (_name, commands, partY, rootY) => {
    const model = await loadCrossfadeModel();
    for (const layers of commands) model.apply(layers);
    // The pose is written as the command lands, before any render, and Babylon never animates the groups.
    const [part, root] = model.pose();
    expect(part).toBeCloseTo(partY);
    expect(root).toBeCloseTo(rootY);
    expect(model.scene.animatables).toHaveLength(0);
    model.scene.render();
    expect(model.pose()[0]).toBeCloseTo(partY);
    expect(model.pose()[1]).toBeCloseTo(rootY);
  });

  describe("where a Material finds a model's vertices in its component", () => {
    async function loaded(bytes: Uint8Array) {
      const handle = createTestEngine(), binding = createSnapshotSceneBinding(), root = createModelActorRoot(handle.scene, "actor");
      await beginSlotModelAnimLoad(handle.scene, binding, 1, "model", installAssetBytes(bytes), root);
      const [mesh] = visualMeshes(root) as [AbstractMesh];
      const place = (x: number, y: number, z: number) => Vector3.TransformCoordinates(new Vector3(x, y, z), meshFileMatrix(mesh)).asArray().map((value) => Math.round(value * 1e3) / 1e3 || 0);
      return { binding, root, mesh, place, dispose: () => { handle.scene.dispose(); handle.engine.dispose(); } };
    }

    it("is by its file at rest, whatever clip has posed it when it first draws", async () => {
      // A node that its clip moves from 0 to 1 m up.
      const { binding, mesh, place, dispose } = await loaded(encodeAnimatedTriangleGlb("Rise"));
      try {
        const clips = binding.slotPoseClips!.get(1)!;
        applyPoseClip(poseRigFor(clips), clips[0]!, (clips[0]!.from + clips[0]!.to) / 2);
        expect(mesh.position.y).toBeCloseTo(0.5, 3);
        expect(place(0, 1, 0)).toEqual([0, 100, 0]);
      } finally { dispose(); }
    });

    it("is where a skinned model's skeleton holds them at rest, not where its mesh's node stands", async () => {
      const { mesh, place, dispose } = await loaded(encodeScaledArmatureGlb());
      try {
        // 180 cm up and 50 to the side; glTF's X points the other way in this engine's space.
        expect([place(0, 0, 180), place(50, 0, 0)]).toEqual([[0, 180, 0], [-50, 0, 0]]);
        // What the component is in the world goes by the mesh's own node, which its skeleton stands under.
        expect(meshFileAxes(mesh).multiply(mesh.computeWorldMatrix(true)).equalsWithEpsilon(Matrix.Identity(), 1e-6)).toBe(true);
      } finally { dispose(); }
    });
  });

  it("accounts a mesh shared by two glTF nodes once", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const split = splitGlbJsonBin(encodeTranslatedTetrahedronGlb([0, 0, 0]))!;
    (split.json.nodes as unknown[]).push({ mesh: 0, translation: [1, 0, 0] });
    (split.json.scenes as Array<{ nodes: number[] }>)[0]!.nodes = [0, 1];
    const root = createModelActorRoot(handle.scene, "actor-2");
    await beginSlotModelAnimLoad(handle.scene, createSnapshotSceneBinding(), 2, "model-1",
      installAssetBytes(encodeGlbJsonBin(split.json, split.bin)), root);
    expect(visualMeshes(root)).toHaveLength(2);
    // The fixture has no normals, so its four vertices unfold into twelve flat-shaded ones.
    expect(accountedGeometryBytesForScene(handle.scene)).toBe(accountedGeometryBytes(12, 12));
  });

  it("loads a static GLB nested in a larger ArrayBuffer", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const glb = encodeTriangleGlb();
    const padded = new Uint8Array(glb.byteLength + 32);
    padded.fill(0xab);
    padded.set(glb, 16);
    const view = padded.subarray(16, 16 + glb.byteLength);
    expect(view.byteOffset).toBe(16);
    const binding = createSnapshotSceneBinding();
    const root = createModelActorRoot(scene, "actor-2");
    await beginSlotModelAnimLoad(scene, binding, 2, "model-1", installAssetBytes(view), root);
    expect(visualMeshes(root).length).toBeGreaterThan(0);
  });

  it.each(["superseded", "disposed"])("ignores a late loader failure for a %s actor", async (reason) => {
    const handle = createTestEngine();
    handles.push(handle);
    const binding = createSnapshotSceneBinding();
    const root = createModelActorRoot(handle.scene, "actor-2");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const load = beginSlotModelAnimLoad(handle.scene, binding, 2, "broken",
        installAssetBytes(encodeGlbJsonBin({ asset: { version: "99.0" } }, new Uint8Array())), root);
      if (reason === "superseded") invalidateSlotAnimLoad(binding, 2);
      else root.dispose();
      await expect(load).resolves.toBeUndefined();
      expect(warn).not.toHaveBeenCalled();
    } finally { warn.mockRestore(); }
  });

  it("scales instantiated glTF under a child so actor scaling stays scene TRS", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    binding.modelPayloads = new Map([
      [
        "model-1",
        {
          materialSlots: [],
          skeletonGuid: null,
          importScale: 10,
          simpleColliders: [],
          autoLod: true,
        },
      ],
    ]);
    const root = createModelActorRoot(scene, "actor-2");
    root.scaling.set(2, 2, 2);
    await beginSlotModelAnimLoad(scene, binding, 2, "model-1", installAssetBytes(encodeTriangleGlb()), root);
    expect(root.scaling.x).toBe(2);
    expect(root.scaling.y).toBe(2);
    expect(root.scaling.z).toBe(2);
    const wrapper = root.getChildTransformNodes(true).find(
      (node) => node.name === "__importScale",
    );
    expect(wrapper?.scaling.x).toBe(10);
    const visual = visualMeshes(root)[0];
    expect(visual).toBeDefined();
    visual!.computeWorldMatrix(true);
    const world = visual!.getWorldMatrix();
    const scale = world.getRow(0);
    expect(scale).toBeTruthy();
    expect(Math.hypot(scale!.x, scale!.y, scale!.z)).toBeCloseTo(20, 5);
  });

  it("attaches automatic LOD levels to published Auto LOD models and re-realizes when the setting changes", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const binding = createSnapshotSceneBinding();
    const payload = { materialSlots: [], skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true };
    binding.modelPayloads = new Map([["model-1", payload]]);
    const bytes = installAssetBytes(encodeUvSphereGlb());
    const root = createModelActorRoot(scene, "actor-2");
    await beginSlotModelAnimLoad(scene, binding, 2, "model-1", bytes, root);
    const [part] = visualMeshes(root) as Mesh[];
    expect(visualMeshes(root)).toHaveLength(1);
    await vi.waitFor(() => expect(part!.getLODLevels().length).toBeGreaterThan(0));
    for (const level of part!.getLODLevels()) expect(level.mesh!.isDescendantOf(root)).toBe(true);

    binding.modelPayloads = new Map([["model-1", { ...payload, autoLod: false }]]);
    await beginSlotModelAnimLoad(scene, binding, 2, "model-1", bytes, root);
    const [full] = visualMeshes(root) as Mesh[];
    expect(full).not.toBe(part);
    expect(full!.getLODLevels()).toHaveLength(0);
    expect(root.getChildMeshes().some((mesh) => mesh.isBlocked)).toBe(false);
  });

  it("publishes Auto LOD models at full detail while their levels generate", async () => {
    const replies: Array<() => void> = [];
    class HeldWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: unknown = null;
      onmessageerror: unknown = null;
      terminate() {}
      // An error reply releases the job to the main-thread simplifier.
      postMessage() {
        replies.push(() => this.onmessage?.({ data: { error: "released" } }));
      }
    }
    vi.stubGlobal("Worker", HeldWorker);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const binding = createSnapshotSceneBinding();
      binding.modelPayloads = new Map([["held-model", {
        materialSlots: [], skeletonGuid: null, importScale: 1, simpleColliders: [], autoLod: true,
      }]]);
      const root = createModelActorRoot(scene, "actor-3");
      await beginSlotModelAnimLoad(scene, binding, 3, "held-model", installAssetBytes(encodeUvSphereGlb()), root);
      const [part] = visualMeshes(root) as Mesh[];
      expect(part).toBeDefined();
      expect(part!.getLODLevels()).toHaveLength(0);
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      replies[0]!();
      await vi.waitFor(() => expect(part!.getLODLevels().length).toBeGreaterThan(0));
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  /** A LOD worker that answers each model only when the test releases it, with no levels. */
  function stubHeldLodWorker(onPost: () => void = () => {}): Array<() => void> {
    const replies: Array<() => void> = [];
    class HeldWorker {
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: unknown = null;
      onmessageerror: unknown = null;
      terminate() {}
      postMessage(message: { meshes: unknown[] }) {
        onPost();
        replies.push(() => this.onmessage?.({ data: { levels: message.meshes.map(() => []) } }));
      }
    }
    vi.stubGlobal("Worker", HeldWorker);
    return replies;
  }

  it("takes no preparation slot for an Auto LOD model waiting for its turn in the LOD worker", async () => {
    const replies = stubHeldLodWorker();
    try {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      const preparation = nativePreparationForEngine(scene.getEngine());
      const first = acquireGlbContainer(scene, "dense-a", installAssetBytes(encodeUvSphereGlb()));
      const second = acquireGlbContainer(scene, "dense-b", installAssetBytes(encodeUvSphereGlb()));
      const levels = [first.lods(), second.lods()];
      await Promise.all([first.load, second.load]);
      await vi.waitFor(() => expect(replies).toHaveLength(1));
      // Only the model being simplified holds admission.
      expect(preparation.snapshot()).toMatchObject({ active: 1, queued: 0 });
      // So a decode queued now does not wait for simplification.
      const third = acquireGlbContainer(scene, "triangle", installAssetBytes(encodeTriangleGlb()));
      await third.load;
      replies[0]!();
      await vi.waitFor(() => expect(replies).toHaveLength(2));
      replies[1]!();
      expect(await Promise.all(levels)).not.toContain(null);
      for (const lease of [first, second, third]) lease.release();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("admits Auto LOD generation after gameplay work queued behind it", async () => {
    const order: string[] = [];
    const replies = stubHeldLodWorker(() => order.push("levels"));
    try {
      const handle = createTestEngine();
      handles.push(handle);
      const { scene } = handle;
      // One slot, so the order of admission is observable.
      const preparation = nativePreparationForEngine(scene.getEngine(), { maxConcurrent: 1 });
      const lease = acquireGlbContainer(scene, "dense", installAssetBytes(encodeUvSphereGlb()));
      const levels = lease.lods();
      let release!: () => void;
      const held = preparation.schedule({ label: "held", temporaryBytes: 1 }, () => new Promise<void>((resolve) => { release = resolve; }));
      await lease.load;
      // The held work took the slot as the decode finished; the model's levels now wait for admission.
      await vi.waitFor(() => expect(preparation.snapshot()).toMatchObject({ active: 1, queued: 1 }));
      const later = preparation.schedule({ label: "later", temporaryBytes: 1 }, async () => { order.push("gameplay"); });
      release();
      await vi.waitFor(() => expect(order).toEqual(["gameplay", "levels"]));
      await Promise.all([held, later]);
      replies[0]!();
      expect(await levels).not.toBeNull();
      lease.release();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("materializes a cached static GLB blueprint without waiting on occupied nativePreparation slots", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const engine = handle.scene.getEngine();
    const preparation = nativePreparationForEngine(engine, { maxConcurrent: 1 });
    const source = installAssetBytes(encodeTriangleGlb());
    const first = acquireGlbContainer(handle.scene, "cached-tri", source);
    await first.load;
    first.release();

    // Occupy the only nativePreparation slot with a held cold job, then load the same static GLB on a second Scene.
    let releaseHeld!: () => void;
    const held = preparation.schedule({ label: "cold-blocker", temporaryBytes: 1 }, () => new Promise<void>((resolve) => {
      releaseHeld = resolve;
    }));
    const secondScene = new Scene(engine);
    try {
      const second = acquireGlbContainer(secondScene, "cached-tri", source);
      const container = await second.load;
      expect(container.meshes.length).toBeGreaterThan(0);
      second.release();
    } finally {
      releaseHeld();
      await held;
      secondScene.dispose();
    }
  });

  it("logs a loader failure and leaves the empty named root", async () => {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const binding = createSnapshotSceneBinding();
    const root = createModelActorRoot(scene, "actor-2");
    reportGlbLoadFailure("model-bad", new Error("KHR_draco_mesh_compression"));
    await beginSlotModelAnimLoad(
      scene,
      binding,
      2,
      "model-missing-bytes",
      installAssetBytes(encodeTriangleGlb()),
      root,
    );
    expect(visualMeshes(root).length).toBeGreaterThan(0);
    expect(warn).toHaveBeenCalled();
    expect(String(warn.mock.calls[0]?.join(" "))).toMatch(/model-bad/i);
    warn.mockRestore();
  });
});

describe("Animations retargeted from another Model", () => {
  const handles: Array<ReturnType<typeof createTestEngine>> = [];
  afterEach(() => {
    vi.restoreAllMocks();
    for (const { scene, engine } of handles.splice(0)) { scene.dispose(); engine.dispose(); }
  });

  const CLIPS = ["clip0", "clip1"];

  function host(target = encodeSkinnedRigGlb([], 0.1), source = encodeSkinnedRigGlb(CLIPS, 0.13), clipNames = CLIPS) {
    const handle = createTestEngine();
    handles.push(handle);
    const { scene } = handle;
    const retarget = vi.spyOn(AnimatorAvatar.prototype, "retargetAnimationGroup");
    const binding = createSnapshotSceneBinding();
    binding.modelSources = new Map([["source", installAssetBytes(source)], ["model", installAssetBytes(target)]]);
    binding.retargetAnimationLoads = new Map([["model", clipNames.map((clipName) => ({
      animationGuid: `animation-${clipName}`, clipName, sourceModelGuid: "source",
    }))]]);
    return {
      scene, binding, retarget,
      setImportScale: (importScale: number) => { binding.modelPayloads = new Map([["model", normalizeModelPayload({ importScale })]]); },
      spawn: async (slot: number) => {
        const root = createModelActorRoot(scene, `actor-${slot}`);
        await beginSlotModelAnimLoad(scene, binding, slot, "model", binding.modelSources!.get("model")!, root);
        return root;
      },
      despawn: (slot: number, root: Mesh) => { invalidateSlotAnimLoad(binding, slot); root.dispose(); },
      /** Every channel of the slot's clips: clip, node, property and keys. */
      channels: (slot: number) => binding.slotPoseClips!.get(slot)!.flatMap((clip) => clip.channels.map((channel) => ({
        clip: clip.clipAssetGuid, range: [clip.from, clip.to], node: (channel.binding.target as TransformNode).name,
        path: channel.path.join("."), values: [...channel.track.values], rest: [...channel.rest],
      }))),
    };
  }

  const bone = (root: Mesh, name: string) => root.getChildTransformNodes(false).find((node) => node.name === name)!;

  it("retargets each clip once per Model, and binds it to every instance's own bones", async () => {
    const { scene, binding, retarget, spawn, despawn, channels } = host();
    const first = await spawn(1);
    expect(retarget).toHaveBeenCalledTimes(CLIPS.length);
    const second = await spawn(2);
    expect(retarget).toHaveBeenCalledTimes(CLIPS.length);

    expect(channels(1)).toHaveLength(CLIPS.length * 4);
    expect(channels(2)).toEqual(channels(1));
    // Only the live instances' groups are the Scene's.
    expect(scene.animationGroups).toHaveLength(CLIPS.length * 2);
    for (const [slot, root] of [[1, first], [2, second]] as const) {
      for (const clip of binding.slotPoseClips!.get(slot)!)
        for (const channel of clip.channels) expect((channel.binding.target as TransformNode).isDescendantOf(root)).toBe(true);
    }

    const rest = bone(first, "bone2").rotationQuaternion!.clone();
    const clips = binding.slotPoseClips!.get(2)!;
    applyPoseClip(poseRigFor(clips), clips[0]!, clips[0]!.to);
    expect(bone(first, "bone2").rotationQuaternion!.equalsWithEpsilon(rest, 1e-6)).toBe(true);
    expect(bone(second, "bone2").rotationQuaternion!.equalsWithEpsilon(rest, 0.1)).toBe(false);

    // The instance that was retargeted onto goes first; the later ones keep the clips it left.
    const expected = channels(1);
    despawn(1, first);
    expect(scene.animationGroups).toHaveLength(CLIPS.length);
    await spawn(3);
    expect(retarget).toHaveBeenCalledTimes(CLIPS.length);
    expect(channels(3)).toEqual(expected);
    despawn(2, second);
    for (const clip of binding.slotPoseClips!.get(3)!) expect(clip.channels.length).toBeGreaterThan(0);
  });

  it("retargets onto an instance whose nodes are not the ones the kept clips were made for", async () => {
    const { scene, binding, retarget, spawn, channels } = host();
    await spawn(1);
    const lease = acquireGlbContainer(scene, "model", binding.modelSources!.get("model")!);
    // Every later instance lists one node more, ahead of the others.
    (await lease.load).transformNodes.unshift(new TransformNode("extra", scene));
    lease.release();
    await spawn(2);
    expect(retarget).toHaveBeenCalledTimes(CLIPS.length * 2);
    expect(channels(2)).toEqual(channels(1));
    await spawn(3);
    expect(retarget).toHaveBeenCalledTimes(CLIPS.length * 2);
    expect(channels(3)).toEqual(channels(1));
  });

  it.each([[100, 100], [2, 50]])("moves a bone as far for its Model's size as its clip does on its own Model: source scale %s, target scale %s", async (sourceScale, targetScale) => {
    const { scene, binding, spawn } = host(encodeSkinnedRigGlb([], 0.1), encodeSkinnedRigGlb(CLIPS, 0.1));
    binding.modelPayloads = new Map([["source", normalizeModelPayload({ importScale: sourceScale })], ["model", normalizeModelPayload({ importScale: targetScale })]]);
    const own = createModelActorRoot(scene, "own");
    await beginSlotModelAnimLoad(scene, binding, 9, "source", binding.modelSources!.get("source")!, own);
    // How far the clip's position keys take the bone from its rest, in its Model's file units.
    const travel = (slot: number) => {
      const clips = binding.slotPoseClips!.get(slot)!;
      const moved = clips[0]!.channels.find((channel) => channel.path[0] === "position")!.binding.target as TransformNode;
      const rest = moved.position.clone();
      applyPoseClip(poseRigFor(clips), clips[0]!, clips[0]!.to);
      return moved.position.subtract(rest);
    };
    await spawn(1);
    const expected = travel(9);
    expect(expected.length()).toBeGreaterThan(0.05);
    expect(Vector3.Distance(travel(1), expected)).toBeLessThan(1e-4);
  });

  it.each([["the large character", "Adventurers/Rig_Medium_General.glb", "Character Animations/Mannequin_Large.glb", "Death_A"],
    ["the medium character", "Character Animations/Rig_Large_MovementBasic.glb", "Adventurers/Rig_Medium_General.glb", "Walking_A"]])(
    "lowers and moves the hips of %s by their own height, as far as its root motion says", async (_name, from, to, clipName) => {
      const [source, target] = [from, to].map((path) => new Uint8Array(readFileSync(`engine-content/kaykit-assets/${path}`))) as [Uint8Array, Uint8Array];
      const { scene, binding, spawn } = host(target, source, [clipName]);
      binding.modelClipAnimationGuids = new Map([["source", new Map([[clipName, "own"]])]]);
      const own = createModelActorRoot(scene, "own");
      await beginSlotModelAnimLoad(scene, binding, 9, "source", binding.modelSources!.get("source")!, own);
      await spawn(1);
      const travel = (slot: number, guid: string, at: number) => {
        const clips = binding.slotPoseClips!.get(slot)!;
        const clip = clips.find((entry) => entry.clipAssetGuid === guid)!;
        const hips = clip.channels.find((channel) => channel.path[0] === "position" && (channel.binding.target as TransformNode).name === "hips")!.binding.target as TransformNode;
        const rest = Vector3.FromArray(clip.channels.find((channel) => channel.binding.target === hips && channel.path[0] === "position")!.rest);
        applyPoseClip(poseRigFor(clips), clip, clip.from + (clip.to - clip.from) * at);
        return hips.position.subtract(rest);
      };
      const ratio = retargetTravelRatio(glbRestNodes(source), glbRestNodes(target));
      expect(Math.abs(ratio - 1)).toBeGreaterThan(0.4);
      for (const at of [0.5, 1]) {
        expect(Vector3.Distance(travel(1, `animation-${clipName}`, at), travel(9, "own", at).scale(ratio))).toBeLessThan(1e-3 * Math.max(1, ratio));
      }
    });

  it("retargets again for another Import Scale, which positions are relative to", async () => {
    const shared = host();
    await shared.spawn(1);
    shared.setImportScale(2);
    await shared.spawn(2);
    const alone = host();
    alone.setImportScale(2);
    await alone.spawn(1);
    expect(shared.channels(2)).toEqual(alone.channels(1));
    expect(shared.channels(2)).not.toEqual(shared.channels(1));
  });

  it.each<[string, string, () => Uint8Array]>([
    ["source", "source", () => encodeSkinnedRigGlb(CLIPS, 0.13, 70)],
    ["target", "model", () => encodeSkinnedRigGlb([], 0.3)],
  ])("retargets again once the %s Model's file is replaced", async (_name, guid, replacement) => {
    const shared = host();
    await shared.spawn(1);
    const before = shared.channels(1);
    shared.binding.modelSources = new Map([...shared.binding.modelSources!, [guid, installAssetBytes(replacement())]]);
    await shared.spawn(2);
    const alone = guid === "source" ? host(undefined, replacement()) : host(replacement());
    await alone.spawn(1);
    expect(shared.channels(2)).toEqual(alone.channels(1));
    expect(shared.channels(2)).not.toEqual(before);
    // The live instance of the replaced file keeps what it plays.
    expect(shared.channels(1)).toEqual(before);
  });

  it("remembers a clip that binds nothing", async () => {
    const { binding, retarget, spawn } = host(encodeTriangleGlb());
    await spawn(1);
    await spawn(2);
    expect(retarget).toHaveBeenCalledTimes(CLIPS.length);
    expect(binding.slotPoseClips!.get(2)).toEqual([]);
  });

  it("sizes a later instance's morph shader as the first one's, so both draw with one variant", async () => {
    const split = splitGlbJsonBin(encodeMorphTriangleGlb())!;
    (split.json.nodes as Array<{ name?: string }>)[0]!.name = "part";
    const { spawn } = host(encodeGlbJsonBin(split.json, split.bin), encodeParentedAnimatedTriangleGlb("Idle"), ["Idle"]);
    const morphs = (root: Mesh): MorphTargetManager => visualMeshes(root).find((mesh) => mesh.morphTargetManager)!.morphTargetManager!;
    expect(morphs(await spawn(1)).numMaxInfluencers).toBe(2);
    expect(morphs(await spawn(2)).numMaxInfluencers).toBe(2);
  });
});

// Without KHR_parallel_shader_compile a material's compile poll links its effects before it returns, so the
// stall deadline, due meanwhile, fires only once the thread is free again.
describe("prepareInstanceMaterials while the thread is held", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A model instance whose one material never finishes compiling until `compiled()`. */
  function pendingModel() {
    const { engine, scene } = createTestEngine();
    const root = new Mesh("model", scene);
    const part = MeshBuilder.CreateBox("part", {}, scene);
    part.parent = root;
    const material = new StandardMaterial("surface", scene);
    part.material = material;
    let compiled!: () => void;
    vi.spyOn(material, "forceCompilationAsync").mockReturnValue(new Promise<void>((resolve) => { compiled = resolve; }));
    const clock = installTimerClock();
    let outcome = "pending";
    prepareInstanceMaterials(root, () => {}, new Promise<never>(() => {})).then(
      () => { outcome = "prepared"; },
      (error: Error) => { outcome = error.message; },
    );
    return { clock, outcome: () => outcome, compiled: () => compiled(), dispose: () => { scene.dispose(); engine.dispose(); } };
  }

  it("waits out a compile that held the thread past the stall window", async () => {
    const { clock, outcome, compiled, dispose } = pendingModel();
    await vi.advanceTimersByTimeAsync(0);
    clock.hold(SCENE_SHADER_WARM_TIMEOUT_MS * 4);
    await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS);
    expect(outcome()).toBe("pending");
    compiled();
    await vi.advanceTimersByTimeAsync(0);
    expect(outcome()).toBe("prepared");
    dispose();
  });

  it("still fails a material that never compiles once the credit budget is spent", async () => {
    const { clock, outcome, dispose } = pendingModel();
    await vi.advanceTimersByTimeAsync(0);
    // Each round the deadline fires 10 s late: the budget pays for six rounds, the seventh fails.
    const held = 10_000;
    let rounds = 0;
    while (outcome() === "pending" && rounds < 20) {
      clock.hold(held);
      await clock.run(SCENE_SHADER_WARM_TIMEOUT_MS);
      rounds += 1;
    }
    expect(outcome()).toMatch(/^Model material preparation stalled at material "surface" for "part"/);
    expect(rounds).toBeGreaterThan(SCENE_THREAD_HELD_BUDGET_MS / held);
    expect(rounds).toBeLessThanOrEqual(SCENE_THREAD_HELD_BUDGET_MS / held + 2);
    dispose();
  });
});

// A compile outside a held load links what the first draw would otherwise link, so it builds only the variants
// Babylon draws the mesh with.
describe("prepareInstanceMaterials compiles the variants Babylon draws", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  async function compiledVariants(shape: (part: Mesh) => void): Promise<string[]> {
    const { engine, scene } = createTestEngine();
    // Babylon adds thin instances only where instanced arrays exist.
    engine.getCaps().instancedArrays = true;
    try {
      const root = new Mesh("model", scene);
      const part = MeshBuilder.CreateBox("part", {}, scene);
      part.parent = root;
      const material = new StandardMaterial("surface", scene);
      part.material = material;
      shape(part);
      const compile = vi.spyOn(material, "forceCompilationAsync").mockResolvedValue();
      await prepareInstanceMaterials(root, () => {}, new Promise<never>(() => {}));
      return compile.mock.calls.map(([, options]) => options?.useInstances ? "instanced" : "plain");
    } finally { scene.dispose(); engine.dispose(); }
  }

  it("compiles a mesh with no instances plain only", async () => {
    expect(await compiledVariants(() => {})).toEqual(["plain"]);
  });

  it("compiles a thin-instanced mesh (foliage) instanced only, as Babylon never draws it plain", async () => {
    expect(await compiledVariants((part) => { part.thinInstanceAdd(Matrix.Identity()); })).toEqual(["instanced"]);
  });

  it("compiles a mesh with instances plain and instanced", async () => {
    expect(await compiledVariants((part) => { part.createInstance("copy"); })).toEqual(["plain", "instanced"]);
  });

  it("compiles the source of instances outside the model once, instanced only when it draws only its instances", async () => {
    const { engine, scene } = createTestEngine();
    engine.getCaps().instancedArrays = true;
    try {
      // A hidden source no model holds, two of whose instances this model holds.
      const source = MeshBuilder.CreateBox("source", {}, scene);
      source.isVisible = false;
      const material = source.material = new StandardMaterial("surface", scene);
      const root = new Mesh("model", scene);
      for (const name of ["left", "right"]) source.createInstance(name).parent = root;
      const compile = vi.spyOn(material, "forceCompilationAsync").mockResolvedValue();
      const variants = () => compile.mock.calls.map(([mesh, options]) => `${mesh.name} ${options?.useInstances ? "instanced" : "plain"}`);
      await prepareInstanceMaterials(root, () => {}, new Promise<never>(() => {}));
      expect(variants()).toEqual(["source plain", "source instanced"]);
      compile.mockClear();
      markInstanceSource(source);
      await prepareInstanceMaterials(root, () => {}, new Promise<never>(() => {}));
      expect(variants()).toEqual(["source instanced"]);
    } finally { scene.dispose(); engine.dispose(); }
  });
});
