import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import type { Effect } from "@babylonjs/core/Materials/effect";
import { MeshBuilder } from "@babylonjs/core/Meshes/meshBuilder";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { trackFirstDraws } from "./first-draw-stats";
import { createStartingStateDraw } from "./starting-state-draw";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

/** A box holding `effect` as its only draw wrapper's, as a mesh probed for a variant still compiling does. */
function holding(scene: Scene, effect: Effect) {
  const box = MeshBuilder.CreateBox("box", { size: 1 }, scene);
  (box.subMeshes[0] as unknown as { _drawWrappers: Array<{ effect: Effect }> })._drawWrappers = [{ effect }];
  return box;
}

function fakeEffect(): Effect {
  return { isDisposed: false, _refCount: 1, isReady: () => false, getCompilationError: () => "", dispose() {} } as unknown as Effect;
}

describe("starting-state draw", () => {
  it("draws again for an Effect no frame drew, but not for one the Engine already drew", () => {
    const engine = new NullEngine();
    engines.push(engine);
    trackFirstDraws(engine);
    const scene = new Scene(engine);
    const unused = fakeEffect();
    const used = fakeEffect();
    // The editor's world drew `used` on this Engine before Play's load.
    (engine as unknown as { _currentEffect: Effect })._currentEffect = used;
    engine.drawElementsType(0, 0, 0);
    for (const [effect, expected] of [[unused, 2], [used, 1]] as const) {
      const box = holding(scene, effect);
      const draw = createStartingStateDraw(scene, () => true, { draws: true });
      let draws = 0;
      for (let frame = 0; frame < 2 && !draw.done; frame++) draw.frame(() => { draws += 1; return true; });
      // The first frame always draws; a second only for an Effect neither it nor any earlier draw used.
      expect(draws).toBe(expected);
      draw.cancel();
      draw.release();
      (box.subMeshes[0] as unknown as { _drawWrappers: unknown[] })._drawWrappers = [];
      box.dispose();
    }
  });
});
