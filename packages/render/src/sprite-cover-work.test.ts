import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, expect, it } from "vitest";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createHeadlessEngine } from "./large-world";
import { sceneReflectionProbes } from "./reflection-probes";
import { RENDERING_GROUP } from "./sorting";
import { sceneCoverPlanner } from "./sprite-cover-order";
import { setSceneWorldSpriteBatching, worldSpriteBatcher } from "./world-sprite-batcher";

let dispose: (() => void) | undefined;
afterEach(() => { dispose?.(); dispose = undefined; });

/**
 * `count` opaque Sprites of one image in rows over the view and, after them in the order, one of another, a batch each.
 * `work` counts the calls of the batcher, the Reflection Probes and the GPU's buffers in the frame after a change.
 */
function crowd(count: number) {
  const engine = adaptNullEngineFrameGraph(createHeadlessEngine());
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine), camera = new UniversalCamera("camera", new Vector3(0, 0, -1000), scene);
  dispose = () => { scene.dispose(); engine.dispose(); };
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 450; camera.orthoBottom = -450;
  scene.activeCamera = camera;
  setSceneWorldSpriteBatching(scene, true);
  const batcher = worldSpriteBatcher(scene);
  const images = [0, 1].map(() => { const texture = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, scene); texture.isReady = () => true; return texture; });
  const add = (index: number, image: number): Mesh => {
    const root = new Mesh(`sprite ${String(index).padStart(3, "0")}`, scene);
    root.position.set((index % 50) * 32 - 790, Math.floor(index / 50) * 90 - 400, 0);
    root.scaling.set(40, 40, 1);
    root.renderingGroupId = RENDERING_GROUP.world;
    (batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "unlit" }).primary as unknown as { texture: unknown }).texture = images[image];
    return root;
  };
  const sprites = Array.from({ length: count }, (_, index) => add(index, 0)), other = add(count, 1);
  const calls: Record<string, number> = {};
  const counted = (owner: object, names: readonly string[]) => {
    for (const name of names) {
      const target = owner as Record<string, (...args: unknown[]) => unknown>, method = target[name];
      if (method) target[name] = function (this: unknown, ...args) { calls[name] = (calls[name] ?? 0) + 1; return method.apply(this, args); };
    }
  };
  const methods = Object.getPrototypeOf(batcher) as object;
  counted(batcher, Object.getOwnPropertyNames(methods).filter((name) => name !== "constructor" && typeof Object.getOwnPropertyDescriptor(methods, name)!.value === "function"));
  counted(sceneReflectionProbes(scene), ["forget"]);
  counted(engine, ["updateDynamicVertexBuffer", "createDynamicVertexBuffer"]);
  const frame = () => { scene.incrementRenderId(); batcher.flush(); sceneCoverPlanner(scene)?.(camera); };
  frame(); frame();
  const work = (change: () => void = () => {}) => { change(); for (const name of Object.keys(calls)) delete calls[name]; frame(); return { ...calls }; };
  return { scene, batcher, sprites, other, work };
}

/** What a frame asks whatever the Scene holds, each of lists that are empty here: all that the order of see-through and opaque Sprites adds. */
const ASKED = { uploadQueued: 1, hasSeeThrough: 1, forgetCovers: 1, dropCopies: 1 } as const;

// The other numbers are those of the batcher before it put see-through Sprites under opaque ones: it gave them for this test.
it.each([20, 200])("does no more for %i Sprites with nothing see-through among them than without an order for it, as they stand, move, leave and return", (count) => {
  const { sprites, other, work } = crowd(count), still = { flush: 1, ...ASKED };
  expect(work()).toEqual(still);
  expect(work(() => { sprites[3]!.position.x += 5; })).toEqual({
    ...still, queueWrite: 2, writePending: 2, writeInstance: 1, queueBatch: 1, upload: 1, updateDynamicVertexBuffer: 1, applyBounds: 1,
  });
  const placed = { queuePlacement: 1, place: 2, isLayerDrawable: 2, leaveBucket: 1, markBucketDirty: 1, releaseAlone: 1, orderAlone: 1, partition: 1, claimBatch: 1, fillRun: 1, configureBatchMesh: 1, queueBatch: 1, upload: 1, writePending: 2 };
  // Its batch goes to the pool, where the probes forget it: the one call that is new, as a batch is given back.
  expect(work(() => { other.setEnabled(false); })).toEqual({ ...still, ...placed, unplace: 2, retireBucketBatch: 1, recycleBatch: 1, forget: 1 });
  expect(work()).toEqual(still);
  expect(work(() => { other.setEnabled(true); })).toEqual({
    ...still, ...placed, unplace: 1, resolveTexture: 1, resolveLighting: 1, bucketOf: 1, claimBatch: 2, fillRun: 2, configureBatchMesh: 2, acquireBatch: 1,
    writeInstance: 1, queueBatch: 4, upload: 2, updateDynamicVertexBuffer: 5, applyBounds: 1,
  });
  expect(work()).toEqual(still);
});
