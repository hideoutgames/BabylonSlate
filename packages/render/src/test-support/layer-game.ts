import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { afterEach, expect, vi } from "vitest";
import { isPlayEngineCommandType, snapshotFloatCount, type CommandMessage } from "@haptic/bridge";
import { createActor, createDefaultScene, createDefaultSceneLayer, type SerializedActor, type SerializedComponent } from "@haptic/core";
import { createInProcessRuntime, runtimePort, viewToRuntimeCallbacks, type RuntimeDriver, type ViewControl } from "@haptic/runtime";
import { createEngine } from "../editor-engine";
import { adaptNullEngineFrameGraph } from "../framegraph-test-fixtures";
import { mockCubeTextureIO } from "../texture-test-fixtures";
import { uiControl2DMesh } from "../ui-controls2d-mesh";

const cleanup: Array<() => void> = [];
/** Ends each test's layer games after it. A test file calls it once: this module does nothing by itself as it loads. */
export function endLayerGamesAfterEach(): void {
  afterEach(() => {
    while (cleanup.length) cleanup.pop()!();
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });
}

const SIZE = 256;

export type LayerGameHandler = { name: string; event: string; componentId: string };

/** A component of the layer's actor, `x` and `y` units from the middle of a 256 by 256 canvas, which the view shows pixel by pixel. */
export function layerPart(id: string, classId: string, properties: Record<string, unknown>, { x = 0, y = 0, scale = [1, 1], parentId = null as string | null } = {}): SerializedComponent {
  return { id, classId, properties, parentId, transform: { position: [x, y, 0], rotation: [0, 0, 0, 1], scale: [scale[0]!, scale[1]!, 1] } };
}

/**
 * A game and its Play view as a worker joins them: what the view tells the game waits until `deliver`, and what the game
 * says in return reaches the view then. The layer holds one actor of `components`, "form", and `others`; `source` is its Class's script, whose
 * functions `run` calls and `handlers` bind to events. With `atOnce` the game runs in the page, as where no worker can,
 * and answers within the view's own call.
 */
export async function layerGame(components: SerializedComponent[], source: string, { handlers = [], atOnce = false, others = [] }: { handlers?: readonly LayerGameHandler[]; atOnce?: boolean; others?: readonly SerializedActor[] } = {}) {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const engine = adaptNullEngineFrameGraph(new NullEngine({ renderWidth: SIZE, renderHeight: SIZE, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 }));
  mockCubeTextureIO(engine);
  const renderLoop = vi.spyOn(engine, "runRenderLoop");
  const canvas = document.createElement("canvas");
  canvas.tabIndex = 0; canvas.width = canvas.height = SIZE;
  for (const side of ["clientWidth", "clientHeight"]) Object.defineProperty(canvas, side, { value: SIZE });
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: SIZE, height: SIZE, right: SIZE, bottom: SIZE, x: 0, y: 0, toJSON: () => ({}) });
  canvas.setPointerCapture = canvas.releasePointerCapture = () => {};
  document.body.append(canvas);
  canvas.focus();

  const sent: ViewControl[] = [];
  const runtimeRef: { current: RuntimeDriver | null } = { current: null };
  const port = runtimePort(() => null, () => runtimeRef.current);
  const send = (control: ViewControl) => { if (atOnce && runtimeRef.current) port.send(control); else sent.push(control); };
  const axes = new Map<string, number>();
  const handle = createEngine(canvas, { sharedEngine: engine, playMode: true, onTouchAxis: (controlId, value) => axes.set(controlId, value), ...viewToRuntimeCallbacks({ send }) });
  const layer = createDefaultSceneLayer();
  layer.settings.canvas = { ...layer.settings.canvas, sizeMode: "custom", customSizePx: { width: SIZE, height: SIZE } };
  layer.actors = [createActor("form", "Form", { classId: "Form", components }), ...others];
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playScene: createDefaultScene(), sceneLayerLibrary: { form: layer },
    onCommand: (command: CommandMessage) => {
      // No loading screen: the layer is in the picture as soon as it exists.
      if (command.type === "sceneLayerLoading") return;
      if (command.type === "snapshotLayout" || isPlayEngineCommandType(command.type)) handle.applyCommand(command);
    } });
  cleanup.push(() => { runtime.stop(); handle.dispose(); engine.dispose(); });
  const functions = [...source.matchAll(/export function (\w+)/g)].map(([, name]) => name!);
  await runtime.loadScripts([{ assetGuid: "form-script", classId: "Form", parentClassId: "SceneLayerActor", anchors: [], source,
    entryPoints: [...functions.map((name) => ({ name, event: name, isAsync: false })), ...handlers.map((handler) => ({ ...handler, isAsync: false }))] }]);
  runtimeRef.current = runtime;
  runtime.realizePlayWorld();
  const live = runtime.createSceneLayer("form")!;
  /** Until the view reports that it drew: it skips a frame asked for too soon after the last, and controls follow their visuals as one draws. */
  const frame = () => {
    const drawnAt = () => handle.scheduler.gateState().lastRenderAt, last = drawnAt(), until = performance.now() + 2000;
    handle.scheduler.invalidate("snapshot");
    while (drawnAt() === last && performance.now() < until) renderLoop.mock.calls[0]?.[0]?.();
    expect(drawnAt()).not.toBe(last);
  };
  const tick = () => {
    runtime.tick();
    const pose = new Float32Array(snapshotFloatCount(runtime.snapshotCapacity));
    if (runtime.copySnapshot(pose)) handle.pushSnapshot(pose);
    frame();
  };
  /** The game hears the view's messages, or the first `count` of them. */
  const deliver = (count = sent.length) => { for (const message of sent.splice(0, count)) port.send(message); };
  runtime.start();
  // Until the view reports a control or button it takes taps on: every game here has one.
  await vi.waitFor(() => { tick(); expect(handle.sceneLayerHitTargets().length).toBeGreaterThan(0); }, 10_000);
  deliver();
  const form = runtime.getWorld().findActor(`${live.guid}:form`)!;
  const component = (id: string) => form.components.find((entry) => (entry.sourceId ?? entry.guid) === id)!;
  const visual = (id: string) => {
    const scene = handle.sceneLayerScenes().find((entry) => entry.layerId === live.guid)!.scene;
    return uiControl2DMesh(scene.meshes.find((mesh) => mesh.name.endsWith(`|${component(id).guid}`)) as never)!;
  };
  /** A finger's, or with `mouse` the mouse's event at a place from the middle of the canvas. */
  const pointer = (type: string, x: number, y: number, mouse?: { button?: number }) => canvas.dispatchEvent(Object.assign(new Event(type, { cancelable: true, bubbles: true }),
    { pointerId: 1, clientX: SIZE / 2 + x, clientY: SIZE / 2 - y, pointerType: mouse ? "mouse" : "touch", button: mouse?.button ?? 0, buttons: type === "pointerup" ? 0 : 1 << (mouse?.button ?? 0) }));
  const editor = () => document.querySelector<HTMLInputElement>("[data-testid=scene-layer-native-input]");
  const type = (text: string) => { editor()!.value = text; editor()!.dispatchEvent(new InputEvent("input")); };
  return {
    actor: form, runtime, handle, frame, tick, deliver, component, visual, pointer, editor, type,
    /** Where the view last said that a 2D Joystick stands, which a host gives the game as input. */
    stick: () => [axes.get("joystick-x") ?? 0, axes.get("joystick-y") ?? 0],
    tap: (y: number) => { pointer("pointerdown", 0, y); pointer("pointerup", 0, y); },
    press: (y: number) => pointer("pointerdown", 0, y),
    lift: (y: number) => pointer("pointerup", 0, y),
    wheel: (x: number, y: number, deltaY: number) => canvas.dispatchEvent(Object.assign(new Event("wheel", { cancelable: true, bubbles: true }),
      { clientX: SIZE / 2 + x, clientY: SIZE / 2 - y, deltaX: 0, deltaY, deltaMode: 0 })),
    /** A key goes down, or repeats while it is held, on what has the page's focus; a text field takes the character it types. */
    key: (key: string, repeat = false) => {
      const at = document.activeElement!;
      if (!at.dispatchEvent(new KeyboardEvent("keydown", { key, code: key, repeat, bubbles: true, cancelable: true }))) return;
      if (!(at instanceof HTMLInputElement) || key.length > 1) return;
      at.setRangeText(key, at.selectionStart!, at.selectionEnd!, "end");
      at.dispatchEvent(new InputEvent("input"));
    },
    run: (event: string) => runtime.invokeScriptEvent("Form", event, form),
    /** Whether a control has the focus: in the game, and as the view draws it. */
    focus: (id: string) => [component(id).getVariable("focused") === true, visual(id).focused],
  };
}
