/**
 * Save Game by Class member id: a Save Game Component selects a Class variable by its member id and a save file keys the
 * saved value by it, so a save made before a rename loads after it. Real compiles of Class documents, played with the
 * Save Game service on memory storage.
 */
import { describe, expect, it } from "vitest";
import {
  createActor, createDefaultSceneSettings, type GraphClassMember, type SaveGameDefinition, type SaveGameStorage,
  type SerializedComponent, type SerializedGraph,
} from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { declaredClassMemberIds, remapClassMemberIds } from "@haptic/assets";
import { patchClassMember } from "../lib/class-members";
import { beginPlay, compileDocs, type ClassDoc } from "../testing/class-model-kit";

class MemoryStorage implements SaveGameStorage {
  readonly files = new Map<string, string>();
  async read(key: string) { return this.files.get(key) ?? null; }
  async write(key: string, text: string) { this.files.set(key, text); }
  async remove(key: string) { this.files.delete(key); }
  async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
}

const DEFINITION: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "int", defaultValue: 0 }] };
const HEALTH: GraphClassMember = { id: "var-health", kind: "variable", name: "Health", typeId: "float", defaultValue: 100 };
const SCORE: GraphClassMember = { id: "var-score", kind: "variable", name: "Score", typeId: "int", defaultValue: 0 };

const saveComponent = (actorVariables: string[]): SerializedComponent =>
  ({ id: "save", classId: "SaveGameComponent", properties: { saveTransform: true, persistDestruction: true, actorVariables, componentVariables: {} } });

/** Hero: Health and Score, with a Save Game Component selecting both by member id. */
function hero(members: GraphClassMember[] = [HEALTH, SCORE]): ClassDoc {
  const graph: SerializedGraph = { nodes: [beginPlay()], edges: [], members, components: [saveComponent([HEALTH.id, SCORE.id])] };
  return { name: "Hero", parent: "Actor", graph };
}
const patched = (doc: ClassDoc, memberId: string, patch: Partial<GraphClassMember>): ClassDoc =>
  ({ ...doc, graph: patchClassMember(doc.graph, memberId, patch, doc.name) });

/** One Play session of `doc` with one placed instance carrying the Class's components, on `storage`. */
async function session(doc: ClassDoc, storage: MemoryStorage) {
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "save-scene",
    playScene: { name: "Kit", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
      actors: [createActor("a0", "Hero 1", { classId: doc.name, components: structuredClone(doc.graph.components ?? []) })] },
  });
  const service = runtime.configureSaveGame({ projectId: "project", definition: DEFINITION, storage });
  await runtime.loadScripts(compileDocs([doc]));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    service,
    actor: () => runtime.getWorld().findActor("a0")!,
    diagnostics: () => runtime.getDiagnostics().entries().map((entry) => `${entry.severity} ${entry.code}: ${entry.message}`),
    stop: () => runtime.stop(),
  };
}

/** Saves Health 42 and Score 7 with `saved`, then loads with `loaded`; returns the loaded session (stop it). */
async function saveThenLoad(saved: ClassDoc, loaded: ClassDoc, storage = new MemoryStorage()) {
  const first = await session(saved, storage);
  try {
    first.actor().setVariable("Health", 42);
    first.actor().setVariable("Score", 7);
    expect((await first.service.saveGame()).ok).toBe(true);
  } finally { first.stop(); }
  const next = await session(loaded, storage);
  return { next, result: await next.service.loadGame(), storage };
}

describe("Save Game by Class member id", () => {
  it("Save Game: a saved variable loads after the variable is renamed", async () => {
    const { next, result, storage } = await saveThenLoad(hero(), patched(hero(), HEALTH.id, { name: "Vitality" }));
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("Vitality")).toBe(42);
      expect(next.actor().getVariable("Score")).toBe(7);
      // The save file keys the value by member id, not by the name it had.
      const [file] = [...storage.files.values()];
      const body = JSON.parse(file!.slice(file!.indexOf("\n") + 1)) as { state: { actors: Array<{ id: string; variables: Record<string, unknown> }> } };
      expect(body.state.actors.find((actor) => actor.id === "a0")?.variables).toEqual({ [HEALTH.id]: 42, [SCORE.id]: 7 });
      expect(next.diagnostics()).toEqual([]);
    } finally { next.stop(); }
  });

  it("a saved value its retyped variable no longer takes uses the variable's default and is reported", async () => {
    const { next, result } = await saveThenLoad(hero(), patched(hero(), SCORE.id, { typeId: "string", defaultValue: "none" }));
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("Health")).toBe(42);
      expect(next.actor().getVariable("Score")).toBe("none");
      expect(next.diagnostics()).toEqual([expect.stringMatching(/^warning save\.values_not_restored: .*Hero's Score saved value 7 is not a String any more; it uses the default\./)]);
    } finally { next.stop(); }
  });

  it("a saved value for a deleted variable is ignored, the load succeeds and it is reported once", async () => {
    const deleted = hero([HEALTH]);
    const { next, result } = await saveThenLoad(hero(), deleted);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("Health")).toBe(42);
      expect(next.actor().getVariable("Score")).toBeUndefined();
      expect(next.diagnostics()).toEqual([expect.stringMatching(new RegExp(`^warning save\\.values_not_restored: .*Hero no longer has the variable a saved value was for \\(${SCORE.id}\\); the value is ignored\\.`))]);
    } finally { next.stop(); }
  });

  it("Duplicate Class: the copy's saved selections use the copy's ids and its saves load after a rename", async () => {
    const original = hero();
    const ids = new Map(declaredClassMemberIds(original.graph).map((id) => [id, `copy-${id}`]));
    const copy: ClassDoc = { name: "HeroCopy", parent: "Actor", graph: remapClassMemberIds(original.graph, ids, { from: "Hero", to: "HeroCopy" }) };
    expect(copy.graph.components?.[0]?.properties.actorVariables).toEqual([`copy-${HEALTH.id}`, `copy-${SCORE.id}`]);
    expect(original.graph.components?.[0]?.properties.actorVariables).toEqual([HEALTH.id, SCORE.id]);
    const { next, result } = await saveThenLoad(copy, patched(copy, `copy-${HEALTH.id}`, { name: "Vitality" }));
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("Vitality")).toBe(42);
      expect(next.actor().getVariable("Score")).toBe(7);
    } finally { next.stop(); }
  });
});
