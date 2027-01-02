import { SceneLayerOpacity } from "./scene-layer-opacity";
import { SceneLayerPaintOrder } from "./scene-layer-paint-order";
import { SceneLayerRenderTransforms } from "./scene-layer-render-transforms";
import type { CommandMessage, ControlMessage } from "@haptic/bridge";
import {
  isInteractiveUIControl2DClass,
  isOverlayLayoutClass,
  isOverlayScrollClass,
  isUIControl2DClass,
  isVirtualizedOverlayClass,
  OVERLAY_NAMED_SLOT_CLASS_ID,
  overlayComponentOff,
  overlayLayoutKey,
  sceneLayerLayoutCanvas,
  sceneLayerPlayCanvas,
  sceneLayerView,
  resolvePixelsPerUnit,
  SCENE_LAYER_SPAWN_DEPTH_LIMIT,
  type FocusNavigationSettings,
  type OverlayLayoutCanvas,
  type OverlayLayoutRect,
  type PixelMatchedContext,
  type SceneLayerRect,
  type OverlaySafeAreaInsets,
  type SerializedTransform,
  type Vec3Object,
  type Text2DFontMetricsTable, type Text2DLayoutFonts,
} from "@haptic/core";
import type { InputResolver, RawInputEvent } from "@haptic/input";
import {
  Actor,
  ActorComponent,
  attachSerializedComponents,
  hydrateContainers,
  type SceneActorHooks,
  type SceneLayer,
  type World,
} from "@haptic/object-model";
import type { AudioParticleEmitter } from "./audio-particle-emitter";
import { Joystick2DVectors, type Joystick2DAxisSource } from "./joystick2d-runtime";
import type { OwnerAdmission } from "./owner-admission";
import { drawsAsFirstSent, liveOverlayButtons, overlayButtonHelpers, type RenderCommandEmitter } from "./render-command-emitter";
import { SceneLayerActorSwitchers } from "./scene-layer-actor-switcher";
import { SceneLayerButtonHelpers } from "./scene-layer-button-helpers";
import { SceneLayerButtonStates } from "./scene-layer-button-states";
import { SceneLayerFocusNavigation } from "./scene-layer-focus";
import { focusLayoutEntry, revealFocusedElement } from "./scene-layer-focus-layout";
import { SceneLayerLayout } from "./scene-layer-layout";
import { holdsLayoutDesign, moveBetweenPoses } from "./scene-layer-layout-inputs";
import { SceneLayerTextLayout, type SceneLayerTextReveals } from "./scene-layer-text-layout";
import { SceneLayerStructureChanges } from "./scene-layer-structure-changes";
import { SceneLayerWrites } from "./scene-layer-writes";
import { sceneLayerTurnedOff } from "./scene-layer-turned-off";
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
  /** False in Scene Only (Set Input Mode): no focus, no focus navigation, and 2D Buttons take no press or hover. */
  layersTakeInput: () => boolean;
  /** A layer of a Scene that does not show yet. */
  layerHidden: (layer: SceneLayer) => boolean;
  admission: OwnerAdmission;
  uiControls: UIControls2DRuntime;
  render: Pick<RenderCommandEmitter, "emitMeshAssignment" | "emitOverlayButtonMaterial" | "refreshOverlayButtons" | "flushComponentTransforms">;
  audioParticles: Pick<AudioParticleEmitter, "emitAudio" | "emitParticles">;
  texturePixelSizes: Readonly<Record<string, { width: number; height: number }>>;
  /** The layout fonts the host measured at load; text measures from them. */
  text2dLayoutFonts?: Text2DLayoutFonts;
  /** The host sends the layout fonts after the load (`addText2DLayoutFonts`); layers hold readiness until it does. */
  text2dLayoutFontsPending?: boolean;
  /** The reveal runtime: drawn Rich Text and Size to Revealed reveals, which text layout measures. */
  textReveals?: () => SceneLayerTextReveals | undefined;
  /** The project's design resolution in pixels (`sceneLayerDesignResolution`): a Fullscreen canvas's size. */
  designResolution: { width: number; height: number };
  /** Post-Processing Panels hand the compositor their Material Objects' values. */
  materialParameters: () => Pick<RuntimeMaterialParameters, "captureOverrides" | "resend">;
}

interface SceneLayerOverlayHost {
  stopped(): boolean;
  /** A Save Game boundary holds virtual layout until it commits. */
  saveBoundaryActive(): boolean;
  /** The driver is already removing this actor instance. */
  removing(actor: Actor): boolean;
  /** The world's Pixels per Unit: pixel-matched world cameras frame with it. Layers are in design pixels. */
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
  /** A layout is about to move this actor, and its body with it: what shows it between two physics steps moves too. */
  actorMoving(actor: Actor, to: SerializedTransform): void;
  /** Layout moved these actors for another reason than physics having moved them: their bodies, and those of all they hold, go with them. */
  actorsMoved(actors: readonly Actor[]): void;
  emit(command: CommandMessage): void;
}

const CENTRED_STICKS: Joystick2DAxisSource = { touchAxis: () => 0 };

/** What `SceneLayerOverlay.frameOf` keeps of a layer: what it was worked out from, its view and its layout's canvas. */
interface LayerFrame {
  sizeMode: SceneLayer["canvas"]["sizeMode"];
  rootAnchor: SceneLayer["canvas"]["rootAnchor"];
  scaling: SceneLayer["canvas"]["scaling"];
  customWidth: number;
  customHeight: number;
  /** The output in design pixels; -1 where it frames its own canvas. */
  width: number;
  height: number;
  view: SceneLayerRect;
  layout: OverlayLayoutCanvas;
}

/**
 * Scene Layer overlay: layout and virtualization (Canvas slots following the
 * view from each top-level actor's design pose), the safe area and Play canvas size, pointer, scroll, control and
 * focus input, and Scene Layer Actor Switchers. It realizes a layer's created
 * actors for `SceneLayers` and forgets a removed layer's layout state.
 */
export class SceneLayerOverlay {
  /** Actors of a layer being realized whose visuals have not been sent yet (`realizeActors`). */
  private readonly unsent = new WeakSet<Actor>();
  private readonly layout: SceneLayerLayout;
  private readonly writes: SceneLayerWrites;
  private readonly textLayout: SceneLayerTextLayout;
  private readonly virtualization = new SceneLayerVirtualization();
  /** Layers whose virtualized items are those of their last layout: nothing to spawn or retire until the next one. */
  private readonly virtualized = new Set<string>();
  private readonly postProcessPanels: SceneLayerPostProcessPanels;
  private readonly renderTransforms: SceneLayerRenderTransforms;
  private readonly paintOrder: SceneLayerPaintOrder;
  private readonly opacity: SceneLayerOpacity;
  private actorGuids: ActorGuidIndex | null = null;
  private readonly focus: SceneLayerFocusNavigation;
  /** What the host last heard of `focus.hasFocus` (`sceneLayerFocusHeld`). */
  private sentFocusHeld = false;
  /** The 2D Buttons' Hovered and Pressed, and the state Material they draw. */
  private readonly buttons: SceneLayerButtonStates;
  private readonly buttonHelpers: SceneLayerButtonHelpers;
  /** What the button helpers, paint order and inherited Opacity have yet to hear of the layers' structure. */
  private readonly structure: SceneLayerStructureChanges;
  private readonly joysticks: Joystick2DVectors;
  private readonly switchers: SceneLayerActorSwitchers;
  private applyingLayouts = false;
  /** A property write waits for a layout (`requestLayouts`). */
  private layoutRequested = false;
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
  /** Each layer's canvas and the view of it, while what they are worked out from stays (`frameOf`). */
  private readonly frames = new Map<string, LayerFrame>();
  private spawnDepth = 0;
  private readonly deps: SceneLayerOverlayDeps;
  private readonly host: SceneLayerOverlayHost;
  /**
   * Answers the `blur` under way, between the loss of the focus, which the view knows, and On Focus Leave, which may give
   * the focus back: that the view must hear.
   */
  private answerBlur: (() => void) | null = null;
  /** How many times a form control was given the focus, as the view is told with each (`setUIControl2D.focusCount`). */
  private focusCount = 0;
  /** The count as a press in the view last left the focus with a control: the view knows of all up to it before it is told. */
  private pressedFocusCount = 0;

  constructor(deps: SceneLayerOverlayDeps, host: SceneLayerOverlayHost) {
    this.deps = deps;
    this.host = host;
    this.textLayout = new SceneLayerTextLayout({
      fonts: deps.text2dLayoutFonts,
      fontsPending: deps.text2dLayoutFontsPending,
      requestGlyphs: (requests) => host.emit({ type: "requestText2DGlyphs", requests }),
    }, () => deps.textReveals?.());
    const { world, admission, uiControls } = deps;
    this.writes = new SceneLayerWrites(world);
    this.layout = new SceneLayerLayout(this.writes, (actor, to) => host.actorMoving(actor, to));
    this.structure = new SceneLayerStructureChanges(world);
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
        // Play and Switched to precede the switcher's completion notification.
        const readyOwner = event === "onSceneLayerActorSwitched" && args.currentActor instanceof Actor
          ? args.currentActor : actor;
        admission.run(readyOwner, () =>
          admission.guard(() => host.scripts().invokeEvent(actor.classId, event, actor, args)));
      },
    });
    this.buttons = new SceneLayerButtonStates({
      layersTakeInput: () => deps.layersTakeInput(),
      canRun: (button) => !!button.owner && admission.canTickActor(button.owner),
      findActor: (guid) => world.findActor(guid),
      event: (button, event) => host.scripts().invokeEvent(button.owner!.classId, event, button.owner!, {}, button.guid),
      material: (button) => {
        const slotId = button.owner ? host.slot(button.owner) : undefined;
        if (slotId !== undefined) deps.render.emitOverlayButtonMaterial(button, slotId);
      },
    });
    this.buttonHelpers = new SceneLayerButtonHelpers({ world, slot: (actor) => host.slot(actor), render: deps.render });
    this.focus = new SceneLayerFocusNavigation(world, deps.focusNavigation, {
      canRun: (actor) => admission.canTickActor(actor),
      hidden: (layer) => deps.layerHidden(layer),
      event: (actor, component, event) => {
        if (isUIControl2DClass(component.classId) && (event === "onFocusEnter" || event === "onFocusLeave")) {
          const slotId = host.slot(actor);
          if (event === "onFocusEnter") this.focusCount += 1;
          if (slotId !== undefined) host.emit({ type: "setUIControl2D", slotId, componentId: component.guid,
            uiControl: { classId: component.classId, properties: uiControls.payload(component) },
            ...(event === "onFocusEnter" ? this.focusedState() : { focused: false }) });
        }
        if (event === "onFocusLeave") {
          uiControls.noteList(component, false);
          this.answerBlur?.();
        }
        if (event === "onFocusActivate") uiControls.activate(component);
        if (event === "onFocusEnter" || event === "onFocusLeave") this.buttons.note(component);
        host.scripts().invokeEvent(actor.classId, event, actor, {}, component.guid);
      },
      bounds: (actor, component) => {
        const entry = focusLayoutEntry(this.layout, world, actor, component);
        const visual = entry?.componentId ? world.findActor(entry.actorId)?.components.find((target) => target.guid === entry.componentId) : undefined;
        if (visual && (visual.getVariable("visible") === false || overlayComponentOff(visual.classId, visual.getVariable("enabled")))) return null;
        return entry?.rect;
      },
      activation: (component, held) => this.buttons.activation(component, held),
      adjust: (component, direction) => uiControls.adjust(component, direction),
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
    return sceneLayerPlayCanvas(layer.canvas, { resolution: this.deps.designResolution }, null);
  }

  /**
   * What a pixel-matched camera frames from (`pixelMatchedView`): the design resolution, the output in design pixels
   * (the design size until the host first reports one) and the world's Pixels per Unit, as the renderer frames it.
   */
  pixelMatchContext(): PixelMatchedContext {
    const design = this.deps.designResolution;
    return { design: { ...design }, output: this.outputDesignSize ? { ...this.outputDesignSize } : { ...design },
      pixelsPerUnit: resolvePixelsPerUnit(this.host.pixelsPerUnit()) };
  }

  /** The output in design pixels, which are layer units; null before the host reported a size. */
  private screen(): { width: number; height: number } | null {
    return this.outputDesignSize ? { ...this.outputDesignSize } : null;
  }

  /**
   * What a layer's camera frames at zoom 1 and Camera Location (0, 0) (`sceneLayerView`), as the compositor draws it.
   * A Desired layer's is the one the compositor last measured, the Fullscreen canvas's until then.
   */
  viewBounds(layer: SceneLayer | undefined): SceneLayerRect {
    if (!layer) {
      const canvas = sceneLayerPlayCanvas({ sizeMode: "fullscreen", rootAnchor: "center", customSizePx: { width: 1, height: 1 } },
        { resolution: this.deps.designResolution }, null);
      return sceneLayerView(canvas, { sizeMode: "fullscreen", rootAnchor: "center", scaling: "fitToScreen" }, this.screen());
    }
    // A Layer Component's hosted layer frames its canvas: its target is the canvas (World), or the canvas moves to
    // where the component shows on screen (Screen), which only the renderer knows.
    const measured = !layer.ownerComponent && layer.canvas.sizeMode === "desired" ? this.measuredViews.get(layer.guid) : undefined;
    return measured ?? this.frameOf(layer).view;
  }

  /**
   * `layer`'s canvas, the view of it and what its layout reads of both (`sceneLayerLayoutCanvas`), worked out anew only
   * when its design, its owner or the output's size changed: every tick's layout asks for all three. Nobody writes to them.
   */
  private frameOf(layer: SceneLayer): LayerFrame {
    const { sizeMode, rootAnchor, scaling, customSizePx } = layer.canvas, screen = layer.ownerComponent ? null : this.outputDesignSize;
    const width = screen?.width ?? -1, height = screen?.height ?? -1, held = this.frames.get(layer.guid);
    if (held && held.sizeMode === sizeMode && held.rootAnchor === rootAnchor && held.scaling === scaling && held.customWidth === customSizePx.width &&
      held.customHeight === customSizePx.height && held.width === width && held.height === height) return held;
    const canvas = this.canvasRect(layer);
    const frame: LayerFrame = {
      sizeMode, rootAnchor, scaling, customWidth: customSizePx.width, customHeight: customSizePx.height, width, height,
      view: sceneLayerView(canvas, layer.canvas, screen), layout: sceneLayerLayoutCanvas(canvas, layer.canvas, screen),
    };
    this.frames.set(layer.guid, frame);
    return frame;
  }

  /**
   * What a layer's top-level elements lay out for (`sceneLayerLayoutCanvas`): its design canvas and the view Play shows
   * at the reported screen, never a measured Desired view (anchors would move what it measured). A Layer Component's
   * hosted layer frames its canvas, so nothing moves.
   */
  private layoutCanvas(layer: SceneLayer): OverlayLayoutCanvas {
    return this.frameOf(layer).layout;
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

  /** Spawn and assign a Scene Layer's created actors in bounded passes. */
  *realizeActors(actors: readonly Actor[], checkpoint: () => void): Generator<void, void, unknown> {
    const world = this.deps.world;
    for (const actor of actors) this.unsent.add(actor);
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
    // Laid out before their visuals are first sent: a text or panel its slot sizes would be sent, and built, twice.
    // What the layout itself sends waits for the next one (`applyLayouts`), as does all of it where none may run now or a
    // visual is drawn as it was first sent (`drawsAsFirstSent`).
    const layer = actors[0]?.sceneLayerId ? world.findSceneLayer(actors[0].sceneLayerId) : undefined;
    if (layer && !this.applyingLayouts && !this.host.saveBoundaryActive() && !actors.some((actor) => drawsAsFirstSent(actor, world))) {
      // A control's first payload completes its properties, which the layout keeps as the authored ones.
      for (const actor of actors) for (const component of actor.components) {
        if (!component.destroyed && isUIControl2DClass(component.classId) && component.getVariable("editorOnly") !== true) this.deps.uiControls.payload(component);
      }
      if (this.layOut(layer)) {
        this.renderTransforms.noteLayout();
        // A frame before may have settled the virtualized items of the layer as it was then.
        this.virtualized.delete(layer.guid);
      }
    }
    for (const actor of actors) {
      checkpoint();
      const slotId = this.host.slot(actor);
      this.unsent.delete(actor);
      if (slotId === undefined) continue;
      this.deps.render.emitMeshAssignment(actor, slotId);
      this.layout.noteSent(actor);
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

  /**
   * A layer actor got its render slot, which is no structure change: what is sent per slot, and left it out until now,
   * is sent on it.
   */
  noteSlot(actor: Actor): void {
    this.layout.resend(actor);
    this.paintOrder.noteSlot(actor);
    this.opacity.noteSlot(actor);
    this.buttonHelpers.noteSlot(actor);
  }

  /** A write changed the Opacity of a layer actor's component: the next publish sends what its subtree inherits. */
  noteOpacity(actor: Actor): void {
    this.opacity.noteOpacity(actor);
  }

  /** A write changed what holds a layer actor or its children (a Slot Name): what its subtree inherits follows. */
  noteSeat(actor: Actor): void {
    this.noteOpacity(actor);
    sceneLayerTurnedOff(this.deps.world).note(actor);
  }

  /**
   * A property write needs its layer laid out. Scripts write many in a row (a list filled row by row), so one layout
   * answers them all: a tick's publish, or the end of script work outside a tick (which a paused session never ticks
   * after). What reads a layout in between calls `settleLayouts` first.
   */
  requestLayouts(): void {
    // Written by a virtualized item as a layout creates it: the next publish lays that out.
    if (this.layoutRequested || this.applyingLayouts) return;
    this.layoutRequested = true;
    queueMicrotask(() => this.deps.admission.guard(() => this.settleLayouts()));
  }

  /** Run the layout property writes wait for, if any. */
  private settleLayouts(): void {
    if (this.layoutRequested && !this.host.stopped()) this.applyLayouts();
  }

  /**
   * Physics is about to step or to be asked. A write of a pose layout draws elsewhere (an anchored actor's place on the
   * canvas, a slotted one's) left its body at the pose written: lay it out, so the body is where it is drawn.
   */
  settlePoses(): void {
    if (!this.host.stopped() && !this.applyingLayouts && this.writes.anyPosed((actor) => this.layout.displaces(actor))) this.applyLayouts();
  }

  /** Sends the entries a layer laid out since it last did (by slot; an actor without one waits for it, `noteSlot`) and those it lost. */
  private sendLayout(layerId: string): void {
    const { laid, removed } = this.layout.takeChanges(layerId);
    const entries: Extract<CommandMessage, { type: "sceneLayerLayout" }>["entries"] = [];
    for (const [key, { entry, transform, scrollOrder }] of laid) {
      const slotId = this.host.guidSlot(entry.actorId);
      if (slotId !== undefined) entries.push({ ...entry, slotId, transform, ...(scrollOrder ? { scrollOrder } : {}) });
      // Laid out once more between losing its slot and its destruction (`retireActor`).
      else if (this.deps.world.findActor(entry.actorId)?.destroyQueued) removed.push(key);
    }
    this.host.emit({ type: "sceneLayerLayout", layerId, entries, ...(removed.length > 0 ? { removed } : {}) });
  }

  /** Lay a layer out for the view it shows now; false when nothing its layout reads changed. */
  private layOut(layer: SceneLayer): boolean {
    const view = this.viewBounds(layer);
    // A panel in the world (a Layer Component's Space unless it is Screen) has no notch: the insets are the screen's.
    const inWorld = layer.ownerComponent !== null && layer.ownerComponent.getVariable("space") !== "screen";
    const safeAreaInsets = inWorld ? { left: 0, right: 0, top: 0, bottom: 0 } : {
      left: this.safeAreaInsetsPixels.left * view.width / this.canvasWidth,
      right: this.safeAreaInsetsPixels.right * view.width / this.canvasWidth,
      top: this.safeAreaInsetsPixels.top * view.height / this.canvasHeight,
      bottom: this.safeAreaInsetsPixels.bottom * view.height / this.canvasHeight,
    };
    return this.layout.update(layer.guid, this.layerActors(layer.guid), this.deps.texturePixelSizes, safeAreaInsets, this.textLayout.layout(), this.layoutCanvas(layer)) !== null;
  }

  /** Lay out every Scene Layer, creating or retiring virtualized actors, and send what each laid out. */
  applyLayouts(): void {
    this.layoutRequested = false;
    // Virtual layout creates and retires ordinary UI actors. Their lifecycle
    // must run after restoration, outside the restored-world hook suppression.
    if (this.host.saveBoundaryActive()) { this.layoutDeferred = true; return; }
    if (this.applyingLayouts) return;
    this.applyingLayouts = true;
    const world = this.deps.world;
    try {
      for (const layer of world.getSceneLayers()) {
        let laidOut = this.layOut(layer);
        if (!this.layout.unchanged || !this.virtualized.has(layer.guid) || !this.virtualization.settled(layer.guid)) {
          this.virtualized.delete(layer.guid);
          // Only this layer's actors own its virtual items; the index holds them without scanning the World.
          if (this.virtualization.sync(layer.guid, this.layerActors(layer.guid), this.layout.entries(layer.guid),
            (owner, classId, defaults) => this.spawnActor(owner, classId, defaults),
            (actor) => this.removeActorSubtree(actor), () => this.actorGuidIndex())) {
            // Syncing spawned or retired actors; layerActors re-reads the index they invalidated.
            if (this.layOut(layer)) laidOut = true;
          } else this.virtualized.add(layer.guid);
        }
        if (layer.destroyed) continue;
        // Box sizes and poses are what box render transforms turn about.
        if (laidOut) this.renderTransforms.noteLayout();
        if (this.layout.hasChanges(layer.guid)) this.sendLayout(layer.guid);
      }
      // Every actor stands where it is drawn: the bodies of those a layout moved follow.
      const moved = this.layout.takeMoved();
      if (moved.length > 0) this.host.actorsMoved(moved);
      // Glyphs this pass estimated: the host measures them once and the layouts run again.
      this.textLayout.flushGlyphRequests();
      // A Fill slot resized a text box, control or panel: send those visuals again with their laid-out size.
      for (const [actor, sent] of this.layout.takeResized()) {
        if (actor.destroyed) continue;
        for (const component of actor.components) if (!component.destroyed && isUIControl2DClass(component.classId)) this.deps.uiControls.refresh(component);
        // Sent at that size already, or about to be.
        if (sent || this.unsent.has(actor)) continue;
        const slotId = this.host.slot(actor);
        if (slotId !== undefined) this.deps.render.emitMeshAssignment(actor, slotId);
      }
      this.deps.render.flushComponentTransforms(true);
      const structure = this.structure.take();
      // What a 2D Button turned off or on with itself: whose tap it is, and how it looks.
      for (const component of sceneLayerTurnedOff(world).take()) this.followTurnedOff(component);
      if (this.layout.takeVisibilityChange()) this.buttonHelpers.note();
      this.buttonHelpers.sync(structure);
      // After layout: virtualization may have spawned or retired panel content.
      this.postProcessPanels.sync();
      // Drawn only: never an input of the layout above.
      this.renderTransforms.sync();
      this.paintOrder.sync(structure);
      this.opacity.sync(structure);
    } catch (error) {
      // What was taken may not have been sent.
      this.structure.reset();
      throw error;
    } finally { this.applyingLayouts = false; }
  }

  /** A 2D Button that holds `component` turned it off or on. */
  private followTurnedOff(component: ActorComponent): void {
    const { owner } = component, slotId = owner && !owner.destroyed && !component.destroyed ? this.host.slot(owner) : undefined;
    if (!owner || slotId === undefined) return;
    this.buttonHelpers.noteSlot(owner);
    if (component.classId === "2DButtonComponent") this.deps.render.emitOverlayButtonMaterial(component, slotId);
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

  /** The player's wheel or drag scrolls a box: not one that takes no input by now, which the view had not heard yet. */
  applyPlayerScroll(layerId: string, actorId: string, componentId: string, deltaX: number, deltaY: number): void {
    if (this.layout.entries(layerId).get(overlayLayoutKey(actorId, componentId))?.interactive === false) return;
    this.applyScroll(layerId, actorId, componentId, deltaX, deltaY);
  }

  applyScroll(layerId: string, actorId: string, componentId: string, deltaX: number, deltaY: number): void {
    const actor = this.deps.world.findActor(actorId);
    if (!actor || actor.sceneLayerId !== layerId || !this.deps.admission.canTickActor(actor)) return;
    const component = actor.components.find(c => c.guid === componentId && isOverlayScrollClass(c.classId) && !c.destroyed);
    const state = this.layout.entries(layerId).get(overlayLayoutKey(actorId, componentId))?.scroll;
    if (!component || !state) return;
    const from = { x: state.x, y: state.y };
    component.setVariable("scrollX", Math.max(0, Math.min(state.maxX, state.x + (Number.isFinite(deltaX) ? deltaX : 0))));
    component.setVariable("scrollY", Math.max(0, Math.min(state.maxY, state.y + (Number.isFinite(deltaY) ? deltaY : 0))));
    this.applyLayouts();
    this.closeScrolledList(component, from);
    this.host.publishSnapshot();
  }

  /**
   * `box` scrolled from where it stood: a Dropdown in it closes its open list, for the list is cut
   * by no box and would stay over what lies where its control went out of this one.
   */
  private closeScrolledList(box: ActorComponent, from: { x: number; y: number } | null): void {
    const owner = box.owner!, entries = this.layout.entries(owner.sceneLayerId!), key = overlayLayoutKey(owner.guid, box.guid);
    const to = entries.get(key)?.scroll;
    if (!from || !to || from.x === to.x && from.y === to.y) return;
    this.deps.uiControls.closeList((control) => control.owner?.sceneLayerId === owner.sceneLayerId &&
      !!entries.get(overlayLayoutKey(control.owner!.guid, control.guid))?.scrollAncestors?.includes(key));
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
    this.applyLayouts();
    this.host.syncOverlayPhysics();
  }

  /** The focus may have changed, in a tick or between two: the host hears at once whose the next Tab is. */
  private followFocus(): void {
    if (this.focus.hasFocus !== this.sentFocusHeld) this.tellFocusHeld();
  }

  /** The host hears whose Tab is: on a change, and as the answer to each Tab it sent, after which it takes the focus as held. */
  tellFocusHeld(): void {
    this.sentFocusHeld = this.focus.hasFocus;
    this.host.emit({ type: "sceneLayerFocusHeld", held: this.sentFocusHeld });
  }

  focusNavigate(reverse: boolean): void {
    const focused = this.focus.advance(reverse);
    this.tellFocusHeld();
    const actor = focused?.owner;
    const slotId = actor ? this.host.slot(actor) : undefined;
    // A single remaining target may not transition. Acknowledge it so the host
    // can reopen a text editor after Tab without inventing another focus order.
    if (focused && isUIControl2DClass(focused.classId) && slotId !== undefined) {
      this.host.emit({ type: "setUIControl2D", slotId, componentId: focused.guid,
        uiControl: { classId: focused.classId, properties: this.deps.uiControls.payload(focused) }, ...this.focusedState(), editing: "select" });
    }
  }

  /**
   * What the player did to a form control in the view. Refused in Scene Only, by the host (`refused`) and while the
   * actor may not run: then nothing comes of it, but the view still gets the answer the control waits for. That of a
   * `blur` which took no focus away says that the control still has it.
   */
  control(message: Extract<ControlMessage, { type: "sceneLayerControl" }>): void {
    const actor = this.deps.world.findActor(message.actorGuid);
    if (!actor || actor.destroyed || actor.sceneLayerId !== message.layerId || !actor.sceneLayerId) return;
    const component = actor.components.find((entry) => entry.guid === message.componentId || entry.sourceId === message.componentId);
    if (!component || component.destroyed || !isInteractiveUIControl2DClass(component.classId)) return;
    // The view did it already, also as it lost the input: a pause and Scene Only close the list there.
    if (message.action === "expand" || message.action === "collapse") { this.deps.uiControls.noteList(component, message.action === "expand"); return; }
    const takes = !message.refused && this.deps.layersTakeInput() && this.deps.admission.canTickActor(actor);
    const say = (state: { focusRefused?: true; answers?: number; focused?: true; focusCount?: number }) => {
      const slotId = component.destroyed ? undefined : this.host.slot(actor);
      if (slotId !== undefined) this.host.emit({ type: "setUIControl2D", slotId, componentId: component.guid,
        uiControl: { classId: component.classId, properties: this.deps.uiControls.payload(component) }, ...state });
    };
    // Once: after every update the value, text or blur caused, as the view ignores what it hears of it until then.
    let answered = message.serial === undefined;
    const answer = (state = {}) => { if (!answered) { answered = true; say({ answers: message.serial, ...state }); } };
    if (message.action === "focus") {
      const before = this.focusCount;
      if (takes) { this.focus.setFocus(component); this.followFocus(); }
      // The view drew it as focused at the press.
      if (!this.focus.holds(component)) say({ focusRefused: true });
      else {
        this.pressedFocusCount = this.focusCount;
        // It had the focus already, of which the view may not have heard.
        if (this.focusCount === before) say(this.focusedState());
      }
    } else if (message.action === "blur") {
      // A focus the game gave that the view had not heard of, as after a short Scene Only, is not the one the player left.
      const newer = this.focusCount > Math.max(message.focusCount ?? 0, this.pressedFocusCount);
      if (takes && !newer) {
        this.answerBlur = answer;
        try { this.focus.clearFocus(component); } finally { this.answerBlur = null; }
        this.followFocus();
      } else if (this.focus.holds(component)) answer(this.focusedState());
    } else if (takes) {
      if (message.action === "activate") {
        if (this.focus.getFocused() === component) this.host.scripts().invokeEvent(actor.classId, "onFocusActivate", actor, {}, component.guid);
      } else this.deps.uiControls.input(component, message);
    }
    answer();
  }

  pointer(message: Extract<ControlMessage, { type: "sceneLayerPointer" }>): void {
    const requested =
      typeof message.componentId === "string" ? message.componentId.trim() : "";
    // A hover or press ends on the button it began on, which a script may have moved to another actor since.
    const source = `${message.actorGuid}|${requested}`;
    const begun = this.buttons.begun(message.event, source);
    const actor = begun?.owner ?? this.deps.world.findActor(message.actorGuid);
    if (!actor || actor.destroyed || !actor.sceneLayerId) return;
    if (!this.deps.admission.canTickActor(actor)) return;
    const resolved = begun ? { owner: actor, button: begun } : resolveOverlayPointerButton(this.deps.world, actor, requested);
    if (!resolved) return;
    if (resolved.button) {
      // A button keeps its Hovered and Pressed from these events, and runs them only while it takes input.
      if (message.event === "onPressStart" && this.buttons.takesInput(resolved.button)) { this.focus.setFocus(resolved.button); this.followFocus(); }
      this.buttons.pointer(resolved.button, message.event, source);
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
    // Scene Only: the sticks are Scene Layer controls, so they read centred whatever the host last sent.
    this.joysticks.tick(this.deps.layersTakeInput() ? input : CENTRED_STICKS);
  }

  /** This tick's focus navigation input. */
  tickFocus(events: readonly RawInputEvent[], device: InputResolver, dt: number): void {
    // Scene Only: the focused control loses focus (and a held activation ends without a Click), and nothing navigates.
    this.focus.tick(events, device, dt, this.deps.layersTakeInput());
    this.followFocus();
    // A button that stopped taking input (Is Enabled, Visibility) ends its press; changed states send their Material.
    this.buttons.tick();
  }

  /**
   * A Scene Layer component's property changed: its layer lays out, a scroll at once, to write the clamped one back, and
   * a virtualized container at once, as its graph may go on to the items this makes. True when the component is the
   * overlay's own (layout), so nothing else refreshes.
   */
  refreshComponent(owner: Actor, component: ActorComponent, propertyName?: string): boolean {
    if (!owner.sceneLayerId) return false;
    if (component.classId === "2DButtonComponent") this.buttonHelpers.noteButton(owner);
    // Which button a tap on a disabled button or joystick goes to.
    if (propertyName === "enabled" && (component.classId === "2DButtonComponent" || component.classId === "2DJoystickComponent")) this.buttonHelpers.noteSlot(owner);
    if (component.classId === OVERLAY_NAMED_SLOT_CLASS_ID && propertyName === "slotName") this.noteSeat(owner);
    if (isOverlayScrollClass(component.classId) &&
      (propertyName === "scroll.offset" || propertyName === "scrollX" || propertyName === "scrollY")) {
      const laidOut = this.layout.entries(owner.sceneLayerId).get(overlayLayoutKey(owner.guid, component.guid))?.scroll;
      const from = laidOut ? { x: laidOut.x, y: laidOut.y } : null;
      this.applyLayouts();
      this.closeScrolledList(component, from);
      const scroll = this.scrollOffset(component);
      if (scroll) { component.setVariable("scrollX", scroll.x); component.setVariable("scrollY", scroll.y); }
    } else if (isVirtualizedOverlayClass(component.classId)) this.applyLayouts();
    else this.requestLayouts();
    return isOverlayLayoutClass(component.classId);
  }

  /** A form control's property changed, which `UIControls2DRuntime` has sent: its layer lays out, and Enabled says whether a tap on it goes to the button that holds it. */
  refreshControl(owner: Actor, propertyName?: string): void {
    if (propertyName === undefined || propertyName === "enabled") this.buttonHelpers.noteSlot(owner);
    this.requestLayouts();
  }

  /** Where the last layout placed a live layer actor for the view (its entry's rectangle, layer units); null before it or for anything else. */
  layoutRect(target: unknown): OverlayLayoutRect | null {
    if (!(target instanceof Actor) || target.destroyed || !target.sceneLayerId) return null;
    this.settleLayouts();
    const rect = this.layout.entries(target.sceneLayerId).get(overlayLayoutKey(target.guid))?.rect;
    return rect ? { ...rect } : null;
  }

  /**
   * A place on the design canvas as the view draws it for a live layer actor (`drawn`), or back: the place goes with the
   * actor, from its design pose to the pose layout gives it, so a stretch that scales the actor scales about it. Laid out
   * first, a move this frame included. The place itself where layout moved nothing (a child stands where it is drawn
   * already); null for anything else.
   */
  convertCanvasLocation(target: unknown, location: Readonly<Vec3Object>, drawn: boolean): Vec3Object | null {
    if (!(target instanceof Actor) || target.destroyed || !target.sceneLayerId) return null;
    if (!this.host.stopped()) this.applyLayouts();
    return holdsLayoutDesign(target)
      ? drawn ? moveBetweenPoses(location, target.scriptTransform, target.transform) : moveBetweenPoses(location, target.transform, target.scriptTransform)
      : { x: location.x, y: location.y, z: location.z };
  }

  /** Where the last layout let a scrolling box stand (Get Scroll X / Y); null before it or for any other component. */
  scrollOffset(component: ActorComponent): { x: number; y: number } | null {
    const owner = component.owner;
    if (!owner?.sceneLayerId || !isOverlayScrollClass(component.classId)) return null;
    this.settleLayouts();
    return this.layout.entries(owner.sceneLayerId).get(overlayLayoutKey(owner.guid, component.guid))?.scroll ?? null;
  }

  /** Show a Scene Layer Actor Switcher's entry (script `Switch Scene Layer Actor`). */
  switchActor(target: unknown, index: unknown): Actor | null {
    return this.switchers.switchTo(target, index);
  }

  currentActor(target: unknown): Actor | null {
    return this.switchers.current(target);
  }

  setFocus(target: unknown): boolean {
    if (!this.deps.layersTakeInput()) return false;
    // Laid out first: what the graph has just shown can take the focus, and scrolls into view from its place.
    this.applyLayouts();
    const given = this.focus.setFocus(target);
    this.followFocus();
    return given;
  }

  clearFocus(target: unknown): void {
    this.focus.clearFocus(target);
    this.followFocus();
  }

  /** Begin Editing: a 2D Text Input takes the focus and the host opens its editor, as for a tap. A read-only field has no editor. */
  beginEditing(target: unknown): boolean {
    if (!(target instanceof ActorComponent) || target.classId !== "2DTextInputComponent") return false;
    if (this.deps.uiControls.payload(target).readOnly || !this.setFocus(target)) return false;
    this.emitEditing(target, "caret");
    return true;
  }

  /** End Editing: the host confirms the edit as Enter does, if it is editing the field, so the text arrives as a commit. A field edited by a tap need not have the focus. */
  endEditing(target: unknown): void {
    if (target instanceof ActorComponent && target.classId === "2DTextInputComponent" && !target.destroyed) this.emitEditing(target, "end");
  }

  /** Focus navigation activated the focused text or number: the host opens its editor, as Enter does, or confirms the one that is open. */
  toggleEditing(component: ActorComponent): void { this.emitEditing(component, "toggle"); }

  /** What the view is told of the form control that has the focus. */
  private focusedState(): { focused: true; focusCount: number } { return { focused: true, focusCount: this.focusCount }; }

  private emitEditing(component: ActorComponent, editing: "caret" | "end" | "toggle"): void {
    const slotId = component.owner ? this.host.slot(component.owner) : undefined;
    if (slotId !== undefined) this.host.emit({ type: "setUIControl2D", slotId, componentId: component.guid,
      uiControl: { classId: component.classId, properties: this.deps.uiControls.payload(component) }, ...(editing === "end" ? {} : this.focusedState()), editing });
  }

  /** Drop a removed layer's layout, virtualization and focus state. */
  forget(layerGuid: string): void {
    this.measuredViews.delete(layerGuid);
    this.frames.delete(layerGuid);
    this.layout.remove(layerGuid);
    this.virtualization.remove(layerGuid);
    this.virtualized.delete(layerGuid);
    this.postProcessPanels.forget(layerGuid);
    this.focus.refresh();
  }

  /** The driver begins removing this actor, or it was destroyed: release its switcher selection and what it was laid out at. */
  retireActor(actor: Actor): void {
    this.switchers.retire(actor);
    this.layout.retire(actor);
  }

  /** Stop: clear focus, then every layer's layout and virtualization. */
  clear(): void {
    this.focus.clearFocus();
    this.layout.clear();
    this.virtualization.clear();
    this.virtualized.clear();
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
      hydrateContainers(variables, world.classRegistry.inheritedVariables(classId));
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
  const button = requested ? findOverlayButton(own, requested) : own.length === 1 ? own[0] : undefined;
  if (button || own.length > 0 && !requested) return { owner: actor, button };
  const helpers = overlayButtonHelpers(world, actor);
  const helper = requested ? findOverlayButton(helpers, requested) : helpers[0];
  if (!helper?.owner) return null;
  const several = !requested && helpers.some((other) => other !== helper && other.owner === helper.owner);
  return { owner: helper.owner, button: several ? undefined : helper };
}

interface SceneLayerOverlayHostDeps {
  overlay: SceneLayerOverlay;
}

/** Script focus targets, layout reads and Scene Layer Actor Switcher calls. */
export function createSceneLayerOverlayHostBindings(deps: SceneLayerOverlayHostDeps): Pick<ScriptHostServices,
  "switchSceneLayerActor" | "getCurrentSceneLayerActor" | "setFocusTarget" | "clearFocusTarget" | "beginTextEditing" | "endTextEditing" | "requestSceneLayerLayout" | "sceneLayerLayoutRect" | "convertCanvasLocation" | "sceneLayerScrollOffset"> {
  const { overlay } = deps;
  return {
    requestSceneLayerLayout: (slotted) => {
      if (slotted) overlay.noteSeat(slotted);
      overlay.requestLayouts();
    },
    sceneLayerLayoutRect: (target) => overlay.layoutRect(target),
    convertCanvasLocation: (target, location, drawn) => overlay.convertCanvasLocation(target, location, drawn),
    sceneLayerScrollOffset: (component) => overlay.scrollOffset(component),
    switchSceneLayerActor: (target, index) => overlay.switchActor(target, index),
    getCurrentSceneLayerActor: (target) => overlay.currentActor(target),
    setFocusTarget: (target) => overlay.setFocus(target),
    clearFocusTarget: (target) => { overlay.clearFocus(target); },
    beginTextEditing: (target) => overlay.beginEditing(target),
    endTextEditing: (target) => { overlay.endEditing(target); },
  };
}
