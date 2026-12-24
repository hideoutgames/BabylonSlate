import { LoadAssetContainerAsync } from "@babylonjs/core/Loading/sceneLoader";
import type { PBRMaterial, Texture } from "@babylonjs/core";
import { encodeGlbJsonBin, importModel, splitGlbJsonBin } from "@haptic/assets";
import { buildMinimalGlbFixture, withFixtureClips, type FixtureTrack } from "@haptic/assets/test-support/glb-fixtures";
import { fitVectorComponents } from "@haptic/core";
import { componentCount, lowerMaterialDocument, type MaterialDocument, type MaterialOperand } from "@haptic/shader-graph";
import { describe, expect, it, onTestFinished } from "vitest";
import { createTestEngine } from "./test-support/test-engine";
import "./gltf-loader";
// The reference these tests compare with. Haptic itself loads no materials, so it does not register it.
import "@babylonjs/loaders/glTF/2.0/Extensions/KHR_animation_pointer";
import { loadModelContainer } from "./model-container";

/** The fixture GLB with its base color texture read through `transform`. */
function transformedGlb(transform: Record<string, unknown>): Uint8Array {
  const split = splitGlbJsonBin(buildMinimalGlbFixture())!;
  const [material] = split.json.materials as { pbrMetallicRoughness: Record<string, unknown> }[];
  material!.pbrMetallicRoughness.baseColorTexture = { index: 0, extensions: { KHR_texture_transform: transform } };
  split.json.extensionsUsed = ["KHR_texture_transform"];
  return encodeGlbJsonBin(split.json, split.bin);
}

/** Where Babylon's glTF loader samples `uv`, `seconds` into the file's clip: its texture matrix applied as the shader does, to (u, v, 1, 0). */
async function loaderUv(bytes: Uint8Array) {
  const handle = createTestEngine();
  onTestFinished(() => {
    handle.scene.dispose();
    handle.engine.dispose();
  });
  const container = await LoadAssetContainerAsync(bytes, handle.scene, {
    pluginExtension: ".glb",
    pluginOptions: { gltf: { loadAllMaterials: true } },
  });
  const texture = (container.materials[0] as PBRMaterial).albedoTexture as Texture;
  const clip = container.animationGroups.find((group) => group.targetedAnimations.length > 0);
  clip?.start(true);
  clip?.pause();
  return ([u, v]: readonly number[], seconds = 0) => {
    if (clip) clip.goToFrame(seconds * clip.targetedAnimations[0]!.animation.framePerSecond);
    const m = texture.getTextureMatrix().m;
    return [m[0]! * u! + m[4]! * v! + m[8]!, m[1]! * u! + m[5]! * v! + m[9]!];
  };
}

/** Where the imported Material samples `uv` at a Time: its lowered graph, each node read as its reference page describes it. */
async function importedUv(bytes: Uint8Array) {
  const results = await importModel(bytes, { fileName: "transformed.glb", existingGuids: new Set() });
  const lowered = lowerMaterialDocument(results.find((result) => result.type === "Material")!.payload as unknown as MaterialDocument);
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const operations = new Map(lowered.plan.operations.map((operation) => [operation.id, operation]));
  const sample = lowered.plan.operations.find((operation) => operation.nodeType === "texture.sample")!;
  return (uv: readonly number[], time = 0) => {
    const value = (operand: MaterialOperand): number[] => {
      if (operand.kind === "constant") return operand.value;
      const { nodeType, inputs } = operations.get(operand.operationId)!;
      const input = (pin: string) => value(inputs[pin]!);
      const each = (pins: string[], combine: (...values: number[]) => number) => {
        const values = pins.map(input);
        return values[0]!.map((_, component) => combine(...values.map((entry) => entry[component]!)));
      };
      const result = (): number[] => {
        switch (nodeType) {
          case "input.uv": return [...uv];
          case "input.time": return [time];
          case "math.mod": return each(["a", "b"], (a, b) => a! % b!);
          case "logic.greaterOrEqual": return each(["a", "b"], (a, b) => (a! >= b! ? 1 : 0));
          case "logic.select": return each(["condition", "whenTrue", "whenFalse"], (condition, yes, no) => (condition! > 0.5 ? yes! : no!));
          case "math.remap": return each(["value", "fromMin", "fromMax", "toMin", "toMax"], (at, a, b, c, d) => c! + ((at! - a!) / (b! - a!)) * (d! - c!));
          case "texture.transformUv": {
            const [x, y] = each(["uv", "tiling"], (a, b) => a! * b!);
            const angle = (input("rotation")[0]! * Math.PI) / 180;
            const [ox, oy] = input("offset");
            return [Math.cos(angle) * x! - Math.sin(angle) * y! + ox!, Math.sin(angle) * x! + Math.cos(angle) * y! + oy!];
          }
        }
        throw new Error(`No evaluation for ${nodeType}`);
      };
      return (operand.conversions ?? []).reduce((values, { to }) => fitVectorComponents(values, componentCount(to)), result());
    };
    return value(sample.inputs.uv!);
  };
}

const UVS = [[0, 0], [1, 0], [0, 1], [0.3, 0.7]] as const;

function expectSameUv(actual: readonly number[], expected: readonly number[], message?: string) {
  expect(actual[0], message).toBeCloseTo(expected[0]!, 5);
  expect(actual[1], message).toBeCloseTo(expected[1]!, 5);
}

describe("an imported KHR_texture_transform", () => {
  it.each([
    { offset: [0.25, 0.5] },
    { scale: [2, 3] },
    { rotation: 0.6 },
    { rotation: Math.PI / 2 },
    { offset: [0.1, -0.2], rotation: 1.2, scale: [0.5, 2] },
  ])("samples where Babylon's glTF loader sampled: %j", async (transform) => {
    const bytes = transformedGlb(transform);
    const [expected, actual] = await Promise.all([loaderUv(bytes), importedUv(bytes)]);
    for (const uv of UVS) expectSameUv(actual(uv), expected(uv));
  });

  const line = (from: number, to: number, count: number) => Array.from({ length: count }, (_, i) => from + ((to - from) * i) / (count - 1));
  it.each<[string, number, number, Partial<Record<"offset" | "rotation" | "scale", Omit<FixtureTrack, "target">>>]>([
    ["pictures one after another, at uneven times", 0, 1, {
      offset: { interpolation: "STEP", times: [0, 0.125, 0.25, 0.75, 1], values: [[0, 0], [-0.375, 0.625], [-0.25, 0.625], [0.5, 0], [0, 0]] },
    }],
    ["a scroll with a key for every frame", 0, 2, {
      offset: { times: line(0, 2, 49), values: line(0, 2, 49).map((time) => [time * 0.5, time * -0.25]) },
    }],
    ["a scroll that turns back, waits and jumps", 0, 3, {
      offset: { times: [0.5, 1, 1.5, 2, 2.001, 2.5], values: [[0.1, 0], [0.6, 0.2], [0.1, 0], [0.1, 0], [0.8, 0.8], [0.9, 0.8]] },
      scale: { interpolation: "STEP", times: [0, 3], values: [[1, 1], [2, 2]] },
    }],
    ["a turn, a zoom and a slide of different lengths, in a clip that starts late", 0.5, 1.5, {
      offset: { times: [0.5, 2], values: [[0, 0], [1, 0.5]] },
      rotation: { times: [1, 2], values: [[0.2], [1.4]] },
      scale: { interpolation: "STEP", times: [0.5, 1.25], values: [[1, 1], [0.5, 2]] },
    }],
  ])("moves as Babylon's glTF loader moves it, over and over: %s", async (_, start, seconds, tracks) => {
    const bytes = withFixtureClips(transformedGlb({ offset: [0.1, -0.2], rotation: 0.3, scale: [0.5, 2] }), {
      Flow: Object.entries(tracks).map(([property, track]) => ({
        target: `/materials/0/pbrMetallicRoughness/baseColorTexture/extensions/KHR_texture_transform/${property}`, ...track,
      })),
    });
    const [expected, actual] = await Promise.all([loaderUv(bytes), importedUv(bytes)]);
    // 37 moments, none of them on a key, in the first round of the loop and in a later one.
    for (let moment = 0; moment < 37; moment++) {
      const time = ((moment + 0.31) / 37) * seconds;
      for (const round of [0, 5]) {
        for (const uv of UVS) expectSameUv(actual(uv, time + round * seconds), expected(uv, start + time), `${time} s, round ${round}`);
      }
    }
  });
});

describe("a Model imported from a GLB that requires an image format extension", () => {
  it.each(["EXT_texture_webp", "EXT_texture_avif"])("loads with %s", async (extension) => {
    const split = splitGlbJsonBin(buildMinimalGlbFixture())!;
    const [texture] = split.json.textures as Record<string, unknown>[];
    texture!.extensions = { [extension]: { source: texture!.source } };
    delete texture!.source;
    split.json.extensionsUsed = [extension];
    split.json.extensionsRequired = [extension];
    const results = await importModel(encodeGlbJsonBin(split.json, split.bin), { fileName: "model.glb", existingGuids: new Set() });
    const source = results.find((result) => result.type === "Model")!.chunks!.find((chunk) => chunk.mime === "model/gltf-binary")!;
    const handle = createTestEngine();
    try {
      const container = await loadModelContainer(handle.scene, source.data, "model.glb");
      expect(container.meshes.length).toBeGreaterThan(0);
    } finally {
      handle.scene.dispose();
      handle.engine.dispose();
    }
  });
});
