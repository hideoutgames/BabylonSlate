import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createActor, createDefaultScene } from "@haptic/core";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createEngine } from "./editor-engine";

type Listener = (event: Event) => void;

/** The viewport canvas: it takes the gesture listeners, so a test sends the pointer events a mouse or finger would. */
class PointerCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  readonly listeners = new Map<string, Set<Listener>>();
  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>();
    set.add(listener);
    this.listeners.set(type, set);
  }
  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener);
  }
  setPointerCapture(): void {}
  releasePointerCapture(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 256, height: 256 };
  }
  emit(type: string, x: number, y: number, timeStamp = 0): void {
    const event = { pointerId: 1, isPrimary: true, clientX: x, clientY: y, button: 0, timeStamp, preventDefault: () => {} } as unknown as Event;
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

const handles: Array<{ dispose: () => void }> = [];
const engines: NullEngine[] = [];
afterEach(() => {
  while (handles.length > 0) handles.pop()?.dispose();
  while (engines.length > 0) engines.pop()?.dispose();
});

const at = (x: number, y: number, scale = 1) => ({
  position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [scale, scale, 1] as [number, number, number],
});
const panel = (id: string) => ({ id, classId: "2DPanelComponent", properties: {}, parentId: null });
const CANVAS = { width: 256, height: 256 };

/**
 * A Scene Layer view: a large free 2D Panel ("card") and a small one ("badge") drawn over its middle. The card is
 * selected, so its 2D transform box covers the badge.
 */
function layerView() {
  const picks: Array<string | null> = [];
  const pickTimes: Array<number | undefined> = [];
  const drags: string[] = [];
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  engines.push(engine);
  const canvas = new PointerCanvas();
  const handle = createEngine(canvas as unknown as HTMLCanvasElement, {
    sharedEngine: engine, editor: true, viewportMode: "2d", overlayTransformBox: true,
    onPickActor: (actorId, pick) => { picks.push(actorId); pickTimes.push(pick?.at); },
    onGizmoDragStart: () => drags.push("start"),
    onGizmoDragEnd: () => drags.push("end"),
  });
  handles.push(handle);
  const editor = handle.editor!;
  handle.loadScene({ ...createDefaultScene(), viewportMode: "2d", actors: [
    createActor("card", "Card", { transform: at(-1, 0, 3), components: [panel("p")] }),
    createActor("badge", "Badge", { transform: at(-1, 0, 0.5), components: [panel("p")] }),
  ] });
  editor.setSelectedActors(["card"]);
  const camera = handle.scene.activeCamera!;
  const toCanvas = (world: Vector3) => {
    const ndc = Vector3.TransformCoordinates(world, camera.getViewMatrix().multiply(camera.getProjectionMatrix()));
    return { x: (ndc.x + 1) / 2 * 256, y: (1 - ndc.y) / 2 * 256 };
  };
  const badge = editor.sync.meshForActor("badge")!;
  badge.computeWorldMatrix(true);
  const press = toCanvas(badge.getBoundingInfo().boundingBox.centerWorld);
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return { handle, editor, canvas, picks, pickTimes, drags, press, toCanvas, settle };
}

describe("a press inside the selected actor's 2D transform box", () => {
  it("lands on the box's interior", () => {
    const { editor, press } = layerView();
    expect(editor.gizmos.hitTest(press.x, press.y, CANVAS)).toBe(true);
    expect(editor.gizmos.tapsThrough(press.x, press.y, CANVAS)).toBe(true);
  });

  it("released in place selects the actor drawn under it, and two such taps both pick it", async () => {
    const { canvas, picks, drags, press, settle } = layerView();
    for (let tap = 0; tap < 2; tap++) {
      canvas.emit("pointerdown", press.x, press.y);
      canvas.emit("pointermove", press.x + 3, press.y + 2);
      canvas.emit("pointerup", press.x + 3, press.y + 2);
      await settle();
    }
    // Each tap reaches the viewport's pick, which feeds the double-tap that opens a nested item's Class.
    expect(picks).toEqual(["badge", "badge"]);
    expect(drags).toEqual([]);
  });

  // A double-click whose second click comes before the first click's pick has read back still gives two picks.
  it("picks for both taps of a quick double-click, in order", async () => {
    const { canvas, picks, press, settle } = layerView();
    for (let tap = 0; tap < 2; tap++) {
      canvas.emit("pointerdown", press.x, press.y);
      canvas.emit("pointerup", press.x, press.y);
    }
    await settle();
    expect(picks).toEqual(["badge", "badge"]);
  });

  // However late each pick reads back, it carries its tap's release time, which double-tap detection measures.
  it("reports each pick with its tap's release time, not the time its read-back finished", async () => {
    const { canvas, picks, pickTimes, press, settle } = layerView();
    for (const at of [1000, 1150, 1750]) {
      canvas.emit("pointerdown", press.x, press.y, at - 40);
      canvas.emit("pointerup", press.x, press.y, at);
    }
    await settle();
    expect(picks).toEqual(["badge", "badge", "badge"]);
    expect(pickTimes).toEqual([1000, 1150, 1750]);
  });

  it("moved past the tap tolerance drags the selected actor from where it was pressed, and picks nothing", async () => {
    const { handle, editor, canvas, picks, drags, press, settle } = layerView();
    const card = editor.sync.meshForActor("card")!;
    const start = card.position.x;
    canvas.emit("pointerdown", press.x, press.y);
    canvas.emit("pointermove", press.x + 4, press.y);
    expect(card.position.x).toBe(start);
    canvas.emit("pointermove", press.x + 32, press.y);
    canvas.emit("pointerup", press.x + 32, press.y);
    await settle();
    expect(picks).toEqual([]);
    expect(drags).toEqual(["start", "end"]);
    // 32 CSS px of the 256 px canvas in the 2D view's world units: the drag goes on from the press point.
    const camera = handle.scene.activeCamera!;
    expect(card.position.x - start).toBeCloseTo(32 * (camera.orthoRight! - camera.orthoLeft!) / 256, 3);
  });

  it("on a handle takes the press: released in place it picks nothing", async () => {
    const { editor, canvas, picks, toCanvas, settle } = layerView();
    const east = editor.gizmos.layer.utilityLayerScene.getMeshByName("overlay-box-handle-e")!;
    east.computeWorldMatrix(true);
    const { x, y } = toCanvas(east.getAbsolutePosition());
    expect(editor.gizmos.hitTest(x, y, CANVAS)).toBe(true);
    expect(editor.gizmos.tapsThrough(x, y, CANVAS)).toBe(false);
    canvas.emit("pointerdown", x, y);
    canvas.emit("pointerup", x, y);
    await settle();
    expect(picks).toEqual([]);
  });
});
