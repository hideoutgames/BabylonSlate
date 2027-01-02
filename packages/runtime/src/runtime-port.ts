import type { ControlMessage } from "@haptic/bridge";
import type { RuntimeDriver } from "./driver";

type Control<Type extends ControlMessage["type"]> = Extract<ControlMessage, { type: Type }>;

/** What a running game hears from the page that shows it: the view's events, and how far each load's presentation is. */
export type ViewControl = Control<
  | "sceneLayerScroll" | "sceneLayerControl" | "sceneLayerFocusNavigate" | "sceneLayerPointer" | "sceneLayerView" | "sceneLayerResize"
  | "gameView" | "audioVoiceEnded" | "particlePlaybackEnded" | "scalabilityStatus" | "ragdollPoseCaptured" | "animVisibility" | "insideFrustum" | "portalsInView"
  | "sceneLoadingPainted" | "sceneLoadProgress" | "sceneModelsReady" | "sceneLayerLoadingPainted" | "sceneLayerReady"
  | "sceneStreamProgress" | "sceneStreamReady" | "sceneStreamFailed"
>;

/** How a runtime takes each view control, in the game worker and in process alike. A kind without an entry is a type error. */
const VIEW_CONTROLS: { [Type in ViewControl["type"]]: (runtime: RuntimeDriver, control: Control<Type>) => void } = {
  sceneLayerScroll: (runtime, { layerId, actorId, componentId, deltaX, deltaY }) => runtime.applySceneLayerScroll(layerId, actorId, componentId, deltaX, deltaY),
  sceneLayerControl: (runtime, control) => runtime.applySceneLayerControl(control),
  sceneLayerFocusNavigate: (runtime, { reverse }) => runtime.applySceneLayerFocusNavigate(reverse),
  sceneLayerPointer: (runtime, control) => runtime.applySceneLayerPointer(control),
  sceneLayerView: (runtime, { layerId, view }) => runtime.applySceneLayerView(layerId, view),
  sceneLayerResize: (runtime, { outputWidth, outputHeight, canvasWidth, canvasHeight, safeAreaInsets }) =>
    runtime.applySceneLayerResize(outputWidth, outputHeight, canvasWidth, canvasHeight, safeAreaInsets),
  gameView: (runtime, { view }) => runtime.applyGameView(view),
  audioVoiceEnded: (runtime, control) => runtime.applyAudioVoiceEnded(control),
  particlePlaybackEnded: (runtime, control) => runtime.applyParticlePlaybackEnded(control),
  scalabilityStatus: (runtime, { acknowledgement }) => runtime.applyScalabilityStatus(acknowledgement),
  ragdollPoseCaptured: (runtime, control) => runtime.applyRagdollPoseCaptured(control),
  animVisibility: (runtime, { visible, maxSlotId }) => runtime.setAnimVisibility(visible, maxSlotId),
  insideFrustum: (runtime, { inside, serial }) => runtime.applyInsideFrustum(inside, serial),
  portalsInView: (runtime, { portals }) => runtime.applyPortalsInView(portals),
  sceneLoadingPainted: (runtime, { sceneAssetGuid, sceneLoadId }) => runtime.notifySceneLoadingPainted(sceneAssetGuid, sceneLoadId),
  sceneLoadProgress: (runtime, { sceneAssetGuid, sceneLoadId, progress }) => runtime.notifySceneLoadProgress(sceneAssetGuid, sceneLoadId, progress),
  sceneModelsReady: (runtime, { sceneAssetGuid, sceneLoadId }) => runtime.notifySceneModelsReady(sceneAssetGuid, sceneLoadId),
  sceneLayerLoadingPainted: (runtime, { layerId, layerLoadId }) => runtime.notifySceneLayerLoadingPainted(layerId, layerLoadId),
  sceneLayerReady: (runtime, { layerId, layerLoadId }) => runtime.notifySceneLayerReady(layerId, layerLoadId),
  sceneStreamProgress: (runtime, { actorGuid, streamLoadId, progress }) => runtime.notifySceneStreamProgress(actorGuid, streamLoadId, progress),
  sceneStreamReady: (runtime, { actorGuid, streamLoadId }) => runtime.notifySceneStreamReady(actorGuid, streamLoadId),
  sceneStreamFailed: (runtime, { actorGuid, streamLoadId, message }) => runtime.notifySceneStreamFailed(actorGuid, streamLoadId, message),
};

export function applyViewControl(runtime: RuntimeDriver, control: ViewControl): void {
  (VIEW_CONTROLS[control.type] as (runtime: RuntimeDriver, control: ViewControl) => void)(runtime, control);
}

/** The game a page drives, wherever it runs: `send` posts to its worker, or hands the control to its in-process runtime. */
export interface RuntimePort {
  send(control: ViewControl): void;
}

/**
 * Reads the session's worker and runtime at each send. A session has one of the two, or neither before its game exists
 * and after it.
 */
export function runtimePort(
  worker: () => { postControl(control: ControlMessage): void } | null,
  runtime: () => RuntimeDriver | null,
): RuntimePort {
  return {
    send(control) {
      worker()?.postControl(control);
      const inProcess = runtime();
      if (inProcess) applyViewControl(inProcess, control);
    },
  };
}

/** The view callbacks of a Play Engine (`createEngine`, `createGameEngine`) that tell its game what the view did. */
export function viewToRuntimeCallbacks({ send }: RuntimePort) {
  return {
    onSceneLayerScroll: (event: Omit<Control<"sceneLayerScroll">, "type">) => send({ type: "sceneLayerScroll", ...event }),
    onSceneLayerControl: (event: Omit<Control<"sceneLayerControl">, "type">) => send({ type: "sceneLayerControl", ...event }),
    onSceneLayerFocusNavigate: (reverse: boolean) => send({ type: "sceneLayerFocusNavigate", reverse }),
    onSceneLayerPointer: (event: Omit<Control<"sceneLayerPointer">, "type">) => send({ type: "sceneLayerPointer", ...event }),
    onSceneLayerView: (layerId: string, { width, height, center }: { width: number; height: number; center: readonly [number, number] }) =>
      send({ type: "sceneLayerView", layerId, view: { width, height, center: [center[0], center[1]] } }),
    onSceneLayerResize: (size: Omit<Control<"sceneLayerResize">, "type">) => send({ type: "sceneLayerResize", ...size }),
    onGameView: (view: Control<"gameView">["view"]) => send({ type: "gameView", view }),
    onAudioVoiceEnded: (voiceId: string, dropped?: boolean) => send({ type: "audioVoiceEnded", voiceId, ...(dropped ? { dropped: true } : {}) }),
    onParticlePlaybackEnded: (report: Omit<Control<"particlePlaybackEnded">, "type">) => send({ type: "particlePlaybackEnded", ...report }),
    onScalabilityApplied: (acknowledgement: Control<"scalabilityStatus">["acknowledgement"]) => send({ type: "scalabilityStatus", acknowledgement }),
    onRagdollPoseCaptured: (result: Control<"ragdollPoseCaptured">) => send(result),
    onAnimVisibility: (visible: Uint32Array, maxSlotId: number) => send({ type: "animVisibility", visible, maxSlotId }),
    onInsideFrustum: (inside: Uint32Array, maxWatchId: number, serial: number) => send({ type: "insideFrustum", inside, maxWatchId, serial }),
    onPortalsInView: (portals: Control<"portalsInView">["portals"]) => send({ type: "portalsInView", portals }),
  };
}

/** What the Scene load and streaming readiness of a host tells its game (`createSceneLoadReadiness`, `createSceneStreamingReadiness`). */
export function readinessToRuntime({ send }: RuntimePort) {
  type Scene = Pick<Control<"sceneModelsReady">, "sceneAssetGuid" | "sceneLoadId">;
  type Layer = Pick<Control<"sceneLayerReady">, "layerId" | "layerLoadId">;
  type Stream = Pick<Control<"sceneStreamReady">, "actorGuid" | "streamLoadId">;
  return {
    painted: ({ sceneAssetGuid, sceneLoadId }: Scene) => send({ type: "sceneLoadingPainted", sceneAssetGuid, sceneLoadId }),
    progress: ({ sceneAssetGuid, sceneLoadId }: Scene, progress: number) => send({ type: "sceneLoadProgress", sceneAssetGuid, sceneLoadId, progress }),
    ready: ({ sceneAssetGuid, sceneLoadId }: Scene) => send({ type: "sceneModelsReady", sceneAssetGuid, sceneLoadId }),
    layerPainted: ({ layerId, layerLoadId }: Layer) => send({ type: "sceneLayerLoadingPainted", layerId, layerLoadId }),
    layerReady: ({ layerId, layerLoadId }: Layer) => send({ type: "sceneLayerReady", layerId, layerLoadId }),
    streamProgress: ({ actorGuid, streamLoadId }: Stream, progress: number) => send({ type: "sceneStreamProgress", actorGuid, streamLoadId, progress }),
    streamReady: ({ actorGuid, streamLoadId }: Stream) => send({ type: "sceneStreamReady", actorGuid, streamLoadId }),
    streamFailed: ({ actorGuid, streamLoadId }: Stream, error: unknown) =>
      send({ type: "sceneStreamFailed", actorGuid, streamLoadId, message: error instanceof Error ? error.message : String(error) }),
  };
}
