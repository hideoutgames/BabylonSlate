import { describe, expect, it } from "vitest";
import {
  SaveGameError,
  cloneSaveGameValue,
  createSaveGameData,
  generateSaveGameTypes,
  validateSaveGameDefinition,
  type SaveGameDefinition,
  type SaveGameValue,
  type SaveGameStorage,
  type SaveGameServiceOptions,
} from "./save-game";
import { SaveGameService } from "./save-game-service";

const definition: SaveGameDefinition = {
  id: "progress-definition", schemaVersion: 1,
  fields: [
    { id: "coins-id", name: "coins", type: "int", defaultValue: 0 },
    { id: "spawn-id", name: "spawn", type: "vector3", defaultValue: { x: 0, y: 1, z: 0 } },
    { id: "items-id", name: "items", type: "asset", container: "array", defaultValue: [] },
  ],
};

/** Actual mutable boundary lets tests interrupt writes and contend on one store. */
class FaultStorage implements SaveGameStorage {
  readonly files = new Map<string, string>();
  private readonly locks = new Map<string, Promise<unknown>>();
  failWrite: "torn" | "full" | "silent" | null = null;
  failRead = false;
  async read(key: string): Promise<string | null> {
    if (this.failRead) throw new Error("Storage disconnected");
    return this.files.get(key) ?? null;
  }
  async write(key: string, text: string): Promise<void> {
    const fail = this.failWrite;
    this.failWrite = null;
    if (fail === "full") throw new DOMException("Disk full", "QuotaExceededError");
    if (fail === "torn" || fail === "silent") {
      this.files.set(key, text.slice(0, 20));
      if (fail === "torn") throw new Error("Interrupted write");
      return;
    }
    this.files.set(key, text);
  }
  async remove(key: string): Promise<void> { this.files.delete(key); }
  async list(prefix: string): Promise<string[]> { return [...this.files.keys()].filter((key) => key.startsWith(prefix)); }
  withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const pending = (this.locks.get(key) ?? Promise.resolve()).then(operation);
    this.locks.set(key, pending.then(() => undefined, () => undefined));
    return pending;
  }
}

function make(storage = new FaultStorage(), extra: Partial<SaveGameServiceOptions> = {}) {
  return new SaveGameService({ projectId: "sample-project", definition, storage, ...extra });
}
function generationKey(storage: FaultStorage, name: "a" | "b") {
  return [...storage.files.keys()].find((key) => key.endsWith(`generation-${name}.save`))!;
}

/** Model an independently produced, checksummed save file: a `haptic-save <format> <sha256>` line, then the body. */
async function saveFile(formatVersion: number, body: string): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(body));
  return `haptic-save ${formatVersion} ${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("")}\n${body}`;
}
function saveBody(text: string): Record<string, unknown> {
  return JSON.parse(text.slice(text.indexOf("\n") + 1));
}
async function editPayload(text: string, change: (payload: Record<string, unknown>) => void): Promise<string> {
  const payload = saveBody(text);
  change(payload);
  return saveFile(1, JSON.stringify(payload));
}

// The storage double is the sole mock boundary; every result passes real schema,
// checksum, generation selection, operation queue and migration code.
describe("SaveGameService recovery and lifecycle", () => {
  it("captures a detached snapshot at the boundary and applies staged state before notification", async () => {
    const storage = new FaultStorage();
    let paused = false;
    let world = { x: 10 };
    let loadedCoins: unknown;
    const service = make(storage, {
      atBoundary: async (operation) => { paused = true; try { return await operation(); } finally { paused = false; } },
      captureState: () => { expect(paused).toBe(true); return world; },
      stageState: (snapshot) => { expect(paused).toBe(false); expect(world.x).toBe(99); return snapshot; },
      applyState: (snapshot) => { expect(paused).toBe(true); world = snapshot as { x: number }; },
      onGameLoaded: () => { expect(paused).toBe(true); loadedCoins = service.getSaveData().coins; },
      encode: async (snapshot) => {
        expect(paused).toBe(false);
        world.x = 99;
        service.getSaveData().coins = 77;
        return JSON.stringify(snapshot);
      },
    });
    const data = service.getSaveData();
    data.coins = 42;
    expect(await service.saveGame()).toMatchObject({ ok: true, value: { sequence: 1 } });
    expect(await service.loadGame()).toMatchObject({ ok: true, value: { recovered: false } });
    expect(service.getSaveData()).toBe(data);
    expect(data.coins).toBe(42);
    expect(world).toEqual({ x: 10 });
    expect(loadedCoins).toBe(42);
  });

  it("recovers the last committed state after an interrupted replacement and can save again", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    service.getSaveData().coins = 10;
    await service.saveGame();
    service.getSaveData().coins = 20;
    await service.saveGame();
    service.getSaveData().coins = 30;
    storage.failWrite = "torn";
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    expect(await service.loadGame()).toMatchObject({ ok: true, value: { recovered: true } });
    expect(service.getSaveData().coins).toBe(20);
    service.getSaveData().coins = 40;
    expect(await service.saveGame()).toMatchObject({ ok: true, value: { sequence: 3 } });
    const reopened = make(storage);
    expect(await reopened.loadGame()).toMatchObject({ ok: true, value: { recovered: false } });
    expect(reopened.getSaveData().coins).toBe(40);
  });

  it("asks for both generations of a slot at once, so a slow host answers a load in one round trip", async () => {
    const storage = new FaultStorage();
    await make(storage).saveGame();
    const asked: string[] = [];
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => { answer = resolve; });
    const read = storage.read.bind(storage);
    storage.read = async (key) => { asked.push(key.split("/").at(-1)!); await answered; return read(key); };
    const loading = make(storage).loadGame();
    await expect.poll(() => asked.length).toBeGreaterThan(0);
    expect(asked).toEqual(["generation-a.save", "generation-b.save"]);
    answer();
    expect((await loading).ok).toBe(true);
  });

  it("detects silent storage damage before reporting success and preserves the other generation", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    service.getSaveData().coins = 8;
    await service.saveGame();
    service.getSaveData().coins = 99;
    storage.failWrite = "silent";
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "corrupt" } });
    expect(await service.loadGame()).toMatchObject({ ok: true, value: { recovered: true } });
    expect(service.getSaveData().coins).toBe(8);
  });

  it("rejects checksum tampering and exposes damaged slots without silently creating new data", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "missing" } });
    await service.saveGame();
    const key = generationKey(storage, "a");
    storage.files.set(key, storage.files.get(key)!.replace("\"coins-id\":0", "\"coins-id\":999"));
    const damaged = storage.files.get(key);
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "corrupt" } });
    expect(await service.listSaves()).toMatchObject({ ok: true, value: [{ slot: "default", status: "corrupt" }] });
    await service.newGame();
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "corrupt" } });
    expect(storage.files.get(key)).toBe(damaged);
    expect(await service.deleteSave()).toEqual({ ok: true, value: undefined });
    expect(await service.saveGame()).toMatchObject({ ok: true });
  });

  it("distinguishes full and unavailable storage without losing an existing save or treating errors as missing", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    service.getSaveData().coins = 12;
    await service.saveGame();
    storage.failWrite = "full";
    service.getSaveData().coins = 99;
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "storage-full" } });
    storage.failRead = true;
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "unavailable" } });
    storage.failRead = false;
    expect(await service.loadGame()).toMatchObject({ ok: true });
    expect(service.getSaveData().coins).toBe(12);
  });

  it("serializes concurrent service instances so every successful write advances the generation", async () => {
    const storage = new FaultStorage();
    const first = make(storage);
    const second = make(storage);
    first.getSaveData().coins = 1;
    second.getSaveData().coins = 2;
    const results = await Promise.all([first.saveGame(), second.saveGame(), first.saveGame(), second.saveGame()]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.map((result) => result.ok ? result.value.sequence : 0).sort()).toEqual([1, 2, 3, 4]);
    expect(await make(storage).loadGame()).toMatchObject({ ok: true, value: { sequence: 4 } });
    expect(storage.files.size).toBe(2);
  });

  it("never falls back over a newer incompatible schema or overwrites it from an older game", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    await service.saveGame();
    await service.saveGame();
    const key = generationKey(storage, "b");
    storage.files.set(key, await editPayload(storage.files.get(key)!, (payload) => { payload.schemaVersion = 2; }));
    const before = [...storage.files];
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(await service.listSaves()).toMatchObject({ ok: true, value: [{ status: "incompatible", schemaVersion: 2 }] });
    expect([...storage.files]).toEqual(before);
  });

  it("keeps unsupported formats intact even when another generation is readable", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    await service.saveGame();
    await service.saveGame();
    const key = generationKey(storage, "b");
    storage.files.set(key, await saveFile(200, JSON.stringify(saveBody(storage.files.get(key)!))));
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
  });

  it("validates typed actor IDs in the captured field snapshot before writing", async () => {
    const storage = new FaultStorage();
    const service = make(storage, {
      definition: { id: "actor-progress", schemaVersion: 1, fields: [{ id: "owner-id", name: "owner", type: "actor", defaultValue: null }] },
      captureState: (data) => {
        expect(data).not.toBe(service.getSaveData());
        if (data.owner !== null && data.owner !== "live-actor") throw new SaveGameError("incompatible", "Unknown actor identity.");
        return { actors: ["live-actor"] };
      },
    });
    service.getSaveData().owner = "live-actor";
    expect(await service.saveGame()).toMatchObject({ ok: true });
    const before = [...storage.files];
    service.getSaveData().owner = "missing-actor";
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect([...storage.files]).toEqual(before);
  });

  it("stages restored named fields with world state before applying or importing an unavailable reference", async () => {
    const withActor: SaveGameDefinition = {
      id: "actor-progress", schemaVersion: 1,
      fields: [{ id: "owner-id", name: "owner", type: "actor", defaultValue: null }],
    };
    const storage = new FaultStorage();
    const writer = make(storage, { definition: withActor, captureState: () => ({ actors: [] }) });
    writer.getSaveData().owner = "missing-actor";
    await writer.saveGame();
    const exported = await writer.exportSave();
    if (!exported.ok) throw new Error("Export failed");
    let applied = false;
    const guarded = make(storage, {
      definition: withActor,
      stageState: (state, data) => {
        expect(state).toEqual({ actors: [] });
        expect(data.owner).toBe("missing-actor");
        expect(guarded.getSaveData().owner).toBeNull();
        throw new SaveGameError("incompatible", "The saved owner actor is unavailable.");
      },
      applyState: () => { applied = true; },
    });
    expect(await guarded.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(await guarded.importSave(exported.value, { slot: "imported" })).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(await guarded.listSaves()).toMatchObject({ ok: true, value: [{ slot: "default" }] });
    expect(guarded.getSaveData().owner).toBeNull();
    expect(applied).toBe(false);
  });

  it("does not change live data or notify gameplay when staging or application fails", async () => {
    const storage = new FaultStorage();
    const original = make(storage);
    original.getSaveData().coins = 10;
    await original.saveGame();
    let applied = false;
    let notified = false;
    const staging = make(storage, {
      stageState: () => { throw new SaveGameError("incompatible", "Unknown actor class"); },
      applyState: () => { applied = true; },
      onGameLoaded: () => { notified = true; },
    });
    staging.getSaveData().coins = 99;
    expect(await staging.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(staging.getSaveData().coins).toBe(99);
    expect(applied).toBe(false);
    const applying = make(storage, {
      applyState: () => { throw new Error("Cannot restore world"); },
      onGameLoaded: () => { notified = true; },
    });
    applying.getSaveData().coins = 88;
    expect(await applying.loadGame()).toMatchObject({ ok: false, error: { code: "apply-failed" } });
    expect(applying.getSaveData().coins).toBe(88);
    expect(notified).toBe(false);
  });
});

describe("SaveGameService schema upgrades and portability", () => {
  it("uses stable field IDs for renames, defaults new fields and retains original migration bytes", async () => {
    const storage = new FaultStorage();
    const oldGame = make(storage);
    oldGame.getSaveData().coins = 7;
    await oldGame.saveGame();
    const original = [...storage.files.values()][0];
    const upgraded: SaveGameDefinition = {
      ...definition, schemaVersion: 3,
      fields: [
        { id: "coins-id", name: "gold", type: "int", defaultValue: 0 },
        { id: "lives-id", name: "lives", type: "int", defaultValue: 3 },
      ],
    };
    const service = make(storage, { definition: upgraded });
    service.registerMigration(1, async (snapshot) => { snapshot.fields["coins-id"] = Number(snapshot.fields["coins-id"]) * 10; });
    service.registerMigration(2, () => undefined);
    expect(await service.loadGame()).toMatchObject({ ok: true });
    expect(service.getSaveData()).toEqual({ gold: 70, lives: 3 });
    expect(service.getField("coins-id")).toBe(70);
    service.setField("coins-id", 71);
    expect(service.getSaveData().gold).toBe(71);
    expect([...storage.files.values()]).toEqual([original]);
    await service.saveGame();
    await service.saveGame();
    const archives = [...storage.files].filter(([key]) => key.includes("/original-v"));
    expect(archives).toHaveLength(1);
    expect(archives[0][1]).toBe(original);
    expect(await service.listSaves()).toMatchObject({ ok: true, value: [{ slot: "default", schemaVersion: 3, sequence: 3 }] });
  });

  it("rejects a missing custom migration predecessor while allowing default-only upgrades", async () => {
    const storage = new FaultStorage();
    const old = make(storage);
    old.getSaveData().coins = 12;
    await old.saveGame();
    const upgraded = { ...definition, schemaVersion: 3 };
    const service = make(storage, { definition: upgraded });
    let reachedLaterMigration = false;
    service.registerMigration(2, () => { reachedLaterMigration = true; });
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(reachedLaterMigration).toBe(false);
    expect(service.getSaveData().coins).toBe(0);
    const additive = make(storage, { definition: upgraded });
    expect(await additive.loadGame()).toMatchObject({ ok: true });
    expect(additive.getSaveData().coins).toBe(12);
  });

  it("rejects a combined snapshot exceeding read limits before replacing a valid generation", async () => {
    const storage = new FaultStorage();
    const manyFields: SaveGameDefinition = {
      id: "large-game", schemaVersion: 1,
      fields: ["left", "right"].map((name) => ({ id: name, name, type: "int", container: "array", defaultValue: [] })),
    };
    const service = make(storage, { definition: manyFields });
    await service.saveGame();
    const before = [...storage.files];
    service.getSaveData().left = new Array(130_000).fill(1);
    service.getSaveData().right = new Array(130_000).fill(2);
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "invalid" } });
    expect([...storage.files]).toEqual(before);
    expect(await service.loadGame()).toMatchObject({ ok: true });
    expect(service.getSaveData()).toEqual({ left: [], right: [] });
  });

  it("reports failed migrations without changing the original file or live data", async () => {
    const storage = new FaultStorage();
    await make(storage).saveGame();
    const before = [...storage.files];
    const service = make(storage, { definition: { ...definition, schemaVersion: 2 } });
    service.getSaveData().coins = 25;
    service.registerMigration(1, (data) => { data.fields["coins-id"] = 999; throw new Error("Bad migration"); });
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect(service.getSaveData().coins).toBe(25);
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    expect([...storage.files]).toEqual(before);
  });

  it("isolates projects, profiles, case-sensitive named slots and preview reset", async () => {
    const storage = new FaultStorage();
    const game = make(storage);
    const preview = make(storage, { preview: true });
    const anotherProject = make(storage, { projectId: "another-project", preview: true });
    await game.saveGame();
    await preview.saveGame({ profile: "alice", slot: "Checkpoint" });
    await preview.saveGame({ profile: "alice", slot: "checkpoint" });
    await preview.saveGame({ profile: "bob", slot: "chapter/2" });
    await anotherProject.saveGame();
    expect(await preview.listSaves({ profile: "alice" })).toMatchObject({ ok: true, value: [{ slot: "Checkpoint" }, { slot: "checkpoint" }] });
    await preview.deleteSave({ profile: "alice", slot: "checkpoint" });
    expect(await preview.listSaves({ profile: "alice" })).toMatchObject({ ok: true, value: [{ slot: "Checkpoint" }] });
    expect(await game.resetPreviewData()).toMatchObject({ ok: false, error: { code: "invalid" } });
    await preview.resetPreviewData();
    expect(await preview.listSaves({ profile: "alice" })).toEqual({ ok: true, value: [] });
    expect(await preview.loadGame({ profile: "bob", slot: "chapter/2" })).toMatchObject({ ok: false, error: { code: "missing" } });
    expect(await game.loadGame()).toMatchObject({ ok: true });
    expect(await anotherProject.loadGame()).toMatchObject({ ok: true });
  });

  it("imports into a selected slot without applying gameplay and rejects foreign or damaged files", async () => {
    const source = make();
    source.getSaveData().coins = 55;
    await source.saveGame();
    const exported = await source.exportSave();
    if (!exported.ok) throw new Error("Export failed");
    const storage = new FaultStorage();
    const target = make(storage);
    target.getSaveData().coins = 2;
    expect(await target.importSave(exported.value, { profile: "guest", slot: "imported" })).toMatchObject({ ok: true, value: { profile: "guest", slot: "imported" } });
    expect(target.getSaveData().coins).toBe(2);
    await target.loadGame({ profile: "guest", slot: "imported" });
    expect(target.getSaveData().coins).toBe(55);
    const foreign = make(storage, { projectId: "other" });
    expect(await foreign.importSave(exported.value)).toMatchObject({ ok: false, error: { code: "incompatible" } });
    const before = [...storage.files];
    expect(await target.importSave(exported.value.slice(0, 50))).toMatchObject({ ok: false, error: { code: "corrupt" } });
    expect([...storage.files]).toEqual(before);
  });

  it("imports an older save as it is where no migration is registered, so the game's own migrates it on load", async () => {
    const at = (schemaVersion: number, type: "int" | "string"): SaveGameDefinition => ({
      id: "versioned", schemaVersion, fields: [{ id: "coins-id", name: "coins", type, defaultValue: type === "int" ? 0 : "" }],
    });
    const older = make(new FaultStorage(), { definition: at(1, "int") });
    older.getSaveData().coins = 3;
    await older.saveGame();
    const exported = await older.exportSave();
    if (!exported.ok) throw new Error("Export failed");
    // The second definition's Coins is text, which only a migration can make of the saved number.
    for (const [type, migrated] of [["int", 300], ["string", "300"]] as const) {
      const storage = new FaultStorage();
      const manager = make(storage, { definition: at(2, type) });
      expect(await manager.importSave(exported.value, { slot: "copy" })).toMatchObject({ ok: true, value: { slot: "copy", schemaVersion: 1 } });
      const game = make(storage, { definition: at(2, type) });
      game.registerMigration(1, (data) => ({ ...data, fields: { "coins-id": migrated } }));
      expect(await game.loadGame({ slot: "copy" })).toMatchObject({ ok: true });
      expect(game.getSaveData().coins).toBe(migrated);
    }
  });

  it("saves and restores Structure fields, such as a range and a curve, as plain records", async () => {
    const curve = { Keys: [{ Time: 0, Value: 1, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 }], Before: "constant", After: "constant" };
    const structured: SaveGameDefinition = {
      id: "structured", schemaVersion: 1,
      fields: [
        { id: "spawn-id", name: "SpawnCount", type: "struct", structId: "engine:IntRange", defaultValue: { Min: 2, Max: 5 } },
        { id: "falloff-id", name: "Falloff", type: "struct", structId: "engine:FloatCurve", defaultValue: curve },
      ],
    };
    const storage = new FaultStorage();
    const service = new SaveGameService({ projectId: "sample-project", definition: structured, storage });
    service.setField("spawn-id", { Min: 3, Max: 9 });
    expect(await service.saveGame()).toMatchObject({ ok: true });
    service.setField("spawn-id", { Min: 0, Max: 1 });
    const reloaded = new SaveGameService({ projectId: "sample-project", definition: structured, storage });
    expect(await reloaded.loadGame()).toMatchObject({ ok: true });
    expect(reloaded.getField("spawn-id")).toEqual({ Min: 3, Max: 9 });
    expect(reloaded.getField("falloff-id")).toEqual(curve);
    expect(() => service.setField("spawn-id", 7)).toThrow(SaveGameError);
    expect(() => validateSaveGameDefinition({ ...structured, fields: [{ id: "x", name: "x", type: "struct", defaultValue: {} }] })).toThrow(SaveGameError);
    expect(generateSaveGameTypes(structured)).toContain('"SpawnCount": Record<string, unknown>;');
  });

  it("writes the body once after a format 1 header and refuses another format or a damaged header", async () => {
    const storage = new FaultStorage();
    const service = make(storage);
    service.getSaveData().coins = 12;
    expect(await service.saveGame()).toMatchObject({ ok: true });
    const key = generationKey(storage, "a");
    const written = storage.files.get(key)!;
    const body = JSON.stringify(saveBody(written));
    // The body is plain JSON, not a JSON string inside another document.
    expect(written).toBe(await saveFile(1, body));
    expect(saveBody(written).fields).toMatchObject({ "coins-id": 12 });
    storage.files.set(key, await saveFile(2, body));
    expect(await make(storage).loadGame()).toMatchObject({ ok: false, error: { code: "incompatible" } });
    storage.files.set(key, written.replace("haptic-save 1 ", "haptic-save one "));
    expect(await make(storage).loadGame()).toMatchObject({ ok: false, error: { code: "corrupt" } });
    storage.files.set(key, written);
    expect(await make(storage).loadGame()).toMatchObject({ ok: true });
  });

  it("validates field types, array entries and independent defaults before persistence", async () => {
    const service = make();
    const another = make();
    (service.getSaveData().spawn as { x: number }).x = 8;
    expect(another.getSaveData().spawn).toEqual({ x: 0, y: 1, z: 0 });
    expect(() => service.setField("coins-id", 1.5)).toThrow(SaveGameError);
    expect(() => service.setField("items-id", [null, "asset-guid"])).not.toThrow();
    expect(() => service.setField("items-id", [7])).toThrow(SaveGameError);
    service.getSaveData().coins = NaN;
    expect(await service.saveGame()).toMatchObject({ ok: false, error: { code: "invalid" } });
    // A key called `__proto__` is a value of the copy's own, as a Structure's field of that name is.
    const copy = cloneSaveGameValue(JSON.parse('{"__proto__":{"polluted":true}}')) as object;
    expect([Object.keys(copy), Object.getPrototypeOf(copy) === Object.prototype, (copy as { polluted?: boolean }).polluted]).toEqual([["__proto__"], true, undefined]);
    expect(() => cloneSaveGameValue(new Array(2))).toThrow(SaveGameError);
    expect(() => validateSaveGameDefinition({ ...definition, fields: [definition.fields[0], definition.fields[0]] })).toThrow(SaveGameError);
    const data = service.getSaveData();
    expect(await service.newGame()).toMatchObject({ ok: true });
    expect(service.getSaveData()).toBe(data);
    expect(data.coins).toBe(0);
    expect(await service.loadGame()).toMatchObject({ ok: false, error: { code: "missing" } });
  });

  it("creates clone-safe defaults and typed declarations for reference arrays and authoring names", () => {
    const authored: SaveGameDefinition = {
      id: "typed", schemaVersion: 1,
      fields: [
        { id: "health", name: "Hit Points", type: "int", defaultValue: 100 },
        { id: "targets", name: "targets", type: "actor", container: "array", defaultValue: [null] },
        { id: "ready", name: "ready", type: "bool", defaultValue: true },
      ],
    };
    expect(createSaveGameData(authored)).toEqual({ "Hit Points": 100, targets: [null], ready: true });
    expect(generateSaveGameTypes(authored)).toContain('"Hit Points": number;');
    expect(generateSaveGameTypes(authored)).toContain('"targets": Array<string | null>;');
    expect(() => generateSaveGameTypes(authored, "unsafe; type X")).toThrow(SaveGameError);
  });

  it("saves Map fields as entries with unique typed keys, and Rotator and Quaternion values", async () => {
    const typed: SaveGameDefinition = {
      id: "maps", schemaVersion: 1,
      fields: [
        { id: "best-id", name: "BestTimes", type: "float", container: "map", keyType: "string", defaultValue: [{ key: "Forest", value: 61.5 }] },
        { id: "rank-id", name: "Ranks", type: "int", container: "map", keyType: "enum", keyEnumId: "difficulty-enum", defaultValue: [] },
        { id: "facing-id", name: "Facing", type: "rotator", defaultValue: { pitch: 0, yaw: 90, roll: 0 } },
        { id: "spin-id", name: "Spin", type: "quat", defaultValue: { x: 0, y: 0, z: 0, w: 1 } },
      ],
    };
    const storage = new FaultStorage();
    const service = new SaveGameService({ projectId: "sample-project", definition: typed, storage });
    service.setField("best-id", [{ key: "Forest", value: 58 }, { key: "Cave", value: 70.25 }]);
    expect(await service.saveGame()).toMatchObject({ ok: true });
    const reloaded = new SaveGameService({ projectId: "sample-project", definition: typed, storage });
    expect(await reloaded.loadGame()).toMatchObject({ ok: true });
    expect(reloaded.getField("best-id")).toEqual([{ key: "Forest", value: 58 }, { key: "Cave", value: 70.25 }]);
    const invalid: Array<[string, SaveGameValue]> = [
      ["best-id", [{ key: "Forest", value: 1 }, { key: "Forest", value: 2 }]], ["best-id", [{ key: 3, value: 1 }]],
      ["best-id", [{ key: "Forest" }]], ["best-id", { Forest: 1 }], ["facing-id", { x: 0, y: 0, z: 0 }], ["spin-id", { x: 0, y: 0, z: 0 }],
    ];
    for (const [id, value] of invalid) expect(() => service.setField(id, value), `${id} = ${JSON.stringify(value)}`).toThrow(SaveGameError);
    const field = typed.fields[0]!;
    expect(() => validateSaveGameDefinition({ ...typed, fields: [{ ...field, keyType: undefined }] })).toThrow("needs a Map key type");
    expect(() => validateSaveGameDefinition({ ...typed, fields: [{ ...field, keyType: "actor" }] })).toThrow("needs a Map key type");
    expect(() => validateSaveGameDefinition({ ...typed, fields: [{ ...field, keyType: "enum" }] })).toThrow("needs a key Enum");
    const types = generateSaveGameTypes(typed);
    expect(types).toContain('"BestTimes": Array<{ key: string; value: number }>;');
    expect(types).toContain('"Facing": { pitch: number; yaw: number; roll: number };');
  });

  it("keeps a Data Definition link and default overrides keyed by field ID", () => {
    const linked = validateSaveGameDefinition({ id: "linked", schemaVersion: 1, fields: [], dataDefinitionId: "progress-fields", defaults: { "coins-id": 10 } });
    expect(linked).toEqual({ id: "linked", schemaVersion: 1, fields: [], dataDefinitionId: "progress-fields", defaults: { "coins-id": 10 } });
    expect(() => validateSaveGameDefinition({ ...linked, dataDefinitionId: "" })).toThrow(SaveGameError);
    expect(() => validateSaveGameDefinition({ ...linked, defaults: JSON.parse('{"__proto__": 1}') })).toThrow(SaveGameError);
  });

  it("saves Tag, Enum, vector, Color, Palette Color, Transform and Class fields and rejects values of another shape", async () => {
    const transform = { position: { x: 1, y: 2, z: 3 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } };
    const typed: SaveGameDefinition = {
      id: "typed-values", schemaVersion: 1,
      fields: [
        { id: "state-id", name: "State", type: "tag", defaultValue: 0 },
        { id: "difficulty-id", name: "Difficulty", type: "enum", enumId: "difficulty-enum", defaultValue: "Normal" },
        { id: "cursor-id", name: "Cursor", type: "vector2", defaultValue: { x: 0, y: 0 } },
        { id: "weights-id", name: "Weights", type: "vector4", defaultValue: { x: 0, y: 0, z: 0, w: 0 } },
        { id: "tint-id", name: "Tint", type: "color", container: "array", defaultValue: [] },
        { id: "theme-id", name: "Theme", type: "paletteColor", defaultValue: { paletteId: "", swatchId: "" } },
        { id: "spawn-id", name: "Spawn", type: "transform", defaultValue: transform },
        { id: "hero-id", name: "Hero", type: "class", defaultValue: null },
      ],
    };
    const storage = new FaultStorage();
    const service = new SaveGameService({ projectId: "sample-project", definition: typed, storage });
    service.setField("state-id", 0xffff_ffff);
    service.setField("difficulty-id", "Hard");
    service.setField("tint-id", [{ x: 1, y: 0.5, z: 0, w: 1 }]);
    service.setField("theme-id", { paletteId: "brand", swatchId: "accent" });
    service.setField("spawn-id", { ...transform, position: { x: 4, y: 5, z: 6 } });
    service.setField("hero-id", "knight-class");
    expect(await service.saveGame()).toMatchObject({ ok: true });
    const reloaded = new SaveGameService({ projectId: "sample-project", definition: typed, storage });
    expect(await reloaded.loadGame()).toMatchObject({ ok: true });
    expect(reloaded.getSaveData()).toMatchObject({
      State: 0xffff_ffff, Difficulty: "Hard", Tint: [{ x: 1, y: 0.5, z: 0, w: 1 }], Theme: { paletteId: "brand", swatchId: "accent" },
      Spawn: { position: { x: 4, y: 5, z: 6 } }, Hero: "knight-class",
    });
    const invalid: Array<[string, SaveGameValue]> = [
      ["state-id", -1], ["state-id", 0x1_0000_0000], ["state-id", 1.5], ["difficulty-id", 2],
      ["cursor-id", { x: 0, y: 0, z: 0 }], ["weights-id", { x: 0, y: 0, z: 0 }], ["tint-id", [{ x: 1, y: 1, z: 1, w: Infinity }]],
      ["spawn-id", { ...transform, rotation: { x: 0, y: 0, z: 0 } }], ["spawn-id", { position: transform.position }], ["hero-id", ""],
      ["theme-id", { x: 1, y: 1, z: 1, w: 1 }], ["theme-id", { paletteId: "brand" }], ["theme-id", { paletteId: "brand", swatchId: 2 }],
    ];
    for (const [id, value] of invalid) expect(() => service.setField(id, value), `${id} = ${JSON.stringify(value)}`).toThrow(SaveGameError);
    expect(() => validateSaveGameDefinition({ ...typed, fields: [{ id: "x", name: "x", type: "enum", defaultValue: "" }] })).toThrow("needs an Enum");
    const types = generateSaveGameTypes(typed);
    expect(types).toContain('"State": number;');
    expect(types).toContain('"Difficulty": string;');
    expect(types).toContain('"Tint": Array<{ x: number; y: number; z: number; w: number }>;');
    expect(types).toContain('"Spawn": { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number; w: number }; scale: { x: number; y: number; z: number } };');
    expect(types).toContain('"Hero": string | null;');
    expect(types).toContain('"Theme": { paletteId: string; swatchId: string };');
  });
});
