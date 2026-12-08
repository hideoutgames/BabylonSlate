import { afterEach, describe, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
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
    // The box draws nothing; the slotted 3D box shows its selection by its silhouette.
    expect(part("frame").isEnabled()).toBe(false);
    expect(editor.selection.selected().length).toBeGreaterThan(0);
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

/** A 2D Panel in a 2D Overlay Box's slot, a free 2D Panel and a 3D box, in a Scene Layer viewport. */
function outlineScene() {
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  engines.push(engine);
  const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, {
    sharedEngine: engine, editor: true, viewportMode: "2d", overlayTransformBox: true,
  });
  handles.push(handle);
  const editor = handle.editor!;
  const at = (x: number, y: number) => ({ position: [x, y, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [1, 1, 1] as [number, number, number] });
  handle.loadScene({ ...createDefaultScene(), viewportMode: "2d", actors: [
    createActor("holder", "Holder", { transform: at(-4, 0), components: [{ id: "box", classId: "2DOverlayBoxComponent", properties: {}, parentId: null }] }),
    createActor("slotted", "Slotted", { parentId: "holder", transform: at(0, 0), components: [{ id: "p", classId: "2DPanelComponent", properties: {}, parentId: null }] }),
    createActor("free", "Free", { transform: at(3, 0), components: [{ id: "p", classId: "2DPanelComponent", properties: {}, parentId: null }] }),
    createActor("model", "Model", { transform: at(0, 4), components: [createMeshComponent("model-mesh", "box", "simple")] }),
  ] });
  const util = editor.gizmos.layer.utilityLayerScene;
  const bounds = () => util.meshes.filter((mesh) => mesh.name.startsWith("selection-bounds-outline"));
  return { editor, util, bounds };
}

describe("selection outlines in a Scene Layer", () => {
  it("outlines 2D elements by one bounds rectangle each and 3D meshes by their silhouette", () => {
    const { editor, util, bounds } = outlineScene();
    editor.setSelectedActors(["slotted", "free", "model"]);
    expect(bounds()).toHaveLength(2);
    // The silhouette selection holds only the 3D box's meshes.
    expect(editor.selection.selected().length).toBeGreaterThan(0);
    expect(editor.selection.selected().every((mesh) => mesh.isDescendantOf(editor.sync.meshForActor("model")!) || mesh === editor.sync.meshForActor("model"))).toBe(true);
    // A slotted selection's box draws no frame of its own: its bounds rectangle is its outline.
    editor.setSelectedActors(["slotted"]);
    expect(bounds()).toHaveLength(1);
    expect(util.getMeshByName("overlay-box-frame")!.isEnabled()).toBe(false);
    expect(editor.selection.selected()).toEqual([]);
  });

  it("Show Outlines off hides every selection outline and the box frame, and keeps the handles and selection", () => {
    const { editor, util, bounds } = outlineScene();
    editor.setSelectedActors(["free", "model"]);
    const frame = util.getMeshByName("overlay-box-frame")!;
    expect(frame.isEnabled()).toBe(true);
    editor.setShowOutlines(false);
    expect(bounds()).toEqual([]);
    expect(editor.selection.selected()).toEqual([]);
    expect(frame.isEnabled()).toBe(false);
    expect(util.getMeshByName("overlay-box-handle-e")!.isEnabled()).toBe(true);
    expect(editor.gizmos.attachedMesh()).toBe(editor.sync.meshForActor("free"));
    // A new selection while off stays unoutlined.
    editor.setSelectedActors(["free"]);
    expect(bounds()).toEqual([]);
    editor.setShowOutlines(true);
    expect(bounds()).toHaveLength(1);
    expect(frame.isEnabled()).toBe(true);
    editor.setSelectedActors(["free", "model"]);
    expect(editor.selection.selected().length).toBeGreaterThan(0);
  });
});

describe("an empty placed Panel's selection outline", () => {
  it("is 24 CSS px on each side, centred on its 0 x 0 slot, and hidden by Show Outlines", () => {
    const { editor, util, bounds } = outlineScene();
    const handle = handles.at(-1) as ReturnType<typeof createEngine>;
    // The slotted 2D Panel has no content and no padding: layout gives it 0 x 0.
    editor.setSelectedActors(["slotted"]);
    expect(bounds()).toHaveLength(1);
    const positions = bounds()[0]!.getVerticesData(VertexBuffer.PositionKind)!;
    const width = positions[3]! - positions[0]!, height = positions[7]! - positions[4]!;
    const camera = handle.scene.activeCamera!;
    const cssPerUnit = 256 / Math.abs(camera.orthoTop! - camera.orthoBottom!);
    expect(width * cssPerUnit).toBeCloseTo(24, 3);
    expect(height * cssPerUnit).toBeCloseTo(24, 3);
    // Centred on the slot, which sits where the panel's laid-out root is.
    const slot = editor.sync.meshForActor("slotted")!.getAbsolutePosition();
    expect((positions[0]! + positions[3]!) / 2).toBeCloseTo(slot.x, 5);
    expect((positions[1]! + positions[7]!) / 2).toBeCloseTo(slot.y, 5);
    // Show Outlines off hides it like any outline; on draws it again. Picking does not read it (`overlay-pick.ts`).
    editor.setShowOutlines(false);
    expect(bounds()).toEqual([]);
    expect(util.getMeshByName("overlay-box-frame")!.isEnabled()).toBe(false);
    editor.setShowOutlines(true);
    expect(bounds()).toHaveLength(1);
  });
});

describe("Show Outlines and guide frames", () => {
  it("hides the 2D camera frame and Screen space Layer Component outlines, also those an apply rebuilds, and keeps the grid", () => {
    const engine = adaptNullEngineFrameGraph(new NullEngine());
    engines.push(engine);
    const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, viewportMode: "2d" });
    handles.push(handle);
    const editor = handle.editor!;
    const layer = (id: string) => createActor(id, id, { components: [{ id: "layer", classId: "LayerComponent", properties: { space: "screen", drawSize: [200, 100] }, parentId: null }] });
    const scene = { ...createDefaultScene(), viewportMode: "2d" as const, actors: [layer("hud")] };
    handle.loadScene(scene);
    editor.setGridSettings({ tileSize: 1, tileSubdivisions: 1, cameraBounds2D: { width: 16, height: 9 }, showGrid: true });
    const outlines = () => handle.scene.meshes.filter((mesh) => mesh.name.endsWith("|layerOutline"));
    expect(outlines().length).toBeGreaterThan(0);
    expect(outlines().every((mesh) => mesh.isVisible)).toBe(true);
    expect(editor.grid.boundsMesh!.isVisible).toBe(true);
    editor.setShowOutlines(false);
    expect(editor.grid.boundsMesh!.isVisible).toBe(false);
    expect(editor.grid.mesh.visibility).toBe(1);
    expect(outlines().every((mesh) => !mesh.isVisible)).toBe(true);
    // A newly built Layer Component stays hidden while Show Outlines is off.
    handle.loadScene({ ...scene, actors: [layer("hud"), layer("second")] });
    expect(outlines().length).toBeGreaterThan(1);
    expect(outlines().every((mesh) => !mesh.isVisible)).toBe(true);
    editor.setShowOutlines(true);
    expect(editor.grid.boundsMesh!.isVisible).toBe(true);
    expect(outlines().every((mesh) => mesh.isVisible)).toBe(true);
  });
});
