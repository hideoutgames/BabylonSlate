import { setFlagsFromString } from "node:v8";
import { afterEach, expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { PerformanceConfigurator } from "@babylonjs/core/Engines/performanceConfigurator";
import { Matrix } from "@babylonjs/core/Maths/math.vector";
import { readActorSlotInto } from "@haptic/bridge";
import { FrameMap, FrameSet, KeptRotation, KeptVector } from "@haptic/core";
import { hasRevisionTrackedDynamicMesh } from "./dynamic-runtime-mesh";
import { memberLevel } from "./model-lod";
import { mayReflectNow } from "./reflective-materials";
import { journalFollows } from "./render-change-journal";
import { screenShadowsPlaceholder } from "./screen-shadows";
import { hasStockVertexStage } from "./shadow-material-policy";
import { allocatedBytesPerCall } from "./test-support/allocated-bytes";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function drawn() {
  const engine = new NullEngine();
  engines.push(engine);
  const scene = new Scene(engine), mesh = MeshBuilder.CreateBox("box", {}, scene);
  mesh.material = new StandardMaterial("material", scene);
  return { scene, mesh, instance: mesh.createInstance("instance") };
}

/** Asked of every mesh, caster or lit draw of a pass. An object is 16 bytes at least; the bound leaves room for the process's own work. */
it.each([
  ["whether a mesh reflects", ({ mesh }) => { mayReflectNow(mesh); }],
  ["whether the change log follows a node", ({ mesh }) => { journalFollows(mesh); }],
  ["a pool member's level", ({ instance }) => { memberLevel(instance); }],
  ["whether a mesh's data is its runtime's", ({ mesh }) => { hasRevisionTrackedDynamicMesh(mesh); }],
  ["whether a Material moves vertices", ({ mesh }) => { hasStockVertexStage(mesh.material!); }],
  ["the texture a pass without screen shadows binds", ({ scene }) => { screenShadowsPlaceholder(scene); }],
] satisfies [string, (from: ReturnType<typeof drawn>) => void][])("answers %s without allocating", (_name, ask) => {
  const from = drawn();
  expect(allocatedBytesPerCall(() => ask(from))).toBeLessThan(4);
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
  expect(allocatedBytesPerCall(frame, 2_000)).toBeLessThan(200);
  expect(met).toBeGreaterThan(0);
});

it("copies a matrix without allocating its numbers, whole or not, whatever matrices held before", () => {
  PerformanceConfigurator.SetMatrixPrecision(true);
  const made = Array.from({ length: 30 }, (_, index) => {
    const matrix = new Matrix();
    if (index % 3 === 1) Matrix.IdentityToRef(matrix);
    else if (index % 3 === 2) Matrix.TranslationToRef(index + 0.5, 1, 2, matrix);
    // The others are copied as they were made: an array of holes would make each copy's another kind of array for good.
    return new Matrix().copyFrom(matrix);
  });
  let at = 0;
  expect(allocatedBytesPerCall(() => { made[at % 30]!.copyFrom(made[(at + 7) % 30]!); at += 1; })).toBeLessThan(4);
  expect(Array.from(new Matrix().m)).toEqual(new Array(16).fill(0));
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

it("makes every matrix's array hold doubles, whatever the matrices before it came to hold", () => {
  PerformanceConfigurator.SetMatrixPrecision(true);
  setFlagsFromString("--allow-natives-syntax");
  const holdsDoubles = new Function("array", "return %HasDoubleElements(array)") as (array: unknown) => boolean;
  setFlagsFromString("--no-allow-natives-syntax");
  // Arrays made at one place begin as what earlier ones made there became.
  for (let spoiled = 0; spoiled < 50; spoiled += 1) (new Matrix().m as unknown[])[0] = null;
  expect([new Matrix(), Matrix.Identity(), Matrix.Translation(1, 2, 3), new Matrix().copyFrom(new Matrix())].map((matrix) => holdsDoubles(matrix.m)))
    .toEqual([true, true, true, true]);
});
