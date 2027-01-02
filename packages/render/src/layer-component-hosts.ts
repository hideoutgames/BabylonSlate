import type { Plane } from "@babylonjs/core/Maths/math.plane";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { CreatePlane } from "@babylonjs/core/Meshes/Builders/planeBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { bitmapGlyphRasterScale } from "./text2d-bitmap";
import {
  layerComponentCanvasToLayer,
  layerComponentQuad,
  layerComponentRayHit,
  layerComponentScreenPoint,
  layerComponentTargetSize,
  layerComponentViewDistance,
  sceneLayerCanvasToLayer,
  LAYER_COMPONENT_MASK_CUTOFF,
  type CameraView,
  type CursorRay,
  type LayerCameraState,
  type LayerComponentHost,
  type LayerComponentPose,
  type LayerComponentQuadHit,
  type SceneLayerRect,
} from "@haptic/core";
import { beginManagedRenderAllocation, type ManagedRenderLease } from "./managed-render-resources";
import { ownedUnlitMaterial, setUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";
import { RENDERING_GROUP } from "./sorting";

/**
 * A World Layer Component's target: the hosted layer's colour (premultiplied, with mipmaps for the quad seen from
 * afar) and the depth texture its 3D content tests against, reserved in the managed ledger.
 */
export type LayerHostTarget = {
  texture: RenderTargetTexture;
  width: number;
  height: number;
  lease: ManagedRenderLease;
};

/** Colour with its mip chain, and a 32-bit depth texture. */
export function layerHostTargetBytes(width: number, height: number): number {
  return Math.ceil(width * height * 4 * (4 / 3)) + width * height * 4;
}

/**
 * The target a World component's hosted layer draws into, at Draw Size (scaled down only past the side and area
 * limits); null when the managed ledger has no room. It stays out of the layer Scene's texture list, so creating it
 * re-probes nothing.
 */
export function createLayerHostTarget(scene: Scene, name: string, drawSize: readonly [number, number]): LayerHostTarget | null {
  const engine = scene.getEngine();
  // As many texels per design pixel as Scene Layers draw on screen (and bitmap glyphs rasterize at).
  const { width, height } = layerComponentTargetSize(drawSize, engine.getCaps().maxTextureSize, bitmapGlyphRasterScale());
  const lease = beginManagedRenderAllocation(engine, layerHostTargetBytes(width, height));
  if (!lease) return null;
  const blocked = scene._blockEntityCollection;
  scene._blockEntityCollection = true;
  let texture: RenderTargetTexture;
  try {
    const depthTexture = engine.getCaps().depthTextureExtension;
    texture = new RenderTargetTexture(name, { width, height }, scene, {
      generateMipMaps: true, generateDepthBuffer: !depthTexture, samplingMode: Texture.TRILINEAR_SAMPLINGMODE,
    });
    if (depthTexture) texture.createDepthStencilTexture(0, false, false, 1, Constants.TEXTUREFORMAT_DEPTH24);
  } catch (error) {
    lease.release();
    throw error;
  } finally {
    scene._blockEntityCollection = blocked;
  }
  texture.hasAlpha = true;
  texture.anisotropicFilteringLevel = 8;
  texture.wrapU = Texture.CLAMP_ADDRESSMODE;
  texture.wrapV = Texture.CLAMP_ADDRESSMODE;
  lease.commit([{ handle: texture, bytes: layerHostTargetBytes(width, height), category: "sceneColor" }]);
  return { texture, width, height, lease };
}

export function releaseLayerHostTarget(target: LayerHostTarget): void {
  target.texture.dispose();
  target.lease.release();
}

/** Its mip chain after a draw, for the quad seen from afar. */
export function generateLayerHostMips(target: LayerHostTarget): void {
  const internal = target.texture.getInternalTexture();
  const engine = target.texture.getScene()?.getEngine() as { generateMipmaps?: (texture: unknown) => void } | undefined;
  if (internal && engine?.generateMipmaps) engine.generateMipmaps(internal);
}

const scratchScale = new Vector3();
const scratchQuadScale = new Vector3();
const QUAD_ROTATION = Quaternion.Identity();
const scratchQuadOffset = new Vector3();
const scratchLocal = new Matrix();
const scratchWorld = new Matrix();
const scratchRotation = new Quaternion();
const scratchPosition = new Vector3();

/** A node's world pose, as the core's Layer Component geometry reads it. */
export function nodeWorldPose(node: AbstractMesh): LayerComponentPose {
  node.computeWorldMatrix().decompose(scratchScale, scratchRotation, scratchPosition);
  return {
    position: { x: scratchPosition.x, y: scratchPosition.y, z: scratchPosition.z },
    rotation: { x: scratchRotation.x, y: scratchRotation.y, z: scratchRotation.z, w: scratchRotation.w },
    scale: { x: scratchScale.x, y: scratchScale.y, z: scratchScale.z },
  };
}

/** A World component's quad: Draw Size over Pixels per Unit under its node, drawing its target unlit. */
export class LayerComponentQuad {
  readonly mesh: Mesh;
  private material: NodeMaterial | null = null;
  private twoSided = false;
  private blendMode: LayerComponentHost["blendMode"] | null = null;
  private texture: RenderTargetTexture | null = null;

  constructor(scene: Scene, name: string) {
    this.mesh = CreatePlane(name, { size: 1 }, scene);
    this.mesh.isPickable = false;
    this.mesh.renderingGroupId = RENDERING_GROUP.world;
    this.mesh.metadata = { layerComponentQuad: true };
    this.mesh.setEnabled(false);
  }

  /**
   * Under `node`, sized and placed by the component's Draw Size, Pivot and Pixels per Unit, drawing `texture`; hidden
   * until it has a drawn target (`shown`) and past Max Draw Distance of `view`. Exact display colors: the canvas was drawn for display, so the Scene's
   * exposure and tone mapping leave it alone (`imageProcessing: "atlas"`); the world's post-process passes still apply.
   * Translucent blends premultiplied colour and has no fog (fog would tint its transparent texels); Masked and Opaque
   * take fog.
   */
  sync(node: AbstractMesh | null, host: LayerComponentHost, texture: RenderTargetTexture | null, shown: boolean, view: CameraView | null): void {
    const mesh = this.mesh;
    if (mesh.isDisposed()) return;
    if (!node || node.isDisposed()) {
      if (mesh.isEnabled()) mesh.setEnabled(false);
      return;
    }
    // Not the node's child: the owner's visual (its shadows, materials, outlines and rebuilds) never sees the quad. It
    // follows the node's world pose instead, its own size and pivot offset first.
    const quad = layerComponentQuad(host);
    Matrix.ComposeToRef(scratchQuadScale.set(quad.width, quad.height, 1), QUAD_ROTATION,
      scratchQuadOffset.set(quad.offsetX, quad.offsetY, 0), scratchLocal);
    scratchLocal.multiplyToRef(node.computeWorldMatrix(), scratchWorld);
    scratchWorld.decompose(scratchScale, scratchRotation, scratchPosition);
    if (!mesh.position.equals(scratchPosition)) mesh.position.copyFrom(scratchPosition);
    if (!mesh.scaling.equals(scratchScale)) mesh.scaling.copyFrom(scratchScale);
    const rotation = mesh.rotationQuaternion ??= new Quaternion();
    if (!rotation.equals(scratchRotation)) rotation.copyFrom(scratchRotation);
    if (!this.material || this.texture !== texture || this.twoSided !== host.twoSided || this.blendMode !== host.blendMode) this.makeMaterial(host, texture);
    const inRange = host.maxDrawDistance <= 0 || !view || layerComponentViewDistance(mesh.position, view) <= host.maxDrawDistance;
    const enabled = shown && host.visible && !!texture && node.isEnabled() && inRange;
    if (mesh.isEnabled() !== enabled) mesh.setEnabled(enabled);
  }

  /** A Material of its own (its binding is the Material's): made again only for a new look or a new target. */
  private makeMaterial(host: LayerComponentHost, texture: RenderTargetTexture | null): void {
    const translucent = host.blendMode === "translucent";
    const key: UnlitMaterialKey = { textured: true, backFaceCulling: !host.twoSided, fog: !translucent, role: "world", imageProcessing: "atlas",
      // A see-through element a Masked panel keeps shows its own colour, not that colour darkened by its alpha.
      ...(host.blendMode === "masked" ? { premultiplied: true } : {}) };
    this.material?.dispose(false, false);
    this.material = ownedUnlitMaterial(this.mesh.getScene(), key, {
      texture, color: [1, 1, 1], alpha: 1,
      cutoff: host.blendMode === "masked" ? LAYER_COMPONENT_MASK_CUTOFF : 0,
      blend: translucent, textureAlpha: host.blendMode !== "opaque",
    });
    // The canvas holds premultiplied colour and coverage, as the Scene Layer blit composites it.
    if (translucent) this.material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
    this.twoSided = host.twoSided;
    this.blendMode = host.blendMode;
    this.texture = texture;
    this.mesh.material = this.material;
  }

  /** Whether the quad shows inside `planes` (the world camera's frustum). */
  seenBy(planes: readonly Plane[] | null): boolean {
    const mesh = this.mesh;
    if (!planes || mesh.isDisposed() || !mesh.isEnabled()) return false;
    mesh.computeWorldMatrix(true);
    return mesh.isInFrustum(planes as Plane[]);
  }

  dispose(): void {
    this.mesh.dispose(false, false);
    this.material?.dispose(false, false);
    this.material = null;
  }
}

/** The Background Color fill's surface: the authored colour as it is, as a World component's target clears to it. */
const SCREEN_BACKGROUND: UnlitMaterialKey = { textured: false, backFaceCulling: false, fog: false, role: "world", imageProcessing: "atlas" };

/**
 * A Screen component's Background Color and Background Opacity: a plane over its canvas in the layer's own Scene, drawn
 * before all its content and never picked. It lies where the canvas shows on the output whatever the content's Layer
 * Camera does, as the clear of a World component's target does. Exists only while the opacity is above 0.
 */
export class LayerComponentScreenBackground {
  readonly mesh: Mesh;

  constructor(scene: Scene, name: string) {
    this.mesh = CreatePlane(name, { size: 1 }, scene);
    this.mesh.isPickable = false;
    this.mesh.renderingGroupId = RENDERING_GROUP.background;
    // Below every paint key, which start at 0 (`overlaySortKey`): beneath content at its own depth too.
    this.mesh.alphaIndex = -1;
  }

  /** Coloured as `background` (linear RGBA), over `canvas` as the layer's view and Layer Camera (`state`) frame it. */
  sync(background: LayerComponentHost["backgroundColor"], canvas: SceneLayerRect, view: SceneLayerRect, state: LayerCameraState): void {
    const mesh = this.mesh;
    const [r, g, b, a] = background;
    const bound = mesh.material ? unlitBinding(mesh) : null;
    if (!bound || bound.color[0] !== r || bound.color[1] !== g || bound.color[2] !== b || bound.alpha !== a)
      setUnlitMaterial(mesh, SCREEN_BACKGROUND, { texture: null, color: [r, g, b], alpha: a, cutoff: 0, blend: true, textureAlpha: false });
    // The canvas's centre on the output, taken back through the Layer Camera.
    const still = state.x === 0 && state.y === 0 && state.rotation === 0 && state.zoom === 1;
    const centre = still ? { x: canvas.center[0], y: canvas.center[1] } : sceneLayerCanvasToLayer(
      0.5 + (canvas.center[0] - view.center[0]) / view.width, 0.5 - (canvas.center[1] - view.center[1]) / view.height, 1, 1, view, state);
    const width = canvas.width / state.zoom, height = canvas.height / state.zoom, roll = state.rotation * Math.PI / 180;
    if (mesh.position.x !== centre.x) mesh.position.x = centre.x;
    if (mesh.position.y !== centre.y) mesh.position.y = centre.y;
    if (mesh.scaling.x !== width) mesh.scaling.x = width;
    if (mesh.scaling.y !== height) mesh.scaling.y = height;
    if (mesh.rotation.z !== roll) mesh.rotation.z = roll;
  }

  /** At the far end of the depth the layer's content spans (its depth fit's range). */
  placeBehind(z: number): void {
    if (this.mesh.position.z !== z) this.mesh.position.z = z;
  }

  dispose(): void {
    this.mesh.dispose(false, false);
  }
}

/**
 * Where a World component's quad meets `ray` (the cursor's through the world view), as the core's geometry places it
 * under the component's node: null on a miss, the back of a one-sided quad, or past Max Draw Distance. In a 2D view
 * (`twoD`) the ray's length means nothing: the quad shows or hides as a whole (`LayerComponentQuad.sync`).
 */
export function layerQuadHit(ray: CursorRay, node: AbstractMesh, host: LayerComponentHost, twoD = false): LayerComponentQuadHit | null {
  const hit = layerComponentRayHit(ray, nodeWorldPose(node), host);
  if (!hit || (!twoD && host.maxDrawDistance > 0 && hit.distance > host.maxDrawDistance)) return null;
  return hit;
}

/**
 * A Screen component's view this frame: its usual view (`base`, the output in layer units) moved so its pivot shows at
 * the output pixel its node projects to, rounded so the canvas's top left sits on a whole output pixel, or on a whole
 * `grid` of them (output pixels per world pixel, under Native Resolution Scene Layers); null when the node is behind
 * the camera, past Max Draw Distance or the canvas is wholly off the output. `distance` orders the band far to near: in
 * a 2D view, which may stand among what it shows, the depth along its axis.
 */
export function layerHostScreenView(
  base: SceneLayerRect,
  canvas: SceneLayerRect,
  host: LayerComponentHost,
  nodePosition: { x: number; y: number; z: number },
  view: CameraView,
  output: { width: number; height: number },
  grid = 1,
): { view: SceneLayerRect; distance: number } | null {
  const step = Number.isFinite(grid) && grid > 1 ? grid : 1;
  const anchor = layerComponentScreenPoint(nodePosition, output, view, host.maxDrawDistance);
  if (!anchor) return null;
  // Output pixels per layer unit: the view spans the output.
  const pixelsPerUnitX = output.width / base.width;
  const pixelsPerUnitY = output.height / base.height;
  const width = canvas.width * pixelsPerUnitX;
  const height = canvas.height * pixelsPerUnitY;
  const left = Math.round((anchor.x - host.pivot[0] * width) / step) * step;
  const top = Math.round((anchor.y - host.pivot[1] * height) / step) * step;
  if (left >= output.width || top >= output.height || left + width <= 0 || top + height <= 0) return null;
  // The canvas's top left (layer units) shows at (left, top): the view's centre follows from there.
  const corner = layerComponentCanvasToLayer(canvas, 0, 0);
  return {
    view: {
      width: base.width,
      height: base.height,
      center: [
        corner.x - (left / output.width - 0.5) * base.width,
        corner.y - (0.5 - top / output.height) * base.height,
      ],
    },
    distance: view.twoD ? anchor.depth : anchor.distance,
  };
}

/** Babylon's world ray as the core's `CursorRay`. */
export function cursorRayOf(origin: Vector3, direction: Vector3, length: number): CursorRay {
  return {
    origin: { x: origin.x, y: origin.y, z: origin.z },
    direction: { x: direction.x, y: direction.y, z: direction.z },
    end: { x: origin.x + direction.x * length, y: origin.y + direction.y * length, z: origin.z + direction.z * length },
  };
}

