import { expect, it } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { askMaterialSuccessor, prepareMaterialSuccessor, successorRound } from "./material-successor";
import { onSceneReadinessDirty } from "./scene-readiness-signal";
import { probeVariantSwaps, variantSwapCount } from "./variant-swaps";

/** A mesh, the Material it is to move to, whose program links when `linked` says so, and the meshes marked for a probe. */
function fixture() {
  const engine = new NullEngine(), scene = new Scene(engine);
  const mesh = MeshBuilder.CreateBox("sea", { size: 1 }, scene), next = new StandardMaterial("next", scene);
  const driver = { linked: false };
  next.isReadyForSubMesh = () => driver.linked;
  const marked: AbstractMesh[] = [];
  onSceneReadinessDirty(scene, (_reason, scope) => { marked.push(...(scope ?? [])); });
  /** A round of a view's steady frame in which one pass asks, and which passes unless something else is unready. */
  const round = (passes = true) => probeVariantSwaps(true, () => successorRound(() => { askMaterialSuccessor(mesh); return passes; }));
  return { engine, mesh, next, driver, marked, round };
}

it("is ready once a whole round could draw with it, and has unlinked programs asked for again", () => {
  const { engine, mesh, next, driver, round } = fixture();
  const successor = prepareMaterialSuccessor(mesh, next), swaps = variantSwapCount();
  round();
  expect([successor.ready, variantSwapCount() - swaps]).toEqual([false, 1]);
  driver.linked = true;
  round();
  expect(successor.ready).toBe(true);
  engine.dispose();
});

it("asks for a probe of its mesh while none comes, as after a round that failed for something else", () => {
  const { engine, mesh, next, driver, marked, round } = fixture();
  const successor = prepareMaterialSuccessor(mesh, next);
  successor.keepAsking();
  expect(marked).toEqual([mesh]);
  // Linked, but the round failed: nothing about this mesh is left to probe, and it is not known to be ready.
  driver.linked = true;
  round(false);
  expect(successor.ready).toBe(false);
  successor.keepAsking();
  // A pass asked since the last call, so nothing more is marked yet; without another one, the mesh is.
  expect(marked).toEqual([mesh]);
  successor.keepAsking();
  expect(marked).toEqual([mesh, mesh]);
  round();
  expect(successor.ready).toBe(true);
  engine.dispose();
});

it("asks nothing outside a view's steady frames, nor once released", () => {
  const { engine, mesh, next, driver, round } = fixture();
  driver.linked = true;
  const successor = prepareMaterialSuccessor(mesh, next);
  successorRound(() => { askMaterialSuccessor(mesh); return true; });
  expect(successor.ready).toBe(false);
  successor.release();
  round();
  expect(successor.ready).toBe(false);
  engine.dispose();
});
