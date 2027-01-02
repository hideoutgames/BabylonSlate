import { Constants } from "@babylonjs/core/Engines/constants";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { ThinEngine } from "@babylonjs/core/Engines/thinEngine";
import type { InternalTexture } from "@babylonjs/core/Materials/Textures/internalTexture";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { ThinTexture } from "@babylonjs/core/Materials/Textures/thinTexture";
import type { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import type { SmartArray } from "@babylonjs/core/Misc/smartArray";
import type { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import type { RenderingGroup } from "@babylonjs/core/Rendering/renderingGroup";
import type { Scene } from "@babylonjs/core/scene";
import { availableManagedRenderBytes, beginManagedRenderAllocation, releaseManagedRenderLeaseAfterDisposal, type ManagedRenderLease } from "./managed-render-resources";
import { readsSceneColor, sceneHasColorMaterials } from "./material-scene-color";
import type { TargetArea } from "./draw-area";
import { managedRenderTargetResources, renderTargetAllocationBytes } from "./render-target-resource-cost";
import { describeShortfalls } from "./render-target-shortfall";
import { registerTargetSceneColor, type TargetSceneColorEntry } from "./water-scene-copy";

/*
 * Scene Color in the passes that draw the scene straight into a target of their own, outside a view's frame graph: a
 * Mirror, a Reflection Probe's faces, water's planar reflection, a Fast capture and the editor's camera preview.
 *
 * Between what is solid and what is blended, such a pass copies its target as it is then, in frames that queued a
 * Material that reads it; the Material decodes what it reads (`SurfaceSceneColorBlock`). So a pane of glass shows in a
 * Mirror what is behind it there, as it does in the view. The copy's storage comes with the first such frame and goes
 * with the target's own, or once no Material of the Scene reads it.
 */

/** What of its target a pass draws, where that is not all of it. */
export interface TargetPicture {
  /** The part it shades; null for all of it. */
  readonly drawnArea: TargetArea | null;
  /** The alpha it has where nothing drew, for which the target's reader shows something else; null where it marks nothing. */
  readonly openAlpha: 0 | 1 | null;
}
const WHOLE: TargetPicture = { drawnArea: null, openAlpha: null };
type TransparentQueue = SmartArray<SubMesh>;
/** The Babylon 9.40 members used here; the rendering manager hands its group over with the queue. */
type QueuedGroup = { _renderTransparent(queue: TransparentQueue): void };
type TargetInternals = { _objectRenderer: ObjectRenderer };
type GlEngine = ThinEngine & { _gl?: WebGL2RenderingContext; _bindTextureDirectly(target: number, texture: InternalTexture | null, forTextureDataUpdate?: boolean): boolean };
type Copy = { target: RenderTargetWrapper; lease: ManagedRenderLease; width: number; height: number; type: number; format: number };

const shared = new WeakMap<RenderTargetTexture, TargetSceneColor>();

class TargetSceneColor {
  private readonly target: RenderTargetTexture;
  /** The target's, which has none any more as it is disposed. */
  private readonly scene: Scene;
  private readonly picture: TargetPicture;
  private readonly renderer: ObjectRenderer;
  private readonly entry: TargetSceneColorEntry;
  private copy: Copy | null = null;
  /** The ledger has refused the copy since it was last had, which the console was told. */
  private refused = false;
  private taken = false;

  constructor(target: RenderTargetTexture, picture: TargetPicture) {
    this.target = target;
    this.picture = picture;
    this.renderer = (target as unknown as TargetInternals)._objectRenderer;
    const scene = this.scene = target.getScene()!;
    const texture = new ThinTexture(null);
    texture.wrapU = texture.wrapV = Constants.TEXTURE_CLAMP_ADDRESSMODE;
    this.entry = { texture, invSize: [1, 1], own: { encoded: false, openAlpha: null, within: [0, 0, 1, 1] } };
    // From the start: a Material's program for the pass is the one that reads, whenever the first of them comes.
    const unregister = registerTargetSceneColor(scene, this.renderer.renderPassId, this.entry);
    this.renderer.onBeforeRenderingManagerRenderObservable.add(() => {
      this.taken = false;
      const reads = sceneHasColorMaterials(scene);
      // Babylon's own draw of the blended queue stays as it is in a Scene without such a Material.
      this.renderer.customRenderTransparentSubMeshes = reads ? this.drawBlended : undefined;
      if (!reads) this.release();
    });
    target.onDisposeObservable.addOnce(() => { unregister(); this.release(); });
  }

  /** Frees the copy's storage; the next pass that shows a reader makes it again. */
  release(): void {
    const copy = this.copy;
    if (!copy) return;
    this.copy = null;
    this.entry.texture._texture = null;
    const engine = this.scene.getEngine();
    copy.target.dispose();
    void releaseManagedRenderLeaseAfterDisposal(engine, copy.lease);
  }

  private readonly drawBlended = ((queue: TransparentQueue, group: RenderingGroup) => {
    if (!this.taken && showsReader(queue)) {
      this.taken = true;
      this.take();
    }
    (group as unknown as QueuedGroup)._renderTransparent(queue);
  }) as NonNullable<ObjectRenderer["customRenderTransparentSubMeshes"]>;

  /** Copies the bound target's color. Without room for the copy its readers find no picture: black. */
  private take(): void {
    const source = this.target.getInternalTexture();
    if (!source) return;
    const { width, height, type, format } = source, engine = this.scene.getEngine() as unknown as GlEngine;
    if (!this.fits(width, height, type, format)) return;
    const { entry } = this, part = this.picture.drawnArea;
    entry.invSize[0] = 1 / width;
    entry.invSize[1] = 1 / height;
    entry.own.encoded = !this.scene.imageProcessingConfiguration.applyByPostProcess;
    entry.own.openAlpha = this.picture.openAlpha;
    // Only what the pass draws is a picture of the scene: a bent read past it repeats its edge, as past a screen's.
    const x = part?.x ?? 0, y = part?.y ?? 0, across = part?.width ?? width, up = part?.height ?? height;
    entry.own.within[0] = (x + 0.5) / width;
    entry.own.within[1] = (y + 0.5) / height;
    entry.own.within[2] = (x + across - 0.5) / width;
    entry.own.within[3] = (y + up - 0.5) / height;
    const gl = engine._gl;
    if (!gl || across <= 0 || up <= 0) return;
    engine._bindTextureDirectly(gl.TEXTURE_2D, this.copy!.target.texture, true);
    gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, x, y, x, y, across, up);
  }

  /** Whether the copy has storage like the target's, made now when it has not. Every draw that needs it asks: memory frees up. */
  private fits(width: number, height: number, type: number, format: number): boolean {
    const held = this.copy;
    if (held && held.width === width && held.height === height && held.type === type && held.format === format) return true;
    const bytes = renderTargetAllocationBytes({ width, height, format, type });
    this.release();
    const engine = this.scene.getEngine(), lease = beginManagedRenderAllocation(engine, bytes);
    if (!lease) {
      if (!this.refused) console.warn(`[render] ${describeShortfalls([{ features: ["sceneColor"], bytes, free: availableManagedRenderBytes(engine) }], this.target.name)}`);
      this.refused = true;
      return false;
    }
    this.refused = false;
    let target: RenderTargetWrapper | undefined;
    try {
      target = engine.createRenderTargetTexture({ width, height }, {
        type, format, samplingMode: Constants.TEXTURE_BILINEAR_SAMPLINGMODE, generateMipMaps: false,
        generateDepthBuffer: false, generateStencilBuffer: false, label: `${this.target.name} scene color`,
      });
      lease.commit(managedRenderTargetResources(target, { colorCategory: "sceneColor" }));
    } catch (error) {
      target?.dispose();
      void releaseManagedRenderLeaseAfterDisposal(engine, lease);
      throw error;
    }
    this.copy = { target, lease, width, height, type, format };
    this.entry.texture._texture = target.texture;
    return true;
  }
}

function showsReader(queue: TransparentQueue): boolean {
  for (let index = 0; index < queue.length; index += 1) if (readsSceneColor(queue.data[index]!.getMaterial())) return true;
  return false;
}

/**
 * Has `target`'s passes, which draw the scene into it, give Materials that read the scene's color the color of what is
 * solid in them. `picture` is asked at every copy. Goes with the target.
 */
export function shareTargetSceneColor(target: RenderTargetTexture, picture = WHOLE): void {
  if (!shared.has(target)) shared.set(target, new TargetSceneColor(target, picture));
}

/** Frees the storage of `target`'s copy with the target's own; its pass keeps its place for the next. */
export function releaseTargetSceneColor(target: RenderTargetTexture): void {
  shared.get(target)?.release();
}
