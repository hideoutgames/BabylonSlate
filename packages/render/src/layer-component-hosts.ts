import type { Plane } from "@babylonjs/core/Maths/math.plane";
import { Constants } from "@babylonjs/core/Engines/constants";
import type { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { Mesh } from "@babylonjs/core/Meshes/mesh";
import type { Scene } from "@babylonjs/core/scene";
import { bitmapGlyphRasterScale } from "./text2d-bitmap";
import {
  layerComponentCanvasToLayer,
  layerComponentQuad,
  layerComponentRayHit,
  layerComponentScreenPoint,
  layerComponentTargetSize,
  LAYER_COMPONENT_MASK_CUTOFF,
  type CameraView,
  type CursorRay,
  type LayerComponentHost,
  type LayerComponentPose,
  type LayerComponentQuadHit,
  type SceneLayerRect,
} from "@haptic/core";
import { beginManagedRenderAllocation, type ManagedRenderLease } from "./managed-render-resources";
import { ownedUnlitMaterial, type UnlitMaterialKey } from "./unlit-material";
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

/** A World component's quad: Draw Size over Pixels Per Unit under its node, drawing its target unlit. */
export class LayerComponentQuad {
  readonly mesh: Mesh;
  private material: NodeMaterial | null = null;
  private materialKey = "";
  private texture: RenderTargetTexture | null = null;

  constructor(scene: Scene, name: string) {
    this.mesh = MeshBuilder.CreatePlane(name, { size: 1 }, scene);
    this.mesh.isPickable = false;
    this.mesh.renderingGroupId = RENDERING_GROUP.world;
    this.mesh.metadata = { layerComponentQuad: true };
    this.mesh.setEnabled(false);
  }

  /**
   * Under `node`, sized and placed by the component's Draw Size, Pivot and Pixels Per Unit, drawing `texture`; hidden
   * until it has a drawn target (`shown`). Exact display colours: the canvas was drawn for display, so the Scene's
   * exposure and tone mapping leave it alone (`imageProcessing: "atlas"`); the world's post-process passes still apply.
   * Translucent blends premultiplied colour and has no fog (fog would tint its transparent texels); Masked and Opaque
   * take fog.
   */
  sync(node: AbstractMesh | null, host: LayerComponentHost, texture: RenderTargetTexture | null, shown: boolean): void {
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
    const translucent = host.blendMode === "translucent";
    const key: UnlitMaterialKey = { textured: true, backFaceCulling: !host.twoSided, fog: !translucent, role: "world", imageProcessing: "atlas" };
    const id = JSON.stringify([key.backFaceCulling, key.fog, host.blendMode]);
    const binding = {
      texture, color: [1, 1, 1] as const, alpha: 1,
      cutoff: host.blendMode === "masked" ? LAYER_COMPONENT_MASK_CUTOFF : 0,
      blend: translucent, textureAlpha: host.blendMode !== "opaque", twoSided: host.twoSided,
    };
    // A Material of its own (its binding is the Material's): made again only for a new key or a new target.
    if (id !== this.materialKey || !this.material || this.texture !== texture) {
      this.material?.dispose(false, false);
      this.material = ownedUnlitMaterial(mesh.getScene(), key, binding);
      // The canvas holds premultiplied colour and coverage, as the Scene Layer blit composites it.
      if (translucent) this.material.alphaMode = Constants.ALPHA_PREMULTIPLIED;
      this.materialKey = id;
      this.texture = texture;
      mesh.material = this.material;
    }
    const enabled = shown && host.visible && !!texture && node.isEnabled();
    if (mesh.isEnabled() !== enabled) mesh.setEnabled(enabled);
  }

  /** Whether the quad is in view: inside `planes` (the world camera's frustum) and within Max Draw Distance of `eye`. */
  seenBy(planes: readonly Plane[] | null, eye: Vector3 | null, host: LayerComponentHost): boolean {
    const mesh = this.mesh;
    if (!planes || !eye || mesh.isDisposed()) return false;
    mesh.computeWorldMatrix(true);
    if (!mesh.isInFrustum(planes as Plane[])) return false;
    if (host.maxDrawDistance <= 0) return true;
    return Vector3.Distance(eye, mesh.getAbsolutePosition()) <= host.maxDrawDistance;
  }

  dispose(): void {
    this.mesh.dispose(false, false);
    this.material?.dispose(false, false);
    this.material = null;
  }
}

/**
 * Where a World component's quad meets `ray` (the cursor's through the world view), as the core's geometry places it
 * under the component's node: null on a miss, the back of a one-sided quad, or past Max Draw Distance.
 */
export function layerQuadHit(ray: CursorRay, node: AbstractMesh, host: LayerComponentHost): LayerComponentQuadHit | null {
  const hit = layerComponentRayHit(ray, nodeWorldPose(node), host);
  if (!hit || (host.maxDrawDistance > 0 && hit.distance > host.maxDrawDistance)) return null;
  return hit;
}

/** A canvas point's layer location, for a pick in the hosted layer. */
export function layerHostPoint(canvas: SceneLayerRect, u: number, v: number): { x: number; y: number } {
  return layerComponentCanvasToLayer(canvas, u, v);
}

/**
 * A Screen component's view this frame: its usual view (`base`, the output in layer units) moved so its pivot shows at
 * the output pixel its node projects to, rounded so the canvas's top left sits on a whole output pixel, or on a whole
 * `grid` of them (output pixels per world pixel, under Native Resolution Scene Layers); null when the node is behind
 * the camera, past Max Draw Distance or the canvas is wholly off the output.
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
    distance: anchor.distance,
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

