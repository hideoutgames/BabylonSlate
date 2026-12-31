import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Matrix, Quaternion, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActor, createDefaultScene, renderTransformOf, resolveOverlayLayout, type SerializedActor } from "@haptic/core";
import { EditorSceneSync } from "./editor-scene-sync";
import { applyRenderTransformsCommand, forgetPlayRenderTransforms, syncPlayRenderTransforms } from "./play-render-transforms";
import { renderActorEffectToRef, renderLayoutWorldBounds, renderLayoutWorldMatrix, setNodeRenderTransform, syncSceneRenderTransforms } from "./render-transform";
import type { SnapshotSceneBinding } from "./snapshot-binding";
import { notePlayVisualAttachment, rememberPlayVisualAncestors, rememberPlayVisualComponents } from "./snapshot-component-commands";
import { editorComponentMeshName } from "./scene-loader";
import { overlayClipAllowsPoint } from "./overlay-layout-render";
import { overlayVisualStyle } from "./overlay-visual-style";

const at = (matrix: Matrix, x: number, y: number) => {
  const point = Vector3.TransformCoordinates(new Vector3(x, y, 0), matrix);
  return [Number(point.x.toFixed(6)) + 0, Number(point.y.toFixed(6)) + 0];
};
const roll = (degrees: number) => Quaternion.RotationAxis(Vector3.Forward(), degrees * Math.PI / 180);
const rollZ = (degrees: number): [number, number, number, number] => {
  const q = roll(degrees);
  return [q.x, q.y, q.z, q.w];
};

describe("render transforms on Babylon nodes", () => {
  let engine: NullEngine;
  let scene: Scene;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  it("turns the drawn quad about its centre in layer units on a non-uniformly scaled visual, keeping the laid-out pose", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.position.set(3, 1, 0);
    quad.scaling.set(4, 2, 1);
    setNodeRenderTransform(quad, { actor: renderTransformOf({ rotation: 90 }) });
    const world = quad.computeWorldMatrix(true);
    // The right edge's middle (5, 1) turns rigidly to (3, 3); the top-right corner (5, 2) to (2, 3).
    expect(at(world, 0.5, 0)).toEqual([3, 3]);
    expect(at(world, 0.5, 0.5)).toEqual([2, 3]);
    expect(at(renderLayoutWorldMatrix(quad), 0.5, 0)).toEqual([5, 1]);
    // Culling reads the drawn bounds; layout reads the laid-out ones.
    const box = quad.getBoundingInfo().boundingBox;
    expect([box.minimumWorld.x, box.maximumWorld.x, box.minimumWorld.y, box.maximumWorld.y].map((v) => Number(v.toFixed(6)))).toEqual([2, 4, -1, 3]);
    const laidOut = renderLayoutWorldBounds(quad);
    expect([laidOut.minX, laidOut.maxX, laidOut.minY, laidOut.maxY].map((v) => Number(v.toFixed(6)))).toEqual([1, 5, 0, 2]);
  });

  it("translates in layer units, follows a scale change on the next frame and clears back to the pose", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.scaling.set(2, 2, 1);
    setNodeRenderTransform(quad, { actor: renderTransformOf({ translation: [1, 0], scale: [2, 1], pivot: [0, 0] }) });
    // Pivot at the top-left (-1, 1): the bottom-right corner (1, -1) scales to (3, -1), then moves 1 right.
    expect(at(quad.computeWorldMatrix(true), 0.5, -0.5)).toEqual([4, -1]);
    quad.scaling.set(4, 4, 1);
    syncSceneRenderTransforms(scene);
    expect(at(quad.computeWorldMatrix(true), 0.5, -0.5)).toEqual([7, -2]);
    setNodeRenderTransform(quad, null);
    expect(at(quad.computeWorldMatrix(true), 0.5, -0.5)).toEqual([2, -2]);
  });

  it("turns counter-clockwise on screen and pivots on the drawn top-left under a mirroring negative scale", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.scaling.set(-2, 1, 1);
    setNodeRenderTransform(quad, { actor: renderTransformOf({ rotation: 90 }) });
    // The drawn left edge's middle (-1, 0) turns counter-clockwise to (0, -1).
    expect(at(quad.computeWorldMatrix(true), 0.5, 0)).toEqual([0, -1]);
    // Pivot 0, 0 is the drawn top-left (-1, 0.5): doubling about it sends the drawn bottom-right (1, -0.5) to (3, -1.5).
    setNodeRenderTransform(quad, { actor: renderTransformOf({ scale: [2, 2], pivot: [0, 0] }) });
    expect(at(quad.computeWorldMatrix(true), -0.5, -0.5)).toEqual([3, -1.5]);
  });

  it("draws a flat child root as a Babylon child of its parent would (Play matches the editor)", () => {
    const parentTransform = renderTransformOf({ rotation: 20, scale: [1.2, 1.2], shear: [10, 0], translation: [0.5, -0.25] });
    const childTransform = renderTransformOf({ rotation: -45 });
    // Editor: the child actor is a Babylon child of its parent.
    const parent = MeshBuilder.CreatePlane("parent", { size: 1 }, scene);
    parent.position.set(1, 2, 0);
    parent.rotationQuaternion = roll(30);
    parent.scaling.set(3, 2, 1);
    const child = MeshBuilder.CreatePlane("child", { size: 1 }, scene);
    child.parent = parent;
    child.position.set(0.25, 0.1, 0);
    child.scaling.set(0.2, 0.3, 1);
    setNodeRenderTransform(parent, { actor: parentTransform });
    setNodeRenderTransform(child, { actor: childTransform });
    // Play: both roots are flat, posed at their laid-out world poses, and the child follows its parent's slot.
    const flatParent = MeshBuilder.CreatePlane("flat-parent", { size: 1 }, scene);
    flatParent.position.copyFrom(parent.position);
    flatParent.rotationQuaternion = parent.rotationQuaternion.clone();
    flatParent.scaling.copyFrom(parent.scaling);
    const flatChild = MeshBuilder.CreatePlane("flat-child", { size: 1 }, scene);
    const childLayout = renderLayoutWorldMatrix(child);
    const scale = new Vector3(), rotation = new Quaternion(), position = new Vector3();
    childLayout.decompose(scale, rotation, position);
    flatChild.position.copyFrom(position);
    flatChild.rotationQuaternion = rotation;
    flatChild.scaling.copyFrom(scale);
    setNodeRenderTransform(flatParent, { actor: parentTransform });
    setNodeRenderTransform(flatChild, { actor: childTransform, inherit: flatParent });
    syncSceneRenderTransforms(scene);
    const same = (actual: number[], expected: number[]) => expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 5));
    for (const [x, y] of [[0.5, 0.5], [-0.5, 0.25], [0, -0.5]] as const) {
      same(at(flatParent.computeWorldMatrix(true), x, y), at(parent.computeWorldMatrix(true), x, y));
      same(at(flatChild.computeWorldMatrix(true), x, y), at(child.computeWorldMatrix(true), x, y));
    }
    // The child draws moved by its parent's transform, not at its laid-out pose.
    expect(at(child.computeWorldMatrix(true), 0, 0)).not.toEqual(at(renderLayoutWorldMatrix(child), 0, 0));
  });

  it("composes a component transform under an existing pose pivot and puts the pose back when cleared", () => {
    const quad = MeshBuilder.CreatePlane("quad", { size: 1 }, scene);
    quad.setPreTransformMatrix(Matrix.Translation(2, 0, 0));
    setNodeRenderTransform(quad, { component: renderTransformOf({ scale: [2, 2] }) });
    // The visual sits at (2, 0); it doubles about its own centre there.
    expect(at(quad.computeWorldMatrix(true), 0.5, 0)).toEqual([3, 0]);
    expect(at(renderLayoutWorldMatrix(quad), 0.5, 0)).toEqual([2.5, 0]);
    setNodeRenderTransform(quad, null);
    expect(at(quad.computeWorldMatrix(true), 0.5, 0)).toEqual([2.5, 0]);
  });

  it("keeps the Play slot's transforms across a rebuilt root and drops them on despawn", () => {
    const meshes = new Map<number, ReturnType<typeof MeshBuilder.CreatePlane>>();
    const binding = { meshes } as unknown as SnapshotSceneBinding;
    meshes.set(1, MeshBuilder.CreatePlane("actor-1", { size: 1 }, scene));
    applyRenderTransformsCommand(binding, { type: "setRenderTransforms", slotId: 1, actor: renderTransformOf({ translation: [2, 0] }) });
    expect(at(meshes.get(1)!.computeWorldMatrix(true), 0, 0)).toEqual([2, 0]);
    const rebuilt = MeshBuilder.CreatePlane("actor-1", { size: 1 }, scene);
    meshes.get(1)!.dispose();
    meshes.set(1, rebuilt);
    syncPlayRenderTransforms(binding);
    expect(at(rebuilt.computeWorldMatrix(true), 0, 0)).toEqual([2, 0]);
    forgetPlayRenderTransforms(binding, 1);
    expect(at(rebuilt.computeWorldMatrix(true), 0, 0)).toEqual([0, 0]);
  });
});

describe("editor render transforms", () => {
  let engine: NullEngine;
  let scene: Scene;
  let sync: EditorSceneSync;
  beforeEach(() => {
    engine = new NullEngine();
    scene = new Scene(engine);
    sync = new EditorSceneSync(scene);
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
  });

  const actor = (id: string, extra: Partial<SerializedActor>): SerializedActor =>
    ({ ...createActor(id, id, { classId: "SceneLayerActor", ...extra }), ...extra });

  it("carries an actor's transform to its component visuals and child actors, and a component's to its own visual only", () => {
    const button = actor("button", {
      transform: { position: [2, 0, 0], rotation: rollZ(0), scale: [2, 1, 1] },
      renderTransform: renderTransformOf({ translation: [0, 1] }),
      components: [{ id: "panel", classId: "2DPanelComponent", properties: {} }],
    });
    const label = actor("label", {
      parentId: "button",
      // Centred at its own size (a panel's child fills it by default).
      layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" },
      transform: { position: [0, 0, 0], rotation: rollZ(0), scale: [0.5, 1, 1] },
      components: [{ id: "material", classId: "2DMaterialComponent", properties: { renderTransform: renderTransformOf({ scale: [2, 2] }) } }],
    });
    sync.apply({ ...createDefaultScene("2d"), actors: [button, label] });
    const panel = sync.visualMeshesForActor("button")[0]!;
    const material = sync.visualMeshesForActor("label")[0]!;
    // The panel draws 1 unit up; its laid-out quad stays at (2, 0).
    expect(at(panel.computeWorldMatrix(true), 0, 0)).toEqual([2, 1]);
    expect(at(renderLayoutWorldMatrix(panel), 0, 0)).toEqual([2, 0]);
    // The slotted child (0.5 wide, centred on the panel) follows the parent's move and doubles about its own centre.
    expect(at(renderLayoutWorldMatrix(material), 0.5, 0)).toEqual([2.25, 0]);
    expect(at(material.computeWorldMatrix(true), 0.5, 0)).toEqual([2.5, 1]);
    // Cleared: back to the laid-out pose.
    sync.apply({ ...createDefaultScene("2d"), actors: [{ ...button, renderTransform: undefined }, label] });
    expect(at(sync.visualMeshesForActor("button")[0]!.computeWorldMatrix(true), 0, 0)).toEqual([2, 0]);
  });

  const close = (actual: number[], expected: number[]) => expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 5));
  const mesh = (actorId: string, componentId: string) => scene.getMeshByName(editorComponentMeshName(actorId, componentId))!;
  /** A quarter turn counter-clockwise about `centre`. */
  const quarter = ([x, y]: number[], [cx, cy]: number[]) => [cx - (y! - cy!), cy! + (x! - cx!)];

  it("turns everything a layout box component holds about the box's laid-out rectangle, under and over its contents' own", () => {
    const card = (transforms: boolean) => actor("card", {
      transform: { position: [1, 0, 0], rotation: rollZ(0), scale: [4, 3, 1] },
      components: [
        { id: "panel", classId: "2DPanelComponent", properties: {} },
        { id: "box", classId: "2DVerticalBoxComponent", parentId: "panel", properties: { width: 2, height: 2, ...(transforms ? { renderTransform: renderTransformOf({ rotation: 90 }) } : {}) } },
        { id: "a", classId: "2DMaterialComponent", parentId: "box", properties: {} },
        { id: "b", classId: "2DMaterialComponent", parentId: "box", properties: transforms ? { renderTransform: renderTransformOf({ scale: [2, 2] }) } : {} },
        { id: "inner", classId: "2DOverlayBoxComponent", parentId: "box", properties: { width: 1, height: 0.5, ...(transforms ? { renderTransform: renderTransformOf({ translation: [0.5, 0] }) } : {}) } },
        { id: "c", classId: "2DMaterialComponent", parentId: "inner", properties: {} },
      ],
    });
    const plain = card(false), turned = card(true);
    sync.apply({ ...createDefaultScene("2d"), actors: [plain] });
    const laidOut = Object.fromEntries(["a", "b", "c", "box"].map((id) => [id, mesh("card", id).computeWorldMatrix(true).clone()]));
    sync.apply({ ...createDefaultScene("2d"), actors: [turned] });
    syncSceneRenderTransforms(scene);
    // Layout, and so every hit rectangle, ignores render transforms.
    expect([...resolveOverlayLayout([turned]).entries.values()].map((entry) => entry.rect)).toEqual([...resolveOverlayLayout([plain]).entries.values()].map((entry) => entry.rect));
    const centre = at(laidOut.box!, 0, 0);
    for (const [x, y] of [[0.5, 0.5], [-0.5, 0.25]] as const) {
      // What the box holds turns a quarter about the box's centre, keeping its laid-out pose for picks.
      close(at(mesh("card", "a").computeWorldMatrix(true), x, y), quarter(at(laidOut.a!, x, y), centre));
      expect(at(renderLayoutWorldMatrix(mesh("card", "a")), x, y)).toEqual(at(laidOut.a!, x, y));
      // A content's own transform applies first, about its own centre.
      const own = at(laidOut.b!, 0, 0), point = at(laidOut.b!, x, y);
      close(at(mesh("card", "b").computeWorldMatrix(true), x, y), quarter([own[0]! + 2 * (point[0]! - own[0]!), own[1]! + 2 * (point[1]! - own[1]!)], centre));
      // A box in the box: its move, then the outer box's turn.
      const inner = at(laidOut.c!, x, y);
      close(at(mesh("card", "c").computeWorldMatrix(true), x, y), quarter([inner[0]! + 0.5, inner[1]!], centre));
    }
  });

  it.each(["2DScrollBoxComponent", "2DMaskPanelComponent"])("turns a %s's contents with its own transform but clips them to its untransformed rectangle", (classId) => {
    const clipper = actor("clipper", { components: [
      { id: "box", classId, properties: { width: 4, height: 3, renderTransform: renderTransformOf({ rotation: 45, scale: [1.5, 1.5] }) } },
      { id: "content", classId: "2DMaterialComponent", parentId: "box", properties: {} },
    ] });
    sync.apply({ ...createDefaultScene("2d"), actors: [clipper] });
    syncSceneRenderTransforms(scene);
    const content = mesh("clipper", "content");
    // Drawn turned 45° and enlarged 1.5 about the box's centre, the origin.
    for (const [x, y] of [[0.5, 0.5], [-0.5, 0.25]] as const) {
      const [lx, ly] = at(renderLayoutWorldMatrix(content), x, y), c = Math.SQRT1_2 * 1.5;
      close(at(content.computeWorldMatrix(true), x, y), [c * (lx! - ly!), c * (lx! + ly!)]);
    }
    // The clip is the untransformed 4 × 3 rectangle: the drawn corner (beyond x 2) is clipped, the laid-out area kept.
    expect(overlayClipAllowsPoint(content, 1.9, 1.4)).toBe(true);
    expect(overlayClipAllowsPoint(content, 2.1, 0)).toBe(false);
    expect(overlayClipAllowsPoint(content, 0, 1.6)).toBe(false);
  });

  it("turns a Post-Processing Panel's whole actor by the panel component's transform, as the same transform on the actor would", () => {
    const transform = renderTransformOf({ rotation: 30, shear: [10, 0], pivot: [0.2, 0.8] });
    const panelActor = (onComponent: boolean) => actor("panel", {
      transform: { position: [1, 0.5, 0], rotation: rollZ(0), scale: [6, 4, 1] },
      ...(onComponent ? {} : { renderTransform: transform }),
      components: [
        { id: "pp", classId: "2DPostProcessingPanelComponent", properties: { enabled: true, ...(onComponent ? { renderTransform: transform } : {}) } },
        { id: "backdrop", classId: "2DMaterialComponent", properties: {} },
      ],
    });
    // Centred at its own size (a Post-Processing Panel's child fills it by default).
    const child = actor("child", { parentId: "panel", layoutSlot: { horizontalAlignment: "center", verticalAlignment: "center" }, transform: { position: [0, 0, 0], rotation: rollZ(0), scale: [0.5, 0.5, 1] },
      components: [{ id: "fill", classId: "2DMaterialComponent", properties: {} }] });
    const picture = (onComponent: boolean) => {
      sync.apply({ ...createDefaultScene("2d"), actors: [panelActor(onComponent), child] });
      syncSceneRenderTransforms(scene);
      return [mesh("panel", "backdrop"), sync.visualMeshesForActor("child")[0]!].flatMap((visual) =>
        [[0.5, 0.5], [-0.5, 0.25]].map(([x, y]) => at(visual.computeWorldMatrix(true), x!, y!)));
    };
    const onActor = picture(false), onComponent = picture(true);
    onComponent.forEach((point, index) => close(point, onActor[index]!));
    expect(onComponent[0]).not.toEqual(at(renderLayoutWorldMatrix(mesh("panel", "backdrop")), 0.5, 0.5));

    // Play: a single-visual panel root and its flat child, the panel's transform sent as its component's.
    const playPanel = MeshBuilder.CreatePlane("play-panel", { size: 1 }, scene);
    playPanel.position.set(1, 0.5, 0); playPanel.scaling.set(6, 4, 1);
    const playChild = MeshBuilder.CreatePlane("play-child", { size: 1 }, scene);
    playChild.position.set(1, 0.5, 0); playChild.scaling.set(0.5, 0.5, 1);
    const binding = { meshes: new Map<number, Mesh>([[1, playPanel], [2, playChild]]) } as unknown as SnapshotSceneBinding;
    applyRenderTransformsCommand(binding, { type: "setRenderTransforms", slotId: 1, components: [{ componentId: "pp", transform, wholeActor: true }] });
    applyRenderTransformsCommand(binding, { type: "setRenderTransforms", slotId: 2, inheritSlotId: 1 });
    syncSceneRenderTransforms(scene);
    const editorChild = sync.visualMeshesForActor("child")[0]!;
    for (const [x, y] of [[0.5, 0.5], [-0.5, 0.25]] as const) close(at(playChild.computeWorldMatrix(true), x, y), at(editorChild.computeWorldMatrix(true), x, y));
    // The picture's effect is the same affine as the actor transform's.
    const effect = new Matrix();
    expect(renderActorEffectToRef(playPanel, effect)).toBe(true);
    const viaEffect = Vector3.TransformCoordinates(new Vector3(0.5, 0.5, 0), renderLayoutWorldMatrix(playChild).multiply(effect));
    close([viaEffect.x, viaEffect.y], at(editorChild.computeWorldMatrix(true), 0.5, 0.5));
  });

  it("draws a layout box's contents and the child actors it places the same in Play as in the editor", () => {
    const boxTransform = renderTransformOf({ rotation: 25, scale: [1.5, 0.75], shear: [15, 0], pivot: [0, 1], translation: [0.3, -0.2] });
    const rowTransform = renderTransformOf({ rotation: -40 });
    const list = actor("list", {
      transform: { position: [1, 2, 0], rotation: rollZ(30), scale: [1, 1, 1] },
      components: [
        { id: "box", classId: "2DVerticalBoxComponent", properties: { width: 3, height: 2, renderTransform: boxTransform } },
        { id: "quad", classId: "2DMaterialComponent", parentId: "box", properties: {} },
      ],
    });
    const row = actor("row", { parentId: "list", renderTransform: rowTransform, components: [{ id: "fill", classId: "2DMaterialComponent", properties: {} }] });
    sync.apply({ ...createDefaultScene("2d"), actors: [list, row] });
    syncSceneRenderTransforms(scene);
    // Play: flat roots at the laid-out world poses, the box an attachment node above its visual.
    const decomposed = (matrix: Matrix) => {
      const scale = new Vector3(), rotation = new Quaternion(), position = new Vector3();
      matrix.decompose(scale, rotation, position);
      return { scale, rotation, position };
    };
    const pose = (node: TransformNode, matrix: Matrix) => {
      const { scale, rotation, position } = decomposed(matrix);
      node.position.copyFrom(position); node.rotationQuaternion = rotation; node.scaling.copyFrom(scale);
    };
    const editorRoot = sync.meshForActor("list")!, editorBox = mesh("list", "box"), editorQuad = mesh("list", "quad");
    const playRoot = new Mesh("play-list", scene);
    pose(playRoot, renderLayoutWorldMatrix(editorRoot));
    const attachment = new TransformNode("play-quad-attachment", scene);
    attachment.parent = playRoot;
    // The box's transform lives on the box's node in the editor: its pose under the root is the laid-out one.
    pose(attachment, renderLayoutWorldMatrix(editorBox).multiply(Matrix.Invert(renderLayoutWorldMatrix(editorRoot))));
    const playQuad = MeshBuilder.CreatePlane("play-quad", { size: 1 }, scene);
    playQuad.parent = attachment;
    pose(playQuad, renderLayoutWorldMatrix(editorQuad).multiply(Matrix.Invert(renderLayoutWorldMatrix(editorBox))));
    rememberPlayVisualComponents(playRoot, new Map([["quad", playQuad]]));
    rememberPlayVisualAncestors(playRoot, new Map([["quad", [attachment]]]));
    notePlayVisualAttachment(playRoot, attachment, "box");
    const playRow = new Mesh("play-row", scene);
    pose(playRow, renderLayoutWorldMatrix(sync.meshForActor("row")!));
    const playFill = MeshBuilder.CreatePlane("play-fill", { size: 1 }, scene);
    playFill.parent = playRow;
    const binding = { meshes: new Map<number, Mesh>([[1, playRoot], [2, playRow]]) } as unknown as SnapshotSceneBinding;
    rememberPlayVisualComponents(playRow, new Map([["fill", playFill]]));
    const boxPose = decomposed(renderLayoutWorldMatrix(editorBox).multiply(Matrix.Invert(renderLayoutWorldMatrix(editorRoot))));
    applyRenderTransformsCommand(binding, { type: "setRenderTransforms", slotId: 1, components: [{ componentId: "box", transform: boxTransform, size: [3, 2] }] });
    applyRenderTransformsCommand(binding, { type: "setRenderTransforms", slotId: 2, actor: rowTransform, boxes: [{
      componentId: "box", transform: boxTransform, slotId: 1, size: [3, 2],
      poses: [{ position: { x: boxPose.position.x, y: boxPose.position.y, z: boxPose.position.z }, rotation: { x: boxPose.rotation.x, y: boxPose.rotation.y, z: boxPose.rotation.z, w: boxPose.rotation.w }, scale: { x: boxPose.scale.x, y: boxPose.scale.y, z: boxPose.scale.z } }],
    }] });
    syncSceneRenderTransforms(scene);
    const editorFill = sync.visualMeshesForActor("row")[0]!;
    for (const [x, y] of [[0.5, 0.5], [-0.5, 0.25], [0, -0.5]] as const) {
      close(at(playQuad.computeWorldMatrix(true), x, y), at(editorQuad.computeWorldMatrix(true), x, y));
      close(at(playFill.computeWorldMatrix(true), x, y), at(editorFill.computeWorldMatrix(true), x, y));
    }
    // Both draw transformed: the child actor turns with the box it is in.
    expect(at(editorFill.computeWorldMatrix(true), 0, 0)).not.toEqual(at(renderLayoutWorldMatrix(editorFill), 0, 0));
  });

  it("moves and fades a child actor in the editor with the Named Slot its slot asks for", () => {
    const card = actor("card", { components: [
      { id: "box", classId: "2DVerticalBoxComponent", properties: { width: 300, height: 300 } },
      { id: "content", classId: "2DNamedSlotComponent", parentId: "box", properties: { slotName: "Content", opacity: 0.2, renderTransform: renderTransformOf({ translation: [100, 0] }) } },
    ] });
    const item = (slotName?: string) => actor("item", { parentId: "card", ...(slotName ? { layoutSlot: { slotName } } : {}), components: [{ id: "fill", classId: "2DMaterialComponent", properties: {} }] });
    const shift = (slotName?: string) => {
      sync.apply({ ...createDefaultScene("2d"), actors: [card, item(slotName)] });
      syncSceneRenderTransforms(scene);
      const fill = sync.visualMeshesForActor("item")[0]!;
      return [at(fill.computeWorldMatrix(true), 0, 0)[0]! - at(renderLayoutWorldMatrix(fill), 0, 0)[0]!, overlayVisualStyle(fill).opacity];
    };
    expect(shift("Content")).toEqual([expect.closeTo(100), expect.closeTo(0.2)]);
    expect(shift()).toEqual([expect.closeTo(0), expect.closeTo(1)]);
  });

  it("poses a still node, its parents and what it inherits with matrices it keeps", () => {
    const root = MeshBuilder.CreatePlane("root", {}, scene), parent = MeshBuilder.CreatePlane("parent", {}, scene), quad = MeshBuilder.CreatePlane("quad", {}, scene);
    quad.parent = parent;
    parent.parent = root;
    root.position.set(1, 2, 0);
    setNodeRenderTransform(parent, { actor: renderTransformOf({ rotation: 30 }) });
    setNodeRenderTransform(quad, { actor: renderTransformOf({ rotation: 45 }), component: renderTransformOf({ scale: [2, 1] }), inherit: parent });
    syncSceneRenderTransforms(scene);
    const posed = Array.from(quad.computeWorldMatrix(true).m), cloned = vi.spyOn(Matrix.prototype, "clone");
    syncSceneRenderTransforms(scene);
    const clones = cloned.mock.calls.length;
    cloned.mockRestore();
    expect(clones).toBe(0);
    expect(Array.from(quad.computeWorldMatrix(true).m)).toEqual(posed);
  });
});
