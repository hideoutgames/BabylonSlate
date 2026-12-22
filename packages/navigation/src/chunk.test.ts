import { describe, expect, it } from "vitest";
import {
  NAVMESH_CHUNK_ID,
  navmeshChunk,
  packBakedNavMesh,
  readBakedNavMesh,
} from "./chunk";

describe("navmesh scene chunk", () => {
  it("wraps bake bytes as a navmesh extra chunk", () => {
    const data = new Uint8Array([1, 2, 3]);
    expect(navmeshChunk(data)).toEqual({
      id: NAVMESH_CHUNK_ID,
      kind: "navmesh",
      mime: "application/octet-stream",
      data,
    });
  });
});

describe("a bake's bytes", () => {
  it.each([
    ["xz", false], ["xz", true], ["xy", false], ["xy", true],
  ] as const)("carry the plane %s and tile cache %s beside Recast's export", (plane, tileCache) => {
    const data = new Uint8Array([7, 8, 9]);
    const read = readBakedNavMesh(packBakedNavMesh({ plane, tileCache, data }));
    expect({ ...read, data: [...read.data] }).toEqual({ plane, tileCache, data: [7, 8, 9] });
  });

  it("are refused when they were cut short or something follows them", () => {
    const baked = packBakedNavMesh({ plane: "xz", tileCache: true, data: Uint8Array.from({ length: 300 }, (_, index) => index) });
    for (const length of [baked.byteLength - 1, 150, 12, 5]) expect(() => readBakedNavMesh(baked.subarray(0, length))).toThrow("cannot be read");
    expect(() => readBakedNavMesh(new Uint8Array([...baked, 0]))).toThrow("cannot be read");
    // A copy that starts elsewhere in its buffer reads the same.
    const shifted = new Uint8Array([9, 9, 9, ...baked]).subarray(3);
    expect(readBakedNavMesh(shifted).data).toEqual(readBakedNavMesh(baked).data);
  });

  it("are refused, asking for a new bake, when no bake wrote them", () => {
    const baked = packBakedNavMesh({ plane: "xy", tileCache: false, data: new Uint8Array([1]) });
    const unknownPlane = new Uint8Array(baked);
    unknownPlane[4] = 9;
    // Nothing, a cut-off header, Recast's bare export, and a plane this format does not have.
    for (const bytes of [new Uint8Array(), baked.subarray(0, 4), new Uint8Array(64).fill(1), unknownPlane]) {
      expect(() => readBakedNavMesh(bytes)).toThrow("cannot be read");
    }
  });
});
