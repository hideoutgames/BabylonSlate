import { describe, expect, it, vi } from "vitest";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PointerDragBehavior } from "@babylonjs/core/Behaviors/Meshes/pointerDragBehavior";
import { Scene } from "@babylonjs/core/scene";
import { UtilityLayerRenderer } from "@babylonjs/core/Rendering/utilityLayerRenderer";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { createDefaultWaterDefinition, normalizeWaterBody, waterHorizontalEnvelope } from "@haptic/core";
import { createWaterMesh, updateWaterMeshBody } from "./water-mesh";
import { createWaterHandles, dragWaterHandle, insertRiverPoint, removeRiverPoint, waterHandles } from "./water-handles";
import { builtInWaterMaterial } from "./water-template";

describe("Water shape handles", () => {
  it("resizes finite volumes symmetrically and edits Depth", () => {
    const lake = normalizeWaterBody({ width: 10, length: 6, depth: 3 });
    const handle = (id: string) => waterHandles(lake).find((entry) => entry.id === id)!;
    expect(handle("width+").position).toEqual([5, 0, 0]);
    expect(dragWaterHandle(lake, handle("width-"), [-8, 0, 2])).toEqual({ width: 16 });
    // Never below 10 cm.
    expect(dragWaterHandle(lake, handle("length+"), [1, 0, 0.01])).toEqual({ length: 10 });
    expect(dragWaterHandle(lake, handle("depth"), [0, -4.5, 0])).toEqual({ depth: 4.5 });
    expect(waterHandles(normalizeWaterBody({}, "global")).map((entry) => entry.id)).toEqual(["depth"]);
  });

  it("moves, widens, inserts and removes river points while keeping their elevation", () => {
    // In centimetres: a 4 m river.
    const river = normalizeWaterBody({ width: 400, points: [[0, 200, 0], [0, 100, 1000]] }, "river");
    const handles = waterHandles(river);
    expect(handles.map((entry) => entry.id)).toEqual(["point:0", "pointWidth:0", "insert:0", "point:1", "pointWidth:1"]);
    expect(dragWaterHandle(river, handles[3]!, [300, -900, 1200]).points).toEqual([[0, 200, 0], [300, 100, 1200]]);
    // The width handle sits beside its point; dragging it 4 m out doubles the point's width.
    expect(handles[1]!.position[0]).toBeCloseTo(-200);
    expect(dragWaterHandle(river, handles[1]!, [-400, 200, 50]).widthScales).toEqual([2, 1]);
    const inserted = normalizeWaterBody({ ...river, ...insertRiverPoint(river, 0, [200, 0, 500]) }, "river");
    expect(inserted.points).toEqual([[0, 200, 0], [200, 150, 500], [0, 100, 1000]]);
    expect(inserted.widthScales).toEqual([1, 1, 1]);
    expect(removeRiverPoint(inserted, 1)?.points).toEqual(river.points);
    expect(removeRiverPoint(river, 0)).toBeNull();
  });

  it("reshapes the live water mesh while dragging and commits one merged property change on release", () => {
    const engine = new NullEngine(), scene = new Scene(engine);
    new FreeCamera("camera", new Vector3(0, 10, -20), scene);
    const layer = new UtilityLayerRenderer(scene);
    const commits: unknown[] = [];
    try {
      const body = normalizeWaterBody({ width: 10, length: 6 });
      const mesh = createWaterMesh(scene, "actor:lake", body, undefined, builtInWaterMaterial(scene));
      mesh.position.set(20, 1, 0);
      // Culling bounds cover the half width plus the Gerstner waves' horizontal reach.
      const reach = waterHorizontalEnvelope(createDefaultWaterDefinition(), body.waveScale), halfWidth = (x: number) => x + reach;
      const handles = createWaterHandles(layer, scene, { onCommit: (edit) => commits.push(edit) });
      handles.attach({ actorId: "actor", componentId: "lake", kind: "lake", meshName: "actor:lake", properties: { width: 10, length: 6, assetGuid: "water" } });
      layer.utilityLayerScene.render();
      expect(handles.handleIds()).toContain("width+");
      const pick = layer.utilityLayerScene.getMeshByName("water-handle:width+")!;
      const drag = pick.getBehaviorByName("PointerDrag") as PointerDragBehavior;
      const event = (x: number) => ({ dragPlanePoint: new Vector3(x, 1, 0), pointerId: 1, pointerInfo: null, dragPlaneNormal: Vector3.Up(), dragDistance: 0, delta: Vector3.Zero() });
      drag.onDragStartObservable.notifyObservers(event(25) as never);
      drag.onDragObservable.notifyObservers(event(27) as never);
      expect(handles.isDragging()).toBe(true);
      expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(halfWidth(7));
      expect(commits).toEqual([]);
      drag.onDragEndObservable.notifyObservers(event(27) as never);
      expect(commits).toEqual([{ actorId: "actor", componentId: "lake", properties: { width: 14, length: 6, assetGuid: "water" } }]);
      updateWaterMeshBody(mesh, { ...body, width: 18 });
      layer.utilityLayerScene.render();
      expect(pick.position.x).toBeCloseTo(29);
      drag.onDragStartObservable.notifyObservers(event(27) as never);
      drag.onDragObservable.notifyObservers(event(30) as never);
      expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(halfWidth(10));
      handles.attach(null);
      expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(halfWidth(9));
      expect(commits).toHaveLength(1);
      expect(handles.handleIds()).toEqual([]);
      handles.dispose();
    } finally { vi.restoreAllMocks(); layer.dispose(); scene.dispose(); engine.dispose(); }
  });
});
