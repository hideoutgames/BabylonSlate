import { Camera } from "@babylonjs/core/Cameras/camera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { Scene } from "@babylonjs/core/scene";
import { adaptNullEngineFrameGraph } from "../framegraph-test-fixtures";
import { createHeadlessEngine } from "../large-world";
import { RENDERING_GROUP } from "../sorting";
import { sceneCoverPlanner } from "../sprite-cover-order";
import { setSceneWorldSpriteBatching, worldSpriteBatcher } from "../world-sprite-batcher";
import { lookByTurns } from "./two-views";

/**
 * 100 opaque Sprites in a row, each overlapping the ones beside it, and 20 see-through ones under them, of `images` by
 * turns, seen from two places by turns. What draws once more differs in number and in image, so some of what draws it goes
 * back to the pool each time, and some changes its image and its batch.
 */
export function coveredSprites(images: number) {
  const engine = adaptNullEngineFrameGraph(createHeadlessEngine());
  engine.getCaps().instancedArrays = true;
  const scene = new Scene(engine), camera = new UniversalCamera("camera", new Vector3(0, 0, -1000), scene);
  const dispose = () => { scene.dispose(); engine.dispose(); };
  camera.setTarget(Vector3.Zero());
  camera.minZ = 1; camera.maxZ = 10_000;
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -800; camera.orthoRight = 800; camera.orthoTop = 450; camera.orthoBottom = -450;
  scene.activeCamera = camera;
  setSceneWorldSpriteBatching(scene, true);
  const batcher = worldSpriteBatcher(scene);
  const textures = Array.from({ length: images }, () => { const texture = new RawTexture(new Uint8Array(4).fill(255), 1, 1, 5, scene); texture.isReady = () => true; return texture; });
  const add = (index: number, at: number, alpha: number) => {
    const root = new Mesh(`${alpha < 1 ? "glass" : "solid"}-${index}`, scene);
    root.position.set((at % 100) * 16 - 790, -440, 0);
    root.scaling.set(30, 30, 1);
    root.alphaIndex = alpha < 1 ? 0 : 1; root.renderingGroupId = RENDERING_GROUP.world;
    const handle = batcher.attach(root, { width: 1, height: 1, pivotX: 0.5, pivotY: 0.5, shadingMode: "unlit" });
    (handle.primary as unknown as { texture: unknown }).texture = textures[index % images];
    if (alpha < 1) handle.setLook({ tint: [1, 1, 1, alpha], flipX: false, flipY: false });
  };
  for (let index = 0; index < 100; index += 1) add(index, index, 1);
  for (let index = 0; index < 20; index += 1) add(index, index * 5, 0.5);
  scene.incrementRenderId();
  batcher.flush();
  const planner = sceneCoverPlanner(scene)!, look = lookByTurns(camera, [-500, 300]);
  const turn = () => { look(); return planner(camera) as unknown as object; };
  /** The images of what draws once more, in order. */
  const drawn = () => { turn(); return (batcher as unknown as { copies: Array<{ texture: { uniqueId: number } }> }).copies.map(({ texture }) => texture.uniqueId); };
  return { engine, scene, batcher, turn, drawn, dispose };
}
