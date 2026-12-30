import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import {
  cookComplexCollisionMesh,
  normalizeModelPayload,
  particleEmitterMaterialGuid,
  particleLibraryCompileKey,
  particleLibraryMaterialGuids,
  particleLibraryMeshModelGuids,
  particleLibraryNoiseTextureGuids,
  type IndexedAsset,
  type ParticleLibrary,
  type ParticleLibraryEmitter,
} from "@haptic/assets";
import {
  lowerParticleGraphDocumentCached,
  type ParticleGraphDocument,
} from "@haptic/particle-graph";
import {
  ParticleService,
  acquireMaterialTexture,
  materialTextureSampling,
  createParticleMaterialResolver,
  createParticlePreviewScene,
  installTextureBytes,
  resourceCacheForEngine,
  type MaterialPreviewPresenter,
  type MaterialPreviewScene,
  type ParticlePreviewStats,
  type ParticleServiceDiagnostic,
} from "@haptic/render";
import { updateAppSettings, useParticlePreviewLoop } from "../context/app-settings-context";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import { useOptionalPlay } from "../context/play-context";
import { createEditorPreviewPresenter } from "../lib/editor-preview-presenter";
import { textureUploadSignature } from "../lib/texture-upload-signature";
import { watchBlockingEditorOverlay } from "../lib/viewport-render-gate";
import { createPreviewFrameLoop, type PreviewFrameLoop } from "../lib/preview-loop";
import {
  ParticlePreviewSurface,
  type ParticlePreviewState,
} from "./particle-preview-surface";

/** Trailing pause after the last respawn/rebuild-tier edit (`IDLE_DEBOUNCE_MS` pattern). */
export const PARTICLE_PREVIEW_EDIT_DEBOUNCE_MS = 220;
const STATS_POLL_MS = 250;
/** Loop Preview: how long a finished Once run's last frame stays on screen before it replays. */
export const PARTICLE_PREVIEW_REPLAY_DELAY_MS = 500;
/** One frame counts toward the replay pause for at most this long, so a stalled tab does not skip the pause. */
const REPLAY_MAX_FRAME_MS = 100;
/** The one component the preview assigns. */
const PREVIEW_ACTOR = "preview";
const PREVIEW_COMPONENT = "preview";

type PreviewFailure = Pick<ParticleServiceDiagnostic, "code" | "message">;
type PreviewLook = "no-emitters" | "no-material" | "graph-errors" | "ok";

/** Counted from the lowering the compile key and the service reuse, not a validation of their own. */
function graphErrorCount(entry: ParticleLibraryEmitter): number {
  if (entry.kind !== "graph") return 0;
  const lowered = lowerParticleGraphDocumentCached(entry.document);
  return lowered.ok
    ? 0
    : lowered.diagnostics.filter((diagnostic) => diagnostic.severity === "error").length;
}

/**
 * What the preview runs. A Particle Graph with validator errors keeps its last valid
 * build (with its current Material, which only rebinds) so an edit in progress does
 * not blank the preview; a graph that never validated stays as-is and is skipped.
 */
type PreviewLibrary = {
  library: ParticleLibrary;
  look: PreviewLook;
  /** Graphs shown from their last valid build, and their current error total. */
  held: { graphs: number; errors: number };
  lastValid: Map<string, ParticleGraphDocument>;
};

function resolvePreviewLibrary(
  incoming: ParticleLibrary,
  lastValid: ReadonlyMap<string, ParticleGraphDocument>,
): PreviewLibrary {
  const emitters = new Map<string, ParticleLibraryEmitter>();
  const nextValid = new Map<string, ParticleGraphDocument>();
  const held = { graphs: 0, errors: 0 };
  let material = false;
  let playable = false;
  for (const [guid, entry] of incoming.emitters) {
    const errors = graphErrorCount(entry);
    const previous = lastValid.get(guid);
    let shown = entry;
    if (entry.kind === "graph" && errors === 0) nextValid.set(guid, entry.document);
    else if (entry.kind === "graph" && previous) {
      nextValid.set(guid, previous);
      shown = {
        kind: "graph",
        document: { ...previous, materialGuid: entry.document.materialGuid },
      };
      held.graphs += 1;
      held.errors += errors;
    }
    emitters.set(guid, shown);
    if (!particleEmitterMaterialGuid(shown)) continue;
    material = true;
    if (shown !== entry || errors === 0) playable = true;
  }
  const look: PreviewLook =
    emitters.size === 0
      ? "no-emitters"
      : playable
        ? "ok"
        : material
          ? "graph-errors"
          : "no-material";
  return {
    library: held.graphs > 0 ? { emitters, systems: incoming.systems } : incoming,
    look,
    held,
    lastValid: nextValid,
  };
}

function heldNotice(held: PreviewLibrary["held"]): string | null {
  if (held.graphs === 0) return null;
  if (held.graphs > 1) {
    return `${held.graphs} Particle Graphs have errors. Preview shows their last valid builds.`;
  }
  const errors = `${held.errors} ${held.errors === 1 ? "error" : "errors"}`;
  return `Graph has ${errors}. Preview shows the last valid build.`;
}

/** Particle Graphs always simulate on the CPU, which is not the Basic fallback's device note. */
function backendHint(
  library: ParticleLibrary,
  stats: ParticlePreviewStats | null,
): string | undefined {
  if (stats?.backend !== "cpu") return undefined;
  const kinds = new Set([...library.emitters.values()].map((entry) => entry.kind));
  if (!kinds.has("graph")) return undefined;
  return kinds.has("basic")
    ? "GPU particles are unavailable on this device, so Basic Particle Emitters are limited to 512 particles. Particle Graphs always simulate on the CPU."
    : "Particle Graphs simulate on the CPU.";
}

/** A slot-level Material problem explains an empty preview better than a later failure. */
function blockingDiagnostic(
  diagnostics: readonly ParticleServiceDiagnostic[],
): PreviewFailure {
  return (
    diagnostics.find((entry) => entry.code === "particle.missing_material") ??
    diagnostics.find((entry) => entry.code === "particle.unknown_emitter") ??
    diagnostics.find((entry) => entry.code === "particle.graph_invalid") ??
    diagnostics[0] ?? {
      code: "particle.apply_failed",
      message: "The particle Preview could not start.",
    }
  );
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);

/**
 * The saved Texture headers that decide which bytes the Preview uploads. It
 * changes when a Usage change is saved or an encode commits, not while an
 * encode is running.
 */
function textureHeadersKey(
  textureByGuid: ((guid: string) => IndexedAsset | undefined) | undefined,
  guids: readonly string[],
): string {
  return JSON.stringify(
    guids.map((guid) => {
      const header = textureByGuid?.(guid)?.header;
      return header ? [guid, ...textureUploadSignature(header)] : [guid];
    }),
  );
}

function sameStats(
  a: ParticlePreviewStats | null,
  b: ParticlePreviewStats | null,
): boolean {
  return (
    a === b ||
    (!!a &&
      !!b &&
      a.active === b.active &&
      a.capacity === b.capacity &&
      a.backend === b.backend &&
      a.approximate === b.approximate)
  );
}

/**
 * Particle Preview on the shared Engine. The scene, presenter and service live
 * across edits: `live` changes apply at once, heavier ones after a 220ms pause, and
 * only a different Material set, skybox, saved change to a sampled Texture or Retry
 * starts a new scene. A Particle Graph with errors keeps playing its last valid build.
 */
export function ParticlePreviewCanvas({
  library: incoming,
  systemGuid,
  testId,
  showSkybox = false,
  onPickMaterial,
  onDiagnostics,
  active = true,
}: {
  library: ParticleLibrary;
  systemGuid: string;
  testId: string;
  showSkybox?: boolean;
  /**
   * Whether the preview is on screen (`usePreviewLoopActive`); it requests no frames otherwise, so the
   * simulation holds, and the scene's wall clock caps the first step after the pause.
   */
  active?: boolean;
  /** Offers Pick Material on the No Material state (Basic emitter preview). */
  onPickMaterial?: () => void;
  /**
   * The current run's service diagnostics (skipped slots and node-anchored Particle
   * Graph build errors), reported whenever they change; empty when the run ends.
   * `applied` is the library that run was built from, which can trail `library`
   * while a debounced edit waits.
   */
  onDiagnostics?: (
    diagnostics: readonly ParticleServiceDiagnostic[],
    applied: ParticleLibrary,
  ) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const loopRef = useRef<PreviewFrameLoop | null>(null);
  const play = useOptionalPlay();
  const { collectEditorMaterialLibrary, collectEditorTextureBytes, collectEditorModelBytes } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const textureByGuid = useCallback(
    (guid: string) => assetRegistry?.getByGuid(guid),
    [assetRegistry],
  );
  const textureByGuidRef = useRef(textureByGuid);
  textureByGuidRef.current = textureByGuid;
  /** The Textures the current scene uploads, and their saved headers when it collected them. */
  const loadedTexturesRef = useRef<{ guids: readonly string[]; key: string } | null>(null);
  const [engine, setEngine] = useState<AbstractEngine | null>(null);
  const [booted, setBooted] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [failure, setFailure] = useState<PreviewFailure | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [stats, setStats] = useState<ParticlePreviewStats | null>(null);

  // Everything below reads the resolved library, so a held graph never reaches the service.
  // Stats polling re-renders with the same library, which then skips validation.
  const lastValidRef = useRef<ReadonlyMap<string, ParticleGraphDocument>>(new Map());
  const resolved = useMemo(
    () => resolvePreviewLibrary(incoming, lastValidRef.current),
    [incoming],
  );
  lastValidRef.current = resolved.lastValid;
  const { library, look } = resolved;
  const libraryRef = useRef(library);
  libraryRef.current = library;
  const onDiagnosticsRef = useRef(onDiagnostics);
  onDiagnosticsRef.current = onDiagnostics;
  const pausedRef = useRef(paused);
  const loopPreview = useParticlePreviewLoop();
  const loopPreviewRef = useRef(loopPreview);
  loopPreviewRef.current = loopPreview;
  /**
   * Loop Preview's pause: on-screen, unpaused frame time since the run was seen finished, and the
   * previous frame's time (null after a resume, so hidden time never counts).
   */
  const replayRef = useRef<{ finishedMs: number; lastFrame: number | null }>({ finishedMs: 0, lastFrame: null });
  const restartRef = useRef<() => void>(() => {});
  const serviceRef = useRef<ParticleService | null>(null);
  const presenterRef = useRef<MaterialPreviewPresenter | null>(null);
  const appliedRef = useRef<ParticleLibrary | null>(null);
  const diagnosticsRef = useRef<ParticleServiceDiagnostic[]>([]);
  /** True while a service call reports synchronously; the caller evaluates after it. */
  const syncRef = useRef(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    setEngine(play?.ensureSharedEngine() ?? null);
  }, [play]);
  const libraryKey = useMemo(() => particleLibraryCompileKey(library), [library]);
  // A resolver knows only the Material documents collected at boot.
  const materialKey = particleLibraryMaterialGuids(library).sort().join(",");
  const noiseKey = particleLibraryNoiseTextureGuids(library).join(",");
  const modelKey = particleLibraryMeshModelGuids(library).join(",");

  /**
   * Full-canvas state only when the run failed; skipped slots become a notice. A
   * finished Once emitter releases its systems but stays ready for Restart, which
   * Loop Preview presses by itself (`replayFinishedRun`).
   */
  const evaluate = useCallback(() => {
    const service = serviceRef.current;
    if (!service) return;
    const diagnostics = diagnosticsRef.current;
    const state = service.playbackState(PREVIEW_ACTOR, PREVIEW_COMPONENT);
    if (state === null || state === "failed") {
      setFailure(blockingDiagnostic(diagnostics));
      setNotice(null);
    } else {
      setFailure(null);
      setNotice(diagnostics[0]?.message ?? null);
    }
    const applied = appliedRef.current;
    if (applied) onDiagnosticsRef.current?.([...diagnostics], applied);
  }, []);

  /**
   * The presenter idles once a frame is drawn and no system needs frames (paused, or a
   * finished Once run). A change that alters the picture without a Scene signal asks for
   * one more frame, and returns a running preview that was idle to its full rate.
   */
  const redraw = useCallback(() => {
    presenterRef.current?.present({ force: true });
  }, []);

  /**
   * Loop Preview, called on every frame of the on-screen loop: a finished run (Once slots drained,
   * no spawned emitter left, the state a Restart replays) restarts after `PARTICLE_PREVIEW_REPLAY_DELAY_MS`
   * of unpaused, on-screen frames. A System with a looping slot never finishes.
   */
  const replayFinishedRun = useCallback((service: ParticleService) => {
    const replay = replayRef.current;
    const now = performance.now();
    const elapsed = replay.lastFrame === null ? 0 : Math.min(Math.max(0, now - replay.lastFrame), REPLAY_MAX_FRAME_MS);
    replay.lastFrame = now;
    const finished =
      serviceRef.current === service &&
      loopPreviewRef.current &&
      !pausedRef.current &&
      service.playbackState(PREVIEW_ACTOR, PREVIEW_COMPONENT) === "ready-stopped" &&
      !service.needsFrames();
    if (!finished) {
      replay.finishedMs = 0;
      return;
    }
    replay.finishedMs += elapsed;
    if (replay.finishedMs >= PARTICLE_PREVIEW_REPLAY_DELAY_MS) restartRef.current();
  }, []);

  const assign = useCallback(
    (service: ParticleService) => {
      diagnosticsRef.current = [];
      syncRef.current = true;
      try {
        service.handleCommand({
          type: "assignParticle",
          slotId: 0,
          actorGuid: PREVIEW_ACTOR,
          componentId: PREVIEW_COMPONENT,
          particleSystemGuid: systemGuid,
          play: true,
        });
      } finally {
        syncRef.current = false;
      }
      evaluate();
    },
    [evaluate, systemGuid],
  );

  const applyLibrary = useCallback(
    (next: ParticleLibrary) => {
      const service = serviceRef.current;
      if (!service) return;
      const previous = diagnosticsRef.current;
      diagnosticsRef.current = [];
      syncRef.current = true;
      let tier: ReturnType<ParticleService["updateLibrary"]>["tier"];
      try {
        tier = service.updateLibrary(next).tier;
      } finally {
        syncRef.current = false;
      }
      appliedRef.current = next;
      // Only a re-prepare reports slot problems again.
      if (tier !== "rebuild") diagnosticsRef.current = [...previous, ...diagnosticsRef.current];
      evaluate();
      redraw();
    },
    [evaluate, redraw],
  );

  useEffect(() => {
    if (look !== "ok") return;
    const canvas = canvasRef.current;
    if (!canvas || !engine) return;
    let cancelled = false;
    let host: MaterialPreviewScene | null = null;
    let presenter: MaterialPreviewPresenter | null = null;
    let materials: ReturnType<typeof createParticleMaterialResolver> | null = null;
    let loop: PreviewFrameLoop | null = null;
    let stopRestoreWatch: (() => void) | null = null;
    const overlay = watchBlockingEditorOverlay();
    const disposePreview = () => {
      const applied = appliedRef.current;
      stopRestoreWatch?.();
      stopRestoreWatch = null;
      serviceRef.current?.dispose();
      serviceRef.current = null;
      appliedRef.current = null;
      if (diagnosticsRef.current.length > 0) {
        diagnosticsRef.current = [];
        if (applied) onDiagnosticsRef.current?.([], applied);
      }
      materials?.dispose();
      materials = null;
      presenter?.dispose();
      presenter = null;
      presenterRef.current = null;
      overlay.dispose();
      host?.dispose();
      host = null;
    };
    setFailure(null);
    setNotice(null);
    setUpdating(true);
    loadedTexturesRef.current = null;
    void (async () => {
      const guids = materialKey ? materialKey.split(",") : [];
      const docs = collectEditorMaterialLibrary
        ? await collectEditorMaterialLibrary(undefined, [], guids)
        : { documents: new Map(), functions: new Map(), textureGuids: [] };
      if (cancelled) return;
      // Keyed before the bytes load, so a header saved meanwhile still reloads.
      loadedTexturesRef.current = {
        guids: docs.textureGuids,
        key: textureHeadersKey(textureByGuidRef.current, docs.textureGuids),
      };
      // Emitters have no Texture; Texture Sample nodes read the Material's textures.
      // Noise nodes read their Textures too.
      const textureGuids = [...new Set([...docs.textureGuids, ...(noiseKey ? noiseKey.split(",") : [])])];
      const bytes = collectEditorTextureBytes
        ? await collectEditorTextureBytes(new Map(), new Map(), textureGuids)
        : new Map<string, Uint8Array>();
      if (cancelled) return;
      // Mesh Shapes with Source Model spawn on the Model's triangles.
      const modelGuids = modelKey ? modelKey.split(",") : [];
      const modelBytes = modelGuids.length && collectEditorModelBytes
        ? await collectEditorModelBytes(null, [], new Set(modelGuids))
        : new Map<string, Uint8Array>();
      if (cancelled) return;
      const sources = installTextureBytes(bytes) ?? new Map();
      const cache = resourceCacheForEngine(engine);
      host = createParticlePreviewScene(engine, { skybox: showSkybox });
      // Particle systems are not Babylon animatables: the service says when frames are needed.
      presenter = createEditorPreviewPresenter(host, canvas, {
        suspended: overlay.isOpen,
        staticContent: true,
        animating: () => serviceRef.current?.needsFrames() ?? true,
      });
      presenterRef.current = presenter;
      // A settled frame is not redrawn by itself, so a restored WebGL context needs a forced one.
      const restored = engine.onContextRestoredObservable;
      const restoreObserver = restored?.add(() => presenter?.present({ force: true })) ?? null;
      stopRestoreWatch = () => restored?.remove(restoreObserver);
      materials = createParticleMaterialResolver({
        scene: host.scene,
        documents: docs.documents,
        functions: docs.functions,
        acquireTexture: (guid, _scene, filter) => {
          const data = sources.get(guid);
          return data ? acquireMaterialTexture(cache, guid, engine, data, materialTextureSampling(filter)) : null;
        },
      });
      const service = new ParticleService({
        scene: host.scene,
        acquireMaterial: materials.acquire,
        acquireTexture: (guid) => {
          const data = sources.get(guid);
          return data ? acquireMaterialTexture(cache, guid, engine, data, { readable: true }) : null;
        },
        acquireModelGeometry: (guid) => {
          const data = modelBytes.get(guid);
          const payload = textureByGuidRef.current?.(guid)?.header.payload;
          return data ? Promise.resolve(cookComplexCollisionMesh(data, payload ? normalizeModelPayload(payload) : null)) : null;
        },
        statsScope: "local",
        assetName: (guid) => textureByGuidRef.current?.(guid)?.header.name,
        onDiagnostic: (diagnostic) => {
          diagnosticsRef.current.push(diagnostic);
          // Async Material failures arrive after the assign returned.
          if (!syncRef.current && !cancelled) evaluate();
        },
      });
      service.setPaused(pausedRef.current);
      const current = libraryRef.current;
      service.setLibrary(current);
      serviceRef.current = service;
      appliedRef.current = current;
      assign(service);
      presenter.present();
      setBooted(true);
      setUpdating(false);
      const view = presenter;
      loop = loopRef.current = createPreviewFrameLoop(
        () => {
          view.present();
          replayFinishedRun(service);
        },
        () => {
          replayRef.current.lastFrame = null;
          view.present({ force: true });
        },
      );
      loop.setActive(activeRef.current);
    })().catch((error: unknown) => {
      // The cleanup already disposed this run; the shared refs may hold a newer run's preview.
      if (cancelled) return;
      disposePreview();
      setFailure({
        code: "particle.apply_failed",
        message:
          error instanceof Error ? error.message : "The particle Preview could not load.",
      });
      setBooted(true);
      setUpdating(false);
    });
    return () => {
      cancelled = true;
      loop?.dispose();
      if (loopRef.current === loop) loopRef.current = null;
      clearTimeout(debounceRef.current);
      debounceRef.current = undefined;
      disposePreview();
    };
  }, [
    assign,
    attempt,
    replayFinishedRun,
    collectEditorMaterialLibrary,
    collectEditorTextureBytes,
    engine,
    evaluate,
    look,
    materialKey,
    noiseKey,
    modelKey,
    collectEditorModelBytes,
    showSkybox,
  ]);

  useEffect(() => loopRef.current?.setActive(active), [active]);

  // The scene keeps the bytes it uploaded. A saved Texture change (a Usage
  // change, a finished encode) starts a new scene, the way Retry does.
  useEffect(() => {
    const loaded = loadedTexturesRef.current;
    if (!loaded || loaded.guids.length === 0) return;
    if (textureHeadersKey(textureByGuid, loaded.guids) === loaded.key) return;
    loadedTexturesRef.current = null;
    setAttempt((value) => value + 1);
  }, [registryEpoch, textureByGuid]);

  useEffect(() => {
    const service = serviceRef.current;
    if (!service || !appliedRef.current) return;
    // Only the service knows skipped slots: a value edit that re-prepares one waits too.
    const tier = service.libraryChangeTier(libraryRef.current);
    if ((tier === "none" || tier === "live") && debounceRef.current === undefined) {
      // A `none` edit still reaches the service, so Restart replays a released run with it.
      applyLibrary(libraryRef.current);
      return;
    }
    clearTimeout(debounceRef.current);
    setUpdating(true);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = undefined;
      setUpdating(false);
      applyLibrary(libraryRef.current);
    }, PARTICLE_PREVIEW_EDIT_DEBOUNCE_MS);
  }, [applyLibrary, libraryKey]);

  useEffect(() => {
    if (!booted || failure) {
      setStats(null);
      return;
    }
    const poll = () => {
      const next = serviceRef.current?.previewStats() ?? null;
      setStats((previous) => (sameStats(previous, next) ? previous : next));
    };
    poll();
    const timer = window.setInterval(poll, STATS_POLL_MS);
    return () => window.clearInterval(timer);
  }, [booted, failure]);

  const onPausedChange = (next: boolean) => {
    replayRef.current.finishedMs = 0;
    pausedRef.current = next;
    setPaused(next);
    serviceRef.current?.setPaused(next);
    redraw();
  };

  /** Starts the effect over; `byPreview` when Loop Preview does it, which leaves an idle preview idle. */
  const restart = (byPreview: boolean) => {
    const service = serviceRef.current;
    if (!service) return;
    // A pending edit joins the restart instead of rebuilding it again.
    if (debounceRef.current !== undefined) {
      clearTimeout(debounceRef.current);
      debounceRef.current = undefined;
      setUpdating(false);
    }
    replayRef.current.finishedMs = 0;
    service.setLibrary(libraryRef.current);
    appliedRef.current = libraryRef.current;
    assign(service);
    // The running effect wakes the presenter by itself (`needsFrames`).
    if (!byPreview) redraw();
  };
  restartRef.current = () => restart(true);

  const onLoopChange = (next: boolean) => {
    replayRef.current.finishedMs = 0;
    void updateAppSettings((settings) => {
      settings.particlePreviewLoop = next;
    });
  };

  const retry = () => setAttempt((value) => value + 1);
  const state = previewState({
    look,
    engine,
    booted,
    failure,
    notice: heldNotice(resolved.held) ?? notice,
    updating,
    onPickMaterial,
    retry,
  });

  return (
    <ParticlePreviewSurface
      state={state}
      paused={paused}
      onPausedChange={onPausedChange}
      onRestart={() => restart(false)}
      loop={loopPreview}
      onLoopChange={onLoopChange}
      stats={stats}
      backendHint={backendHint(library, stats)}
    >
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none bg-background"
        data-testid={testId}
      />
    </ParticlePreviewSurface>
  );
}

const GRAPH_ERRORS_TITLE = "Graph Has Errors";
const GRAPH_ERRORS_TEST_ID = "particle-preview-graph-errors";

function previewState(options: {
  look: PreviewLook;
  engine: AbstractEngine | null;
  booted: boolean;
  failure: PreviewFailure | null;
  notice: string | null;
  updating: boolean;
  onPickMaterial?: () => void;
  retry: () => void;
}): ParticlePreviewState {
  const { look, failure, onPickMaterial, retry } = options;
  const pickMaterial = onPickMaterial
    ? { label: "Pick Material", onClick: onPickMaterial }
    : undefined;
  if (look === "no-emitters") {
    return {
      status: "empty",
      title: "Missing Emitter",
      description: "A slot references an emitter that could not be loaded.",
    };
  }
  if (look === "no-material") {
    return {
      status: "empty",
      title: "No Material",
      description: "Choose a particle Material to preview this emitter.",
      action: pickMaterial,
    };
  }
  if (look === "graph-errors") {
    // Only graphs that never validated in this preview land here; others keep their last build.
    return {
      status: "empty",
      title: GRAPH_ERRORS_TITLE,
      description: "Fix the errors in the Particle Graph's Compiler Results to preview.",
      testId: GRAPH_ERRORS_TEST_ID,
    };
  }
  if (!options.engine || !options.booted) return { status: "loading" };
  if (failure?.code === "particle.missing_material") {
    return {
      status: "error",
      title: "No Material",
      description: failure.message,
      action: pickMaterial,
      onRetry: retry,
      testId: "particle-preview-empty",
    };
  }
  if (failure?.code === "particle.unknown_emitter") {
    return {
      status: "error",
      title: "Missing Emitter",
      description: failure.message,
      onRetry: retry,
      testId: "particle-preview-empty",
    };
  }
  if (failure?.code === "particle.graph_invalid") {
    return {
      status: "error",
      title: GRAPH_ERRORS_TITLE,
      description: failure.message,
      onRetry: retry,
      testId: GRAPH_ERRORS_TEST_ID,
    };
  }
  if (failure?.code.startsWith("particle.compile.")) {
    return {
      status: "error",
      description: `${sentence(failure.message)} Check the Particle Graph's Compiler Results.`,
      onRetry: retry,
    };
  }
  if (failure) {
    return {
      status: "error",
      description: `${failure.message} Check the emitter settings in the Inspector.`,
      onRetry: retry,
    };
  }
  return {
    status: "ready",
    notice: options.notice ?? undefined,
    updating: options.updating,
  };
}
