import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { TransformNode } from "@babylonjs/core/Meshes/transformNode";
import { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { renderChangeJournalStats } from "./render-change-journal";
import { markSceneReadinessDirty } from "./scene-readiness-signal";
import { stillSceneChanges } from "./still-scene";

const engines: NullEngine[] = [];
afterEach(() => { for (const engine of engines.splice(0)) engine.dispose(); });

function scene(): Scene {
  const engine = new NullEngine();
  engines.push(engine);
  return new Scene(engine);
}

describe("still scene changes", () => {
  it("hears a node that moves while the view holds, and nothing before", () => {
    const target = scene();
    const node = new TransformNode("a", target);
    node.computeWorldMatrix(true);
    const changes = stillSceneChanges(target);
    expect(changes.pending()).toBe(false);
    expect(changes.pending()).toBe(false);
    node.position.x = 3;
    node.computeWorldMatrix(true);
    expect(changes.pending()).toBe(true);
  });

  it("hears a change that stales the readiness of the Scene's meshes", () => {
    const target = scene();
    const changes = stillSceneChanges(target);
    expect(changes.pending()).toBe(false);
    markSceneReadinessDirty(target);
    expect(changes.pending()).toBe(true);
  });

  it("keeps no reader open once the view draws, and starts over at the next hold", () => {
    const target = scene();
    const node = new TransformNode("a", target);
    const changes = stillSceneChanges(target);
    changes.pending();
    node.setEnabled(false);
    changes.release();
    expect(renderChangeJournalStats(target)).toBeNull();
    expect(changes.pending()).toBe(false);
  });

  it("answers for a Scene disposed meanwhile", () => {
    const target = scene();
    const changes = stillSceneChanges(target);
    changes.pending();
    target.dispose();
    expect(changes.pending()).toBe(false);
    changes.release();
  });
});
