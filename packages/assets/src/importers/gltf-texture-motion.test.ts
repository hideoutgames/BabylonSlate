import { validateMaterialDocument, type MaterialDocument } from "@haptic/shader-graph";
import { describe, expect, it } from "vitest";
import { boxMesh, sceneGlb } from "../test-support/collision-glb";
import { ONE_BY_ONE_PNG, withFixtureClips, type FixtureTrack } from "../test-support/glb-fixtures";
import { encodeGlbJsonBin, splitGlbJsonBin } from "./glb-parse";
import { importModel } from "./model";

const OFFSET = "extensions/KHR_texture_transform/offset";
/** Two pictures, half a second each. */
const pictures = (target: string, away = 0.5): FixtureTrack =>
  ({ target, interpolation: "STEP", times: [0, 0.5, 1], values: [[0, 0], [away, 0], [0, 0]] });
const water = pictures(`/materials/0/pbrMetallicRoughness/baseColorTexture/${OFFSET}`);
const sway: FixtureTrack = { target: { node: 0, path: "translation" }, times: [0, 1], values: [[0, 0, 0], [0, 1, 0]] };

/** A box whose first material glows with the texture it shows, and a second material that is not drawn. */
const pond = (clips: Record<string, FixtureTrack[]>) => withFixtureClips(sceneGlb([{ name: "Pond", mesh: boxMesh([1, 1, 1]), material: 0 }], {
  images: [{ name: "Sheet", mimeType: "image/png", uri: `data:image/png;base64,${btoa(String.fromCharCode(...ONE_BY_ONE_PNG))}` }],
  textures: [{ source: 0 }],
  materials: [
    { name: "Water", pbrMetallicRoughness: { baseColorTexture: { index: 0 } }, emissiveTexture: { index: 0 }, emissiveFactor: [1, 1, 1] },
    { name: "Stone", pbrMetallicRoughness: { baseColorTexture: { index: 0 } } },
  ],
}), clips);

async function imported(bytes: Uint8Array) {
  const results = await importModel(bytes, { fileName: "pond.glb", existingGuids: new Set() });
  const material = (slot: number) => results.find(({ type, payload }) => type === "Material" && payload.slotIndex === slot)!.payload as unknown as MaterialDocument;
  return {
    animations: results.filter(({ type }) => type === "Animation").map(({ payload }) => payload.clipName),
    material: material(0),
    other: material(1),
    count: (type: string) => material(0).nodes.filter((node) => node.type === type).length,
  };
}

describe("a clip that moves a texture", () => {
  it("plays in the Material and becomes no Animation, while a clip that poses a node still does", async () => {
    const { animations, material, other, count } = await imported(pond({ Flow: [water], Sway: [sway] }));
    expect(animations).toEqual(["Sway"]);
    expect(count("input.time")).toBe(1);
    expect(validateMaterialDocument(material, { textureExists: () => true })).toEqual([]);
    expect(other.nodes.some(({ type }) => type === "input.time")).toBe(false);
  });

  it("is worked out once for all textures of a Material that it moves alike", async () => {
    const { material, count } = await imported(pond({ Flow: [water, pictures(`/materials/0/emissiveTexture/${OFFSET}`)] }));
    const source = (sample: string) => material.edges.find(({ targetNodeId, targetPinId }) => targetNodeId === sample && targetPinId === "uv")?.sourceNodeId;
    expect(source("albedo")).toBeDefined();
    expect(source("emission")).toBe(source("albedo"));
    expect([count("texture.transformUv"), count("logic.select")]).toEqual([1, 1]);
  });

  // Tools that sample a clip write a key for every frame, which would be hundreds of nodes.
  it.each<[string, FixtureTrack["interpolation"], (frame: number) => number[], { "math.remap": number; "logic.select": number }]>([
    ["a scroll", "LINEAR", (frame) => [frame / 240, frame / 480], { "math.remap": 1, "logic.select": 0 }],
    ["four pictures", "STEP", (frame) => [Math.floor(frame / 60) / 4, 0], { "math.remap": 0, "logic.select": 3 }],
  ])("takes no more nodes for keys that change nothing: %s", async (_, interpolation, value, expected) => {
    const frames = Array.from({ length: 241 }, (_, frame) => frame);
    const { count } = await imported(pond({ Flow: [{ ...water, interpolation, times: frames.map((frame) => frame / 24), values: frames.map(value) }] }));
    expect({ "math.remap": count("math.remap"), "logic.select": count("logic.select") }).toEqual(expected);
  });

  it.each<[string, Record<string, FixtureTrack[]>]>([
    ["also poses a node, so the game says when it plays", { Talk: [water, sway] }],
    ["is one of two for the same texture, so the game says which", { Calm: [water], Storm: [pictures(water.target as string, 0.25)] }],
    ["has more pictures than a pixel should compare", {
      Film: [{ ...water, times: Array.from({ length: 201 }, (_, i) => i / 24), values: Array.from({ length: 201 }, (_, i) => [(i % 200) / 200, 0]) }],
    }],
    ["never changes the texture", { Rest: [{ ...water, values: [[0, 0], [0, 0], [0, 0]] }] }],
  ])("stays an Animation, and the texture stands still, when it %s", async (_, clips) => {
    const { animations, count } = await imported(pond(clips));
    expect(animations).toEqual(Object.keys(clips));
    expect(count("input.time")).toBe(0);
  });

  it("stays an Animation when its keys cannot be read, and the Model still imports", async () => {
    const { json, bin } = splitGlbJsonBin(pond({ Flow: [water] }))!;
    // Keys to put in place of an accessor's own that name no data.
    const accessors = json.accessors as Record<string, unknown>[];
    accessors.at(-1)!.sparse = { count: 1 };
    const { animations, count } = await imported(encodeGlbJsonBin(json, bin));
    expect(animations).toEqual(["Flow"]);
    expect(count("input.time")).toBe(0);
  });
});
