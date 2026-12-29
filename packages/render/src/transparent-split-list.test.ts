import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { FrameGraphObjectList } from "@babylonjs/core/FrameGraph/frameGraphObjectList";
import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import type { IParticleSystem } from "@babylonjs/core/Particles/IParticleSystem";
import { Scene } from "@babylonjs/core/scene";
import { createSeededRng } from "@haptic/core";
import { afterEach, describe, expect, it } from "vitest";
import type { LateSurfaces } from "./material-scene-depth";
import { TransparentSplitList } from "./transparent-split-list";

const engines: NullEngine[] = [];
afterEach(() => {
  for (const engine of engines.splice(0)) engine.dispose();
});

function emptyScene(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}

function box(scene: Scene, name: string, material: Material | null = null): AbstractMesh {
  const mesh = MeshBuilder.CreateBox(name, {}, scene);
  mesh.material = material;
  return mesh;
}

function material(scene: Scene, name: string, alpha: number, mode: number | null = null): StandardMaterial {
  const made = new StandardMaterial(name, scene);
  made.alpha = alpha;
  made.transparencyMode = mode;
  return made;
}

const system = (emitter: unknown, started = true) => ({ emitter, isStarted: () => started }) as unknown as IParticleSystem;
const names = (list: FrameGraphObjectList) => list.meshes!.map((mesh) => mesh.name);

/** What the decal pass and the water copy each listed before they shared the class (`asksMesh`: the decal pass's test). */
function listedBefore(scene: Scene, culled: FrameGraphObjectList, late: LateSurfaces, asksMesh: boolean): AbstractMesh[] {
  const blends = (mesh: AbstractMesh) => {
    if (asksMesh && (mesh.visibility < 1 || mesh.hasVertexAlpha)) return true;
    const drawn = mesh.material ?? scene.defaultMaterial;
    return drawn instanceof MultiMaterial
      ? drawn.subMaterials.some((part) => part?.needAlphaBlendingForMesh(mesh))
      : drawn.needAlphaBlendingForMesh(mesh);
  };
  const list = culled.meshes!.filter((mesh) => blends(mesh) || late.draws(mesh));
  for (const { emitter, isStarted } of culled.particleSystems!) {
    if (!emitter || !("position" in emitter) || !isStarted()) continue;
    if (!list.includes(emitter) && culled.meshes!.includes(emitter)) list.push(emitter);
  }
  return list;
}

describe("transparent split list", () => {
  it("lists a faded mesh whose Material states an opaque mode only where asked to", () => {
    const scene = emptyScene();
    const opaque = material(scene, "opaque", 1, Material.MATERIAL_OPAQUE);
    const parts = new MultiMaterial("parts", scene);
    parts.subMaterials = [opaque, null];
    box(scene, "solid", opaque);
    box(scene, "faded", opaque).visibility = 0.5;
    box(scene, "vertexAlpha", opaque).hasVertexAlpha = true;
    box(scene, "fadedParts", parts).visibility = 0.5;
    // One that states no mode blends once it fades, for both.
    box(scene, "unstated", material(scene, "unstated", 1)).visibility = 0.5;
    const culled: FrameGraphObjectList = { meshes: scene.meshes, particleSystems: [] };
    const asksMaterial = { objectList: { meshes: null, particleSystems: null } as FrameGraphObjectList };
    new TransparentSplitList({ scene, task: asksMaterial }).splitFrame(culled);
    expect(names(asksMaterial.objectList)).toEqual(["unstated"]);
    const asksMesh = { objectList: { meshes: null, particleSystems: null } as FrameGraphObjectList };
    new TransparentSplitList({ scene, task: asksMesh, listsFadedOpaques: true }).splitFrame(culled);
    expect(names(asksMesh.objectList)).toEqual(["faded", "vertexAlpha", "fadedParts", "unstated"]);
  });

  it("lists what both splits listed before, over random meshes, Materials, late surfaces and emitters", () => {
    const scene = emptyScene(), random = createSeededRng(1010);
    const pick = <T,>(from: readonly T[]) => from[Math.floor(random.nextFloat() * from.length)]!;
    const modes = [null, Material.MATERIAL_OPAQUE, Material.MATERIAL_ALPHATEST, Material.MATERIAL_ALPHABLEND, Material.MATERIAL_ALPHATESTANDBLEND];
    const single = modes.flatMap((mode) => [1, 0.5].map((alpha) => material(scene, `${mode} ${alpha}`, alpha, mode)));
    const multi = Array.from({ length: 6 }, (_, index) => {
      const made = new MultiMaterial(`multi ${index}`, scene);
      made.subMaterials = [pick(single), pick([...single, null]), pick(single)];
      return made;
    });
    for (let index = 0; index < 120; index += 1) {
      const mesh = box(scene, `mesh ${index}`, pick<Material | null>([...single, ...multi, null]));
      mesh.visibility = pick([1, 1, 0.5]);
      mesh.hasVertexAlpha = random.nextFloat() < 0.2;
    }
    const lateMeshes = new Set(scene.meshes.filter(() => random.nextFloat() < 0.1));
    const late = { draws: (mesh: AbstractMesh) => lateMeshes.has(mesh) } as unknown as LateSurfaces;
    for (const listsFadedOpaques of [false, true]) {
      const task = { objectList: { meshes: null, particleSystems: null } as FrameGraphObjectList };
      const split = new TransparentSplitList({ scene, task, late, listsFadedOpaques });
      for (let frame = 0; frame < 20; frame += 1) {
        const culled: FrameGraphObjectList = {
          meshes: scene.meshes.filter(() => random.nextFloat() < 0.6),
          particleSystems: Array.from({ length: 6 }, () => system(pick([pick(scene.meshes), pick(scene.meshes), Vector3.Zero(), null]), random.nextFloat() < 0.8)),
        };
        split.splitFrame(culled);
        expect(names(task.objectList)).toEqual(listedBefore(scene, culled, late, listsFadedOpaques).map((mesh) => mesh.name));
        expect(task.objectList.particleSystems).toBe(culled.particleSystems);
      }
    }
  });

  it("lends the pass a probe's list and gives its own back, and holds no mesh for a pass that does not run", () => {
    const scene = emptyScene();
    const blended = box(scene, "blended", material(scene, "blended", 0.5));
    box(scene, "solid", material(scene, "solid", 1));
    const task = { objectList: { meshes: null, particleSystems: null } as FrameGraphObjectList };
    const split = new TransparentSplitList({ scene, task });
    const own = task.objectList;
    split.beginProbe({ meshes: scene.meshes, particleSystems: null });
    const probe = task.objectList;
    expect(probe).not.toBe(own);
    expect(names(probe)).toEqual(["blended"]);
    // A probe within a probe keeps the first one's list.
    split.beginProbe({ meshes: [], particleSystems: null });
    expect(names(task.objectList)).toEqual(["blended"]);
    split.endProbe();
    split.endProbe();
    expect(task.objectList).toBe(own);
    expect(probe.meshes).toBeNull();
    split.splitFrame({ meshes: [blended], particleSystems: [] });
    expect(names(own)).toEqual(["blended"]);
    split.clear();
    expect(own.meshes).toEqual([]);
  });
});
