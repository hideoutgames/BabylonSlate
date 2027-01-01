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
import type { EnumMember, StructField } from "@haptic/scripting";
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
async function session(doc: ClassDoc, storage: MemoryStorage, options: { definition?: SaveGameDefinition; enumMembers?: EnumMember[]; statsFields?: StructField[] } = {}) {
  const enumAsset = options.enumMembers ? [{ guid: MODE_GUID, name: "Mode", type: "Enum" as const, payload: { kind: "enum", guid: MODE_GUID, name: "Mode", members: options.enumMembers } }] : [];
  const statsAsset = options.statsFields ? [{ guid: STATS_GUID, name: "Stats", type: "Structure" as const, payload: { kind: "structure", guid: STATS_GUID, name: "Stats", fields: options.statsFields } }] : [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, dt: 1 / 60, playSceneGuid: "save-scene", dataAssets: [...enumAsset, ...statsAsset],
    playScene: { name: "Kit", viewportMode: "3d", settings: createDefaultSceneSettings(), folders: [],
      actors: [createActor("a0", "Hero 1", { classId: doc.name, components: structuredClone(doc.graph.components ?? []) })] },
  });
  const service = runtime.configureSaveGame({ projectId: "project", definition: options.definition ?? DEFINITION, storage });
  const enums = options.enumMembers ? { [MODE_GUID]: { name: "Mode", members: options.enumMembers } } : undefined;
  const structs = options.statsFields ? { [STATS_GUID]: { name: "Stats", fields: options.statsFields } } : undefined;
  await runtime.loadScripts(compileDocs([doc], { ...(enums ? { enums } : {}), ...(structs ? { structs } : {}) }));
  await runtime.realizePlayWorld();
  runtime.start();
  return {
    service,
    actor: () => runtime.getWorld().findActor("a0")!,
    diagnostics: () => runtime.getDiagnostics().entries().map((entry) => `${entry.severity} ${entry.code}: ${entry.message}`),
    stop: () => runtime.stop(),
  };
}

const MODE_GUID = "enum-mode";
const SLOW: EnumMember = { id: "m-slow", name: "Slow", value: 0 };
const FAST: EnumMember = { id: "m-fast", name: "Fast", value: 1 };
const MODE: GraphClassMember = { id: "var-mode", kind: "variable", name: "Mode", typeId: "enum", typeClassId: MODE_GUID, defaultValue: SLOW.id };
/** Save Data with an Enum field; the game's definition holds names (the editor translates its defaults). */
const PACE_DEFINITION: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "pace", name: "Pace", type: "enum", enumId: MODE_GUID, defaultValue: "Slow" }] };
const racer = (): ClassDoc => ({ name: "Hero", parent: "Actor", graph: { nodes: [beginPlay()], edges: [], members: [MODE], components: [saveComponent([MODE.id])] } });

/** Saves Mode and Save Data Pace as Fast while Mode is `[Slow, Fast]`, then loads into a session where Mode is `members`. */
async function saveModeThenLoad(members: EnumMember[]) {
  const storage = new MemoryStorage();
  const first = await session(racer(), storage, { definition: PACE_DEFINITION, enumMembers: [SLOW, FAST] });
  try {
    first.actor().setVariable("$Mode", "Fast");
    first.service.getSaveData().Pace = "Fast";
    expect((await first.service.saveGame()).ok).toBe(true);
  } finally { first.stop(); }
  const next = await session(racer(), storage, { definition: PACE_DEFINITION, enumMembers: members });
  return { next, result: await next.service.loadGame(), storage };
}

const STATS_GUID = "struct-stats";
const POWER: StructField = { id: "f-power", name: "Power", typeId: "int" };
const LUCK: StructField = { id: "f-luck", name: "Luck", typeId: "int" };
const STATS: GraphClassMember = { id: "var-stats", kind: "variable", name: "Stats", typeId: "struct", typeClassId: STATS_GUID, defaultValue: {} };
/** Save Data with a Structure field; the game's definition holds names (the editor translates its defaults). */
const BEST_DEFINITION: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "best", name: "Best", type: "struct", structId: STATS_GUID, defaultValue: {} }] };
const fighter = (): ClassDoc => ({ name: "Hero", parent: "Actor", graph: { nodes: [beginPlay()], edges: [], members: [STATS], components: [saveComponent([STATS.id])] } });

/** Saves Stats and Save Data Best as `{ Power: 7, Luck: 2 }` while Stats is `[Power, Luck]`, then loads where Stats is `fields`. */
async function saveStatsThenLoad(fields: StructField[]) {
  const storage = new MemoryStorage();
  const first = await session(fighter(), storage, { definition: BEST_DEFINITION, statsFields: [POWER, LUCK] });
  try {
    first.actor().setVariable("$Stats", { Power: 7, Luck: 2 });
    first.service.getSaveData().Best = { Power: 9, Luck: 1 };
    expect((await first.service.saveGame()).ok).toBe(true);
  } finally { first.stop(); }
  const next = await session(fighter(), storage, { definition: BEST_DEFINITION, statsFields: fields });
  return { next, result: await next.service.loadGame(), storage };
}

/** Saves Health 42 and Score 7 with `saved`, then loads with `loaded`; returns the loaded session (stop it). */
async function saveThenLoad(saved: ClassDoc, loaded: ClassDoc, storage = new MemoryStorage()) {
  const first = await session(saved, storage);
  try {
    first.actor().setVariable("$Health", 42);
    first.actor().setVariable("$Score", 7);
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
      expect(next.actor().getVariable("$Vitality")).toBe(42);
      expect(next.actor().getVariable("$Score")).toBe(7);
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
      expect(next.actor().getVariable("$Health")).toBe(42);
      expect(next.actor().getVariable("$Score")).toBe("none");
      expect(next.diagnostics()).toEqual([expect.stringMatching(/^warning save\.values_not_restored: .*Hero's Score saved value 7 is not a String any more; it uses the default\./)]);
    } finally { next.stop(); }
  });

  it("a saved value for a deleted variable is ignored, the load succeeds and it is reported once", async () => {
    const deleted = hero([HEALTH]);
    const { next, result } = await saveThenLoad(hero(), deleted);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("$Health")).toBe(42);
      expect(next.actor().getVariable("$Score")).toBeUndefined();
      expect(next.diagnostics()).toEqual([expect.stringMatching(new RegExp(`^warning save\\.values_not_restored: .*Hero no longer has the variable a saved value was for \\(${SCORE.id}\\); the value is ignored\\.`))]);
    } finally { next.stop(); }
  });

  it("an unticked Save Game variable no longer makes a save incompatible: its value is ignored and reported once", async () => {
    const unticked: ClassDoc = { ...hero(), graph: { ...hero().graph, components: [saveComponent([HEALTH.id])] } };
    const { next, result } = await saveThenLoad(hero(), unticked);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("$Health")).toBe(42);
      expect(next.actor().getVariable("$Score")).toBe(0);
      expect(next.diagnostics()).toEqual([expect.stringMatching(/^warning save\.values_not_restored: .*Hero no longer saves Score; its saved value is ignored\./)]);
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
      expect(next.actor().getVariable("$Vitality")).toBe(42);
      expect(next.actor().getVariable("$Score")).toBe(7);
    } finally { next.stop(); }
  });

  it("rename an Enum member: a saved game's Enum values still mean the same member", async () => {
    const { next, result, storage } = await saveModeThenLoad([SLOW, { ...FAST, name: "Quick" }]);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("$Mode")).toBe("Quick");
      expect(next.service.getSaveData().Pace).toBe("Quick");
      // The save file keys Enum values by member id, as documents do.
      const [file] = [...storage.files.values()];
      const body = JSON.parse(file!.slice(file!.indexOf("\n") + 1)) as { fields: Record<string, unknown>; state: { actors: Array<{ id: string; variables: Record<string, unknown> }> } };
      expect(body.fields).toEqual({ pace: FAST.id });
      expect(body.state.actors.find((actor) => actor.id === "a0")?.variables).toEqual({ [MODE.id]: FAST.id });
      expect(next.diagnostics()).toEqual([]);
    } finally { next.stop(); }
  });

  it("rename a Structure field: a saved game's Structure values keep the field's value under its new name", async () => {
    const { next, result, storage } = await saveStatsThenLoad([{ ...POWER, name: "Strength" }, LUCK]);
    try {
      expect(result.ok).toBe(true);
      // The game, Code and Log read field names.
      expect(next.actor().getVariable("$Stats")).toEqual({ Strength: 7, Luck: 2 });
      expect(next.service.getSaveData().Best).toEqual({ Strength: 9, Luck: 1 });
      // The save file keys Structure values by field id, as documents do.
      const [file] = [...storage.files.values()];
      const body = JSON.parse(file!.slice(file!.indexOf("\n") + 1)) as { fields: Record<string, unknown>; state: { actors: Array<{ id: string; variables: Record<string, unknown> }> } };
      expect(body.fields).toEqual({ best: { "f-power": 9, "f-luck": 1 } });
      expect(body.state.actors.find((actor) => actor.id === "a0")?.variables).toEqual({ [STATS.id]: { "f-power": 7, "f-luck": 2 } });
      expect(next.diagnostics()).toEqual([]);
    } finally { next.stop(); }
  });

  it("a saved Structure value loads after its Structure changed: a deleted field is dropped and reported, an added one takes its default", async () => {
    const MORALE: StructField = { id: "f-morale", name: "Morale", typeId: "int", defaultValue: 5 };
    const { next, result } = await saveStatsThenLoad([POWER, MORALE]);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("$Stats")).toEqual({ Power: 7, Morale: 5 });
      expect(next.service.getSaveData().Best).toEqual({ Power: 9, Morale: 5 });
      expect(next.diagnostics()).toEqual(expect.arrayContaining([
        expect.stringMatching(/^warning save\.values_not_restored: .*Hero's Stats saved value has fields its Structure no longer has \(Stats\.f-luck\); they are ignored\./),
        expect.stringMatching(/^warning save\.values_not_restored: .*Saved field “Best” has fields its Structure no longer has \(Stats\.f-luck\); they are ignored\./),
      ]));
    } finally { next.stop(); }
  });

  it("a saved Structure field value its retyped field no longer takes loads as the field's default and is reported", async () => {
    const { next, result } = await saveStatsThenLoad([{ ...POWER, typeId: "string", defaultValue: "none" }, LUCK]);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("$Stats")).toEqual({ Power: "none", Luck: 2 });
      expect(next.service.getSaveData().Best).toEqual({ Power: "none", Luck: 1 });
      expect(next.diagnostics()).toEqual(expect.arrayContaining([
        expect.stringMatching(/^warning save\.values_not_restored: .*Hero's Stats saved value has fields that no longer take their saved values \(Stats\.Power\); they use their defaults\./),
        expect.stringMatching(/^warning save\.values_not_restored: .*Saved field “Best” has fields that no longer take their saved values \(Stats\.Power\); they use their defaults\./),
      ]));
    } finally { next.stop(); }
  });

  it("delete an Enum member: a saved value naming it loads as the default and is reported", async () => {
    const { next, result } = await saveModeThenLoad([SLOW]);
    try {
      expect(result.ok).toBe(true);
      expect(next.actor().getVariable("$Mode")).toBe("Slow");
      expect(next.service.getSaveData().Pace).toBe("Slow");
      expect(next.diagnostics()).toEqual(expect.arrayContaining([
        expect.stringMatching(/^warning save\.values_not_restored: .*Hero's Mode saved value names an Enum member that no longer exists \(m-fast\); it uses the default\./),
        expect.stringMatching(/^warning save\.values_not_restored: .*Saved field “Pace” names an Enum member that no longer exists; it uses the default\./),
      ]));
    } finally { next.stop(); }
  });
});
