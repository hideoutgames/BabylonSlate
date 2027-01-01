import { afterEach, expect, it, vi } from "vitest";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import { createActor, createDefaultScene, identitySerializedTransform, packFoliageTransforms } from "@haptic/core";
import { installAssetBytes, normalizeModelPayload } from "@haptic/assets";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";
import { EditorSceneSync } from "./editor-scene-sync";
import { createTestEngine } from "./test-support/test-engine";
import { fragmentCanDiscard, preprocessedFragment } from "./test-support/preprocessed-glsl";
import { encodeTranslatedTetrahedronGlb, encodeTriangleGlb, encodeUvSphereGlb } from "./glb-test-fixtures";
import { createFoliageMesh, foliagePreparation, foliageSourceFingerprint, refreshFoliageMaterials } from "./foliage-mesh";
import { glbContainerLoadCount } from "./glb-anim";
import { meshFileAxes } from "./mesh-file-axes";
import { keepsDrawingOutsideView } from "./play-view-culling";
import type { ModelLodSet } from "./model-lod";
/** The levels of detail a Model's cache hands foliage, when a test replaces them (generation is the Model cache's own work). */
const lodOverride = vi.hoisted(() => ({ current: null as null | ((shared?: boolean) => Promise<ModelLodSet | null>) }));
vi.mock("./glb-anim", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./glb-anim")>();
  return {
    ...actual,
    acquireGlbContainer: (...args: Parameters<typeof actual.acquireGlbContainer>) => {
      const lease = actual.acquireGlbContainer(...args);
      const lods = lodOverride.current;
      return lods ? { ...lease, lods } : lease;
    },
  };
});
const disposers: Array<() => void> = [];
afterEach(() => { while (disposers.length) disposers.pop()!(); vi.restoreAllMocks(); lodOverride.current = null; });

it("shares model vertices while keeping stroke and cell instance buffers independent", async () => {
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const material = new StandardMaterial("leaves", scene);
  material.metadata = { boundsPadding: 2 };
  const assets = { modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]), resolveMaterial: () => material };
  const data = { groupId: "forest", batches: [{ modelGuid: "tree", materialGuid: "leaf-material", transforms: packFoliageTransforms([identitySerializedTransform(), { ...identitySerializedTransform(), position: [400, 0, 0] }, { ...identitySerializedTransform(), position: [4000, 0, 0] }]) }] };
  const a = createFoliageMesh(scene, "stroke-a", data, assets);
  const b = createFoliageMesh(scene, "stroke-b", { batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([{ ...identitySerializedTransform(), position: [1200, 0, 0] }]) }] }, assets);
  await Promise.all([foliagePreparation(a), foliagePreparation(b)]);
  const am = a.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
  const bm = b.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
  expect(am.thinInstanceCount).toBe(2);
  expect(am.material).toBe(material);
  expect(am.getVertexBuffer(VertexBuffer.PositionKind)!.getWrapperBuffer()).toBe(bm.getVertexBuffer(VertexBuffer.PositionKind)!.getWrapperBuffer());
  expect(glbContainerLoadCount(scene)).toBe(1);
  expect(am.thinInstanceGetWorldMatrices()[1]!.getTranslation().x).toBe(400);
  // The plants' matrices hold the file's own, its Import Scale among it, which Object Scale leaves out.
  expect(am.thinInstanceGetWorldMatrices()[0]!.determinant() * meshFileAxes(am).determinant()).toBeCloseTo(1, 6);
  // Read the attributes actually bound for drawing, not the separate CPU matrix cache.
  expect(Array.from(am.getVertexBuffer("world3")!.getFloatData(am.thinInstanceCount)!)).toEqual([0, 0, 0, 1, 400, 0, 0, 1]);
  expect(Array.from(bm.getVertexBuffer("world3")!.getFloatData(bm.thinInstanceCount)!)).toEqual([1200, 0, 0, 1]);
  const distantCell = a.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances && mesh !== am)!;
  expect(Array.from(distantCell.getVertexBuffer("world3")!.getFloatData(distantCell.thinInstanceCount)!)).toEqual([4000, 0, 0, 1]);
  // A cell's bounds hold its instances where they stand, and the view's cull is told it can trust them: a view that
  // does not see a cell draws none of its instances.
  for (const [cell, x] of [[am, [0, 400]], [distantCell, [4000, 4000]]] as const) {
    const box = cell.getBoundingInfo().boundingBox;
    expect(box.minimumWorld.x <= x[0] && box.maximumWorld.x >= x[1], `${box.minimumWorld.x}..${box.maximumWorld.x}`).toBe(true);
    expect(keepsDrawingOutsideView(cell)).toBe(false);
  }
  const source = am.source as Mesh;
  expect(source.isVerticesDataPresent("world0")).toBe(false);
  const paddedMaximum = am.getBoundingInfo().boundingBox.maximum.clone();
  refreshFoliageMaterials(a, { ...assets, resolveMaterial: () => null });
  expect(am.getBoundingInfo().boundingBox.maximum.x).toBeCloseTo(paddedMaximum.x - 2);
  expect(am.getBoundingInfo().boundingBox.maximum.y).toBeCloseTo(paddedMaximum.y - 2);
  a.dispose();
  expect(bm.isDisposed()).toBe(false);
  expect(bm.getVertexBuffer("world3")!.getBuffer()).not.toBeNull();
  expect(bm.getVertexBuffer(VertexBuffer.PositionKind)!.getBuffer()).not.toBeNull();
  expect(Array.from(bm.getVertexBuffer("world3")!.getFloatData(bm.thinInstanceCount)!)).toEqual([1200, 0, 0, 1]);
  expect(scene.materials).toContain(material);
});

it("draws plants with their outside in front, mirrored ones too, for a Material that culls and one that draws both sides", async () => {
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const plant = (x: number, scale: [number, number, number]) => ({ ...identitySerializedTransform(), position: [x, 0, 0] as [number, number, number], scale });
  for (const twoSided of [true, false]) {
    const lowered = lowerMaterialDocument({ ...createDefaultMaterialDocument("Leaves"), twoSided });
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const leaves = compileMaterialPlan(lowered.plan, { scene, name: `leaves-${twoSided}` });
    if (!leaves.ok) throw new Error(JSON.stringify(leaves.diagnostics));
    const root = createFoliageMesh(scene, `forest-${twoSided}`, { batches: [{ modelGuid: "tree", materialGuid: "leaves", transforms: packFoliageTransforms([plant(0, [1, 1, 1]), plant(100, [-1, 2, 1]), plant(200, [-1, -1, 1])]) }] },
      { modelBytes: new Map([["tree", encodeTranslatedTetrahedronGlb([0, 0, 0])]]), resolveMaterial: () => leaves.material });
    await foliagePreparation(root);
    const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
    const drawn = cells.map((mesh) => mesh.thinInstanceGetWorldMatrices().map((matrix) => {
      // A glTF model's outside winds counter-clockwise once a mirror has turned it, as the loader's root does; another
      // mirror turns it back. Reversed is what the GPU is told, which decides gl_FrontFacing and what is culled.
      return { mirrors: matrix.determinant() < 0, reversed: leaves.material._isReverseSide(mesh._getDrawSideOrientation(leaves.material)) };
    }));
    // The third plant's two mirrors cancel out, so it shares the first's cell.
    expect(drawn, `Two Sided ${twoSided}`).toEqual([
      [{ mirrors: true, reversed: false }, { mirrors: true, reversed: false }],
      [{ mirrors: false, reversed: true }],
    ]);
  }
});

it("does not adopt a model after its foliage component is deleted", async () => {
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const root = createFoliageMesh(scene, "deleted", { batches: [{ modelGuid: "m", transforms: packFoliageTransforms([identitySerializedTransform()]) }] }, { modelBytes: new Map([["m", encodeTriangleGlb()]]) });
  root.dispose();
  await foliagePreparation(root);
  expect(scene.meshes.some((mesh) => mesh.name.startsWith("deleted:"))).toBe(false);
});

it("waits for initial foliage and refreshes late model sources and import scale with actor visibility", async () => {
  const { scene, engine } = createTestEngine();
  const sync = new EditorSceneSync(scene);
  disposers.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
  const data = { ...createDefaultScene(), actors: [createActor("stroke", "Stroke", { visible: false, locked: true, components: [{ id: "foliage", classId: "FoliageComponent", properties: { batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([identitySerializedTransform()]) }] } }] })] };
  sync.apply(data);
  await sync.whenEditorModelsReady();
  const empty = sync.meshForComponent("stroke", "foliage")!;
  expect(empty.getChildMeshes()).toHaveLength(0);
  const modelSources = new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]);
  sync.setMeshAssets({ modelSources });
  await sync.whenEditorModelsReady();
  const root = sync.meshForComponent("stroke", "foliage")!;
  const instance = root.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
  expect(instance, JSON.stringify({ sameRoot: root === empty, meshes: scene.meshes.map((mesh) => ({ name: mesh.name, count: mesh instanceof Mesh ? mesh.thinInstanceCount : 0 })) })).toBeDefined();
  expect(instance.thinInstanceCount).toBe(1);
  expect(instance.isVisible).toBe(false);
  expect(instance.isPickable).toBe(false);
  sync.setMeshAssets({ modelSources, modelPayloads: new Map([["tree", normalizeModelPayload({ importScale: 3 })]]) });
  await sync.whenEditorModelsReady();
  const resized = sync.meshForComponent("stroke", "foliage")!.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
  expect(root.isDisposed()).toBe(true);
  const scale = new Vector3(); resized.thinInstanceGetWorldMatrices()[0]!.decompose(scale);
  expect(scale.x).toBeCloseTo(3);
  sync.apply({ ...data, actors: [{ ...data.actors[0]!, visible: true, locked: false }] });
  await sync.whenEditorModelsReady();
  expect(resized.isVisible && resized.isPickable).toBe(true);
});

it("preserves the last foliage visual and reports a replacement failure even after the load settles", async () => {
  const { scene, engine } = createTestEngine();
  const sync = new EditorSceneSync(scene);
  disposers.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  sync.setMeshAssets({ modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]) });
  sync.apply({ ...createDefaultScene(), actors: [createActor("stroke", "Stroke", { components: [{ id: "foliage", classId: "FoliageComponent", properties: { batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([identitySerializedTransform()]) }] } }] })] });
  await sync.whenEditorModelsReady();
  const previous = sync.meshForComponent("stroke", "foliage")!;
  sync.setMeshAssets({ modelSources: new Map([["tree", installAssetBytes(new Uint8Array([0, 1, 2]), "model/gltf-binary")]]) });
  await vi.waitFor(() => expect(warnings.mock.calls.some(([message]) => String(message).includes("Visual publication failed"))).toBe(true));
  await expect(sync.whenEditorModelsReady()).rejects.toThrow();
  expect(sync.meshForComponent("stroke", "foliage")).toBe(previous);
  expect(previous.isDisposed()).toBe(false);
});

it("keeps an unchanged foliage visual across applies and rebuilds it when its properties are replaced", async () => {
  const { scene, engine } = createTestEngine();
  const sync = new EditorSceneSync(scene);
  disposers.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
  sync.setMeshAssets({ modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]) });
  const properties = { batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([identitySerializedTransform()]) }] };
  const foliage = (next: typeof properties) => ({ ...createDefaultScene(), actors: [createActor("stroke", "Stroke", { components: [{ id: "foliage", classId: "FoliageComponent", properties: next }] })] });
  sync.apply(foliage(properties));
  await sync.whenEditorModelsReady();
  const first = sync.meshForComponent("stroke", "foliage")!;
  sync.apply(foliage(properties));
  await sync.whenEditorModelsReady();
  expect(sync.meshForComponent("stroke", "foliage")).toBe(first);
  sync.apply(foliage({ batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([identitySerializedTransform(), { ...identitySerializedTransform(), position: [400, 0, 0] }]) }] }));
  await sync.whenEditorModelsReady();
  const rebuilt = sync.meshForComponent("stroke", "foliage")!;
  expect(rebuilt).not.toBe(first);
  expect(rebuilt.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)?.thinInstanceCount).toBe(2);
});

/**
 * A meadow of three cells at x = 5, 50 and 100 m drawing a Standard Material, at Low quality (distances scaled by 0.75:
 * cull 60 m, fade from 45 m, shadows to 30 m), seen from `camera`. `fade` binds a cell's Material for one draw and returns
 * the fade range the draw uploads; `casts` asks a shadow caster list whether a map would draw the cell.
 */
async function meadow(editor: boolean) {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { Plane } = await import("@babylonjs/core/Maths/math.plane");
  const { RENDER_QUALITY_PROFILES } = await import("@haptic/core");
  const { updateSceneRenderingSettings } = await import("./render-settings");
  const { ShadowCasterList } = await import("./shadow-caster-list");
  const { showEveryFoliageCell } = await import("./foliage-mesh");
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  if (editor) showEveryFoliageCell(scene);
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, { quality: RENDER_QUALITY_PROFILES.low });
  const material = new StandardMaterial("grass", scene);
  const assets = { modelSources: new Map([["grass", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]), resolveMaterial: () => material };
  const root = createFoliageMesh(scene, "meadow", {
    batches: [{
      modelGuid: "grass", materialGuid: "grass-material", cullDistance: 8000, fadeRange: 2000, shadowDistance: 4000,
      transforms: packFoliageTransforms([500, 5000, 10_000].map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 0] }))),
    }],
  }, assets);
  await foliagePreparation(root);
  const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
  expect(cells).toHaveLength(3);
  const at = (x: number) => cells.find((cell) => Math.abs(cell.getBoundingInfo().boundingSphere.centerWorld.x - x) < 500)!;
  const casters = new ShadowCasterList();
  for (const cell of cells) casters.add(cell);
  disposers.push(() => casters.dispose());
  const everywhere = [new Plane(0, 1, 0, 1000)];
  const casts = (cell: Mesh) => casters.queryPlanes(everywhere).includes(cell);
  const fade = (cell: Mesh) => {
    expect(material.isReadyForSubMesh(cell, cell.subMeshes[0]!, true)).toBe(true);
    const ubo = (material as unknown as { _uniformBuffer: { updateFloat2: (name: string, x: number, y: number) => void } })._uniformBuffer;
    const ranges: number[][] = [];
    const update = ubo.updateFloat2.bind(ubo);
    const spy = vi.spyOn(ubo, "updateFloat2").mockImplementation((name: string, x: number, y: number) => {
      if (name === "hapticFoliageFade") ranges.push([x, y]);
      update(name, x, y);
    });
    material.bindForSubMesh(cell.getWorldMatrix(), cell, cell.subMeshes[0]!);
    spy.mockRestore();
    // A draw compiled without the fade binds no range (undefined).
    return ranges[0];
  };
  return { scene, camera, root, near: at(500), mid: at(5000), far: at(10_000), casts, fade };
}

it("distance-culls, shadow-culls and fades Play's foliage cells from the frame's camera, scaled by quality, without readiness", async () => {
  const { onSceneReadinessDirty } = await import("./scene-readiness-signal");
  const { scene, camera, near, mid, far, casts, fade } = await meadow(false);
  const readiness: string[] = [];
  disposers.push(onSceneReadinessDirty(scene, (reason) => readiness.push(reason)));
  scene.render();
  expect([near, mid, far].map((cell) => cell.isEnabled())).toEqual([true, true, false]);
  expect([near, mid, far].map(casts)).toEqual([true, false, false]);
  expect(fade(near)).toEqual([0, 0]);
  expect(fade(mid)).toEqual([4500, 6000]);
  // Every cell that can fade draws the fade variant, in its band or not: the camera never changes a cell's program.
  expect([near, mid].map(fragmentDiscards)).toEqual([true, true]);
  // A hidden actor stays hidden whatever its distance: culling enables and disables, never changes visibility.
  near.isVisible = false;
  camera.position.set(9500, 200, 0);
  scene.render();
  expect([near, mid, far].map((cell) => cell.isEnabled())).toEqual([false, true, true]);
  expect(near.isVisible).toBe(false);
  expect([mid, far].map(casts)).toEqual([false, true]);
  expect(fade(far)).toEqual([0, 0]);
  expect(readiness).toEqual([]);
});

it("culls and fades foliage from where it stands once its actor is placed or moved, under a camera that stands still", async () => {
  // What a user sees: distant foliage drawn whole, without its fade, until the camera moved or a setting changed.
  const { scene, root, near, mid, far, casts, fade } = await meadow(false);
  scene.render();
  // Placed 45 m further off: at Low quality the near cell stands in the fade band, past its shadows, the others past the cull.
  root.position.x = 4500;
  scene.render();
  expect([near, mid, far].map((cell) => cell.isEnabled())).toEqual([true, false, false]);
  expect([near, mid, far].map(casts)).toEqual([false, false, false]);
  expect(fade(near)).toEqual([4500, 6000]);
  // What the foliage is attached to moves it as well: back to where it was made.
  const carrier = new Mesh("carrier", scene);
  root.parent = carrier;
  carrier.position.x = -4500;
  scene.render();
  expect([near, mid, far].map((cell) => cell.isEnabled())).toEqual([true, true, false]);
  expect(casts(near)).toBe(true);
  expect(fade(near)).toEqual([0, 0]);
  // Standing still again, its cells are not considered each frame.
  scene.render();
  const bounds = vi.spyOn(near, "computeWorldMatrix");
  mid.setEnabled(false);
  scene.render();
  expect(mid.isEnabled(false)).toBe(false);
  expect(bounds).not.toHaveBeenCalledWith(true);
});

it("applies new distances to Play's existing cells in the next frame", async () => {
  const { applyFoliageDistances } = await import("./foliage-mesh");
  const { scene, root, near, mid, far, casts, fade } = await meadow(false);
  scene.render();
  applyFoliageDistances(root, {
    batches: [{
      modelGuid: "grass", materialGuid: "grass-material", cullDistance: 20_000, fadeRange: 0, shadowDistance: 10_000,
      transforms: packFoliageTransforms([500, 5000, 10_000].map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 0] }))),
    }],
  });
  scene.render();
  // Low quality: cull 150 m, no fade, shadows to 75 m.
  expect([near, mid, far].map((cell) => cell.isEnabled())).toEqual([true, true, true]);
  expect([near, mid, far].map(casts)).toEqual([true, true, false]);
  // Without a Fade Range the cells draw the Material's variant without the fade's discard, and bind no range.
  expect(fade(mid)).toBeUndefined();
  expect(fragmentDiscards(mid)).toBe(false);
});

it("applies a Foliage distance edit to the editor's foliage in place, through undo, and rebuilds for any other edit", async () => {
  const { isFoliageDistanceOnlySceneEdit } = await import("./foliage-mesh");
  const { scene, engine } = createTestEngine();
  const sync = new EditorSceneSync(scene);
  disposers.push(() => { sync.dispose(); scene.dispose(); engine.dispose(); });
  sync.setMeshAssets({ modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]) });
  const transforms = [identitySerializedTransform(), { ...identitySerializedTransform(), position: [4000, 0, 0] as [number, number, number] }];
  const model = { modelGuid: "tree", materialGuid: null, weight: 1, minScale: 1, maxScale: 1, cullDistance: 12_000, fadeRange: 1500, shadowDistance: 4500 };
  const document = (cullDistance: number, positions = transforms) => {
    const base = createDefaultScene();
    return {
      ...base,
      settings: { ...base.settings, foliageGroups: [{ id: "trees", name: "Trees", models: [{ ...model, cullDistance }] }] },
      actors: [createActor("stroke", "Stroke", { components: [{ id: "foliage", classId: "FoliageComponent", properties: {
        groupId: "trees", batches: [{ modelGuid: "tree", materialGuid: null, cullDistance, fadeRange: 1500, shadowDistance: 4500, transforms: packFoliageTransforms(positions) }],
      } }] })],
    };
  };
  const original = document(12_000);
  sync.apply(original);
  await sync.whenEditorModelsReady();
  const root = sync.meshForComponent("stroke", "foliage")!;
  const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
  expect(cells).toHaveLength(2);
  const edited = document(3000);
  expect(isFoliageDistanceOnlySceneEdit(original, edited)).toBe(true);
  sync.apply(edited);
  await sync.whenEditorModelsReady();
  expect(sync.meshForComponent("stroke", "foliage")).toBe(root);
  expect(cells.every((cell) => !cell.isDisposed())).toBe(true);
  // Undo applies the earlier document the same way.
  expect(isFoliageDistanceOnlySceneEdit(edited, original)).toBe(true);
  sync.apply(original);
  await sync.whenEditorModelsReady();
  expect(sync.meshForComponent("stroke", "foliage")).toBe(root);
  // Moving an instance, or any other group setting, is not a distance edit.
  const moved = document(12_000, [identitySerializedTransform(), { ...identitySerializedTransform(), position: [4100, 0, 0] }]);
  expect(isFoliageDistanceOnlySceneEdit(original, moved)).toBe(false);
  const reweighted = { ...original, settings: { ...original.settings, foliageGroups: [{ id: "trees", name: "Trees", models: [{ ...model, weight: 2 }] }] } };
  expect(isFoliageDistanceOnlySceneEdit(original, reweighted)).toBe(false);
  sync.apply(moved);
  await sync.whenEditorModelsReady();
  expect(sync.meshForComponent("stroke", "foliage")).not.toBe(root);
});

it("never culls or fades foliage cells in an editor view, however far its camera", async () => {
  const { scene, camera, near, mid, far, casts, fade } = await meadow(true);
  camera.position.set(-50_000, 200, 0);
  scene.render();
  for (const cell of [near, mid, far]) {
    expect(cell.isEnabled()).toBe(true);
    expect(casts(cell)).toBe(true);
    // An editor view's foliage never fades, so it draws without the fade's discard.
    expect(fade(cell)).toBeUndefined();
    expect(fragmentDiscards(cell)).toBe(false);
  }
});

it("swaps pre-built per-cell LOD geometries while sharing thin-instance matrix buffers", async () => {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { RENDER_QUALITY_PROFILES } = await import("@haptic/core");
  const { updateSceneRenderingSettings } = await import("./render-settings");
  const { attachFoliageLodSet, updateFoliageDistances } = await import("./foliage-mesh");
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  camera.getViewMatrix();
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, {
    quality: { ...RENDER_QUALITY_PROFILES.medium, geometry: { ...RENDER_QUALITY_PROFILES.medium.geometry, lodDistanceScale: 1, autoLod: true } },
  });

  const assets = { modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]) };
  const root = createFoliageMesh(scene, "grove", {
    batches: [{
      modelGuid: "tree",
      materialGuid: null,
      cullDistance: 10_000,
      fadeRange: 1000,
      shadowDistance: 5000,
      transforms: packFoliageTransforms([
        { ...identitySerializedTransform(), position: [500, 0, 0] },
        { ...identitySerializedTransform(), position: [5000, 0, 0] },
      ]),
    }],
  }, assets);
  await foliagePreparation(root);

  const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
  const near = cells.find((cell) => Math.abs(cell.getBoundingInfo().boundingSphere.centerWorld.x - 500) < 500)!;
  const mid = cells.find((cell) => Math.abs(cell.getBoundingInfo().boundingSphere.centerWorld.x - 5000) < 500)!;
  const midLod0Geometry = mid.geometry!;
  const midWorld3Wrapper = mid.getVertexBuffer("world3")!.getWrapperBuffer();
  const midPosWrapper = mid.getVertexBuffer(VertexBuffer.PositionKind)!.getWrapperBuffer();

  // Attach a synthetic 1-level ModelLodSet (simplified index buffer, same vertex pool).
  attachFoliageLodSet(scene, {
    levelsFor: () => [{
      data: {
        coverage: 0.01,
        indices: new Uint16Array([0, 1, 2]),
        subMeshes: [{ materialIndex: 0, verticesStart: 0, verticesCount: 3, indexStart: 0, indexCount: 3 }],
        triangles: 1,
      },
    }],
    indexBytes: 6,
    dispose: () => {},
  });

  // The near plant spans a third of the view and stays on LOD0; the one at 50 m, 3% of it, switches to LOD1 sharing VB + world3.
  expect(near.geometry!.id).not.toContain(":lod1");
  expect(mid.geometry).not.toBe(midLod0Geometry);
  expect(mid.geometry!.id).toContain(":lod1");
  expect(mid.thinInstanceCount).toBe(1);
  expect(mid.getVertexBuffer("world3")!.getWrapperBuffer()).toBe(midWorld3Wrapper);
  expect(mid.getVertexBuffer(VertexBuffer.PositionKind)!.getWrapperBuffer()).toBe(midPosWrapper);

  // Disabling autoLod returns every cell to LOD0 without disposing pre-built LOD1.
  updateSceneRenderingSettings(scene, {
    quality: { ...RENDER_QUALITY_PROFILES.medium, geometry: { ...RENDER_QUALITY_PROFILES.medium.geometry, lodDistanceScale: 1, autoLod: false } },
  });
  updateFoliageDistances(scene, camera, true);
  expect(mid.geometry).toBe(midLod0Geometry);
});

it("draws each cell at the level its nearest and largest plant needs by its size on screen, whatever the Cull Distance", async () => {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { RENDER_QUALITY_PROFILES } = await import("@haptic/core");
  const { setSceneGpuDebug, updateSceneRenderingSettings } = await import("./render-settings");
  const { attachFoliageLodSet, updateFoliageDistances } = await import("./foliage-mesh");
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("cam", Vector3.Zero(), scene);
  scene.activeCamera = camera;
  const quality = (lodDistanceScale: number) => updateSceneRenderingSettings(scene, {
    quality: { ...RENDER_QUALITY_PROFILES.medium, geometry: { ...RENDER_QUALITY_PROFILES.medium.geometry, lodDistanceScale, autoLod: true } },
  });
  quality(1);
  /** Two levels: below 5% and below 2.5% of the view height, a triangle of 71 units' radius at about 33 and 67 m. */
  const levels = [0.05, 0.025].map((size) => ({
    data: {
      coverage: (Math.PI / 4) * size * size, indices: new Uint16Array([0, 1, 2]), triangles: 1,
      subMeshes: [{ materialIndex: 0, verticesStart: 0, verticesCount: 3, indexStart: 0, indexCount: 3 }],
    },
  }));
  const grove = async (cullDistance: number, plants: Array<[x: number, scale: number]>) => {
    const root = createFoliageMesh(scene, "grove", {
      batches: [{
        modelGuid: "tree", materialGuid: null, cullDistance, fadeRange: 0, shadowDistance: 0,
        transforms: packFoliageTransforms(plants.map(([x, scale]) => ({ position: [x, 0, 0], rotation: [0, 0, 0, 1], scale: [scale, scale, scale] }))),
      }],
    }, { modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]) });
    await foliagePreparation(root);
    attachFoliageLodSet(scene, { levelsFor: () => levels, indexBytes: 6, dispose: () => {} });
    const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)
      .sort((a, b) => a.getBoundingInfo().boundingSphere.centerWorld.x - b.getBoundingInfo().boundingSphere.centerWorld.x);
    return () => cells.map((cell) => Number(/:lod(\d)$/.exec(cell.geometry!.id)?.[1] ?? 0));
  };
  const plants: Array<[number, number]> = [[1000, 1], [5000, 1], [10_000, 1]];
  const near = await grove(12_000, plants), endless = await grove(0, plants);
  expect(near()).toEqual([0, 1, 2]);
  expect(endless()).toEqual([0, 1, 2]);
  // Twice as large, a plant keeps each level twice as far; one of them, or a nearer one, decides for its cell.
  expect((await grove(0, [[1000, 2], [5000, 2], [10_000, 2]]))()).toEqual([0, 0, 1]);
  expect((await grove(0, [[9700, 1], [12_700, 2]]))()).toEqual([1]);

  // The camera stands: half the field of view doubles what it sees, and so does a tier twice as detailed.
  const wide = camera.fov;
  camera.fov = 2 * Math.atan(Math.tan(wide / 2) / 2);
  updateFoliageDistances(scene);
  expect(near()).toEqual([0, 0, 1]);
  camera.fov = wide;
  quality(2);
  updateFoliageDistances(scene);
  expect(near()).toEqual([0, 0, 1]);
  quality(1);

  // `gpudebug sharedlevels off`: a Model this light draws its source, and its level again once on.
  updateFoliageDistances(scene);
  setSceneGpuDebug(scene, "sharedlevels", false);
  updateFoliageDistances(scene);
  expect([near(), endless()]).toEqual([[0, 0, 0], [0, 0, 0]]);
  setSceneGpuDebug(scene, "sharedlevels", true);
  updateFoliageDistances(scene);
  expect([near(), endless()]).toEqual([[0, 1, 2], [0, 1, 2]]);

  // Around the first threshold of the plant at 5,000 units, a level holds until its size is a tenth past it.
  const levelAt = (distance: number) => {
    camera.position.x = 5000 - distance;
    camera.getViewMatrix(true);
    updateFoliageDistances(scene);
    return near()[1];
  };
  expect([3000, 3500, 3900, 3500, 3200, 2800, 3200, 3500].map(levelAt)).toEqual([0, 0, 1, 1, 1, 0, 0, 0]);
});

it("shares the levels of a light Model among many plants, and never asks for them for a few", async () => {
  const asked: Array<boolean | undefined> = [];
  lodOverride.current = async (shared) => { asked.push(shared); return null; };
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  // 528 triangles: 62 plants draw 32,736, and 63 draw 33,264.
  const assets = { modelSources: new Map([["tree", installAssetBytes(encodeUvSphereGlb(11, 24), "model/gltf-binary")]]) };
  const grove = (plants: number) => createFoliageMesh(scene, "grove", {
    batches: [{ modelGuid: "tree", transforms: packFoliageTransforms(Array.from({ length: plants }, (_, index) => ({ ...identitySerializedTransform(), position: [index * 100, 0, 0] as [number, number, number] }))) }],
  }, assets);
  await foliagePreparation(grove(62));
  expect(asked).toEqual([undefined]);
  await foliagePreparation(grove(63));
  expect(asked).toEqual([undefined, undefined, true]);
});

it("draws every cell of a primitive and of each level of detail from one index buffer, until the last cell goes", async () => {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { RENDER_QUALITY_PROFILES } = await import("@haptic/core");
  const { updateSceneRenderingSettings } = await import("./render-settings");
  const { attachFoliageLodSet } = await import("./foliage-mesh");
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("cam", new Vector3(0, 200, 0), scene);
  scene.activeCamera = camera;
  updateSceneRenderingSettings(scene, {
    quality: { ...RENDER_QUALITY_PROFILES.medium, geometry: { ...RENDER_QUALITY_PROFILES.medium.geometry, lodDistanceScale: 1, autoLod: true } },
  });
  // An indexed primitive: four vertices, four triangles.
  const assets = { modelSources: new Map([["tree", installAssetBytes(encodeTranslatedTetrahedronGlb([0, 0, 0]), "model/gltf-binary")]]) };
  // Three 32 m cells: in the two far ones a plant is too small on screen for full detail.
  const grove = () => createFoliageMesh(scene, "grove", {
    batches: [{
      modelGuid: "tree", materialGuid: null, cullDistance: 20_000, fadeRange: 0, shadowDistance: 20_000,
      transforms: packFoliageTransforms([500, 10_000, 14_000].map((x) => ({ ...identitySerializedTransform(), position: [x, 0, 0] as [number, number, number] }))),
    }],
  }, assets);
  const root = grove();
  await foliagePreparation(root);
  const cells = root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances);
  const at = (x: number) => cells.find((cell) => Math.abs(cell.getBoundingInfo().boundingSphere.centerWorld.x - x) < 500)!;
  const [near, far, farther] = [at(500), at(10_000), at(14_000)];
  const full = near.geometry!.getIndexBuffer()!;
  expect([far, farther].map((cell) => cell.geometry!.getIndexBuffer())).toEqual([full, full]);
  expect(full.references).toBe(3);
  expect(near.getIndices()).toEqual(far.getIndices());

  const indices = new Uint16Array([0, 1, 2]);
  attachFoliageLodSet(scene, {
    levelsFor: () => [{
      data: { coverage: 0.01, indices, subMeshes: [{ materialIndex: 0, verticesStart: 0, verticesCount: 3, indexStart: 0, indexCount: 3 }], triangles: 1 },
    }],
    indexBytes: 6,
    dispose: () => {},
  });
  expect([near, far, farther].map((cell) => cell.geometry!.id.endsWith(":lod1"))).toEqual([false, true, true]);
  const reduced = far.geometry!.getIndexBuffer()!;
  expect(reduced).not.toBe(full);
  expect(farther.geometry!.getIndexBuffer()).toBe(reduced);
  expect(reduced.references).toBe(2);
  // Picking reads each cell's own CPU indices.
  expect(Array.from(farther.getIndices()!)).toEqual([0, 1, 2]);

  far.dispose();
  expect(reduced.references).toBe(1);
  expect(farther.geometry!.getIndexBuffer()).toBe(reduced);
  // The farther cell's full-detail geometry still holds the full buffer, as the near cell's does.
  expect(full.references).toBe(2);
  farther.dispose();
  expect([reduced.references, full.references]).toEqual([0, 1]);

  // A restored context's buffers are new: a later foliage does not draw the lost one.
  engine.onContextRestoredObservable.notifyObservers(engine);
  const later = grove();
  await foliagePreparation(later);
  const laterCell = later.getChildMeshes().find((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances)!;
  expect(laterCell.geometry!.getIndexBuffer()).not.toBe(full);
});

/** The fragment source a mesh's first sub-mesh draws with, after Babylon's preprocessor: whether it can discard. */
function fragmentDiscards(mesh: Mesh): boolean {
  return fragmentCanDiscard(mesh.subMeshes[0]!.effect!);
}

it("compiles the foliage fade's discard only into the variant of a Material its fading meshes draw", async () => {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { CreateBox } = await import("@babylonjs/core/Meshes/Builders/boxBuilder");
  const { PBRMaterial } = await import("@babylonjs/core/Materials/PBR/pbrMaterial");
  const { setFoliageFadeRange } = await import("./foliage-fade");
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("cam", new Vector3(0, 2, -5), scene);
  camera.getViewMatrix();
  scene.activeCamera = camera;
  for (const material of [new StandardMaterial("shared-standard", scene), new PBRMaterial("shared-pbr", scene)]) {
    const wall = CreateBox(`${material.name}-wall`, { size: 1 }, scene);
    const cell = CreateBox(`${material.name}-cell`, { size: 1 }, scene);
    wall.material = material;
    cell.material = material;
    setFoliageFadeRange(cell, true);
    await vi.waitFor(() => expect(material.isReadyForSubMesh(wall, wall.subMeshes[0]!, false)).toBe(true));
    await vi.waitFor(() => expect(material.isReadyForSubMesh(cell, cell.subMeshes[0]!, false)).toBe(true));
    // The opaque wall keeps early depth testing: no discard in its program; the cell's can dither.
    expect(fragmentDiscards(wall)).toBe(false);
    expect(fragmentDiscards(cell)).toBe(true);
    expect(preprocessedFragment(cell.subMeshes[0]!.effect!)).toContain("hapticBayer4x4(gl_FragCoord.xy)");
    const wallProgram = wall.subMeshes[0]!.effect;
    const fadeProgram = cell.subMeshes[0]!.effect;
    // A frozen Material re-prepares a mesh that loses or gains the fade, and the variants come from the Effect cache.
    material.freeze();
    setFoliageFadeRange(cell, false);
    await vi.waitFor(() => expect(material.isReadyForSubMesh(cell, cell.subMeshes[0]!, false)).toBe(true));
    expect(cell.subMeshes[0]!.effect).toBe(wallProgram);
    setFoliageFadeRange(cell, true);
    await vi.waitFor(() => expect(material.isReadyForSubMesh(cell, cell.subMeshes[0]!, false)).toBe(true));
    expect(cell.subMeshes[0]!.effect).toBe(fadeProgram);
    expect(wall.subMeshes[0]!.effect).toBe(wallProgram);
  }
});

it("updates FoliageFadePlugin uniforms per fading mesh across consecutive draws sharing a frozen material", async () => {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { CreateBox } = await import("@babylonjs/core/Meshes/Builders/boxBuilder");
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const camera = new FreeCamera("cam", new Vector3(1, 2, 3), scene);
  camera.getViewMatrix();
  scene.activeCamera = camera;

  const material = new StandardMaterial("shared-foliage", scene);
  const nearMesh = CreateBox("near", { size: 1 }, scene);
  const fadeMesh = CreateBox("fade", { size: 1 }, scene);
  const wall = CreateBox("wall", { size: 1 }, scene);
  for (const mesh of [nearMesh, fadeMesh, wall]) mesh.material = material;
  // Both cells can fade; only one is in its band.
  nearMesh.metadata = { hapticFoliageFade: [0, 0] };
  fadeMesh.metadata = { hapticFoliageFade: [85, 100] };

  for (const mesh of [nearMesh, fadeMesh, wall]) expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!, false)).toBe(true);
  material.freeze();

  const ubo = (material as unknown as { _uniformBuffer: { updateFloat2: (name: string, x: number, y: number) => void } })._uniformBuffer;
  expect(ubo).toBeDefined();
  const fadeCalls: Array<[number, number]> = [];
  const origUpdateFloat2 = ubo!.updateFloat2.bind(ubo);
  vi.spyOn(ubo!, "updateFloat2").mockImplementation((name: string, x: number, y: number) => {
    if (name === "hapticFoliageFade") fadeCalls.push([x, y]);
    origUpdateFloat2(name, x, y);
  });

  // Consecutive binds on the same frozen material skip mustRebind; hardBindForSubMesh must still update each mesh,
  // and a draw compiled without the fade binds nothing.
  for (const mesh of [nearMesh, fadeMesh, wall, nearMesh]) material.bindForSubMesh(mesh.getWorldMatrix(), mesh, mesh.subMeshes[0]!);

  expect(fadeCalls).toEqual([
    [0, 0],
    [85, 100],
    [0, 0],
  ]);
});

it.each([
  { largeWorld: false, eye: [1000, 2, 3] },
  { largeWorld: true, eye: [0, 0, 0] },
])("binds the fade eye in the space of the surface's world positions (Large World Rendering $largeWorld)", async ({ largeWorld, eye }) => {
  const { FreeCamera } = await import("@babylonjs/core/Cameras/freeCamera");
  const { CreateBox } = await import("@babylonjs/core/Meshes/Builders/boxBuilder");
  const { Scene } = await import("@babylonjs/core/scene");
  const { createHeadlessEngine } = await import("./large-world");
  const engine = createHeadlessEngine();
  const scene = new Scene(engine, { useFloatingOrigin: largeWorld });
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  // Far from the origin: with the floating origin, vPositionW is relative to this eye.
  const camera = new FreeCamera("cam", new Vector3(1000, 2, 3), scene);
  camera.getViewMatrix();
  scene.activeCamera = camera;
  const material = new StandardMaterial("foliage", scene);
  const mesh = CreateBox("fade", { size: 1 }, scene);
  mesh.material = material;
  mesh.metadata = { hapticFoliageFade: [85, 100] };
  expect(material.isReadyForSubMesh(mesh, mesh.subMeshes[0]!, false)).toBe(true);
  const ubo = (material as unknown as { _uniformBuffer: { updateFloat3: (name: string, x: number, y: number, z: number) => void } })._uniformBuffer;
  const eyes: number[][] = [];
  const update = ubo.updateFloat3.bind(ubo);
  vi.spyOn(ubo, "updateFloat3").mockImplementation((name: string, x: number, y: number, z: number) => {
    if (name === "hapticFoliageCamera") eyes.push([x, y, z]);
    update(name, x, y, z);
  });
  material.bindForSubMesh(mesh.getWorldMatrix(), mesh, mesh.subMeshes[0]!);
  expect(eyes).toEqual([eye]);
});

it("never asks for the levels of detail of a Model whose Auto LOD is off, and rebuilds when the switch changes", async () => {
  const asked: string[] = [];
  lodOverride.current = async () => { asked.push("tree"); return null; };
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const properties = { batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([identitySerializedTransform()]) }] };
  const modelSources = new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]);
  const assets = (autoLod: boolean) => ({ modelSources, modelPayloads: new Map([["tree", normalizeModelPayload({ autoLod })]]) });
  await foliagePreparation(createFoliageMesh(scene, "off", properties, assets(false)));
  expect(asked).toEqual([]);
  await foliagePreparation(createFoliageMesh(scene, "on", properties, assets(true)));
  expect(asked).toEqual(["tree"]);
  expect(foliageSourceFingerprint(properties, assets(true))).not.toBe(foliageSourceFingerprint(properties, assets(false)));
});

it("reports once per Model when its levels of detail cannot attach to the foliage, which keeps full detail", async () => {
  const warnings = vi.spyOn(console, "warn").mockImplementation(() => {});
  let attaches = 0;
  lodOverride.current = async () => ({
    levelsFor: () => { attaches++; throw new Error("index buffer rejected"); },
    indexBytes: 0,
    dispose: () => {},
  });
  const { engine, scene } = createTestEngine();
  disposers.push(() => { scene.dispose(); engine.dispose(); });
  const assets = { modelSources: new Map([["tree", installAssetBytes(encodeTriangleGlb(), "model/gltf-binary")]]) };
  const strokes = ["a", "b"].map((name) => createFoliageMesh(scene, name, {
    batches: [{ modelGuid: "tree", transforms: packFoliageTransforms([identitySerializedTransform(), { ...identitySerializedTransform(), position: [40, 0, 0] }]) }],
  }, assets));
  await Promise.all(strokes.map((root) => foliagePreparation(root)));
  await vi.waitFor(() => expect(attaches).toBe(2));
  await Promise.resolve();
  const reports = warnings.mock.calls.filter(([message]) => String(message).includes("levels of detail"));
  expect(reports).toHaveLength(1);
  expect(String(reports[0]![0])).toContain("Model tree");
  expect(String(reports[0]![0])).toContain("index buffer rejected");
  const cells = strokes.flatMap((root) => root.getChildMeshes().filter((mesh): mesh is Mesh => mesh instanceof Mesh && mesh.hasThinInstances));
  expect(cells.every((cell) => !cell.geometry!.id.includes(":lod"))).toBe(true);
});

