import { describe, expect, it } from "vitest";
import {
  decodePackedModelAsset,
  encodePackedModelAsset,
  normalizeModelPayload,
  withModelImportScale,
  withSkeletonSockets,
} from "./model-payload";
import type { ModelSimpleCollider } from "./simple-collision";

describe("normalizeModelPayload", () => {
  it("drops importer count fields and clip names and keeps named filled slots", () => {
    const payload = normalizeModelPayload({
      materialCount: 2,
      textureCount: 3,
      animationCount: 1,
      clipNames: ["Walk", "Idle"],
      materialSlots: [
        { index: 0, name: "HeroMat", materialGuid: "mat-1" },
        { index: 1, materialGuid: "mat-2" },
      ],
    });
    expect(payload).toEqual({
      materialSlots: [
        { index: 0, name: "HeroMat", materialGuid: "mat-1" },
        { index: 1, name: "Slot 2", materialGuid: "mat-2" },
      ],
      skeletonGuid: null,
      importScale: 100,
      simpleColliders: [],
      autoLod: true,
      occluder: null,
    });
    expect("materialCount" in payload).toBe(false);
    expect("textureCount" in payload).toBe(false);
    expect("animationCount" in payload).toBe(false);
    // Clips are Animation assets; a Model keeps no list of clip names.
    expect("clipNames" in payload).toBe(false);
  });

  it("coerces empty slot guids to null", () => {
    const payload = normalizeModelPayload({
      materialSlots: [
        { index: 0, name: "Body", materialGuid: "" },
        { index: 1, name: "Eyes", materialGuid: null },
      ],
    });
    expect(payload.materialSlots.map((slot) => slot.materialGuid)).toEqual([
      null,
      null,
    ]);
  });

  it("preserves filled guids from legacy imports that omitted slot names", () => {
    const payload = normalizeModelPayload({
      materialSlots: [{ index: 0, materialGuid: "legacy-mat" }],
    });
    expect(payload.materialSlots).toEqual([
      { index: 0, name: "Slot 1", materialGuid: "legacy-mat" },
    ]);
  });

  it("keeps a trimmed skeletonGuid", () => {
    const payload = normalizeModelPayload({
      skeletonGuid: "  skel-1  ",
    });
    expect(payload.skeletonGuid).toBe("skel-1");
  });

  it("coerces missing skeletonGuid to null", () => {
    expect(normalizeModelPayload({}).skeletonGuid).toBeNull();
  });

  it("imports at 100 when importScale is missing: glTF metres become centimetre world units", () => {
    expect(normalizeModelPayload({}).importScale).toBe(100);
  });

  it("keeps a positive finite importScale", () => {
    expect(normalizeModelPayload({ importScale: 10 }).importScale).toBe(10);
    expect(normalizeModelPayload({ importScale: 2.5 }).importScale).toBe(2.5);
  });

  it("falls back to 100 for non-positive or non-finite importScale", () => {
    expect(normalizeModelPayload({ importScale: 0 }).importScale).toBe(100);
    expect(normalizeModelPayload({ importScale: -3 }).importScale).toBe(100);
    expect(normalizeModelPayload({ importScale: Number.NaN }).importScale).toBe(
      100,
    );
  });

  it("normalizes missing simpleColliders to an empty list so legacy Models keep loading", () => {
    expect(normalizeModelPayload({}).simpleColliders).toEqual([]);
  });

  it("enables automatic LOD for legacy Models and keeps an explicit opt-out", () => {
    expect(normalizeModelPayload({}).autoLod).toBe(true);
    expect(normalizeModelPayload({ autoLod: false }).autoLod).toBe(false);
  });

  it("keeps authored simple colliders on the payload header", () => {
    const payload = normalizeModelPayload({
      simpleColliders: [
        {
          id: "box-1",
          kind: "box",
          halfExtents: { x: 1, y: 2, z: 3 },
        },
      ],
    });
    expect(payload.simpleColliders).toHaveLength(1);
    expect(payload.simpleColliders[0]).toMatchObject({
      id: "box-1",
      kind: "box",
      halfExtents: { x: 1, y: 2, z: 3 },
    });
  });
});

describe("withModelImportScale", () => {
  const base = { rotation: [0, 0, 1, 0] as [number, number, number, number], scale: [1, 2, 1] as [number, number, number] };
  const shapes = (size: number): ModelSimpleCollider[] => [
    { ...base, id: "box", name: "Box", kind: "box", position: [10 * size, 0, -4 * size], halfExtents: { x: 5 * size, y: 20 * size, z: 1 * size } },
    { ...base, id: "ball", name: "Ball", kind: "sphere", position: [0, 0, 0], radius: 30 * size },
    { ...base, id: "capsule", name: "Capsule", kind: "capsule", position: [0, 90 * size, 0], radius: 30 * size, halfHeight: 60 * size },
    { ...base, id: "cone", name: "Cone", kind: "cone", position: [0, 0, 0], radius: 8 * size, height: 12 * size },
    { ...base, id: "hull", name: "Hull", kind: "generated", position: [0, 0, 0], points: [{ x: size, y: 2 * size, z: 3 * size }] },
    { ...base, id: "mesh", name: "Mesh", kind: "mesh", position: [0, 0, 0], positions: [size, 0, 0, 0, size, 0, 0, 0, size], indices: [0, 1, 2] },
  ];
  const model = (importScale: number, size: number) => normalizeModelPayload({
    importScale, materialSlots: [{ index: 0, name: "Hero", materialGuid: "mat" }], skeletonGuid: "bones", autoLod: false, simpleColliders: shapes(size),
    occluder: { min: [-2 * size, 0, -2 * size], max: [2 * size, 8 * size, 2 * size], boundsMin: [-4 * size, 0, -4 * size], boundsMax: [4 * size, 10 * size, 4 * size] },
  });

  it("takes the Model's collision and occluder, which are in its imported size, along, and nothing else", () => {
    expect(withModelImportScale(model(100, 1), 25)).toEqual(model(25, 0.25));
  });

  it("gives the same shapes back after any other scale, also one at which they are thinner than physics takes", () => {
    let there = model(100, 1);
    for (const scale of [0.0001, 3.7, 0.02, 100]) there = normalizeModelPayload(withModelImportScale(there, scale));
    const close = JSON.parse(JSON.stringify(there), (_key, value: unknown) => typeof value === "number" ? Number(value.toPrecision(9)) : value) as unknown;
    expect(close).toEqual(model(100, 1));
  });
});

describe("packed Model envelope", () => {
  const glb = new Uint8Array([0x67, 0x6c, 0x54, 0x46, 1, 2, 3]);

  it("round-trips payload JSON with GLB source bytes", () => {
    const packed = encodePackedModelAsset(
      {
        importScale: 4,
        materialSlots: [{ index: 0, name: "Body", materialGuid: "mat-1" }],
        skeletonGuid: "skel-1",
        autoLod: false,
      },
      glb,
    );
    expect(decodePackedModelAsset(packed)).toEqual({
      payload: {
        importScale: 4,
        materialSlots: [{ index: 0, name: "Body", materialGuid: "mat-1" }],
        skeletonGuid: "skel-1",
        simpleColliders: [],
        autoLod: false,
        occluder: null,
      },
      source: glb,
    });
  });

  it("does not read raw GLB as a packed Model", () => {
    expect(decodePackedModelAsset(glb)).toBeNull();
  });

  it("rejects an envelope of another version or with a truncated payload", () => {
    const packed = encodePackedModelAsset({}, glb);
    const otherVersion = packed.slice();
    new DataView(otherVersion.buffer).setUint16(4, 2, true);
    expect(() => decodePackedModelAsset(otherVersion)).toThrow(/version: 2/);
    expect(() => decodePackedModelAsset(packed.subarray(0, 14))).toThrow(/truncated payload/);
  });
});

describe("withSkeletonSockets", () => {
  const grip = { name: "Grip", bone: "hand", position: [0, 0.1, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] };

  it("ships the Skeleton's sockets with the Model, and none when the Skeleton has none", () => {
    const model = normalizeModelPayload({ skeletonGuid: "rig" });
    const shipped = withSkeletonSockets(model, [grip]);
    expect(shipped.sockets).toEqual([grip]);
    expect(shipped.sockets![0]).not.toBe(grip);
    expect(withSkeletonSockets(shipped, [])).not.toHaveProperty("sockets");
    expect(withSkeletonSockets(model, undefined)).toBe(model);
    // The packed Model reads them back.
    expect(normalizeModelPayload(JSON.parse(JSON.stringify(shipped))).sockets).toEqual([grip]);
  });
});
