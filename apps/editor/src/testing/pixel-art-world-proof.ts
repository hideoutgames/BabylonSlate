/**
 * Pixel Art fixed to the world (`PixelArtSettings.style`) beside the style fixed to the screen: what changes in a moving
 * picture beyond its motion. Test build only.
 */
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { Bone } from "@babylonjs/core/Bones/bone";
import { Skeleton } from "@babylonjs/core/Bones/skeleton";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { pixelArtGrid } from "@haptic/core";
import { setUnlitMaterial } from "@haptic/render/editor-proofs";
import { NEAR, stage, type Stage } from "./pixel-art-shimmer-proof";

export type WorldStyle = "screen" | "world";
export type WorldMotion = "pan" | "dolly" | "orbit" | "walk";
export interface WorldRequest { style: WorldStyle; samples?: number; outlines?: boolean }

interface Actor { root: TransformNode; legs: Bone[] }
interface Shot { held: Stage; actor: Actor }

const ROWS = 240, SAMPLES = 4;

/** A skinned character in one mesh, 1.85 m tall: a body, a head, and two legs that follow a bone each. */
function character(held: Stage): Actor {
  const { scene } = held, root = new TransformNode("actor", scene), skeleton = new Skeleton("actor", "actor", scene);
  const hips = new Bone("hips", skeleton, null, Matrix.Identity());
  const legs = [-12, 12].map((x) => new Bone(`leg ${x}`, skeleton, hips, Matrix.Translation(x, 82, 0)));
  const part = (mesh: Mesh, x: number, y: number, bone: number) => {
    mesh.position.set(x, y, 0);
    mesh.bakeCurrentTransformIntoVertices();
    const count = mesh.getTotalVertices();
    mesh.setVerticesData(VertexBuffer.MatricesIndicesKind, Array.from({ length: count * 4 }, (_, at) => at % 4 ? 0 : bone));
    mesh.setVerticesData(VertexBuffer.MatricesWeightsKind, Array.from({ length: count * 4 }, (_, at) => at % 4 ? 0 : 1));
    return mesh;
  };
  const mesh = Mesh.MergeMeshes([
    part(MeshBuilder.CreateCapsule("body", { radius: 22, height: 80 }, scene), 0, 115, 0),
    part(MeshBuilder.CreateSphere("head", { diameter: 30, segments: 12 }, scene), 0, 170, 0),
    part(MeshBuilder.CreateBox("left", { width: 14, height: 80, depth: 14 }, scene), -12, 42, 1),
    part(MeshBuilder.CreateBox("right", { width: 14, height: 80, depth: 14 }, scene), 12, 42, 2),
  ], true)!;
  mesh.name = "walker";
  mesh.skeleton = skeleton;
  mesh.numBoneInfluencers = 1;
  mesh.material = scene.getMeshByName("ball")!.material;
  mesh.parent = root;
  root.setEnabled(false);
  return { root, legs };
}

async function open(width: number, height: number, request: WorldRequest): Promise<Shot> {
  const held = await stage(width, height, "nearest"), { scene } = held;
  const shot: Shot = { held, actor: character(held) };
  // Something far off against the sky, 60 m from the camera.
  const tower = MeshBuilder.CreateBox("tower", { width: 260, height: 900, depth: 260 }, scene);
  tower.position.set(420, 450, 5400);
  tower.rotation.z = 0.12;
  tower.material = scene.getMeshByName("post 0")!.material;
  held.look("final", { samples: request.samples ?? SAMPLES, height: ROWS, pixelArt: { style: request.style, outlinesEnabled: request.outlines === true, outlineColor: [0.08, 0.06, 0.1], outlineWidth: 1 } });
  return shot;
}

/** Second `time` of a move. */
function move(shot: Shot, motion: WorldMotion, time: number): void {
  const { camera } = shot.held, { root, legs } = shot.actor;
  root.setEnabled(motion === "walk");
  camera.position.copyFrom(NEAR.position);
  const ahead = NEAR.target.subtract(NEAR.position);
  if (motion === "pan") { camera.position.x += -120 + 40 * time; camera.setTarget(camera.position.add(ahead)); }
  else if (motion === "dolly") { camera.position.addInPlace(ahead.normalizeToNew().scale(-150 + 80 * time)); camera.setTarget(camera.position.add(ahead)); }
  else if (motion === "orbit") {
    const pivot = new Vector3(0, 100, 300), angle = (-12 + 4 * time) * Math.PI / 180, offset = NEAR.position.subtract(pivot);
    camera.position.set(pivot.x + offset.x * Math.cos(angle) - offset.z * Math.sin(angle), NEAR.position.y, pivot.z + offset.x * Math.sin(angle) + offset.z * Math.cos(angle));
    camera.setTarget(pivot);
  } else {
    // Walks at 1.5 m a second past the ball, turning gently, the camera 3.5 m behind.
    const turn = Math.sin(time * 0.9) * 0.35;
    root.position.set(-190 + 60 * Math.sin(time * 0.6), 0, -420 + 150 * time);
    root.rotation.y = turn;
    for (const [index, leg] of legs.entries()) leg.setRotationQuaternion(Quaternion.RotationAxis(new Vector3(1, 0, 0), Math.sin(time * 7 + index * Math.PI) * 0.45));
    const yaw = turn * 0.5;
    camera.position.set(root.position.x - Math.sin(yaw) * 350, 190, root.position.z - Math.cos(yaw) * 350);
    camera.setTarget(root.position.add(new Vector3(0, 120, 0)));
  }
}

function read(held: Stage): Uint8Array {
  const gl = (held.engine as unknown as { _gl: WebGL2RenderingContext })._gl, { width, height } = held.canvas;
  const pixels = new Uint8Array(width * height * 4);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  return pixels;
}

const alike = (now: Uint8Array, last: Uint8Array, a: number, b: number) =>
  Math.abs(now[a]! - last[b]!) <= 12 && Math.abs(now[a + 1]! - last[b + 1]!) <= 12 && Math.abs(now[a + 2]! - last[b + 2]!) <= 12;

/**
 * How much of a moving picture changes beyond its motion.
 * - `beyondMotion`: the picture is cut into tiles of 8 x 8 game pixels. Each is laid over the last picture at the whole
 *   shift of screen pixels (up to `reach` each way) that fits it best, which takes away its motion; the game pixels whose
 *   color (within 12 of 255 a channel) is not there, nor one screen pixel beside it, are counted, a thousand pixel frames.
 * - `edges`: of one object alone (`mark`), drawn in a color nothing else has: its shape is laid over its last shape at
 *   the shift that fits best, and the area that is in one and more than one screen pixel from the other is counted, in
 *   game pixels, a hundred game pixels of its edge a frame.
 * - `travel`: how unevenly that object moves: the root mean square of the change of its middle's speed from frame to
 *   frame, in game pixels. The camera moves evenly, so an object that goes where it should has none.
 */
export async function runWorldMotion(request: WorldRequest & { motion: WorldMotion; frames: number; start?: number; marks?: string[]; orthographic?: boolean; speed?: number; width?: number; height?: number }) {
  const width = request.width ?? 1920, height = request.height ?? 1440, shot = await open(width, height, request);
  try {
    if (request.orthographic) shot.held.orthographic();
    const pixel = pixelArtGrid({ width, height }, ROWS, SAMPLES).pixel, reach = request.motion === "walk" ? 24 : 8, start = request.start ?? 2;
    const time = (step: number) => start + step * (request.speed ?? 1) / 60;
    const settle = async () => { for (let step = -8; step <= 0; step++) { move(shot, request.motion, time(step)); await shot.held.draw(); } };
    await settle();
    const across = Math.floor(width / pixel), down = Math.floor(height / pixel);
    let last = read(shot.held), beyond = 0, counted = 0;
    const tile = 8;
    for (let step = 1; step <= request.frames; step++) {
      move(shot, request.motion, time(step));
      await shot.held.draw();
      const now = read(shot.held);
      for (let row = 2; row + tile <= down - 2; row += tile) for (let column = 2; column + tile <= across - 2; column += tile) {
        let least = tile * tile;
        for (let ring = 0; ring <= reach && least > 0; ring++) for (let sy = -ring; sy <= ring && least > 0; sy++) for (let sx = -ring; sx <= ring; sx += Math.abs(sy) === ring ? 1 : Math.max(1, 2 * ring)) {
          let differ = 0;
          for (let y = 0; y < tile && differ < least; y++) for (let x = 0; x < tile; x++) {
            const px = (column + x) * pixel + (pixel >> 1), py = (row + y) * pixel + (pixel >> 1), qx = px + sx, qy = py + sy;
            if (qx < 1 || qy < 1 || qx >= width - 1 || qy >= height - 1) { differ++; continue; }
            const a = (py * width + px) * 4;
            if (alike(now, last, a, (qy * width + qx) * 4)) continue;
            let near = false;
            for (let by = -1; by <= 1 && !near; by++) for (let bx = -1; bx <= 1 && !near; bx++) near = alike(now, last, a, ((qy + by) * width + qx + bx) * 4);
            if (!near) differ++;
          }
          least = Math.min(least, differ);
        }
        beyond += least;
        counted += tile * tile;
      }
      last = now;
    }
    const edges: Record<string, number> = {}, travel: Record<string, number> = {};
    for (const mark of request.marks ?? []) {
      const mesh = shot.held.scene.getMeshByName(mark)!, own = mesh.material;
      setUnlitMaterial(mesh, { textured: false, backFaceCulling: false, fog: false, role: "world" }, { texture: null, color: [1, 0, 1], alpha: 1, cutoff: 0, blend: false, textureAlpha: false, twoSided: true });
      await settle();
      // Every screen pixel, so a square that slides counts whole.
      const shape = () => {
        const pixels = read(shot.held), mask = new Uint8Array(width * height), wide = new Uint8Array(width * height);
        let sumX = 0, sumY = 0, area = 0;
        let left = width, right = 0, low = height, high = 0;
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const at = (y * width + x) * 4;
          if (pixels[at]! > 200 && pixels[at + 1]! < 60 && pixels[at + 2]! > 200) { mask[y * width + x] = 1; sumX += x; sumY += y; area++; left = Math.min(left, x); right = Math.max(right, x); low = Math.min(low, y); high = Math.max(high, y); }
        }
        for (let y = Math.max(1, low); y <= Math.min(height - 2, high); y++) for (let x = Math.max(1, left); x <= Math.min(width - 2, right); x++)
          if (mask[y * width + x]) for (let by = -1; by <= 1; by++) for (let bx = -1; bx <= 1; bx++) wide[(y + by) * width + x + bx] = 1;
        return { mask, wide, left, right, low, high, middle: [sumX / area / pixel, sumY / area / pixel] as const };
      };
      let before = shape(), changed = 0, rim = 0;
      const middles = [before.middle];
      for (let step = 1; step <= request.frames; step++) {
        move(shot, request.motion, time(step));
        await shot.held.draw();
        const now = shape();
        let least = Infinity;
        for (let sy = -reach; sy <= reach; sy++) for (let sx = -reach; sx <= reach; sx++) {
          let differ = 0;
          for (let y = Math.max(reach, now.low - reach - 1); y <= Math.min(height - reach - 1, now.high + reach + 1) && differ < least; y++)
            for (let x = Math.max(reach, now.left - reach - 1); x <= Math.min(width - reach - 1, now.right + reach + 1); x++)
            {
              const here = y * width + x, there = (y + sy) * width + x + sx;
              if ((now.mask[here] && !before.wide[there]) || (before.mask[there] && !now.wide[here])) differ++;
            }
          least = Math.min(least, differ);
        }
        for (let y = Math.max(1, now.low); y <= Math.min(height - 2, now.high); y++) for (let x = Math.max(1, now.left); x <= Math.min(width - 2, now.right); x++) {
          const at = y * width + x;
          if (now.mask[at] && !(now.mask[at - 1] && now.mask[at + 1] && now.mask[at - width] && now.mask[at + width])) rim++;
        }
        changed += least / (pixel * pixel);
        before = now;
        middles.push(now.middle);
      }
      let uneven = 0;
      for (let at = 2; at < middles.length; at++) for (const axis of [0, 1] as const) uneven += (middles[at]![axis] - 2 * middles[at - 1]![axis] + middles[at - 2]![axis]) ** 2;
      travel[mark] = Math.sqrt(uneven / (middles.length - 2));
      edges[mark] = changed / (rim / pixel) * 100;
      mesh.material = own;
    }
    const glError = (shot.held.engine as unknown as { _gl: WebGL2RenderingContext })._gl.getError();
    return { ...request, glError, beyondMotion: beyond / counted * 1000, edges, travel };
  } finally {
    await shot.held.dispose();
  }
}

/** After a move, the frame from which an unchanged view repeats its picture exactly, and whether every later one does. */
export async function runWorldRest() {
  const shot = await open(640, 480, { style: "world" });
  try {
    for (let step = 0; step < 12; step++) { move(shot, "pan", 2 + step / 60); await shot.held.draw(); }
    const pictures: Uint8Array[] = [];
    for (let frame = 0; frame < 16; frame++) { await shot.held.draw(); pictures.push(read(shot.held)); }
    const last = pictures.at(-1)!, same = (picture: Uint8Array) => picture.every((value, index) => value === last[index]);
    const settledAfter = pictures.findIndex(same) + 1;
    // Of each frame, the screen pixels that differ from the frame before.
    const changed = pictures.slice(1).map((picture, index) => {
      let count = 0;
      for (let at = 0; at < picture.length; at += 4) if (picture[at] !== pictures[index]![at] || picture[at + 1] !== pictures[index]![at + 1] || picture[at + 2] !== pictures[index]![at + 2]) count++;
      return count;
    });
    // How many game pixels show an object with a grid of its own, of all.
    const reader = shot.held.engine as unknown as {
      getLoadedTexturesCache(): Array<{ label?: string; width: number; height: number }>;
      _readTexturePixels(texture: object, width: number, height: number): Promise<ArrayBufferView>;
    };
    const objects = reader.getLoadedTexturesCache().find((texture) => texture.label === "Pixel Art Objects")!;
    const records = (await reader._readTexturePixels(objects, objects.width, objects.height)) as unknown as ArrayLike<number>;
    let owned = 0;
    for (let at = 3; at < records.length; at += 4) if (records[at]! >= 0) owned++;
    return { owned, pixels: objects.width * objects.height, settledAfter, repeats: pictures.slice(settledAfter - 1).every(same), changed };
  } finally {
    await shot.held.dispose();
  }
}
