import { afterEach, describe, expect, it, vi } from "vitest";
import { BoundingInfo } from "@babylonjs/core/Culling/boundingInfo";
import { FreeCamera } from "@babylonjs/core/Cameras/freeCamera";
import { DirectionalLight } from "@babylonjs/core/Lights/directionalLight";
import { ShadowGenerator } from "@babylonjs/core/Lights/Shadows/shadowGenerator";
import { Matrix, Vector3 } from "@babylonjs/core/Maths/math.vector";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { PBRMaterial } from "@babylonjs/core/Materials/PBR/pbrMaterial";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { createDefaultMaterialDocument, lowerMaterialDocument } from "@haptic/shader-graph";
import type { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import { SubMesh } from "@babylonjs/core/Meshes/subMesh";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { VertexBuffer } from "@babylonjs/core/Buffers/buffer";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import type { Effect } from "@babylonjs/core/Materials/effect";
import type { Material } from "@babylonjs/core/Materials/material";
import type { MaterialPluginBase } from "@babylonjs/core/Materials/materialPluginBase";
import type { UniformBuffer } from "@babylonjs/core/Materials/uniformBuffer";
import { InternalTexture, InternalTextureSource } from "@babylonjs/core/Materials/Textures/internalTexture";
import { LatticePluginMaterial } from "@babylonjs/core/Meshes/lattice.material";
import { ensureLatticeDeformerPlugin, LatticeDeformerPlugin } from "./lattice-deformer-native";
import { disposeMeshLatticeDeformer, flushSceneLatticeDeformers, markLatticeComponentRoot, refreshMeshLatticeDeformer, setMeshLatticeDeformer, type LatticeDeformerConfig } from "./lattice-deformer";
import { bindMeshLatticeDeformer, hasMeshLatticeDeformer } from "./lattice-deformer-binding";
import { compileMaterialPlan } from "./material-compiler";
import { applyMaterialBounds, setMaterialBoundsExpansion, updateDynamicMaterialBounds } from "./material-bounds";
import { PickPassMaterials } from "./gpu-pick-materials";
import { managedRenderReservations } from "./managed-render-resources";
import { onSceneReadinessDirty } from "./scene-readiness-signal";

// Pass-through: records which meshes had their lattice owner resolved, so a test can show an unchanged batch is not re-resolved.
const resolved = vi.hoisted(() => ({ meshes: [] as unknown[] }));
vi.mock("./lattice-deformer-binding", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lattice-deformer-binding")>();
  return { ...actual, meshLatticeBinding: (mesh?: AbstractMesh) => { resolved.meshes.push(mesh); return actual.meshLatticeBinding(mesh); } };
});

const cleanups: (() => void)[] = [];
const cagePlugin = (material: Material | null) => material?.pluginManager?.getPlugin("HapticLattice") ?? null;
afterEach(() => { for (const cleanup of cleanups.splice(0)) cleanup(); vi.restoreAllMocks(); });
function fixture() {
  const engine = new NullEngine(), scene = new Scene(engine);
  engine.getCaps().textureFloat = true; engine.getCaps().maxVertexTextureImageUnits = 16;
  vi.spyOn(engine, "webGLVersion", "get").mockReturnValue(2);
  // NullEngine has no 3D GPU texture backend. Keep the real stock lattice and
  // plugin, replacing only the device allocation/upload boundary.
  vi.spyOn(engine, "createRawTexture3D").mockImplementation((_data, width, height, depth) => {
    const texture = new InternalTexture(engine, InternalTextureSource.Raw3D);
    texture.width = width; texture.height = height; texture.depth = depth;
    texture.isReady = true; return texture;
  });
  vi.spyOn(engine, "updateRawTexture3D").mockImplementation(() => {});
  const root = new Mesh("component", scene), mesh = MeshBuilder.CreateBox("part", { size: 2 }, scene);
  mesh.parent = root; mesh.material = new StandardMaterial("surface", scene);
  cleanups.push(() => { scene.dispose(); engine.dispose(); });
  return { engine, scene, root, mesh };
}
function cage(offset = 2): LatticeDeformerConfig {
  return { enabled: true, resolution: [2, 2, 2], strength: 1, offsets: Array.from({ length: 24 }, (_, i) => i % 3 === 0 ? offset : 0), fitToMesh: true, boundsMin: [-1, -1, -1], boundsMax: [1, 1, 1] };
}

describe("component lattice resource ownership", () => {
  it("keeps imported geometry shared, uploads only changed controls, and releases reservations", () => {
    const { engine, root, mesh } = fixture();
    const shared = mesh.clone("other")!; shared.parent = null;
    const positions = [...mesh.getVerticesData(VertexBuffer.PositionKind)!];
    const upload = vi.spyOn(LatticePluginMaterial.prototype, "refreshData");
    setMeshLatticeDeformer(root, cage());
    const calls = upload.mock.calls.length;
    expect(managedRenderReservations(engine).resourceBytes).toBe(128);
    expect(mesh.geometry).toBe(shared.geometry);
    expect([...mesh.getVerticesData(VertexBuffer.PositionKind)!]).toEqual(positions);
    expect(hasMeshLatticeDeformer(mesh)).toBe(true);
    expect(hasMeshLatticeDeformer(shared)).toBe(false);
    setMeshLatticeDeformer(root, cage()); refreshMeshLatticeDeformer(root);
    expect(upload).toHaveBeenCalledTimes(calls);
    setMeshLatticeDeformer(root, cage(3));
    expect(upload).toHaveBeenCalledTimes(calls + 1);
    expect(engine.createRawTexture3D).toHaveBeenCalledTimes(1);
    expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBe(4);
    disposeMeshLatticeDeformer(root);
    expect(mesh.getBoundingInfo().boundingBox.maximum.x).toBe(1);
    expect(managedRenderReservations(engine).resourceBytes).toBe(0);
  });

  it("uses one component-local cage for model parts and late parentless LODs, excluding attached components", () => {
    const { root, mesh, scene } = fixture();
    root.position.x = 10;
    const attached = MeshBuilder.CreateBox("attachedComponent", { size: 2 }, scene);
    attached.parent = root; attached.position.x = 100; markLatticeComponentRoot(attached);
    setMeshLatticeDeformer(root, cage());
    const lod = MeshBuilder.CreateBox("lod", { size: 1 }, scene); lod.material = mesh.material; mesh.addLODLevel(10, lod);
    refreshMeshLatticeDeformer(root);
    expect(hasMeshLatticeDeformer(lod)).toBe(true);
    expect(hasMeshLatticeDeformer(attached)).toBe(false);
    const matrices = new Map<string, Matrix>(), vectors = new Map<string, number[]>();
    const effect = { setFloat: vi.fn(), setTexture: vi.fn(), setMatrix: (name: string, matrix: Matrix) => matrices.set(name, matrix.clone()), setVector3: (name: string, value: Vector3) => vectors.set(name, value.asArray()), setFloat3: (name: string, ...value: number[]) => vectors.set(name, value) } as unknown as Effect;
    bindMeshLatticeDeformer(effect, lod);
    expect(vectors.get("lattice_min")).toEqual([-1, -1, -1]);
    expect(vectors.get("lattice_max")).toEqual([1, 1, 1]);
    expect(Vector3.TransformCoordinates(new Vector3(10, 0, 0), matrices.get("hapticWorldToLattice")!).asArray()).toEqual([0, 0, 0]);
    bindMeshLatticeDeformer(effect, attached);
    expect(effect.setFloat).toHaveBeenLastCalledWith("hapticLatticeEnabled", 0);
  });

  it("binds the cage on native draws compiled with it and leaves ordinary draws of the same material alone", () => {
    const { engine, root, mesh, scene } = fixture();
    const plain = MeshBuilder.CreateBox("plain", { size: 2 }, scene);
    plain.material = mesh.material;
    setMeshLatticeDeformer(root, cage());
    const plugin = mesh.material!.pluginManager!.getPlugin<MaterialPluginBase>("HapticLattice")!;
    const bound = (target: Mesh) => {
      const subMesh = target.subMeshes[0]!, floats = new Map<string, number>();
      mesh.material!.isReadyForSubMesh(target, subMesh);
      const buffer = { updateFloat: (name: string, value: number) => floats.set(name, value), updateMatrix: () => {}, updateVector3: () => {}, updateFloat3: () => {}, setTexture: () => {} };
      plugin.hardBindForSubMesh(buffer as unknown as UniformBuffer, scene, engine, subMesh);
      return floats;
    };
    expect(bound(mesh).get("hapticLatticeEnabled")).toBe(1);
    expect(bound(plain).has("hapticLatticeEnabled")).toBe(false);
  });

  it("attaches the cage plugin only to the materials an active cage draws, even after every Engine was disposed", () => {
    // Babylon drops its global plugin factories here, and none is registered for this plugin: a
    // plain material carries no lattice code, sampler or uniform until a cage needs it.
    new NullEngine().dispose();
    const { root, mesh, scene } = fixture();
    const bystander = new PBRMaterial("bystander", scene);
    expect(cagePlugin(mesh.material)).toBeNull();
    expect(cagePlugin(bystander)).toBeNull();
    setMeshLatticeDeformer(root, cage());
    expect(cagePlugin(mesh.material)).toBeInstanceOf(LatticeDeformerPlugin);
    expect(cagePlugin(bystander)).toBeNull();
  });

  it("recompiles a material that already drew when the cage first attaches its plugin", () => {
    const { root, mesh } = fixture();
    const material = mesh.material!, subMesh = mesh.subMeshes[0]!;
    material.isReadyForSubMesh(mesh, subMesh);
    expect(subMesh.materialDefines?.toString()).not.toContain("HAPTIC_LATTICE");
    setMeshLatticeDeformer(root, cage());
    material.isReadyForSubMesh(mesh, subMesh);
    expect(subMesh.materialDefines?.toString()).toContain("#define HAPTIC_LATTICE");
  });

  it("gives a clone of a cage-drawn material its own plugin when the clone is assigned", () => {
    const { root, mesh, scene } = fixture();
    setMeshLatticeDeformer(root, cage());
    const clone = (mesh.material as StandardMaterial).clone("clone");
    mesh.material = clone;
    flushSceneLatticeDeformers(scene);
    expect(cagePlugin(clone)).toBeInstanceOf(LatticeDeformerPlugin);
  });

  it("allocates nothing for an identity cage and rolls back an unsupported device assignment", () => {
    const { engine, root, mesh, scene } = fixture();
    setMeshLatticeDeformer(root, cage(0));
    expect(managedRenderReservations(engine).resourceBytes).toBe(0);
    expect(hasMeshLatticeDeformer(mesh)).toBe(false);
    disposeMeshLatticeDeformer(root);
    const nested = new Mesh("unsupported", scene); nested.parent = root;
    engine.getCaps().textureFloat = false;
    expect(() => setMeshLatticeDeformer(root, cage())).toThrow("vertex float-texture sampling");
    expect(hasMeshLatticeDeformer(mesh)).toBe(false);
    expect(managedRenderReservations(engine).reservedBytes).toBe(0);
  });

  it("unbinds a cage when its root is disposed, so unrelated meshes skip the cage lookup again", () => {
    const { root, mesh, scene } = fixture();
    const holder = new Mesh("holder", scene), bystander = new Mesh("bystander", scene);
    bystander.parent = holder;
    const parentReads = vi.spyOn(bystander, "parent", "get");
    setMeshLatticeDeformer(root, cage());
    expect(hasMeshLatticeDeformer(mesh)).toBe(true);
    expect(hasMeshLatticeDeformer(bystander)).toBe(false);
    expect(parentReads).toHaveBeenCalled();
    root.dispose();
    parentReads.mockClear();
    expect(hasMeshLatticeDeformer(bystander)).toBe(false);
    expect(parentReads).not.toHaveBeenCalled();
  });

  it("keeps component-owned regular instances batched while rejecting cages that could bleed into another component", () => {
    const { engine, root, mesh, scene } = fixture();
    const instance = mesh.createInstance("sameComponent"); instance.parent = root; instance.position.x = 2;
    setMeshLatticeDeformer(root, cage());
    expect(hasMeshLatticeDeformer(instance)).toBe(true);
    expect(instance.sourceMesh).toBe(mesh);
    expect(managedRenderReservations(engine).resourceBytes).toBe(128);
    const otherRoot = new Mesh("otherComponent", scene); markLatticeComponentRoot(otherRoot);
    const foreign = mesh.createInstance("foreignComponent"); foreign.parent = otherRoot;
    expect(() => refreshMeshLatticeDeformer(root)).toThrow("different components");
    expect(hasMeshLatticeDeformer(foreign)).toBe(false);
    foreign.dispose(); refreshMeshLatticeDeformer(root);
    expect(managedRenderReservations(engine).resourceBytes).toBe(128);
  });

  it("refreshes material and submaterial shadow ownership and readiness without uploading unchanged controls", () => {
    const { root, mesh, scene } = fixture();
    const original = mesh.material!;
    const dirty = vi.fn(), unsubscribe = onSceneReadinessDirty(scene, dirty); cleanups.push(unsubscribe);
    setMeshLatticeDeformer(root, cage());
    expect(original.shadowDepthWrapper).not.toBeNull();
    const upload = vi.spyOn(LatticePluginMaterial.prototype, "refreshData");
    const replacement = new StandardMaterial("replacement", scene);
    const slots = new MultiMaterial("slots", scene); slots.subMaterials = [replacement]; mesh.material = slots;
    flushSceneLatticeDeformers(scene);
    expect(cagePlugin(replacement)).toBeInstanceOf(LatticeDeformerPlugin);
    expect(original.shadowDepthWrapper).toBeNull();
    expect(replacement.shadowDepthWrapper).not.toBeNull();
    slots.subMaterials[0] = original;
    flushSceneLatticeDeformers(scene);
    expect(replacement.shadowDepthWrapper).toBeNull();
    expect(original.shadowDepthWrapper).not.toBeNull();
    expect(upload).not.toHaveBeenCalled();
    expect(dirty).toHaveBeenCalledTimes(3);
    disposeMeshLatticeDeformer(root);
    expect(original.shadowDepthWrapper).toBeNull();
  });
});

describe("repeat flushes", () => {
  it("re-read part transforms once per frame pass, while a moved root or the next render still updates the bounds", () => {
    const { root, mesh, scene } = fixture();
    setMeshLatticeDeformer(root, cage());
    const compute = vi.spyOn(mesh, "computeWorldMatrix"), invert = vi.spyOn(Matrix.prototype, "invertToRef");
    flushSceneLatticeDeformers(scene); flushSceneLatticeDeformers(scene);
    expect(compute).not.toHaveBeenCalled();
    expect(invert).not.toHaveBeenCalled();
    root.position.x = 3; root.computeWorldMatrix(true);
    flushSceneLatticeDeformers(scene);
    expect(compute).toHaveBeenCalled();
    compute.mockClear();
    scene.incrementRenderId();
    flushSceneLatticeDeformers(scene);
    expect(compute).toHaveBeenCalledTimes(1);
  });

  it("still carry an animated part's cage bounds to the next frame", () => {
    const { root, mesh, scene } = fixture();
    setMeshLatticeDeformer(root, cage());
    const before = mesh.getBoundingInfo().boundingBox.minimum.x;
    mesh.position.x = 5;
    scene.incrementRenderId();
    flushSceneLatticeDeformers(scene);
    expect(mesh.getBoundingInfo().boundingBox.minimum.x).toBeLessThan(before);
  });
});

describe("regular-instance ownership between flushes", () => {
  function batch() {
    const context = fixture();
    const instance = context.mesh.createInstance("owned"); instance.parent = context.root;
    setMeshLatticeDeformer(context.root, cage());
    const other = new Mesh("otherComponent", context.scene); markLatticeComponentRoot(other);
    return { ...context, instance, other };
  }
  const rejected = "different components";

  it("rejects a foreign instance created after the batch was accepted, and accepts the batch once it is gone", () => {
    const { mesh, scene, other } = batch();
    flushSceneLatticeDeformers(scene);
    const foreign = mesh.createInstance("foreign"); foreign.parent = other;
    expect(() => flushSceneLatticeDeformers(scene)).toThrow(rejected);
    expect(() => flushSceneLatticeDeformers(scene)).toThrow(rejected);
    foreign.dispose();
    expect(() => flushSceneLatticeDeformers(scene)).not.toThrow();
  });

  it("rejects an accepted instance re-parented into another component, directly or through an ancestor", () => {
    const { root, scene, instance, other } = batch();
    flushSceneLatticeDeformers(scene);
    instance.parent = other;
    expect(() => flushSceneLatticeDeformers(scene)).toThrow(rejected);
    instance.parent = root;
    expect(() => flushSceneLatticeDeformers(scene)).not.toThrow();
    const group = new TransformNode("group", scene); group.parent = root; instance.parent = group;
    expect(() => flushSceneLatticeDeformers(scene)).not.toThrow();
    group.parent = other;
    expect(() => flushSceneLatticeDeformers(scene)).toThrow(rejected);
  });

  it("rejects a foreign instance that replaced an owned one, though the batch size did not change", () => {
    const { mesh, scene, instance, other } = batch();
    flushSceneLatticeDeformers(scene);
    instance.dispose();
    const foreign = mesh.createInstance("foreign"); foreign.parent = other;
    expect(() => flushSceneLatticeDeformers(scene)).toThrow(rejected);
  });

  it("rejects an owned instance once its ancestor becomes the root of another component", () => {
    const { root, scene, instance } = batch();
    const group = new Mesh("group", scene); group.parent = root; instance.parent = group;
    flushSceneLatticeDeformers(scene);
    markLatticeComponentRoot(group);
    expect(() => flushSceneLatticeDeformers(scene)).toThrow(rejected);
  });

  it("does not resolve the owner of an unchanged batch again, but does once an instance moves", () => {
    const { root, scene, instance } = batch();
    flushSceneLatticeDeformers(scene);
    resolved.meshes.length = 0;
    flushSceneLatticeDeformers(scene); flushSceneLatticeDeformers(scene);
    expect(resolved.meshes).not.toContain(instance);
    const group = new TransformNode("group", scene); group.parent = root; instance.parent = group;
    flushSceneLatticeDeformers(scene);
    expect(resolved.meshes).toContain(instance);
  });
});

describe("the winding of a mesh under a cage that mirrors", () => {
  /** A cage 2 wide about the origin whose controls stand at `xs` along X, from one end to the other, by its Strength. */
  const across = (xs: readonly number[], strength = 1): LatticeDeformerConfig => {
    const rest = (index: number) => -1 + 2 * index / (xs.length - 1);
    return { ...cage(), strength, resolution: [xs.length as 2 | 3, 2, 2], fitToMesh: false,
      offsets: [0, 1, 2, 3].flatMap(() => xs.flatMap((x, index) => [x - rest(index), 0, 0])) };
  };
  const MIRRORED = across([1, -1]);
  /** Whether a draw of `mesh` with its Material turns the winding round, as Babylon decides it for every pass of `Mesh.render`. */
  const turned = (mesh: Mesh, effective: AbstractMesh = mesh) => {
    const draws = mesh as unknown as { _getDrawSideOrientation(material: Material, effective: AbstractMesh): number };
    return draws._getDrawSideOrientation(mesh.material!, effective) !== mesh.material!._getEffectiveOrientation(mesh);
  };
  const enabled = (mesh: AbstractMesh) => {
    const values = new Map<string, number>();
    const effect = { setFloat: (name: string, value: number) => values.set(name, value), setTexture: () => {}, setMatrix: () => {}, setVector3: () => {}, setFloat3: () => {} } as unknown as Effect;
    bindMeshLatticeDeformer(effect, mesh);
    return values.get("hapticLatticeEnabled");
  };

  it("turns only while the whole cage mirrors, and the shader is told", () => {
    const { root, mesh } = fixture();
    const steps: [string, () => void, boolean, number][] = [
      ["mirrors", () => setMeshLatticeDeformer(root, MIRRORED), true, 2],
      ["Strength short of mirroring", () => setMeshLatticeDeformer(root, across([1, -1], 0.4)), false, 1],
      ["Strength past it", () => setMeshLatticeDeformer(root, across([1, -1], 0.6)), true, 2],
      ["one half of it folds over the other", () => setMeshLatticeDeformer(root, across([1, -1, 1])), false, 1],
      ["both halves mirror", () => setMeshLatticeDeformer(root, across([1, 0.5, -1])), true, 2],
      ["the mesh mirrors too", () => { mesh.scaling.x = -1; mesh.computeWorldMatrix(true); }, false, 2],
      ["the mesh mirrors alone", () => setMeshLatticeDeformer(root, across([-0.5, 0.5])), true, 1],
      ["neither mirrors", () => { mesh.scaling.x = 1; mesh.computeWorldMatrix(true); }, false, 1],
      ["mirrors again", () => setMeshLatticeDeformer(root, MIRRORED), true, 2],
      ["the cage is off", () => setMeshLatticeDeformer(root, { ...MIRRORED, enabled: false }), false, 0],
      ["on again", () => setMeshLatticeDeformer(root, MIRRORED), true, 2],
      ["removed", () => disposeMeshLatticeDeformer(root), false, 0],
    ];
    for (const [name, change, winding, state] of steps) {
      change();
      expect(turned(mesh), name).toBe(winding);
      expect(enabled(mesh), name).toBe(state);
    }
  });

  it("turns each level of detail and instance once, and leaves them as they were when they leave the cage", () => {
    const { root, mesh, scene } = fixture();
    const lod = MeshBuilder.CreateBox("lod", { size: 1 }, scene); lod.material = mesh.material; mesh.addLODLevel(10, lod);
    const instance = mesh.createInstance("instance"); instance.parent = root;
    const guest = MeshBuilder.CreateBox("guest", { size: 1 }, scene); guest.material = mesh.material; guest.parent = root;
    setMeshLatticeDeformer(root, MIRRORED);
    expect([turned(mesh), turned(lod), turned(mesh, instance), turned(guest)]).toEqual([true, true, true, true]);
    expect([enabled(lod), enabled(instance)]).toEqual([2, 2]);
    // Out of the component, it draws as it is at once: nothing tells the cage before its next refresh.
    guest.parent = null;
    expect([turned(guest), enabled(guest)]).toEqual([false, 0]);
    refreshMeshLatticeDeformer(root);
    expect([turned(mesh), turned(guest)]).toEqual([true, false]);
    root.dispose(true);
    expect([turned(mesh), turned(lod), turned(mesh, instance)]).toEqual([false, false, false]);
  });

  describe("follows a part to where it stands at once", () => {
    /** A part turned under a group of the component, and an empty group beside the component. */
    function grouped() {
      const context = fixture(), { root, mesh, scene } = context;
      const group = new TransformNode("group", scene), other = new TransformNode("other", scene);
      group.parent = root; mesh.parent = group;
      setMeshLatticeDeformer(root, MIRRORED);
      const settle = () => { scene.incrementRenderId(); flushSceneLatticeDeformers(scene); };
      const answer = () => [turned(mesh), enabled(mesh)];
      settle();
      expect(answer()).toEqual(IN);
      return { ...context, group, other, settle, answer };
    }
    const IN = [true, 2], OUT = [false, 0];

    type Grouped = ReturnType<typeof grouped>;
    const steps: [string, ...[(context: Grouped) => void, unknown[]][]][] = [
      ["moved under a new group inside, which then leaves", [({ other, root }) => { other.parent = root; }, IN],
        [({ mesh, other }) => { mesh.parent = other; }, IN], [({ other }) => { other.parent = null; }, OUT], [({ other, group }) => { other.parent = group; }, IN]],
      ["moved out under a new group, which then enters", [({ mesh, other }) => { mesh.parent = other; }, OUT],
        [({ other, root }) => { other.parent = root; }, IN], [({ other }) => { other.parent = null; }, OUT]],
      ["in a group that leaves and returns", [({ group }) => { group.parent = null; }, OUT], [({ group, root }) => { group.parent = root; }, IN]],
      ["in a group whose own new group leaves and returns", [({ group, other }) => { group.parent = other; }, OUT],
        [({ other, root }) => { other.parent = root; }, IN], [({ other }) => { other.parent = null; }, OUT]],
    ];
    it.each(steps.flatMap(([name, ...moves]) => [false, true].map((frames) => [name, frames ? "drawn after each move" : "at once", frames, moves] as const)))("%s, %s", (_name, _when, frames, moves) => {
      const context = grouped();
      for (const [index, [move, expected]] of moves.entries()) {
        move(context);
        expect(context.answer(), `move ${index + 1}`).toEqual(expected);
        if (!frames) continue;
        context.settle();
        expect(context.answer(), `move ${index + 1}, a frame later`).toEqual(expected);
      }
    });

    it.each(["a Material swap", "a cage edit"])("in a group that was out for a frame and returns, or leaves, together with %s", (kind) => {
      const { root, mesh, scene, group, settle, answer } = grouped();
      let edits = 0;
      const edit = () => {
        if (kind === "a cage edit") setMeshLatticeDeformer(root, { ...MIRRORED, strength: ++edits % 2 ? 0.9 : 1 });
        else mesh.material = new StandardMaterial(`swap${++edits}`, scene);
      };
      for (let round = 0; round < 2; round++) {
        group.parent = null; settle();
        expect(answer(), "out for a frame").toEqual(OUT);
        group.parent = root; edit(); settle();
        expect(answer(), "back with the edit").toEqual(IN);
        settle();
        expect(answer(), "a frame later").toEqual(IN);
        group.parent = null; edit(); settle();
        expect(answer(), "out with the edit").toEqual(OUT);
        // The cage was judged without the part since, so it has to be told of it, as of any new one.
        group.parent = root; refreshMeshLatticeDeformer(root); settle();
        expect(answer(), "back and told of").toEqual(IN);
      }
    });
  });

  it("keeps one shared answer on every mesh a cage once turned: taking it off again would slow every read of the mesh", () => {
    const { root, mesh, scene } = fixture();
    const other = MeshBuilder.CreateBox("other", { size: 1 }, scene); other.material = mesh.material; other.parent = root;
    const own = (part: Mesh) => Object.getOwnPropertyDescriptor(part, "_getWorldMatrixDeterminant")?.value as unknown;
    setMeshLatticeDeformer(root, MIRRORED);
    const answer = own(mesh);
    expect(answer).toBeTypeOf("function");
    expect(own(other)).toBe(answer);
    disposeMeshLatticeDeformer(root);
    expect([own(mesh), turned(mesh)]).toEqual([answer, false]);
    setMeshLatticeDeformer(root, MIRRORED);
    expect([own(mesh), turned(mesh)]).toEqual([answer, true]);
  });

  it("turns a mesh while the centre of its bounds lies in the cage, whatever came before", () => {
    const { root, mesh, scene } = fixture();
    const beside = MeshBuilder.CreateBox("beside", { size: 1 }, scene);
    beside.material = mesh.material; beside.parent = root;
    const answer = () => [turned(beside), enabled(beside)];
    const settle = () => { scene.incrementRenderId(); flushSceneLatticeDeformers(scene); };
    // Half a unit to each side of its centre, in a cage that ends at 1: wholly in, half out, and wholly out.
    const poses = [[0, true], [0.5, true], [0.8, true], [0.99, true], [1.01, false], [1.2, false], [3, false]] as const;
    setMeshLatticeDeformer(root, MIRRORED);
    for (const [x, winding] of poses) {
      const expected = [winding, winding ? 2 : 1];
      for (const from of [0, 3]) {
        beside.position.x = from; settle();
        beside.position.x = x; settle();
        expect(answer(), `at ${x}, from ${from}`).toEqual(expected);
      }
      // Another box and back, and another owner, judge the same pose alike.
      setMeshLatticeDeformer(root, { ...MIRRORED, boundsMin: [-1.6, -1, -1], boundsMax: [1.6, 1, 1] });
      expect(answer(), `at ${x}, in a wide box`).toEqual([x < 1.6, x < 1.6 ? 2 : 1]);
      setMeshLatticeDeformer(root, MIRRORED);
      expect(answer(), `at ${x}, after a wide box`).toEqual(expected);
      disposeMeshLatticeDeformer(root);
      setMeshLatticeDeformer(root, MIRRORED);
      expect(answer(), `at ${x}, by a new owner`).toEqual(expected);
      // Off while it moves away and back.
      setMeshLatticeDeformer(root, { ...MIRRORED, enabled: false });
      beside.position.x = 3; settle();
      beside.position.x = x;
      setMeshLatticeDeformer(root, MIRRORED);
      expect(answer(), `at ${x}, after a spell off`).toEqual(expected);
    }
  });

  it("keeps a part turned as it turns in place in a cage fit to it, whose corners it sweeps out of, while Strength changes too", () => {
    const { root, mesh, scene } = fixture();
    mesh.setEnabled(false);
    mesh.parent = null;
    const bar = MeshBuilder.CreateBox("bar", { width: 2, height: 0.5, depth: 0.5 }, scene);
    bar.material = mesh.material; bar.parent = root;
    // Mirrored along X whole: the ends of a cage 2 wide change places.
    const mirror = (strength: number): LatticeDeformerConfig => ({ ...MIRRORED, fitToMesh: true, strength });
    setMeshLatticeDeformer(root, mirror(1));
    for (let step = 0; step <= 24; step++) {
      bar.rotation.z = step * Math.PI / 12;
      scene.incrementRenderId(); flushSceneLatticeDeformers(scene);
      expect(turned(bar), `${step * 15} degrees`).toBe(true);
      setMeshLatticeDeformer(root, mirror(step % 2 ? 1 : 0.9));
      expect(turned(bar), `${step * 15} degrees, another Strength`).toBe(true);
    }
  });

  it("keeps the winding another component's cage turned when a part becomes that component's", () => {
    const { root, mesh } = fixture();
    setMeshLatticeDeformer(root, MIRRORED);
    setMeshLatticeDeformer(mesh, MIRRORED);
    refreshMeshLatticeDeformer(root);
    expect(turned(mesh)).toBe(true);
    disposeMeshLatticeDeformer(mesh);
    expect(turned(mesh)).toBe(false);
  });

  it("keeps the winding of a part moved to another component whose cage mirrors, though the first cage still lists it, and back", () => {
    const { root, mesh, scene } = fixture();
    const other = new Mesh("other", scene), rest = MeshBuilder.CreateBox("rest", { size: 1 }, scene);
    rest.material = mesh.material; rest.parent = other;
    setMeshLatticeDeformer(root, MIRRORED); setMeshLatticeDeformer(other, MIRRORED);
    const settle = () => { scene.incrementRenderId(); flushSceneLatticeDeformers(scene); return [turned(mesh), enabled(mesh)]; };
    expect(settle()).toEqual([true, 2]);
    for (const [to, name] of [[other, "in the second"], [root, "back in the first"], [other, "in the second again"]] as const) {
      // The same pose in the world; only the component it joins is told.
      mesh.parent = to; refreshMeshLatticeDeformer(to);
      expect([settle(), settle()], name).toEqual([[true, 2], [true, 2]]);
    }
    // An edit has the first cage judge all its parts.
    setMeshLatticeDeformer(root, { ...MIRRORED, strength: 0.9 });
    expect(settle()).toEqual([true, 2]);
  });
});

describe("the winding while a cage's program compiles", () => {
  const MIRRORED: LatticeDeformerConfig = { ...cage(0), offsets: Array.from({ length: 24 }, (_, index) => index % 3 !== 0 ? 0 : index % 6 === 0 ? 2 : -2) };
  /** A driver whose new programs stay unready until `release`, and what each draw of a sub-mesh was given. */
  function held() {
    const context = fixture(), { engine, scene, mesh } = context;
    scene.activeCamera = new FreeCamera("camera", new Vector3(0, 0, -10), scene);
    scene.updateTransformMatrix(true);
    // As a Material another cage draws already: the plugin's arrival itself drops every program the Material had.
    ensureLatticeDeformerPlugin(mesh.material!);
    const waiting = new Set<Effect>(), known = new Set<Effect>();
    let holding = false;
    const create = engine.createEffect.bind(engine) as (...args: unknown[]) => Effect;
    vi.spyOn(engine, "createEffect").mockImplementation(((...args: unknown[]) => {
      const effect = create(...args);
      if (known.has(effect)) return effect;
      known.add(effect);
      if (holding) waiting.add(effect);
      const ready = effect.isReady.bind(effect);
      effect.isReady = () => !waiting.has(effect) && ready();
      return effect;
    }) as typeof engine.createEffect);
    const states = vi.spyOn(engine, "setState"), drawn = vi.spyOn(engine, "drawElementsType");
    /** What `render` did of a mesh: nothing, or whether it was told to turn the winding round. */
    const reversedBy = (render: () => void) => {
      states.mockClear(); drawn.mockClear();
      scene.incrementRenderId();
      render();
      // A shadow map sets the state before it knows whether it draws.
      return drawn.mock.calls.length ? states.mock.calls.map((call) => call[3]) : [];
    };
    /** Draws `subMesh`: whether by a program that deforms, and with its winding turned from an unmirrored mesh's. */
    const draw = (subMesh: SubMesh, alone?: InstancedMesh) => {
      const reversed = reversedBy(() => subMesh.getRenderingMesh().render(subMesh, false, alone));
      if (!reversed.length) return "not drawn";
      return [subMesh.effect!.defines.includes("#define HAPTIC_LATTICE") ? "deformed" : "as it is", reversed.at(-1) ? "turned" : "own"].join(", ");
    };
    return { ...context, draw, reversedBy, hold: () => { holding = true; }, release: (only: (effect: Effect) => boolean = () => true) => {
      for (const effect of [...waiting]) if (only(effect)) waiting.delete(effect);
    } };
  }
  const authored = async (scene: Scene) => {
    const lowered = lowerMaterialDocument(createDefaultMaterialDocument());
    if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
    const compiled = compileMaterialPlan(lowered.plan, { scene, name: "authored" });
    if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
    expect(await compiled.ready).toEqual([]);
    return compiled.material;
  };

  it.each(["Standard", "authored"])("draws a %s Material's previous program with the mesh's own winding, and the new one turned from its first draw on", async (kind) => {
    const { root, mesh, scene, draw, hold, release } = held();
    if (kind === "authored") mesh.material = await authored(scene);
    const [part] = mesh.subMeshes as [SubMesh];
    const plain = draw(part), other = plain === "as it is, own" ? "turned" : "own", own = plain.split(", ")[1]!;
    expect(plain).toMatch(/^as it is/);
    hold();
    setMeshLatticeDeformer(root, MIRRORED);
    expect([draw(part), draw(part)]).toEqual([plain, plain]);
    release();
    expect([draw(part), draw(part)]).toEqual([`deformed, ${other}`, `deformed, ${other}`]);
    disposeMeshLatticeDeformer(root);
    expect(draw(part)).toBe(plain);
    expect(own).not.toBe(other);
  });

  it("follows each part of a mesh by its own Material's program", () => {
    const { root, mesh, scene, draw, hold, release } = held();
    const first = new StandardMaterial("first", scene), second = new StandardMaterial("second", scene);
    second.linkEmissiveWithDiffuse = true;
    for (const material of [first, second]) ensureLatticeDeformerPlugin(material);
    const both = new MultiMaterial("both", scene); both.subMaterials = [first, second];
    mesh.material = both;
    const vertices = mesh.getTotalVertices();
    mesh.subMeshes = [];
    const parts = [0, 1].map((index) => new SubMesh(index, 0, vertices, index * 18, 18, mesh));
    const plain = parts.map((part) => draw(part));
    hold();
    setMeshLatticeDeformer(root, MIRRORED);
    expect(parts.map((part) => draw(part))).toEqual(plain);
    release((effect) => !effect.defines.includes("LINKEMISSIVEWITHDIFFUSE"));
    const [a, b] = parts.map((part) => draw(part));
    expect(a).toMatch(/^deformed/);
    expect(a!.split(", ")[1]).not.toBe(plain[0]!.split(", ")[1]);
    expect(b).toBe(plain[1]);
  });

  it("follows an instance drawn alone by its own program, whatever its source draws", () => {
    const { root, mesh, draw, hold, release } = held();
    const instance = mesh.createInstance("mirrored"); instance.parent = root; instance.scaling.x = -1; instance.computeWorldMatrix(true);
    const own = instance.subMeshes[0]!;
    const plain = draw(own, instance);
    hold();
    setMeshLatticeDeformer(root, MIRRORED);
    expect(draw(own, instance)).toBe(plain);
    release();
    expect(draw(own, instance)).toMatch(/^deformed/);
    expect(draw(own, instance).split(", ")[1]).not.toBe(plain.split(", ")[1]);
  });

  it.each(["Standard", "authored"])("goes by each pass's own program for a %s Material: geometry, pick and shadow map", async (kind) => {
    const { engine, root, mesh, scene, draw, reversedBy, hold, release } = held();
    if (kind === "authored") mesh.material = await authored(scene);
    const [part] = mesh.subMeshes as [SubMesh], main = engine.currentRenderPassId;
    const geometry = engine.createRenderPassId("geometry"), picking = engine.createRenderPassId("pick");
    const pick = new PickPassMaterials(picking);
    pick.use([mesh]);
    const within = <T>(pass: number, render: () => T) => {
      engine.currentRenderPassId = pass;
      try { return render(); } finally { engine.currentRenderPassId = main; }
    };
    const inPass = (pass: number) => within(pass, () => draw(part));
    const generator = new ShadowGenerator(64, new DirectionalLight("sun", new Vector3(0, -1, 0), scene));
    const depth = generator as unknown as { _renderSubMeshForShadowMap(subMesh: SubMesh): void };
    const casting = engine.createRenderPassId("shadow");
    const shadow = () => within(casting, () => reversedBy(() => depth._renderSubMeshForShadowMap(part)).at(-1));
    await vi.waitFor(() => { draw(part); expect(shadow()).toBeTypeOf("boolean"); expect(inPass(picking)).toMatch(/^as it is/); });
    const plain = inPass(geometry), cast = shadow();
    expect(inPass(picking)).toBe(plain);
    hold();
    setMeshLatticeDeformer(root, MIRRORED);
    // The engine's own program of a pick has no previous one to draw; a Standard Material picks by itself.
    for (let frame = 0; frame < 2; frame++) expect([inPass(geometry), inPass(picking), shadow()]).toEqual([plain, kind === "authored" ? "not drawn" : plain, undefined]);
    const deformed = `deformed, ${plain === "as it is, own" ? "turned" : "own"}`;
    // A shadow map asks for its program only once the Material's own is ready.
    await vi.waitFor(() => { release(); draw(part); expect([inPass(geometry), inPass(picking), shadow()]).toEqual([deformed, deformed, !cast]); });
    pick.dispose();
  });

  it("tells a Standard Material's program of a cage that is gone, while the program without it compiles", () => {
    const { root, mesh, draw, hold, release } = held();
    const [part] = mesh.subMeshes as [SubMesh];
    setMeshLatticeDeformer(root, MIRRORED);
    const deformed = draw(part);
    const written = vi.spyOn((mesh.material as unknown as { _uniformBuffer: UniformBuffer })._uniformBuffer, "updateFloat");
    hold();
    disposeMeshLatticeDeformer(root);
    // Still the cage's program, which must put every vertex back where it is, with the mesh's own winding.
    const between = draw(part);
    expect(between).toMatch(/^deformed/);
    expect(between).not.toBe(deformed);
    expect(written.mock.calls.filter(([name]) => name === "hapticLatticeEnabled").at(-1)?.[1]).toBe(0);
    release();
    expect(draw(part)).toMatch(/^as it is/);
  });
});

it("combines cage expansion, dynamic geometry, and material padding without losing their original bounds", () => {
  const { mesh } = fixture();
  mesh.material!.metadata = { boundsPadding: 2 };
  updateDynamicMaterialBounds(mesh, new Vector3(-1, -1, -1), new Vector3(1, 1, 1));
  setMaterialBoundsExpansion(mesh, new BoundingInfo(new Vector3(-1, -1, -1), new Vector3(8, 1, 1)));
  expect(mesh.getBoundingInfo().boundingBox.maximum.asArray()).toEqual([8, 3, 3]);
  updateDynamicMaterialBounds(mesh, new Vector3(-2, -2, -2), new Vector3(2, 2, 2));
  expect(mesh.getBoundingInfo().boundingBox.maximum.asArray()).toEqual([8, 4, 4]);
  setMaterialBoundsExpansion(mesh, null);
  expect(mesh.getBoundingInfo().boundingBox.maximum.asArray()).toEqual([4, 4, 4]);
  mesh.material!.metadata.boundsPadding = 0; applyMaterialBounds(mesh);
  expect(mesh.getBoundingInfo().boundingBox.maximum.asArray()).toEqual([2, 2, 2]);
});
