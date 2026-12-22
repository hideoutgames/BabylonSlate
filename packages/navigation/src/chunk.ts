import type { NavMeshPlane } from "./types";

export const NAVMESH_CHUNK_ID = "navmesh";

export type NavmeshChunk = {
  id: string;
  kind: "navmesh";
  mime: "application/octet-stream";
  data: Uint8Array;
};

export function navmeshChunk(bytes: Uint8Array): NavmeshChunk {
  return {
    id: NAVMESH_CHUNK_ID,
    kind: "navmesh",
    mime: "application/octet-stream",
    data: bytes,
  };
}

/** What a bake's bytes hold: the plane it was baked on and Recast's export, with its tile cache for dynamic obstacles. */
export type BakedNavMesh = {
  plane: NavMeshPlane;
  /** `data` is `exportTileCache()` bytes, else `exportNavMesh()` bytes. */
  tileCache: boolean;
  data: Uint8Array;
};

/** The header every bake starts with: `HPNV`, its plane, then whether it holds a tile cache. */
const MAGIC = [0x48, 0x50, 0x4e, 0x56] as const;
const HEADER_LENGTH = MAGIC.length + 2;
const PLANES: readonly NavMeshPlane[] = ["xz", "xy"];

export function packBakedNavMesh({ plane, tileCache, data }: BakedNavMesh): Uint8Array {
  const out = new Uint8Array(HEADER_LENGTH + data.byteLength);
  out.set([...MAGIC, PLANES.indexOf(plane), tileCache ? 1 : 0]);
  out.set(data, HEADER_LENGTH);
  return out;
}

/** Reads a bake's header; `data` is a view of `bytes`. Throws on bytes that no bake wrote. */
export function readBakedNavMesh(bytes: Uint8Array): BakedNavMesh {
  const plane = PLANES[bytes[MAGIC.length] ?? -1];
  if (!plane || MAGIC.some((value, index) => bytes[index] !== value)) {
    throw new Error("The stored NavMesh cannot be read. Bake it again.");
  }
  return { plane, tileCache: bytes[MAGIC.length + 1] === 1, data: bytes.subarray(HEADER_LENGTH) };
}
