import { describe, expect, it } from "vitest";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { createDefaultSpriteAnimationSheet, createDefaultSpritePayload, type SpriteAnimationPayload } from "@haptic/assets";
import { createTestEngine } from "./test-support/test-engine";
import { encodeRgbaPng } from "./png-encode";
import { ResourceCache } from "./resource-cache";
import { applyAssignMesh, applySpriteLookCommand, createSnapshotSceneBinding } from "./snapshot-apply";
import { applyAnimStateToScene, ejectPlaySprite, sceneAnimHostFromBinding } from "./anim-apply";
import { batchedSpriteOf, setSceneWorldSpriteBatching, worldSpriteBatcher } from "./world-sprite-batcher";

const png = encodeRgbaPng(64, 64, new Uint8Array(64 * 64 * 4).fill(200));
const animation = (textureGuid: string): SpriteAnimationPayload => ({
  source: "sheet", sheet: { ...createDefaultSpriteAnimationSheet(), textureGuid }, frames: [{ textureGuid, width: 64, height: 64, pivot: { x: 0.25, y: 0.5 }, uv: { u0: 0, v0: 0, u1: 0.5, v1: 1 } }],
  frameRate: 8, loop: true, pivot: { x: 0.25, y: 0.5 },
} as unknown as SpriteAnimationPayload);

function setup(options: { layer?: boolean; pixelsPerUnit?: number; batching?: boolean } = {}) {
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
  if (options.batching) setSceneWorldSpriteBatching(scene, true);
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

  it("keeps a flipped Sprite's crossfade mirrored once when the Sprite leaves its batch", () => {
    const overlay = (batching: boolean) => {
      const { scene, binding, animate, dispose } = setup({ batching });
      applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "hero", primaryComponentId: "sprite", castShadows: false });
      applySpriteLookCommand(binding, { type: "setSpriteLook", slotId: 1, componentId: "sprite", look: { tint: [1, 1, 1, 1], flipX: true, flipY: false } });
      animate([{ id: "walk", weight: 0.5 }, { id: "run", weight: 0.5 }]);
      if (batching) { worldSpriteBatcher(scene).flush(); ejectPlaySprite(binding, 1, binding.meshes.get(1)!); }
      const read = (kind: string, stride: number) => [...binding.spriteOverlays!.get(1)!.getVerticesData(kind)!].filter((_, at) => at % stride === 0);
      const result = { u: read(VertexBuffer.UVKind, 2), x: read(VertexBuffer.PositionKind, 3) };
      dispose();
      return result;
    };
    // The frame is the image's left half with its pivot a quarter in: mirrored, it shows right to left, three quarters left of the pivot.
    const unbatched = overlay(false);
    expect([Math.min(...unbatched.x), Math.max(...unbatched.x)]).toEqual([-48, 16]);
    expect(overlay(true)).toEqual(unbatched);
  });

  it("shows the two heaviest frames of three states in a mix, sharing the weight of all three", () => {
    const { scene, binding, animate, dispose } = setup();
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "hero", primaryComponentId: "sprite", castShadows: false });
    const shown = (layers: Array<{ id: string; weight: number }>) => {
      animate(layers);
      return [binding.meshes.get(1)!, binding.spriteOverlays!.get(1)!].map((mesh) => Number(mesh.visibility.toFixed(6)));
    };
    expect(shown([{ id: "walk", weight: 0.4 }, { id: "run", weight: 0.6 }])).toEqual([0.4, 0.6]);
    expect(shown([{ id: "walk", weight: 0.2 }, { id: "run", weight: 0.3 }, { id: "walk", weight: 0.5 }])).toEqual([0.375, 0.625]);
    expect(shown([{ id: "walk", weight: 0.6 }, { id: "run", weight: 0.1 }, { id: "walk", weight: 0.3 }])).toEqual([0.666667, 0.333333]);
    dispose();
  });

  it.each([["batched", true], ["standalone", false]])("fades a %s Sprite's mix of three states out into one that shows no frame", (_name, batching) => {
    const { scene, binding, animate, dispose } = setup({ batching });
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "hero", primaryComponentId: "sprite", castShadows: false });
    const shown = (...weights: number[]) => {
      animate(weights.map((weight, i) => ({ id: i === 1 ? "run" : "walk", weight })));
      const mesh = binding.meshes.get(1)!;
      const batched = batchedSpriteOf(mesh);
      return [batched?.primary.visibility ?? mesh.visibility, batched?.secondary.visibility ?? binding.spriteOverlays!.get(1)!.visibility].map((value) => Number(value.toFixed(6)));
    };
    expect(shown(0.5, 0.5)).toEqual([0.5, 0.5]);
    // The state with no frame holds half the mix, then nearly all of it, then plays alone.
    expect(shown(0.24, 0.16, 0.1)).toEqual([0.3, 0.2]);
    expect(shown(0.02, 0.02, 0.01)).toEqual([0.025, 0.025]);
    expect(shown(0.01)).toEqual([0.01, 0]);
    expect(shown()).toEqual([0, 0]);
    dispose();
  });

  it.each([["batched", true], ["standalone", false]])("finishes a %s Sprite's fade into a state that shows no frame", (_name, batching) => {
    const { scene, binding, animate, dispose } = setup({ batching });
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "sprite", meshAssetGuid: "hero", primaryComponentId: "sprite", castShadows: false });
    const visibility = () => {
      const mesh = binding.meshes.get(1)!;
      return batchedSpriteOf(mesh)?.primary.visibility ?? mesh.visibility;
    };
    const seen: number[] = [];
    const show = (...layers: Array<{ id: string; weight: number }>) => { animate(layers); seen.push(visibility()); };
    // A graph that has shown no frame yet leaves the Sprite's own image.
    show();
    show({ id: "walk", weight: 1 });
    show({ id: "walk", weight: 0.25 });
    show();
    show({ id: "run", weight: 1 });
    // Entered with no blend, that state leaves the last frame showing whole.
    show();
    expect(batchedSpriteOf(binding.meshes.get(1)!) !== undefined).toBe(batching);
    dispose();
    expect(seen).toEqual([1, 1, 0.25, 0, 1, 1]);
  });

  it.each([
    ["Sprite before a Mesh", ["body", "weapon"]],
    ["Sprite after a Mesh", ["weapon", "body"]],
    ["Sprite after two Meshes", ["weapon", "crate", "body"]],
    // The runtime's sprite collision follows the actor's first Sprite too.
    ["first Sprite of two", ["weapon", "body", "shadow"]],
  ])("animates an actor's %s", (_name, components) => {
    const { scene, binding, animate, dispose } = setup();
    const parts = components.map((componentId) => ({ componentId, meshKind: componentId === "body" || componentId === "shadow" ? "sprite" : "box",
      meshAssetGuid: componentId === "body" || componentId === "shadow" ? "hero" : null, castShadows: false,
      position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] }));
    // As the runtime sends it: the primary component's asset beside every component's part.
    applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: parts[0]!.meshKind, meshAssetGuid: parts[0]!.meshAssetGuid, castShadows: false, parts });
    const uvs = () => Object.fromEntries(["body", "shadow"].flatMap((id) => {
      const mesh = binding.meshes.get(1)!.getChildMeshes().find((entry) => entry.name === `actor-1|${id}`);
      return mesh ? [[id, String(mesh.getVerticesData(VertexBuffer.UVKind))]] : [];
    }));
    const still = uvs();
    animate([{ id: "walk", weight: 0.5 }, { id: "run", weight: 0.5 }]);
    const playing = uvs();
    const crossfades = binding.spriteOverlays!.get(1)?.parent?.name;
    dispose();
    expect(Object.keys(playing).filter((id) => playing[id] !== still[id])).toEqual(["body"]);
    expect(crossfades).toBe("actor-1|body");
  });
});
