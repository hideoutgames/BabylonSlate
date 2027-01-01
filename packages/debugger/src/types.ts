import type { GpuDebugPart, QualityGroup, ShadowDebugPart, WaterDebugPart, WorldDebugPart } from "@haptic/core";
export type CommandTier = "core" | "debug";

export type CommandParamType = "string" | "float" | "int" | "bool" | "enum";

export type ConsoleCompleteKind = "scenes" | "actors" | "commands";

export type CommandParameter = {
  name: string;
  type: CommandParamType;
  optional?: boolean;
  defaultValue?: unknown;
  enumValues?: readonly string[];
  complete?: ConsoleCompleteKind;
  /** Last parameter only: also takes the remaining positional tokens, joined by spaces. */
  rest?: boolean;
  /** Words accepted besides a value of `type` (any case), passed on as written here: `framecap reset`. */
  keywords?: readonly string[];
};

export type ConsoleCompletionContext = {
  scenes?: readonly string[];
  actors?: readonly string[];
  commands?: readonly string[];
};

export type CommandResult = {
  success: boolean;
  output: string;
};

export type ConsoleCommandHost = {
  /** Returns false when no loaded scene matches the guid. */
  changeScene(sceneAssetGuid: string): boolean | void;
  quality(group?: QualityGroup, choice?: string, value?: string): CommandResult;
  /** `antialiasing method`: the session's Anti-Aliasing Method over the project's (`msaa`, `fxaa`, `off` or `reset`); bare, a query. */
  antiAliasingMethod(method?: string): CommandResult;
  /** `waterstyle`: the session's Water Style over the Scene's and the project's, or `reset`; bare, a query. */
  waterStyle?(style?: string): CommandResult;
  setFrameCap(fps: number): void;
  /** `framecap reset`: drop the session's frame cap, back to the one the session started with. */
  resetFrameCap?(): void;
  /** The session's master volume over the Audio Mixer's; null drops it, back to the Audio Mixer's. */
  setVolume(volume: number | null): void;
  getFrameCap?(): number;
  /** The cap in force comes from the project's Automatic Play Frame Cap, not from a number someone chose. */
  isFrameCapAutomatic?(): boolean;
  /** The session's master volume, null while the Audio Mixer's own applies. */
  getVolume?(): number | null;
  quit(): void;
  setShowFps?(enabled: boolean): void;
  setStat?(name: string, enabled: boolean): void;
  setShowCollision?(enabled: boolean): void;
  setShowBounds?(enabled: boolean): void;
  setWireframe?(enabled: boolean): void;
  setFreeCam?(enabled: boolean): void;
  setShowNav?(enabled: boolean): void;
  setShowPathfinding?(enabled: boolean): void;
  setShowNavAgent?(enabled: boolean): void;
  setBehaviourTreeDebug?(enabled: boolean): void;
  setShowAudioDebug?(enabled: boolean): void;
  setLightsDebug?(enabled: boolean): void;
  /** `showocclusion`: overlay the occlusion buffer and what it culls. */
  setShowOcclusion?(enabled: boolean): void;
  /** `freezeocclusion`: keep testing against the occlusion the view last drew while the camera moves. */
  setFreezeOcclusion?(enabled: boolean): void;
  setPostProcessing?(enabled: boolean): void;
  setRenderTargetCaptures?(enabled: boolean): void;
  /** `waterdebug`: switch one part of water off or back on for the session, to measure what it costs. */
  setWaterDebug?(part: WaterDebugPart, enabled: boolean): void;
  /** `worlddebug`: switch one share of the world's main colour pass off (to measure it) or back on. */
  setWorldDebug?(part: WorldDebugPart, enabled: boolean): void;
  /** `gpudebug`: draw with one of the frame's GPU savings (on, the default), or the longer way it replaced (off). */
  setGpuDebug?(part: GpuDebugPart, enabled: boolean): void;
  /** `shadowdebug`: switch one part of shadow drawing off or back on for the session, to measure what it costs. */
  setShadowDebug?(part: ShadowDebugPart, enabled: boolean): void;
  /** `discardsamples`: discard multisampled samples after a frame's last resolve of them (the default), or keep them to compare. */
  setDiscardSamples?(enabled: boolean): void;
  /** `holdframes`: keep Play's frames that repeat the last one from the GPU (on), or submit every one for the session (off). */
  setHoldFrames?(enabled: boolean): void;
  /** `allocations`: account for what each thread allocates outside its JavaScript heap, by call site, and log it every 15 s. */
  setAllocationAccount?(enabled: boolean): void;
  /** Counts the garbage collections of the page and the game worker (`collections`), or stops. */
  setCollectionCount?(enabled: boolean): void;
  /** Leads the browser to a full collection of the page's heap that frees something (`collections nudge`). */
  nudgeCollections?(): void;
  /** `scenelayers`: composite Play's Scene Layers (on) or hide them all (off), to measure what drawing at the device's resolution for them costs. */
  setSceneLayers?(enabled: boolean): void;
  /** `fsrdebug output`: end Play's upscale at the output (device) or at the view's own size (view). */
  setFsrOutput?(output: "device" | "view"): void;
  /** `layerdebug clears`: clear depth and stencil before each Scene Layer drawn over the world (on), or leave them (off). */
  setLayerDebug?(part: "clears" | "skipclears" | "mixtextures", enabled: boolean): void;
  /** `renderreset`: rebuild the Play view's frame graph, reallocate its shadow maps, or render nothing for 3 s. */
  resetRendering?(what: "graph" | "shadows" | "idle"): void;
  /** Start (restart) or stop measuring GPU-busy time per frame; the Play view's diagnostics report it. */
  setGpuBusyProbe?(enabled: boolean): void;
  /**
   * `gpuprobe`: start (restart) or stop recording each frame's GL passes and shadow map draws, run the serialised
   * stage-fence frames, time each stage and pass with GPU timer queries, or fence a burst of frames for their period.
   */
  setGpuProbe?(action: "on" | "off" | "serial" | "timers" | "burst"): void;
  /** `gpuload`: units of a fixed GPU load drawn in every rendered frame; 0 stops it. */
  setGpuLoad?(units: number): void;
  /** `gpuload`: the units drawn now. */
  getGpuLoad?(): number;
  /** `framephase`: when Play's Engine runs its frames; null returns to Play's own. */
  setFramePhase?(phase: "animationFrame" | "afterUpdate" | null): void;
  /** `framephase`: when Play's Engine runs its frames now. */
  getFramePhase?(): "animationFrame" | "afterUpdate";
  /** `framepacing`: how Play waits for its next frame under a frame cap; null returns to Play's own. */
  setFramePacing?(pacing: "timer" | "everyFrame" | null): void;
  /** `framepacing`: how Play waits for its next frame under a frame cap now. */
  getFramePacing?(): "timer" | "everyFrame";
  /** How many rendered frames the Engine may queue on the GPU; "off" lifts the limit (`framesinflight`). */
  setFramesInFlight?(mode: "off" | 2 | 3): void;
  /** `framesinflight`: the limit now. */
  getFramesInFlight?(): "off" | 2 | 3;
  /** Store whether the next project Engine keeps its drawing buffer (applies after an editor reload). */
  setPreserveDrawingBuffer?(enabled: boolean): void;
  dumpActors?(): string;
  /** `inspect`: an actor's position and variables by GUID or unique exact name, or why none matches. */
  inspectActor?(query: string): CommandResult;
  possessActorCamera?(query: string): CommandResult;
  destroyActor?(query: string): CommandResult;
  pause?(): void;
  resume?(): void;
  step?(): void;
  setTimeDilation?(rate: number): void;
  getTimeDilation?(): number;
  /** `gc`: request an object collection pass at the end of the current tick. */
  collectGarbage?(): void;
  /** `gc stats`: the collectable object count and the last pass. */
  garbageStats?(): string;
  dumpLog?(): string;
  startSnapshot?(): void | CommandResult;
  stopSnapshot?(): void | CommandResult;
};

export type RegisteredCommand = {
  name: string;
  tier: CommandTier;
  description: string;
  category?: string;
  parameters: readonly CommandParameter[];
  run(args: Record<string, unknown>, host: ConsoleCommandHost): CommandResult;
};

export type CommandRegistry = {
  register(command: RegisteredCommand): void;
  get(name: string): RegisteredCommand | undefined;
  list(): readonly RegisteredCommand[];
  execute(line: string, host: ConsoleCommandHost): CommandResult;
};
