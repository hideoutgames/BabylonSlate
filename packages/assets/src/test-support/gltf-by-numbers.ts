import { encodeGlbJsonBin } from "../importers/glb-parse";

/** One accessor's numbers: `size` values an element (16 is a matrix), floats unless `values` is an integer array. */
export interface GltfNumbers {
  values: readonly number[] | Uint8Array | Uint16Array | Uint32Array | Int8Array | Int16Array;
  size: 1 | 2 | 3 | 4 | 16;
  normalized?: boolean;
}

const TYPES = { 1: "SCALAR", 2: "VEC2", 3: "VEC3", 4: "VEC4", 16: "MAT4" } as const;

function componentType(values: ArrayBufferView): number {
  if (values instanceof Int8Array) return 5120;
  if (values instanceof Uint8Array) return 5121;
  if (values instanceof Int16Array) return 5122;
  if (values instanceof Uint16Array) return 5123;
  return values instanceof Uint32Array ? 5125 : 5126;
}

/** The accessors and buffer views that hold `accessors` one after the other, by index, and the buffer's bytes. */
export function gltfAccessors(accessors: readonly GltfNumbers[]) {
  const arrays = accessors.map(({ values }) => Array.isArray(values) ? Float32Array.from(values as number[]) : values as Exclude<GltfNumbers["values"], readonly number[]>);
  const offsets: number[] = [];
  let length = 0;
  for (const array of arrays) {
    offsets.push(length);
    length += Math.ceil(array.byteLength / 4) * 4;
  }
  const bin = new Uint8Array(length);
  for (const [index, array] of arrays.entries()) bin.set(new Uint8Array(array.buffer, array.byteOffset, array.byteLength), offsets[index]);
  return {
    bin,
    bufferViews: arrays.map((array, index) => ({ buffer: 0, byteOffset: offsets[index]!, byteLength: array.byteLength })),
    accessors: accessors.map(({ size, normalized }, index) => {
      const values = arrays[index]!;
      const bound = (pick: (...entries: number[]) => number) =>
        Array.from({ length: size }, (_, c) => pick(...Array.from(values).filter((_value, at) => at % size === c)));
      return {
        bufferView: index, componentType: componentType(values), count: values.length / size, type: TYPES[size],
        min: bound(Math.min), max: bound(Math.max), ...(normalized ? { normalized: true } : {}),
      };
    }),
  };
}

/** A GLB of `json`, whose accessor indices name `accessors`. A file with nodes and no scene gets one of all its nodes no other lists. */
export function gltfByNumbers(json: Record<string, unknown>, accessors: readonly GltfNumbers[]): Uint8Array<ArrayBuffer> {
  const { bin, ...data } = gltfAccessors(accessors);
  const nodes = (json.nodes ?? []) as Array<{ children?: number[] }>;
  const children = new Set(nodes.flatMap((node) => node.children ?? []));
  return encodeGlbJsonBin({
    asset: { version: "2.0" },
    scene: 0,
    scenes: [{ nodes: nodes.flatMap((_, index) => children.has(index) ? [] : [index]) }],
    ...data,
    buffers: [{ byteLength: bin.byteLength }],
    ...json,
  }, bin);
}
