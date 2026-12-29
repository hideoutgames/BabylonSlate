import { afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import { NodeMaterial } from "@babylonjs/core/Materials/Node/nodeMaterial";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { Mesh } from "@babylonjs/core/Meshes/mesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { readActorSlotInto } from "@haptic/bridge";
import { FrameMap, FrameSet, KeptRotation, KeptVector } from "@haptic/core";
import { memberLevel } from "./model-lod";
import { mayReflectNow } from "./reflective-materials";
import { journalFollows } from "./render-change-journal";
import { screenShadowsPlaceholder } from "./screen-shadows";
import { hasStockVertexStage, registerCacheableShadowMaterial } from "./shadow-material-policy";
import { allocatedBytesPerCall } from "./test-support/allocated-bytes";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function sceneOf(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}

/**
 * Asked of every mesh, caster or lit draw of a pass, by what makes a subject it has not met. A game asks for new subjects
 * between the known ones, and V8 leaves out the allocations of a branch it never saw run: so the test does too, once V8
 * has begun to note the branches taken. An object is 16 bytes at least; the bound leaves room for the process's own work.
 */
const asked = <T>(name: string, subjects: (scene: Scene) => () => T, ask: (subject: T) => unknown) =>
  ({ name, start: () => { const next = subjects(sceneOf()); return () => { const subject = next(); return () => { ask(subject); }; }; } });
it.each([
  asked("whether a mesh of several Materials reflects", (scene) => () => {
    const mesh = new Mesh("box", scene), material = new MultiMaterial("several", scene);
    material.subMaterials.push(new StandardMaterial("one", scene), new StandardMaterial("other", scene));
    mesh.material = material;
    return mesh;
  }, mayReflectNow),
  asked("whether the change log follows a node", (scene) => () => new (class extends Mesh {})("own", scene), journalFollows),
  asked("a pool member's level", (scene) => {
    const source = MeshBuilder.CreateBox("box", {}, scene);
    return () => source.createInstance("instance");
  }, memberLevel),
  asked("whether a compiled Material moves vertices", (scene) => () => {
    const material = new NodeMaterial("graph", scene);
    registerCacheableShadowMaterial(material);
    return material;
  }, hasStockVertexStage),
  asked("the texture a pass without screen shadows binds", () => sceneOf, screenShadowsPlaceholder),
])("answers $name without allocating", ({ start }) => {
  const subject = start(), known = subject();
  for (let call = 0; call < 500; call++) known();
  for (let fresh = 0; fresh < 30; fresh++) subject()();
  expect(allocatedBytesPerCall(known)).toBeLessThan(4);
});

it("fills, visits and empties a frame's own set and map in the room they keep", () => {
  const keys = Array.from({ length: 100 }, () => ({})), set = new FrameSet<object>(), map = new FrameMap<object, object>();
  let met = 0;
  const frame = () => {
    for (const key of keys) { set.add(key); map.set(key, key); }
    for (const key of set) if (map.get(key)) met += 1;
    set.clear();
    map.clear();
  };
  // Each visit is one object; a table or list made afresh for the 200 entries would be thousands of bytes.
  expect(allocatedBytesPerCall(frame, 200)).toBeLessThan(200);
  expect(met).toBeGreaterThan(0);
});

it("reads a snapshot's rows into places of their own shape, so no literal elsewhere has their numbers allocated", () => {
  // What any `{ x, y, z }` in the program may hold.
  const others = [{ x: null, y: undefined, z: {} }, { x: null, y: "", z: undefined, w: {} }];
  const buffer = new Float32Array(16 + 300 * 16).map((_, index) => index * 0.31);
  const rows = Array.from({ length: 300 }, () => ({ slotId: 0, position: new KeptVector(), rotation: new KeptRotation(), scale: new KeptVector(1, 1, 1), flags: 0 }));
  let at = 0;
  // A row's ten numbers are 120 bytes when each is allocated.
  expect(allocatedBytesPerCall(() => { readActorSlotInto(buffer, at % 300, rows[at % 300]!); at += 1; })).toBeLessThan(40);
  expect(others).toHaveLength(2);
});
