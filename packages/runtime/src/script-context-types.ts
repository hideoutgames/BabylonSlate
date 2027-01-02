import type { CodeCall } from "./code-results";
import type {
  AssetLoadHandleState,
  AssetLoadStateName,
  CurveKind,
  DeviceMotionState,
  InputKey,
  InputTypeValue,
  InputValueState,
  RangeKind,
  RenderTargetCaptureProperty,
  RenderTargetMode,
  RuntimeAssetPreloadOptions,
  SaveGameInfo,
  SaveGameLoadInfo,
  SaveGameMigration,
  SaveGameMigrationData,
  SaveGameOptions,
  SaveGameResult,
  SaveGameValue,
  ScalabilityRequest,
  ScalabilityResult,
  ScalabilitySnapshot,
  SceneStreamingState,
  TouchInput,
  TweenValueType,
  CalendarDate,
  DevicePlatform,
  RandomDraw,
  RandomSeed,
  TagContainer,
  Transform,
  TimeOfDay,
  WaterSample,
  EULER_SCRATCH,
} from "@haptic/core";
import type { ScriptBundleEntry } from "@haptic/bridge";
import type {
  Actor,
  ActorComponent,
  EngineObject,
  MaterialObject,
  PostProcessMaterialObject,
  Scene,
  SceneLayer,
  TimelineClipObject,
} from "@haptic/object-model";
import type { ColliderShape, OverlapResult, PhysicsTransform, Vec3 } from "@haptic/physics";
import type { AnimStateFacts } from "@haptic/anim-graph";
import type { InfiniteLoopCounter, ScriptLoopLocation } from "@haptic/debugger";
import type { ScriptAccessLocation } from "./destroyed-access";
import type { InputBindingControls } from "@haptic/input";
import type { EditorDataApi, MoveToResult } from "@haptic/scripting";
import type { ScriptAssetRegistry } from "./asset-catalog";
import type { RuntimeDataApi } from "./data-catalog";
import type { LogSeverity } from "./log-ring";
import type { CompiledModuleExports } from "./module-loader";
import type { ScriptBreakpoints } from "./script-breakpoints";
import type { ScriptDebugTrace } from "./script-debug";
import type { EventDelegate } from "./script-dispatchers";
import type { ScriptAssetLoadResult, ScriptColor } from "./script-host-services";
import type { ScriptRun } from "./simulation-waits";

/** A Vector2 and a Vector4 as graphs hold them; a Vector3 is physics' `Vec3`. */
export type Vec2 = { x: number; y: number };
export type Vec4 = { x: number; y: number; z: number; w: number };
import type { TweenReference } from "./tween-runtime";

/** What is under a point of the game view: Project Cursor to Scene and Project Touch to Scene. */
export type ScreenProjection = {
  hit: boolean;
  location: Vec3 | null;
  normal: Vec3 | null;
  distance: number;
  actor: Actor | null;
  worldOrigin: Vec3;
  worldDirection: Vec3;
};

export interface ScriptContext {
  getSaveData<TData extends object = Record<string, SaveGameValue>>(): TData;
  /** `container` is the field's `"array"` or `"map"`; a Map field reads as a `Map` and is written from one. */
  getSaveField(fieldId: string, type?: string, container?: string): unknown;
  setSaveField(fieldId: string, value: unknown, type?: string, container?: string): void;
  /**
   * The default Save Game's field named `name` (as the Save Game shows it), as its Get and Set Save nodes are set up:
   * the permanent id, type and container Code's `Engine.SaveGame.getSaveField` and its siblings pass on. Null for no
   * such field; throws `unavailable` without a Save Game.
   */
  saveGameFieldNamed(name: unknown): { id: string; type: string; container: "single" | "array" | "map" } | null;
  newGame(): Promise<SaveGameResult<Record<string, SaveGameValue>>>;
  saveGame(options?: SaveGameOptions): Promise<SaveGameResult<SaveGameInfo>>;
  loadGame(options?: SaveGameOptions): Promise<SaveGameResult<SaveGameLoadInfo>>;
  /** True in what a restore itself runs, such as a load of a save: the Begin Play of what it makes, and On Game Loaded. */
  isLoading(): boolean;
  listSaves(options?: { profile?: string }): Promise<SaveGameResult<SaveGameInfo[]>>;
  deleteSave(options?: SaveGameOptions): Promise<SaveGameResult<void>>;
  registerSaveActor(actor: EngineObject | null, persistentId?: string): void;
  registerSaveMigration(fromVersion: number, migrate: SaveGameMigration | string): void;
  getSaveMigrationField(fieldId: string, type?: string, container?: string): unknown;
  setSaveMigrationField(fieldId: string, value: unknown, type?: string, container?: string): void;
  data: RuntimeDataApi;
  /** Cold data reads prepare their owner-scoped source before returning copied values. */
  readDataEntryAsync(tree: string, path: string, definitionGuid?: string): Promise<Record<string, unknown> | null>;
  editorData: EditorDataApi;
  /** Asset Registry queries over the host's packaged asset catalog. */
  assetRegistry: ScriptAssetRegistry;
  inputBindings?: InputBindingControls;
  /**
   * The input state the call's owner reads: the resolver's, or idle while the input mode gives its side no input
   * (released once on the step a switch takes it away). Input events and Code bindings run from it.
   */
  getInputState?: (input: InputTypeValue) => InputValueState | null;
  /**
   * Is Input Action Held: whether the Input Action is held this tick, as Event Input Action ran with it (from the
   * tick Started runs until the tick Released runs). False for an Input Axis, an unknown Input, and while the game is
   * paused for an object that does not tick on pause, which gets no input events then.
   */
  isInputActionHeld(input: InputTypeValue | null | undefined): boolean;
  /**
   * Get Input Axis Value: the Value Event Input Axis ran with this tick, 0 or (0, 0) when the axis is at rest, unknown
   * or not of `valueType`, and on pause as {@link isInputActionHeld}. Without `valueType`, the axis's own dimensions.
   */
  getInputAxisValue(input: InputTypeValue | null | undefined, valueType?: "1d" | "2d"): number | { x: number; y: number };
  self: EngineObject | null;
  deltaSeconds: number;
  tickIndex: number;
  /**
   * The recorder of the instance the editor's graph debugger follows; null for every other
   * instance and outside the editor. Only debug-instrumented scripts read it.
   */
  debugTrace: ScriptDebugTrace | null;
  /** The session's node breakpoints; null when none are set. Only breakpoint-instrumented scripts read it. */
  breakpoints: ScriptBreakpoints | null;
  formatValue(value: unknown): string;
  checkInfiniteLoop(location?: ScriptLoopLocation): void;
  loopGuard?: InfiniteLoopCounter;
  log(severity: LogSeverity, category: string, message: string): void;
  /**
   * A compiled node found null on an input it acts on and skipped itself: reports `message`
   * (`Hero: "Target" on Destroy Actor is empty, so the node did nothing. …`) as `runtime.nullAccess` at `location`
   * (null: the node on the stack), once per node with a count. Never throws.
   */
  nullAccess(location: ScriptAccessLocation | null, message: string): void;
  /**
   * A compiled node found its subject destroyed and skipped itself: reports `Tried to read "<member>" of a destroyed
   * <Class>, …` (or set / call) at `location`, once per node and member with a count. Never throws.
   */
  destroyedAccess(location: ScriptAccessLocation, target: unknown): void;
  /**
   * Compiled async entries register their locals while they run, so objects a
   * waiting Delay holds stay alive. Returns the function that ends the frame.
   */
  holdFrame(values: () => readonly unknown[]): () => void;
  /**
   * Create Object: a new object of a plain Object class, after its On Init
   * ran; null for any other class. It lives while a reference reaches it.
   * `values`, by the names of its variables, are set before On Init.
   */
  createObject(classId: unknown, values?: Readonly<Record<string, unknown>>): EngineObject | null;
  /** Create Object's own call: its Expose on Spawn inputs by the variables' keys. */
  $createObject(classId: unknown, values?: Readonly<Record<string, unknown>>): EngineObject | null;
  /** Collect Garbage: a collection pass runs at the end of the current tick. */
  collectGarbage(): void;
  /**
   * An Assert node's check failed. Reports "Assertion failed: <message> (<detail>)" as an error for
   * the node every time, and never throws: the graph continues.
   */
  assertFailed(message: unknown, detail?: string): void;
  /** Assert Equal: reports a failure naming both values unless they are equal (`scriptValuesEqual`). */
  assertEqual(actual: unknown, expected: unknown, message: unknown, text?: (value: unknown) => unknown): void;
  print(
    message: string,
    key: string,
    duration: number,
    color: ScriptColor,
  ): void;
  drawDebug(payload: Record<string, unknown>): void;
  /**
   * For scripts people write: the variable of this object called `name`, as its Class, or a parent, declares it (an
   * Animation Graph's own, in its graphs). A name that is no variable of the Class reads undefined and is reported
   * once: the engine's own values, such as an actor's Visible, have functions of their own. Compiled graphs call
   * `$getVariable`.
   */
  getVariable(name: string): unknown;
  /** Sets the variable called `name`, as `getVariable` finds it; a name that is none stores nothing and is reported once. */
  setVariable(name: string, value: unknown): void;
  /*
   * What compiled graphs call. Each takes the key an object keeps the value under, a constant in the compiled code: a
   * Class variable's (`classVariableKey`) or an engine property's own. No script calls them by hand: their names start
   * with `$`, which also keeps them out of Code completion.
   */
  $getVariable(key: string): unknown;
  /** `$getVariable` for a vector or Structure that stays in use after the nodes reading it: a copy when Code holds it too. */
  $keepVariable(key: string): unknown;
  /** Where the compiled driver notes the run it steps, one object for every script (`scriptRuns`). */
  readonly $runs: { current: ScriptRun | null };
  /**
   * An output of a Sequence failed after it waited (`CHAIN_GROUP` in packages/scripting): reports it, and returns what the
   * code that waits for the Sequence ends with once its other outputs are over, unless `$chainEndsAlone`.
   */
  $chainFailed(error: unknown): unknown;
  /**
   * Whether only the output whose wait ended with `error` ends: its wait was replaced by something that `run`, the
   * Sequence's own, started, or ended because what it loaded for is gone. Another run of the graph that replaces it ends
   * this one, and so do a destroyed owner and Stop.
   */
  $chainEndsAlone(error: unknown, run: ScriptRun | null): boolean;
  $setVariable(key: string, value: unknown): void;
  /**
   * A compiled Code asset's entry point: runs `method` of the Code instance `call.classId` has for `ctx.self`
   * (`ctx` is the call's own context) with `args`, and hands its result to the engine as `call.result` says.
   */
  codeInvoke(ctx: ScriptContext, method: string, args: readonly unknown[] | null, call: CodeCall): unknown;
  /**
   * A compiled Code asset's Event Tick: `tick(deltaSeconds)` while the instance's `tickEnabled` is on, every
   * `tickInterval` seconds when above 0 (both read each step, so changes apply from the next one).
   */
  codeTick(ctx: ScriptContext): unknown;
  /** A reference to `target`'s variable called `name` (`implicitSelf`: this object's), which `tweenValue` moves. Null, and reported once, for a name that is none. */
  variableReference(target: EngineObject | null | undefined, name: string, implicitSelf?: boolean): TweenReference | null;
  $variableReference(target: EngineObject | null | undefined, key: string, implicitSelf?: boolean): TweenReference | null;
  tweenValue(reference: TweenReference | null, type: TweenValueType, a: unknown, b: unknown, duration: number, curve: unknown): PromiseLike<boolean>;
  tweenProperty(target: unknown, property: string, type: TweenValueType, a: unknown, b: unknown, duration: number, curve: unknown, space?: unknown): PromiseLike<boolean>;
  /** `getVariable` and `setVariable` on another object. */
  getVariableFrom(target: EngineObject | null | undefined, name: string): unknown;
  setVariableOn(target: EngineObject | null | undefined, name: string, value: unknown): void;
  /** `keeps` false: the reader only looks at the array, Map, vector or Structure, so it takes no ownership of it. */
  $getVariableFrom(target: EngineObject | null | undefined, key: string, keeps?: boolean): unknown;
  $setVariableOn(target: EngineObject | null | undefined, key: string, value: unknown): void;
  destroyActor(actor: EngineObject | null | undefined): void;
  /**
   * `teleport`, here and on the calls beside it: the actor's Kinematic body, and those of the actors attached to it, are
   * put at the new pose. Without it the next physics step takes them there, and they push what is in their way.
   */
  setActorLocation(
    actor: EngineObject | null | undefined,
    location: { x: number; y: number; z: number },
    teleport?: boolean,
  ): void;
  setActorLocationXYZ(
    actor: EngineObject | null | undefined,
    x: number,
    y: number,
    z: number,
    teleport?: boolean,
  ): void;
  /**
   * Get Actor Z-Order: the actor's draw order in a 2D view, its negated local Z (`zOrderFromDepth`), as the Z-Order
   * row shows it. 0 for anything that is not a live actor with a pose.
   */
  getActorZOrder(actor: unknown): number;
  /**
   * Set Actor Z-Order: writes the local Z that stores an integer order (`depthFromZOrder`), in or outside a Scene Layer,
   * slotted or not; the renderer and pointer picks follow on the next frame.
   */
  setActorZOrder(actor: unknown, zOrder: number): void;
  addActorWorldOffset(
    actor: EngineObject | null | undefined,
    offset: { x: number; y: number; z: number },
    teleport?: boolean,
  ): void;
  addActorWorldOffsetXYZ(
    actor: EngineObject | null | undefined,
    dx: number,
    dy: number,
    dz: number,
    teleport?: boolean,
  ): void;
  setActorRotation(
    actor: EngineObject | null | undefined,
    rotation: { pitch: number; yaw: number; roll: number },
    teleport?: boolean,
  ): void;
  setActorRotationPYR(
    actor: EngineObject | null | undefined,
    pitch: number,
    yaw: number,
    roll: number,
    teleport?: boolean,
  ): void;
  setActorScale(
    actor: EngineObject | null | undefined,
    scale: { x: number; y: number; z: number },
  ): void;
  setActorScaleXYZ(
    actor: EngineObject | null | undefined,
    x: number,
    y: number,
    z: number,
  ): void;
  setActorTransform(
    actor: EngineObject | null | undefined,
    transform: {
      position?: { x: number; y: number; z: number };
      rotation?: { x: number; y: number; z: number; w: number };
      scale?: { x: number; y: number; z: number };
    } | null | undefined,
    teleport?: boolean,
  ): void;
  /** Shared scalar scratch buffer populated by `*Scalar` rotation/quaternion helpers. */
  eulerScratch: typeof EULER_SCRATCH;
  rotatorToQuat(
    rotator: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { x: number; y: number; z: number; w: number };
  rotatorToQuatScalar(pitch: number, yaw: number, roll: number): void;
  quatToRotator(
    quat: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
  ): { pitch: number; yaw: number; roll: number };
  quatToRotatorScalar(qx: number, qy: number, qz: number, qw: number): void;
  combineRotators(
    a: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
    b: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { pitch: number; yaw: number; roll: number };
  combineRotatorsScalar(ap: number, ay: number, ar: number, bp: number, by: number, br: number): void;
  inverseRotator(
    rotator: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { pitch: number; yaw: number; roll: number };
  inverseRotatorScalar(pitch: number, yaw: number, roll: number): void;
  deltaRotator(
    from: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
    to: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { pitch: number; yaw: number; roll: number };
  deltaRotatorScalar(fp: number, fy: number, fr: number, tp: number, ty: number, tr: number): void;
  lerpRotator(
    a: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
    b: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
    alpha: number,
  ): { pitch: number; yaw: number; roll: number };
  lerpRotatorScalar(ap: number, ay: number, ar: number, bp: number, by: number, br: number, alpha: number): void;
  rotatorForward(
    rotator: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { x: number; y: number; z: number };
  rotatorRight(
    rotator: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { x: number; y: number; z: number };
  rotatorUp(
    rotator: { pitch?: number; yaw?: number; roll?: number } | null | undefined,
  ): { x: number; y: number; z: number };
  rotatorAxisScalar(pitch: number, yaw: number, roll: number, vx: number, vy: number, vz: number): void;
  lookAtRotator(
    from: { x?: number; y?: number; z?: number } | null | undefined,
    target: { x?: number; y?: number; z?: number } | null | undefined,
  ): { pitch: number; yaw: number; roll: number };
  lookAtRotatorScalar(fx: number, fy: number, fz: number, tx: number, ty: number, tz: number): void;
  multiplyQuats(
    a: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
    b: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
  ): { x: number; y: number; z: number; w: number };
  multiplyQuatsScalar(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number): void;
  inverseQuat(
    quat: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
  ): { x: number; y: number; z: number; w: number };
  inverseQuatScalar(qx: number, qy: number, qz: number, qw: number): void;
  slerpQuats(
    a: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
    b: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
    alpha: number,
  ): { x: number; y: number; z: number; w: number };
  slerpQuatsScalar(ax: number, ay: number, az: number, aw: number, bx: number, by: number, bz: number, bw: number, alpha: number): void;
  quatRotateVector(
    quat: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
    vector: { x?: number; y?: number; z?: number } | null | undefined,
  ): { x: number; y: number; z: number };
  quatRotateVecScalar(qx: number, qy: number, qz: number, qw: number, vx: number, vy: number, vz: number): void;
  normalizeQuat(
    quat: { x?: number; y?: number; z?: number; w?: number } | null | undefined,
  ): { x: number; y: number; z: number; w: number };
  normalizeQuatScalar(qx: number, qy: number, qz: number, qw: number): void;
  /** Seeded PRNG surface — never Math.random. */
  random: {
    float(): number;
    bool(): boolean;
  };
  /** Random in Range nodes: draws from the seeded session RNG (integers inclusive, others from Min up to Max). */
  randomInRange(kind: RangeKind, min: unknown, max: unknown): unknown;
  /** Random Bool With Weight, Random Unit Vector, Random Array Item, Shuffle Array: from the global seed. */
  randomDraw(draw: RandomDraw, a?: unknown, b?: unknown): unknown;
  /**
   * Seeded Random nodes: draw from the Seed read through `reference` (else `seed`) and write it back moved on
   * by the values drawn, so the wired variable continues where the draw left off.
   */
  seededRandomDraw(reference: TweenReference | null, seed: unknown, draw: RandomDraw, a?: unknown, b?: unknown): unknown;
  /** Get Global Randomization Seed: the global seed and how many values the normal Random nodes have drawn. */
  getGlobalRandomSeed(): RandomSeed;
  /** Set Global Randomization Seed: the normal Random nodes continue from this Seed and Step. */
  setGlobalRandomSeed(seed: unknown): void;
  /** Get Step Count: the Seed's Step. */
  randomSeedStep(seed: unknown): number;
  /** Set Actor Hidden in Game: the actor's `visible`, which hides its components but not attached actors. */
  setActorHidden(actor: unknown, hidden: unknown): void;
  isActorHidden(actor: unknown): boolean;
  /** Set Visibility: the component's `visible` (and its attached components' with `propagate`), re-sent to the renderer. */
  setComponentVisible(component: unknown, visible: unknown, propagate: unknown): void;
  isComponentVisible(component: unknown): boolean;
  /** Get Element Visibility: a Scene Layer actor's or 2D component's Visibility (`overlay-visibility.ts`), "visible" for anything else. */
  getElementVisibility(target: unknown): string;
  /** Set Element Visibility: one of the five Visibility states; anything else, or a target that is no Scene Layer element, changes nothing. */
  setElementVisibility(target: unknown, value: unknown): void;
  /** A component's transform relative to its parent component (or actor), or in the world; null when not live. */
  componentTransform(component: unknown, space: "relative" | "world"): Transform | null;
  /** Set a component's location (vec3), rotation (rotator), scale (vec3) or whole transform, relative or in the world. */
  setComponentTransform(component: unknown, channel: "position" | "rotation" | "scale" | "transform", value: unknown, space: "relative" | "world"): void;
  /** Get Render Transform: a Scene Layer actor's or component's render transform (defaults for any other target). */
  getRenderTransform(target: unknown): import("./render-transform-writes").ScriptRenderTransform;
  /** Set Render Transform: every value of a Scene Layer actor's or component's render transform. */
  setRenderTransform(target: unknown, translation: unknown, rotation: unknown, scale: unknown, shear: unknown, pivot: unknown): void;
  /** Set Render Translation / Rotation / Scale / Shear / Pivot. */
  setRenderTransformValue(target: unknown, channel: import("./render-transform-writes").RenderTransformChannel, value: unknown): void;
  /** Get Distance to: between the two actors' world locations; 0 when either is missing. */
  actorDistance(a: unknown, b: unknown): number;
  /** Find Nearest Actor: the live actor of `actors` nearest `origin`, and its distance; null and 0 when there is none. */
  findNearestActor(origin: unknown, actors: unknown): { actor: Actor | null; distance: number };
  /** Get Direction to Actor: the unit vector from `from` to `to`; zero when either is empty or they share a location. */
  directionToActor(from: unknown, to: unknown): { x: number; y: number; z: number };
  addActorLocalOffset(actor: unknown, offset: Partial<Record<"x" | "y" | "z", unknown>> | null | undefined, teleport?: boolean): void;
  addActorLocalOffsetXYZ(actor: unknown, dx: number, dy: number, dz: number, teleport?: boolean): void;
  addActorLocalRotation(actor: unknown, rotation: Partial<Record<"pitch" | "yaw" | "roll", unknown>> | null | undefined, teleport?: boolean): void;
  addActorLocalRotationPYR(actor: unknown, pitch: number, yaw: number, roll: number, teleport?: boolean): void;
  addActorWorldRotation(actor: unknown, rotation: Partial<Record<"pitch" | "yaw" | "roll", unknown>> | null | undefined, teleport?: boolean): void;
  addActorWorldRotationPYR(actor: unknown, pitch: number, yaw: number, roll: number, teleport?: boolean): void;
  /** Get Actor World Location: composed through every parent; 0 on every axis for an empty reference. */
  getActorWorldLocation(actor: unknown): { x: number; y: number; z: number };
  /** Set Actor World Location: writes the parent-relative location that puts the actor there. */
  setActorWorldLocation(actor: unknown, location: Partial<Record<"x" | "y" | "z", unknown>> | null | undefined, teleport?: boolean): void;
  getActorWorldRotation(actor: unknown): { pitch: number; yaw: number; roll: number };
  setActorWorldRotation(actor: unknown, rotation: Partial<Record<"pitch" | "yaw" | "roll", unknown>> | null | undefined, teleport?: boolean): void;
  /** Get Actor World Scale: the world pose's scale, the nearest one when a parent's scale shears it; 1 for an empty reference. */
  getActorWorldScale(actor: unknown): { x: number; y: number; z: number };
  setActorWorldScale(actor: unknown, scale: Partial<Record<"x" | "y" | "z", unknown>> | null | undefined): void;
  /** Teleport: location and rotation at once, keeping or zeroing a physics body's velocity. */
  teleportActor(
    actor: unknown,
    location: Partial<Record<"x" | "y" | "z", unknown>> | null | undefined,
    rotation: Partial<Record<"pitch" | "yaw" | "roll", unknown>> | null | undefined,
    resetVelocity: unknown,
  ): void;
  /** The actor's Tags (`ACTOR_TAGS_PROPERTY`): its Class default, its placed override, or what scripts set. */
  getActorTags(actor: unknown): TagContainer;
  setActorTags(actor: unknown, tags: unknown): void;
  /** Get Class: the object's class id, or None. */
  getObjectClass(object: unknown): string | null;
  classIsChildOf(classId: unknown, parentClassId: unknown): boolean;
  /** Get Display Name: an actor's or component's name, else its class. */
  getDisplayName(object: unknown): string;
  /** Ease: Alpha clamped to 0..1 and shaped by an Easing Curve member (`sampleEasingCurve` in core). */
  easeAlpha(curve: unknown, alpha: unknown): number;
  /** Play Camera Shake: a shake of the main Scene's view, whichever camera is in view; `{ Id: 0 }` when none plays. */
  playCameraShake(asset: unknown, scale: unknown): { Id: number };
  /** Play Camera Shake on Scene Layer: a shake of the Scene Layer's own view. */
  playCameraShakeOnSceneLayer(layer: unknown, asset: unknown, scale: unknown): { Id: number };
  /** Play World Camera Shake: the main view's shake, strongest near Epicenter (`worldCameraShakeScale`). */
  playWorldCameraShake(asset: unknown, epicenter: unknown, innerRadius: unknown, outerRadius: unknown, falloff: unknown): { Id: number };
  /** Stop Camera Shake: blends it out, or ends it now with `immediately`. */
  stopCameraShake(handle: unknown, immediately: unknown): void;
  stopAllCameraShakes(immediately: unknown): void;
  setCameraShakePaused(handle: unknown, paused: boolean): void;
  setCameraShakeScale(handle: unknown, scale: unknown): void;
  isCameraShakePlaying(handle: unknown): boolean;
  isCameraShakePaused(handle: unknown): boolean;
  /** Stop Sound: stops the handle's voice at once. */
  stopSoundHandle(handle: unknown): void;
  /** Set Sound Volume: the voice's play-call volume, 0..1, cancelling a fade. */
  setSoundVolume(handle: unknown, volume: unknown): void;
  /** Set Sound Pitch: the voice's pitch multiplier on its Audio's pitch. */
  setSoundPitch(handle: unknown, pitch: unknown): void;
  /** Fade In Sound: from silent to `volume` over `seconds`. */
  fadeInSound(handle: unknown, seconds: unknown, volume: unknown): void;
  /** Fade Out Sound: to silent over `seconds`, then stops the voice. */
  fadeOutSound(handle: unknown, seconds: unknown): void;
  isSoundPlaying(handle: unknown): boolean;
  /** Get Sound Volume: the play-call volume of a playing sound, 0 otherwise. */
  getSoundVolume(handle: unknown): number;
  /** Get Sound Pitch: the pitch multiplier of a playing sound, 0 otherwise. */
  getSoundPitch(handle: unknown): number;
  /** Pause Sound / Resume Sound: holds or releases a playing sound where it is. */
  pauseSound(handle: unknown): void;
  resumeSound(handle: unknown): void;
  /** Is Sound Paused: whether Pause Sound holds a playing sound. */
  isSoundPaused(handle: unknown): boolean;
  /** Get Channel Volume, Get Global Volume. */
  getChannelVolume(channelGuid: unknown): number;
  getGlobalVolume(): number;
  /** Get Physics Linear Velocity, or Angular Velocity in Degrees (`angular`): the body's, zero without one. */
  physicsVelocity(actor: unknown, angular: boolean): Vec3;
  /** Set Physics Linear Velocity, or Angular Velocity in Degrees (`angular`), optionally added to the current one. */
  setPhysicsVelocity(actor: unknown, angular: boolean, velocity: unknown, addToCurrent: unknown): void;
  /** Add Force: an impulse of force × `deltaSeconds` (this tick's game time). */
  addForce(actor: unknown, force: unknown, deltaSeconds: unknown): void;
  /** Add Torque: an angular impulse of torque × `deltaSeconds`, applied as an impulse couple about the center of mass. */
  addTorque(actor: unknown, torque: unknown, deltaSeconds: unknown): void;
  /** Set Motion Type: the actor's first Rigid Body's Motion Type, from a Motion Type enum member. */
  setMotionType(actor: unknown, motionType: unknown): void;
  /** Get Movement Base: what the actor's Movement stands on; null for both in the air and without Movement. */
  getMovementBase(actor: unknown): { actor: Actor | null; component: ActorComponent | null };
  /** Get Motion Type: the actor's first Rigid Body's Motion Type as an enum member; Static without one. */
  getMotionType(actor: unknown): string;
  /**
   * Set Lock Position / Set Lock Rotation: the actor's first Rigid Body's lock properties for `group`'s X, Y and Z
   * (`lockPositionX`…, `lockRotationX`…), applied at once.
   */
  setAxisLocks(actor: unknown, group: "position" | "rotation", x: unknown, y: unknown, z: unknown): void;
  /** Get Lock Position / Get Lock Rotation: the actor's first Rigid Body's locks of `group`; all false without one. */
  getAxisLocks(actor: unknown, group: "position" | "rotation"): { x: boolean; y: boolean; z: boolean };
  /** Set Actor Enable Collision: while off, the actor's shapes block and overlap nothing and queries skip it. */
  setActorCollisionEnabled(actor: unknown, enabled: unknown): void;
  isActorCollisionEnabled(actor: unknown): boolean;
  /** Set Timer by Event: a timer owned by this context's object; `{ Id: 0 }` when Time is not above 0. */
  setTimer(delegate: unknown, time: unknown, looping: unknown, firstDelay: unknown): { Id: number };
  clearTimer(handle: unknown): void;
  setTimerPaused(handle: unknown, paused: boolean): void;
  timerExists(handle: unknown): boolean;
  isTimerActive(handle: unknown): boolean;
  isTimerPaused(handle: unknown): boolean;
  /** Seconds until the timer fires, or -1 for no timer. */
  timerRemaining(handle: unknown): number;
  /** Seconds since the timer's running interval began, or -1 for no timer. */
  timerElapsed(handle: unknown): number;
  clampToRange(kind: RangeKind, value: unknown, min: unknown, max: unknown): unknown;
  isInRange(kind: "int" | "float", value: unknown, min: unknown, max: unknown): boolean;
  lerpFloatRange(min: unknown, max: unknown, alpha: unknown): number;
  mapFloatRange(value: unknown, inMin: unknown, inMax: unknown, outMin: unknown, outMax: unknown, clamp: unknown): number;
  /** Evaluate <Type> Curve: keys in any order, Before and After extrapolation (`evaluateCurve` in core). */
  evaluateCurve(kind: CurveKind, curve: unknown, time: unknown): unknown;
  curveTimeRange(curve: unknown): { Min: number; Max: number };
  floatCurveValueRange(curve: unknown): { Min: number; Max: number };
  /**
   * Get <Type> Curve Object: the session's read-only object for a loaded curve asset of that kind, or
   * null while the asset is not loaded (or is another kind). One object per asset, never collected.
   */
  getCurveObject(kind: CurveKind, asset: unknown): EngineObject | null;
  /** Curve Object reads; a missing or other target reads as an empty curve of `kind`. */
  curveObjectValue(kind: CurveKind, target: unknown, time: unknown): unknown;
  curveObjectTimeRange(target: unknown): { Min: number; Max: number };
  curveObjectValueRange(target: unknown): { Min: number; Max: number };
  curveObjectKeyCount(target: unknown): number;
  /** Timeline Clip control nodes; they wait while the clip's Scene or Scene Layer cannot run. */
  timelineClipControl(target: unknown, action: string, args: Record<string, unknown>): void;
  /** Timeline Clip reads: Position, Length, Play Rate, Playing, Reversed. */
  timelineClipState(target: unknown, field: string): number | boolean;
  /** A Timeline Asset's Timeline object for the session, or null for no asset. */
  getTimeline(asset: unknown): EngineObject | null;
  /** One document's clip of the Timeline's asset, while that Scene or Scene Layer is loaded. */
  getTimelineClip(target: unknown, documentGuid: string, clipId: string): EngineObject | null;
  /** The Timeline's loaded scene clips. */
  getLoadedTimelineClips(target: unknown): EngineObject[];
  /** A new instance of one of the Timeline's clip assets, its connected proxies bound Relative; null when the asset is not in the game. */
  createTimelineClip(target: unknown, assetGuid: string, inputs: Record<string, unknown>): EngineObject | null;
  /** Bind (`args.object`, `args.absolute`), Unbind or Unbind All on a clip asset instance's proxies. */
  timelineProxy(target: unknown, action: string, proxyId: string, args: Record<string, unknown>): void;
  /** The objects bound to a clip asset instance's proxy, in bind order; empty while it is unbound. */
  timelineProxyGet(target: unknown, proxyId: string): EngineObject[];
  /** A copy of the asset's curve as a curve Structure value. */
  curveObjectCurve(kind: CurveKind, target: unknown): unknown;
  getAllActorsOfClass(classId: string): Actor[];
  getActorOfClass(classId: string): Actor | null;
  /** Live world components, including SceneLayers, in actor/component order. */
  getFirstComponentOfType(classId: string): ActorComponent | null;
  getAllComponentsOfType(classId: string): ActorComponent[];
  attachActor(
    child: EngineObject | null | undefined,
    parent: EngineObject | null | undefined,
  ): void;
  detachActor(child: EngineObject | null | undefined): void;
  attachToBone(
    actor: EngineObject | null | undefined,
    target: EngineObject | null | undefined,
    boneName: string,
  ): void;
  getParent(actor: EngineObject | null | undefined): Actor | null;
  /** The actor's `name` variable (an Actor has no `name` property); "" for a missing or non-actor target. */
  getActorName(actor: EngineObject | null | undefined): string;
  setOwner(
    actor: EngineObject | null | undefined,
    owner: EngineObject | null | undefined,
  ): void;
  getOwner(actor: EngineObject | null | undefined): Actor | null;
  executeConsoleCommand(command: string): { success: boolean; output: string };
  executeConsoleCommandAsync(command: string): Promise<{ success: boolean; output: string }>;
  delay(seconds: number): PromiseLike<void>;
  delayOneTick(): PromiseLike<void>;
  /** Waits `seconds` after this node's latest call for `self`; an earlier waiting call ends. */
  retriggerableDelay(nodeId: string, seconds: number): PromiseLike<void>;
  commandArgs: Record<string, unknown>;
  /** Alias of `commandArgs` so function Input nodes can read `ctx.args`. */
  args: Record<string, unknown>;
  reportCommand(success: boolean, output: string): void;
  /** The outputs of the method on `target`. With `waits`, an implementation that waits gives a wait of them, else their defaults. */
  callInterface(
    target: EngineObject | null | undefined,
    interfaceGuid: string,
    method: string,
    args?: Record<string, unknown>,
    waits?: boolean,
  ): unknown;
  getComponent(actor: EngineObject | null | undefined, classId: string): unknown;
  getComponentById(
    actor: EngineObject | null | undefined,
    componentId: string,
  ): unknown;
  /**
   * Get <Actor> in a SceneScript / SceneLayerScript: the live actor this Scene
   * or Scene Layer instance placed under the authored `actorId`, else null.
   */
  getOwnedActor(actorId: string): Actor | null;
  /** Get <Component> (<Actor>): that actor's component with the authored `componentId`, else null. */
  getOwnedComponent(actorId: string, componentId: string): ActorComponent | null;
  /** This Scene or Scene Layer copy's Timeline Clip with the authored clip id. */
  getOwnedTimelineClip(clipId: string): TimelineClipObject | null;
  callComponentFunction(
    target: EngineObject | null | undefined,
    name: string,
    args?: Record<string, unknown>,
  ): Record<string, unknown>;
  addComponent(
    actor: EngineObject | null | undefined,
    classId: string,
    transform?: unknown,
  ): unknown;
  /** Remove Component: destroys the component and takes it off its actor; an object that is no component is reported. */
  removeComponent(component: unknown): void;
  spawnActor(classId: string, transform?: unknown): Actor | null;
  /** Spawn Actor: the actor at once when its Class is prepared, else a wait for it. `values`, by the names of its variables, are set before its Begin Play. */
  spawnActorAsync(classId: string, transform?: unknown, values?: Readonly<Record<string, unknown>>): Actor | null | Promise<Actor | null>;
  beginDeferredSpawnActorAsync(classId: string, transform?: unknown, values?: Readonly<Record<string, unknown>>): Actor | null | Promise<Actor | null>;
  /** The spawn nodes' own calls: their Expose on Spawn inputs by the variables' keys. */
  $spawnActorAsync(classId: string, transform?: unknown, values?: Readonly<Record<string, unknown>>): Actor | null | Promise<Actor | null>;
  $beginDeferredSpawnActorAsync(classId: string, transform?: unknown, values?: Readonly<Record<string, unknown>>): Actor | null | Promise<Actor | null>;
  finishDeferredSpawnActor(actor: unknown): Actor | null;
  isA(instance: unknown, classId: string): boolean;
  getSceneLoadingProgress(): number;
  getTargetSceneName(target: unknown): string;
  loadSceneAsync(target: unknown): void;
  unloadSceneAsync(target: unknown): void;
  loadSceneBlocking(target: unknown): Promise<void>;
  unloadSceneBlocking(target: unknown): Promise<void>;
  /**
   * Load handles (opaque strings) owned by the calling object, else the current
   * Scene, else the session (`sessionWide`). `requestAssetLoad` and
   * `requestClassLoad` return at once; the handle is Loading until the host
   * reports the required closure prepared. Defaults: Normal priority, not
   * session wide.
   */
  requestAssetLoad(assets: readonly string[], options?: RuntimeAssetPreloadOptions): string;
  requestClassLoad(classId: string, options?: RuntimeAssetPreloadOptions): string;
  /** Settles when the handle is Loaded or Failed; `blocking` holds the simulation until then. */
  waitForAssetLoad(handle: string, options?: { blocking?: boolean }): Promise<ScriptAssetLoadResult>;
  /** Cancels pending work and drops this handle's ownership; the handle then reads Released. */
  releaseAssetLoad(handle: string): void;
  /** Releases the calling owner's (or the session's) load handles that include the asset. */
  unloadAsset(asset: string, options?: Pick<RuntimeAssetPreloadOptions, "sessionWide">): void;
  getAssetLoadHandleState(handle: string): AssetLoadHandleState;
  /** 0 to 1, monotonic; 1 only when Loaded. */
  getAssetLoadHandleProgress(handle: string): number;
  getAssetLoadState(asset: string): AssetLoadStateName;
  isSceneLoaded(target: unknown): boolean;
  getSceneLoadProgress(target: unknown): number;
  getSceneState(target: unknown): SceneStreamingState;
  getProjectName(): string;
  getProjectVersion(): string;
  /** Get Build Number: the App Identity Build Number the project (or the package) was built with. */
  getBuildNumber(): number;
  /**
   * Get Delta Seconds: the current frame's real delta × time dilation (in a Tick Interval Event Tick, the game time
   * since that actor's last one); 0 in a Begin Play or On Init that runs between frames, and outside a simulation.
   */
  getDeltaSeconds(): number;
  /** Get Current Frame Count: logic frames finished since Play started; 0 outside a simulation. */
  getFrameCount(): number;
  /** Get Time Now: the engine Time Structure for the wall clock in UTC. */
  getTimeNow(): TimeOfDay;
  /** Get Date Now: the engine Date Structure for the wall clock in UTC. */
  getDateNow(): CalendarDate;
  /** Get Time in Milliseconds: Unix time in milliseconds. */
  getTimeMs(): number;
  /** Get Time Dilation: 1 is normal speed; 1 outside a simulation. */
  getTimeDilation(): number;
  /** Set Time Dilation: clamped to 0..8 like `slomo`; applies from the next tick. A non-number does nothing. */
  setTimeDilation(rate: unknown): void;
  /** Get Game Time in Seconds: dilated steps since the session started, including the current one. */
  getGameTimeSeconds(): number;
  /** Get Real Time in Seconds: the same steps without time dilation. */
  getRealTimeSeconds(): number;
  /** Get Frames per Second: frames per second over the last second of real time; 0 before the first frame. */
  getFramesPerSecond(): number;
  /** Format Time: seconds as `M:SS`, or `H:MM:SS` from one hour (`formatTimeSeconds`). */
  formatTime(seconds: unknown): string;
  /** Add Days to Date / Days Between Dates (`addDaysToDate`, `daysBetweenDates`). */
  addDaysToDate(date: unknown, days: unknown): CalendarDate;
  daysBetweenDates(from: unknown, to: unknown): number;
  /** Get Local Time Now: the engine Time Structure in the device's time zone. */
  getLocalTimeNow(): TimeOfDay;
  /** Get Local Date Now: the engine Date Structure in the device's time zone. */
  getLocalDateNow(): CalendarDate;
  /** Set Game Paused: from the next step only what ticks on pause runs; the session keeps ticking. */
  setGamePaused(paused: unknown): void;
  /** Is Game Paused: the last Set Game Paused, even before the next step applies it. */
  isGamePaused(): boolean;
  /** Quit Game: ends the session after the current step, as the `quit` console command does. */
  quitGame(): void;
  /**
   * Set Input Mode: who takes pointer, key, touch and gamepad input from the next step, by Input Mode enum value
   * (Scene & Layers, Scene Only, Layers Only); anything else is ignored. Session-wide: a Scene change keeps it.
   */
  setInputMode(mode: unknown): void;
  /** Get Input Mode: the last Set Input Mode's enum value, even before the next step applies it. */
  getInputMode(): string;
  /**
   * Set Mouse Lock: on asks for the mouse to be locked to the game view while the cursor is hidden, at once where the
   * browser allows it and else at the next press; off keeps it free. Before the first call the mouse locks at a press
   * when an Input Axis reads its movement. A Scene change keeps the choice.
   */
  setMouseLock(enabled: unknown): void;
  /** Is Mouse Locked: whether the mouse is locked to the game view now, as of this tick's input. */
  isMouseLocked(): boolean;
  getPlatform(): DevicePlatform;
  /** Get Palette Color: the swatch's color, opaque white when the value is unset or its swatch was deleted. */
  paletteColor(value: unknown): ScriptColor;
  /** Get Palette Color's Is Valid: whether the value names a swatch of the project's palettes. */
  isPaletteColorValid(value: unknown): boolean;
  /** Make Palette Color: a palette and one of its colors by name (without case); unset when not found. */
  makePaletteColor(paletteName: unknown, colorName: unknown): { paletteId: string; swatchId: string };
  /** Get Palette Color Names: the palette's color names in order; empty when there is no such palette. */
  paletteColorNames(paletteName: unknown): string[];
  /** Get Palette Names: the project's palette names in order. */
  paletteNames(): string[];
  isTouchDevice(): boolean;
  isInEditor(): boolean;
  isDevelopmentBuild(): boolean;
  /** Get Viewport Size: the game view in CSS pixels; 0 × 0 where there is none. */
  getViewportSize(): { x: number; y: number };
  /** Get Locale: a BCP 47 tag such as `en-US` and its language, `en`. */
  getLocale(): { locale: string; language: string };
  /** Copy to Clipboard: best effort; the host may refuse. */
  copyToClipboard(text: unknown): void;
  /** Open URL: http and https only, anything else logs a warning; best effort, the host may refuse. */
  openUrl(url: unknown): void;
  /** New GUID: a new random identifier. */
  newGuid(): string;
  /** Get Third-Party Notices: the notices text, or an error message when they cannot be read. */
  getThirdPartyNotices(): Promise<{ success: boolean; text: string; errorMessage: string }>;
  getSceneReference(): Scene | null;
  /** Get Tag Value: the current `[fx]` tag's value for `key` while Self decorates letters; "" otherwise. */
  getRichTextTagValue(key: unknown): string;
  /** Live subsystem whose class isA `classId`, or null (`Get <Subsystem>`). */
  getSubsystem(classId: string): EngineObject | null;
  /** The session Game Instance, or null in hosts without one. */
  getGameInstance(): EngineObject | null;
  /** Get Blackboard Value: the key's value on a Behaviour Tree component's Blackboard, or null. */
  getBlackboardValue(target: unknown, key: unknown): unknown;
  /** Get Blackboard Value's Found: whether the component's Blackboard has the key. */
  hasBlackboardKey(target: unknown, key: unknown): boolean;
  /** Set Blackboard Value: writes the key for the tree's next tick; a bad key, type or tree warns once. */
  setBlackboardValue(target: unknown, key: unknown, value: unknown): void;
  getAnimGraphVariable(target: unknown, name: string): unknown;
  setAnimGraphVariable(target: unknown, name: string, value: unknown): void;
  getAnimGraphCurrentState(target: unknown): { id: string; name: string } | null;
  jumpAnimGraphState(target: unknown, state: string): void;
  /** Play Slot Animation: the play's handle for `waitSlotAnimation`, or 0 when it cannot play. */
  playSlotAnimation(
    target: unknown, animation: unknown, slotName: unknown, blendInTime: unknown, blendOutTime: unknown,
    playRate: unknown, loopCount: unknown, startTime: unknown,
  ): number;
  stopSlotAnimation(target: unknown, slotName: unknown, blendOutTime: unknown): void;
  isSlotActive(target: unknown, slotName: unknown): boolean;
  /** Waits for a slot play to blend out, or to end (`completed`: true once it played through, false as soon as it will not). */
  waitSlotAnimation(handle: number, phase: "blendOut" | "completed"): PromiseLike<boolean> | boolean;
  /** Get Animation Tick Mode: the member name (Always, When Visible, Never); Always for no graph component. */
  getAnimGraphTickMode(target: unknown): string;
  setAnimGraphTickMode(target: unknown, tickMode: unknown): void;
  invokeCustomEvent(
    target: EngineObject | null | undefined,
    eventName: string,
    args?: Record<string, unknown>,
  ): void;
  /**
   * Create Event and a custom event's Output Delegate: a delegate running the
   * custom event (`kind` "event") or function export `name` on `object`, whose
   * parameters are `params` in signature order. One value per object and
   * member, so Unbind finds what Bind added. Null without an object.
   */
  eventDelegate(
    object: unknown,
    name: string,
    kind: "event" | "function",
    params: readonly string[],
  ): EventDelegate | null;
  /** Bind Event to <Dispatcher>: adds `delegate` once to `owner`'s dispatcher `name`. */
  bindDispatcher(owner: unknown, name: string, delegate: unknown): void;
  /** Unbind Event From <Dispatcher>. */
  unbindDispatcher(owner: unknown, name: string, delegate: unknown): void;
  /** Unbind All Events From <Dispatcher>. */
  unbindAllDispatcher(owner: unknown, name: string): void;
  /**
   * Call <Dispatcher>: runs every event bound to `owner`'s dispatcher `name`
   * in bind order, each with `values` keyed by its own parameter names, in the
   * caller's frame like Call Custom Event. Latent work in a listener does not
   * hold the caller.
   */
  callDispatcher(owner: unknown, name: string, values: readonly unknown[]): void;
  /**
   * Call Global <Name>: runs Global Event `guid` on every object whose script has its event node, in the order
   * they became active, each with `args` (the event's fields by name), in the caller's frame. No target: the
   * caller receives it too when it listens. Latent work in a receiver does not hold the caller.
   */
  callGlobalEvent(guid: string, args: Record<string, unknown>): void;
  /**
   * Run a compiled entry point on a specific classId (Call Parent Event).
   * Uses `self` as the receiver so parent graphs see the child instance.
   */
  invokeEvent(
    classId: string,
    eventName: string,
    args?: Record<string, unknown>,
  ): void;
  invokeFunction(
    target: EngineObject | string | null | undefined,
    functionName: string,
    args?: Record<string, unknown>,
  ): Record<string, unknown> | PromiseLike<Record<string, unknown>>;
  /**
   * Call <Function> Parent: runs function `functionName` of the nearest class in `parentClassId`'s lineage that has
   * one, on `self`, and returns its outputs. `parentClassId` is the parent of the Class whose graph holds the node,
   * never of `self`'s class. No implementation there (an engine base's, or none at all) returns no outputs, so each
   * reads its default.
   */
  invokeParentFunction(
    parentClassId: string,
    functionName: string,
    args?: Record<string, unknown>,
  ): Record<string, unknown> | PromiseLike<Record<string, unknown>>;
  getPressedKeys?(): readonly InputKey[];
  /** Whether a key is held this tick: the control itself, whatever the modifier rule does to bindings (`InputResolver.isKeyDown`). */
  isKeyDown?(key: InputKey): boolean;
  getCursorPosition(): { x: number; y: number; pressed: boolean };
  /** This tick's contacts in Finger order, including those lifted this tick. */
  getTouches?(): readonly TouchInput[];
  /** This tick's Began, Moved, Ended and Cancelled records in input order. */
  getTouchEvents?(): readonly TouchInput[];
  /** Reading it starts the device's motion input (once per session). */
  getDeviceMotion?(): DeviceMotionState;
  calibrateTilt?(): void;
  setCursorVisible(visible: boolean): void;
  setGamepadRumble?(
    gamepadIndex: number,
    intensity: number,
    durationMs: number,
  ): void;
  vibrateDevice?(durationMs: number): void;
  gamepadConnections?: ReadonlyArray<{
    gamepadIndex: number;
    connected: boolean;
  }>;
  /** `waterDepth`: how deep the found body is below its surface. */
  sampleWater(position: Vec3, waterActor?: Actor | null): WaterSample & { actor: Actor | null; waterDepth: number };
  lineTrace(
    start: Vec3,
    end: Vec3,
    channel?: string,
    /** `ignoreSelf` (Ignore Self) is on unless false: the calling actor, or a calling component's actor, is never hit. */
    options?: { drawDebug?: boolean; actorsToIgnore?: readonly (Actor | null)[]; ignoreSelf?: boolean },
  ): {
    hit: boolean;
    location: Vec3 | null;
    normal: Vec3 | null;
    distance: number;
    actor: Actor | null;
  };
  projectCursorToScene(
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
  ): ScreenProjection;
  projectTouchToScene(
    finger: number,
    channel?: string,
    options?: { drawDebug?: boolean; duration?: number },
  ): ScreenProjection;
  /**
   * Project World to Screen: where a world point shows in the game view, in Get Cursor Position's pixels, through the
   * view the main Scene is drawn with. `behindCamera` points project mirrored through the view's centre.
   */
  projectWorldToScreen(worldLocation: Vec3): { screenPosition: { x: number; y: number }; behindCamera: boolean };
  /**
   * Deproject Screen to World: the ray Project Cursor to Scene casts through a game view point, and in a 2D Scene the
   * point on the 2D plane (Z 0) under it (`worldLocation`; the ray's origin in a 3D Scene).
   */
  deprojectScreenToWorld(screenPosition: { x: number; y: number }): { worldOrigin: Vec3; worldDirection: Vec3; worldLocation: Vec3 };
  sphereOverlap(
    center: Vec3,
    radius: number,
    channel?: string,
  ): OverlapResult & { actors: Actor[] };
  /** Box Trace, Capsule Trace and Sphere Shape Sweep; Ignore Self as `lineTrace`'s. */
  shapeSweep(
    shape: ColliderShape,
    start: PhysicsTransform,
    end: PhysicsTransform,
    channel?: string,
    actorsToIgnore?: readonly (Actor | null)[],
    ignoreSelf?: boolean,
  ): {
    hit: boolean;
    location: Vec3 | null;
    normal: Vec3 | null;
    distance: number;
    actor: Actor | null;
  };
  /** Multi Line Trace (`shape` null) and Multi Sphere Trace: Hit Result structures, nearest first, one per actor. */
  multiTrace(
    shape: ColliderShape | null,
    start: PhysicsTransform,
    end: PhysicsTransform,
    channel?: string,
    actorsToIgnore?: readonly (Actor | null)[],
    ignoreSelf?: boolean,
  ): { Hit: boolean; Location: Vec3; Normal: Vec3; Actor: Actor | null; Distance: number }[];
  /** Box and Capsule Overlap Actors: the live actors `shape` at `pose` overlaps. */
  shapeOverlap(shape: ColliderShape, pose: PhysicsTransform, channel?: string): Actor[];
  addImpulse(
    actor: EngineObject | null | undefined,
    impulse: Vec3,
    strength?: number,
  ): void;
  moveCharacter(
    actor: EngineObject | null | undefined,
    translation: Vec3,
    offset?: number,
    collider?: EngineObject | null,
  ): void;
  /** Play Sound Attached: a voice that follows a component (or an actor; the running one when empty). Returns a Sound Handle naming the voice (`script:<Id>`). */
  playSoundAttached(asset: string, attachTo?: unknown, bone?: unknown, location?: unknown, rotation?: unknown, locationType?: unknown, stopWithTarget?: unknown,
    volume?: number, pitch?: unknown): { Id: number };
  /** Play Sound 2D: a voice with no place and no attenuation, whatever its Audio asset uses. */
  playSound2D(asset: string, volume?: number, pitch?: unknown): { Id: number };
  /** Play Sound at Location: a voice at a fixed world position (spatial when its Audio has Sound Attenuation). */
  playSoundAtLocation(asset: string, location: unknown, volume?: number, pitch?: unknown): { Id: number };
  spawnParticlesAtLocation(system: unknown, location: unknown, rotation: unknown, scale: unknown, autoDestroy?: unknown): Actor | null;
  spawnParticlesAttached(system: unknown, attachTo: unknown, bone: unknown, locationOffset: unknown, rotationOffset: unknown,
    autoDestroy?: unknown): Actor | null;
  spawnDecal(material: unknown, location: unknown, rotation: unknown, size?: unknown, lifetime?: unknown, fadeOutDuration?: unknown,
    tint?: unknown, opacity?: unknown): void;
  setChannelVolume(channelGuid: string, volume: number): void;
  setGlobalVolume(volume: number): void;
  changeScene(scene: string): void;
  createSceneLayer(assetGuid: string, zOrder?: number): SceneLayer | null;
  createSceneLayerAsync(assetGuid: string, zOrder?: number): Promise<SceneLayer | null>;
  removeSceneLayer(layer: EngineObject | string | null | undefined): void;
  clearSceneLayers(): void;
  /** A new pass on the post-processing every Scene Layer shares: its Material Object, or null when nothing was registered. */
  registerSceneLayerPostProcess(materialGuid: string): PostProcessMaterialObject | null;
  /** Removes the first pass using the Material from the post-processing every Scene Layer shares. */
  unregisterSceneLayerPostProcess(materialGuid: string): void;
  /** The new pass's Material Object, or null when nothing was registered. */
  registerScenePostProcess(materialGuid: string): PostProcessMaterialObject | null;
  unregisterScenePostProcess(materialGuid: string): void;
  getOwningSceneLayer(target: unknown): SceneLayer | null;
  /** Get Scene Layer Z-Order: a live layer instance's order among the layers; 0 for anything else. */
  getSceneLayerZOrder(layer: unknown): number;
  /** Set Scene Layer Z-Order: the layer instance draws, takes pointer hits and owns focus in its new order. */
  setSceneLayerZOrder(layer: unknown, zOrder: number): void;
  /** A Scene Layer actor's or 2D component's layout block (`slot`, `container`, `size`, a top-level actor's `canvas`) as scripts read it (`scriptLayoutBlock`). */
  getLayoutBlock(target: unknown, block: string): Record<string, unknown>;
  /**
   * Get Canvas Position: where layout placed a Scene Layer actor for the current view, in layer units: the centre and size
   * of its laid-out rectangle (zero before its first layout or for anything else).
   */
  getCanvasPosition(target: unknown): { position: { x: number; y: number }; size: { x: number; y: number } };
  /**
   * Canvas to Drawn Location: where the view draws a place on the design canvas that goes with a Scene Layer actor (its
   * anchors and Alignment applied), the space of physics, traces, children and component world locations. A child's place
   * is drawn space already and returned as given; so is any place for an actor in no layer, with one warning.
   */
  canvasToDrawnLocation(target: unknown, location: unknown): { x: number; y: number; z: number };
  /** Drawn to Canvas Location: `canvasToDrawnLocation` reversed, the place Set Actor Location takes. */
  drawnToCanvasLocation(target: unknown, location: unknown): { x: number; y: number; z: number };
  /** Write fields of a Scene Layer actor's or 2D component's layout block; the layout runs again from it. */
  setLayoutBlock(target: unknown, block: string, fields: Record<string, unknown>): void;
  getScalability(): ScalabilitySnapshot | null;
  requestScalability(request: ScalabilityRequest): ScalabilityResult;
  setMaterialFloatParameter(
    material: unknown,
    name: string,
    value: number,
  ): void;
  /** Set Global Float / Vector / Color Parameter: the session value of `name` in Global Parameter Collection `collection`. */
  setGlobalFloatParameter(collection: unknown, name: string, value: number): void;
  /** Each vector member sets only a parameter of its own width. */
  setGlobalVector2Parameter(collection: unknown, name: string, value: Vec2): void;
  setGlobalVector3Parameter(collection: unknown, name: string, value: Vec3): void;
  setGlobalVector4Parameter(collection: unknown, name: string, value: Vec4): void;
  setGlobalColorParameter(collection: unknown, name: string, value: ScriptColor): void;
  getGlobalFloatParameter(collection: unknown, name: string): { found: boolean; value: number };
  getGlobalVector2Parameter(collection: unknown, name: string): { found: boolean; value: Vec2 };
  getGlobalVector3Parameter(collection: unknown, name: string): { found: boolean; value: Vec3 };
  getGlobalVector4Parameter(collection: unknown, name: string): { found: boolean; value: Vec4 };
  getGlobalColorParameter(collection: unknown, name: string): { found: boolean; value: ScriptColor };
  setMaterialColorParameter(
    material: unknown,
    name: string,
    value: ScriptColor,
  ): void;
  /** Each vector member sets only a parameter of its own width. */
  setMaterialVector2Parameter(material: unknown, name: string, value: Vec2): void;
  setMaterialVector3Parameter(material: unknown, name: string, value: Vec3): void;
  setMaterialVector4Parameter(material: unknown, name: string, value: Vec4): void;
  setMaterialTextureParameter(
    material: unknown,
    name: string,
    value: string | null,
  ): void;
  setMaterialTextureParameterAsync(material: unknown, name: string, value: string | null): Promise<void>;
  getPostProcessEntry(owner: unknown, entryId: string): PostProcessMaterialObject | null;
  getMaterialFloatParameter(material: unknown, name: string): { found: boolean; value: number };
  getMaterialColorParameter(material: unknown, name: string): { found: boolean; value: ScriptColor };
  getMaterialVector2Parameter(material: unknown, name: string): { found: boolean; value: Vec2 };
  getMaterialVector3Parameter(material: unknown, name: string): { found: boolean; value: Vec3 };
  getMaterialVector4Parameter(material: unknown, name: string): { found: boolean; value: Vec4 };
  getMaterialTextureParameter(material: unknown, name: string): { found: boolean; value: string | null };
  resetMaterialFloatParameter(material: unknown, name: string): boolean;
  resetMaterialColorParameter(material: unknown, name: string): boolean;
  resetMaterialVector2Parameter(material: unknown, name: string): boolean;
  resetMaterialVector3Parameter(material: unknown, name: string): boolean;
  resetMaterialVector4Parameter(material: unknown, name: string): boolean;
  resetMaterialTextureParameter(material: unknown, name: string): boolean;
  setMeshMaterial(component: unknown, materialGuid: string | null): MaterialObject | null;
  setMeshMaterialAsync(component: unknown, materialGuid: string | null): Promise<MaterialObject | null>;
  getMaterialAsset(material: unknown): string | null;
  /** View through `target`'s first Camera component; None (or an actor without one) returns the view to the Scene's Layer Camera. */
  possessCamera(target: unknown): void;
  /** Possess Camera With Blend: Possess Camera, easing the view over `seconds` along an Easing Curve member. */
  possessCameraWithBlend(target: unknown, seconds: unknown, curve: unknown): void;
  /** The session's Scene Camera Manager. */
  getSceneCameraManager(): EngineObject | null;
  getRenderTargetMode(guid: string | null): RenderTargetMode;
  getRenderTargetTextureTarget(guid: string | null): string | null;
  /** Convert to Sprite: the texture-backed Sprite value showing a Texture whole (`textureSpriteId`); "" for none or a Render Target Texture. */
  convertTextureToSprite(guid: unknown): string;
  captureRenderTarget(target: unknown): void;
  /** Recapture every reflection probe once the play world settles. */
  recaptureReflectionProbes(): void;
  getRenderTargetCaptureProperty(target: unknown, key: RenderTargetCaptureProperty): unknown;
  setRenderTargetCaptureProperty(target: unknown, key: RenderTargetCaptureProperty, value: unknown): void;
  getCameraFieldOfView(target: unknown): number;
  setCameraFieldOfView(target: unknown, fov: number): void;
  getCameraOrthographicSize(target: unknown): number;
  setCameraOrthographicSize(target: unknown, size: number): void;
  /** Set Collider Box / Sphere / Capsule Shape: the Collider's shape and size, its 2D kind in a 2D world. */
  setColliderShape(target: unknown, kind: "box" | "sphere" | "capsule", size: { halfExtents?: unknown; radius?: unknown; halfHeight?: unknown }): void;
  /** Set Sprite Tint / Set Sprite Flip: the Sprite component's `tint` or `flipX` and `flipY`, as its Inspector rows write them. */
  setSpriteTint(target: unknown, tint: unknown): void;
  setSpriteFlip(target: unknown, flipX: unknown, flipY: unknown): void;
  /** Get Sprite Tint / Get Sprite Flip: white and unflipped without a Sprite component. */
  getSpriteTint(target: unknown): Vec4;
  getSpriteFlip(target: unknown): { flipX: boolean; flipY: boolean };
  /** World to Tile / Tile to World: a Tilemap's cell at a world location, and a cell's centre in the world. */
  worldToTile(target: unknown, location: unknown): { x: number; y: number; inBounds: boolean };
  tileToWorld(target: unknown, x: unknown, y: unknown): { location: Vec3; inBounds: boolean };
  /** Get Tile: the Tileset and its tile id (1 up; 0 empty) on a layer's cell. */
  getTile(target: unknown, layer: unknown, x: unknown, y: unknown): { tileset: string; tileId: number; hasTile: boolean };
  /** Set Tile (`tileset` and `tileId`) / Clear Tile (`null`, 0): one cell of the Tilemap component's session copy; false when nothing could be written. */
  setTile(target: unknown, layer: unknown, x: unknown, y: unknown, tileset: unknown, tileId: unknown): boolean;
  setLightEnabled(target: unknown, enabled: boolean): void;
  setLightColor(
    target: unknown,
    color: { x: number; y: number; z: number; w?: number },
  ): void;
  setLightIntensity(target: unknown, intensity: number): void;
  /** Is Light Enabled: false for a target without a light. */
  isLightEnabled(target: unknown): boolean;
  /** Get Light Color: white, with alpha 1, for a target without a light. */
  getLightColor(target: unknown): { x: number; y: number; z: number; w: number };
  /** Get Light Intensity: 0 for a target without a light. */
  getLightIntensity(target: unknown): number;
  btFinish(result: "success" | "failure"): void;
  btEvaluate(value: boolean): void;
  getBlackboard(key: string): unknown;
  setBlackboard(key: string, value: unknown): void;
  findPathTo(from: Vec3, to: Vec3): Vec3[];
  /** Move to: starts the move; `track` (its On Finished is wired) returns the handle for `waitMoveTo`, else 0. */
  moveTo(actor: EngineObject | null | undefined, destination: Vec3, track?: boolean): number;
  /** Move to's On Finished: how the move ended, never in the tick it started. */
  waitMoveTo(handle: number): PromiseLike<MoveToResult> | MoveToResult;
  stopMovement(actor: EngineObject | null | undefined): void;
  isPathValid(from: Vec3, to: Vec3): boolean;
  isNavigationBeingBuilt(): boolean;
  getClosestNavigablePoint(point: Vec3): Vec3 | null;
  getRandomPointInRadius(center: Vec3, radius: number): Vec3 | null;
  addObstacle(kind: string, pose: Vec3, size: Vec3): string;
  removeObstacle(id: string): void;
  animFacts?: AnimStateFacts;
  /**
   * The component whose event a Code class's component event method runs for (the last parameter of `beginOverlap`,
   * `click`, …): null outside such a call, or when the component is gone.
   */
  readonly eventComponent: ActorComponent | null;
  /** Exit Time Reached: whether this tick's `animFacts` crossed `exitTime`. */
  animExitTimeReached(exitTime: number): boolean;
  /**
   * Per-script-instance / per-node mutable state for Do Once, Do N, Flip Flop,
   * Gate. Never module-global — keyed by the receiving Object, or by the
   * calling object for a static Function Library call.
   */
  flowState(nodeId: string): Record<string, unknown>;
}

export type VariableStore = {
  getVariable(name: string): unknown;
  setVariable(name: string, value: unknown): void;
};

export type BtScriptExtras = Pick<
  ScriptContext,
  "btFinish" | "btEvaluate" | "getBlackboard" | "setBlackboard"
>;

export type ScriptExtras = Partial<BtScriptExtras> & {
  commandResult?: { success: boolean; output: string };
  /** Staged migration state follows nested function/library calls. */
  saveMigrationData?: SaveGameMigrationData;
  animFacts?: AnimStateFacts;
  /** The sending component of a component event an `anyComponent` entry runs for (`ScriptContext.eventComponent`). */
  eventComponent?: ActorComponent | null;
  variableStore?: VariableStore;
  /**
   * Static library contexts have no Self; their tweens and stateful flow nodes
   * (Do Once, Do N, Flip Flop, Gate) belong to the calling owner.
   */
  callerOwner?: EngineObject | null;
};

/** The calling frame a nested dispatch inherits: delta and tick index. */
export type CallerFrame = { deltaSeconds: number; tickIndex: number; /** The caller waits for an implementation that does. */ waits?: boolean };

export type CompiledScript = ScriptBundleEntry;

export type LoadedScript = {
  script: CompiledScript;
  exports: CompiledModuleExports;
};

/**
 * The `ScriptContext` members that capture only host-lifetime state: `this`, the host services, the
 * seeded RNG and module-level helpers, never the calling object, tick, arguments or extras. The host
 * builds them once and every context inherits them; none reads the context's `this`. Every other member
 * is a value set per call or a method reading the call from its context (`createScriptContextClass`).
 */
export type HostContextKey =
  | "getSaveData" | "getSaveField" | "setSaveField" | "saveGameFieldNamed" | "registerSaveActor" | "assetRegistry" | "breakpoints" | "formatValue" | "checkInfiniteLoop" | "loopGuard" | "log" | "nullAccess" | "destroyedAccess" | "holdFrame" | "createObject" | "$createObject" | "collectGarbage" | "assertFailed" | "assertEqual" | "print"
  | "eventDelegate" | "bindDispatcher" | "unbindDispatcher" | "unbindAllDispatcher"
  | "setGlobalFloatParameter" | "setGlobalVector2Parameter" | "setGlobalVector3Parameter" | "setGlobalVector4Parameter" | "setGlobalColorParameter"
  | "getGlobalFloatParameter" | "getGlobalVector2Parameter" | "getGlobalVector3Parameter" | "getGlobalVector4Parameter" | "getGlobalColorParameter"
  | "drawDebug" | "getPostProcessEntry" | "getMaterialFloatParameter" | "getMaterialColorParameter"
  | "getMaterialVector2Parameter" | "getMaterialVector3Parameter" | "getMaterialVector4Parameter" | "getMaterialTextureParameter" | "resetMaterialFloatParameter"
  | "resetMaterialColorParameter" | "resetMaterialVector2Parameter" | "resetMaterialVector3Parameter" | "resetMaterialVector4Parameter" | "resetMaterialTextureParameter"
  | "setMeshMaterial" | "getMaterialAsset" | "setMaterialFloatParameter"
  | "setMaterialColorParameter" | "setMaterialVector2Parameter" | "setMaterialVector3Parameter" | "setMaterialVector4Parameter" | "setMaterialTextureParameter"
  | "eulerScratch" | "rotatorToQuat" | "rotatorToQuatScalar" | "quatToRotator" | "quatToRotatorScalar"
  | "combineRotators" | "combineRotatorsScalar" | "inverseRotator" | "inverseRotatorScalar" | "deltaRotator" | "deltaRotatorScalar"
  | "lerpRotator" | "lerpRotatorScalar" | "rotatorForward" | "rotatorRight" | "rotatorUp" | "rotatorAxisScalar"
  | "lookAtRotator" | "lookAtRotatorScalar" | "multiplyQuats" | "multiplyQuatsScalar" | "inverseQuat" | "inverseQuatScalar"
  | "slerpQuats" | "slerpQuatsScalar" | "quatRotateVector" | "quatRotateVecScalar" | "normalizeQuat" | "normalizeQuatScalar"
  | "randomInRange" | "randomDraw" | "seededRandomDraw" | "getGlobalRandomSeed" | "setGlobalRandomSeed"
  | "randomSeedStep" | "setActorHidden" | "isActorHidden" | "setComponentVisible" | "isComponentVisible" | "getElementVisibility" | "setElementVisibility" | "componentTransform"
  | "setComponentTransform" | "actorDistance" | "getRenderTransform" | "setRenderTransform" | "setRenderTransformValue"
  | "addActorLocalOffset" | "addActorLocalOffsetXYZ" | "addActorLocalRotation" | "addActorLocalRotationPYR"
  | "addActorWorldRotation" | "addActorWorldRotationPYR"
  | "getActorWorldLocation" | "setActorWorldLocation" | "getActorWorldRotation" | "setActorWorldRotation"
  | "getActorWorldScale" | "setActorWorldScale" | "findNearestActor" | "directionToActor"
  | "teleportActor" | "getActorTags" | "setActorTags" | "getObjectClass" | "classIsChildOf" | "getDisplayName"
  | "playCameraShake" | "playCameraShakeOnSceneLayer" | "playWorldCameraShake" | "stopCameraShake" | "stopAllCameraShakes"
  | "setCameraShakePaused" | "setCameraShakeScale" | "isCameraShakePlaying" | "isCameraShakePaused"
  | "stopSoundHandle" | "setSoundVolume" | "setSoundPitch" | "fadeInSound" | "fadeOutSound" | "isSoundPlaying" | "getSoundVolume"
  | "getSoundPitch" | "pauseSound" | "resumeSound" | "isSoundPaused" | "getChannelVolume" | "getGlobalVolume"
  | "easeAlpha" | "physicsVelocity" | "setPhysicsVelocity" | "addForce" | "addTorque" | "setMotionType" | "getMotionType" | "getMovementBase" | "setActorCollisionEnabled"
  | "isActorCollisionEnabled" | "setAxisLocks" | "getAxisLocks"
  | "clearTimer" | "setTimerPaused" | "timerExists" | "isTimerActive" | "isTimerPaused" | "timerRemaining" | "timerElapsed" | "clampToRange" | "isInRange" | "lerpFloatRange"
  | "mapFloatRange" | "evaluateCurve" | "curveTimeRange" | "floatCurveValueRange" | "getCurveObject"
  | "curveObjectValue" | "curveObjectTimeRange" | "curveObjectValueRange" | "curveObjectKeyCount" | "curveObjectCurve" | "timelineClipControl" | "timelineClipState" | "getTimeline" | "getTimelineClip" | "getLoadedTimelineClips" | "timelineProxy" | "timelineProxyGet" | "getAllActorsOfClass" | "getActorOfClass" | "attachActor"
  | "detachActor" | "getParent" | "getActorName" | "setOwner" | "getOwner" | "executeConsoleCommand" | "getFirstComponentOfType"
  | "getAllComponentsOfType" | "getSceneLoadingProgress" | "getTargetSceneName" | "releaseAssetLoad"
  | "getAssetLoadHandleState" | "getAssetLoadHandleProgress" | "getAssetLoadState" | "loadSceneAsync"
  | "unloadSceneAsync" | "isSceneLoaded" | "getSceneLoadProgress" | "getSceneState" | "getProjectName"
  | "getProjectVersion" | "getBuildNumber" | "getDeltaSeconds" | "getFrameCount" | "getTimeNow" | "getDateNow" | "getTimeMs"
  | "getTimeDilation" | "setTimeDilation" | "getGameTimeSeconds" | "getRealTimeSeconds" | "getFramesPerSecond" | "formatTime" | "addDaysToDate" | "daysBetweenDates" | "getLocalTimeNow"
  | "getLocalDateNow" | "setGamePaused" | "isGamePaused" | "isLoading" | "quitGame" | "setInputMode" | "getInputMode" | "setMouseLock" | "isMouseLocked" | "getPlatform" | "paletteColor" | "isPaletteColorValid"
  | "makePaletteColor" | "paletteColorNames" | "paletteNames" | "isTouchDevice" | "isInEditor" | "isDevelopmentBuild"
  | "getViewportSize" | "getLocale" | "copyToClipboard" | "openUrl" | "newGuid" | "getSubsystem" | "getGameInstance" | "isA" | "getAnimGraphVariable"
  | "getBlackboardValue" | "hasBlackboardKey" | "setBlackboardValue"
  | "setAnimGraphVariable" | "getAnimGraphCurrentState" | "jumpAnimGraphState" | "getAnimGraphTickMode"
  | "playSlotAnimation" | "stopSlotAnimation" | "isSlotActive"
  | "setAnimGraphTickMode" | "setChannelVolume"
  | "setGlobalVolume" | "changeScene" | "createSceneLayer" | "removeSceneLayer" | "clearSceneLayers"
  | "registerSceneLayerPostProcess" | "unregisterSceneLayerPostProcess"
  | "registerScenePostProcess" | "unregisterScenePostProcess"
  | "getOwningSceneLayer" | "getSceneLayerZOrder" | "setSceneLayerZOrder" | "getLayoutBlock" | "setLayoutBlock" | "getCanvasPosition" | "canvasToDrawnLocation" | "drawnToCanvasLocation"
  | "getScalability" | "requestScalability" | "possessCamera" | "possessCameraWithBlend" | "getSceneCameraManager" | "getRenderTargetMode"
  | "getRenderTargetTextureTarget" | "convertTextureToSprite" | "captureRenderTarget" | "recaptureReflectionProbes" | "getRenderTargetCaptureProperty"
  | "setRenderTargetCaptureProperty" | "getCameraFieldOfView" | "setCameraFieldOfView" | "getCameraOrthographicSize"
  | "setCameraOrthographicSize" | "setColliderShape" | "setSpriteTint" | "setSpriteFlip" | "getSpriteTint" | "getSpriteFlip" | "worldToTile" | "tileToWorld" | "getTile" | "setTile" | "setLightEnabled" | "setLightColor" | "setLightIntensity" | "isLightEnabled" | "getLightColor" | "getLightIntensity" | "findPathTo"
  | "isPathValid" | "isNavigationBeingBuilt" | "getClosestNavigablePoint" | "getRandomPointInRadius" | "addObstacle" | "removeObstacle"
  | "codeInvoke" | "codeTick";
export type HostContextMembers = Pick<ScriptContext, HostContextKey>;
