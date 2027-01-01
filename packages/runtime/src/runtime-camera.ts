import type { CommandMessage } from "@haptic/bridge";
import {
  DEFAULT_CAMERA_FAR_CLIP,
  DEFAULT_CAMERA_NEAR_CLIP,
  UNITS_PER_METRE,
  cameraViewFromLens,
  deprojectViewRay,
  layerComponentQuadCentre,
  layerComponentRayHit,
  layerComponentScreenCanvasPoint,
  layerComponentScreenPoint,
  layerComponentViewDistance,
  parseLayerComponentProperties,
  projectViewPoint,
  type CameraView,
  type CursorRay,
  pixelMatchedDesignFrame,
  pixelMatchedView,
  sceneDefaultCameraActor,
  sceneLayerCanvasToLayer,
  sceneLayerViewBounds,
  DEFAULT_LAYER_CAMERA_STATE,
  TWO_D_Z_ORDER_LIMIT,
  WORLD_LAYER_CAMERA_DISTANCE,
  cameraFitsTwoDDepth,
  cameraProjectionMode,
  withTwoDDepthReach,
  type DrawnCameraView,
  type LayerCameraState,
  type SerializedScene,
  DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE,
} from "@haptic/core";
import type { ResolvedInputTick } from "@haptic/input";
import type { Actor, ActorComponent, SceneLayer, World } from "@haptic/object-model";
import { actorChainWorldTransform } from "./actor-world-transform";
import { componentWorldTransform } from "./tween-transforms";
import { actorFromIlluminationTarget } from "./runtime-host-render";
import type { RuntimePhysicsWorlds } from "./runtime-physics-worlds";
import type { RuntimeSubsystem } from "./runtime-subsystems";
import type { SceneLayerOverlay } from "./scene-layer-overlay";

/** The Scene Layer camera's distance in front of the layer plane (`SceneLayerCompositor`'s HUD camera at z = -10). */
const SCENE_LAYER_CAMERA_DISTANCE = 10;

/** A Layer Component projection that lands on no canvas. */
const LAYER_COMPONENT_MISS = () => ({ hit: false, layerLocation: { x: 0, y: 0 }, canvasPosition: { x: 0, y: 0 }, distance: 0 });

/** A non-finite coordinate (or a missing one) reads as 0. */
function finiteOrZero(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** A projection that casts no ray: a finger that is not down, or a point off a Layer Component's canvas. */
function noProjection() {
  return {
    hit: false, location: null, normal: null, distance: 0, actorId: null, bodyId: null,
    worldOrigin: { x: 0, y: 0, z: 0 }, worldDirection: { x: 0, y: 0, z: 0 },
  };
}

interface RuntimeCameraHost {
  world(): World;
  /** The main Scene, for its Default Camera, per-camera possession options and Layer Camera bounds. */
  playScene(): SerializedScene | undefined;
  frameId(): number;
  /** The render slot this actor's own commands target. */
  slot(actor: Actor): number | undefined;
  /** The actor holding this render slot, if any. */
  slotOwner(slotId: number): Actor | undefined;
  /** The slot of the live actor with this guid. */
  guidSlot(guid: string): number | undefined;
  /** The cursor of the most recent resolved input tick. */
  cursor(): ResolvedInputTick["cursor"];
  /** The touches of the most recent resolved input tick. */
  touches(): ResolvedInputTick["touches"];
  /** The cursor and touches the Scene's side read in that tick (`RuntimeInputMode`): Scene projections start from them. */
  sceneCursor(): ResolvedInputTick["cursor"];
  sceneTouches(): ResolvedInputTick["touches"];
  overlay(): Pick<SceneLayerOverlay, "canvasSize" | "viewBounds" | "pixelMatchContext">;
  /** Pixel-Perfect Mode with Nearest Texture Filtering: orthographic cameras are pixel-matched (`pixelMatchedView`). */
  pixelMatchedCameras?: boolean;
  physics(): Pick<RuntimePhysicsWorlds, "main" | "layer" | "kind">;
  /** False strips Project Cursor and Touch to Scene's debug lines whatever `drawDebug` says; true when omitted. */
  traceDebugDraw?: boolean;
  warn(message: string): void;
  emit(command: CommandMessage): void;
}

function liveCameraComponent(actor: Actor, chosen?: ActorComponent | null): ActorComponent | null {
  if (chosen && chosen.owner === actor && !chosen.destroyed) return chosen;
  return actor.components.find((component) => component.classId === "CameraComponent" && !component.destroyed) ?? null;
}

/**
 * Camera possession and cursor projection for the runtime driver. The main
 * Scene's view is its Layer Camera until a camera actor is possessed: the
 * Scene's Default Camera when it starts (else an authored
 * `attemptPossessViewTarget` camera), or a script `Possess Camera`. Possess
 * Camera with None, or with an actor that has no Camera component, and a
 * possessed actor that goes away all return the view to the Layer Camera.
 * Also `Project Cursor to Scene` and `Project Touch to Scene` through
 * whichever camera is in view (through a Scene Layer's own camera for that
 * layer's scripts). Its `releaseSlot` hook forgets a possession whose slot was
 * released.
 */
export class RuntimeCamera implements RuntimeSubsystem {
  /** A script `Possess Camera` outranks the authored start camera. */
  private possessedByScript = false;
  private possessedSlotId: number | null = null;
  /** The possessed actor's Camera component a script or Attempt Possess View Target chose; null looks through its first. */
  private chosenCamera: ActorComponent | null = null;
  private readonly host: RuntimeCameraHost;

  constructor(host: RuntimeCameraHost) { this.host = host; }

  /** The view the renderer last drew through a possessed camera (`gameView`); null before one is reported. */
  private drawnView: DrawnCameraView | null = null;

  releaseSlot(slotId: number): void {
    // The slot's next owner is drawn afresh before its view counts.
    if (this.drawnView?.slotId === slotId) this.drawnView = null;
    if (this.possessedSlotId !== slotId) return;
    this.possessedSlotId = null;
    this.chosenCamera = null;
  }

  /** A new main Scene owns its own camera choice. */
  resetPossession(): void {
    this.possessedByScript = false;
    this.possessedSlotId = null;
    this.chosenCamera = null;
    this.drawnView = null;
  }

  /**
   * The view Play drew through a possessed camera, which the host reports after each world draw that changed it.
   * Cursor and touch projection cast through it while it is the possessed camera's.
   */
  setDrawnView(view: DrawnCameraView | null): void {
    this.drawnView = view;
  }

  /**
   * The Scene's start camera, after every actor has spawned so the slots
   * exist: the Default Camera, else the first camera opted in with
   * `attemptPossessViewTarget`; neither leaves the Layer Camera in view. A
   * Possess Camera that already ran for this Scene wins.
   */
  possessStartCamera(): void {
    if (this.possessedByScript) return;
    const start = this.startCamera();
    if (start) this.lookThrough(start.actor, start.slotId, start.component);
  }

  /** The actor the main Scene's view looks through now, or will once `possessStartCamera` runs; null for the Layer Camera. */
  startViewActor(): Actor | null {
    return this.possessedByScript ? this.cameraActor() : this.startCamera()?.actor ?? null;
  }

  private startCamera(): { actor: Actor; slotId: number; component: ActorComponent | null } | null {
    const scene = this.host.playScene();
    if (!scene) return null;
    const candidates: { guid: string; componentId?: string }[] = [];
    const defaultActor = sceneDefaultCameraActor(scene);
    if (defaultActor) candidates.push({ guid: defaultActor.id });
    for (const actor of scene.actors) {
      const opted = actor.components.find((component) =>
        component.classId === "CameraComponent" && component.properties.attemptPossessViewTarget === true);
      if (opted) candidates.push({ guid: actor.id, componentId: opted.id });
    }
    for (const { guid, componentId } of candidates) {
      const slotId = this.host.guidSlot(guid);
      if (slotId === undefined) continue;
      const live = this.host.slotOwner(slotId);
      if (!live || !liveCameraComponent(live)) continue;
      return { actor: live, slotId, component: componentId === undefined ? null : live.components.find((component) => component.guid === componentId) ?? null };
    }
    return null;
  }

  /**
   * Script and console `Possess Camera`, and a Camera component's own Possess,
   * which looks through that component. None returns the view to the Scene's
   * Layer Camera; so does an actor without a Camera component (with a warning).
   */
  possess(target: unknown, blend?: { seconds: number; curve: string }): void {
    const actor = actorFromIlluminationTarget(target);
    this.possessedByScript = true;
    // Possess Camera With Blend: only a positive blend time eases; anything else cuts like Possess Camera.
    const eased = blend && Number.isFinite(blend.seconds) && blend.seconds > 0 ? { blend: { seconds: blend.seconds, curve: String(blend.curve) } } : {};
    if (actor && !actor.destroyed && liveCameraComponent(actor)) {
      const slotId = this.host.slot(actor);
      if (slotId === undefined) return;
      this.lookThrough(actor, slotId, target === actor ? null : target as ActorComponent, eased);
      return;
    }
    if (actor) this.host.warn(`Possess Camera: "${actor.getVariable("name") ?? actor.guid}" has no Camera component, so the view returns to the Layer Camera.`);
    if (this.possessedSlotId === null) return;
    this.possessedSlotId = null;
    this.chosenCamera = null;
    this.host.emit({ type: "possessCamera", slotId: null, ...eased });
  }

  /** Looks through `chosen` when it is a Camera component, else through the actor's first. */
  private lookThrough(actor: Actor, slotId: number, chosen: ActorComponent | null, eased: { blend?: { seconds: number; curve: string } } = {}): void {
    const before = this.cameraComponent();
    this.possessedSlotId = slotId;
    this.chosenCamera = chosen?.classId === "CameraComponent" && !chosen.destroyed ? chosen : null;
    const camera = liveCameraComponent(actor, this.chosenCamera);
    // Another camera of the same actor: what its slot drew last is not this camera's view.
    if (camera !== before) this.drawnView = null;
    this.host.emit({
      type: "possessCamera", slotId,
      ...(camera && camera !== liveCameraComponent(actor) ? { componentId: camera.guid } : {}),
      ...eased,
    });
  }

  /** The possessed actor the main Scene's view looks through, or null while the Layer Camera is in view. */
  cameraActor(): Actor | null {
    if (this.possessedSlotId == null) return null;
    // A slot has one owner, so ask the table instead of scanning the World:
    // it counts while it is still a live World actor and the slot is its own.
    const actor = this.host.slotOwner(this.possessedSlotId);
    if (!actor || actor.destroyed || this.host.slot(actor) !== this.possessedSlotId || this.host.world().findActor(actor.guid) !== actor) return null;
    return liveCameraComponent(actor) ? actor : null;
  }

  /** The Camera component the view looks through: the chosen one, else the possessed actor's first; null while the Layer Camera is in view. */
  cameraComponent(): ActorComponent | null {
    const actor = this.cameraActor();
    return actor ? liveCameraComponent(actor, this.chosenCamera) : null;
  }

  /** The main Scene's Layer Camera pose, the default before a Scene exists. */
  private layerCameraState(): Readonly<LayerCameraState> {
    return this.host.world().currentScene?.camera.state ?? DEFAULT_LAYER_CAMERA_STATE;
  }

  projectCursorToScene(
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
  ) {
    return this.projectPointToScene(this.host.sceneCursor(), channel, options);
  }

  /** A finger that is not down this tick hits nothing and casts no ray. */
  projectTouchToScene(
    finger: number,
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
  ) {
    const touch = this.host.sceneTouches().find((entry) => entry.Finger === finger);
    return touch ? this.projectPointToScene(touch.Position, channel, options) : noProjection();
  }

  private touch(finger: number) {
    return this.host.touches().find((touch) => touch.Finger === finger);
  }

  /**
   * A ray from the camera in view through `point`, in CSS pixels from the game view canvas's top-left corner (the
   * same unit as `canvasSize`): through the view Play drew while it is the possessed camera's, else through the
   * Camera component's own world pose (its Spring Arm socket and attachment included) and authored lens.
   */
  private possessedCameraRay(camera: Actor, component: ActorComponent, point: { x: number; y: number }) {
    const canvas = this.host.overlay().canvasSize();
    return deprojectViewRay(point, canvas, this.possessedCameraView(camera, component));
  }

  /**
   * The possessed camera's view: as Play last drew it, else its Camera component's pose and lens at the canvas's
   * aspect. An orthographic camera in a 2D Scene draws with planes fitted to the content, so its rays reach every
   * Z-Order within `TWO_D_Z_ORDER_LIMIT` (`withTwoDDepthReach`) whatever its Near Clip and Far Clip.
   */
  private possessedCameraView(camera: Actor, component: ActorComponent): CameraView {
    const drawn = this.drawnView;
    const viewportMode = this.host.playScene()?.viewportMode;
    const projection = cameraProjectionMode(viewportMode, component.getVariable("projectionMode"));
    const fitted = cameraFitsTwoDDepth(viewportMode, projection);
    if (drawn && drawn.slotId === this.possessedSlotId) return fitted ? withTwoDDepthReach(drawn) : drawn;
    const canvas = this.host.overlay().canvasSize();
    const findActor = (guid: string) => this.host.world().findActor(guid);
    const pose = componentWorldTransform(component, findActor) ?? actorChainWorldTransform(camera, findActor) ?? camera.transform;
    const view = cameraViewFromLens({
      position: pose.position, rotation: pose.rotation,
      lens: {
        projectionMode: projection,
        fieldOfView: Number(component.getVariable("fieldOfView") ?? 60),
        orthographicSize: this.orthographicHalfHeight(Number(component.getVariable("orthographicSize") ?? DEFAULT_CAMERA_ORTHOGRAPHIC_SIZE)),
        nearClip: Number(component.getVariable("nearClip") ?? DEFAULT_CAMERA_NEAR_CLIP),
        farClip: Number(component.getVariable("farClip") ?? DEFAULT_CAMERA_FAR_CLIP),
      },
    }, canvas.width / Math.max(1, canvas.height));
    return fitted ? withTwoDDepthReach(view) : view;
  }

  /** A ray from the camera in view through `point`, in game view CSS pixels. */
  private projectPointToScene(
    point: { x: number; y: number },
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
  ) {
    const camera = this.cameraActor();
    const component = this.cameraComponent();
    let ray: { origin: { x: number; y: number; z: number }; end: { x: number; y: number; z: number }; direction: { x: number; y: number; z: number } };
    const flat = this.host.physics().kind === "2d";
    if (!camera || !component) {
      const layer = this.layerCameraRay(point);
      // A 2D world is asked at one point, so the ray may start at the Layer Camera's own position.
      ray = flat ? { ...layer, origin: { ...layer.origin, z: -WORLD_LAYER_CAMERA_DISTANCE } } : layer;
    } else {
      ray = this.possessedCameraRay(camera, component, point);
    }
    // Same freshness as Line Trace: bodies as of the last step plus call-time
    // pose writes and component refreshes. Actors spawned, destroyed or
    // reparented earlier this tick reach the ray after the next step, so a
    // script aiming every tick does not pay a whole-world pass per call.
    const hit = flat ? this.planeHit(ray, channel) : this.host.physics().main.lineTrace(ray.origin, ray.end, { channel, passStartInside: true });
    const drawDebug = this.host.traceDebugDraw !== false && options?.drawDebug === true;
    if (drawDebug) {
      const duration =
        typeof options?.duration === "number" && Number.isFinite(options.duration)
          ? options.duration
          : 0;
      const end =
        hit.hit === true && hit.location ? hit.location : ray.end;
      // The script receives these vectors too; copy them so the queued command
      // keeps this call's values (commands are cloned when the worker flushes).
      this.host.emit({
        type: "debugDraw",
        kind: "line",
        start: { ...ray.origin },
        end: { ...end },
        thickness: 1,
        color: { x: 1, y: 0, z: 0, w: 1 },
        duration,
        frameId: this.host.frameId(),
      });
      if (hit.hit === true && hit.location) {
        this.host.emit({
          type: "debugDraw",
          kind: "square",
          center: { ...hit.location },
          size: 0.16 * UNITS_PER_METRE,
          color: { x: 0, y: 1, z: 0, w: 1 },
          duration,
          frameId: this.host.frameId(),
        });
      }
    }
    return {
      ...hit,
      worldOrigin: ray.origin,
      worldDirection: ray.direction,
    };
  }

  /**
   * The half-height an orthographic camera with `orthographicSize` shows, as the renderer frames it: the authored size,
   * or its pixel-matched view's (`pixelMatchedView`).
   */
  orthographicHalfHeight(orthographicSize: number): number {
    if (!this.host.pixelMatchedCameras) return orthographicSize;
    return pixelMatchedView(2 * orthographicSize, this.host.overlay().pixelMatchContext()).height / 2;
  }

  /**
   * Half the height an orthographic camera with `orthographicSize` shows over the design resolution: the size itself,
   * or with pixel-matched cameras its whole ratio's (`pixelMatchedDesignFrame`), whatever the output's extension, so
   * Set Orthographic Size with it picks the same ratio again.
   */
  designHalfHeight(orthographicSize: number): number {
    if (!this.host.pixelMatchedCameras) return orthographicSize;
    return pixelMatchedDesignFrame(2 * orthographicSize, this.host.overlay().pixelMatchContext()).height / 2;
  }

  /**
   * What the Layer Camera frames at zoom 1, as the renderer frames it (`layerCameraHalfSize`): its Width × Height
   * fitted to the canvas, or pixel-matched (the zoom picks the whole ratio, so this is the zoomed view times the zoom).
   */
  layerCameraViewBounds(): { width: number; height: number } {
    const canvas = this.host.overlay().canvasSize();
    const authored = this.host.playScene()?.settings.cameraBounds2D;
    if (!this.host.pixelMatchedCameras) return sceneLayerViewBounds(authored, canvas.width / Math.max(1, canvas.height));
    const context = this.host.overlay().pixelMatchContext();
    const zoom = this.layerCameraState().zoom > 0 ? this.layerCameraState().zoom : 1;
    const fitted = sceneLayerViewBounds(authored, context.design.width / Math.max(1, context.design.height));
    const view = pixelMatchedView(fitted.height / zoom, context);
    return { width: view.width * zoom, height: view.height * zoom };
  }

  /**
   * The ray through `screen` from the Scene's Layer Camera: the point under it on the XY plane (Layer Camera Width ×
   * Height widened to the canvas aspect, then the camera's zoom, roll and centre, as Play draws it), cast along +Z
   * across the whole supported Z-Order range, world Z −`TWO_D_Z_ORDER_LIMIT` … `TWO_D_Z_ORDER_LIMIT`, so it starts
   * behind the camera's own depth.
   */
  private layerCameraRay(screen: { x: number; y: number }) {
    const canvas = this.host.overlay().canvasSize();
    const bounds = this.layerCameraViewBounds();
    const point = sceneLayerCanvasToLayer(screen.x, screen.y, canvas.width, canvas.height, bounds, this.layerCameraState());
    // The Layer Camera's planes are fitted to the content (`ortho-depth-fit.ts`): its ray reaches every Z-Order the
    // fit keeps apart (`withTwoDDepthReach`).
    return {
      origin: { x: point.x, y: point.y, z: -TWO_D_Z_ORDER_LIMIT },
      end: { x: point.x, y: point.y, z: TWO_D_Z_ORDER_LIMIT },
      direction: { x: 0, y: 0, z: 1 },
    };
  }

  /**
   * A 2D world lies on the plane Z 0 and has no depth to cast along: the colliders containing the point where the ray
   * crosses that plane answer. A ray that never crosses it hits nothing.
   */
  private planeHit(ray: CursorRay, channel?: string) {
    const { origin, end, direction } = ray;
    const crosses = direction.z !== 0 && origin.z * end.z <= 0;
    const distance = crosses ? -origin.z / direction.z : 0;
    const point = { x: origin.x + direction.x * distance, y: origin.y + direction.y * distance, z: 0 };
    const overlap = crosses ? this.host.physics().main.sphereOverlap(point, 0, { channel }) : null;
    const actorId = overlap?.actorIds[0];
    if (!overlap || !actorId) return { hit: false, location: null, normal: null, distance: 0, actorId: null, bodyId: null };
    return {
      hit: true, location: point, normal: { x: 0, y: 0, z: direction.z > 0 ? -1 : 1 }, distance, actorId, bodyId: overlap.bodyIds[0] ?? null,
    };
  }

  /**
   * The view the main Scene is drawn through, as a projection (`CameraView`): the possessed camera's view as Play last
   * drew it (else its Camera component's pose and lens at the canvas's aspect), or the Layer Camera's orthographic view.
   * `deprojectViewRay` through it is the ray Project Cursor to Scene casts.
   */
  currentView(): CameraView {
    const camera = this.cameraActor();
    const component = this.cameraComponent();
    if (camera && component) return this.possessedCameraView(camera, component);
    // The Layer Camera: its view (Width × Height fitted to the canvas, over its zoom), rolled, at its location.
    const bounds = this.layerCameraViewBounds();
    const state = this.layerCameraState();
    const zoom = state.zoom > 0 ? state.zoom : 1;
    const half = (state.rotation * Math.PI) / 360;
    return withTwoDDepthReach({
      position: { x: state.x, y: state.y, z: -WORLD_LAYER_CAMERA_DISTANCE },
      rotation: { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) },
      projection: "orthographic",
      scaleX: (2 * zoom) / Math.max(1e-9, bounds.width),
      scaleY: (2 * zoom) / Math.max(1e-9, bounds.height),
      offsetX: 0, offsetY: 0,
      near: 0, far: 0,
    });
  }

  /** The ray through `point` (game view CSS pixels) from the view the main Scene is drawn through. */
  viewRay(point: { x: number; y: number }): CursorRay {
    return deprojectViewRay(point, this.host.overlay().canvasSize(), this.currentView());
  }

  /**
   * Project World to Screen: where `worldLocation` shows through the view the main Scene is drawn with, in game view
   * CSS pixels (the cursor's). Behind a perspective view means at or behind its position; behind an orthographic view,
   * behind both its position and its near plane, so a 2D view, whose planes reach every Z-Order, has nothing behind it.
   * A point behind projects mirrored through the view's centre.
   */
  projectWorldToScreen(worldLocation: { x: number; y: number; z: number }): { screenPosition: { x: number; y: number }; behindCamera: boolean } {
    const view = this.currentView();
    const point = { x: finiteOrZero(worldLocation?.x), y: finiteOrZero(worldLocation?.y), z: finiteOrZero(worldLocation?.z) };
    const projected = projectViewPoint(point, this.host.overlay().canvasSize(), view);
    const behindCamera = view.projection === "perspective"
      ? !(projected.depth > 0)
      : projected.depth < Math.min(0, Number.isFinite(view.near) ? view.near : 0);
    return { screenPosition: { x: finiteOrZero(projected.x), y: finiteOrZero(projected.y) }, behindCamera };
  }

  /**
   * Deproject Screen to World: the ray through `screenPosition` (game view CSS pixels) that Project Cursor to Scene
   * casts, from the near plane. `worldLocation` is where it crosses the 2D plane (Z 0) in a 2D Scene, else its origin.
   */
  deprojectScreenToWorld(screenPosition: { x: number; y: number }) {
    const ray = this.viewRay({ x: finiteOrZero(screenPosition?.x), y: finiteOrZero(screenPosition?.y) });
    const { origin, direction } = ray;
    const onPlane = this.host.playScene()?.viewportMode === "2d" && Math.abs(direction.z) > 1e-9;
    const along = onPlane ? -origin.z / direction.z : 0;
    const worldLocation = onPlane
      ? { x: origin.x + direction.x * along, y: origin.y + direction.y * along, z: 0 }
      : { ...origin };
    return { worldOrigin: { ...origin }, worldDirection: { ...direction }, worldLocation };
  }

  /**
   * Project Cursor to Layer Component (and Touch, with a finger's position): where `point` lands on a Layer
   * Component's canvas, as the last frame showed it. World: the cursor ray meets the component's quad, unless a nearer
   * physics body blocks it. Screen: the canvas sits on screen with its pivot where the component projects, one design
   * pixel per output design pixel. `layerLocation` is in the hosted layer's units, where its Layer Camera shows
   * that point, `canvasPosition` in design pixels from the canvas's top left.
   */
  projectCursorToLayerComponent(component: ActorComponent, layer: SceneLayer | null) {
    return this.projectPointToLayerComponent(component, layer, this.host.cursor());
  }

  projectTouchToLayerComponent(component: ActorComponent, layer: SceneLayer | null, finger: number) {
    const touch = this.touch(finger);
    return touch ? this.projectPointToLayerComponent(component, layer, touch.Position) : LAYER_COMPONENT_MISS();
  }

  private projectPointToLayerComponent(component: ActorComponent, layer: SceneLayer | null, point: { x: number; y: number }) {
    if (!layer || layer.destroyed) return LAYER_COMPONENT_MISS();
    const on = this.layerComponentPoint(component, point);
    if (!on) return LAYER_COMPONENT_MISS();
    return {
      hit: true,
      layerLocation: this.hostedLayerPoint(layer, on),
      canvasPosition: { x: on.u * on.drawSize[0], y: on.v * on.drawSize[1] },
      distance: on.distance,
    };
  }

  /** A canvas point (`u`, `v`) of a hosted layer in its units, through its Layer Camera, as its clicks land. */
  private hostedLayerPoint(layer: SceneLayer, { u, v }: { u: number; v: number }): { x: number; y: number } {
    return sceneLayerCanvasToLayer(u, v, 1, 1, this.host.overlay().viewBounds(layer), layer.camera.state);
  }

  /**
   * Where `point` (game view CSS pixels) is on a Layer Component's canvas as it shows: across and down it (`u`, `v`),
   * its Draw Size and the distance; null off the canvas, or while the component shows nothing there.
   */
  private layerComponentPoint(component: ActorComponent, point: { x: number; y: number }):
    { u: number; v: number; distance: number; drawSize: readonly [number, number] } | null {
    // Hidden, by itself or with its actor, it shows no canvas to land on.
    if (component.destroyed || component.getVariable("visible") === false || component.owner?.getVariable("visible") === false) return null;
    const properties = parseLayerComponentProperties(Object.fromEntries(component.variables));
    const { drawSize } = properties;
    const findActor = (guid: string) => this.host.world().findActor(guid);
    const pose = componentWorldTransform(component, findActor);
    if (!pose) return null;
    if (properties.space === "world") {
      const ray = this.viewRay(point);
      const hit = layerComponentRayHit(ray, pose, properties);
      if (!hit) return null;
      // Its panel shows or hides as a whole in a 2D view, whose ray's length means nothing.
      const view = this.currentView();
      const distance = view.twoD ? layerComponentViewDistance(layerComponentQuadCentre(pose, properties), view) : hit.distance;
      if (properties.maxDrawDistance > 0 && distance > properties.maxDrawDistance) return null;
      // A nearer body between the camera and the quad hides it there, as world geometry does on screen.
      const blocked = this.host.physics().kind === "3d" ? this.host.physics().main.lineTrace(ray.origin, hit.location, { passStartInside: true }) : null;
      if (blocked?.hit === true && blocked.distance < hit.distance - 1e-3 && blocked.actorId !== component.owner?.guid) return null;
      return { u: hit.u, v: hit.v, distance: hit.distance, drawSize };
    }
    const canvas = this.host.overlay().canvasSize();
    const anchor = layerComponentScreenPoint(pose.position, canvas, this.currentView(), properties.maxDrawDistance);
    if (!anchor) return null;
    const output = this.host.overlay().pixelMatchContext().output;
    const { u, v } = layerComponentScreenCanvasPoint(point, anchor, properties, canvas.height / Math.max(1, output.height));
    return u >= 0 && u <= 1 && v >= 0 && v <= 1 ? { u, v, distance: anchor.distance, drawSize } : null;
  }

  /**
   * `Project Cursor to Scene` (and `Project Touch to Scene`, with the
   * finger's position) from a Scene Layer's script: the cursor through
   * that layer's orthographic camera (z = -10 looking along +Z, its view
   * (`sceneLayerView`: size and centre), then the camera's zoom, roll and
   * location, as the compositor draws and picks it) to a point on the layer
   * plane, answered by the first collider of the layer's own 2D world there.
   * No hit when the layer has no physics. In a Layer Component's content the point is the one under the cursor on
   * the component's canvas, and off it the cursor meets nothing at all. It draws no debug line: debug draws
   * render in the main Scene, not in layers.
   */
  projectCursorToSceneLayer(layerGuid: string, channel?: string) {
    return this.projectPointToSceneLayer(layerGuid, this.host.cursor(), channel);
  }

  projectTouchToSceneLayer(layerGuid: string, finger: number, channel?: string) {
    const touch = this.touch(finger);
    return touch ? this.projectPointToSceneLayer(layerGuid, touch.Position, channel) : noProjection();
  }

  private projectPointToSceneLayer(layerGuid: string, screen: { x: number; y: number }, channel?: string) {
    const layer = this.host.world().findSceneLayer(layerGuid);
    const on = layer?.ownerComponent ? this.layerComponentPoint(layer.ownerComponent, screen) : null;
    if (layer?.ownerComponent && !on) return noProjection();
    const canvas = this.host.overlay().canvasSize();
    const point = {
      ...(layer && on ? this.hostedLayerPoint(layer, on) : sceneLayerCanvasToLayer(screen.x, screen.y, canvas.width, canvas.height,
        this.host.overlay().viewBounds(layer), layer?.camera.state ?? DEFAULT_LAYER_CAMERA_STATE)),
      z: 0,
    };
    const worldOrigin = { x: point.x, y: point.y, z: -SCENE_LAYER_CAMERA_DISTANCE };
    const worldDirection = { x: 0, y: 0, z: 1 };
    // A 2D world has no depth to cast along: the colliders containing the point answer.
    const overlap = this.host.physics().layer(layerGuid)?.sphereOverlap(point, 0, { channel });
    const actorId = overlap?.actorIds[0];
    if (!overlap || !actorId) {
      return { hit: false, location: null, normal: null, distance: 0, actorId: null, bodyId: null, worldOrigin, worldDirection };
    }
    return {
      hit: true,
      location: point,
      normal: { x: 0, y: 0, z: -1 },
      distance: SCENE_LAYER_CAMERA_DISTANCE,
      actorId,
      bodyId: overlap.bodyIds[0] ?? null,
      worldOrigin,
      worldDirection,
    };
  }
}
