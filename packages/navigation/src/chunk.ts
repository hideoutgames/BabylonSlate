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

/**
 * The header every bake starts with: `HPNV`, its plane, whether it holds a tile cache, and how many bytes follow
 * (little-endian), since Recast reads past the end of an export that was cut short.
 */
const MAGIC = [0x48, 0x50, 0x4e, 0x56] as const;
const LENGTH_OFFSET = MAGIC.length + 2;
const HEADER_LENGTH = LENGTH_OFFSET + 4;
const PLANES: readonly NavMeshPlane[] = ["xz", "xy"];

export function packBakedNavMesh({ plane, tileCache, data }: BakedNavMesh): Uint8Array {
  const out = new Uint8Array(HEADER_LENGTH + data.byteLength);
  out.set([...MAGIC, PLANES.indexOf(plane), tileCache ? 1 : 0]);
  new DataView(out.buffer).setUint32(LENGTH_OFFSET, data.byteLength, true);
  out.set(data, HEADER_LENGTH);
  return out;
}

/** Reads a bake's header; `data` is a view of `bytes`. Throws on bytes that no bake wrote, or not all of them. */
export function readBakedNavMesh(bytes: Uint8Array): BakedNavMesh {
  const plane = PLANES[bytes[MAGIC.length] ?? -1];
  if (!plane || bytes.byteLength < HEADER_LENGTH || MAGIC.some((value, index) => bytes[index] !== value) ||
    new DataView(bytes.buffer, bytes.byteOffset).getUint32(LENGTH_OFFSET, true) !== bytes.byteLength - HEADER_LENGTH) {
    throw new Error("The baked NavMesh cannot be read. Bake it again.");
  }
  return { plane, tileCache: bytes[MAGIC.length + 1] === 1, data: bytes.subarray(HEADER_LENGTH) };
}

/** What Play and the export say about a Scene whose bake `readBakedNavMesh` refuses: which one, and what to do. */
export function unreadableNavMeshMessage(
  sceneName: string,
  actors: ReadonlyArray<{ components: ReadonlyArray<{ classId: string }> }> = [],
): string {
  const hasNavMesh = actors.some((actor) => actor.components.some((component) => component.classId === "NavMeshComponent"));
  return `The baked NavMesh of "${sceneName}" cannot be read, so nothing finds a path there. ` +
    `${hasNavMesh ? "Select its NavMesh" : "Place a NavMesh"} and choose Bake NavMesh, then save the scene.`;
}

/** Whether `bytes` are a whole bake Play can import (`readBakedNavMesh`). */
export function isBakedNavMesh(bytes: Uint8Array): boolean {
  try {
    readBakedNavMesh(bytes);
    return true;
  } catch {
    return false;
  }
}
