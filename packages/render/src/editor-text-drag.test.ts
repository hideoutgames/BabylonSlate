import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { PointerDragBehavior } from "@babylonjs/core/Behaviors/Meshes/pointerDragBehavior";
import { createActor, createDefaultScene, createText2DComponent } from "@haptic/core";
import { adaptNullEngineFrameGraph } from "./framegraph-test-fixtures";
import { createEngine } from "./editor-engine";

class FakeCanvas {
  width = 256; height = 256; clientWidth = 256; clientHeight = 256;
  readonly style = { cursor: "", touchAction: "" };
  addEventListener(): void {}
  removeEventListener(): void {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 256, height: 256 }; }
}

it("commits a 2D Text's current scale after an earlier drag, not the one that drag started from", () => {
  const engine = adaptNullEngineFrameGraph(new NullEngine());
  const handle = createEngine(new FakeCanvas() as unknown as HTMLCanvasElement, { sharedEngine: engine, editor: true, viewportMode: "2d", overlayTransformBox: true });
  try {
    const editor = handle.editor!;
    handle.loadScene({ ...createDefaultScene(), viewportMode: "2d", actors: [createActor("title", "Title", { classId: "SceneLayerActor", components: [{ ...createText2DComponent("text"), properties: { text: "Hello", size: 32 } }] })] });
    editor.setSelectedActors(["title"]);
    const east = editor.gizmos.layer.utilityLayerScene.getMeshByName("overlay-box-handle-e")!;
    const drag = east.behaviors.find((entry) => entry.name === "PointerDrag") as PointerDragBehavior;
    const at = (x: number) => ({ dragPlanePoint: new Vector3(x, 0, 0), pointerId: 1, pointerInfo: null, delta: Vector3.Zero(), dragPlaneNormal: Vector3.Forward(), dragDistance: 0 });
    drag.onDragStartObservable.notifyObservers(at(0));
    drag.onDragObservable.notifyObservers(at(40));
    drag.onDragEndObservable.notifyObservers(at(40));
    const mesh = editor.sync.meshForActor("title")!;
    mesh.scaling.set(2, 3, 1);
    const [committed] = editor.selectedActorTransforms();
    expect(committed!.scale).toEqual([2, 3, 1]);
    expect(committed).not.toHaveProperty("text2dWrap");
  } finally { handle.dispose(); engine.dispose(); }
});
