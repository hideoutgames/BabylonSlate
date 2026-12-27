import type { AnimationGroup } from "@babylonjs/core/Animations/animationGroup";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import {
  DEFAULT_THUMBNAIL_MAX_EDGE,
  type ModelMaterialSlot,
} from "@haptic/assets";
import {
  applyModelMaterialSlots,
  createModelPreviewScene,
  loadModelPreviewSource,
  previewRigRoot,
} from "./model-preview";
import {
  aimPreviewCameraAtMesh,
  createPreviewRenderTarget,
  renderPreviewFrame,
  type MaterialPreviewScene,
} from "./material-preview";
import { retargetAnimationGroupWithMeshProxy } from "./node-rig";
import { waitForPreviewMeshesReady } from "./preview-readiness";
import { PreparationTimedOut } from "./scene-render-coordinator";
import { createHeldThreadBudget, SCENE_CAPTURE_CEILING_MS } from "./stall-deadline";
import { DriverCompileWatch } from "./driver-compile";
import { withCaptureEffects } from "./effect-bridge";
import { lightThumbnailFromSky } from "./thumbnail-sky";
import { flipReadPixelsRgba, readDrawnTarget } from "./flip-read-pixels";
import { encodeRgbaPngCompressed } from "./png-encode";
import { nativePreparationForEngine } from "./native-preparation";
import { thumbnailMiss, type ThumbnailCaptureResult } from "./thumbnail-capture";
import { thumbnailMaterials, type ThumbnailMaterialSources } from "./asset-thumbnail";
import { bindResourceCacheToHandle, resourceCacheForEngine } from "./resource-cache";

type ModelThumbnailOptions = {
  importScale?: number;
  clipName?: string;
  sourceClipBytes?: Uint8Array | null;
  signal?: AbortSignal;
  /** Ends the capture whatever compiles meanwhile (default `SCENE_CAPTURE_CEILING_MS`); a retry passes a longer one. */
  ceilingMs?: number;
};

function rgbaBytesFromReadback(
  buffer: ArrayBuffer | ArrayBufferView,
  byteLength: number,
): Uint8Array | null {
  const bytes =
    buffer instanceof ArrayBuffer
      ? new Uint8Array(buffer)
      : buffer instanceof Uint8Array
        ? buffer
        : new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  if (bytes.byteLength < byteLength) return null;
  return bytes.byteLength === byteLength
    ? bytes
    : bytes.subarray(0, byteLength);
}

/**
 * One-shot offscreen capture of a Model GLB, its slots drawn with their Materials from `sources`.
 * Transparent clear so Content Browser `--card` tiles show through.
 * A capture that runs out of time reports `expired`.
 */
export async function captureModelThumbnailPng(
  engine: AbstractEngine,
  bytes: Uint8Array,
  slots: readonly Pick<ModelMaterialSlot, "index" | "name" | "materialGuid">[],
  sources: ThumbnailMaterialSources,
  maxEdge: number = DEFAULT_THUMBNAIL_MAX_EDGE,
  options: ModelThumbnailOptions = {},
): Promise<ThumbnailCaptureResult> {
  if (options.signal?.aborted) return { outcome: "cancelled" };
  const size = Number.isFinite(maxEdge) ? Math.max(1, Math.min(512, Math.floor(maxEdge))) : DEFAULT_THUMBNAIL_MAX_EDGE;
  // Both decodes, their overlap, readback and cleanup share one reservation.
  // This construction-GLB path makes no nested scheduler requests. Prefab
  // captures instead admit their individual scene-owned model loads.
  const sourceClipBytes = options.clipName === undefined ? 0 : options.sourceClipBytes?.byteLength ?? 0;
  try {
    return await nativePreparationForEngine(engine).schedule({
      label: "Model Thumbnail", priority: "background", signal: options.signal,
      temporaryBytes: Math.max(1024, (bytes.byteLength + sourceClipBytes) * 4 + size * size * 16),
    }, () => withCaptureEffects(engine, () => captureAdmittedModelThumbnail(engine, bytes, slots, sources, size, options)));
  } catch {
    // Refused or dropped before the capture started: not a capture that ran out of time.
    return { outcome: options.signal?.aborted ? "cancelled" : "failed" };
  }
}

async function captureAdmittedModelThumbnail(
  engine: AbstractEngine,
  bytes: Uint8Array,
  slots: readonly Pick<ModelMaterialSlot, "index" | "name" | "materialGuid">[],
  sources: ThumbnailMaterialSources,
  size: number,
  options: ModelThumbnailOptions,
): Promise<ThumbnailCaptureResult> {
  // The readiness wait and the frame wait credit held time from one budget, so a
  // capture that never becomes ready cannot hold the serialized queue for a full
  // budget at each step; one compile watch renews both up to one capture ceiling.
  const budget = createHeldThreadBudget();
  const compiles = new DriverCompileWatch(engine, undefined, options.ceilingMs ?? SCENE_CAPTURE_CEILING_MS);
  let timedOut = false;
  const wanted = () => !options.signal?.aborted;
  /** No image because a wait's bound or the capture's ceiling ran out, rather than for a reason of the asset. */
  const ranOut = () => thumbnailMiss(wanted(), { ceiling: compiles.ceiling, stalled: timedOut });
  const host = createModelPreviewScene(engine, { transparent: true });
  const binding = bindResourceCacheToHandle(resourceCacheForEngine(engine));
  const materials = thumbnailMaterials(engine, host.scene, sources, binding.cache);
  let loaded: Awaited<ReturnType<typeof loadModelPreviewSource>> = null;
  let sourceHost: MaterialPreviewScene | null = null;
  let sourceLoaded: Awaited<ReturnType<typeof loadModelPreviewSource>> = null;
  let retargeted: AnimationGroup | null = null;
  let rtt: RenderTargetTexture | null = null;
  try {
    loaded = await loadModelPreviewSource(host, bytes, options.importScale);
    if (!loaded || !wanted()) return thumbnailMiss(wanted());
    lightThumbnailFromSky(host.scene);
    for (const group of loaded.animationGroups) group.stop();
    if (options.clipName !== undefined) {
      let group: AnimationGroup | null = null;
      if (options.sourceClipBytes?.byteLength) {
        sourceHost = createModelPreviewScene(engine);
        sourceLoaded = await loadModelPreviewSource(
          sourceHost,
          options.sourceClipBytes,
        );
        if (!wanted()) return thumbnailMiss(false);
        const sourceGroup = sourceLoaded?.animationGroups.find(
          (entry) => entry.name === options.clipName,
        );
        if (sourceGroup) {
          retargeted = retargetAnimationGroupWithMeshProxy(
            sourceGroup,
            previewRigRoot(host),
          );
          group = retargeted;
        }
      } else {
        group =
          loaded.animationGroups.find(
            (entry) => entry.name === options.clipName,
          ) ?? null;
      }
      // A missing clip must not be cached as an unrelated rest-pose thumbnail.
      if (!group) return thumbnailMiss(wanted());
      group.start(false);
      group.pause();
      group.goToFrame(group.from);
      aimPreviewCameraAtMesh(host.camera, host.mesh);
    }
    applyModelMaterialSlots(host.mesh, slots, (guid) => materials.resolve(guid));
    rtt = createPreviewRenderTarget("modelThumbnail", { width: size, height: size }, host.scene);
    host.camera.outputRenderTarget = rtt;
    // The capture's ceiling also ends the preview renderer's own preparation.
    const current = () => wanted() && performance.now() < compiles.ceiling;
    // A one-shot render must await the slots' Materials and textures. The wait
    // ends unready when the capture stopped being current (cancelled or past its
    // ceiling), its mesh was disposed, or its bound ran out. A disposed mesh is no
    // time limit.
    if (!(await waitForPreviewMeshesReady(host.mesh, budget, compiles, current))) {
      timedOut = !host.mesh.isDisposed();
      return ranOut();
    }
    if (!wanted()) return thumbnailMiss(false);
    if (!(await renderPreviewFrame(host, current, budget, compiles))) {
      timedOut = true;
      return ranOut();
    }
    const buffer = await readDrawnTarget(rtt);
    if (!buffer || !wanted()) return thumbnailMiss(wanted());
    const pixels = rgbaBytesFromReadback(buffer, size * size * 4);
    if (!pixels) return thumbnailMiss(wanted());
    return { outcome: "captured", png: await encodeRgbaPngCompressed(size, size, new Uint8Array(flipReadPixelsRgba(pixels, size, size))) };
  } catch (error) {
    // A wait that reached the ceiling rejects without saying why (ranOut tells it
    // by the clock), unlike the frame graph's own preparation bound.
    if (error instanceof PreparationTimedOut) timedOut = true;
    return ranOut();
  } finally {
    host.camera.outputRenderTarget = null;
    rtt?.dispose();
    retargeted?.dispose();
    sourceLoaded?.dispose();
    sourceHost?.dispose();
    loaded?.dispose();
    materials.library.dispose();
    // The Scene still holds cache-bound resources until its renderer releases.
    await host.whenReleased().catch(() => {});
    binding.dispose();
  }
}
