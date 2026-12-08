import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { afterEach, expect, it, vi } from "vitest";
import { createActor, identitySerializedTransform, parseText2DProperties } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { applyOverlayVisualStyle, deleteOverlayInheritedOpacityPrefix, overlayVisualStyle, replaceOverlayInheritedOpacity, setOverlayInheritedOpacity, setOverlayLetterTint } from "./overlay-visual-style";
import { openRenderChangeReader, RenderChange } from "./render-change-journal";
import { applyAssignMesh, applyOverlayVisualStyleCommand, applyText2DAppearCommand, createSnapshotSceneBinding, playComponentMeshName } from "./snapshot-apply";
import { createMeshForComponent } from "./scene-loader";
import { createJoystick2DMesh, joystick2DMesh } from "./joystick2d-mesh";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const handle of handles.splice(0)) { handle.scene.dispose(); handle.engine.dispose(); } });
function host() { const handle = createTestEngine(); handles.push(handle); return handle; }

it("binds distinct tints through a shared frozen native material without changing its authored color or alpha", async () => {
  const { scene } = host();
  scene.setTransformMatrix(Matrix.Identity(), Matrix.Identity());
  const material = new StandardMaterial("shared", scene);
  material.disableLighting = true;
  material.emissiveColor.set(0.8, 0.4, 0.2);
  material.alpha = 0.7;
  const first = MeshBuilder.CreatePlane("first", {}, scene), second = MeshBuilder.CreatePlane("second", {}, scene);
  first.material = second.material = material;
  applyOverlayVisualStyle(first, { opacity: 0.4, tint: [1, 0.5, 0.25, 0.5] });
  applyOverlayVisualStyle(second, { opacity: 0.8, tint: [0.25, 1, 0.5, 1] });
  for (const mesh of [first, second]) { await material.forceCompilationAsync(mesh); expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!)).toBe(true); }
  material.freeze();
  for (const mesh of [first, second, first]) {
    // A shipped Engine has uniform buffers, so the tint is written to the material's buffer for each mesh's draw.
    const write = vi.spyOn(material["_uniformBuffer"], "updateFloat4");
    material.bindForSubMesh(mesh.computeWorldMatrix(true), mesh, mesh.subMeshes[0]!);
    expect(write).toHaveBeenCalledWith("hapticOverlayTint", ...(mesh === first ? [1, 0.5, 0.25, 0.2] : [0.25, 1, 0.5, 0.8]));
    write.mockRestore();
  }
  expect(material.emissiveColor.asArray()).toEqual([0.8, 0.4, 0.2]);
  expect(material.alpha).toBe(0.7);
  expect(first.material).toBe(second.material);
});

it("updates only the target component without traversing or rebuilding nested visuals, preserving reveal alpha", () => {
  const { scene } = host();
  const binding = createSnapshotSceneBinding();
  const text2d = parseText2DProperties({ text: "[u]A[/u][img=photo]", appearModes: ["fade"], appearTransition: "linear", appearInterval: 0, appearDuration: 1 }, { rich: true });
  applyAssignMesh(scene, binding, { type: "assignMesh", slotId: 1, meshKind: "2drichtext", meshAssetGuid: null, parts: [
    { componentId: "label", meshKind: "2drichtext", text2d, ...identitySerializedTransform() },
    { componentId: "child", parentId: "label", meshKind: "2dtexture", ...identitySerializedTransform() },
  ] });
  const root = binding.meshes.get(1)!;
  const label = root.getChildMeshes().find(mesh => mesh.name === playComponentMeshName(1, "label")) as Mesh;
  const child = root.getChildMeshes().find(mesh => mesh.name === playComponentMeshName(1, "child")) as Mesh;
  const glyphs = label.getChildMeshes(true).filter(mesh => mesh !== child);
  const materials = glyphs.map(mesh => mesh.material);
  const traversal = vi.spyOn(label, "getChildMeshes");
  applyText2DAppearCommand(binding, { type: "setText2DAppear", slotId: 1, componentId: "label", progress: 0.5 });
  applyOverlayVisualStyleCommand(binding, { type: "setOverlayVisualStyle", slotId: 1, componentId: "label", style: { opacity: 0.25, tint: [0.5, 1, 0.5, 1] } });
  expect(traversal).not.toHaveBeenCalled();
  expect(binding.meshes.get(1)).toBe(root);
  expect(glyphs.map(mesh => mesh.material)).toEqual(materials);
  expect(glyphs.map(mesh => mesh.visibility)).toEqual([0.5, 0.5, 0.5]);
  expect(glyphs.map(mesh => overlayVisualStyle(mesh).opacity)).toEqual([0.25, 0.25, 0.25]);
  expect(overlayVisualStyle(child)).toEqual({ opacity: 1, tint: [1, 1, 1, 1] });
  applyOverlayVisualStyleCommand(binding, { type: "setOverlayVisualStyle", slotId: 1, componentId: "missing", style: { opacity: 0, tint: [0, 0, 0, 0] } });
  expect(overlayVisualStyle(label).opacity).toBe(0.25);
});

it("loads authored multipliers in editor visuals and fades both joystick surfaces without altering their distinct alpha", () => {
  const { scene } = host();
  const actor = createActor("image", "Image");
  const component = { id: "texture", classId: "2DTextureComponent", properties: { opacity: 0.3, tint: [0.2, 0.4, 0.8, 0.5] } };
  const image = createMeshForComponent(scene, "image", actor, component);
  expect(overlayVisualStyle(image)).toEqual({ opacity: 0.3, tint: [0.2, 0.4, 0.8, 0.5] });
  const joystick = createJoystick2DMesh(scene, "joystick", { opacity: 0.5 });
  const visual = joystick2DMesh(joystick)!;
  expect(overlayVisualStyle(joystick).opacity).toBe(0.5);
  expect(overlayVisualStyle(visual.thumb).opacity).toBe(0.5);
  expect(visual.fallbacks.background.binding.alpha).toBe(0.35);
  expect(visual.fallbacks.joystick.binding.alpha).toBe(0.85);
});

it("keeps the style object while the values asked for are the ones it holds", () => {
  const { scene } = host();
  const mesh = MeshBuilder.CreatePlane("styled", {}, scene);
  applyOverlayVisualStyle(mesh, { opacity: 0.5, tint: [1, 0.5, 0.25, 1] });
  const held = overlayVisualStyle(mesh);
  applyOverlayVisualStyle(mesh, { opacity: 0.5, tint: [1, 0.5, 0.25, 1] });
  expect(overlayVisualStyle(mesh)).toBe(held);
  applyOverlayVisualStyle(mesh, { opacity: 0.25, tint: [1, 0.5, 0.25, 1] });
  expect(overlayVisualStyle(mesh)).not.toBe(held);
  expect(overlayVisualStyle(mesh)).toEqual({ opacity: 0.25, tint: [1, 0.5, 0.25, 1] });
});

it("draws a visual with its own Opacity times the inherited multiplier its name holds, kept across own-style writes and rebuilds", () => {
  const { scene } = host();
  const panel = MeshBuilder.CreatePlane("actor-1|panel", {}, scene);
  applyOverlayVisualStyle(panel, { opacity: 0.5, tint: [1, 0.5, 0.25, 1] });
  setOverlayInheritedOpacity(scene, "actor-1|panel", 0.5);
  expect(overlayVisualStyle(panel)).toEqual({ opacity: 0.25, tint: [1, 0.5, 0.25, 1] });
  // The component's own writes (a script, a redraw from its properties) keep what it inherits; Tint is never inherited.
  applyOverlayVisualStyle(panel, { opacity: 1, tint: [0.2, 0.2, 0.2, 1] });
  expect(overlayVisualStyle(panel)).toEqual({ opacity: 0.5, tint: [0.2, 0.2, 0.2, 1] });
  // A rebuilt visual of that name finds the value when it is bound.
  panel.dispose();
  const rebuilt = MeshBuilder.CreatePlane("actor-1|panel", {}, scene);
  applyOverlayVisualStyle(rebuilt, { opacity: 0.8 });
  expect(overlayVisualStyle(rebuilt).opacity).toBeCloseTo(0.4);
  setOverlayInheritedOpacity(scene, "actor-1|panel", undefined);
  expect(overlayVisualStyle(rebuilt).opacity).toBe(0.8);
});

it("gives a control's own sub-visuals and a Rich Text letter tint their component's inherited Opacity, and writes reach only bindings beneath the name", () => {
  const { scene } = host();
  const control = MeshBuilder.CreatePlane("editorActor:a|slider", {}, scene);
  const label = MeshBuilder.CreatePlane("editorActor:a|slider:label", {}, scene);
  label.parent = control;
  applyOverlayVisualStyle(control, {});
  applyOverlayVisualStyle(label, { opacity: 0.5 });
  const letters = MeshBuilder.CreatePlane("editorActor:b|text", {}, scene);
  const glyph = MeshBuilder.CreatePlane("editorActor:b|text:glyph", {}, scene);
  glyph.parent = letters;
  applyOverlayVisualStyle(letters, { tint: [1, 1, 1, 1] });
  setOverlayLetterTint(glyph, 1, 0, 0);
  const reader = openRenderChangeReader(scene, RenderChange.Style);
  reader.drain(() => {});
  replaceOverlayInheritedOpacity(scene, new Map([["editorActor:a|slider", 0.5], ["editorActor:b|text", 1]]));
  expect(overlayVisualStyle(control).opacity).toBe(0.5);
  expect(overlayVisualStyle(label).opacity).toBe(0.25);
  const changed: string[] = [];
  reader.drain((node) => { changed.push(node.name); });
  expect(changed.sort()).toEqual(["editorActor:a|slider", "editorActor:a|slider:label"]);
  setOverlayInheritedOpacity(scene, "editorActor:b|text", 0.5);
  expect(overlayVisualStyle(glyph)).toEqual({ opacity: 0.5, tint: [1, 0, 0, 1] });
  deleteOverlayInheritedOpacityPrefix(scene, "editorActor:a|");
  expect(overlayVisualStyle(label).opacity).toBe(0.5);
  expect(overlayVisualStyle(glyph).opacity).toBe(0.5);
});
