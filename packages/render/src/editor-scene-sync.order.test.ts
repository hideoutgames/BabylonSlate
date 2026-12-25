import { afterEach, describe, expect, it } from "vitest";
import { createActor, createDefaultScene, createMeshComponent, type SerializedActor, type SerializedScene } from "@haptic/core";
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

  /** Every mesh the Scene's actors own, by name, in the order opaque ties draw and in the order blended ones do. */
  const drawOrders = (sync: EditorSceneSync, actors: readonly SerializedActor[]) => {
    const scene = sync.meshForActor(actors[0]!.id)!.getScene();
    const owned = scene.meshes.filter((mesh) => sync.actorForMesh(mesh.name.split("|")[0]!));
    expect(owned.length).toBeGreaterThanOrEqual(actors.length);
    return {
      dispatched: owned.map((mesh) => mesh.name),
      numbered: [...owned].sort((a, b) => a.uniqueId - b.uniqueId).map((mesh) => mesh.name),
    };
  };

  it("draws ties after any run of deletes, undos, moves, inserts and reparents as a Scene opened in that state does", () => {
    // Park and Miller's generator: the same edits on every run.
    let seed = 20_251;
    const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    const kinds = [
      (id: string) => panel(id),
      (id: string) => createActor(id, id, { components: [createMeshComponent(`${id}-mesh`, "box", "simple")] }),
      (id: string) => createActor(id, id, {
        components: [createMeshComponent(`${id}-a`, "sphere", "simple"), createMeshComponent(`${id}-b`, "box", "simple")],
      }),
    ];
    for (let run = 0; run < 6; run++) {
      let next = 0;
      const make = () => kinds[random(kinds.length)]!(`r${run}-${next++}`);
      let actors: SerializedActor[] = Array.from({ length: 12 }, make);
      const sync = createSync();
      sync.apply(sceneOf(actors));
      const history = [actors];
      for (let step = 0; step < 12; step++) {
        const kept = new Map(actors.map(({ id }) => [id, sync.meshForActor(id)]));
        const edit = random(5);
        const at = random(actors.length);
        if (edit === 0 && actors.length > 6) actors = [...actors.slice(0, at), ...actors.slice(at + 1 + random(4))];
        else if (edit === 1) actors = history[random(history.length)]!;
        else if (edit === 2) {
          const rest = actors.filter((_, index) => index !== at);
          rest.splice(random(actors.length), 0, actors[at]!);
          actors = rest;
        } else if (edit === 3) actors = [...actors.slice(0, at), make(), make(), ...actors.slice(at)];
        else actors = actors.map((actor, index) => index === at && at > 0 ? { ...actor, parentId: actors[0]!.id } : actor);
        const live = new Set(actors.map(({ id }) => id));
        actors = actors.map((actor) => actor.parentId && !live.has(actor.parentId) ? { ...actor, parentId: null } : actor);
        if (actors[0]!.parentId) actors = [{ ...actors[0]!, parentId: null }, ...actors.slice(1)];
        history.push(actors);
        sync.apply(sceneOf(actors));

        const opened = createSync();
        opened.apply(sceneOf(actors));
        expect(drawOrders(sync, actors), `run ${run}, step ${step}`).toEqual(drawOrders(opened, actors));
        for (const { id, parentId } of actors) {
          const mesh = sync.meshForActor(id)!;
          if (kept.has(id)) expect(mesh, `${id} is kept`).toBe(kept.get(id));
          expect(mesh.parent).toBe(parentId ? sync.meshForActor(parentId) : null);
        }
      }
    }
    // 72 edited Scenes, each beside one opened afresh: about 7 s under coverage on a hosted runner.
  }, 30_000);

  it("finishes an order a superseded load left half applied", async () => {
    const sync = createSync();
    const actors = ["a", "b", "c", "d"].map((id) => panel(id));
    sync.apply(sceneOf(actors));
    const moved = [actors[3]!, actors[0]!, actors[1]!, actors[2]!];
    const controller = new AbortController();
    const load = sync.applyAsync(sceneOf(moved), {
      signal: controller.signal,
      // Two of the four visuals have their new place by now.
      onProgress: (progress: number) => { if (progress > 0.3) controller.abort(new Error("superseded")); },
      stepsPerYield: 1,
    });
    await expect(load).rejects.toThrow("superseded");
    sync.apply(sceneOf(moved));
    const opened = createSync();
    opened.apply(sceneOf(moved));
    expect(drawOrders(sync, moved)).toEqual(drawOrders(opened, moved));
  });
});
