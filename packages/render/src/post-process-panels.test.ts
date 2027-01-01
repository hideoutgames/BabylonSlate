import { Camera } from "@babylonjs/core/Cameras/camera";
import type { TargetCamera } from "@babylonjs/core/Cameras/targetCamera";
import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import type { SceneLayerPostProcessPanelPayload } from "@haptic/bridge";
import { renderTransformOf, type MaterialParameterValue, type ScenePostProcessEntry } from "@haptic/core";
import { afterEach, describe, expect, it } from "vitest";
import {
  POST_PROCESS_PANEL_CONTENT_MASK,
  POST_PROCESS_PANEL_HIDDEN_MASK,
  postProcessPanelTargetSize,
  ScenePostProcessPanels,
} from "./post-process-panels";
import { blend } from "./test-support/blended-write";
import { drawSceneAuxiliaryViews } from "./scene-auxiliary-views";
import { renderLayoutWorldMatrix, setNodeRenderTransform } from "./render-transform";

const DEFAULT_MASK = 0x0fffffff;
const engines: NullEngine[] = [];
afterEach(() => { while (engines.length) engines.pop()!.dispose(); });

type ViewLog = { slotId: number; camera: TargetCamera; objects: FrameGraphObjectList; stack: ScenePostProcessEntry[]; parameters: Array<[string, MaterialParameterValue]> };

/**
 * A 200 × 100 layer output whose orthographic camera frames x -1000..1000 and y -500..500 layer units (a tenth of an
 * output pixel each), with actor roots by slot and views that record what they are asked to draw. Positions and
 * translations below are written in steps of `STEP` layer units; scales multiply the 100-unit panel square.
 */
const STEP = 100;
function layer() {
  const engine = new NullEngine({ renderWidth: 200, renderHeight: 100, textureSize: 256, deterministicLockstep: false, lockstepMaxSteps: 1 });
  engines.push(engine);
  const scene = new Scene(engine);
  const camera = new UniversalCamera("layerCamera", new Vector3(0, 0, -10), scene);
  camera.setTarget(Vector3.Zero());
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;
  camera.orthoLeft = -10 * STEP; camera.orthoRight = 10 * STEP; camera.orthoBottom = -5 * STEP; camera.orthoTop = 5 * STEP;
  scene.activeCamera = camera;
  const roots = new Map<number, AbstractMesh>();
  const views: ViewLog[] = [];
  const draws: number[] = [];
  let drawsSucceed = true;
  /** Frames each new view takes before it can draw, as its programs compile. */
  let warmup = 0;
  const panels = new ScenePostProcessPanels(scene, {
    slotRoot: (slotId) => roots.get(slotId),
    createView: (viewCamera, objects, stack) => {
      const slotId = Number(viewCamera.name.split(":")[1]);
      const log: ViewLog = { slotId, camera: viewCamera, objects, stack, parameters: [] };
      views.push(log);
      let waits = warmup;
      return {
        render: () => { draws.push(slotId); return drawsSucceed && waits-- <= 0; },
        setParameter: (name, value) => { log.parameters.push([name, value]); },
        retire: () => Promise.resolve(),
      };
    },
  });
  /** An actor root with the panel's 100-unit square visual under it, as a scale-sized visual draws. */
  const actor = (slotId: number, position: [number, number], scale: [number, number], parent?: AbstractMesh) => {
    const root = new Mesh(`actor-${slotId}`, scene);
    root.position.set(position[0] * STEP, position[1] * STEP, 0);
    root.scaling.set(scale[0], scale[1], 1);
    if (parent) root.parent = parent;
    const visual = MeshBuilder.CreatePlane(`actor-${slotId}-visual`, { size: STEP }, scene);
    visual.parent = root;
    roots.set(slotId, root);
    return { root, visual };
  };
  const frame = (enabled = true) => {
    panels.beforeRender(camera, 200, 100, enabled);
    drawSceneAuxiliaryViews(scene, "captures", { camera, width: 200, height: 100 });
  };
  return { engine, scene, camera, panels, actor, views, draws, frame, failDraws: () => { drawsSucceed = false; }, warmViewsFor: (frames: number) => { warmup = frames; } };
}

function panel(slotId: number, contentSlotIds: number[], parentSlotId: number | null = null, parameters: Record<string, MaterialParameterValue> = {}): SceneLayerPostProcessPanelPayload {
  return { slotId, componentId: `panel-${slotId}`, materialGuid: "blur", parameters, contentSlotIds, parentSlotId };
}

describe("ScenePostProcessPanels", () => {
  it("builds nothing while the layer has no panel or post-processing is off", () => {
    const { scene, panels, actor, views, frame } = layer();
    const { visual } = actor(1, [1, 0.5], [4, 2]);
    const before = { cameras: scene.cameras.length, meshes: scene.meshes.length, textures: scene.textures.length };
    frame();
    panels.set([panel(1, [1])]);
    frame(false);
    expect(views).toEqual([]);
    expect({ cameras: scene.cameras.length, meshes: scene.meshes.length, textures: scene.textures.length }).toEqual(before);
    expect(visual.layerMask).toBe(DEFAULT_MASK);
  });

  it("draws a panel's content into one target the size of its on-screen rectangle, through the layer camera's view", () => {
    const { camera, panels, actor, views, draws, frame } = layer();
    const { root, visual } = actor(1, [1, 0.5], [4, 2]);
    const child = actor(2, [1, 0.5], [1, 1]);
    const outside = actor(3, [-6, 0], [1, 1]);
    panels.set([panel(1, [1, 2])]);
    frame();
    // Corners x -1..3 and y -0.5..1.5: pixels 90..130 and 45..65.
    expect(panels.views()).toEqual([{ slotId: 1, width: 40, height: 20, presented: true, rect: { x: 90, y: 45, width: 40, height: 20 } }]);
    expect(views).toHaveLength(1);
    const view = views[0]!;
    expect(view.stack).toEqual([{ id: "panel", materialGuid: "blur", enabled: true, parameters: {} }]);
    expect(view.camera.outputRenderTarget?.getSize()).toEqual({ width: 40, height: 20 });
    expect([view.camera.orthoLeft, view.camera.orthoRight, view.camera.orthoBottom, view.camera.orthoTop].map((v) => Number(v!.toFixed(6))))
      .toEqual([-100, 300, -50, 150]);
    expect(view.camera.getViewMatrix(true).asArray()).toEqual(camera.getViewMatrix(true).asArray());
    // Until its first drawn frame the content still draws in the layer.
    expect(draws).toEqual([1]);
    expect(visual.layerMask).toBe(DEFAULT_MASK);
    frame();
    expect(new Set(view.objects.meshes)).toEqual(new Set([root, visual, child.root, child.visual]));
    expect([root, visual, child.root, child.visual].map((mesh) => mesh.layerMask)).toEqual(Array(4).fill(POST_PROCESS_PANEL_CONTENT_MASK));
    expect(outside.visual.layerMask).toBe(DEFAULT_MASK);
    // The result covers the same pixels at the panel's depth.
    const quad = view.camera.getScene().meshes.find((mesh) => mesh.name === "postProcessPanelResult:1")!;
    expect(quad.isEnabled()).toBe(true);
    expect([quad.position.x, quad.position.y, quad.scaling.x, quad.scaling.y].map((v) => Number(v.toFixed(6)))).toEqual([100, 50, 400, 200]);
    expect(quad.isPickable).toBe(false);
    // Its image holds premultiplied colour, here half-opaque orange, over half-opaque blue in the layer's own target: the
    // orange is not weakened by its alpha again, and what shows through the two is a quarter.
    const covered = blend(quad.material!.alphaMode, [0.5, 0.25, 0, 0.5], [0, 0, 0.5, 0.5]);
    for (const [channel, value] of [0.5, 0.25, 0.25, 0.75].entries()) expect(covered[channel]).toBeCloseTo(value, 6);
  });

  it("clamps a partly off-screen panel's target and clips content of a panel wholly off screen", () => {
    const { panels, actor, views, frame } = layer();
    const { root, visual } = actor(1, [9, 0], [4, 2]);
    panels.set([panel(1, [1])]);
    frame();
    // x 7..11 clamps to 7..10: pixels 170..200.
    expect(panels.views().map((view) => [view.width, view.height])).toEqual([[30, 20]]);
    root.position.x = 30 * STEP;
    frame();
    expect(views).toHaveLength(1);
    expect(panels.views()[0]!.rect).toBeNull();
    expect(visual.layerMask).toBe(POST_PROCESS_PANEL_HIDDEN_MASK);
    root.position.x = 0;
    frame();
    frame();
    // Back on screen at another size: a new target of that size, once it has drawn.
    expect(views).toHaveLength(2);
    expect(panels.views().map((view) => [view.width, view.height])).toEqual([[40, 20]]);
  });

  it("keeps one view for a panel that only moves, and covers every pixel the panel does", () => {
    const { panels, actor, views, frame } = layer();
    // 4.33 × 2.17 units: 43.3 × 21.7 output pixels, never a whole number of them.
    const { root, visual } = actor(1, [0, 0], [4.33, 2.17]);
    panels.set([panel(1, [1])]);
    frame();
    for (let step = 0; step < 120; step++) {
      root.position.x += 3.7;
      root.position.y -= 1.3;
      frame();
      const { x, y, width, height } = panels.views()[0]!.rect!;
      expect([width, height]).toEqual([44, 22]);
      // A pixel shows the panel when its centre is inside it: the centres just outside the rectangle are not.
      const centreX = 100 + root.position.x / 10, centreY = 50 + root.position.y / 10;
      expect(x - 0.5).toBeLessThan(centreX - 21.65);
      expect(x + width + 0.5).toBeGreaterThanOrEqual(centreX + 21.65);
      expect(y - 0.5).toBeLessThan(centreY - 10.85);
      expect(y + height + 0.5).toBeGreaterThanOrEqual(centreY + 10.85);
      expect(visual.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
    }
    expect(views).toHaveLength(1);
  });

  it("keeps showing a scaling panel's last view until its replacement has drawn, holding at most the two", async () => {
    const { scene, panels, actor, views, frame, warmViewsFor } = layer();
    const { root, visual } = actor(1, [0, 0], [4, 2]);
    const held = () => [scene.cameras, scene.meshes, scene.textures]
      .map((list) => list.filter((entry) => entry.name.startsWith("postProcessPanel")).length);
    const shown = () => scene.meshes.filter((mesh) => mesh.name === "postProcessPanelResult:1" && mesh.isEnabled());
    warmViewsFor(3);
    panels.set([panel(1, [1])]);
    // It scales from its first frame on: its first view still gets to draw.
    for (let step = 0; step < 6; step++) { root.scaling.x += 0.1; frame(); }
    for (let step = 0; step < 60; step++) {
      root.scaling.x += 0.1;
      frame();
      // A replaced view goes once its renderer has retired.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(visual.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
      // Whichever view shows, its result covers the panel's rectangle of this frame.
      const rect = panels.views()[0]!.rect!;
      expect(shown().map((mesh) => Number(mesh.scaling.x.toFixed(3)))).toEqual([rect.width * 10]);
      expect(Math.max(...held())).toBeLessThanOrEqual(2);
    }
    // Four frames a view, not one: a size change does not restart the replacement that is getting ready.
    expect(views.length).toBeLessThanOrEqual(18);
    for (let step = 0; step < 10; step++) frame();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(panels.views().map((view) => view.width)).toEqual([panels.views()[0]!.rect!.width]);
    expect(held()).toEqual([1, 1, 1]);
  });

  it("releases a panel's view and its unfinished replacement together", async () => {
    const { scene, panels, actor, frame, warmViewsFor } = layer();
    const { root } = actor(1, [0, 0], [4, 2]);
    const held = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      return [scene.cameras, scene.meshes, scene.textures].map((list) => list.filter((entry) => entry.name.startsWith("postProcessPanel")).length);
    };
    const replacing = () => {
      root.position.x = 0;
      root.scaling.x = 4;
      warmViewsFor(0);
      panels.set([panel(1, [1])]);
      frame();
      frame();
      frame();
      warmViewsFor(5);
      root.scaling.x = 6;
      frame();
    };
    replacing();
    expect(await held()).toEqual([2, 2, 2]);
    // Its Material goes, post-processing goes off, the graphics context comes back.
    panels.set([{ ...panel(1, [1]), materialGuid: "glow" }]);
    expect(await held()).toEqual([0, 0, 0]);
    replacing();
    expect(await held()).toEqual([2, 2, 2]);
    frame(false);
    expect(await held()).toEqual([0, 0, 0]);
    replacing();
    panels.invalidate();
    expect(await held()).toEqual([0, 0, 0]);
    // Off screen, only the view it showed waits for its return; a size it had before needs no replacement.
    replacing();
    root.position.x = 30 * STEP;
    frame();
    expect(await held()).toEqual([1, 1, 1]);
    root.position.x = 0;
    frame();
    root.scaling.x = 4;
    frame();
    expect(await held()).toEqual([1, 1, 1]);
    panels.set([]);
    expect(await held()).toEqual([0, 0, 0]);
  });

  it("draws nested panels inner first and puts the inner result in the outer panel's content", () => {
    const { panels, actor, views, draws, frame } = layer();
    const outer = actor(1, [0, 0], [8, 6]);
    const inner = actor(2, [1, 1], [2, 2]);
    panels.set([panel(2, [2], 1), panel(1, [1], null)]);
    frame();
    frame();
    expect(draws.slice(0, 2)).toEqual([2, 1]);
    const outerView = views.find((view) => view.slotId === 1)!;
    const innerView = views.find((view) => view.slotId === 2)!;
    const innerQuad = inner.root.getScene().meshes.find((mesh) => mesh.name === "postProcessPanelResult:2")!;
    expect(outerView.objects.meshes).toContain(innerQuad);
    expect(outerView.objects.meshes).not.toContain(inner.visual);
    expect(innerView.objects.meshes).toContain(inner.visual);
    expect(innerQuad.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
    expect(outer.visual.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
  });

  it("keeps a panel whose view cannot draw a plain container", () => {
    const { panels, actor, frame, failDraws } = layer();
    const { visual } = actor(1, [0, 0], [4, 2]);
    failDraws();
    panels.set([panel(1, [1])]);
    frame();
    frame();
    expect(visual.layerMask).toBe(DEFAULT_MASK);
    expect(visual.getScene().meshes.find((mesh) => mesh.name === "postProcessPanelResult:1")?.isEnabled()).toBe(false);
  });

  it("hands live parameter writes to its pass and starts a rebuilt pass from them", () => {
    const { panels, actor, views, frame } = layer();
    const { root } = actor(1, [0, 0], [4, 2]);
    panels.set([panel(1, [1], null, { Strength: { kind: "float", value: 1 } })]);
    frame();
    expect(views[0]!.stack[0]!.parameters).toEqual({ Strength: { kind: "float", value: 1 } });
    expect(panels.setParameter(1, "panel-1", "blur", "Strength", { kind: "float", value: 3 })).toBe(true);
    expect(views[0]!.parameters).toEqual([["Strength", { kind: "float", value: 3 }]]);
    expect(panels.setParameter(1, "panel-1", "other-material", "Strength", { kind: "float", value: 5 })).toBe(false);
    expect(panels.setParameter(1, "other-component", "blur", "Strength", { kind: "float", value: 5 })).toBe(false);
    root.scaling.x = 6;
    frame();
    expect(views).toHaveLength(2);
    expect(views[1]!.stack[0]!.parameters).toEqual({ Strength: { kind: "float", value: 3 } });
    // Both the view that shows and the one replacing it take a write.
    expect(panels.setParameter(1, "panel-1", "blur", "Strength", { kind: "float", value: 4 })).toBe(true);
    expect(views.map((view) => view.parameters.at(-1))).toEqual(Array(2).fill(["Strength", { kind: "float", value: 4 }]));
  });

  it("gives every mask back and builds nothing more once its panels are gone", () => {
    const { scene, panels, actor, frame } = layer();
    const { visual } = actor(1, [0, 0], [4, 2]);
    panels.set([panel(1, [1])]);
    frame();
    frame();
    expect(visual.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
    panels.set([]);
    frame();
    expect(visual.layerMask).toBe(DEFAULT_MASK);
    expect(scene.meshes.some((mesh) => mesh.name.startsWith("postProcessPanelResult"))).toBe(false);
    expect(panels.active).toBe(false);
  });

  it("hits a panel's content only inside the panel's rectangle", () => {
    const { panels, actor, frame } = layer();
    const { visual } = actor(1, [0, 0], [4, 2]);
    panels.set([panel(1, [1])]);
    frame();
    frame();
    // Pixels 80..120 across, 40..60 up (40..60 from the top too).
    expect(panels.allowsPick(visual, 100, 50, 100)).toBe(true);
    expect(panels.allowsPick(visual, 70, 50, 100)).toBe(false);
    expect(panels.allowsPick(visual, 100, 30, 100)).toBe(false);
  });
});

describe("Post-Processing Panels under a render transform", () => {
  /** The same points, to float error (32-bit world matrices at pixel scale). */
  const near = (actual: number[], expected: number[]) => {
    expect(actual).toHaveLength(expected.length);
    expected.forEach((value, index) => expect(actual[index]).toBeCloseTo(value, 3));
  };
  /** Where a world point lands in a camera's view, as NDC x, y. */
  const ndc = (camera: TargetCamera, x: number, y: number) => {
    const point = Vector3.TransformCoordinates(new Vector3(x, y, 0), camera.getViewMatrix().multiply(camera.getProjectionMatrix()));
    return [point.x, point.y];
  };
  /** NDC of a point in the plain orthographic window of a camera at the origin looking along +Z, as the layer's is. */
  const windowNdc = (camera: TargetCamera, x: number, y: number) =>
    [(x - camera.orthoLeft!) / (camera.orthoRight! - camera.orthoLeft!) * 2 - 1, (y - camera.orthoBottom!) / (camera.orthoTop! - camera.orthoBottom!) * 2 - 1];
  const world = (mesh: AbstractMesh, x: number, y: number) => {
    const point = Vector3.TransformCoordinates(new Vector3(x, y, 0), mesh.computeWorldMatrix(true));
    return [point.x, point.y];
  };
  const laidOut = (mesh: AbstractMesh, x: number, y: number) => {
    const point = Vector3.TransformCoordinates(new Vector3(x, y, 0), renderLayoutWorldMatrix(mesh));
    return [point.x, point.y];
  };
  const resultQuad = (scene: Scene, slotId: number) => scene.meshes.find((mesh) => mesh.name === `postProcessPanelResult:${slotId}`)!;
  /** The corners of a panel's 100-unit square visual; its result quad is a unit plane, so its corners are these over `STEP`. */
  const square = [[-50, -50], [50, -50], [50, 50], [-50, 50]] as const;

  it("draws its content untransformed into its target and its result quad with the transform, once, for a translation", () => {
    const { scene, panels, actor, views, frame } = layer();
    const { root, visual } = actor(1, [1, 0.5], [4, 2]);
    setNodeRenderTransform(root, { actor: renderTransformOf({ translation: [2 * STEP, 0] }) });
    panels.set([panel(1, [1])]);
    frame();
    frame();
    // The target is the laid-out rectangle (x -1..3, y -0.5..1.5).
    expect(panels.views()).toEqual([{ slotId: 1, width: 40, height: 20, presented: true, rect: { x: 90, y: 45, width: 40, height: 20 } }]);
    const camera = views[0]!.camera;
    for (const [x, y] of square) {
      // The content draws 2 right, and the view sees it where it is laid out.
      near(world(visual, x, y), [laidOut(visual, x, y)[0]! + 2 * STEP, laidOut(visual, x, y)[1]!]);
      near(ndc(camera, ...world(visual, x, y) as [number, number]), windowNdc(camera, ...laidOut(visual, x, y) as [number, number]));
      // The processed picture is drawn moved with it.
      near(world(resultQuad(scene, 1), x / STEP, y / STEP), world(visual, x, y));
    }
    // Without it, the view and the quad are as they are without render transforms.
    setNodeRenderTransform(root, null);
    frame();
    expect(views[0]!.camera.getProjectionMatrix().asArray()).toEqual(views[0]!.camera.getProjectionMatrix(true).asArray());
    expect(resultQuad(scene, 1).getPivotMatrix().isIdentity()).toBe(true);
    near(world(resultQuad(scene, 1), 0.5, 0.5), [300, 150]);
  });

  it("turns and slants the processed picture exactly, and takes an ancestor's transform out and back the same way", () => {
    const { scene, panels, actor, views, frame } = layer();
    const holder = actor(9, [0, 0], [1, 1]);
    const { root, visual } = actor(1, [1, 0.5], [4, 2], holder.root);
    setNodeRenderTransform(holder.root, { actor: renderTransformOf({ rotation: -20 }), actorRectSources: () => [holder.visual] });
    setNodeRenderTransform(root, { actor: renderTransformOf({ rotation: 30, shear: [10, 0] }) });
    panels.set([panel(1, [1])]);
    frame();
    frame();
    expect(panels.views()[0]!.rect).toEqual({ x: 90, y: 45, width: 40, height: 20 });
    const camera = views[0]!.camera;
    for (const [x, y] of [...square, [10, 30]] as const) {
      near(ndc(camera, ...world(visual, x, y) as [number, number]), windowNdc(camera, ...laidOut(visual, x, y) as [number, number]));
      // The result's corners are the content's drawn corners: a turned, slanted quad, not an upright re-capture.
      near(world(resultQuad(scene, 1), x / STEP, y / STEP), world(visual, x, y));
    }
    expect(world(visual, 50, 50)).not.toEqual(laidOut(visual, 50, 50));
  });

  it("turns with its actor's own rotation, one above it and the Layer Camera's: its upright picture, turned, and hit as it shows", () => {
    const { scene, camera: layerCamera, panels, actor, views, frame } = layer();
    const holder = actor(9, [0, 0], [1, 1]);
    const { root, visual } = actor(1, [0, 0], [4, 2], holder.root);
    panels.set([panel(1, [1])]);
    const turned = (own: number, above: number, view: number) => {
      root.rotation.z = own; holder.root.rotation.z = above; layerCamera.rotation.z = view;
      frame(); frame();
      const camera = views[0]!.camera;
      // The target is the panel's own rectangle, not the upright box around it, and holds the whole of the content.
      expect(panels.views()).toEqual([{ slotId: 1, width: 40, height: 20, presented: true, rect: { x: 80, y: 40, width: 40, height: 20 } }]);
      for (const [x, y] of square) {
        near(ndc(camera, ...world(visual, x, y) as [number, number]), [Math.sign(x), Math.sign(y)]);
        near(world(resultQuad(scene, 1), x / STEP, y / STEP), world(visual, x, y));
      }
      // Pixels from the top left: along the panel's own length and across it.
      const angle = own + above - view, hit = (along: number, across: number) =>
        panels.allowsPick(visual, 100 + along * Math.cos(angle) - across * Math.sin(angle), 50 - along * Math.sin(angle) - across * Math.cos(angle), 100);
      expect([hit(18, 8), hit(-18, -8), hit(18, 12), hit(22, 0)]).toEqual([true, true, false, false]);
    };
    turned(Math.PI / 6, 0, 0);
    turned(0, -Math.PI / 3, 0);
    turned(Math.PI / 6, Math.PI / 12, 0);
    turned(0, 0, Math.PI / 6);
    turned(Math.PI, 0, 0);
    // Turned, and then moved by a render transform.
    root.rotation.z = Math.PI / 6;
    layerCamera.rotation.z = 0;
    holder.root.rotation.z = 0;
    setNodeRenderTransform(root, { actor: renderTransformOf({ translation: [2 * STEP, 0], rotation: 20 }) });
    frame(); frame();
    for (const [x, y] of square) near(world(resultQuad(scene, 1), x / STEP, y / STEP), world(visual, x, y));
    expect(panels.views()[0]!.rect).toEqual({ x: 80, y: 40, width: 40, height: 20 });
  });

  it("keeps an upright mirrored panel's picture upright", () => {
    const { panels, actor, views, frame } = layer();
    const { visual } = actor(1, [1, 0.5], [-4, 2]);
    panels.set([panel(1, [1])]);
    frame(); frame();
    const camera = views[0]!.camera;
    for (const [x, y] of square) near(ndc(camera, ...world(visual, x, y) as [number, number]), [-Math.sign(x), Math.sign(y)]);
    expect(camera.getProjectionMatrix().asArray()).toEqual(camera.getProjectionMatrix(true).asArray());
  });

  it("draws an inner panel's result in the outer view with only the inner panel's own transform", () => {
    const { scene, panels, actor, views, frame } = layer();
    const outer = actor(1, [0, 0], [8, 6]);
    // A flat root following its parent's, as Play's are.
    const inner = actor(2, [1, 1], [2, 2]);
    setNodeRenderTransform(outer.root, { actor: renderTransformOf({ rotation: 45 }) });
    setNodeRenderTransform(inner.root, { actor: renderTransformOf({ translation: [STEP, 0] }), inherit: outer.root });
    panels.set([panel(2, [2], 1), panel(1, [1], null)]);
    frame();
    frame();
    const outerCamera = views.find((view) => view.slotId === 1)!.camera, innerCamera = views.find((view) => view.slotId === 2)!.camera;
    const innerQuad = resultQuad(scene, 2);
    for (const [x, y] of square) {
      // The inner view takes both transforms out of its content.
      near(ndc(innerCamera, ...world(inner.visual, x, y) as [number, number]), windowNdc(innerCamera, ...laidOut(inner.visual, x, y) as [number, number]));
      // The outer view sees the inner result moved by the inner panel's own transform alone.
      const [lx, ly] = laidOut(inner.visual, x, y);
      near(ndc(outerCamera, ...world(innerQuad, x / STEP, y / STEP) as [number, number]), windowNdc(outerCamera, lx! + STEP, ly!));
    }
  });

  it("decides what is on screen from the transformed quad and keeps the laid-out rectangle for its target", () => {
    const { panels, actor, frame } = layer();
    // Laid out at x 7..11, past the right edge (x 10); drawn 4 left at x 3..7, wholly on screen.
    const { root, visual } = actor(1, [9, 0], [4, 2]);
    setNodeRenderTransform(root, { actor: renderTransformOf({ translation: [-4 * STEP, 0] }) });
    panels.set([panel(1, [1])]);
    frame();
    frame();
    expect(panels.views()[0]!.rect).toEqual({ x: 170, y: 40, width: 40, height: 20 });
    expect(visual.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
    // Laid out on screen, drawn wholly off it: nothing of it shows.
    root.position.x = 0;
    setNodeRenderTransform(root, { actor: renderTransformOf({ translation: [30 * STEP, 0] }) });
    frame();
    expect(panels.views()[0]!.rect).toBeNull();
    expect(visual.layerMask).toBe(POST_PROCESS_PANEL_HIDDEN_MASK);
    // Laid out wholly off screen, drawn on it.
    root.position.x = 30 * STEP;
    setNodeRenderTransform(root, { actor: renderTransformOf({ translation: [-30 * STEP, 0] }) });
    frame();
    expect(panels.views()[0]!.rect).toEqual({ x: 380, y: 40, width: 40, height: 20 });
    expect(visual.layerMask).toBe(POST_PROCESS_PANEL_CONTENT_MASK);
    // Hits stay on the laid-out rectangle, as every render-transformed element's do.
    expect(panels.allowsPick(visual, 400, 50, 100)).toBe(true);
    expect(panels.allowsPick(visual, 100, 50, 100)).toBe(false);
  });

  it("renders a very large laid-out rectangle at a lower resolution over the whole rectangle instead of cropping it", () => {
    const { panels, actor, views, frame } = layer();
    // Laid out 60 × 30 units (600 × 300 pixels of a 200 × 100 output), drawn at a tenth of that size, on screen.
    const { root } = actor(1, [0, 0], [60, 30]);
    setNodeRenderTransform(root, { actor: renderTransformOf({ scale: [0.1, 0.1] }) });
    panels.set([panel(1, [1])]);
    frame();
    const view = panels.views()[0]!;
    expect(view.rect).toEqual({ x: -200, y: -100, width: 600, height: 300 });
    // 180 000 pixels is 9 outputs; 4 allow 80 000: the same aspect at 2 / 3 scale, 400 × 200.
    expect([view.width, view.height]).toEqual([400, 200]);
    const camera = views[0]!.camera;
    expect(camera.outputRenderTarget?.getSize()).toEqual({ width: 400, height: 200 });
    expect([camera.orthoLeft, camera.orthoRight, camera.orthoBottom, camera.orthoTop].map((value) => Number(value!.toFixed(6)))).toEqual([-3000, 3000, -1500, 1500]);
  });
});

describe("postProcessPanelTargetSize", () => {
  it("keeps the rectangle's own pixels while it fits, and scales both sides down by one factor when it does not", () => {
    // Fits: exactly the rectangle, as without the cap.
    expect(postProcessPanelTargetSize({ x: 0, y: 0, width: 640, height: 360 }, 1280, 720, 4096)).toEqual({ width: 640, height: 360 });
    expect(postProcessPanelTargetSize({ x: -10, y: 5, width: 2560, height: 1440 }, 1280, 720, 4096)).toEqual({ width: 2560, height: 1440 });
    // Past the largest texture on a side: that side at the limit, the other by the same factor.
    expect(postProcessPanelTargetSize({ x: 0, y: 0, width: 8192, height: 1024 }, 4096, 4096, 4096)).toEqual({ width: 4096, height: 512 });
    // Past four outputs' pixels: 1600 × 900 is 1 440 000, four 320 × 180 outputs 230 400, so 0.4 of each side.
    expect(postProcessPanelTargetSize({ x: 0, y: 0, width: 1600, height: 900 }, 320, 180, 4096)).toEqual({ width: 640, height: 360 });
  });
});
