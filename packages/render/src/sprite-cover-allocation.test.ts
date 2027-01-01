import { setFlagsFromString } from "node:v8";
import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { allocatedBytesPerCall } from "@haptic/test-kit/allocated-bytes";
import { afterAll, expect, it } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { RENDERING_GROUP } from "./sorting";
import { sceneCoverPlanner } from "./sprite-cover-order";
import { ejectBatchedSprite, setSceneWorldSpriteBatching, worldSpriteBatcher, worldSpriteBatchStats } from "./world-sprite-batcher";

// Which of a plan's helpers V8 inlines changes with what it ran before, and one it does not inline is handed each fraction
// as an object of its own. Here it inlines none, in a file of its own so that nothing was compiled otherwise before.
setFlagsFromString("--no-turbo-inlining");
afterAll(() => setFlagsFromString("--turbo-inlining"));

// At a whole Z-Order V8 keeps the depths without an object; at any other each is a fraction.
it.each([[0, true], [0.5, true], [-7.3, true], [1 / 3, true], [0.5, false]])("plans what moves each frame without an object for a number, whatever V8 inlines, at Z-Order %f (batched: %s)", (z, batching) => {
  const engine = adaptNullEngineFrameGraph(createHeadlessEngine());
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine), camera = new UniversalCamera("camera", new Vector3(0, 0, -1000), scene);
  try {
    camera.setTarget(Vector3.Zero());
    camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
    camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 450; camera.orthoBottom = -450;
    scene.activeCamera = camera;
    setSceneWorldSpriteBatching(scene, batching);
    const batcher = worldSpriteBatcher(scene), texture = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, scene);
    texture.isReady = () => true;
    // One blends: at an alpha of 0, as Babylon's own reading of a fraction is not the plan's.
    const materials = [1, 0].map((alpha) => { const material = new StandardMaterial(`alpha ${alpha}`, scene); material.alpha = alpha; return material; });
    /** A Sprite 30 units wide, each overlapping the ones beside it: 500 opaque ones, and 20 see-through ones under them. */
    const add = (index: number, alpha: number): Mesh => {
      const root = new Mesh(`${alpha < 1 ? "glass" : "solid"}-${index}`, scene);
      root.position.set((index % 50) * 32 - 790, Math.floor(index / 50) * 90 - 400, z);
      root.scaling.set(40, 40, 1);
      root.alphaIndex = alpha < 1 ? 0 : 1;
      root.renderingGroupId = RENDERING_GROUP.world;
      const handle = batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "unlit" });
      (handle.primary as unknown as { texture: unknown }).texture = texture;
      if (alpha < 1) handle.setLook({ tint: [1, 1, 1, alpha], flipX: false, flipY: false });
      if (batching) return root;
      // A quad of its own, with a Material as it has no image to show.
      ejectBatchedSprite(root)!.material = materials[alpha < 1 ? 1 : 0]!;
      root.computeWorldMatrix(true);
      return root;
    };
    for (let index = 0; index < 500; index += 1) add(index, 1);
    let moving!: Mesh;
    for (let index = 0; index < 20; index += 1) moving = add(index * 24, 0.5);
    let step = 0;
    /** The part of a frame before its pass: the rows of what moved, and its bounds where it is a mesh of its own. */
    const prepare = () => { step += 1; moving.position.x = (step % 40) * 10 - 200; scene.incrementRenderId(); moving.computeWorldMatrix(); if (!batching) moving.getBoundingInfo(); batcher.flush(); };
    prepare();
    const plan = sceneCoverPlanner(scene)!;
    expect(plan(camera)!.drawCount).toBeGreaterThan(20);
    expect(worldSpriteBatchStats(scene)?.sprites ?? 0).toBe(batching ? 520 : 0);
    const before = allocatedBytesPerCall(prepare);
    expect(allocatedBytesPerCall(() => { prepare(); plan(camera); }) - before).toBeLessThan(40);
  } finally {
    scene.dispose();
    engine.dispose();
  }
}, 60_000);
