import { encodeGlbJsonBin, splitGlbJsonBin } from "../importers/glb-parse";

/** Minimal valid 1×1 PNG (red pixel). */
export const ONE_BY_ONE_PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49,
  0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x02,
  0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, 0x00, 0x00, 0x00, 0x0c, 0x49, 0x44,
  0x41, 0x54, 0x78, 0xda, 0x63, 0xf8, 0xcf, 0xc0, 0x00, 0x00, 0x03, 0x01, 0x01,
  0x00, 0xf7, 0x03, 0x41, 0x43, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44,
  0xae, 0x42, 0x60, 0x82,
]);

/** Build a minimal GLB for unit / Playwright fixtures. */
export function buildMinimalGlbFixture(options?: {
  materialName?: string;
  imageRgba?: Uint8Array;
  animationName?: string;
}): Uint8Array {
  const materialName = options?.materialName ?? "FixtureMat";
  const animationName = options?.animationName ?? "FixtureClip";
  // 2x2 opaque PNG (tiny) — or raw RGBA wrapped as a bufferView with mime png
  // Using a hand-rolled 1x1 PNG keeps the fixture self-contained.
  const png = options?.imageRgba ?? ONE_BY_ONE_PNG;
  const json = {
    asset: { version: "2.0", generator: "haptic-test" },
    buffers: [{ byteLength: png.byteLength }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: png.byteLength }],
    images: [{ mimeType: "image/png", bufferView: 0, name: "FixtureImage" }],
    textures: [{ source: 0 }],
    materials: [
      {
        name: materialName,
        pbrMetallicRoughness: {
          baseColorTexture: { index: 0 },
          metallicFactor: 0,
          roughnessFactor: 1,
        },
      },
    ],
    animations: [{ name: animationName, channels: [], samplers: [] }],
    meshes: [],
    nodes: [],
    scenes: [{ nodes: [] }],
    scene: 0,
  };
  return encodeGlbJsonBin(json, png);
}

/** What a fixture clip keys: a property of a node, or the one a KHR_animation_pointer names, with a value for each time. */
export interface FixtureTrack {
  target: string | { node: number; path: string };
  times: number[];
  values: number[][];
  interpolation?: "STEP" | "LINEAR" | "CUBICSPLINE";
}

/** `glb` with `clips` in place of its own animations, their keys written after its BIN data. */
export function withFixtureClips(glb: Uint8Array, clips: Record<string, FixtureTrack[]>): Uint8Array {
  const { json, bin } = splitGlbJsonBin(glb)!;
  const bufferViews = Array.isArray(json.bufferViews) ? [...json.bufferViews] : [];
  const accessors = Array.isArray(json.accessors) ? [...json.accessors] : [];
  const start = Math.ceil(bin.byteLength / 4) * 4;
  const keys: number[] = [];
  const write = (values: number[][], bounds = {}) => {
    bufferViews.push({ buffer: 0, byteOffset: start + keys.length * 4, byteLength: values.flat().length * 4 });
    accessors.push({ bufferView: bufferViews.length - 1, componentType: 5126, count: values.length, type: ["SCALAR", "VEC2", "VEC3", "VEC4"][values[0]!.length - 1], ...bounds });
    keys.push(...values.flat());
    return accessors.length - 1;
  };
  const animations = Object.entries(clips).map(([name, tracks]) => ({
    name,
    samplers: tracks.map(({ times, values, interpolation }) => ({
      input: write(times.map((time) => [time]), { min: [Math.min(...times)], max: [Math.max(...times)] }),
      output: write(values),
      ...(interpolation ? { interpolation } : {}),
    })),
    channels: tracks.map(({ target }, sampler) => ({
      sampler,
      target: typeof target === "string" ? { path: "pointer", extensions: { KHR_animation_pointer: { pointer: target } } } : target,
    })),
  }));
  const data = new Uint8Array(start + keys.length * 4);
  data.set(bin);
  data.set(new Uint8Array(Float32Array.from(keys).buffer), start);
  const extensionsUsed = [...new Set([...(Array.isArray(json.extensionsUsed) ? json.extensionsUsed : []), "KHR_animation_pointer", "KHR_texture_transform"])];
  return encodeGlbJsonBin({ ...json, extensionsUsed, buffers: [{ byteLength: data.byteLength }], bufferViews, accessors, animations }, data);
}
