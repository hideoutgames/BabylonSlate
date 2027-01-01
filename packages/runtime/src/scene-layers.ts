import type { CommandMessage } from "@haptic/bridge";
import {
  layerComponentCanvasDesign, newGuid, normalizeSceneLayerPostProcessStack, remapSceneStreamingReferences, sameLayerCameraState,
  updateLayerCameraState, type LayerComponentHost, type LayerComponentSource, type SerializedActor, type SerializedSceneLayer,
} from "@haptic/core";
import type { RegisteredPostProcess } from "./scene-post-process";
import { hydrateScenePropertyReferences, sceneLayerAssetClassId, type Actor, type ActorComponent, type EngineObject, type LifecycleHooks, type SceneLayer, type SceneLayerPostProcessing, type World } from "@haptic/object-model";
import { assetLoadError, type RuntimeAssetPreloads } from "./asset-preloads";
import type { OwnerAdmission } from "./owner-admission";
import { callerSceneLayerId } from "./runtime-host-physics";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { SceneLayerOverlay } from "./scene-layer-overlay";
import { runSceneRealizationWork, sceneRealizationCancelled, waitForSceneWork, type CooperativeSceneLoadingOptions } from "./scene-realization-work";
import type { ScriptHostServices } from "./script-host";
import { RuntimeContinuationCancelled } from "./simulation-waits";

interface SceneLayerLoad {
  readonly layer: SceneLayer;
  readonly loadId: number;
  /** Actors this load created, including ones whose spawn is still queued. */
  readonly actors: Actor[];
  /** Its actors are created, spawned and assigned. */
  realized: boolean;
  /** The host acknowledged it (or no acknowledgement was deferred). */
  presented: boolean;
  /** Presented outside Play boot loading: its owners may run. */
  ready: boolean;
  /** Its Scene is being taken down: its owners run no more, while its actors go one by one (`leave`). */
  leaving: boolean;
}

/** A Scene Layer's load identity and readiness. */
export type SceneLayerLoadState = Readonly<SceneLayerLoad>;

/** The main Scene realization that creates its owned layers: its cancellation check and acquired objects. */
export interface SceneLayerRealization {
  check(): void;
  readonly layers: SceneLayer[];
  readonly actors: Actor[];
}

/** A Layer Component's hosted layer: what it shows and how the renderer shows it. */
export interface HostedLayerSpec {
  component: ActorComponent;
  source: LayerComponentSource;
  host: LayerComponentHost;
  /** Its actors keep ticking while the game is paused (the owner does, or the Scene Layer asset says so). */
  tickOnPause: boolean;
}

interface IndependentLayerWork {
  layer: SceneLayer;
  loadId: number;
  controller: AbortController;
  painted: () => void;
}

interface SceneLayersHost {
  world(): World;
  /** Project Settings Scene Layer post-processing: the passes the session's shared layer stack starts with. */
  projectPostProcessStack(): readonly unknown[];
  stopped(): boolean;
  frameId(): number;
  /** Play boot loading holds a presented layer until it finishes. */
  bootLoading(): boolean;
  /** The host has yet to send the 2D Text layout fonts it measures after the load: a presented layer waits for them. */
  textFontsPending(): boolean;
  cooperativeLoading(): CooperativeSceneLoadingOptions | null;
  /** The host acknowledges model readiness itself (`notifyReady`). */
  deferModelsReady(): boolean;
  /** The host acknowledges the loading paint itself (`notifyLoadingPainted`). */
  deferLoadingPaint(): boolean;
  /** Calls `expire` when the host's page has not answered in time (`LoadingDeadlines.start`); the result ends it. */
  loadingDeadline(expire: () => void): () => void;
  /** The normalized Scene Layer document of an asset guid, when loaded; shared, so read-only. */
  document(assetGuid: string): SerializedSceneLayer | undefined;
  /** Lifecycle of a layer instance's SceneLayerScript (`SceneLayer:<guid>`). */
  embeddedScriptHooks(): LifecycleHooks;
  /** Script-created layers prepare their asset on demand first. */
  demandAssets(): boolean;
  assetPreloads(): Pick<RuntimeAssetPreloads, "acquire" | "transferOwner" | "release" | "releaseOwner">;
  continueSimulation(owner: EngineObject | null): Promise<void> | undefined;
  /** A layer instance with Enable Physics gets its own physics world with its gravity. */
  addLayerPhysics(
    layerGuid: string,
    assetGuid: string,
    settings: Pick<SerializedSceneLayer["settings"], "gravity" | "physicsEnabled">,
    actors: readonly SerializedActor[],
  ): void;
  /** A removed layer instance releases its physics world. */
  removeLayerPhysics(layerGuid: string): void;
  /** Simulation Keep cannot retain this independent layer instance. */
  markUnsupportedInstance(layerGuid: string): void;
  createActor(serialized: SerializedActor, layerGuid: string): Actor | null;
  publishSnapshot(): void;
  syncOverlayPhysics(): void;
  /** A layer became ready; the main Scene's load may be waiting for it. */
  tryCompleteSceneLoad(): void;
  /** Remove an actor instance the way the driver removes any owned actor. */
  removeActor(actor: Actor): void;
  cancelInvalidTweens(): void;
  reportError(error: unknown): void;
  emit(command: CommandMessage): void;
}

/**
 * Scene Layer lifecycle: the load table keyed by layer guid, creation (immediate,
 * cooperative after the host's loading paint, or a script's latent create that
 * waits for readiness), host readiness, removal and clearing, and the Scene
 * Layer post-processing every layer shares. The overlay realizes a layer's created actors and owns
 * its layout (Canvas slots included), focus and pointer input.
 */
export class SceneLayers implements RuntimeSubsystem {
  private loadId = 0;
  private _readinessRevision = 0;
  private readonly loads = new Map<string, SceneLayerLoad>();
  private readonly independentWork = new Map<string, IndependentLayerWork>();
  private readonly readinessWaiters = new Map<string, { resolve: () => void; reject: (error: unknown) => void }>();
  private readonly admission: OwnerAdmission;
  private readonly overlay: Pick<SceneLayerOverlay, "realizeActors" | "forget" | "canvasRect" | "createRootActor">;
  private readonly host: SceneLayersHost;
  /** The World's shared stack once it holds the Project Setting's passes, and once the host has been sent it. */
  private stackStarted: SceneLayerPostProcessing | null = null;
  private stackSent: SceneLayerPostProcessing | null = null;

  /** Monotonic revision advancing whenever any Scene Layer's readiness changes. */
  get readinessRevision(): number {
    return this._readinessRevision;
  }

  constructor(admission: OwnerAdmission, overlay: Pick<SceneLayerOverlay, "realizeActors" | "forget" | "canvasRect" | "createRootActor">, host: SceneLayersHost) {
    this.admission = admission;
    this.overlay = overlay;
    this.host = host;
  }

  /** Stop, phase 1: cancel independent creation and remove its layers before Stop returns. */
  cancelPending(): void {
    for (const work of [...this.independentWork.values()]) {
      work.controller.abort(sceneRealizationCancelled());
      // Finish live ownership cleanup before Stop returns; a later rejected
      // paint/yield continuation must not emit commands into a disposed host.
      if (this.host.world().findSceneLayer(work.layer.guid) === work.layer) this.remove(work.layer.guid);
    }
    this.independentWork.clear();
  }

  /** Stop begins: latent creates waiting for readiness end quietly, like any continuation Stop cancels. */
  rejectWaiters(): void {
    for (const waiter of this.readinessWaiters.values()) waiter.reject(new RuntimeContinuationCancelled("sessionStopped"));
    this.readinessWaiters.clear();
  }

  /** Stop ends: forget every load. */
  clear(): void {
    this.loads.clear();
  }

  /**
   * The session's Scene Layer post-processing (`World.sceneLayerPostProcessing`), which starts with the Project
   * Setting's passes. It belongs to the session, not to a layer or a Scene: registered passes stay through Scene
   * changes and layer removal, as graph-created layers do, until Stop.
   */
  postProcessing(): SceneLayerPostProcessing {
    const stack = this.host.world().sceneLayerPostProcessing;
    if (this.stackStarted !== stack) {
      this.stackStarted = stack;
      stack.postProcessStack = normalizeSceneLayerPostProcessStack(this.host.projectPostProcessStack());
    }
    return stack;
  }

  get(layerGuid: string): SceneLayerLoadState | undefined {
    return this.loads.get(layerGuid);
  }

  /** The layer's owners may run: it is ready and its Scene is not being taken down. */
  running(layerGuid: string): boolean {
    const load = this.loads.get(layerGuid);
    return load !== undefined && load.ready && !load.leaving;
  }

  /** The layer's Scene is being taken down: from here its script and its actors run no more, only their On Destroyed. */
  leave(layer: SceneLayer): void {
    const load = this.loads.get(layer.guid);
    if (load?.layer === layer) load.leaving = true;
  }

  /** Some live layer runs. */
  anyReady(): boolean {
    for (const load of this.loads.values()) if (load.ready && !load.leaving && !load.layer.destroyed) return true;
    return false;
  }

  /** Some layer has realized its actors. */
  anyRealized(): boolean {
    return [...this.loads.values()].some((load) => load.realized);
  }

  /** Every layer the Scene owns is ready. */
  ownedReady(sceneGuid: string): boolean {
    for (const load of this.loads.values()) {
      if (load.layer.ownerSceneGuid === sceneGuid && !load.ready) return false;
    }
    return true;
  }

  /** Play boot loading finished, or the layout fonts arrived: layers presented meanwhile become ready. */
  readyPresented(): void {
    for (const load of [...this.loads.values()]) {
      if (load.presented && !load.ready) this.notifyReady(load.layer.guid, load.loadId);
    }
  }

  async createAsync(assetGuid: string, zOrder: number, owner: EngineObject | null): Promise<SceneLayer | null> {
    if (this.host.stopped() || owner?.destroyed) throw sceneRealizationCancelled();
    const preloads = this.host.assetPreloads();
    const preload = this.host.demandAssets()
      ? await preloads.acquire([assetGuid], owner?.guid ?? this.host.world().currentScene?.guid ?? "session") : null;
    let layer: SceneLayer | null = null;
    try {
      // Rechecked after each wait: another continuation resumed in the same flush may have destroyed the owner.
      for (let pending = this.host.continueSimulation(owner); pending; pending = this.host.continueSimulation(owner)) await pending;
      // The host names the layer; a host that does not (a packaged game) leaves its id.
      if (preload && !preload.success) throw assetLoadError(preload, "created", `Scene Layer ${assetGuid}`);
      layer = this.create(assetGuid, zOrder);
      if (!layer) throw new Error(`${preload?.assetLabel ?? `Scene Layer ${assetGuid}`} could not be prepared`);
      // Removed during its own startup (its actor's Begin Play removed it): the node still finishes, with a layer
      // that is already invalid; the assets it held go with it.
      if (preload) preloads.transferOwner(preload.preloadId, layer.guid);
      if (layer.destroyed) preloads.releaseOwner(layer.guid);
      else if (!this.loads.get(layer.guid)?.ready) {
        const layerId = layer.guid;
        await new Promise<void>((resolve, reject) => {
          const endDeadline = this.host.loadingDeadline(() => {
            this.readinessWaiters.delete(layerId);
            reject(new Error(`${preload?.assetLabel ?? `Scene Layer ${assetGuid}`} did not become ready before the loading deadline`));
          });
          this.readinessWaiters.set(layerId, {
            resolve: () => { endDeadline(); resolve(); },
            reject: error => { endDeadline(); reject(error); },
          });
        });
      }
      { const pending = this.host.continueSimulation(owner); if (pending) await pending; }
      return layer;
    } catch (error) {
      // After Stop the session has ended: leave the layer to the ended World instead of removing it, which would send commands after Stop.
      if (layer && !this.host.stopped()) this.remove(layer.guid);
      if (preload) preloads.release(preload.preloadId);
      throw error;
    }
  }

  create(
    assetGuid: string,
    zOrder = 0,
    ownerSceneGuid: string | null = null,
  ): SceneLayer | null {
    if (this.host.stopped()) return null;
    const cooperative = this.host.cooperativeLoading();
    if (!cooperative) {
      const steps = this.steps(assetGuid, zOrder, ownerSceneGuid);
      let next = steps.next();
      while (!next.done) next = steps.next();
      return next.value;
    }
    const controller = new AbortController();
    const created: SceneLayer[] = [];
    let paint!: () => void;
    let endDeadline = () => {};
    const painted = this.host.deferLoadingPaint() ? new Promise<void>((resolve, reject) => {
      paint = resolve;
      endDeadline = this.host.loadingDeadline(() => reject(new Error("SceneLayer Loading did not paint before the loading deadline.")));
    }) : Promise.resolve();
    const fail = (error: unknown) => {
      const layer = created[0];
      const work = layer && this.independentWork.get(layer.guid);
      if (!layer || !work || work.controller !== controller || controller.signal.aborted || this.host.stopped()) return;
      this.host.emit({ type: "sceneLayerLoadFailed", layerId: layer.guid, layerLoadId: work.loadId,
        message: error instanceof Error ? error.message : String(error) });
      this.host.reportError(error);
    };
    const steps = this.steps(assetGuid, zOrder, ownerSceneGuid, undefined, {
      signal: controller.signal,
      created: (layer, loadId) => {
        created.push(layer);
        // The in-process host can acknowledge inside sceneLayerLoading emission.
        this.independentWork.set(layer.guid, { layer, loadId, controller, painted: () => paint?.() });
      },
      failed: fail,
    });
    try {
      const first = steps.next();
      const layer = created[0];
      if (first.done === true || !layer) {
        endDeadline();
        return first.done === true ? first.value : null;
      }
      void (async () => {
        try {
          await waitForSceneWork(painted, controller.signal);
          endDeadline();
          const remaining = function* () { yield* steps; };
          await runSceneRealizationWork(remaining(), controller.signal, cooperative);
        } catch (error) { fail(error); }
        finally {
          endDeadline();
          try { steps.return(null); }
          finally { if (this.independentWork.get(layer.guid)?.controller === controller) this.independentWork.delete(layer.guid); }
        }
      })().catch((error: unknown) => { if (!this.host.stopped()) this.host.reportError(error); });
      return layer;
    } catch (error) {
      endDeadline();
      steps.return(null);
      throw error;
    }
  }

  /** A main Scene realization's owned layer, created within its bounded steps. */
  createSteps(
    assetGuid: string,
    zOrder: number,
    ownerSceneGuid: string | null,
    work: SceneLayerRealization,
  ): Generator<void, SceneLayer | null, unknown> {
    return this.steps(assetGuid, zOrder, ownerSceneGuid, work);
  }

  /**
   * A Layer Component's hosted layer, created at once: its Scene Layer Actor Class as one root actor, or its Scene Layer
   * asset's actors and SceneLayerScript, on a canvas of the component's Draw Size. The Scene the component's owner
   * plays in owns it (its load waits for it, and leaving the Scene removes it); the component removes it first.
   */
  createHosted(spec: HostedLayerSpec, ownerSceneGuid: string | null): SceneLayer | null {
    if (this.host.stopped()) return null;
    const steps = this.steps(spec.source.kind === "asset" ? spec.source.assetGuid : "", 0, ownerSceneGuid, undefined, undefined, spec);
    let next = steps.next();
    while (!next.done) next = steps.next();
    return next.value;
  }

  /** Remove Scene Layer: a Layer Component's hosted layer belongs to its component, which alone removes it. */
  removeScripted(layerGuid: string): void {
    if (this.host.world().findSceneLayer(String(layerGuid ?? ""))?.ownerComponent) {
      this.host.emit({ type: "log", severity: "warning", category: "scene-layer",
        message: "Remove Scene Layer: this layer belongs to a Layer Component; change or remove the component instead", frameId: this.host.frameId() });
      return;
    }
    this.remove(layerGuid);
  }

  /** A hosted layer's component changed how or where it shows; its Draw Size is the layer's canvas. */
  updateHost(layerGuid: string, host: LayerComponentHost): void {
    const layer = this.host.world().findSceneLayer(layerGuid);
    if (!layer?.ownerComponent) return;
    layer.canvas = layerComponentCanvasDesign(host.drawSize, layer.canvas.rootAnchor);
    this.host.emit({ type: "sceneLayerHost", layerId: layerGuid, host });
  }

  notifyLoadingPainted(layerId: string, layerLoadId: number): void {
    const work = this.independentWork.get(layerId);
    if (this.host.stopped() || !work || work.loadId !== layerLoadId || work.controller.signal.aborted || this.host.world().findSceneLayer(layerId) !== work.layer) return;
    work.painted();
  }

  notifyReady(layerId: string, layerLoadId: number): void {
    const load = this.loads.get(layerId);
    if (this.host.stopped() || !load || load.loadId !== layerLoadId || !load.realized || load.ready ||
      this.host.world().findSceneLayer(layerId) !== load.layer) return;
    load.presented = true;
    if (this.host.bootLoading() || this.host.textFontsPending()) return;
    load.ready = true;
    this._readinessRevision++;
    this.readinessWaiters.get(layerId)?.resolve();
    this.readinessWaiters.delete(layerId);
    this.host.syncOverlayPhysics();
    this.admission.flush();
    this.host.tryCompleteSceneLoad();
  }

  remove(layerGuid: string): void {
    // A Create Scene Layer still waiting for this layer finishes: its layer is now invalid, which is not a failure.
    this.readinessWaiters.get(layerGuid)?.resolve();
    this.readinessWaiters.delete(layerGuid);
    this.host.assetPreloads().releaseOwner(layerGuid);
    const world = this.host.world();
    const layer = world.findSceneLayer(layerGuid);
    if (!layer) return;
    const load = this.loads.get(layerGuid);
    this.loads.delete(layerGuid);
    this._readinessRevision++;
    this.host.removeLayerPhysics(layerGuid);
    this.overlay.forget(layerGuid);
    const work = this.independentWork.get(layerGuid);
    if (work?.layer === layer) {
      this.independentWork.delete(layerGuid);
      work.controller.abort(sceneRealizationCancelled());
    }
    for (const actor of [...world.getActors()]) {
      if (actor.sceneLayerId !== layer.guid) continue;
      if (world.findSceneLayer(layer.guid) !== layer) return;
      this.host.removeActor(actor);
    }
    // A layer removed in the tick phase that created it holds actors whose
    // spawn is still queued: they own render slots and must despawn too.
    for (const actor of load?.layer === layer ? load.actors : []) {
      if (world.findSceneLayer(layer.guid) !== layer) return;
      if (!actor.destroyed && !actor.world) this.host.removeActor(actor);
    }
    if (world.findSceneLayer(layer.guid) !== layer) return;
    this.host.emit({ type: "sceneLayerRemove", layerId: layer.guid });
    if (world.findSceneLayer(layer.guid) === layer) world.destroySceneLayer(layer.guid);
    this.host.cancelInvalidTweens();
  }

  /** Clear Scene Layers: every layer but the Layer Components' hosted ones, which their components own. */
  clearAll(): void {
    for (const layer of [...this.host.world().getSceneLayers()]) {
      if (!layer.ownerComponent) this.remove(layer.guid);
    }
    this.host.emit({ type: "sceneLayerClear" });
  }

  /** A new pass after the shared stack's passes, applied to every layer; its owner and Entry ID name its Material Object. */
  registerPostProcess(materialGuid: string): RegisteredPostProcess<SceneLayerPostProcessing> | null {
    const guid = String(materialGuid ?? "").trim();
    if (this.host.stopped() || !guid) return null;
    const stack = this.postProcessing();
    const entryId = newGuid();
    stack.postProcessStack.push({ id: entryId, materialGuid: guid, enabled: true });
    this.emitPostProcess();
    return { owner: stack, entryId };
  }

  /** Removes the shared stack's first pass that uses `materialGuid`, a Project Setting pass included; a missing one is logged. */
  unregisterPostProcess(materialGuid: string): void {
    const guid = String(materialGuid ?? "").trim();
    if (this.host.stopped() || !guid) return;
    const stack = this.postProcessing();
    const index = stack.postProcessStack.findIndex(
      (entry) => entry.materialGuid === guid,
    );
    if (index < 0) {
      this.host.emit({
        type: "log",
        severity: "error",
        category: "scene-layer",
        message: `Scene Layer post-process ${guid} is not registered`,
        frameId: this.host.frameId(),
      });
      return;
    }
    // Removing the entry invalidates its Get Post-Process Entry reference.
    stack.postProcessStack.splice(index, 1);
    this.emitPostProcess();
  }

  /** The live layer instance whose actor (or actor's component) this is; null for world actors. */
  owning(object: EngineObject | null | undefined): SceneLayer | null {
    const layerGuid = callerSceneLayerId(object);
    return layerGuid ? this.host.world().findSceneLayer(layerGuid) ?? null : null;
  }

  /**
   * Set a live layer instance's Z-Order (an integer; anything else counts as 0): it draws, takes pointer hits and owns
   * focus navigation in its new place among the layers from the next frame. An unchanged order sends nothing.
   */
  setZOrder(layerGuid: string, zOrder: number): void {
    const layer = this.host.world().findSceneLayer(layerGuid);
    if (!layer || layer.destroyed) return;
    // A hosted layer's order is its Layer Component's Z-Order.
    if (layer.ownerComponent) {
      this.host.emit({ type: "log", severity: "warning", category: "scene-layer",
        message: "Set Scene Layer Z-Order: this layer belongs to a Layer Component; set the component's Z-Order instead", frameId: this.host.frameId() });
      return;
    }
    const order = Math.trunc(Number(zOrder) || 0);
    if (layer.zOrder === order) return;
    layer.zOrder = order;
    this.host.emit({ type: "sceneLayerZOrder", layerId: layer.guid, zOrder: order });
  }

  /** Move, turn or zoom a layer instance's camera; values that are not finite numbers keep the current ones. */
  setCamera(layerGuid: string, changes: Parameters<typeof updateLayerCameraState>[1]): void {
    const layer = this.host.world().findSceneLayer(layerGuid);
    if (!layer) return;
    const camera = updateLayerCameraState(layer.camera.state, changes);
    if (sameLayerCameraState(camera, layer.camera.state)) return;
    layer.camera.state = camera;
    this.host.emit({ type: "sceneLayerCamera", layerId: layer.guid, camera: { ...camera } });
  }

  private emitPostProcess(): void {
    const stack = this.postProcessing();
    this.stackSent = stack;
    this.host.emit({
      type: "sceneLayerPostProcess",
      postProcessStack: stack.postProcessStack.map((entry) => ({ ...entry })),
    });
  }

  private *steps(
    assetGuid: string,
    zOrder = 0,
    ownerSceneGuid: string | null = null,
    work?: SceneLayerRealization,
    independent?: { signal: AbortSignal; created: (layer: SceneLayer, loadId: number) => void; failed: (error: unknown) => void },
    hosted?: HostedLayerSpec,
  ): Generator<void, SceneLayer | null, unknown> {
    const world = this.host.world();
    let ownedLayer: SceneLayer | null = null;
    const checkpoint = () => {
      work?.check();
      independent?.signal.throwIfAborted();
      if (ownedLayer && world.findSceneLayer(ownedLayer.guid) !== ownedLayer) throw sceneRealizationCancelled();
    };
    checkpoint();
    const guid = String(assetGuid ?? "").trim();
    // Library documents arrive normalized (`normalizeSceneLayer` where Play or the player
    // reads them) and every instance shares them: read them, never change them.
    const classSource = hosted?.source.kind === "class" ? hosted.source.classId : null;
    const document = classSource ? null : this.host.document(guid);
    if (!document && !classSource) {
      this.host.emit({
        type: "log",
        severity: "warning",
        category: "scene-layer",
        message: `createSceneLayer: no Scene Layer asset loaded for ${guid}`,
        frameId: this.host.frameId(),
      });
      return null;
    }
    // Each asset instance is an object of its asset's class and runs its SceneLayerScript; a Class source's hosted
    // layer is a plain Scene Layer with no script.
    const classId = document ? sceneLayerAssetClassId(guid) : "SceneLayer";
    if (document) world.classRegistry.ensure({ id: classId, parentClassId: "SceneLayer", kind: "object", variables: [], implementedInterfaces: [] });
    const layer = world.createSceneLayer({
      classId,
      hooks: document ? this.host.embeddedScriptHooks() : {},
      assetGuid: guid,
      assetName: document?.name,
      zOrder: Math.trunc(Number(zOrder) || 0),
      ownerSceneGuid,
      // A hosted layer's canvas is its component's Draw Size; an asset keeps its Root.
      canvas: hosted ? layerComponentCanvasDesign(hosted.host.drawSize, document?.settings.canvas.rootAnchor ?? "center") : document!.settings.canvas,
      cameraLocation: document?.settings.cameraLocation ?? null,
      tickOnPause: hosted ? hosted.tickOnPause || document?.settings.tickOnPause === true : document!.settings.tickOnPause,
      ownerComponent: hosted?.component ?? null,
    });
    this.host.markUnsupportedInstance(layer.guid);
    if (document) this.host.addLayerPhysics(layer.guid, guid, document.settings, document.actors);
    ownedLayer = layer;
    work?.layers.push(layer);
    const actors: Actor[] = [];
    const layerLoad: SceneLayerLoad = { layer, loadId: ++this.loadId, actors, realized: false, presented: false, ready: false, leaving: false };
    this.loads.set(layer.guid, layerLoad);
    let completed = false;
    try {
      independent?.created(layer, layerLoad.loadId);
      // The host draws the session's first layer with the shared stack it starts with.
      if (this.stackSent !== this.postProcessing()) this.emitPostProcess();
      this.host.emit({ type: "sceneLayerLoading", layerId: layer.guid, assetGuid: guid, layerLoadId: layerLoad.loadId });
      checkpoint();
      this.host.emit({
        type: "sceneLayerCreate",
        layerId: layer.guid,
        assetGuid: guid,
        zOrder: layer.zOrder,
        ownerSceneGuid: layer.ownerSceneGuid,
        canvas: (() => {
          const rect = this.overlay.canvasRect(layer);
          return {
            design: { ...layer.canvas, customSizePx: { ...layer.canvas.customSizePx } },
            rect: { width: rect.width, height: rect.height, center: [rect.center[0], rect.center[1]] as [number, number] },
          };
        })(),
        camera: { ...layer.camera.state },
        ...(hosted ? { host: hosted.host } : {}),
      });
      checkpoint();
      // Return the live loading identity before actor remapping or realization.
      yield;
      checkpoint();
      if (document) {
        const remapped = yield* remapLayerActors(document.actors, layer.guid);
        for (const serialized of remapped) {
          checkpoint();
          const actor = this.host.createActor(serialized, layer.guid);
          if (actor) {
            actors.push(actor);
            work?.actors.push(actor);
          }
          yield;
        }
        hydrateScenePropertyReferences(actors);
      } else if (classSource) {
        // A Class source is its one root actor, at the canvas Root, as the Class's Prefab frame shows it.
        const root = this.overlay.createRootActor(layer.guid, classSource);
        if (root) actors.push(root);
      }
      yield* this.overlay.realizeActors(actors, checkpoint);
      layerLoad.realized = true;
      this.host.publishSnapshot();
      this.host.emit({ type: "sceneLayerRealized", layerId: layer.guid, layerLoadId: layerLoad.loadId });
      if (!this.host.deferModelsReady()) this.notifyReady(layer.guid, layerLoad.loadId);
      completed = true;
      return layer;
    } catch (error) {
      independent?.failed(error);
      throw error;
    } finally {
      if (!completed) {
        // Creation and spawn are separate passes. An aborted creation pass can
        // own Actors which never entered the World or received a render slot.
        for (const actor of actors) if (!actor.destroyed && !actor.world) this.host.removeActor(actor);
        if (world.findSceneLayer(layer.guid) === layer) this.remove(layer.guid);
      }
    }
  }
}

/** Component ids stay authored; only actor identities are scoped to the layer instance. */
const authoredComponentIds = { get: (id: string) => id };

/**
 * Every layer actor id is scoped to its layer instance (`<layer guid>:<id>`),
 * as streamed Scene ids are scoped to their stream, so no live actor (another
 * instance of the same layer, the main Scene a global layer outlives, or a
 * Save Game actor) can share its guid. Parent, focus and actor references follow.
 */
function* remapLayerActors(
  actors: readonly SerializedActor[],
  layerId: string,
): Generator<void, SerializedActor[], unknown> {
  const idMap = new Map(actors.map((actor) => [actor.id, `${layerId}:${actor.id}`]));
  const remapped: SerializedActor[] = [];
  for (const actor of actors) {
    remapped.push({
      ...actor,
      id: idMap.get(actor.id)!,
      parentId: actor.parentId
        ? (idMap.get(actor.parentId) ?? actor.parentId)
        : null,
      ...(actor.properties ? { properties: remapSceneStreamingReferences(actor.properties, idMap, authoredComponentIds) as Record<string, unknown> } : {}),
      components: actor.components.map((component) => ({
        ...component,
        properties: Object.fromEntries(Object.entries(remapSceneStreamingReferences(component.properties, idMap, authoredComponentIds) as Record<string, unknown>)
          .map(([key, value]) => [
            key,
            ["focusUp", "focusDown", "focusLeft", "focusRight"].includes(key) && typeof value === "string"
              ? idMap.get(value) ?? value : value,
          ])),
      })),
    });
    yield;
  }
  return remapped;
}

interface SceneLayerHostDeps {
  layers: SceneLayers;
}

/** Script Scene Layer calls: create (immediate or latent), remove, reorder, clear, the shared Scene Layer post-processing and an actor's owning layer. */
export function createSceneLayerHostBindings(deps: SceneLayerHostDeps): Pick<ScriptHostServices,
  "createSceneLayer" | "createSceneLayerAsync" | "removeSceneLayer" | "setSceneLayerZOrder" | "clearSceneLayers" |
  "registerSceneLayerPostProcess" | "unregisterSceneLayerPostProcess" | "sceneLayerPostProcessing" | "getOwningSceneLayer"> {
  const { layers } = deps;
  return {
    createSceneLayer: (assetGuid, zOrder) => layers.create(assetGuid, zOrder),
    createSceneLayerAsync: (assetGuid, zOrder, owner) => layers.createAsync(assetGuid, zOrder, owner),
    removeSceneLayer: (layerGuid) => { layers.removeScripted(layerGuid); },
    setSceneLayerZOrder: (layerGuid, zOrder) => { layers.setZOrder(layerGuid, zOrder); },
    clearSceneLayers: () => { layers.clearAll(); },
    registerSceneLayerPostProcess: (materialGuid) => layers.registerPostProcess(materialGuid),
    unregisterSceneLayerPostProcess: (materialGuid) => { layers.unregisterPostProcess(materialGuid); },
    sceneLayerPostProcessing: () => layers.postProcessing(),
    getOwningSceneLayer: (object) => layers.owning(object),
  };
}
