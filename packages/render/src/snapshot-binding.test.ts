import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { Scene } from "@babylonjs/core/scene";
import { describe, expect, it } from "vitest";
import { componentIdForPlayMesh, createSnapshotSceneBinding, type SceneNode, SlotRootMap } from "./snapshot-binding";

describe("SlotRootMap", () => {
  it("reports a mesh as a root only while some slot holds it", () => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const [replaced, current, shared] = ["replaced", "current", "shared"].map((name) => new Mesh(name, scene));
      const roots = new SlotRootMap();
      roots.set(1, replaced!);
      roots.set(1, current!);
      expect([roots.hasRoot(replaced!), roots.hasRoot(current!)]).toEqual([false, true]);
      roots.set(2, shared!);
      roots.set(3, shared!);
      roots.delete(2);
      expect(roots.hasRoot(shared!)).toBe(true);
      roots.delete(3);
      expect(roots.hasRoot(shared!)).toBe(false);
      roots.clear();
      expect(roots.hasRoot(current!)).toBe(false);
    } finally {
      engine.dispose();
    }
  });
});

describe("componentIdForPlayMesh", () => {
  it.each(["body", "spawned-guid:body"])("finds component %s from its own mesh, its sub-parts and imported children", (id) => {
    const engine = new NullEngine();
    try {
      const scene = new Scene(engine);
      const mesh = (name: string, parent: Mesh) => new Mesh(name, scene, parent);
      const root = new Mesh("actor-1", scene);
      const component = mesh(`actor-1|${id}`, root);
      const thumb = mesh(`actor-1|${id}:thumb`, component);
      const nested = mesh(`actor-1|${id}:thumb:glyphs:0`, thumb);
      const imported = mesh("Hat:mesh", component);
      const attached = mesh(`actor-1|${id}-2`, component);
      const binding = createSnapshotSceneBinding();
      const expected = [null, id, id, id, id, `${id}-2`];
      const meshes = [root, component, thumb, nested, imported, attached];
      expect(meshes.map((target) => componentIdForPlayMesh(target, 1, binding))).toEqual(expected);
      // One memo for a whole walk, deepest first, answers the same.
      const memo = new Map<SceneNode, string | null>();
      expect([...meshes].reverse().map((target) => componentIdForPlayMesh(target, 1, binding, memo)).reverse()).toEqual(expected);
    } finally {
      engine.dispose();
    }
  });
});
