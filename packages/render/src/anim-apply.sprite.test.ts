import { describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { createDefaultSpriteAnimationSheet, createDefaultSpritePayload, type SpriteAnimationPayload } from "@haptic/assets";
import { createTestEngine } from "./test-support/test-engine";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { applyAssignMesh, createSnapshotSceneBinding } from "./snapshot-apply";
import { applyAnimStateToScene, sceneAnimHostFromBinding } from "./anim-apply";

const png = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(200));
const animation = (textureGuid: string): SpriteAnimationPayload => ({
  source: "sheet", sheet: { ...createDefaultSpriteAnimationSheet(), textureGuid }, frames: [{ textureGuid, width: 64, height: 64, pivot: { x: 0.25, y: 0.5 }, uv: { u0: 0, v0: 0, u1: 0.5, v1: 1 } }],
  frameRate: 8, loop: true, pivot: { x: 0.25, y: 0.5 },
} as unknown as SpriteAnimationPayload);

function setup(options: { layer?: boolean; pixelsPerUnit?: number } = {}) {
  const { scene, engine } = createTestEngine();
  engine.getCaps().instancedArrays = true;
  const binding = createSnapshotSceneBinding();
  binding.resourceCache = new ResourceCache();
  binding.textureBytes = new Map([["tex", png]]);
  const pixelsPerUnit = options.pixelsPerUnit ?? 1;
  binding.pixelsPerUnit = pixelsPerUnit;
  binding.spritePayloads = new Map([["hero", { ...createDefaultSpritePayload(pixelsPerUnit), textureGuid: "tex", width: 64, height: 64, pivot: { x: 0.25, y: 0.5 } }]]);
  binding.spriteAnimations = new Map([["walk", animation("tex")], ["run", animation("tex")]]);
  if (options.layer) { binding.isOverlaySlot = () => true; binding.sceneForSlot = () => scene; }
  const host = sceneAnimHostFromBinding(binding, { spritePayloads: binding.spritePayloads, spriteAnimations: binding.spriteAnimations });
  const animate = (layers: Array<{ id: string; weight: number }>) => applyAnimStateToScene(host, {
    type: "animState", slotId: 1, stateId: "s", normalisedTime: 0, blendWeights: {},
    layers: layers.map(({ id, weight }) => ({ stateId: id, clipAssetGuid: id, clipName: id, clipKind: "sprite", normalisedTime: 0, weight })),
  } as never);
  return { scene, engine, binding, animate, dispose: () => { scene.dispose(); engine.dispose(); } };
}

describe("animated Sprites", () => {
  it("keeps a Scene Layer Sprite's size when its animation plays", () => {
    const { scene, binding, animate, dispose } = setup({ layer: true, pixelsPerUnit: 16 });
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "hero", primaryComponentId: "sprite" });
    const width = () => { const box = binding.meshes.get(1)!.getBoundingInfo().boundingBox; return box.maximum.x - box.minimum.x; };
    const still = width();
    animate([{ id: "walk", weight: 1 }]);
    const playing = width();
    dispose();
    expect({ still, playing }).toEqual({ still: 64, playing: 64 });
  });

  it("animates the Sprite of an actor that has another visual component", () => {
    const { scene, binding, animate, dispose } = setup();
    const part = (componentId: string, meshKind: string, meshAssetGuid: string | null) => ({ componentId, meshKind, meshAssetGuid, castShadows: false,
      position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
    // As the runtime sends it: the primary component's asset beside every component's part.
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "hero", castShadows: false,
      parts: [part("body", "sprite", "hero"), part("weapon", "box", null)] });
    const body = binding.meshes.get(1)!.getChildMeshes().find((mesh) => mesh.name === "actor-1|body")!;
    const uv = () => [...body.getVerticesData(VertexBuffer.UVKind)!];
    const still = uv();
    animate([{ id: "walk", weight: 1 }]);
    const playing = uv();
    dispose();
    expect(playing).not.toEqual(still);
  });
});
