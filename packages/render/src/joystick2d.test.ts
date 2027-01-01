import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { afterEach, describe, expect, it } from "vitest";
import { createActor, createDefaultScene, parseJoystick2DProperties, walkOverlayPointerHits } from "@haptic/core";
import { Joystick2DInput } from "./joystick2d-input";
import { createJoystick2DMesh, joystick2DMesh, refreshJoystick2DMaterials } from "./joystick2d-mesh";
import { SceneLayerCompositor } from "./scene-layer-compositor";
import { applyAssignMesh, createSnapshotSceneBinding, type AssignMeshCommand } from "./snapshot-apply";
import { applySceneToBabylonScene } from "./scene-loader";
import { layerCanvas } from "./scene-layer-canvas-fixtures";
import { isUnlitMaterial } from "./unlit-material";
import { unlitBinding } from "./unlit-material-blocks";

describe("SceneLayer joystick", () => {
  const engines: NullEngine[] = [];
  afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

  function setup(properties: Record<string, unknown> = {}) {
    const engine = new NullEngine({ renderWidth: 800, renderHeight: 450, textureSize: 512, deterministicLockstep: false, lockstepMaxSteps: 4 });
    engines.push(engine);
    const compositor = new SceneLayerCompositor({ engine });
    const layer = compositor.create({ type: "sceneLayerCreate", layerId: "controls", assetGuid: "controls", zOrder: 0, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const binding = createSnapshotSceneBinding();
    binding.liveSlots.add(1);
    const command: AssignMeshCommand = {
      type: "assignMesh", slotId: 1, actorGuid: "stick", sceneLayerId: "controls", meshKind: "2djoystick", meshAssetGuid: null, hitTest: "block",
      parts: [{ componentId: "joystick", meshKind: "2djoystick", meshAssetGuid: null, parentId: null,
        position: [0, 0, 0], rotation: [0, 0, 0, 1], scale: [1, 1, 1],
        joystick: parseJoystick2DProperties({ radius: 2, joystickRadius: 1, deadZone: 0.2, ...properties }) }],
    };
    applyAssignMesh(layer.scene, binding, command);
    const root = binding.meshes.get(1)!;
    const mesh = root.getChildMeshes().find(child => joystick2DMesh(child))!;
    const visual = joystick2DMesh(mesh)!;
    const axes = new Map<string, number>();
    const input = new Joystick2DInput(id => compositor.layers().find(entry => entry.layerId === id),
      () => ({ width: 800, height: 450 }), (controlId, value) => axes.set(controlId, value));
    const hits = (x = 400, y = 225) => walkOverlayPointerHits(compositor.pickHits(x, y)).targets;
    const value = () => ({ x: axes.get("joystick-x") ?? 0, y: axes.get("joystick-y") ?? 0 });
    return { layer, compositor, binding, command, root, visual, input, hits, value };
  }

  it("routes a picked runtime component into Touch input, clamps travel, and resets only its owning pointer", () => {
    const { input, hits, visual, value } = setup();
    expect(input.down(7, hits(), 400, 225)).toBe(true);
    input.move(7, 402.5, 225); // 0.1 layer units: inside the dead zone.
    expect(value()).toEqual({ x: 0, y: 0 });
    input.move(7, 415, 225); // 0.6 travel -> (0.6 - 0.2) / 0.8 = 0.5.
    expect(value()?.x).toBeCloseTo(0.5);
    expect(visual.thumb.position.x).toBeCloseTo(0.6);
    expect(input.down(8, hits(), 400, 225)).toBe(true);
    input.move(8, 200, 225);
    input.release(8);
    expect(value()?.x).toBeCloseTo(0.5);
    input.move(7, 800, -175);
    const diagonal = value()!;
    expect(diagonal.x).toBeCloseTo(Math.SQRT1_2);
    expect(diagonal.y).toBeCloseTo(Math.SQRT1_2);
    expect(Math.hypot(visual.thumb.position.x, visual.thumb.position.y)).toBeCloseTo(1);
    input.release(7);
    expect(value()).toEqual({ x: 0, y: 0 });
    expect(visual.thumb.position.asArray()).toEqual([0, 0, 0]);
  });

  it("uses component-local travel after actor rotation and scale and cancels hidden or retired visuals", async () => {
    const { input, hits, root, visual, value } = setup({ deadZone: 0 });
    root.scaling.set(2, 2, 1);
    root.rotation.z = Math.PI / 2;
    input.down(1, hits(), 400, 225);
    input.move(1, 400, 200); // world +Y = local +X after a quarter turn.
    expect(value()?.x).toBeCloseTo(0.5);
    expect(visual.thumb.position.x).toBeCloseTo(0.5);
    root.setEnabled(false);
    input.refresh();
    expect(value()).toEqual({ x: 0, y: 0 });
    root.setEnabled(true);
    input.down(2, hits(), 400, 225);
    input.move(2, 400, 175);
    expect(value()?.x).toBeCloseTo(1);
    root.dispose();
    // Before anything that waits for a task of its own runs, as the game's next tick does.
    await Promise.resolve();
    expect(value()).toEqual({ x: 0, y: 0 });
  });

  it("stays held when its actor's visuals are built again, at the same place and for the same finger", async () => {
    const { layer, binding, command, visual, input, hits, value } = setup({ deadZone: 0 });
    input.down(1, hits(), 400, 225);
    input.move(1, 412.5, 225);
    // Another component of the actor changes: all it draws is made anew.
    const label = { componentId: "label", meshKind: "2dpanel" as const, meshAssetGuid: null, parentId: null, position: [9, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number], scale: [0.01, 0.01, 1] as [number, number, number] };
    const rebuild = (parts: NonNullable<AssignMeshCommand["parts"]>) => { applyAssignMesh(layer.scene, binding, { ...command, parts }); return binding.meshes.get(1)!.getChildMeshes().map((mesh) => joystick2DMesh(mesh)).find((entry) => entry); };
    const again = rebuild([...command.parts!, label])!;
    expect([visual.mesh.isDisposed(), value()]).toEqual([true, { x: 0.5, y: 0 }]);
    // A second finger does not take the stick over.
    expect(input.down(2, hits(), 400, 225)).toBe(true);
    input.move(2, 400, 200);
    expect([again.thumb.position.x, value()]).toEqual([0.5, { x: 0.5, y: 0 }]);
    input.move(1, 400, 212.5);
    expect(value().y).toBeCloseTo(0.5);
    await Promise.resolve();
    expect(value().y).toBeCloseTo(0.5);
    // Built again without the stick: it lets go.
    expect(rebuild([label])).toBeUndefined();
    await Promise.resolve();
    expect([value(), input.owns(1)]).toEqual([{ x: 0, y: 0 }, false]);
  });

  it("measures travel through a moved, turned and zoomed layer camera", () => {
    const { compositor, input, hits, value } = setup({ deadZone: 0 });
    // 50 px per unit; turned 90° counter-clockwise, the stick at layer (0, 0) is 1 unit right of the view centre.
    compositor.setCamera("controls", { x: 0, y: -1, rotation: 90, zoom: 2 });
    expect(input.down(1, hits(450, 225), 450, 225)).toBe(true);
    input.move(1, 475, 225); // half a unit along the view's right: layer +Y.
    expect(value().x).toBeCloseTo(0);
    expect(value().y).toBeCloseTo(0.5);
  });

  it("keeps another held joystick's contribution when one finger releases", () => {
    const { layer, input, hits, value } = setup({ deadZone: 0 });
    const second = createJoystick2DMesh(layer.scene, "second", { radius: 2, joystickRadius: 1, deadZone: 0 });
    second.position.x = 4;
    second.metadata = { ...second.metadata, overlayActorGuid: "second" };
    second.computeWorldMatrix(true);
    expect(input.down(1, hits(), 400, 225)).toBe(true);
    input.move(1, 412.5, 225);
    expect(input.down(2, hits(500, 225), 500, 225)).toBe(true);
    input.move(2, 525, 225);
    expect(value()).toEqual({ x: 1, y: 0 });
    input.release(2);
    expect(value()).toEqual({ x: 0.5, y: 0 });
    input.reset();
    expect(value()).toEqual({ x: 0, y: 0 });
  });

  it("keeps a joystick behind a blocking layer inactive and rejects disabled and Not Hit-Testable controls", () => {
    const disabled = setup({ enabled: false });
    expect(disabled.input.down(1, disabled.hits(), 400, 225)).toBe(false);
    // It still keeps the tap from what is behind it.
    expect(disabled.hits().map(({ hitTest }) => hitTest)).toEqual(["block"]);
    const passed = setup();
    applyAssignMesh(passed.layer.scene, passed.binding, { ...passed.command, hitTest: "ignore", notHitTestable: true });
    expect(passed.input.down(1, passed.hits(), 400, 225)).toBe(false);
    const { layer, compositor, input, hits } = setup();
    const other = compositor.create({ type: "sceneLayerCreate", layerId: "menu", assetGuid: "menu", zOrder: 1, ownerSceneGuid: null, canvas: layerCanvas(32, 18) });
    const blocker = createJoystick2DMesh(other.scene, "menu-stick");
    blocker.metadata = { ...blocker.metadata, overlayActorGuid: "menu" };
    const blockedHits = hits();
    expect(blockedHits).toHaveLength(1);
    expect(blockedHits[0]?.layerId).toBe("menu");
    expect(input.down(2, blockedHits, 400, 225)).toBe(true);
    expect(layer.scene.meshes.some(mesh => joystick2DMesh(mesh))).toBe(true);
    input.reset();
  });

  it("renders independently assigned materials in the editor and preserves borrowed materials through replacement and disposal", () => {
    const { layer } = setup();
    const userInterface = (name: string) => Object.assign(new StandardMaterial(name, layer.scene), { metadata: { materialDomain: "ui" } });
    const background = userInterface("background");
    const thumb = userInterface("thumb");
    const materials = new Map([["bg", background], ["thumb", thumb]]);
    const resolveMaterial = (guid: string, options?: { scene?: unknown; unlit?: boolean }) => {
      // By identity: a subset match walks the whole Scene graph on every call (seconds under coverage).
      expect(options?.scene).toBe(layer.scene);
      expect(options?.unlit).toBe(true);
      return materials.get(guid) ?? null;
    };
    const scene = createDefaultScene();
    scene.actors = [createActor("editor-stick", "Stick", { classId: "SceneLayerActor", components: [{ id: "stick", classId: "2DJoystickComponent",
      properties: { backgroundMaterialGuid: "bg", joystickMaterialGuid: "thumb", radius: 2, joystickRadius: 0.5 } }] })];
    applySceneToBabylonScene(layer.scene, scene, { resolveMaterial });
    const mesh = layer.scene.meshes.find(candidate => candidate.name.includes("editor-stick") && joystick2DMesh(candidate))!;
    const visual = joystick2DMesh(mesh)!;
    expect(mesh.material).toBe(background);
    expect(visual.thumb.material).toBe(thumb);
    mesh.computeWorldMatrix(true);
    expect(mesh.getBoundingInfo().boundingBox.extendSize).toEqual(new Vector3(2, 2, 0));
    const replacement = userInterface("replacement");
    materials.set("thumb", replacement);
    refreshJoystick2DMaterials(visual.mesh, { resolveMaterial });
    expect(visual.thumb.material).toBe(replacement);
    // A Surface Material is not drawn: the thumb takes its fallback look, its grey at 0.85 opacity.
    const surface = Object.assign(new StandardMaterial("surface", layer.scene), { metadata: { materialDomain: "surface" } });
    materials.set("thumb", surface);
    refreshJoystick2DMaterials(visual.mesh, { resolveMaterial });
    expect(isUnlitMaterial(visual.thumb.material)).toBe(true);
    expect([unlitBinding(visual.thumb).color, unlitBinding(visual.thumb).alpha]).toEqual([[0.75, 0.75, 0.75], 0.85]);
    expect(mesh.material).toBe(background);
    visual.mesh.dispose();
    expect(layer.scene.materials).toEqual(expect.arrayContaining([background, thumb, replacement, surface]));
  });
});
