/**
 * Save Games in Code: a field is read and written by its name with `Engine.SaveGame.getSaveField` and `setSaveField`,
 * which do what the field's Get and Set Save nodes do, and a class migrates an older save in its `saveMigration`
 * method with `getMigrationField` and `setMigrationField`, as a graph does in Event On Save Migration. Each run case
 * plays the Code class and the equivalent graph Class on the same in-memory saves and compares what both observe.
 */
import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, type SaveGameDefinition, type SaveGameStorage } from "@haptic/core";
import { codeBaseMembersFor, ENGINE_CODE_BASE_CLASSES, engineClassAncestry } from "@haptic/object-model";
import { createInProcessRuntime, type RuntimeDriver } from "@haptic/runtime";
import { compileGraph, type GraphEdge, type GraphNode } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { codeNodeApi } from "./code-api";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith } from "../services/code-compiler";
import { docsCodeBlock } from "../testing/code-docs-examples";

type CodeDoc = { name: string; parent: string; source: string };

async function compiled(docs: readonly CodeDoc[]): Promise<ScriptBundleEntry[]> {
  const tools = await loadCodeTools();
  const parents = new Map(docs.map((doc) => [doc.name, doc.parent]));
  const { bundles, diagnostics } = await compileCodeDocumentsWith(tools, docs.map((doc) => ({ path: `assets/${doc.name}.code.hasset`, parentClassId: doc.parent, content: { source: doc.source } })),
    { parentOf: (id) => parents.get(id) ?? null, codeClassIds: new Set(parents.keys()) });
  expect(diagnostics).toEqual([]);
  return bundles.map((bundle) => ({ ...bundle, assetGuid: bundle.assetGuid.replace(/\W/g, "-") }));
}

const registry = createDefaultNodeRegistry();

function node(id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode {
  return { id, typeId, position: { x: 0, y: 0 }, pins: registry.get(typeId)!.pins(properties), properties };
}

function wire(sourceNodeId: string, sourcePinId: string, targetNodeId: string, targetPinId: string): GraphEdge {
  return { id: `${sourceNodeId}.${sourcePinId}>${targetNodeId}.${targetPinId}`, sourceNodeId, sourcePinId, targetNodeId, targetPinId };
}

function graphClass(classId: string, nodes: GraphNode[], edges: GraphEdge[]): ScriptBundleEntry {
  const result = compileGraph({ id: classId, kind: "event", nodes, edges }, { assetGuid: `graph-${classId}`, registry, className: classId });
  return { assetGuid: `graph-${classId}`, classId, parentClassId: "Actor", source: result.source, anchors: result.anchors, entryPoints: result.entryPoints } as ScriptBundleEntry;
}

class MemoryStorage implements SaveGameStorage {
  readonly files = new Map<string, string>();
  async read(key: string) { return this.files.get(key) ?? null; }
  async write(key: string, text: string) { this.files.set(key, text); }
  async remove(key: string) { this.files.delete(key); }
  async list(prefix: string) { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  async withLock<T>(_key: string, operation: () => Promise<T>) { return operation(); }
}

const COINS = { id: "coins-id", name: "Coins", type: "int", defaultValue: 0 } as const;
const VERSION_1: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ ...COINS }] };
const VERSION_2: SaveGameDefinition = { ...VERSION_1, schemaVersion: 2 };

const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise((resolve) => setTimeout(resolve, 0)); };

/** One Play session on `storage` with `definition` as the default Save Game: spawns `classId` (or makes it the Game Instance) and lets it run. */
async function play(scripts: ScriptBundleEntry[], classId: string, storage: MemoryStorage, definition: SaveGameDefinition, gameInstance = false, playSceneGuid = "scene") {
  const commands: CommandMessage[] = [];
  const runtime: RuntimeDriver = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command), playSceneGuid, playScene: createDefaultScene(),
    ...(gameInstance ? { gameInstanceClass: classId } : {}),
  });
  runtime.configureSaveGame({ projectId: "project", definition, storage });
  await runtime.loadScripts(scripts);
  await runtime.realizePlayWorld();
  runtime.start();
  try {
    if (!gameInstance) runtime.spawnScriptedActor({ classId });
    for (let index = 0; index < 20; index++) {
      runtime.tick();
      await settle();
    }
    return {
      lines: commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
      errors: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []),
    };
  } finally {
    runtime.stop();
  }
}

/** A version 1 save of Coins `coins` in `storage`, written by a session of its own. */
async function savedAtVersion1(storage: MemoryStorage, coins: number): Promise<void> {
  const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid: "scene", playScene: createDefaultScene() });
  const service = runtime.configureSaveGame({ projectId: "project", definition: VERSION_1, storage });
  await runtime.realizePlayWorld();
  runtime.start();
  try {
    service.getSaveData().Coins = coins;
    expect((await service.saveGame()).ok).toBe(true);
  } finally {
    runtime.stop();
  }
}

const COINS_FIELD = { fieldId: COINS.id, fieldName: COINS.name, typeId: "int" };

/** Begin Play: New Game, Set Save Coins 7, Save Game, New Game, Log Get Save Coins, Load Game, Log Get Save Coins. */
function graphSaver(): ScriptBundleEntry {
  return graphClass("GraphSaver", [
    node("begin", "flow.event.beginPlay"),
    node("new", "saveGame.newGame"),
    node("set", "saveGame.setField", { ...COINS_FIELD, "default:value": 7 }),
    node("save", "saveGame.saveGame"),
    node("again", "saveGame.newGame"),
    node("before", "debug.log", { category: "Code" }), node("readBefore", "saveGame.getField", COINS_FIELD),
    node("load", "saveGame.loadGame"),
    node("after", "debug.log", { category: "Code" }), node("readAfter", "saveGame.getField", COINS_FIELD),
  ], [
    wire("begin", "execOut", "new", "execIn"), wire("new", "completed", "set", "execIn"), wire("set", "execOut", "save", "execIn"),
    wire("save", "completed", "again", "execIn"), wire("again", "completed", "before", "execIn"), wire("readBefore", "value", "before", "message"),
    wire("before", "execOut", "load", "execIn"), wire("load", "completed", "after", "execIn"), wire("readAfter", "value", "after", "message"),
  ]);
}

const CODE_SAVER: CodeDoc = { name: "CodeSaver", parent: "Actor", source: `export default class CodeSaver extends Actor {
  override async beginPlay() {
    await Engine.SaveGame.newGame();
    Engine.SaveGame.setSaveField("Coins", 7);
    await Engine.SaveGame.saveGame();
    await Engine.SaveGame.newGame();
    this.log(Engine.SaveGame.getSaveField("Coins"));
    await Engine.SaveGame.loadGame();
    this.log(Engine.SaveGame.getSaveField("Coins"));
  }
}
` };

/** Begin Play: Register Save Migration from 1, Load Game, Log Get Save Coins; On Save Migration adds 5 to Coins. */
function graphMigrator(): ScriptBundleEntry {
  return graphClass("GraphMigrator", [
    node("begin", "flow.event.beginPlay"),
    node("register", "saveGame.registerMigration", { "default:fromVersion": 1 }),
    node("load", "saveGame.loadGame"),
    node("log", "debug.log", { category: "Code" }), node("read", "saveGame.getField", COINS_FIELD),
    node("migrate", "flow.event.saveMigration"),
    node("version", "debug.log", { category: "Code" }),
    node("old", "saveGame.migrationGetField", COINS_FIELD),
    node("add", "math.add", { aType: "int", bType: "int", "default:b": 5 }),
    node("write", "saveGame.migrationSetField", COINS_FIELD),
  ], [
    wire("begin", "execOut", "register", "execIn"), wire("register", "execOut", "load", "execIn"),
    wire("load", "completed", "log", "execIn"), wire("read", "value", "log", "message"),
    wire("migrate", "execOut", "version", "execIn"), wire("migrate", "fromVersion", "version", "message"),
    wire("version", "execOut", "write", "execIn"), wire("old", "value", "add", "a"), wire("add", "out", "write", "value"),
  ]);
}

const CODE_MIGRATOR: CodeDoc = { name: "CodeMigrator", parent: "Actor", source: `export default class CodeMigrator extends Actor {
  override async beginPlay() {
    Engine.SaveGame.registerSaveMigration(1);
    await Engine.SaveGame.loadGame();
    this.log(Engine.SaveGame.getSaveField("Coins"));
  }
  override saveMigration(fromVersion: number) {
    this.log(fromVersion);
    Engine.SaveGame.setMigrationField("Coins", Engine.SaveGame.getMigrationField<number>("Coins") + 5);
  }
}
` };

describe("Save Games from Code", () => {
  it("write a field by its name, save, start a new game, load and read it back, as the field's Set and Get Save nodes do", async () => {
    const graph = await play([graphSaver()], "GraphSaver", new MemoryStorage(), VERSION_1);
    const code = await play(await compiled([CODE_SAVER]), "CodeSaver", new MemoryStorage(), VERSION_1);
    expect(graph.errors).toEqual([]);
    expect(code.errors).toEqual([]);
    expect(code.lines).toEqual(["0", "7"]);
    expect(code.lines).toEqual(graph.lines);
  }, 30_000);

  it("refuse a field the Save Game does not have, with the error the node reports, and store nothing", async () => {
    const graph = await play([graphClass("GraphTypo", [
      node("begin", "flow.event.beginPlay"),
      node("set", "saveGame.setField", { "default:fieldId": "Gems", "default:value": 1 }),
      node("log", "debug.log", { category: "Code", "default:message": "after" }),
    ], [wire("begin", "execOut", "set", "execIn"), wire("set", "execOut", "log", "execIn")])], "GraphTypo", new MemoryStorage(), VERSION_1);
    const code = await play(await compiled([{ name: "CodeTypo", parent: "Actor", source: `export default class CodeTypo extends Actor {
  override beginPlay() {
    Engine.SaveGame.setSaveField("Gems", 1);
    this.log("after");
  }
}
` }]), "CodeTypo", new MemoryStorage(), VERSION_1);
    expect(graph.lines).toEqual([]);
    expect(code.lines).toEqual([]);
    expect(graph.errors).toEqual(["Unknown save field: Gems"]);
    expect(code.errors).toEqual(graph.errors);
  });

  it("keep Get Save Data as the live record by field name, which Save Game checks only when it saves", async () => {
    const code = await play(await compiled([{ name: "Direct", parent: "Actor", source: `export default class Direct extends Actor {
  override async beginPlay() {
    await Engine.SaveGame.newGame();
    const data = Engine.SaveGame.getSaveData();
    Engine.SaveGame.setSaveField("Coins", 3);
    this.log(data.Coins);
    data.Coins = 7;
    this.log((await Engine.SaveGame.saveGame()).errorCode === "");
    data.Coins = "seven";
    this.log((await Engine.SaveGame.saveGame()).errorCode);
    await Engine.SaveGame.loadGame();
    this.log(Engine.SaveGame.getSaveField("Coins"));
  }
}
` }]), "Direct", new MemoryStorage(), VERSION_1);
    expect(code.errors).toEqual([]);
    expect(code.lines).toEqual(["3", "true", "invalid", "7"]);
  });

  it("give a copy of a field's value, which code may change without changing the save", async () => {
    const home = { id: "home-id", name: "Home", type: "vector3", defaultValue: { x: 1, y: 0, z: 0 } } as const;
    const code = await play(await compiled([{ name: "Homing", parent: "Actor", source: `export default class Homing extends Actor {
  override async beginPlay() {
    await Engine.SaveGame.newGame();
    const home = Engine.SaveGame.getSaveField<Vector3>("Home");
    home.x += 1;
    this.log(home.x, Engine.SaveGame.getSaveField<Vector3>("Home").x);
  }
}
` }]), "Homing", new MemoryStorage(), { ...VERSION_1, fields: [home] });
    expect(code.errors).toEqual([]);
    expect(code.lines).toEqual(["2 1"]);
  });

  it("migrate an older save in saveMigration as a graph's Event On Save Migration does, with From Version", async () => {
    const graphStorage = new MemoryStorage();
    await savedAtVersion1(graphStorage, 7);
    const graph = await play([graphMigrator()], "GraphMigrator", graphStorage, VERSION_2);
    const codeStorage = new MemoryStorage();
    await savedAtVersion1(codeStorage, 7);
    const code = await play(await compiled([CODE_MIGRATOR]), "CodeMigrator", codeStorage, VERSION_2);
    expect(graph.errors).toEqual([]);
    expect(code.errors).toEqual([]);
    expect(code.lines).toEqual(["1", "12"]);
    expect(code.lines).toEqual(graph.lines);
  });

  it("cancel the load and keep the original save when saveMigration throws, as an error in the graph event does", async () => {
    const storage = new MemoryStorage();
    await savedAtVersion1(storage, 7);
    const code = await play(await compiled([{ name: "Failing", parent: "Actor", source: `export default class Failing extends Actor {
  override async beginPlay() {
    Engine.SaveGame.registerSaveMigration(1);
    const result = await Engine.SaveGame.loadGame();
    this.log(result.errorCode, Engine.SaveGame.getSaveField("Coins"));
  }
  override saveMigration(fromVersion: number) {
    throw new Error("cannot migrate");
  }
}
` }]), "Failing", storage, VERSION_2);
    expect(code.lines).toEqual(["incompatible 0"]);
  });

  it("give saveMigration to the bases whose objects can own a migration step, outside new assets' templates", () => {
    const owners = ENGINE_CODE_BASE_CLASSES.filter((base) => codeBaseMembersFor(base).members.some((member) => member.name === "saveMigration"));
    const objectRoots = ["Actor", "ActorComponent", "GameInstance", "GameSubsystem", "SceneSubsystem"];
    expect(owners).toEqual(ENGINE_CODE_BASE_CLASSES.filter((base) => base === "Object" || engineClassAncestry(base).some((id) => objectRoots.includes(id))));
    expect(owners).toEqual(expect.arrayContaining(["Object", "Actor", "SceneLayerActor", "ActorComponent", "GameInstance", "GameSubsystem", "SceneSubsystem"]));
    for (const base of ["FunctionLibrary", "EditorFunctionLibrary", "DebugCommand", "EditorUtilityObject", "BTTask", "BTDecorator", "BTService", "CustomEasingCurve"]) {
      expect(owners, base).not.toContain(base);
    }
    const member = codeBaseMembersFor("GameInstance").members.find((entry) => entry.name === "saveMigration")!;
    expect(member).toMatchObject({ kind: "event", entry: "onSaveMigration", eventType: "flow.event.saveMigration", template: false,
      params: [{ name: "fromVersion", type: "number", source: { kind: "arg", key: "fromVersion" } }] });
  });

  it("name the hand-written functions where their nodes are excluded", () => {
    const api = codeNodeApi();
    const reasons = Object.fromEntries(api.excluded.filter((entry) => entry.id.startsWith("saveGame.")).map((entry) => [entry.id, entry.reason]));
    expect(reasons).toEqual({
      "saveGame.isLoading": "It answers by the output that runs: use Engine.SaveGame.isLoading (hand-written), which returns a Bool.",
      "saveGame.getField": "Its field is set up in the node: use Engine.SaveGame.getSaveField (hand-written), which takes the field's name.",
      "saveGame.setField": "Its field is set up in the node: use Engine.SaveGame.setSaveField (hand-written), which takes the field's name.",
      "saveGame.migrationGetField": "Its field is set up in the node: use Engine.SaveGame.getMigrationField (hand-written), which takes the field's name.",
      "saveGame.migrationSetField": "Its field is set up in the node: use Engine.SaveGame.setMigrationField (hand-written), which takes the field's name.",
    });
  });

  it("runs the Save games example of the Classes in Code page as it says", async () => {
    const example = docsCodeBlock("scripting/code.md › Save games in code › 1");
    const storage = new MemoryStorage();
    await savedAtVersion1(storage, 7);
    const code = await play(await compiled([{ name: "Progress", parent: "GameInstance", source: example }]), "Progress", storage, VERSION_2, true);
    expect(code.errors).toEqual([]);
    // The version 1 save's 7 coins, counted in hundreds then.
    expect(code.lines).toEqual(["coins 700"]);
  });

  it("tells from isLoading that a load is running, and not after an await", async () => {
    const source = `export default class Progress extends GameInstance {
  override async gameLoaded() {
    this.log("in the event", Engine.SaveGame.isLoading());
    await Engine.Timers.delay(0.01);
    this.log("later", Engine.SaveGame.isLoading());
  }

  override async init() {
    this.log("at the start", Engine.SaveGame.isLoading());
    await Engine.SaveGame.loadGame();
    this.log("completed", Engine.SaveGame.isLoading());
  }
}`, storage = new MemoryStorage();
    await savedAtVersion1(storage, 7);
    const code = await play(await compiled([{ name: "Progress", parent: "GameInstance", source }]), "Progress", storage, VERSION_1, true);
    expect(code.errors).toEqual([]);
    expect(code.lines.slice(0, 2)).toEqual(["at the start false", "in the event true"]);
    expect(code.lines.slice(2).sort()).toEqual(["completed false", "later false"]);
  });

  it("runs the several levels example of the Classes in Code page: the fields load in Level 1, then the actors in the saved Level 2", async () => {
    const level = (x: number) => {
      const scene = createDefaultScene();
      const hero = createActor("hero", "Hero", { components: [{ id: "save", classId: "SaveGameComponent", properties: {} }] });
      hero.transform.position = [x, 0, 0];
      scene.actors = [hero];
      return scene;
    };
    const storage = new MemoryStorage();
    const session = (playSceneGuid: string, gameInstanceClass?: string) => {
      const runtime = createInProcessRuntime({ seed: 1, preferSoftwarePhysics: true, playSceneGuid, playScene: level(1), sceneLibrary: { "level-2": level(2) }, ...(gameInstanceClass ? { gameInstanceClass } : {}) });
      return { runtime, service: runtime.configureSaveGame({ projectId: "project", definition: VERSION_1, storage }), hero: () => runtime.getWorld().findActor("hero")! };
    };
    const saved = session("level-2");
    try {
      await saved.runtime.realizePlayWorld();
      saved.runtime.start();
      saved.service.getSaveData().Coins = 7;
      saved.hero().transform.position.x = 42;
      expect(await saved.service.saveGame()).toMatchObject({ ok: true });
    } finally {
      saved.runtime.stop();
    }
    const example = docsCodeBlock("scripting/code.md › Save games in code › 2");
    const scripts = await compiled([{ name: "Levels", parent: "GameInstance", source: example }]);
    const game = session("level-1", "Levels");
    try {
      await game.runtime.loadScripts(scripts);
      await game.runtime.realizePlayWorld();
      game.runtime.start();
      const placed = game.hero();
      for (let index = 0; index < 20; index++) {
        game.runtime.tick();
        await settle();
      }
      // Level 1's Hero went with its Scene, unmoved by the first load.
      expect(placed.transform.position.x).toBe(1);
      expect(game.hero()).not.toBe(placed);
      expect(game.hero().transform.position.x).toBe(42);
      expect(game.service.getSaveData().Coins).toBe(7);
    } finally {
      game.runtime.stop();
    }
  });

  it("report the saved Scene and whether its actors were restored, as the Load Game node does", async () => {
    const report = { name: "Report", parent: "Actor", source: `export default class Report extends Actor {
  override async beginPlay() {
    const loaded = await Engine.SaveGame.loadGame();
    this.log(loaded.errorCode === "", loaded.actorsRestored, loaded.savedScene, Object.keys(loaded.save).includes("savedScene"));
  }
}
` };
    const storage = new MemoryStorage();
    await savedAtVersion1(storage, 7);
    const scripts = await compiled([report]);
    expect((await play(scripts, "Report", storage, VERSION_1)).lines).toEqual(["true true scene false"]);
    expect((await play(scripts, "Report", storage, VERSION_1, false, "other-scene")).lines).toEqual(["true false scene false"]);
    expect((await play(scripts, "Report", new MemoryStorage(), VERSION_1)).lines).toEqual(["false false  false"]);
  });
});
