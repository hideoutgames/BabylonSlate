import { SceneLayerOpacity } from "./scene-layer-opacity";
import { SceneLayerPaintOrder } from "./scene-layer-paint-order";
import { SceneLayerRenderTransforms } from "./scene-layer-render-transforms";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import {
  identityTransform,
  isInteractiveUIControl2DClass,
  isOverlayLayoutClass,
  isOverlayScrollClass,
  isSceneLayerAnchorActor,
  isUIControl2DClass,
  overlayLayoutKey,
  parseSceneLayerAnchor,
  sceneLayerAnchorView,
  sceneLayerPlayCanvas,
  sceneLayerRelativeAnchorWorldPosition,
  overlayLayoutUnits,
  sceneLayerView,
  SCENE_LAYER_SPAWN_DEPTH_LIMIT,
  type FocusNavigationSettings,
  type PixelMatchedContext,
  type SceneLayerRect,
  type OverlaySafeAreaInsets,
  type Text2DFontMetricsTable, type Text2DLayoutFonts,
} from "@haptic/core";
import type { RawInputEvent, ResolvedInputTick } from "@haptic/input";
import {
  Actor,
  attachSerializedComponents,
  hydrateClassVariableValue,
  type ActorComponent,
  type SceneActorHooks,
  type SceneLayer,
  type World,
} from "@haptic/object-model";
import type { AudioParticleEmitter } from "./audio-particle-emitter";
import { Joystick2DVectors, type Joystick2DAxisSource } from "./joystick2d-runtime";
import { overlayAnchorBindings } from "./overlay-anchor-layout";
import type { OwnerAdmission } from "./owner-admission";
import { liveOverlayButtons, overlayButtonChildren, type RenderCommandEmitter } from "./render-command-emitter";
import { SceneLayerActorSwitchers } from "./scene-layer-actor-switcher";
import { SceneLayerButtonStates } from "./scene-layer-button-states";
import { SceneLayerFocusNavigation } from "./scene-layer-focus";
import { focusLayoutEntry, revealFocusedElement } from "./scene-layer-focus-layout";
import { SceneLayerLayout } from "./scene-layer-layout";
import { SceneLayerTextLayout, type SceneLayerTextReveals } from "./scene-layer-text-layout";
import { SceneLayerVirtualization } from "./scene-layer-virtualization";
import { SceneLayerPostProcessPanels } from "./scene-layer-post-process-panels";
import type { RuntimeMaterialParameters } from "./runtime-material-parameters";
import { sceneLayerActors } from "./world-layer-index";
import type { ScriptHost, ScriptHostServices } from "./script-host";
import type { UIControls2DRuntime } from "./ui-controls2d-runtime";

/** Every World actor by guid, as of one structural revision. */
interface ActorGuidIndex {
  revision: number;
  byGuid: ReadonlyMap<string, Actor>;
}

/** Objects the overlay holds from construction; none is replaced during a session. */
interface SceneLayerOverlayDeps {
  world: World;
  focusNavigation: Partial<FocusNavigationSettings> | undefined;
  admission: OwnerAdmission;
  uiControls: UIControls2DRuntime;
  render: Pick<RenderCommandEmitter, "emitMeshAssignment" | "emitOverlayButtonMaterial">;
  audioParticles: Pick<AudioParticleEmitter, "emitAudio" | "emitParticles">;
  texturePixelSizes: Readonly<Record<string, { width: number; height: number }>>;
  /** The layout fonts the host measured at load; text measures from them. */
  text2dLayoutFonts?: Text2DLayoutFonts;
  /** The host sends the layout fonts after the load (`addText2DLayoutFonts`); layers hold readiness until it does. */
  text2dLayoutFontsPending?: boolean;
  /** The reveal runtime: drawn Rich Text and Size To Revealed reveals, which text layout measures. */
  textReveals?: () => SceneLayerTextReveals | undefined;
  /** The project's design resolution in pixels (`sceneLayerDesignResolution`): a Fullscreen canvas's size. */
  designResolution: { width: number; height: number };
  /** Post Processing Panels hand the compositor their Material Objects' values. */
  materialParameters: () => Pick<RuntimeMaterialParameters, "captureOverrides" | "resend">;
}

interface SceneLayerOverlayHost {
  stopped(): boolean;
  /** A Save Game boundary holds virtual layout until it commits. */
  saveBoundaryActive(): boolean;
  /** The driver is already removing this actor instance. */
  removing(actor: Actor): boolean;
  pixelsPerUnit(): number;
  scripts(): ScriptHost;
  slot(actor: Actor): number | undefined;
  /** The slot of the live actor with this guid. */
  guidSlot(guid: string): number | undefined;
  actorHooks: SceneActorHooks;
  /** Bind interface handlers, apply class defaults and assign a render slot (emitting its spawn). */
  prepareActor(actor: Actor): void;
  breakParentCycles(actors: readonly Actor[]): void;
  realizeActor(actor: Actor): void;
  /** Remove an actor instance the way the driver removes any owned actor. */
  removeActor(actor: Actor): void;
  publishSnapshot(): void;
  syncOverlayPhysics(): void;
  emit(command: CommandMessage): void;
}

/**
 * Scene Layer overlay: layout and virtualization, anchors against each actor's
 * design pose, the safe area and Play canvas size, pointer, scroll, control and
 * focus input, and Scene Layer Actor Switchers. It realizes a layer's created
 * actors for `SceneLayers` and forgets a removed layer's layout state.
 */
export class SceneLayerOverlay {
  private readonly layout = new SceneLayerLayout();
  private readonly textLayout: SceneLayerTextLayout;
  private readonly virtualization = new SceneLayerVirtualization();
  private readonly postProcessPanels: SceneLayerPostProcessPanels;
  private readonly renderTransforms: SceneLayerRenderTransforms;
  private readonly paintOrder: SceneLayerPaintOrder;
  private readonly opacity: SceneLayerOpacity;
  private actorGuids: ActorGuidIndex | null = null;
  private readonly focus: SceneLayerFocusNavigation;
  /** The 2D Buttons' Hovered and Pressed, and the state Material they draw. */
  private readonly buttons: SceneLayerButtonStates;
  private readonly joysticks: Joystick2DVectors;
  private readonly switchers: SceneLayerActorSwitchers;
  private readonly designPose = new Map<string, { x: number; y: number }>();
  private readonly anchoredActors = new Set<string>();
  private applyingLayouts = false;
  /** A Save Game boundary deferred layout; its commit publishes once. */
  private layoutDeferred = false;
  private safeAreaInsetsPixels: OverlaySafeAreaInsets = { left: 0, right: 0, top: 0, bottom: 0 };
  private canvasWidth = 1;
  private canvasHeight = 1;
  /** Whether the host has reported the canvas size; Get Viewport Size reads 0 × 0 until it has. */
  private canvasReported = false;
  /** The output in design pixels (`sceneLayerOutputDesignSize`); unknown until the host first reports a size. */
  private outputDesignSize: { width: number; height: number } | null = null;
  /** Desired layers' views as the compositor measured them (`sceneLayerView`). */
  private readonly measuredViews = new Map<string, SceneLayerRect>();
  private spawnDepth = 0;
  private readonly deps: SceneLayerOverlayDeps;
  private readonly host: SceneLayerOverlayHost;

  constructor(deps: SceneLayerOverlayDeps, host: SceneLayerOverlayHost) {
    this.deps = deps;
    this.host = host;
    this.textLayout = new SceneLayerTextLayout({
      fonts: deps.text2dLayoutFonts,
      fontsPending: deps.text2dLayoutFontsPending,
      requestGlyphs: (requests) => host.emit({ type: "requestText2DGlyphs", requests }),
    }, () => deps.textReveals?.());
    const { world, admission, uiControls } = deps;
    this.joysticks = new Joystick2DVectors(world, admission);
    this.postProcessPanels = new SceneLayerPostProcessPanels({
      world,
      slot: (actor) => host.slot(actor),
      parameters: (material) => deps.materialParameters().captureOverrides(material),
      resend: (material) => deps.materialParameters().resend(material),
      emit: (command) => host.emit(command),
    });
    this.renderTransforms = new SceneLayerRenderTransforms({ world, slot: (actor) => host.slot(actor), emit: (command) => host.emit(command) });
    this.paintOrder = new SceneLayerPaintOrder({ world, slot: (actor) => host.slot(actor), emit: (command) => host.emit(command) });
    this.opacity = new SceneLayerOpacity({ world, slot: (actor) => host.slot(actor), emit: (command) => host.emit(command) });
    this.switchers = new SceneLayerActorSwitchers({
      classes: world.classRegistry,
      alive: (actor) => !host.stopped() && !actor.destroyed && !host.removing(actor) &&
        !!actor.sceneLayerId && !!world.findSceneLayer(actor.sceneLayerId),
      spawn: (parent, classId, defaults) => this.spawnActor(parent, classId, defaults),
      remove: (actor) => this.removeActorSubtree(actor),
      event: (actor, event, args) => {
        // Switching during Tick queues the new actor's World spawn. Its Begin
        // Play and Switched To precede the switcher's completion notification.
        const readyOwner = event === "onSceneLayerActorSwitched" && args.currentActor instanceof Actor
          ? args.currentActor : actor;
        admission.run(readyOwner, () =>
          admission.guard(() => host.scripts().invokeEvent(actor.classId, event, actor, args)));
      },
    });
    this.buttons = new SceneLayerButtonStates({
      canRun: (button) => !!button.owner && admission.canTickActor(button.owner),
      findActor: (guid) => world.findActor(guid),
      event: (button, event) => host.scripts().invokeEvent(button.owner!.classId, event, button.owner!, {}, button.guid),
      material: (button) => {
        const slotId = button.owner ? host.slot(button.owner) : undefined;
        if (slotId !== undefined) deps.render.emitOverlayButtonMaterial(button, slotId);
      },
    });
    this.focus = new SceneLayerFocusNavigation(world, deps.focusNavigation, {
      canRun: (actor) => admission.canTickActor(actor),
      event: (actor, component, event) => {
        if (isUIControl2DClass(component.classId) && (event === "onFocusEnter" || event === "onFocusLeave")) {
          const slotId = host.slot(actor);
          if (slotId !== undefined) host.emit({ type: "setUIControl2D", slotId, componentId: component.guid,
            uiControl: { classId: component.classId, properties: uiControls.payload(component) }, focused: event === "onFocusEnter" });
        }
        if (event === "onFocusActivate") uiControls.activate(component);
        if (event === "onFocusEnter" || event === "onFocusLeave") this.buttons.note(component);
        host.scripts().invokeEvent(actor.classId, event, actor, {}, component.guid);
      },
      bounds: (actor, component) => {
        const entry = focusLayoutEntry(this.layout, world, actor, component);
        const visual = entry?.componentId ? world.findActor(entry.actorId)?.components.find((target) => target.guid === entry.componentId) : undefined;
        if (visual?.getVariable("visible") === false || visual?.getVariable("enabled") === false) return null;
        return entry?.rect;
      },
      onFocusChange: (actor, component) => revealFocusedElement(this.layout, world, actor, component,
        (layerId, actorId, componentId, x, y) => this.applyScroll(layerId, actorId, componentId, x, y)),
    });
  }

  /** The Play canvas size the host last reported, in pixels. */
  canvasSize(): { width: number; height: number } {
    return { width: this.canvasWidth, height: this.canvasHeight };
  }

  /** The canvas size the host reported, or 0 × 0 before it has (a headless session never does). */
  reportedCanvasSize(): { width: number; height: number } {
    return this.canvasReported ? this.canvasSize() : { width: 0, height: 0 };
  }

  /** A layer's design canvas in layer units (`sceneLayerPlayCanvas`); a Desired layer's is the Fullscreen canvas, its content being measured by the compositor. */
  canvasRect(layer: Pick<SceneLayer, "canvas">): SceneLayerRect {
    return sceneLayerPlayCanvas(layer.canvas, { resolution: this.deps.designResolution, pixelsPerUnit: this.host.pixelsPerUnit() }, null);
  }

  /** The output in design pixels over Pixels Per Unit, in layer units; null before the host reported a size. */
  /**
   * What a pixel-matched camera frames from (`pixelMatchedView`): the design resolution, the output in design pixels
   * (the design size until the host first reports one) and Pixels Per Unit, as the renderer frames it.
   */
  pixelMatchContext(): PixelMatchedContext {
    const design = this.deps.designResolution;
    return { design: { ...design }, output: this.outputDesignSize ? { ...this.outputDesignSize } : { ...design },
      pixelsPerUnit: this.host.pixelsPerUnit() > 0 ? this.host.pixelsPerUnit() : 100 };
  }

  private screen(): { width: number; height: number } | null {
    if (!this.outputDesignSize) return null;
    const ppu = this.host.pixelsPerUnit() > 0 ? this.host.pixelsPerUnit() : 100;
    return { width: this.outputDesignSize.width / ppu, height: this.outputDesignSize.height / ppu };
  }

  /**
   * What a layer's camera frames at zoom 1 and Camera Location (0, 0) (`sceneLayerView`), as the compositor draws it.
   * A Desired layer's is the one the compositor last measured, the Fullscreen canvas's until then.
   */
  viewBounds(layer: SceneLayer | undefined): SceneLayerRect {
    if (!layer) {
      const canvas = sceneLayerPlayCanvas({ sizeMode: "fullscreen", rootAnchor: "center", customSizePx: { width: 1, height: 1 } },
        { resolution: this.deps.designResolution, pixelsPerUnit: this.host.pixelsPerUnit() }, null);
      return sceneLayerView(canvas, { sizeMode: "fullscreen", rootAnchor: "center", scaling: "fitToScreen" }, this.screen());
    }
    // A Layer Component's hosted layer frames its canvas: its target is the canvas (World), or the canvas moves to
    // where the component shows on screen (Screen), which only the renderer knows.
    if (layer.ownerComponent) return sceneLayerView(this.canvasRect(layer), layer.canvas, null);
    const measured = layer.canvas.sizeMode === "desired" ? this.measuredViews.get(layer.guid) : undefined;
    return measured ?? sceneLayerView(this.canvasRect(layer), layer.canvas, this.screen());
  }

  /** The compositor measured a Desired layer's content: its view for cursor projection and the safe area. */
  setMeasuredView(layerId: string, view: SceneLayerRect): void {
    const layer = this.deps.world.findSceneLayer(layerId);
    if (!layer || layer.canvas.sizeMode !== "desired") return;
    const previous = this.measuredViews.get(layerId);
    if (previous && previous.width === view.width && previous.height === view.height &&
      previous.center[0] === view.center[0] && previous.center[1] === view.center[1]) return;
    this.measuredViews.set(layerId, { width: view.width, height: view.height, center: [view.center[0], view.center[1]] });
    this.applyLayouts();
  }

  /** Spawn, anchor and assign a Scene Layer's created actors in bounded passes. */
  *realizeActors(actors: readonly Actor[], checkpoint: () => void): Generator<void, void, unknown> {
    const world = this.deps.world;
    for (const actor of actors) {
      checkpoint();
      this.host.prepareActor(actor);
      checkpoint();
      world.spawnActorNow(actor);
      checkpoint();
      yield;
    }
    for (const actor of actors) this.switchers.initialize(actor);
    this.host.breakParentCycles(actors);
    for (const actor of actors) {
      checkpoint();
      this.ensureDesignPose(actor);
      yield;
    }
    for (const _ of this.applyAnchors(actors)) {
      checkpoint();
      yield _;
    }
    for (const actor of actors) {
      checkpoint();
      const slotId = this.host.slot(actor);
      if (slotId === undefined) continue;
      this.deps.render.emitMeshAssignment(actor, slotId);
      checkpoint();
      this.deps.audioParticles.emitAudio(actor);
      checkpoint();
      this.deps.audioParticles.emitParticles(actor);
      checkpoint();
      yield;
    }
  }

  /** A later load's layout fonts (a source acquisition; null when the host measures none): text lays out again from them on the next layout. */
  addText2DLayoutFonts(fonts: Text2DLayoutFonts | null): void {
    this.textLayout.add(fonts);
  }

  /** Glyphs the host measured on `requestText2DGlyphs`: the layouts that estimated them run once more. */
  addText2DGlyphs(table: Text2DFontMetricsTable): void {
    this.textLayout.addGlyphs(table);
  }

  /** Layers hold readiness until the host sends the layout fonts it measures after the load. */
  get textFontsPending(): boolean {
    return this.textLayout.fontsPending;
  }

  /** A write gave a layer actor, or one of its components, a render transform: the next publish sends it. */
  noteRenderTransform(object: Actor | ActorComponent): void {
    const actor = object instanceof Actor ? object : object.owner;
    if (actor) this.renderTransforms.note(actor);
  }

  /** A write changed the Opacity of a layer actor's component: the next publish sends what its subtree inherits. */
  noteOpacity(actor: Actor): void {
    this.opacity.noteOpacity(actor);
  }

  /** Lay out every Scene Layer, creating or retiring virtualized actors, and emit each layer's layout. */
  applyLayouts(): void {
    // Virtual layout creates and retires ordinary UI actors. Their lifecycle
    // must run after restoration, outside the restored-world hook suppression.
    if (this.host.saveBoundaryActive()) { this.layoutDeferred = true; return; }
    if (this.applyingLayouts) return;
    this.applyingLayouts = true;
    const world = this.deps.world;
    const texturePixelSizes = this.deps.texturePixelSizes;
    try {
      for (const layer of world.getSceneLayers()) {
        const view = this.viewBounds(layer);
        const safeAreaInsets = {
          left: this.safeAreaInsetsPixels.left * view.width / this.canvasWidth,
          right: this.safeAreaInsetsPixels.right * view.width / this.canvasWidth,
          top: this.safeAreaInsetsPixels.top * view.height / this.canvasHeight,
          bottom: this.safeAreaInsetsPixels.bottom * view.height / this.canvasHeight,
        };
        const text = this.textLayout.layout();
        let result = this.layout.update(layer.guid, this.layerActors(layer.guid), this.host.pixelsPerUnit(), texturePixelSizes, safeAreaInsets, text);
        // Only this layer's actors own its virtual items; the index holds them without scanning the World.
        if (this.virtualization.sync(layer.guid, this.layerActors(layer.guid), result?.entries ?? this.layout.entries(layer.guid),
          (owner, classId, defaults) => this.spawnActor(owner, classId, defaults),
          (actor) => this.removeActorSubtree(actor), () => this.actorGuidIndex())) {
          // Syncing spawned or retired actors; layerActors re-reads the index they invalidated.
          result = this.layout.update(layer.guid, this.layerActors(layer.guid), this.host.pixelsPerUnit(), texturePixelSizes, safeAreaInsets, text) ?? result;
        }
        if (!result || layer.destroyed) continue;
        // Box sizes and poses are what box render transforms turn about.
        this.renderTransforms.noteLayout();
        // A re-parent is a layout input, and it moves the actor in its layer's paint order.
        this.paintOrder.noteLayout();
        this.opacity.noteLayout();
        const transforms = new Map(result.actors.flatMap(actor => actor.components.map(component => [overlayLayoutKey(actor.id, component.id), component.transform] as const)));
        this.host.emit({ type: "sceneLayerLayout", layerId: layer.guid, entries: [...result.entries].flatMap(([key, entry]) => {
          const slotId = this.host.guidSlot(entry.actorId);
          return slotId === undefined ? [] : [{ ...entry, slotId, transform: transforms.get(key) }];
        }) });
      }
      // Glyphs this pass estimated: the host measures them once and the layouts run again.
      this.textLayout.flushGlyphRequests();
      // A Fill slot resized a text box, control or panel: send those visuals again with their laid-out size.
      for (const actor of this.layout.takeResized()) {
        if (actor.destroyed) continue;
        for (const component of actor.components) if (!component.destroyed && isUIControl2DClass(component.classId)) this.deps.uiControls.refresh(component);
        const slotId = this.host.slot(actor);
        if (slotId !== undefined) this.deps.render.emitMeshAssignment(actor, slotId);
      }
      // After layout: virtualization may have spawned or retired panel content.
      this.postProcessPanels.sync();
      // Drawn only: never an input of the layout above.
      this.renderTransforms.sync();
      this.paintOrder.sync();
      this.opacity.sync();
    } finally { this.applyingLayouts = false; }
  }

  /**
   * The World's actors by guid, built only for a layer with virtualized
   * containers. A spawn or destroy bumps the structural revision and an
   * actor's guid never changes, so a publishing tick that changed no actors
   * reuses the index. Scripts a sync runs may spawn, hence the check on every read.
   */
  private actorGuidIndex(): ReadonlyMap<string, Actor> {
    const world = this.deps.world;
    const revision = world.structuralRevision;
    if (this.actorGuids?.revision === revision) return this.actorGuids.byGuid;
    const byGuid = new Map<string, Actor>();
    for (const actor of world.getActors()) byGuid.set(actor.guid, actor);
    this.actorGuids = { revision, byGuid };
    return byGuid;
  }

  /** The layer's actors in world order, from the World's per-structure layer index. */
  private layerActors(layerId: string): readonly Actor[] {
    return sceneLayerActors(this.deps.world, layerId);
  }

  /** A Save Game boundary ended: whether it deferred layout (cleared on read). */
  takeDeferredLayout(): boolean {
    const deferred = this.layoutDeferred;
    this.layoutDeferred = false;
    return deferred;
  }

  applyScroll(layerId: string, actorId: string, componentId: string, deltaX: number, deltaY: number): void {
    const actor = this.deps.world.findActor(actorId);
    if (!actor || actor.sceneLayerId !== layerId || !this.deps.admission.canTickActor(actor)) return;
    const component = actor.components.find(c => c.guid === componentId && isOverlayScrollClass(c.classId) && !c.destroyed);
    const state = this.layout.entries(layerId).get(overlayLayoutKey(actorId, componentId))?.scroll;
    if (!component || !state) return;
    component.setVariable("scrollX", Math.max(0, Math.min(state.maxX, state.x + (Number.isFinite(deltaX) ? deltaX : 0))));
    component.setVariable("scrollY", Math.max(0, Math.min(state.maxY, state.y + (Number.isFinite(deltaY) ? deltaY : 0))));
    this.applyLayouts();
    this.host.publishSnapshot();
  }

  /** The output in design pixels (`sceneLayerOutputDesignSize`), the Play canvas in pixels and its safe-area insets. */
  resize(
    outputWidth: number,
    outputHeight: number,
    canvasWidth?: number,
    canvasHeight?: number,
    safeAreaInsets?: Partial<OverlaySafeAreaInsets>,
  ): void {
    const width = Number(outputWidth);
    const height = Number(outputHeight);
    if (!Number.isFinite(width) || width <= 0) return;
    if (!Number.isFinite(height) || height <= 0) return;
    this.outputDesignSize = { width, height };
    if (typeof canvasWidth === "number" && canvasWidth > 0) {
      this.canvasWidth = canvasWidth;
    }
    if (typeof canvasHeight === "number" && canvasHeight > 0) {
      this.canvasHeight = canvasHeight;
    }
    if (typeof canvasWidth === "number" && canvasWidth > 0 && typeof canvasHeight === "number" && canvasHeight > 0) {
      this.canvasReported = true;
    }
    const inset = (value: number | undefined) =>
      typeof value === "number" && Number.isFinite(value) ? Math.max(0, value) : 0;
    this.safeAreaInsetsPixels = {
      left: inset(safeAreaInsets?.left),
      right: inset(safeAreaInsets?.right),
      top: inset(safeAreaInsets?.top),
      bottom: inset(safeAreaInsets?.bottom),
    };
    for (const _ of this.applyAnchors(this.deps.world.getActors())) void _;
    this.applyLayouts();
    this.host.syncOverlayPhysics();
  }

  focusNavigate(reverse: boolean): void {
    const focused = this.focus.advance(reverse);
    const actor = focused?.owner;
    const slotId = actor ? this.host.slot(actor) : undefined;
    // A single remaining target may not transition. Acknowledge it so the host
    // can reopen a text editor after Tab without inventing another focus order.
    if (focused && isUIControl2DClass(focused.classId) && slotId !== undefined) {
      this.host.emit({ type: "setUIControl2D", slotId, componentId: focused.guid,
        uiControl: { classId: focused.classId, properties: this.deps.uiControls.payload(focused) }, focused: true, beginEditing: true });
    }
  }

  control(message: Extract<ControlMessage, { type: "sceneLayerControl" }>): void {
    const actor = this.deps.world.findActor(message.actorGuid);
    if (!actor || actor.destroyed || actor.sceneLayerId !== message.layerId || !actor.sceneLayerId || !this.deps.admission.canTickActor(actor)) return;
    const component = actor.components.find((entry) => entry.guid === message.componentId || entry.sourceId === message.componentId);
    if (!component || component.destroyed || !isInteractiveUIControl2DClass(component.classId)) return;
    if (message.action === "focus") this.focus.setFocus(component);
    else if (message.action === "blur") this.focus.clearFocus(component);
    else this.deps.uiControls.input(component, message);
  }

  pointer(message: Extract<ControlMessage, { type: "sceneLayerPointer" }>): void {
    const actor = this.deps.world.findActor(message.actorGuid);
    if (!actor || actor.destroyed || !actor.sceneLayerId) return;
    if (!this.deps.admission.canTickActor(actor)) return;
    const requested =
      typeof message.componentId === "string" ? message.componentId.trim() : "";
    const resolved = resolveOverlayPointerButton(this.deps.world, actor, requested);
    if (!resolved) return;
    if (resolved.button) {
      // A button keeps its Hovered and Pressed from these events, and runs them only while it takes input.
      if (message.event === "onPressStart" && this.buttons.takesInput(resolved.button)) this.focus.setFocus(resolved.button);
      this.buttons.pointer(resolved.button, message.event);
      return;
    }
    this.host.scripts().invokeEvent(
      resolved.owner.classId,
      message.event,
      resolved.owner,
      {},
    );
  }

  /** This tick's 2D Joystick vectors, read from the resolved touch controls. */
  tickJoysticks(input: Joystick2DAxisSource): void {
    this.joysticks.tick(input);
  }

  /** This tick's focus navigation input. */
  tickFocus(events: readonly RawInputEvent[], input: ResolvedInputTick, dt: number): void {
    this.focus.tick(events, input, dt);
    // A button that stopped taking input (Is Enabled, Visibility) ends its press; changed states send their Material.
    this.buttons.tick();
  }

  /**
   * A Scene Layer component's property changed: re-anchor for anchor edits,
   * lay out, and write a clamped scroll back. True when the component is the
   * overlay's own (layout or anchor), so nothing else refreshes.
   */
  refreshComponent(owner: Actor, component: ActorComponent, propertyName?: string): boolean {
    if (!owner.sceneLayerId) return false;
    if (component.classId === "2DAnchorComponent") {
      for (const _ of this.applyAnchors(this.deps.world.getActors())) void _;
    }
    this.applyLayouts();
    if (isOverlayScrollClass(component.classId) &&
      (propertyName === "scroll.offset" || propertyName === "scrollX" || propertyName === "scrollY")) {
      const scroll = this.layout.entries(owner.sceneLayerId).get(overlayLayoutKey(owner.guid, component.guid))?.scroll;
      if (scroll) { component.setVariable("scrollX", scroll.x); component.setVariable("scrollY", scroll.y); }
    }
    return isOverlayLayoutClass(component.classId) || component.classId === "2DAnchorComponent";
  }

  /** Show a Scene Layer Actor Switcher's entry (script `Switch Scene Layer Actor`). */
  switchActor(target: unknown, index: unknown): Actor | null {
    return this.switchers.switchTo(target, index);
  }

  currentActor(target: unknown): Actor | null {
    return this.switchers.current(target);
  }

  setFocus(target: unknown): boolean {
    return this.focus.setFocus(target);
  }

  clearFocus(target: unknown): void {
    this.focus.clearFocus(target);
  }

  /** Drop a removed layer's layout, virtualization and focus state. */
  forget(layerGuid: string): void {
    this.measuredViews.delete(layerGuid);
    this.layout.remove(layerGuid);
    this.virtualization.remove(layerGuid);
    this.postProcessPanels.forget(layerGuid);
    this.focus.refresh();
  }

  /** The driver begins removing this actor, or it was destroyed: release its switcher selection. */
  retireSwitcher(actor: Actor): void {
    this.switchers.retire(actor);
  }

  /** The driver removes this live actor instance: forget its design pose. */
  forgetActor(actor: Actor): void {
    if (this.deps.world.findActor(actor.guid) !== actor) return;
    this.designPose.delete(actor.guid);
    this.anchoredActors.delete(actor.guid);
  }

  /** Stop: clear focus, then every layer's layout and virtualization. */
  clear(): void {
    this.focus.clearFocus();
    this.layout.clear();
    this.virtualization.clear();
    this.actorGuids = null;
  }

  /**
   * A Layer Component's root actor: an instance of `classId` (a Scene Layer Actor Class) with its Class's components,
   * in the hosted layer `layerGuid`, not yet realized; the layer's creation realizes it with its other actors.
   */
  createRootActor(layerGuid: string, classId: string): Actor | null {
    const world = this.deps.world;
    if (this.host.stopped() || !world.findSceneLayer(layerGuid) || !world.classRegistry.isA(classId, "SceneLayerActor")) return null;
    const actor = world.createActor({ classId, sceneLayerId: layerGuid, hooks: this.host.actorHooks(classId) });
    const scripts = this.host.scripts();
    const components = world.classRegistry.ancestry(classId)
      .flatMap((ancestor) => scripts.scriptsFor(ancestor))
      .find((script) => script.components !== undefined)?.components;
    if (components) attachSerializedComponents(world, actor, components, { freshIds: true });
    return actor;
  }

  /** Spawn a prefab in its owner's overlay; transforms stay local to the parent. */
  private spawnActor(parent: Actor, classId: string, defaults: Record<string, unknown> = {}): Actor | null {
    const world = this.deps.world;
    if (this.host.stopped() || parent.destroyed || !parent.sceneLayerId || !world.findSceneLayer(parent.sceneLayerId) ||
      !world.classRegistry.isA(classId, "SceneLayerActor") || this.spawnDepth >= SCENE_LAYER_SPAWN_DEPTH_LIMIT) return null;
    this.spawnDepth++;
    let actor: Actor | null = null;
    try {
      const variables = structuredClone(defaults);
      for (const variable of world.classRegistry.inheritedVariables(classId)) {
        if (!Object.hasOwn(variables, variable.name) || !variable.container) continue;
        variables[variable.name] = hydrateClassVariableValue({ ...variable, defaultValue: variables[variable.name] });
      }
      actor = world.createActor({
        classId, sceneLayerId: parent.sceneLayerId,
        variables: { ...variables, parentId: parent.guid },
        hooks: this.host.actorHooks(classId),
      });
      const scripts = this.host.scripts();
      const components = world.classRegistry.ancestry(classId)
        .flatMap((ancestor) => scripts.scriptsFor(ancestor))
        .find((script) => script.components !== undefined)?.components;
      if (components) attachSerializedComponents(world, actor, components, { freshIds: true });
      scripts.bindInterfaceHandlers(actor);
      this.placeSpawned(actor);
      this.host.realizeActor(actor);
      this.initializeSpawned(actor);
      return actor.destroyed ? null : actor;
    } catch (error) {
      if (actor) this.host.removeActor(actor);
      throw error;
    } finally {
      this.spawnDepth--;
    }
  }

  /** An actor spawned into its layer after the layer loaded: its design pose is where it spawned, anchored before it realizes. */
  placeSpawned(actor: Actor): void {
    this.ensureDesignPose(actor);
    for (const _ of this.applyAnchors([actor])) { void _; }
  }

  /** A spawned layer actor that has realized: a Scene Layer Actor Switcher on it spawns its selected actor. */
  initializeSpawned(actor: Actor): void {
    this.switchers.initialize(actor);
  }

  /** Selection-owned descendants must never outlive their removed screen. */
  private removeActorSubtree(root: Actor): void {
    const descendants = [root];
    const seen = new Set<Actor>(descendants);
    const actors = [...this.deps.world.getActors()];
    for (let index = 0; index < descendants.length; index++) {
      const parent = descendants[index]!;
      for (const actor of actors) {
        if (seen.has(actor) || actor.sceneLayerId !== root.sceneLayerId || actor.getVariable("parentId") !== parent.guid) continue;
        descendants.push(actor); seen.add(actor);
      }
    }
    for (const actor of descendants.reverse()) this.host.removeActor(actor);
  }

  private ensureDesignPose(actor: Actor): void {
    if (!actor.sceneLayerId) return;
    if (this.designPose.has(actor.guid)) return;
    this.designPose.set(actor.guid, {
      x: actor.transform.position.x,
      y: actor.transform.position.y,
    });
  }

  private *applyAnchors(actors: readonly Actor[]): Generator<void, void, unknown> {
    const bindings = overlayAnchorBindings(actors);
    for (const actor of actors) {
      if (!actor.sceneLayerId || actor.destroyed) continue;
      this.ensureDesignPose(actor);
      if (isSceneLayerAnchorActor(actor)) actor.transform = identityTransform();
      const anchor = bindings.get(actor);
      if (anchor) {
        this.applyRelativeAnchor(actor, anchor);
        this.anchoredActors.add(actor.guid);
      } else if (this.anchoredActors.delete(actor.guid)) {
        const authored = this.designPose.get(actor.guid)!;
        actor.transform.position.x = authored.x;
        actor.transform.position.y = authored.y;
      }
      yield;
    }
  }

  private applyRelativeAnchor(actor: Actor, anchorComp: ActorComponent): void {
    this.ensureDesignPose(actor);
    const authored = this.designPose.get(actor.guid) ?? {
      x: actor.transform.position.x,
      y: actor.transform.position.y,
    };
    const layer = this.deps.world.findSceneLayer(actor.sceneLayerId!);
    const canvas = layer ? this.canvasRect(layer) : this.viewBounds(undefined);
    // Anchors use the canvas's own view, never a measured Desired one: they would move what it measured.
    const view = layer ? sceneLayerAnchorView(canvas, sceneLayerView(canvas, layer.canvas, this.screen()), layer.canvas) : canvas;
    const pos = sceneLayerRelativeAnchorWorldPosition({
      anchor: parseSceneLayerAnchor(anchorComp.getVariable("anchor")),
      authoredX: authored.x,
      authoredY: authored.y,
      // Offsets are stored in pixels: layer units at the layer's Pixels Per Unit.
      offsetX: overlayLayoutUnits(Number(anchorComp.getVariable("offsetX")) || 0, this.host.pixelsPerUnit()),
      offsetY: overlayLayoutUnits(Number(anchorComp.getVariable("offsetY")) || 0, this.host.pixelsPerUnit()),
      canvas,
      view,
    });
    actor.transform.position.x = pos.x;
    actor.transform.position.y = pos.y;
  }

}

function findOverlayButton(
  buttons: readonly ActorComponent[],
  requested: string,
): ActorComponent | undefined {
  return buttons.find(
    (component) =>
      component.guid === requested || component.sourceId === requested,
  );
}

function resolveOverlayPointerButton(
  world: World,
  actor: Actor,
  requested: string,
): { owner: Actor; button: ActorComponent | undefined } | null {
  const own = liveOverlayButtons(actor);
  if (own.length > 0) {
    const button = requested
      ? findOverlayButton(own, requested)
      : own.length === 1
        ? own[0]
        : undefined;
    if (requested && !button) return null;
    return { owner: actor, button };
  }
  const children = overlayButtonChildren(world, actor);
  if (requested) {
    for (const child of children) {
      const button = findOverlayButton(liveOverlayButtons(child), requested);
      if (button) return { owner: child, button };
    }
    return null;
  }
  const withButtons = children.filter(
    (child) => liveOverlayButtons(child).length > 0,
  );
  if (withButtons.length === 0) return null;
  const owner = withButtons[0]!;
  const buttons = liveOverlayButtons(owner);
  return {
    owner,
    button: buttons.length === 1 ? buttons[0] : undefined,
  };
}

interface SceneLayerOverlayHostDeps {
  overlay: SceneLayerOverlay;
}

/** Script focus targets and Scene Layer Actor Switcher calls. */
export function createSceneLayerOverlayHostBindings(deps: SceneLayerOverlayHostDeps): Pick<ScriptHostServices,
  "switchSceneLayerActor" | "getCurrentSceneLayerActor" | "setFocusTarget" | "clearFocusTarget"> {
  const { overlay } = deps;
  return {
    switchSceneLayerActor: (target, index) => overlay.switchActor(target, index),
    getCurrentSceneLayerActor: (target) => overlay.currentActor(target),
    setFocusTarget: (target) => overlay.setFocus(target),
    clearFocusTarget: (target) => { overlay.clearFocus(target); },
  };
}
