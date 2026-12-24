import { UniversalCamera } from "@babylonjs/core/Cameras/universalCamera";
import { Material } from "@babylonjs/core/Materials/material";
import type { MaterialDefines } from "@babylonjs/core/Materials/materialDefines";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { afterEach, describe, expect, it, vi } from "vitest";
import { markMaterialsTogether } from "./material-dirty-batch";
import { createTestEngine } from "./test-support/test-engine";

const handles: ReturnType<typeof createTestEngine>[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const { scene, engine } of handles.splice(0)) {
    scene.dispose();
    engine.dispose();
  }
});

/** Drawn meshes of shared Materials, a Multi Material's parts, a pass with a Material of its own, and one never drawn. */
function fixture() {
  const handle = createTestEngine();
  handles.push(handle);
  const { scene, engine } = handle;
  scene.activeCamera = new UniversalCamera("camera", new Vector3(0, 0, -10), scene);
  const [a, b, c, unused] = ["a", "b", "c", "unused"].map((name) => new StandardMaterial(name, scene)) as [StandardMaterial, StandardMaterial, StandardMaterial, StandardMaterial];
  const box = (name: string, material: Material) => {
    const mesh = MeshBuilder.CreateBox(name, {}, scene);
    mesh.material = material;
    mesh.alwaysSelectAsActiveMesh = true;
    return mesh;
  };
  box("a1", a);
  box("a2", a);
  box("b1", b);
  const parts = new MultiMaterial("parts", scene);
  parts.subMaterials.push(a, c);
  const mixed = box("mixed", parts);
  mixed.subMeshes = [];
  new SubMesh(0, 0, 24, 0, 18, mixed);
  new SubMesh(1, 0, 24, 18, 18, mixed);
  const pass = engine.createRenderPassId("other");
  const other = box("other", b);
  other.setMaterialForRenderPass(pass, c);
  scene.render();
  const cameraPass = engine.currentRenderPassId;
  engine.currentRenderPassId = pass;
  c.isReadyForSubMesh(other, other.subMeshes[0]!);
  engine.currentRenderPassId = cameraPass;
  const hidden = MeshBuilder.CreateBox("hidden", {}, scene);
  hidden.material = b;
  hidden.setEnabled(false);
  const wrappers = () => scene.meshes.flatMap((mesh) => (mesh.subMeshes ?? []).flatMap((subMesh, part) =>
    subMesh._drawWrappers.map((wrapper, id) => ({ name: `${mesh.name}/${part}/${id}`, wrapper })))).filter(({ wrapper }) => wrapper?.defines);
  /** Makes every wrapper clean, runs `mark` and answers what it marked. */
  const marked = (mark: () => void) => {
    for (const { wrapper } of wrappers()) {
      (wrapper.defines as MaterialDefines).markAsProcessed();
      Object.assign(wrapper, { _wasPreviouslyReady: true, _wasPreviouslyUsingInstances: true, _forceRebindOnNextCall: false });
    }
    mark();
    return Object.fromEntries(wrappers().map(({ name, wrapper }) => {
      const defines = wrapper.defines as MaterialDefines;
      return [name, [defines._areTexturesDirty, defines._areLightsDirty, defines._areMiscDirty, defines.isDirty,
        wrapper._wasPreviouslyReady, wrapper._wasPreviouslyUsingInstances, wrapper._forceRebindOnNextCall]];
    }));
  };
  return { scene, a, b, c, unused, marked };
}

describe("Materials marked dirty together", () => {
  it.each([
    ["markDirty(true) on all", (f: ReturnType<typeof fixture>) => { for (const material of f.scene.materials) material.markDirty(true); }],
    ["markDirty() on one", (f: ReturnType<typeof fixture>) => f.c.markDirty()],
    ["textures of one", (f: ReturnType<typeof fixture>) => f.a.markAsDirty(Material.TextureDirtyFlag)],
    ["lights of an undrawn one", (f: ReturnType<typeof fixture>) => f.unused.markAsDirty(Material.LightDirtyFlag)],
    ["nothing while the Scene blocks marks", (f: ReturnType<typeof fixture>) => {
      f.scene.blockMaterialDirtyMechanism = true;
      f.a.markAsDirty(Material.TextureDirtyFlag);
      f.b.markDirty(true);
      f.scene.blockMaterialDirtyMechanism = false;
    }],
  ] as const)("mark what each would alone: %s", (_name, mark) => {
    const f = fixture();
    const alone = f.marked(() => mark(f));
    expect(Object.keys(alone).length).toBeGreaterThan(6);
    expect(f.marked(() => markMaterialsTogether(f.scene, () => mark(f)))).toEqual(alone);
  });

  it("find each draw's Material once however many Materials are marked, and look again afterwards", () => {
    const f = fixture();
    const resolved = vi.spyOn(SubMesh.prototype, "getMaterial");
    f.scene.markAllMaterialsAsDirty(Material.TextureDirtyFlag);
    const once = resolved.mock.calls.length;
    expect(once).toBeLessThanOrEqual(f.scene.meshes.flatMap((mesh) => mesh.subMeshes.flatMap((subMesh) => subMesh._drawWrappers.filter(Boolean))).length);
    resolved.mockClear();
    for (let index = 0; index < 20; index++) new StandardMaterial(`more${index}`, f.scene);
    f.scene.markAllMaterialsAsDirty(Material.TextureDirtyFlag);
    expect(resolved.mock.calls.length).toBe(once);
    // A mesh that takes another Material after a batch is found by the next one.
    const mesh = f.scene.getMeshByName("b1")!;
    mesh.material = f.c;
    f.scene.render();
    const alone = f.marked(() => f.c.markAsDirty(Material.TextureDirtyFlag));
    expect(Object.entries(alone).filter(([name, [textures]]) => name.startsWith("b1/") && textures)).toHaveLength(1);
    expect(f.marked(() => markMaterialsTogether(f.scene, () => f.c.markAsDirty(Material.TextureDirtyFlag)))).toEqual(alone);
  });
});
