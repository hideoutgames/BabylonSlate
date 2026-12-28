import { Constants } from "@babylonjs/core/Engines/constants";
import type { Material } from "@babylonjs/core/Materials/material";
import { RawTexture } from "@babylonjs/core/Materials/Textures/rawTexture";
import type { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import type { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Scene } from "@babylonjs/core/scene";

/** One picture of what lies through a portal, drawn for one viewer. */
export interface PortalPicture {
  readonly texture: ThinTexture;
  /** Whether it holds display-encoded colour; false for Scene Linear colour. */
  readonly gammaSpace: boolean;
  /** What was drawn of it, in its UV: min u, min v, max u, max v. */
  readonly bounds: readonly [number, number, number, number];
  /** How many of the viewer's pixels one of its texels spans, with a filtered read's reach. */
  readonly rim: number;
  /** The size the pass it is seen in draws at. */
  readonly viewWidth: number;
  readonly viewHeight: number;
  /** The viewer's view × projection, taking positions relative to `origin`: another viewer finds its place by it. */
  readonly viewProjection: Matrix;
  readonly origin: Vector3;
}

/** What a Portal surface's Material reads: written by the scene's portal owner (`portals.ts`) as it plans each frame. */
export interface PortalSurfaceBinding {
  /** The opening in the world: its centre, its half sides, and the unit normal of its front. */
  readonly center: Vector3;
  readonly halfWidth: Vector3;
  readonly halfHeight: Vector3;
  readonly normal: Vector3;
  /** The picture each viewer that drew this portal this frame sees, texel for pixel. */
  readonly pictures: Map<object, PortalPicture>;
  /** The last picture drawn for any viewer: what one that drew none (past the recursion, a Mirror) shows. */
  last: PortalPicture | null;
}

const bindings = new WeakMap<AbstractMesh, PortalSurfaceBinding>();
const fallbacks = new WeakMap<Scene, RawTexture>();

export function createPortalSurfaceBinding(): PortalSurfaceBinding {
  return {
    center: new Vector3(), halfWidth: new Vector3(1, 0, 0), halfHeight: new Vector3(0, 1, 0), normal: new Vector3(0, 0, -1),
    pictures: new Map(), last: null,
  };
}

export function bindPortalSurface(mesh: AbstractMesh, binding: PortalSurfaceBinding): void {
  bindings.set(mesh, binding);
}

export function portalSurfaceBinding(mesh: AbstractMesh | null | undefined): PortalSurfaceBinding | undefined {
  return mesh ? bindings.get(mesh) : undefined;
}

/** A Portal component's surface: a Portal Material reads its view there, and shows a stand-in on any other mesh. */
export function isPortalSurfaceMesh(mesh: AbstractMesh | null | undefined): boolean {
  return !!mesh && bindings.has(mesh);
}

const builtInMaterials = new WeakSet<Material>();

/** Marks the scene's built-in portal material: it covers its whole opening. */
export function markBuiltInPortalMaterial(material: Material): void {
  builtInMaterials.add(material);
}

export function isBuiltInPortalMaterial(material: Material): boolean {
  return builtInMaterials.has(material);
}

/** One black texel, bound where a surface has no picture. Made with the scene's first portal, disposed with the scene. */
export function portalFallbackTexture(scene: Scene): RawTexture {
  let texture = fallbacks.get(scene);
  if (texture) return texture;
  texture = RawTexture.CreateRGBATexture(new Uint8Array([0, 0, 0, 255]), 1, 1, scene, false, false, Constants.TEXTURE_NEAREST_SAMPLINGMODE);
  texture.name = "portal-fallback";
  fallbacks.set(scene, texture);
  texture.onDisposeObservable.addOnce(() => fallbacks.delete(scene));
  return texture;
}

/** The scene's fallback texel if a portal made it; never allocates (a draw may ask). */
export function existingPortalFallbackTexture(scene: Scene): RawTexture | undefined {
  return fallbacks.get(scene);
}

/** The scene's own view: the camera Play and the editor look through. */
export const SCENE_VIEWER: object = Object.freeze({ viewer: "scene" });
const viewers = new WeakMap<Scene, object>();

/** Whose view the scene is drawing: surfaces then show the pictures drawn for it. */
export function portalViewer(scene: Scene): object {
  return viewers.get(scene) ?? SCENE_VIEWER;
}

export function withPortalViewer<T>(scene: Scene, viewer: object, draw: () => T): T {
  const previous = viewers.get(scene);
  viewers.set(scene, viewer);
  try {
    return draw();
  } finally {
    if (previous) viewers.set(scene, previous);
    else viewers.delete(scene);
  }
}

/** Draws the views of the portals `camera` sees, before it draws at `width` × `height` as `viewer`, through `projection` if not its own. */
export type PortalViewDrawer = (
  viewer: object, camera: import("@babylonjs/core/Cameras/camera").Camera, width: number, height: number, projection?: Matrix,
) => void;
const drawers = new WeakMap<Scene, PortalViewDrawer>();

/** The scene's portal owner draws for other views too (Render Target Captures). Returns the release. */
export function registerPortalViewDrawer(scene: Scene, draw: PortalViewDrawer): () => void {
  drawers.set(scene, draw);
  return () => { if (drawers.get(scene) === draw) drawers.delete(scene); };
}

/** Undefined for a scene without portals. */
export function portalViewDrawer(scene: Scene): PortalViewDrawer | undefined {
  return drawers.get(scene);
}

type PortalEyes = (eye: Vector3) => readonly { x: number; y: number; z: number }[];
const eyeSources = new WeakMap<Scene, PortalEyes>();

/** The scene's portal owner answers where an eye looks from through each portal it may see. Returns the release. */
export function registerPortalEyes(scene: Scene, eyes: PortalEyes): () => void {
  eyeSources.set(scene, eyes);
  return () => { if (eyeSources.get(scene) === eyes) eyeSources.delete(scene); };
}

/** Where `eye` looks from through the scene's portals: what lies near one of them is near what it sees. */
export function portalEyes(scene: Scene, eye: Vector3): readonly { x: number; y: number; z: number }[] {
  return eyeSources.get(scene)?.(eye) ?? NO_EYES;
}
const NO_EYES: readonly { x: number; y: number; z: number }[] = [];
