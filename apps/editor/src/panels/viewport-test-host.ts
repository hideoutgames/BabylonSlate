import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { EngineStore } from "@babylonjs/core/Engines/engineStore";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { RefObject } from "react";
import { isSceneLayerPreviewActorId, UNITS_PER_METRE, type SerializedScene } from "@haptic/core";
import {
  applyGizmoMultiSelectDrag,
  beginGizmoMultiSelectDrag,
  captureShadowDiagnostics,
  mirrorDiagnostics,
  portalDiagnostics,
  selectionGizmoRoots,
  setDirectViewPresentationEnabled,
  setPlanarFootprintCulling,
  syncSceneRenderTransforms,
  type EngineHandle,
} from "@haptic/render";
import { subscribeAppSettings } from "../context/app-settings-context";
import {
  materialViewportTestSnapshot,
  type MaterialViewportTestSnapshot,
} from "../lib/material-viewport-test-snapshot";

/** The test-build hooks e2e specs drive through `globalThis.__hapticViewportTest`. */
export type ViewportTestHost = {
  __hapticViewportTest?: {
    commitGizmoNudge: () => Promise<boolean>;
    commitMultiSelectGizmoNudge: () => Promise<boolean>;
    activeSceneMeshPosition: () => [number, number, number] | null;
    actorCanvasFraction: (actorId: string) => { x: number; y: number } | null;
    /** The XY world bounds of what the actors draw (`EditorTools.visualBounds2D`), for a test to check a drawn size. */
    visualBounds2D: (actorIds: readonly string[]) => { minX: number; minY: number; maxX: number; maxY: number } | null;
    /** A 2D Text actor's drawn lines' widest width, pixels (its mesh's `text2dLayoutWidth`): what its line breaks made. */
    text2DLayoutWidth: (actorId: string) => number | null;
    /** The nested preview content the viewport draws (Switcher entries, list items): each generated actor, its texts and whether it has a mesh. */
    nestedPreviewActors: () => Array<{ id: string; classId: string; parentId: string | null; texts: string[]; drawn: boolean }>;
    sceneTexturePixels: () => Promise<unknown>;
    sceneVisuals: () => Array<
      MaterialViewportTestSnapshot & {
        actorId: string;
        position: [number, number, number];
        materialName: string | null;
      }
    >;
    hardwareScalingLevel: () => number | null;
    /** The editor camera's zoom: 3D orbit radius and 2D orthographic half height (both shrink as it zooms in). */
    editorCameraZoom: () => { mode: "2d" | "3d"; radius: number; orthoHalfHeight: number } | null;
    /** The editor camera's whole pose, both mode slots as a remount or `layout.json` keeps them, and the shown mode. */
    editorCameraPose: () => ({ mode: "2d" | "3d" } & import("@haptic/render").EditorCameraSessionState) | null;
    /**
     * What the viewport shows against its box, read-only: the view canvas's CSS box, the Engine canvas's drawing buffer
     * (sized on `setSize`), the presented frame (the view canvas bitmap, sized only by a coherent frame) and the aspect
     * of the projection the editor camera last drew with. A presented size unlike the buffer is a held, scaled frame.
     */
    presentationSizes: () => {
      box: { width: number; height: number };
      scaling: number;
      buffer: { width: number; height: number } | null;
      presented: { width: number; height: number };
      projectionAspect: number | null;
    } | null;
    /** The renderer's presentation diagnostics, read-only: held-frame reasons, renderer work and frame admission. */
    presentationDiagnostics: () => Record<string, unknown> | null;
    /**
     * Over `durationMs`: when the viewport drew, how often a due frame waited (for the GPU, or the view held its image),
     * and the animation frames its Engine and the whole page asked for. A loop of its own runs meanwhile, uncounted: Chromium answers a page that let refreshes pass at once, with the last refresh's time, not at the next.
     */
    measureFramePacing: (durationMs: number) => Promise<{
      ms: number; drawnAt: number[]; waited: number; pageAsked: number; engineAsked: number; pacing: string | null; halfRate: boolean; frameCap: number;
    }>;
    /**
     * Once the viewport idles at half rate, moves the pointer over its canvas: its state in the same task before and
     * after, and whether it drew within `limitMs`. Null when it did not come to idle within `limitMs`.
     */
    inputOverIdle: (limitMs: number) => Promise<{
      before: { pacing: string; halfRate: boolean }; after: { pacing: string; halfRate: boolean }; drew: boolean;
    } | null>;
    postProcessPassCount: () => number | null;
    /** The editor Scene's decals (`sceneDecalStats`): authored, visible, batches drawn and pending. */
    decalStats: () => import("@haptic/render").SceneDecalStats | null;
    renderingBaseline: () => Record<string, unknown> | null;
    /** Babylon Engines alive in the page; answers while Play or Preview Build has released this viewport. */
    engineCount: () => number;
    /** Every 2D Text the page's Engines draw: its mesh name, renderer (`bitmap` or `msdf`), CSS stack and laid-out width in pixels. */
    text2dRenderers: () => Array<{ name: string; renderer: string; fontStack: string; width: number }>;
    shadowDiagnostics: () => ReturnType<typeof captureShadowDiagnostics> | null;
    mirrorDiagnostics: () => ReturnType<typeof mirrorDiagnostics> | null;
    portalDiagnostics: () => ReturnType<typeof portalDiagnostics> | null;
    /** Whether Mirror passes cull to their surface's footprint (on by default): a proof compares both. */
    setMirrorFootprintCulling: (enabled: boolean) => void;
    mannequinShadowProbe: (modelOnly?: boolean) => Promise<unknown>;
    mannequinShadowVisibility: (points: { worldPosition: number[]; region: string }[]) => Promise<boolean[]>;
    setRenderSettings: EngineHandle["setRenderSettings"];
    setShadowCaptureView: (position: [number, number, number], target: [number, number, number], fov: number) => void;
    environmentTextureSamples: () => Promise<Record<string, unknown> | null>;
    measureRenderingBaseline: (durationMs: number) => Promise<Record<string, unknown>>;
    /** Direct presentation of a sole view (default on); off copies into the view canvas, for A/B runs. */
    setDirectViewPresentation: (enabled: boolean) => void;
    viewportProof: (
      options?: import("../testing/viewport-proof").ViewportProofOptions,
    ) => Promise<
      import("../testing/viewport-proof").ViewportProofResult
    >;
    engineSceneDiagnostics: () => Promise<
      import("../testing/viewport-proof").EngineSceneDiagnostics | null
    >;
    /** Fly the editor camera along a path and record per-frame render events (perf routes only). */
    flyThrough: (
      options: import("../testing/flythrough-probe").FlyThroughOptions,
    ) => Promise<import("../testing/flythrough-probe").FlyThroughResult>;
  };
};

export interface ViewportTestHostDeps {
  engineRef: RefObject<EngineHandle | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  sceneRef: RefObject<SerializedScene | null>;
  dragStartSceneRef: RefObject<SerializedScene | null>;
  commitGizmoTransform: () => void;
  ensureSharedEngine: () => AbstractEngine | null;
}

/**
 * Installs `__hapticViewportTest` for one viewport and returns its removal.
 * The panel installs it only in test mode.
 */
export function installViewportTestHost({
  engineRef,
  canvasRef,
  sceneRef,
  dragStartSceneRef,
  commitGizmoTransform,
  ensureSharedEngine,
}: ViewportTestHostDeps): () => void {
  const host = globalThis as ViewportTestHost;
  let viewportFrameCap: number | null = null;
  const unsubscribeSettings = subscribeAppSettings(({ settings }) => {
    viewportFrameCap = settings.viewportFrameCap;
  });
  const measurements = new Set<() => void>();

    host.__hapticViewportTest = {
    viewportProof: async (options) => {
      if (import.meta.env.VITE_TEST_MODE !== "true") throw new Error("Preview proof requires a test build.");
      const handle = engineRef.current;
      const canvas = canvasRef.current;
      if (!handle || !canvas) throw new Error("No active viewport for the preview proof");
      return (await import("../testing/viewport-proof")).recordViewportProof(handle, canvas, options);
    },
    engineSceneDiagnostics: async () => {
      if (import.meta.env.VITE_TEST_MODE !== "true") throw new Error("Scene diagnostics require a test build.");
      // Preview Scenes live on the shared Engine, which outlives viewport
      // remounts. While the Scene document tab is hidden the viewport handle
      // can be absent (waitForCanvasSize blocks the remount), so read the
      // session engine rather than engineRef.
      const engine = ensureSharedEngine();
      if (!engine) return null;
      return (await import("../testing/viewport-proof")).collectEngineSceneDiagnostics(engine, engineRef.current?.scene ?? null);
    },
    flyThrough: async (options) => {
      if (import.meta.env.VITE_TEST_MODE !== "true") throw new Error("Fly-through requires a test build.");
      const handle = engineRef.current;
      if (!handle) throw new Error("No active viewport for the fly-through");
      return (await import("../testing/flythrough-probe")).runFlyThrough(handle, options);
    },
    environmentTextureSamples: async () => {
      const handle = engineRef.current;
      const texture = handle?.scene.environmentTexture;
      if (!handle || !texture) return null;
      if (!texture.isReady()) return { ready: false, loadingError: texture.loadingError,
        error: texture.errorObject ? { message: texture.errorObject.message, exception: String(texture.errorObject.exception) } : null,
        size: texture.getSize(), isCube: texture.isCube };
      const size = texture.getSize();
      const lastMip = Math.floor(Math.log2(size.width));
      const samples = [];
      for (const face of [0, 5]) for (const level of [...new Set([0, lastMip])]) {
        const pixels = await texture.readPixels(face, level, undefined, true, false, 0, 0, 1, 1);
        samples.push({ face, level, type: pixels?.constructor.name, values: pixels ? Array.from(pixels as Uint8Array | Float32Array) : null });
      }
      return { size, isCube: texture.isCube, gammaSpace: texture.gammaSpace, samples,
        sceneConsumers: handle.engine.scenes.filter((scene) => scene.environmentTexture === texture).length,
        gpuType: texture.getInternalTexture()?.type };
    },
    measureRenderingBaseline: async (durationMs) => {
      for (const cancel of measurements) cancel();
      const handle = engineRef.current;
      if (!handle) throw new Error("No active viewport for rendering measurement");
      // Keep collection bounded even if a test supplies an invalid duration.
      const requestedMs = Number.isFinite(durationMs)
        ? Math.min(30_000, Math.max(1, durationMs)) : 30_000;
      return new Promise((resolve) => {
        const started = performance.now();
        const frameSamples: Array<{
          atMs: number; intervalMs: number | null; frameDelta: number;
          cpuMs: number; gpuMs: number | null; gpuStatus: string;
          preparationMs: number; copyMs: number; held: number;
          graphBuilds: number; shadowAdmissions: number; shadowAdmissionMs: number;
          viewportFrameCap: number | null; documentVisible: boolean;
        }> = [];
        const resourceSamples: Array<Record<string, number>> = [];
        let lastFrame = handle.renderDiagnostics().presentation?.copied ?? handle.scheduler.stats().renderedFrames;
        let lastDraw = handle.scheduler.stats().renderedFrames;
        let lastPresented: number | null = null;
        let lastResourceAt = -250;
        let droppedSamples = 0;
        let finished = false;
        let previousTextures = new Set(handle.engine.getLoadedTexturesCache());
        let previousTargets = new Set(handle.engine._renderTargetWrapperCache);
        let texturesAdded = 0;
        let texturesRemoved = 0;
        let targetsAdded = 0;
        let targetsRemoved = 0;
        const sampleResources = (atMs: number) => {
          const textures = new Set(handle.engine.getLoadedTexturesCache());
          const targets = new Set(handle.engine._renderTargetWrapperCache);
          for (const texture of textures) if (!previousTextures.has(texture)) texturesAdded += 1;
          for (const texture of previousTextures) if (!textures.has(texture)) texturesRemoved += 1;
          for (const target of targets) if (!previousTargets.has(target)) targetsAdded += 1;
          for (const target of previousTargets) if (!targets.has(target)) targetsRemoved += 1;
          previousTextures = textures;
          previousTargets = targets;
          resourceSamples.push({
            atMs,
            estimatedTextureBytes: handle.resourceCache.accountedBytes(),
            estimatedGeometryBytes: handle.accountedGeometryBytes(),
            estimatedShadowBytes: handle.renderDiagnostics().shadowMapBytes,
            sceneMeshes: handle.scene.meshes.length,
            engineScenes: handle.engine.scenes.length,
            engineTextures: textures.size,
            engineRenderTargets: targets.size,
            texturesAdded, texturesRemoved, targetsAdded, targetsRemoved,
          });
          lastResourceAt = atMs;
        };
        const finish = (cancelled: string | null = null) => {
          if (finished) return;
          finished = true;
          clearTimeout(timer);
          handle.engine.onEndFrameObservable.remove(frameObserver);
          handle.engine.onContextLostObservable.remove(lostObserver);
          handle.scene.onDisposeObservable.remove(disposeObserver);
          measurements.delete(cancel);
          const elapsedMs = performance.now() - started;
          if (!cancelled) sampleResources(elapsedMs);
          resolve({ requestedMs, elapsedMs, cancelled, droppedSamples, frameSamples, resourceSamples });
        };
        const cancel = () => finish("Viewport measurement was superseded or disposed");
        const frameObserver = handle.engine.onEndFrameObservable.add(() => {
          if (engineRef.current !== handle || handle.scene.isDisposed) {
            cancel();
            return;
          }
          // Scene viewport copies finish inside the native view step. Avoid
          // scanning resources on shared Engine ticks that did not draw it.
          const draw = handle.scheduler.stats().renderedFrames;
          if (draw === lastDraw) return;
          lastDraw = draw;
          const diagnostics = handle.renderDiagnostics();
          const frame = diagnostics.presentation?.copied ?? handle.scheduler.stats().renderedFrames;
          // Shared Engine end-frame notifications from sibling views are not
          // presentations of this viewport. Count completed view copies.
          if (frame === lastFrame) return;
          const now = performance.now();
          const atMs = now - started;
          if (frameSamples.length < 6_000) {
            frameSamples.push({
              atMs, intervalMs: lastPresented === null ? null : now - lastPresented,
              frameDelta: frame - lastFrame,
              cpuMs: diagnostics.cpuMs, gpuMs: diagnostics.gpuMs,
              gpuStatus: diagnostics.gpuStatus,
              preparationMs: diagnostics.presentation?.preparationMs ?? 0,
              copyMs: diagnostics.presentation?.copyMs ?? 0,
              held: diagnostics.presentation?.held ?? 0,
              graphBuilds: diagnostics.rendererWork?.graphBuilds ?? 0,
              shadowAdmissions: diagnostics.rendererWork?.shadowAdmissions ?? 0,
              shadowAdmissionMs: diagnostics.rendererWork?.shadowAdmissionMs ?? 0,
              viewportFrameCap, documentVisible: document.visibilityState === "visible",
            });
          } else droppedSamples += 1;
          lastFrame = frame;
          lastPresented = now;
          if (atMs - lastResourceAt >= 250) sampleResources(atMs);
        });
        const lostObserver = handle.engine.onContextLostObservable.add(() => finish("Rendering context was lost"));
        const disposeObserver = handle.scene.onDisposeObservable.addOnce(cancel);
        const timer = setTimeout(() => finish(), requestedMs);
        measurements.add(cancel);
        sampleResources(0);
      });
    },
    shadowDiagnostics: () => {
      const handle = engineRef.current;
      return handle ? captureShadowDiagnostics(handle.scene, { host: "editor", meshes: handle.scene.meshes }) : null;
    },
    portalDiagnostics: () => {
      const handle = engineRef.current;
      return handle ? portalDiagnostics(handle.scene) : null;
    },
    mirrorDiagnostics: () => {
      const handle = engineRef.current;
      return handle ? mirrorDiagnostics(handle.scene) : null;
    },
    setMirrorFootprintCulling: (enabled) => {
      const handle = engineRef.current;
      if (handle) setPlanarFootprintCulling(handle.scene, enabled);
    },
    mannequinShadowProbe: async (modelOnly) => {
      const handle = engineRef.current;
      if (!handle || import.meta.env.VITE_TEST_MODE !== "true") throw new Error("No test viewport");
      const result = (await import("../testing/mannequin-shadow-proof")).mannequinShadowProbe(handle.scene, modelOnly);
      handle.scheduler.invalidate("manual");
      return result;
    },
    mannequinShadowVisibility: async (points) => {
      const handle = engineRef.current;
      if (!handle || import.meta.env.VITE_TEST_MODE !== "true") throw new Error("No test viewport");
      return (await import("../testing/mannequin-shadow-proof")).mannequinShadowVisibility(handle.scene, points);
    },
    setRenderSettings: (settings) => engineRef.current?.setRenderSettings(settings),
    setDirectViewPresentation: (enabled) => setDirectViewPresentationEnabled(enabled),
    engineCount: () => EngineStore.Instances.length,
    text2dRenderers: () => EngineStore.Instances.flatMap((engine) => engine.scenes).flatMap((scene) => scene.meshes).flatMap((mesh) => {
      const metadata = mesh.metadata as { text2d?: boolean; text2dRenderer?: string; text2dFontStack?: string; text2dLayoutWidth?: number } | null;
      return metadata?.text2d === true && !mesh.isDisposed()
        ? [{ name: mesh.name, renderer: metadata.text2dRenderer ?? "", fontStack: metadata.text2dFontStack ?? "", width: metadata.text2dLayoutWidth ?? 0 }]
        : [];
    }),
    setShadowCaptureView: (position, target, fov) => {
      const handle = engineRef.current;
      const camera = handle?.editor?.camera.camera;
      if (!handle || !camera) throw new Error("No editor camera for shadow capture");
      camera.setTarget(Vector3.FromArray(target));
      camera.setPosition(Vector3.FromArray(position));
      camera.fov = fov;
      // 10 cm to 100 m, in centimetres.
      camera.minZ = 0.1 * UNITS_PER_METRE;
      camera.maxZ = 100 * UNITS_PER_METRE;
      handle.scheduler.invalidate("camera");
    },
    renderingBaseline: () => {
      const handle = engineRef.current;
      if (!handle) return null;
      const caps = handle.engine.getCaps();
      return {
        userAgent: navigator.userAgent,
        engineCount: EngineStore.Instances.length,
        webGLVersion: "webGLVersion" in handle.engine ? handle.engine.webGLVersion : null,
        glInfo: "getGlInfo" in handle.engine && typeof handle.engine.getGlInfo === "function" ? handle.engine.getGlInfo() : null,
        gpuInfo: "getInfo" in handle.engine && typeof handle.engine.getInfo === "function" ? handle.engine.getInfo() : null,
        render: handle.renderDiagnostics(),
        frameCount: handle.scheduler.stats().renderedFrames,
        viewportFrameCap,
        drawCalls: handle.drawCalls(),
        liveObjects: handle.liveObjectCounts(),
        engineScenes: handle.engine.scenes.length,
        estimatedTextureBytes: handle.resourceCache.accountedBytes(),
        estimatedGeometryBytes: handle.accountedGeometryBytes(),
        ktx2Uploads: handle.engine.getLoadedTexturesCache()
          .filter((texture) => texture.isReady && texture._extension === ".ktx2")
          .map((texture) => ({ format: texture.format, type: texture.type, mips: texture.generateMipMaps })),
        sceneOverrides: sceneRef.current?.settings.shadowOverrides,
        capabilities: {
          maxTextureSize: caps.maxTextureSize,
          maxCubemapTextureSize: caps.maxCubemapTextureSize,
          maxTexturesImageUnits: caps.maxTexturesImageUnits,
          textureFloatRender: caps.textureFloatRender,
          textureHalfFloatRender: caps.textureHalfFloatRender,
          timerQuery: !!caps.timerQuery,
        },
      };
    },
    sceneTexturePixels: async () => {
      const sync = engineRef.current?.editor?.sync;
      if (!sync) return [];
      const samples = [];
      for (const actor of sceneRef.current?.actors ?? []) {
        const visual = sync.visualMeshesForActor(actor.id)[0];
        const texture = visual?.material?.getActiveTextures()[0];
        if (!texture || texture.isCube || !texture.isReady()) continue;
        const pixels = await texture.readPixels(0, 0, null, true, false, 0, 0, 1, 1);
        samples.push({ actorId: actor.id, name: texture.name, size: texture.getSize(),
          pixel: pixels ? Array.from(new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength)) : null });
      }
      return samples;
    },
    sceneVisuals: () => {
      const sync = engineRef.current?.editor?.sync;
      const actors = sceneRef.current?.actors ?? [];
      if (!sync) return [];
      return actors.flatMap((actor) => {
        const visual = sync.visualMeshesForActor(actor.id)[0];
        if (!visual) return [];
        visual.computeWorldMatrix(true);
        const position = visual.getAbsolutePosition();
        return [
          {
            ...materialViewportTestSnapshot(visual),
            actorId: actor.id,
            position: [position.x, position.y, position.z],
            materialName: visual.material?.name ?? null,
          },
        ];
      });
    },
    activeSceneMeshPosition: () => {
      const actorId = sceneRef.current?.actors[0]?.id;
      if (!actorId) return null;
      const mesh = engineRef.current?.editor?.sync.meshForActor(actorId);
      if (!mesh) return null;
      return [mesh.position.x, mesh.position.y, mesh.position.z];
    },
    // Where the actor's mesh centre falls in the canvas, as 0-1 fractions of its width and height
    // (top-left origin), for a test to tap it. Render transforms are synced first, as the next frame does before it
    // draws: between frames a node's pivot can still be the one made for its previous scale (mid-drag, for example).
    actorCanvasFraction: (actorId) => {
      const mesh = engineRef.current?.editor?.sync.meshForActor(actorId);
      const camera = mesh?.getScene().activeCamera;
      if (!mesh || !camera) return null;
      syncSceneRenderTransforms(mesh.getScene());
      mesh.computeWorldMatrix(true);
      const ndc = Vector3.TransformCoordinates(
        mesh.getBoundingInfo().boundingBox.centerWorld,
        camera.getViewMatrix().multiply(camera.getProjectionMatrix()),
      );
      return { x: (ndc.x + 1) / 2, y: (1 - ndc.y) / 2 };
    },
    visualBounds2D: (actorIds) => engineRef.current?.editor?.visualBounds2D(actorIds) ?? null,
    text2DLayoutWidth: (actorId) => {
      const sync = engineRef.current?.editor?.sync;
      for (const mesh of [sync?.meshForActor(actorId), ...(sync?.visualMeshesForActor(actorId) ?? [])]) {
        const width = (mesh?.metadata as { text2dLayoutWidth?: unknown } | null | undefined)?.text2dLayoutWidth;
        if (typeof width === "number") return width;
      }
      return null;
    },
    nestedPreviewActors: () => {
      const sync = engineRef.current?.editor?.sync;
      return (sync?.serializedScene()?.actors ?? []).filter((actor) => isSceneLayerPreviewActorId(actor.id)).map((actor) => ({
        id: actor.id, classId: actor.classId, parentId: actor.parentId,
        texts: actor.components.flatMap((component) => typeof component.properties.text === "string" ? [component.properties.text] : []),
        drawn: Boolean(sync?.meshForActor(actor.id)),
      }));
    },
    hardwareScalingLevel: () => engineRef.current?.scaling.getLevel() ?? null,
    presentationSizes: () => {
      const handle = engineRef.current;
      const canvas = canvasRef.current;
      if (!handle || !canvas) return null;
      const source = handle.engine.getRenderingCanvas();
      // The cached projection, as the last draw used it: reading `getProjectionMatrix()` would recompute it.
      const projection = (handle.editor?.camera.camera as unknown as { _projectionMatrix?: { m: ArrayLike<number> } } | undefined)
        ?._projectionMatrix?.m;
      return {
        box: { width: canvas.clientWidth, height: canvas.clientHeight },
        scaling: handle.engine.getHardwareScalingLevel(),
        buffer: source ? { width: source.width, height: source.height } : null,
        presented: { width: canvas.width, height: canvas.height },
        projectionAspect: projection && projection[0] ? projection[5]! / projection[0]! : null,
      };
    },
    presentationDiagnostics: () => {
      const diagnostics = engineRef.current?.renderDiagnostics() as Record<string, unknown> | undefined;
      return diagnostics
        ? {
          presentation: diagnostics.presentation, rendererWork: diagnostics.rendererWork, frameAdmission: diagnostics.frameAdmission,
          repeatedFrames: diagnostics.repeatedFrames, engineLoop: diagnostics.engineLoop,
        }
        : null;
    },
    measureFramePacing: async (durationMs) => {
      const handle = engineRef.current;
      if (!handle) throw new Error("No active viewport for the pacing measurement");
      const counts = () => {
        const { engineLoop, presentation, frameBackpressure } = handle.renderDiagnostics();
        return { asked: engineLoop?.frameRequests?.asked ?? 0, waited: (presentation?.held ?? 0) + (frameBackpressure?.skipped ?? 0) };
      };
      const drawnAt: number[] = [];
      const { scheduler } = handle, previous = scheduler.onDrawn, native = window.requestAnimationFrame;
      let pageAsked = 0;
      const counted = (callback: FrameRequestCallback) => { pageAsked += 1; return native.call(window, callback); };
      const onDrawn = (time: number) => { drawnAt.push(time); previous?.(time); };
      const before = counts(), started = performance.now();
      window.requestAnimationFrame = counted;
      scheduler.onDrawn = onDrawn;
      let measuring = true;
      const refresh = () => { if (measuring) native.call(window, refresh); };
      refresh();
      await new Promise((resolve) => setTimeout(resolve, durationMs));
      measuring = false;
      if (scheduler.onDrawn === onDrawn) scheduler.onDrawn = previous;
      if (window.requestAnimationFrame === counted) window.requestAnimationFrame = native;
      const ms = performance.now() - started, after = counts();
      return {
        ms, drawnAt, waited: after.waited - before.waited, pageAsked, engineAsked: after.asked - before.asked,
        pacing: handle.renderDiagnostics().engineLoop?.framePacing ?? null,
        halfRate: scheduler.gateState().halfRate, frameCap: scheduler.gateState().frameCap,
      };
    },
    inputOverIdle: async (limitMs) => {
      const handle = engineRef.current, canvas = canvasRef.current;
      if (!handle || !canvas) throw new Error("No active viewport for the input");
      const { scheduler } = handle, until = performance.now() + limitMs;
      const state = () => ({ pacing: scheduler.activeFramePacing(), halfRate: scheduler.gateState().halfRate });
      while (!(state().halfRate && state().pacing === "timer")) {
        if (performance.now() > until) return null;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      const before = state(), previous = scheduler.onDrawn;
      canvas.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, clientX: 0, clientY: 0 }));
      const after = state();
      const drew = await new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => { scheduler.onDrawn = previous; resolve(false); }, limitMs);
        scheduler.onDrawn = (time) => {
          clearTimeout(timer);
          scheduler.onDrawn = previous;
          previous?.(time);
          resolve(true);
        };
      });
      return { before, after, drew };
    },
    editorCameraZoom: () => {
      const camera = engineRef.current?.editor?.camera;
      return camera ? { mode: camera.mode, radius: camera.camera.radius, orthoHalfHeight: camera.orthoHalfHeight() } : null;
    },
    editorCameraPose: () => {
      const camera = engineRef.current?.editor?.camera;
      return camera ? { mode: camera.mode, ...camera.exportSessionState() } : null;
    },
    postProcessPassCount: () =>
      engineRef.current?.postProcessPassCount() ?? null,
    decalStats: () => engineRef.current?.renderDiagnostics().decals ?? null,
    /**
     * Simulate a finished gizmo drag: mutate the live Babylon mesh, then
     * commit through the same path as onGizmoDragEnd (not a document-only nudge).
     */
    commitGizmoNudge: async () => {
      const handle = engineRef.current;
      const current = sceneRef.current;
      const actorId = current?.actors[0]?.id;
      if (!handle?.editor || !current || !actorId) return false;
      const mesh = handle.editor.sync.meshForActor(actorId);
      if (!mesh) return false;
      handle.editor.setSelectedActors([actorId]);
      mesh.position.x += 1.5;
      dragStartSceneRef.current = current;
      commitGizmoTransform();
      return true;
    },
    commitMultiSelectGizmoNudge: async () => {
      const handle = engineRef.current;
      const current = sceneRef.current;
      if (!handle?.editor || !current || current.actors.length < 2) {
        return false;
      }
      const ids = current.actors
        .filter((actor) => !actor.locked)
        .map((actor) => actor.id);
      handle.editor.setSelectedActors(ids);
      const attached = handle.editor.gizmos.attachedMesh();
      if (!attached) return false;
      const parentIdOf = (id: string) =>
        current.actors.find((actor) => actor.id === id)?.parentId ?? null;
      const followers = selectionGizmoRoots(ids, parentIdOf)
        .map((id) => handle.editor!.sync.meshForActor(id))
        .filter(
          (mesh): mesh is NonNullable<typeof mesh> =>
            mesh !== null && mesh !== attached,
        );
      const drag = beginGizmoMultiSelectDrag(attached, followers);
      attached.position.x += 1.5;
      if (drag) applyGizmoMultiSelectDrag(drag, attached);
      dragStartSceneRef.current = current;
      commitGizmoTransform();
      return true;
    },
  };

  return () => {
    for (const cancel of measurements) cancel();
    unsubscribeSettings();
    delete host.__hapticViewportTest;
  };
}

/**
 * Publishes `handle`'s render diagnostics on `panel.dataset.renderDiagnostics`
 * after each frame this view presents, and returns the removal. The panel
 * publishes only when a test build opts in with `?renderDiagnostics=1`.
 */
export function publishViewportRenderDiagnostics({
  panel,
  canvas,
  handle,
  engineRef,
  requestedRenderSettingsKey,
}: {
  panel: HTMLDivElement;
  canvas: HTMLCanvasElement;
  handle: EngineHandle;
  engineRef: RefObject<EngineHandle | null>;
  requestedRenderSettingsKey: string;
}): () => void {
  let lastFrame = -1;
  let lastAt = -Infinity;
  const publish = () => {
    const frame = handle.scheduler.stats().renderedFrames;
    const now = performance.now();
    if (engineRef.current !== handle || handle.scene.isDisposed ||
      frame <= 0 || frame === lastFrame || now - lastAt < 250) return;
    const rect = canvas.getBoundingClientRect();
    panel.dataset.renderDiagnostics = JSON.stringify({
      frame, capturedAt: new Date().toISOString(),
      userAgent: navigator.userAgent, devicePixelRatio: window.devicePixelRatio,
      canvas: { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height },
      requested: JSON.parse(requestedRenderSettingsKey),
      render: handle.renderDiagnostics(),
    });
    lastFrame = frame;
    lastAt = now;
  };
  // sceneReady follows this view's presented first frame, not a sibling's
  // shared-Engine notification. Later captures require its own frame count.
  publish();
  const observer = handle.engine.onEndFrameObservable.add(publish);
  return () => {
    handle.engine.onEndFrameObservable.remove(observer);
    delete panel.dataset.renderDiagnostics;
  };
}
