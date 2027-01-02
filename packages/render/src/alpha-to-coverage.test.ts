import { afterEach, expect, it } from "vitest";
import { Constants } from "@babylonjs/core/Engines/constants";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { ObjectRenderer } from "@babylonjs/core/Rendering/objectRenderer";
import { Scene } from "@babylonjs/core/scene";
import { StandardMaterial } from "@babylonjs/core/Materials/standardMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { drawAlphaCoverage, drawsAlphaCoverage, endAlphaToCoverage, registerAlphaToCoverage } from "./alpha-to-coverage";

type CoverageEngine = NullEngine & { getAlphaToCoverage(): boolean };

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function fixture() {
  const engine = new NullEngine() as CoverageEngine;
  engines.push(engine);
  const scene = new Scene(engine);
  /** Binds `material` for `mesh`'s draw into a target of `samples`, as a draw does; returns the engine's coverage state. */
  const draw = (material: StandardMaterial, mesh: AbstractMesh, samples: number) => {
    (engine as unknown as { _currentRenderTarget: { samples: number } | null })._currentRenderTarget = samples > 1 ? { samples } : null;
    (material as unknown as { _afterBind(mesh: AbstractMesh): void })._afterBind(mesh);
    return engine.getAlphaToCoverage();
  };
  return { engine, scene, draw };
}

it("turns alpha-to-coverage on only for a registered Material's alpha-tested mesh drawn into a multisampled target", () => {
  const { engine, scene, draw } = fixture();
  const masked = new StandardMaterial("masked", scene);
  const cutout = MeshBuilder.CreatePlane("cutout", {}, scene), solid = MeshBuilder.CreatePlane("solid", {}, scene);
  registerAlphaToCoverage(masked, (mesh) => mesh === cutout);
  const other = new StandardMaterial("other", scene);
  // Each draw sets the state its own Material needs, so an opaque draw after a cutout one never inherits it.
  expect([
    draw(masked, cutout, 4), draw(other, solid, 4), draw(masked, cutout, 2), draw(masked, solid, 4), draw(masked, cutout, 1),
  ]).toEqual([true, false, true, false, false]);
  expect(drawsAlphaCoverage(engine, masked, cutout)).toBe(false);
  // Registered for every mesh.
  const all = new StandardMaterial("all", scene);
  registerAlphaToCoverage(all);
  expect(draw(all, solid, 4)).toBe(true);
});

it("ends alpha-to-coverage when the engine starts blending and when a pass ends", () => {
  const { engine, scene, draw } = fixture();
  const renderer = new ObjectRenderer("objects", scene);
  drawAlphaCoverage(scene, renderer);
  drawAlphaCoverage(scene, renderer);
  const masked = new StandardMaterial("masked", scene);
  registerAlphaToCoverage(masked);
  const mesh = MeshBuilder.CreatePlane("cutout", {}, scene);
  expect(draw(masked, mesh, 4)).toBe(true);
  engine.setAlphaMode(Constants.ALPHA_DISABLE);
  expect(engine.getAlphaToCoverage()).toBe(true);
  // Sprites and particles blend without binding a Material.
  engine.setAlphaMode(Constants.ALPHA_COMBINE);
  expect(engine.getAlphaToCoverage()).toBe(false);
  expect(draw(masked, mesh, 4)).toBe(true);
  endAlphaToCoverage(engine);
  expect(engine.getAlphaToCoverage()).toBe(false);
});

it("leaves the alpha of a view cleared opaque alone, and writes the coverage into one cleared see-through", () => {
  const { engine, scene, draw } = fixture();
  let mask = [true, true, true, true];
  const gl = { SAMPLE_ALPHA_TO_COVERAGE: 0x809e, enable: () => {}, disable: () => {}, colorMask: (...next: boolean[]) => { mask = next; } };
  const native = engine as unknown as { _gl: unknown; _applyColorWriteState(): void };
  native._gl = gl;
  const renderer = new ObjectRenderer("objects", scene);
  drawAlphaCoverage(scene, renderer);
  const masked = new StandardMaterial("masked", scene), other = new StandardMaterial("other", scene);
  registerAlphaToCoverage(masked);
  const mesh = MeshBuilder.CreatePlane("cutout", {}, scene);
  /** The color mask of `material`'s draw. */
  const written = (material: StandardMaterial) => { draw(material, mesh, 4); native._applyColorWriteState(); return mask.map(Number).join(""); };
  const pass = (alpha: number) => {
    scene.clearColor.a = alpha;
    renderer.onBeforeRenderingManagerRenderObservable.notifyObservers(0);
    const masks = [written(masked), written(other), written(masked)];
    // A depth pre-pass turns the color off for a draw and on again: the alpha stays as it was.
    engine.setColorWrite(false);
    masks.push(written(masked));
    engine.setColorWrite(true);
    masks.push(written(masked));
    renderer.onFinishRenderingObservable.notifyObservers(renderer);
    return [...masks, mask.map(Number).join("")];
  };
  expect({ opaque: pass(1), seeThrough: pass(0), elsewhere: written(masked) }).toEqual({
    opaque: ["1110", "1111", "1110", "0000", "1110", "1111"],
    seeThrough: ["1111", "1111", "1111", "0000", "1111", "1111"],
    elsewhere: "1111",
  });
  native._gl = undefined;
});
