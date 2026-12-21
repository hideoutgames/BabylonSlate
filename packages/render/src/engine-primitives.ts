import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import { CreateBox } from "@babylonjs/core/Meshes/Builders/boxBuilder";
import { CreateCylinder } from "@babylonjs/core/Meshes/Builders/cylinderBuilder";
import { CreateGround } from "@babylonjs/core/Meshes/Builders/groundBuilder";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import { CreateSphere } from "@babylonjs/core/Meshes/Builders/sphereBuilder";
import type { VertexData } from "@babylonjs/core/Meshes/mesh.vertexData";
import type { Scene } from "@babylonjs/core/scene";

/**
 * The engine's UV convention, as glTF's, imported models' and Unreal's: V = 0 at the top of every surface the engine
 * makes, so an image a Material samples with plain UVs (Material textures load unflipped) is upright and unmirrored.
 * Upright means U grows right and V grows down on screen, on a surface seen from outside, front-on and upright; on a
 * horizontal surface seen from above with +Z (north, away from the default camera) up, and from below with -Z up.
 *
 * Babylon's builders each lay their UVs their own way (its plane and ground put V = 0 at the bottom, its sphere and
 * cylinder side run U leftward as seen from outside, its box turns some faces a quarter), so every engine surface a
 * Material can draw is built through these functions, which set the UVs once, at creation.
 */

type Uvs = Float32Array | number[];

/** V turned over: for vertex data whose only difference from the convention is a bottom origin. */
function turnVOver(uvs: Uvs): void {
  for (let index = 1; index < uvs.length; index += 2) uvs[index] = 1 - uvs[index]!;
}

/** `data`'s V turned over, in place: for vertex data a bottom-origin Babylon builder made (plane, disc). */
export function topLeftVertexData<T extends VertexData>(data: T): T {
  if (data.uvs) turnVOver(data.uvs);
  return data;
}

function rewriteUvs(mesh: Mesh, updatable: boolean | undefined, rewrite: (uvs: Float32Array, positions: Float32Array, normals: Float32Array) => void): Mesh {
  const uvs = mesh.getVerticesData(VertexBuffer.UVKind, false, true);
  const positions = mesh.getVerticesData(VertexBuffer.PositionKind, false, true);
  const normals = mesh.getVerticesData(VertexBuffer.NormalKind, false, true);
  if (!uvs || !positions || !normals) return mesh;
  const copy = Float32Array.from(uvs);
  rewrite(copy, Float32Array.from(positions), Float32Array.from(normals));
  mesh.setVerticesData(VertexBuffer.UVKind, copy, updatable === true);
  return mesh;
}

type Axis = readonly [number, number, number];
const dot = (a: Axis, x: number, y: number, z: number) => a[0] * x + a[1] * y + a[2] * z;

/**
 * A box's UVs from its geometry: each face maps its own right (U) and down (V) as seen from outside, so every face
 * shows the image whole, upright and unmirrored. Sides read with +Y up, the top with +Z up, the bottom with -Z up.
 * `extent` is the box's full size along X, Y and Z.
 */
export function topLeftBoxUvs(positions: ArrayLike<number>, normals: ArrayLike<number>, extent: Axis, uvs: Uvs): void {
  for (let vertex = 0; vertex * 3 < positions.length; vertex += 1) {
    const [nx, ny, nz] = [normals[vertex * 3]!, normals[vertex * 3 + 1]!, normals[vertex * 3 + 2]!];
    const [x, y, z] = [positions[vertex * 3]! / extent[0], positions[vertex * 3 + 1]! / extent[1], positions[vertex * 3 + 2]! / extent[2]];
    let right: Axis;
    let up: Axis;
    if (Math.abs(ny) > 0.5) {
      // From above (+Z up) or below (-Z up), +X is to the right either way.
      right = [1, 0, 0];
      up = ny > 0 ? [0, 0, 1] : [0, 0, -1];
    } else {
      // Seen from outside along -normal with +Y up, right is up × forward in Babylon's left-handed frame.
      up = [0, 1, 0];
      right = Math.abs(nx) > 0.5 ? [0, 0, nx > 0 ? 1 : -1] : [nz > 0 ? -1 : 1, 0, 0];
    }
    uvs[vertex * 2] = dot(right, x, y, z) + 0.5;
    uvs[vertex * 2 + 1] = 0.5 - dot(up, x, y, z);
  }
}

type PlaneOptions = Parameters<typeof CreatePlane>[1];
type BoxOptions = Parameters<typeof CreateBox>[1];
type CylinderOptions = Parameters<typeof CreateCylinder>[1];
type GroundOptions = Parameters<typeof CreateGround>[1];
type SphereOptions = Parameters<typeof CreateSphere>[1];

/** A plane in XY facing -Z, V = 0 along its top (+Y) edge and U = 0 along its left (-X) edge seen from the front. */
export function createEnginePlane(name: string, options: PlaneOptions = {}, scene?: Scene | null): Mesh {
  return rewriteUvs(CreatePlane(name, options, scene), options.updatable, turnVOver);
}

/** A box whose six faces each show the whole image upright and unmirrored from outside (`topLeftBoxUvs`). */
export function createEngineBox(name: string, options: BoxOptions = {}, scene?: Scene | null): Mesh {
  const size = options.size ?? 1;
  const extent: Axis = [options.width ?? size, options.height ?? size, options.depth ?? size];
  return rewriteUvs(CreateBox(name, options, scene), options.updatable, (uvs, positions, normals) => topLeftBoxUvs(positions, normals, extent, uvs));
}

/**
 * A cylinder or cone. Babylon runs its side's U leftward from outside with V = 0 at the bottom (the image turned a
 * half turn), and its top cap's V toward +Z: the side is turned back a half turn and the top cap's V turned over. The
 * bottom cap, seen from below with -Z up, already reads upright.
 */
export function createEngineCylinder(name: string, options: CylinderOptions = {}, scene?: Scene | null): Mesh {
  return rewriteUvs(CreateCylinder(name, options, scene), options.updatable, (uvs, _positions, normals) => {
    for (let vertex = 0; vertex * 2 < uvs.length; vertex += 1) {
      const cap = normals[vertex * 3] === 0 && normals[vertex * 3 + 2] === 0;
      const top = cap && normals[vertex * 3 + 1]! > 0;
      if (!cap) uvs[vertex * 2] = 1 - uvs[vertex * 2]!;
      if (!cap || top) uvs[vertex * 2 + 1] = 1 - uvs[vertex * 2 + 1]!;
    }
  });
}

/** A sphere: Babylon's has V = 0 at the top pole but runs U leftward from outside, so U is turned over. */
export function createEngineSphere(name: string, options: SphereOptions = {}, scene?: Scene | null): Mesh {
  return rewriteUvs(CreateSphere(name, options, scene), options.updatable, (uvs) => {
    for (let index = 0; index < uvs.length; index += 2) uvs[index] = 1 - uvs[index]!;
  });
}

/** A ground in XZ facing +Y, V = 0 along its north (+Z) edge and U = 0 along its west (-X) edge. */
export function createEngineGround(name: string, options: GroundOptions = {}, scene?: Scene): Mesh {
  return rewriteUvs(CreateGround(name, options, scene), options.updatable, turnVOver);
}
