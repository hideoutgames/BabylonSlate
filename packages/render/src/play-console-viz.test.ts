import { describe, expect, it, vi } from "vitest";
import { generateNavMesh } from "@haptic/navigation/bake";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { Material } from "@babylonjs/core/Materials/material";
import { createTestEngine } from "./test-support/test-engine";
import {
  applyPlayShowBounds,
  applyPlayWireframe,
  createPlayCollisionOverlay,
  createPlayConsoleViz,
} from "./play-console-viz";
import { setupDefaultViewport } from "./viewport";
import { isUnlitMaterial } from "./unlit-material";

describe("play console visualization", () => {
  it("sets wireframe and bounds on play meshes and skips helper overlays", () => {
    const { engine, scene } = createTestEngine();
    setupDefaultViewport(scene);
    const mesh = MeshBuilder.CreateBox("actor-1", { size: 1 }, scene);
    mesh.material = new StandardMaterial("actor-1-mat", scene);
    const helper = MeshBuilder.CreateBox("helper", { size: 1 }, scene);
    helper.material = new StandardMaterial("helper-mat", scene);
    helper.metadata = { playHelperVisual: true };
    applyPlayWireframe(scene, true);
    applyPlayShowBounds(scene, true);
    expect(mesh.material?.wireframe).toBe(true);
    expect(mesh.showBoundingBox).toBe(true);
    expect(helper.material?.wireframe).toBe(false);
    expect(helper.showBoundingBox).toBe(false);
    applyPlayWireframe(scene, false);
    applyPlayShowBounds(scene, false);
    expect(mesh.material?.wireframe).toBe(false);
    expect(mesh.showBoundingBox).toBe(false);
    engine.dispose();
  });

  it("reaches instances, which most placed meshes are, and meshes that draw with the Scene's default Material", () => {
    const { engine, scene } = createTestEngine();
    const placed = MeshBuilder.CreateBox("source", { size: 1 }, scene).createInstance("actor-1");
    applyPlayWireframe(scene, true);
    applyPlayShowBounds(scene, true);
    expect([scene.defaultMaterial.wireframe, placed.showBoundingBox]).toEqual([true, true]);
    applyPlayWireframe(scene, false);
    applyPlayShowBounds(scene, false);
    expect([scene.defaultMaterial.wireframe, placed.showBoundingBox]).toEqual([false, false]);
    engine.dispose();
  });

  it("draws box, sphere, circle, polyline, capsule, and convex hull collider primitives", () => {
    const { engine, scene } = createTestEngine();
    const overlay = createPlayCollisionOverlay(scene);
    overlay.sync([
      {
        id: "box",
        shape: "box",
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 1, z: 0, w: 0 },
        halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
      },
      {
        id: "sphere",
        shape: "sphere",
        position: { x: 2, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        radius: 0.5,
      },
      {
        id: "circle",
        shape: "circle",
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        radius: 1,
      },
      {
        id: "line",
        shape: "polyline",
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 1, y: 0, z: 0 },
        ],
      },
      {
        id: "capsule",
        shape: "capsule",
        position: { x: 0, y: 1.5, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        radius: 0.5,
        halfHeight: 1,
      },
      {
        id: "hull",
        shape: "convex",
        position: { x: 1, y: 2, z: 3 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        points: [
          { x: 0, y: 0, z: 0 },
          { x: 1, y: 0, z: 0 },
          { x: 0, y: 1, z: 0 },
          { x: 0, y: 0, z: 1 },
        ],
      },
    ]);
    const box = scene.getMeshByName("playConsoleViz:box");
    expect(box).not.toBeNull();
    expect(box?.renderingGroupId).toBe(1);
    expect(box?.rotationQuaternion?.y).toBeCloseTo(1);
    expect(scene.getMeshByName("playConsoleViz:sphere")?.renderingGroupId).toBe(1);
    expect(scene.getMeshByName("playConsoleViz:circle")).not.toBeNull();
    expect(scene.getMeshByName("playConsoleViz:line")).not.toBeNull();
    expect(scene.getMeshByName("playConsoleViz:capsule")).not.toBeNull();
    const hull = scene.getMeshByName("playConsoleViz:hull");
    expect(hull?.renderingGroupId).toBe(1);
    expect(hull?.position.x).toBeCloseTo(1);
    overlay.sync([]);
    for (const id of ["box", "capsule", "hull"]) {
      expect(scene.getMeshByName(`playConsoleViz:${id}`)).toBeNull();
    }
    overlay.dispose();
    engine.dispose();
  });

  it("restores shared materials when wireframe stops, including despawned owners", () => {
    const { engine, scene } = createTestEngine();
    const material = new StandardMaterial("shared", scene);
    const first = MeshBuilder.CreateBox("first", {}, scene);
    const second = MeshBuilder.CreateBox("second", {}, scene);
    first.material = material;
    second.material = material;
    const viz = createPlayConsoleViz(scene);
    viz.applyCommand({ type: "setWireframe", enabled: true });
    expect(material.wireframe).toBe(true);
    first.dispose();
    viz.refresh();
    viz.applyCommand({ type: "setWireframe", enabled: false });
    expect(material.wireframe).toBe(false);
    material.wireframe = true;
    viz.applyCommand({ type: "setWireframe", enabled: true });
    viz.dispose();
    expect(material.wireframe).toBe(true);
    engine.dispose();
  });

  it("preserves cylinder, planar capsule, and triangle mesh collider geometry", () => {
    const { engine, scene } = createTestEngine();
    const overlay = createPlayCollisionOverlay(scene);
    const pose = { position: { x: 3, y: 4, z: 5 }, rotation: { x: 0, y: 0, z: 0, w: 1 } };
    overlay.sync([
      { id: "cylinder", shape: "cylinder", ...pose, radius: 2, height: 6 },
      { id: "capsule2d", shape: "capsule2d", ...pose, radius: 1, halfHeight: 2 },
      { id: "triangle", shape: "mesh", ...pose, points: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 0, y: 3, z: 0 }], indices: [0, 1, 2] },
    ]);
    const cylinder = scene.getMeshByName("playConsoleViz:cylinder");
    expect(cylinder).not.toBeNull();
    expect(cylinder!.getBoundingInfo().boundingBox.extendSize.asArray()).toEqual([2, 3, 2]);
    const capsule = scene.getMeshByName("playConsoleViz:capsule2d");
    expect(capsule).not.toBeNull();
    expect(capsule!.getBoundingInfo().boundingBox.extendSize.z).toBe(0);
    expect(capsule!.getBoundingInfo().boundingBox.extendSize.y).toBeCloseTo(3);
    expect(capsule!.position.asArray()).toEqual([3, 4, 5]);
    const triangle = scene.getMeshByName("playConsoleViz:triangle");
    expect(triangle).not.toBeNull();
    expect(triangle!.getVerticesData(VertexBuffer.PositionKind)).toEqual([0, 0, 0, 2, 0, 0, 0, 3, 0]);
    expect(triangle!.getIndices()).toEqual([0, 1, 2]);
    expect(triangle!.position.asArray()).toEqual([3, 4, 5]);
    overlay.dispose();
    expect(scene.getMeshByName("playConsoleViz:triangle")).toBeNull();
    engine.dispose();
  });

  it("draws active navigation, reuses labels, and clears independent toggles", () => {
    const { engine, scene } = createTestEngine();
    const viz = createPlayConsoleViz(scene);
    const agent = {
      actorGuid: "guard", actorName: "Guard", position: { x: 1, y: 0, z: 2 },
      velocity: { x: 1, y: 0, z: 0 }, radius: 0.5, height: 2,
      target: { x: 4, y: 0, z: 3 },
      path: [{ x: 1, y: 0, z: 2 }, { x: 2, y: 0, z: 3 }, { x: 4, y: 0, z: 3 }], state: "walking",
    };
    viz.applyCommand({ type: "setShowPathfinding", enabled: true });
    viz.applyCommand({ type: "setShowNavAgent", enabled: true });
    expect(viz.applyCommand({ type: "debugNavigation", agents: [agent], plane: "xz" })).toBe(true);
    expect(scene.getMeshByName("playConsoleViz:nav:guard:path")).not.toBeNull();
    expect(scene.getMeshByName("playConsoleViz:nav:guard:markers")).not.toBeNull();
    const bounds = scene.getMeshByName("playConsoleViz:nav:guard:bounds");
    expect(bounds!.position.asArray()).toEqual([1, 1, 2]);
    const label = scene.getMeshByName("playConsoleViz:nav:guard:label");
    expect(label!.billboardMode).toBe(Mesh.BILLBOARDMODE_ALL);
    expect(label!.metadata.label).toContain("Guard");
    expect(label!.metadata.label).toContain("walking");
    expect(label!.isPickable).toBe(false);
    viz.applyCommand({ type: "debugNavigation", agents: [{ ...agent, position: { x: 2, y: 0, z: 2 } }], plane: "xz" });
    expect(scene.getMeshByName("playConsoleViz:nav:guard:label")!.uniqueId).toBe(label!.uniqueId);
    expect(label!.position.x).toBe(2);
    viz.applyCommand({ type: "setShowPathfinding", enabled: false });
    expect(scene.getMeshByName("playConsoleViz:nav:guard:path")).not.toBeNull();
    viz.applyCommand({ type: "setShowNavAgent", enabled: false });
    expect(scene.meshes.filter((mesh) => mesh.name.startsWith("playConsoleViz:nav:"))).toHaveLength(0);
    viz.applyCommand({ type: "setShowPathfinding", enabled: true });
    viz.applyCommand({ type: "debugNavigation", agents: [agent], plane: "xy" });
    expect(scene.getMeshByName("playConsoleViz:nav:guard:path")).not.toBeNull();
    expect(scene.getMeshByName("playConsoleViz:nav:guard:bounds")).toBeNull();
    viz.applyCommand({ type: "debugNavigation", agents: [], plane: "xy" });
    expect(scene.getMeshByName("playConsoleViz:nav:guard:path")).toBeNull();
    viz.dispose();
    expect(scene.materials.filter((material) => material.name.startsWith("playConsoleViz:"))).toHaveLength(0);
    engine.dispose();
  });

  it("reuses collision overlay meshes when pose changes", () => {
    const { engine, scene } = createTestEngine();
    const overlay = createPlayCollisionOverlay(scene);
    const box = {
      id: "box",
      shape: "box" as const,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      halfExtents: { x: 0.5, y: 0.5, z: 0.5 },
    };
    overlay.sync([box]);
    const first = scene.getMeshByName("playConsoleViz:box");
    overlay.sync([{ ...box, position: { x: 3, y: 0, z: 0 } }]);
    const second = scene.getMeshByName("playConsoleViz:box");
    expect(second?.uniqueId).toBe(first?.uniqueId);
    expect(second?.position.x).toBeCloseTo(3);
    overlay.dispose();
    engine.dispose();
  });

  it("redraws a collider whose shape returns after a rebuild produced no geometry", () => {
    const { engine, scene } = createTestEngine();
    const overlay = createPlayCollisionOverlay(scene);
    const hull = (apexZ: number) => ({
      id: "hull",
      shape: "convex" as const,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      points: [{ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, { x: 0, y: 1, z: 0 }, { x: 0, y: 0, z: apexZ }],
    });
    overlay.sync([hull(1)]);
    expect(scene.getMeshByName("playConsoleViz:hull")).not.toBeNull();
    // A flat hull has no edges to draw.
    overlay.sync([hull(0)]);
    expect(scene.getMeshByName("playConsoleViz:hull")).toBeNull();
    overlay.sync([hull(1)]);
    const redrawn = scene.getMeshByName("playConsoleViz:hull");
    expect(redrawn?.isDisposed()).toBe(false);
    overlay.dispose();
    engine.dispose();
  });

  it("keeps a triangle mesh collider across ticks until one of its vertices changes", () => {
    const { engine, scene } = createTestEngine();
    const overlay = createPlayCollisionOverlay(scene);
    // Each debugColliders tick delivers fresh primitive objects.
    const triangle = (apexY: number, x = 0) => ({
      id: "triangle",
      shape: "mesh" as const,
      position: { x, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      points: [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }, { x: 0, y: apexY, z: 0 }],
      indices: [0, 1, 2],
    });
    overlay.sync([triangle(3)]);
    const first = scene.getMeshByName("playConsoleViz:triangle");
    overlay.sync([triangle(3, 5)]);
    expect(scene.getMeshByName("playConsoleViz:triangle")?.uniqueId).toBe(first?.uniqueId);
    overlay.sync([triangle(4, 5)]);
    const rebuilt = scene.getMeshByName("playConsoleViz:triangle");
    expect(rebuilt?.uniqueId).not.toBe(first?.uniqueId);
    expect(rebuilt?.getVerticesData(VertexBuffer.PositionKind)).toEqual([0, 0, 0, 2, 0, 0, 0, 4, 0]);
    expect(rebuilt?.position.x).toBe(5);
    overlay.dispose();
    engine.dispose();
  });

  /** The Scene's unlit Materials and its default material outlive the visualization. */
  const sceneOwned = (target: Scene, material: Material) => isUnlitMaterial(material) || material === target.defaultMaterial;

  it("draws each Scene Layer's colliders in that layer's scene and clears them with the layer or the toggle", () => {
    const { engine, scene } = createTestEngine();
    const hud = new Scene(engine);
    const map = new Scene(engine);
    const layers = new Map([["hud", hud], ["map", map]]);
    const viz = createPlayConsoleViz(scene, { layerScene: (layerId) => layers.get(layerId) });
    const box = (id: string, x: number) => ({
      id, shape: "box" as const, position: { x, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 },
      halfExtents: { x: 0.5, y: 0.5, z: 0.01 },
    });
    viz.applyCommand({ type: "debugColliders", colliders: [box("world", 1)] });
    viz.applyCommand({ type: "debugColliders", layerId: "hud", colliders: [box("button", 2)] });
    viz.applyCommand({ type: "debugColliders", layerId: "map", colliders: [box("pin", 3)] });
    // A layer the compositor does not know draws nowhere.
    viz.applyCommand({ type: "debugColliders", layerId: "gone", colliders: [box("stray", 4)] });
    expect(scene.getMeshByName("playConsoleViz:world")).not.toBeNull();
    expect(scene.getMeshByName("playConsoleViz:button")).toBeNull();
    expect(hud.getMeshByName("playConsoleViz:button")?.position.x).toBeCloseTo(2);
    expect(hud.getMeshByName("playConsoleViz:world")).toBeNull();
    expect(map.getMeshByName("playConsoleViz:pin")).not.toBeNull();
    expect([scene, hud, map].some((target) => target.getMeshByName("playConsoleViz:stray"))).toBe(false);

    viz.applyCommand({ type: "sceneLayerRemove", layerId: "hud" });
    expect(hud.meshes).toHaveLength(0);
    expect(hud.materials.filter((material) => !sceneOwned(hud, material))).toHaveLength(0);
    expect(map.getMeshByName("playConsoleViz:pin")).not.toBeNull();

    viz.applyCommand({ type: "setShowCollision", enabled: false });
    expect(scene.getMeshByName("playConsoleViz:world")).toBeNull();
    expect(map.meshes).toHaveLength(0);
    expect(map.materials.filter((material) => !sceneOwned(map, material))).toHaveLength(0);
    viz.dispose();
    engine.dispose();
  });

  it("applies viz commands including nav toggle", () => {
    const { engine, scene } = createTestEngine();
    const mesh = MeshBuilder.CreateBox("actor-1", { size: 1 }, scene);
    mesh.material = new StandardMaterial("actor-1-mat", scene);
    const viz = createPlayConsoleViz(scene);
    expect(
      viz.applyCommand({ type: "setWireframe", enabled: true }),
    ).toBe(true);
    expect(mesh.material?.wireframe).toBe(true);
    expect(
      viz.applyCommand({ type: "setShowBounds", enabled: true }),
    ).toBe(true);
    expect(mesh.showBoundingBox).toBe(true);
    expect(viz.applyCommand({ type: "setShowNav", enabled: false, navmesh: null })).toBe(true);
    viz.refresh();
    viz.dispose();
    engine.dispose();
  });

  it("shownav draws the mesh the game sends with it and the loaded Scene's NavMesh Blockers, baked or not", async () => {
    const { engine, scene } = createTestEngine();
    const blocker = (id: string) => ({ id, kind: "box" as const, world: Matrix.Identity().asArray() });
    const viz = createPlayConsoleViz(scene, { navBlockers: [blocker("door")] });
    expect(viz.applyCommand({ type: "setShowNav", enabled: true, navmesh: null })).toBe(true);
    expect(scene.getMeshByName("navmeshDebug:blocker:door")).not.toBeNull();
    expect(viz.applyCommand({ type: "setShowNav", enabled: false, navmesh: null })).toBe(true);
    expect(scene.getMeshByName("navmeshDebug:blocker:door")).toBeNull();

    // The next Scene brings its own mesh and blockers.
    const bake = (half: number) => generateNavMesh({ positions: [-half, 0, -half, half, 0, -half, half, 0, half, -half, 0, half], indices: [0, 3, 2, 0, 2, 1] });
    const width = () => {
      const xs = scene.getMeshByName("navmeshDebug")!.getVerticesData(VertexBuffer.PositionKind)!.filter((_, index) => index % 3 === 0);
      return Math.max(...xs) - Math.min(...xs);
    };
    viz.applyCommand({ type: "setShowNav", enabled: true, navmesh: await bake(500) });
    await vi.waitFor(() => expect(width()).toBeLessThan(1000));
    viz.setNavBlockers([blocker("gate")]);
    viz.applyCommand({ type: "setShowNav", enabled: true, navmesh: await bake(1500) });
    await vi.waitFor(() => expect(width()).toBeGreaterThan(2000));
    expect(scene.getMeshByName("navmeshDebug:blocker:door")).toBeNull();
    expect(scene.getMeshByName("navmeshDebug:blocker:gate")).not.toBeNull();

    // The Dynamic ones come from the game, where they are now.
    const moving = (x: number, kind: "box" | "cylinder" = "box") => viz.applyCommand({ type: "debugNavBlockers", blockers: [
      { actorGuid: "lift", kind, position: { x, y: 1, z: 2 }, rotation: { x: 0, y: 1, z: 0, w: 0 }, scale: { x: 2, y: 3, z: 4 } },
    ] });
    const lift = () => scene.getMeshByName("navmeshDebug:blocker:lift");
    expect(moving(1)).toBe(true);
    const first = lift()!;
    first.computeWorldMatrix(true);
    expect(first.absolutePosition.asArray()).toEqual([1, 1, 2]);
    expect(first.scaling.asArray()).toEqual([2, 3, 4]);
    moving(5);
    expect(lift()).toBe(first);
    expect(first.position.x).toBe(5);
    moving(5, "cylinder");
    expect(lift()).not.toBe(first);
    expect(first.isDisposed()).toBe(true);
    viz.applyCommand({ type: "setShowNav", enabled: false, navmesh: null });
    expect(lift()).toBeNull();
    // Sent before the view hid the navmesh.
    expect(moving(1)).toBe(true);
    expect(lift()).toBeNull();
    viz.dispose();
    engine.dispose();
  });
});
