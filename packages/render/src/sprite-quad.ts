import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { spriteWorldSize, WHOLE_TEXTURE_UV, type SpritePayload, type TileUv } from "@haptic/assets";
import { DEFAULT_PIXELS_PER_UNIT } from "@haptic/core";
import { markOwnerNotifiedGeometry } from "./geometry-revision";

const spriteQuads = new WeakSet<Mesh>();
export function isSpriteQuad(mesh: unknown): boolean { return mesh instanceof Mesh && spriteQuads.has(mesh); }

/**
 * The whole texture, corner by corner in the quad's vertex order (bottom-left first). V = 0 is the image's top (2D
 * textures load unflipped), so the bottom corners read V = 1.
 */
const FULL_TEXTURE_UVS = [0, 1, 1, 1, 1, 0, 0, 0];
const SPRITE_QUAD_NORMALS = [0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1];
const SPRITE_QUAD_INDICES = [0, 1, 2, 0, 2, 3];

/**
 * Populate an existing geometry-free Mesh (e.g. an ejected batched sprite root) with standard
 * XY-plane sprite quad geometry, sized and UV-mapped to the current sprite frame.
 */
export function populateSpriteQuadGeometry(
  mesh: Mesh,
  width: number,
  height: number,
  pivot: { x: number; y: number },
  uv?: TileUv | null,
): void {
  if (mesh.getTotalVertices() === 0) {
    const data = new VertexData();
    data.positions = [0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0];
    data.normals = SPRITE_QUAD_NORMALS;
    data.uvs = FULL_TEXTURE_UVS;
    data.indices = SPRITE_QUAD_INDICES;
    data.applyToMesh(mesh, true);
  }
  spriteQuads.add(mesh);
  markOwnerNotifiedGeometry(mesh);
  setSpriteQuadSize(mesh, width, height, pivot);
  setSpriteQuadUvs(mesh, uv);
}

/**
 * XY-plane quad showing a whole texture (not BABYLON.Sprite). Sized from the
 * image's pixels / pixelsPerUnit and offset so the pivot sits at the mesh
 * origin, the same origin its collision shapes use (`spriteCollision2DFrame`).
 */
export function createSpriteQuad(
  scene: Scene,
  name: string,
  sprite: Pick<SpritePayload, "pivot" | "width" | "height">,
  pixelsPerUnit = DEFAULT_PIXELS_PER_UNIT,
): Mesh {
  const { width, height } = spriteWorldSize({ pixelsPerUnit, width: sprite.width, height: sprite.height });
  const mesh = MeshBuilder.CreatePlane(name, { width, height, updatable: true }, scene);
  spriteQuads.add(mesh);
  // Resizes rewrite positions through notified updates only.
  markOwnerNotifiedGeometry(mesh);
  setSpriteQuadSize(mesh, width, height, sprite.pivot);
  mesh.setVerticesData(VertexBuffer.UVKind, FULL_TEXTURE_UVS, false);
  return mesh;
}

interface SpriteQuadState {
  positions: Float32Array;
  uvs: Float32Array;
  hasUv: boolean;
  /** The frame's region as given (`setSpriteQuadUvs`), before the component's flips. */
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  width?: number;
  height?: number;
  /** The frame's pivot as given (`setSpriteQuadSize`), before the component's flips. */
  pivotX?: number;
  pivotY?: number;
  /** The Sprite component's Flip X / Flip Y (`setSpriteQuadFlip`), applied over every frame. */
  flipX: boolean;
  flipY: boolean;
  /** The flips the written positions and UVs carry. */
  writtenFlipX?: boolean;
  writtenFlipY?: boolean;
  uvFlipX: boolean;
  uvFlipY: boolean;
}

const appliedQuads = new WeakMap<Mesh, SpriteQuadState>();
function quadState(mesh: Mesh): SpriteQuadState {
  let state = appliedQuads.get(mesh);
  if (!state) {
    state = {
      positions: new Float32Array(12),
      uvs: new Float32Array(FULL_TEXTURE_UVS),
      hasUv: false,
      u0: 0,
      v0: WHOLE_TEXTURE_UV.v0,
      u1: 1,
      v1: WHOLE_TEXTURE_UV.v1,
      flipX: false,
      flipY: false,
      uvFlipX: false,
      uvFlipY: false,
    };
    appliedQuads.set(mesh, state);
  }
  return state;
}

/**
 * Resize the quad; the normalized `pivot` (v grows downward) lands on the mesh origin. A flipped quad
 * (`setSpriteQuadFlip`) mirrors the pivot, so the image mirrors about the point that stays on the origin.
 */
export function setSpriteQuadSize(mesh: Mesh, width: number, height: number, pivot: { x: number; y: number }): void {
  const state = quadState(mesh);
  width = Math.max(0, width); height = Math.max(0, height);
  if (state.width === width && state.height === height && state.pivotX === pivot.x && state.pivotY === pivot.y &&
    state.writtenFlipX === state.flipX && state.writtenFlipY === state.flipY) return;
  const pivotX = state.flipX ? 1 - pivot.x : pivot.x;
  const pivotY = state.flipY ? 1 - pivot.y : pivot.y;
  const left = -pivotX * width; const right = left + width;
  const top = pivotY * height; const bottom = top - height;
  const pos = state.positions;
  pos[0] = left; pos[1] = bottom; pos[2] = 0;
  pos[3] = right; pos[4] = bottom; pos[5] = 0;
  pos[6] = right; pos[7] = top; pos[8] = 0;
  pos[9] = left; pos[10] = top; pos[11] = 0;
  if (!mesh.getVertexBuffer(VertexBuffer.PositionKind)?.isUpdatable()) mesh.markVerticesDataAsUpdatable(VertexBuffer.PositionKind, true);
  mesh.updateVerticesData(VertexBuffer.PositionKind, pos, true, false);
  // updateVerticesData rebuilds the bounds without the world matrix, which an
  // unchanged (or frozen) transform never recomputes: refresh them against it.
  mesh.refreshBoundingInfo();
  state.width = width; state.height = height; state.pivotX = pivot.x; state.pivotY = pivot.y;
  state.writtenFlipX = state.flipX; state.writtenFlipY = state.flipY;
}

/**
 * Show one region of the texture (a sheet cell, `TileUv`: V = 0 at the image's top), or the whole texture when `uv` is
 * absent; a flipped quad (`setSpriteQuadFlip`) shows it mirrored.
 */
export function setSpriteQuadUvs(mesh: Mesh, uv?: TileUv | null): void {
  const state = quadState(mesh);
  const flipped = state.flipX || state.flipY;
  if (!uv && !flipped) {
    if (!state.hasUv) return;
    state.uvs.set(FULL_TEXTURE_UVS);
    state.hasUv = false;
    state.uvFlipX = state.uvFlipY = false;
    ({ u0: state.u0, v0: state.v0, u1: state.u1, v1: state.v1 } = WHOLE_TEXTURE_UV);
  } else {
    const { u0, v0, u1, v1 } = uv ?? WHOLE_TEXTURE_UV;
    if (state.hasUv && state.u0 === u0 && state.v0 === v0 && state.u1 === u1 && state.v1 === v1 &&
      state.uvFlipX === state.flipX && state.uvFlipY === state.flipY) return;
    // Flip X swaps the region's left and right edges, Flip Y its V edges.
    const ua = state.flipX ? u1 : u0, ub = state.flipX ? u0 : u1;
    const va = state.flipY ? v1 : v0, vb = state.flipY ? v0 : v1;
    const uvs = state.uvs;
    uvs[0] = ua; uvs[1] = va; uvs[2] = ub; uvs[3] = va;
    uvs[4] = ub; uvs[5] = vb; uvs[6] = ua; uvs[7] = vb;
    state.hasUv = true;
    state.uvFlipX = state.flipX; state.uvFlipY = state.flipY;
    state.u0 = u0; state.v0 = v0; state.u1 = u1; state.v1 = v1;
  }
  if (!mesh.getVertexBuffer(VertexBuffer.UVKind)?.isUpdatable()) mesh.markVerticesDataAsUpdatable(VertexBuffer.UVKind, true);
  mesh.updateVerticesData(VertexBuffer.UVKind, state.uvs, false, false);
}

/**
 * The Sprite component's Flip X / Flip Y on a standalone quad: every frame set from now on mirrors about its pivot (as
 * an Animation Graph's Flip Frame does, which it combines with), and the frame showing now is written again mirrored.
 * Size, pivot point on the origin and the actor's collider are unchanged.
 */
export function setSpriteQuadFlip(mesh: Mesh, flipX: boolean, flipY: boolean): void {
  const state = quadState(mesh);
  if (state.flipX === flipX && state.flipY === flipY) return;
  state.flipX = flipX;
  state.flipY = flipY;
  // A root with no geometry yet (a batched sprite being ejected) takes the flips when it is populated.
  if (mesh.getTotalVertices() === 0) return;
  if (state.width !== undefined && state.height !== undefined) {
    setSpriteQuadSize(mesh, state.width, state.height, { x: state.pivotX ?? 0.5, y: state.pivotY ?? 0.5 });
  }
  setSpriteQuadUvs(mesh, state.hasUv ? { u0: state.u0, v0: state.v0, u1: state.u1, v1: state.v1 } : null);
}

/** The flips `setSpriteQuadFlip` gave a standalone quad. */
export function spriteQuadFlip(mesh: Mesh): { flipX: boolean; flipY: boolean } {
  const state = appliedQuads.get(mesh);
  return { flipX: state?.flipX ?? false, flipY: state?.flipY ?? false };
}
