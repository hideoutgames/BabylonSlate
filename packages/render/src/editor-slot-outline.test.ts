import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { PointerDragBehavior } from "@babylonjs/core/Behaviors/Meshes/pointerDragBehavior";
import { createActor, createDefaultScene, createMeshComponent } from "@haptic/core";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createEngine } from "./editor-engine";

class FakeCanvas {
  width = 256;
  height = 256;
  clientWidth = 256;
  clientHeight = 256;
  addEventListener(): void {}
  removeEventListener(): void {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 256, height: 256 };
  }
}

const handles: Array<{ dispose: () => void }> = [];
const engines: NullEngine[] = [];

afterEach(() => {
  while (handles.length > 0) handles.pop()?.dispose();
  while (engines.length > 0) engines.pop()?.dispose();
});

const at = (x: number, y = 0) => ({
  dragPlanePoint: new Vector3(x, y, 0),
  pointerId: 1,
  pointerInfo: null,
  delta: Vector3.Zero(),
  dragPlaneNormal: Vector3.Forward(),
  dragDistance: 0,
});

/** A 2D Overlay Box holding a slotted box mesh, and a free box mesh beside it, in a 2D box viewport. */
function slotScene() {
  const committed: ReturnType<NonNullable<ReturnType<typeof createEngine>["editor"]>["selectedActorTransforms"]>[] = [];
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  engines.push(engine);
  const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
    sharedEngine: engine,
    editor: true,
    viewportMode: "2d",
    overlayTransformBox: true,
    onGizmoDragEnd: () => committed.push(editor.selectedActorTransforms()),
  });
  handles.push(handle);
  const editor = handle.editor!;
  const holder = createActor("holder", "Holder", {
    transform: { position: [-400, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [{ id: "box", classId: "2DOverlayBoxComponent", properties: {}, parentId: null }],
  });
  const slotted = createActor("slotted", "Slotted", {
    parentId: "holder",
    transform: { position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [createMeshComponent("slotted-mesh", "box", "simple")],
  });
  const free = createActor("free", "Free", {
    transform: { position: [300, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] },
    components: [createMeshComponent("free-mesh", "box", "simple")],
  });
  const floor = (id: string, x: number) => createActor(id, id, {
    transform: { position: [x, -1000, 0], rotation: [0, 0, 0, 1], scale: [4, 1, 4] },
    components: [createMeshComponent(`${id}-mesh`, "box", "simple")],
  });
  handle.loadScene({ ...createDefaultScene(), viewportMode: "2d", actors: [holder, slotted, free, floor("floor-a", -400), floor("floor-b", 300)] });
  const util = editor.gizmos.layer.utilityLayerScene;
  const part = (name: string) => util.getMeshByName(`overlay-box-${name}`)!;
  return { editor, part, committed };
}

describe("2D transform box over slotted actors", () => {
  it("only outlines a selection of slotted actors, and Drop moves only free actors", () => {
    const { editor, part } = slotScene();
    editor.setSelectedActors(["slotted"]);
    expect(editor.gizmos.attachedMesh()).toBe(editor.sync.meshForActor("slotted"));
    expect(part("frame").isEnabled()).toBe(true);
    expect(["interior", "rotate", "handle-e", "handle-ne"].map((name) => part(name).isEnabled())).toEqual([false, false, false, false]);
    expect(editor.dropSelectedActors(["slotted", "free"], 10_000).map((entry) => entry.actorId)).toEqual(["free"]);
  });

  it("edits only the free actors of a mixed selection and commits the slotted one's authored transform", () => {
    const { editor, part, committed } = slotScene();
    editor.setSelectedActors(["slotted", "free"]);
    const free = editor.sync.meshForActor("free")!;
    expect(editor.gizmos.attachedMesh()).toBe(free);
    expect(part("handle-e").isEnabled()).toBe(true);
    const slottedMesh = editor.sync.meshForActor("slotted")!;
    const slottedStart = [slottedMesh.position.x, slottedMesh.scaling.x];
    // The frame holds the free box alone: it is centred on x 3 m, not stretched over the slotted box at x -4 m.
    const x = (name: string) => { part(name).computeWorldMatrix(true); return part(name).getAbsolutePosition().x; };
    const east = x("handle-e");
    expect(east).toBeGreaterThan(300);
    expect(x("handle-w")).toBeCloseTo(600 - east, 5);
    const drag = part("handle-e").behaviors.find((entry) => entry.name === "PointerDrag") as PointerDragBehavior;
    drag.onDragStartObservable.notifyObservers(at(east));
    drag.onDragObservable.notifyObservers(at(east + 2 * (east - 300)));
    drag.onDragEndObservable.notifyObservers(at(east + 2 * (east - 300)));
    expect(free.scaling.x).toBeCloseTo(2, 5);
    expect([slottedMesh.position.x, slottedMesh.scaling.x]).toEqual(slottedStart);
    expect(committed).toHaveLength(1);
    expect(committed[0]!.find((entry) => entry.actorId === "slotted")).toMatchObject({ position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1] });
  });
});
