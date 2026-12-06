import { afterEach, describe, expect, it } from "vitest";
import { createActor, createDefaultScene, type SerializedActor, type SerializedScene } from "@haptic/core";
import { createTestEngine } from "./test-support/test-engine";
import { EditorSceneSync } from "./editor-scene-sync";

const handles: Array<ReturnType<typeof createTestEngine>> = [];
afterEach(() => {
  for (const handle of handles.splice(0)) {
    handle.scene.dispose();
    handle.engine.dispose();
  }
});

function createSync(): EditorSceneSync {
  const handle = createTestEngine();
  handles.push(handle);
  return new EditorSceneSync(handle.scene);
}

const sceneOf = (actors: SerializedActor[]): SerializedScene => ({ ...createDefaultScene(), actors });
/** A Scene Layer actor drawing one panel: visuals that tie at equal Z-Order. */
const panel = (id: string, parentId: string | null = null) => createActor(id, id, {
  classId: "SceneLayerActor", parentId,
  components: [{ id: `${id}-panel`, classId: "2DPanelComponent", parentId: null, properties: {} }],
});

describe("EditorSceneSync build order", () => {
  it("builds visuals in document order after a reorder, insert or reparent, so ties draw as Play draws them", () => {
    const sync = createSync();
    const ids = (order: readonly string[]) => order.map((id) => sync.meshForActor(id)!.uniqueId);
    const inOrder = (order: readonly string[]) => {
      const built = ids(order);
      expect(built, order.join(",")).toEqual([...built].sort((a, b) => a - b));
    };
    const [a, b, c] = [panel("a"), panel("b"), panel("c")];
    sync.apply(sceneOf([a, b, c]));
    inOrder(["a", "b", "c"]);

    // An Outliner move (and its undo or redo, which applies the other order).
    sync.apply(sceneOf([c, a, b]));
    inOrder(["c", "a", "b"]);
    sync.apply(sceneOf([a, b, c]));
    inOrder(["a", "b", "c"]);

    // A paste or duplicate inserted between them.
    const d = panel("d");
    sync.apply(sceneOf([a, d, b, c]));
    inOrder(["a", "d", "b", "c"]);

    // Removing one or adding at the end keeps every other visual.
    const before = ids(["a", "b", "c"]);
    sync.apply(sceneOf([a, b, c]));
    sync.apply(sceneOf([a, b, c, panel("e")]));
    expect(ids(["a", "b", "c"])).toEqual(before);

    // Reparenting under another actor, placed after it.
    sync.apply(sceneOf([a, c, { ...b, parentId: "c" }, panel("e")]));
    inOrder(["a", "c", "b", "e"]);
    expect(sync.meshForActor("b")!.parent).toBe(sync.meshForActor("c"));
  });
});
