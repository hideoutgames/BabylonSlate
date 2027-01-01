import { describe, expect, it, vi } from "vitest";
import { SaveGameService, type SaveGameDefinition, type SaveGameStorage } from "@haptic/core";
import { Actor } from "@haptic/object-model";
import { compileGraph, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { ScriptHost, type ScriptHostServices } from "./script-host";

function storage(): SaveGameStorage {
  const files = new Map<string, string>();
  return { read: async (key) => files.get(key) ?? null, write: async (key, value) => { files.set(key, value); },
    remove: async (key) => { files.delete(key); }, list: async (prefix) => [...files.keys()].filter((key) => key.startsWith(prefix)),
    withLock: async (_key, operation) => operation() };
}
function services(extra: Partial<ScriptHostServices> = {}): ScriptHostServices {
  return { log: () => {}, print: () => {}, destroyActor: () => {}, delay: async () => {},
    executeConsoleCommand: () => ({ success: true, output: "" }), reportError: () => {}, ...extra };
}
const definition: SaveGameDefinition = { id: "progress", schemaVersion: 1, fields: [{ id: "coins", name: "Coins", type: "int", defaultValue: 0 }] };

describe("ScriptHost save APIs", () => {
  it("saves and reloads typed data through the same context, with explicit missing/deleted results", async () => {
    const host = new ScriptHost(services());
    const ctx = host.createContext(null, 0, 0);
    expect(await ctx.loadGame()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    host.setSaveGameService(new SaveGameService({ projectId: "project", definition, storage: storage() }));
    expect(await ctx.loadGame()).toMatchObject({ ok: false, error: { code: "missing" } });
    ctx.getSaveData<{ Coins: number }>().Coins = 21;
    expect(await ctx.saveGame({ slot: "checkpoint" })).toMatchObject({ ok: true, value: { slot: "checkpoint" } });
    expect(await ctx.newGame()).toMatchObject({ ok: true, value: { Coins: 0 } });
    expect(await ctx.loadGame({ slot: "checkpoint" })).toMatchObject({ ok: true });
    expect(ctx.getSaveData()).toEqual({ Coins: 21 });
    const saves = await ctx.listSaves();
    expect(saves.ok && saves.value.map((save) => save.slot)).toEqual(["checkpoint"]);
    expect(await ctx.deleteSave({ slot: "checkpoint" })).toEqual({ ok: true, value: undefined });
    expect(await ctx.loadGame({ slot: "checkpoint" })).toMatchObject({ ok: false, error: { code: "missing" } });
    expect(ctx.getSaveData()).toEqual({ Coins: 21 });
  });

  it("a compiled Save Game from the first one's Completed stores the value set after it, and the next Play loads it", async () => {
    const disk = storage();
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
      ({ id, typeId, properties, pins: registry.get(typeId)!.pins(properties), position: { x: 0, y: 0 } });
    const exec = (id: string, from: string, pin: string, to: string) => ({ id, sourceNodeId: from, sourcePinId: pin, targetNodeId: to, targetPinId: "execIn" });
    const field = { fieldId: "coins", fieldName: "Coins", typeId: "int" };
    // Play 1: Set Save Coins = 111, Save Game "A"; from its Completed, Set Save Coins = 222, Save Game "B".
    const saving: LogicGraph = { id: "saving", kind: "event", nodes: [node("begin", "flow.event.beginPlay"),
      node("set111", "saveGame.setField", { ...field, "default:value": 111 }), node("saveA", "saveGame.saveGame", { "default:slot": "A" }),
      node("set222", "saveGame.setField", { ...field, "default:value": 222 }), node("saveB", "saveGame.saveGame", { "default:slot": "B" }),
      node("done", "variables.set", { variableName: "Done", typeId: "bool", implicitSelf: true, "default:value": true })], edges: [
      exec("e1", "begin", "execOut", "set111"), exec("e2", "set111", "execOut", "saveA"), exec("e3", "saveA", "completed", "set222"),
      exec("e4", "set222", "execOut", "saveB"), exec("e5", "saveB", "completed", "done")] };
    const first = new ScriptHost(services({ saveGame: new SaveGameService({ projectId: "project", definition, storage: disk }) }));
    const compiledSaving = compileGraph(saving, { registry, assetGuid: "saving" });
    await first.load({ assetGuid: "saving", classId: "Saver", source: compiledSaving.source, anchors: compiledSaving.anchors, entryPoints: compiledSaving.entryPoints });
    const saver = new Actor({ classId: "Saver" });
    first.invokeEvent("Saver", "onBeginPlay", saver);
    await vi.waitFor(() => expect(saver.getVariable("$Done")).toBe(true));

    // Play 2: a new service on the same storage; Load Game "B", then Get Save Coins.
    const loading: LogicGraph = { id: "loading", kind: "event", nodes: [node("begin", "flow.event.beginPlay"),
      node("loadB", "saveGame.loadGame", { "default:slot": "B" }), node("get", "saveGame.getField", field),
      node("store", "variables.set", { variableName: "Loaded", typeId: "int", implicitSelf: true })], edges: [
      exec("e1", "begin", "execOut", "loadB"), exec("e2", "loadB", "completed", "store"),
      { id: "v", sourceNodeId: "get", sourcePinId: "value", targetNodeId: "store", targetPinId: "value" }] };
    const second = new ScriptHost(services({ saveGame: new SaveGameService({ projectId: "project", definition, storage: disk }) }));
    const compiledLoading = compileGraph(loading, { registry, assetGuid: "loading" });
    await second.load({ assetGuid: "loading", classId: "Loader", source: compiledLoading.source, anchors: compiledLoading.anchors, entryPoints: compiledLoading.entryPoints });
    const loader = new Actor({ classId: "Loader" });
    second.invokeEvent("Loader", "onBeginPlay", loader);
    await vi.waitFor(() => expect(loader.getVariable("$Loaded")).toBe(222));

    const slotA = new SaveGameService({ projectId: "project", definition, storage: disk });
    expect(await slotA.loadGame({ slot: "A" })).toMatchObject({ ok: true, value: { slot: "A", sequence: 1 } });
    expect(slotA.getSaveData()).toEqual({ Coins: 111 });
  });

  it("stores the values each Save Game had when it was called, in call order, even when issued in one tick", async () => {
    const disk = storage();
    const service = new SaveGameService({ projectId: "project", definition, storage: disk });
    const ctx = new ScriptHost(services({ saveGame: service })).createContext(null, 0, 0);
    // Set 1, save A, set 2, save B in the same tick: A holds 1 and B holds 2, though both write later.
    ctx.setSaveField("coins", 1, "int", "single");
    const toA = ctx.saveGame({ slot: "A" });
    ctx.setSaveField("coins", 2, "int", "single");
    const toB = ctx.saveGame({ slot: "B" });
    ctx.setSaveField("coins", 9, "int", "single");
    expect([(await toA).ok, (await toB).ok]).toEqual([true, true]);
    // The same slot twice: each holds its own call's value, and the later call is the newer generation.
    ctx.setSaveField("coins", 3, "int", "single");
    const pending = ctx.saveGame({ slot: "C" });
    ctx.setSaveField("coins", 4, "int", "single");
    const later = ctx.saveGame({ slot: "C" });
    expect(await pending).toMatchObject({ ok: true, value: { sequence: 1 } });
    expect(await later).toMatchObject({ ok: true, value: { sequence: 2 } });
    const reader = new SaveGameService({ projectId: "project", definition, storage: disk });
    const coinsIn = async (slot: string) => { expect((await reader.loadGame({ slot })).ok).toBe(true); return reader.getSaveData(); };
    expect(await coinsIn("A")).toEqual({ Coins: 1 });
    expect(await coinsIn("B")).toEqual({ Coins: 2 });
    expect(await coinsIn("C")).toEqual({ Coins: 4 });
  });

  it("refuses a Set Save Field value its field cannot hold without throwing, and keeps the field", () => {
    const logged: string[] = [];
    const service = new SaveGameService({ projectId: "project", definition, storage: storage() });
    const ctx = new ScriptHost(services({ saveGame: service, log: (severity, category, message) => logged.push(`${severity} ${category}: ${message}`) })).createContext(null, 0, 0);
    ctx.setSaveField("coins", 5, "int", "single");
    expect(() => ctx.setSaveField("coins", "lots", "string", "single")).not.toThrow();
    expect(service.getSaveData()).toEqual({ Coins: 5 });
    expect(logged).toEqual([expect.stringMatching(/^error Save Game: .*Coins/)]);
  });

  it("empties a Class, Asset or Actor Reference field set to none, as a pin and an unset variable hold it", () => {
    const logged: string[] = [];
    const references: SaveGameDefinition = { id: "references", schemaVersion: 1, fields: [
      { id: "class", name: "Class", type: "class", defaultValue: "Hero" }, { id: "skin", name: "Skin", type: "asset", defaultValue: "red" },
      { id: "skins", name: "Skins", type: "asset", container: "array", defaultValue: [] }, { id: "target", name: "Target", type: "actor", defaultValue: "hero" }] };
    const service = new SaveGameService({ projectId: "project", definition: references, storage: storage() });
    const ctx = new ScriptHost(services({ saveGame: service, log: (_severity, _category, message) => logged.push(message) })).createContext(null, 0, 0);
    ctx.setSaveField("class", "", "class", "single");
    ctx.setSaveField("skin", "", "asset", "single");
    ctx.setSaveField("skins", ["red", ""], "asset", "array");
    ctx.setSaveField("target", undefined, "actor", "single");
    expect(logged).toEqual([]);
    expect(service.getSaveData()).toEqual({ Class: null, Skin: null, Skins: ["red", null], Target: null });
  });

  it("ends a caller's graph when the caller is destroyed while Save Game writes", async () => {
    const host = new ScriptHost(services({ saveGame: new SaveGameService({ projectId: "project", definition, storage: storage() }) }));
    const hero = new Actor({ classId: "Hero", guid: "hero" });
    const waiting = host.createContext(hero, 0, 0).saveGame({ slot: "checkpoint" });

    hero.destroyed = true;

    await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
    // The save itself is not cancelled.
    expect(await host.createContext(null, 0, 0).loadGame({ slot: "checkpoint" })).toMatchObject({ ok: true });
  });

  it("maps typed actor fields through persistent IDs, including arrays and Map values", () => {
    const hero = new Actor({ classId: "Actor", guid: "runtime-hero" });
    const saveGame = new SaveGameService({ projectId: "project", storage: storage(), definition: { id: "party", schemaVersion: 1,
      fields: [
        { id: "members", name: "Party", type: "actor", container: "array", defaultValue: [] },
        { id: "posts", name: "Posts", type: "actor", container: "map", keyType: "string", defaultValue: [] },
      ] } });
    const ctx = new ScriptHost(services({ saveGame, getSaveActorId: () => "hero-stable", resolveSaveActor: (id) => id === "hero-stable" ? hero : undefined })).createContext(hero, 0, 0);
    ctx.setSaveField("members", [hero, null], "actor", "array");
    ctx.setSaveField("posts", new Map([["gate", hero], ["tower", null]]), "actor", "map");
    // Saved data holds plain entries; gameplay reads a Map of live actors.
    expect(ctx.getSaveData()).toEqual({ Party: ["hero-stable", null], Posts: [{ key: "gate", value: "hero-stable" }, { key: "tower", value: null }] });
    expect(ctx.getSaveField("members", "actor", "array")).toEqual([hero, null]);
    expect(ctx.getSaveField("posts", "actor", "map")).toEqual(new Map([["gate", hero], ["tower", null]]));
  });

  it.each([false, true])("runs compiled visual migration against staging and propagates errors (fail=%s)", async (fail) => {
    const disk = storage();
    const old = new SaveGameService({ projectId: "project", definition, storage: disk });
    old.getSaveData().Coins = 7;
    expect((await old.saveGame()).ok).toBe(true);
    const next = new SaveGameService({ projectId: "project", storage: disk, definition: { ...definition, schemaVersion: 2 } });
    const registry = createDefaultNodeRegistry();
    const node = (id: string, typeId: string, properties: Record<string, unknown> = {}): GraphNode =>
      ({ id, typeId, properties, pins: registry.get(typeId)!.pins(properties), position: { x: 0, y: 0 } });
    const graph: LogicGraph = { id: "migration", kind: "event", nodes: [node("event", "flow.event.saveMigration"),
      node("read", "saveGame.migrationGetField", { fieldId: "coins", typeId: "int" }),
      node("write", "saveGame.migrationSetField", { fieldId: "coins", typeId: "int" }),
      node("convert", "debug.executeScript", { inputs: [{ name: "old", type: { kind: "int" } }], outputs: [{ name: "next", type: { kind: "int" } }],
        body: fail ? "throw new Error('Cannot migrate');" : "next = old + 5;" })], edges: [
        { id: "run", sourceNodeId: "event", sourcePinId: "execOut", targetNodeId: "convert", targetPinId: "execIn" },
        { id: "read", sourceNodeId: "read", sourcePinId: "value", targetNodeId: "convert", targetPinId: "in_old" },
        { id: "write", sourceNodeId: "convert", sourcePinId: "execOut", targetNodeId: "write", targetPinId: "execIn" },
        { id: "value", sourceNodeId: "convert", sourcePinId: "out_next", targetNodeId: "write", targetPinId: "value" },
      ] };
    const compiled = compileGraph(graph, { registry, assetGuid: "migration" });
    const host = new ScriptHost(services({ saveGame: next }));
    await host.load({ assetGuid: "migration", classId: "Migrator", source: compiled.source, anchors: compiled.anchors, entryPoints: compiled.entryPoints });
    const ctx = host.createContext(new Actor({ classId: "Migrator" }), 0, 0);
    ctx.registerSaveMigration(1, "onSaveMigration");
    const result = await ctx.loadGame();
    expect(result.ok).toBe(!fail);
    expect(ctx.getSaveData()).toEqual({ Coins: fail ? 0 : 12 });
    expect((await old.loadGame()).ok).toBe(true);
    expect(old.getSaveData()).toEqual({ Coins: 7 });
  });

  it("hands a migration step to the object that registers it after its first owner was destroyed", async () => {
    const disk = storage();
    const previous = new SaveGameService({ projectId: "project", definition, storage: disk });
    previous.getSaveData().Coins = 8;
    expect((await previous.saveGame()).ok).toBe(true);
    const host = new ScriptHost(services({ saveGame: new SaveGameService({ projectId: "project", storage: disk, definition: { ...definition, schemaVersion: 2 } }) }));
    await host.load({ assetGuid: "migration", classId: "Migrator", anchors: [],
      entryPoints: [{ name: "migrate", event: "onSaveMigration", isAsync: false }],
      source: `export function migrate(ctx) { ctx.setSaveMigrationField('coins', ctx.getSaveMigrationField('coins') + ctx.self.getVariable('bonus')); }` });
    const first = new Actor({ classId: "Migrator", guid: "first" });
    const second = new Actor({ classId: "Migrator", guid: "second" });
    first.setVariable("bonus", 1);
    second.setVariable("bonus", 100);
    host.createContext(first, 0, 0).registerSaveMigration(1, "onSaveMigration");
    // A second live owner of the same step is refused.
    expect(() => host.createContext(second, 0, 0).registerSaveMigration(1, "onSaveMigration")).toThrow(/already registered/);

    // The Scene reloads: the first owner is destroyed and its replacement registers again.
    first.destroyed = true;
    const ctx = host.createContext(second, 0, 0);
    ctx.registerSaveMigration(1, "onSaveMigration");

    expect((await ctx.loadGame()).ok).toBe(true);
    expect(ctx.getSaveData()).toEqual({ Coins: 108 });
  });

  it.each([false, true])("preserves staged fields through nested async functions and aborts their errors (fail=%s)", async (fail) => {
    const disk = storage();
    const previous = new SaveGameService({ projectId: "project", definition, storage: disk });
    previous.getSaveData().Coins = 8;
    expect((await previous.saveGame()).ok).toBe(true);
    const next = new SaveGameService({ projectId: "project", storage: disk, definition: { ...definition, schemaVersion: 2 } });
    const host = new ScriptHost(services({ saveGame: next }));
    await host.load({ assetGuid: "migration-functions", classId: "Migrator", anchors: [],
      entryPoints: [{ name: "migrate", event: "onSaveMigration", isAsync: true }, { name: "convert", isAsync: true }],
      source: `export async function migrate(ctx) { await ctx.invokeFunction(ctx.self, 'convert', {}); }
        export async function convert(ctx) {
          await Promise.resolve();
          ctx.setSaveMigrationField('coins', ctx.getSaveMigrationField('coins') * 2);
          ${fail ? "throw new Error('Conversion failed');" : ""}
          return {};
        }`,
    });
    const ctx = host.createContext(new Actor({ classId: "Migrator" }), 0, 0);
    ctx.registerSaveMigration(1, "onSaveMigration");
    expect((await ctx.loadGame()).ok).toBe(!fail);
    expect(ctx.getSaveData()).toEqual({ Coins: fail ? 0 : 16 });
    expect((await previous.loadGame()).ok).toBe(true);
    expect(previous.getSaveData()).toEqual({ Coins: 8 });
  });

  it("empties a reference a migration sets to none, so the save still loads", async () => {
    const disk = storage();
    const schema: SaveGameDefinition = { id: "look", schemaVersion: 1, fields: [{ id: "skin", name: "Skin", type: "asset", defaultValue: "red" },
      { id: "owned", name: "Owned", type: "asset", container: "map", keyType: "string", defaultValue: [] }] };
    expect((await new SaveGameService({ projectId: "project", definition: schema, storage: disk }).saveGame()).ok).toBe(true);
    const saveGame = new SaveGameService({ projectId: "project", storage: disk, definition: { ...schema, schemaVersion: 2 } });
    const host = new ScriptHost(services({ saveGame }));
    await host.load({ assetGuid: "migration-none", classId: "Migrator", anchors: [], entryPoints: [{ name: "migrate", event: "onSaveMigration", isAsync: false }],
      source: `export function migrate(ctx) {
        ctx.setSaveMigrationField("skin", "", "asset", "single");
        ctx.setSaveMigrationField("owned", new Map([["hat", ""]]), "asset", "map");
      }` });
    const ctx = host.createContext(new Actor({ classId: "Migrator" }), 0, 0);
    ctx.registerSaveMigration(1, "onSaveMigration");
    expect(await ctx.loadGame()).toMatchObject({ ok: true });
    expect(ctx.getSaveData()).toEqual({ Skin: null, Owned: [{ key: "hat", value: null }] });
  });

  it("keeps actor identities intact in visual migrations before spawned actors exist", async () => {
    const disk = storage();
    const schema: SaveGameDefinition = { id: "party", schemaVersion: 1,
      fields: [{ id: "party-id", name: "Party", type: "actor", container: "array", defaultValue: ["companion", null] }] };
    const previous = new SaveGameService({ projectId: "project", definition: schema, storage: disk });
    expect((await previous.saveGame()).ok).toBe(true);
    const saveGame = new SaveGameService({ projectId: "project", storage: disk, definition: { ...schema, schemaVersion: 2 } });
    const host = new ScriptHost(services({ saveGame }));
    await host.load({ assetGuid: "migration-refs", classId: "Migrator", anchors: [],
      entryPoints: [{ name: "migrate", event: "onSaveMigration", isAsync: false }],
      source: `export function migrate(ctx) {
        const identities = ctx.getSaveMigrationField('party-id', 'actor', 'array');
        ctx.setSaveMigrationField('party-id', identities, 'actor', 'array');
      }`,
    });
    const ctx = host.createContext(new Actor({ classId: "Migrator" }), 0, 0);
    ctx.registerSaveMigration(1, "onSaveMigration");
    expect((await ctx.loadGame()).ok).toBe(true);
    expect(ctx.getSaveData()).toEqual({ Party: ["companion", null] });
    const pin = createDefaultNodeRegistry().get("saveGame.migrationGetField")!.pins({ fieldId: "party-id", typeId: "actor", container: "array" }).find((entry) => entry.id === "value");
    expect(pin?.type).toEqual({ kind: "array", element: { kind: "string" } });
  });
});
