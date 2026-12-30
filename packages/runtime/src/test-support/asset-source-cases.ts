/**
 * What a page does with the assets its running game loads and lets go of, for Play in the editor and the player alike:
 * the load states it tells the game, the scripts it sends, how it answers a preload, and what stays loaded after each way
 * content is released. Each host's own test file starts it on the stand-ins below and runs this one table. Where the hosts
 * differ on purpose, a case holds each one's own result.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BridgeHostMessage, CommandMessage, ControlMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createViewStandIn, FrameTestWorker } from "./game-frame-cases";

export type SourceHostKind = "play" | "player";

type SourceAsset = { type: string; name: string; deps: readonly string[] };
/** The project: a first Scene, a second one with an enemy, a sound with its attenuation, a Model, a Font and a damaged Texture. */
export const SOURCE_ASSETS: Readonly<Record<string, SourceAsset>> = {
  world: { type: "Scene", name: "World", deps: [] },
  level: { type: "Scene", name: "Level", deps: ["enemy"] },
  enemy: { type: "Class", name: "Enemy", deps: ["skin"] },
  boss: { type: "Class", name: "Boss", deps: ["skin"] },
  skin: { type: "Texture", name: "Skin", deps: [] },
  prop: { type: "Class", name: "Prop", deps: ["rock"] },
  rock: { type: "Model", name: "Rock", deps: [] },
  sign: { type: "Class", name: "Sign", deps: ["face"] },
  face: { type: "Font", name: "Face", deps: [] },
  cry: { type: "Audio", name: "Cry", deps: ["near"] },
  near: { type: "SoundAttenuation", name: "Near", deps: [] },
  broken: { type: "Texture", name: "Broken", deps: [] },
};

export function sourceClosure(ids: readonly string[]): Set<string> {
  const closure = new Set<string>();
  const visit = (id: string) => { if (!closure.has(id)) { closure.add(id); SOURCE_ASSETS[id]?.deps.forEach(visit); } };
  ids.forEach(visit);
  return closure;
}

export const sourceScript = (guid: string): ScriptBundleEntry => ({ assetGuid: guid, classId: guid, parentClassId: "Actor", source: `// ${guid}`, anchors: [], entryPoints: [] });

/** The storage behind the page: what it read and has not let go of. */
export interface SourceStage {
  /** `load enemy`, `free enemy`, and `free first` for the first Scene's sources. */
  readonly log: string[];
  readonly view: Record<string, unknown>;
  /** Reads `ids` with what they require, as the host's loader does. */
  load(ids: readonly string[], request: { signal: AbortSignal; onProgress?: (share: number) => void }): Promise<{ guids: Set<string>; release: () => void }>;
  /** Every asset the storage holds for the page, sorted. */
  live(): string[];
  /** Whether an asset the page started with was saved since, which only Play can see. */
  savedSinceStart: boolean;
  /** The assets in what the page gives the renderer (`acquireSceneSources`), which each host packs its own way. */
  rendered: (sources: unknown) => string[];
  /** The scripts of the Classes something holds, the same objects while they stay. */
  scripts(): ScriptBundleEntry[];
}

export interface SourceHostPage {
  stop(): void;
  /** Loads what a command of the game names, such as a Texture an actor is given. */
  command(guids: readonly string[], request: { signal: AbortSignal; fontModes?: ReadonlyMap<string, ReadonlySet<"bitmap">> }): Promise<() => void>;
  voice(guid: string): Promise<() => void>;
  /** The renderer's error for a graphics context lost while a Scene loads. */
  graphicsLost(): Error;
}

class SourceTestWorker extends FrameTestWorker {
  static last: SourceTestWorker;
  readonly controls: ControlMessage[] = [];
  /** The state the game was last told of each asset since the case began. */
  readonly told = new Map<string, string>();
  /** The names of the preloads and `scene <request>` it was answered that are ready. */
  readonly answered = new Set<string>();
  /** While set, the game does not say that it took its scripts. */
  static takes: Promise<void> | null = null;
  constructor() { super(); SourceTestWorker.last = this; }
  override postMessage(message: BridgeHostMessage): void {
    super.postMessage(message);
    if (message.channel !== "control") return;
    const { payload } = message;
    this.controls.push(payload);
    if (payload.type === "assetLoadStates") for (const { guid, state } of payload.states) this.told.set(guid, state);
    if (payload.type === "assetPreloadResult" && payload.progress === 1) this.answered.add(payload.preloadId);
    if (payload.type === "sceneSourceResponse" && payload.scene) this.answered.add(`scene ${payload.requestId}`);
    if (message.payload.type === "loadScripts" && message.payload.requestId !== undefined) {
      const { requestId } = message.payload;
      void Promise.resolve(SourceTestWorker.takes).then(() => this.command({ type: "assetSourcesReady", requestId, success: true }));
    }
  }
}

export function describeAssetSources(kind: SourceHostKind, start: (stage: SourceStage) => Promise<SourceHostPage>): void {
  let page: SourceHostPage;
  let log: string[];
  /** What the storage and the renderer hold for the page, one entry per load; a release takes its own entry, once. */
  let held: Array<{ name: string; guids: Set<string> }>;
  let drawn: Array<{ guids: string[] }>;
  /** Releases of what was released before. */
  let faults: string[];
  let scripts: Map<string, ScriptBundleEntry>;
  /** What the next loads wait for, in the storage or the renderer, and whether they finish although they were dropped. */
  let gate: Promise<void> | null;
  let drawGate: Promise<void> | null;
  let finishesLate: boolean;
  /** The error the loads of an asset end with. */
  let failures: Map<string, Error>;
  /** What the renderer ends its next preparation with. */
  let drawFailure: Error | null;
  let present: ((error?: Error) => void) | null;
  let stage: SourceStage;
  let stopped: boolean;
  /** What the game asked for by name and has not dropped, and the actors' commands and voices. */
  let asked: Map<string, string[]>;
  let users: Set<{ guids: readonly string[]; release: () => void }>;

  const worker = () => SourceTestWorker.last;
  const say = (command: Record<string, unknown>) => worker().command(command as unknown as CommandMessage);
  /** The assets something in the game uses now: what was answered, and not let go of. */
  const inUse = () => {
    if (stopped) return new Set<string>();
    const answered = [...asked].filter(([name]) => worker().answered.has(name));
    return sourceClosure([...answered.flatMap(([, guids]) => guids), ...[...users].flatMap(({ guids }) => guids)]);
  };
  /** Nothing in use is gone, in the storage or the renderer, and nothing was released twice. */
  const check = (when = "") => {
    const live = stage.live(), shown = new Set(drawn.flatMap(({ guids }) => guids));
    for (const guid of inUse()) {
      expect(live, `${when} loaded`).toContain(guid);
      expect([...shown], `${when} drawn`).toContain(guid);
    }
    expect(faults, when).toEqual([]);
  };
  const settle = async (when?: string) => { for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setImmediate(resolve); }); check(when); };
  const holdsNothing = () => { expect(stage.live()).toEqual([]); expect(drawn).toEqual([]); };
  const take = () => log.splice(0);
  const states = (guid: string) => worker().controls.flatMap((control) => control.type === "assetLoadStates" ? control.states.filter((entry) => entry.guid === guid).map((entry) => entry.state) : []);
  const state = (guid: string) => worker().told.get(guid);
  const results = (preloadId: string) => worker().controls.flatMap((control) => control.type === "assetPreloadResult" && control.preloadId === preloadId ? [control] : []);
  const sentScripts = () => worker().controls.flatMap((control) => control.type === "loadScripts" && control.replace ? [control] : []);
  const preload = async (preloadId: string, ...assetGuids: string[]) => {
    asked.set(preloadId, assetGuids);
    say({ type: "assetPreload", preloadId, ownerId: `owner-${preloadId}`, assetGuids, priority: "preload" });
    await settle();
  };
  const drop = async (preloadId: string) => { asked.delete(preloadId); worker().answered.delete(preloadId); say({ type: "assetPreloadRelease", preloadId }); await settle(); };
  const requestScene = async (requestId: number, assetGuid: string, stream?: string) => {
    asked.set(`scene ${requestId}`, [assetGuid]);
    say({ type: "sceneSourceRequested", requestId, assetGuid, consumer: "transition", ...(stream ? { streamActorGuid: stream, streamLoadId: 1 } : {}) });
    await settle();
  };
  const releaseScene = async (requestId: number) => { asked.delete(`scene ${requestId}`); worker().answered.delete(`scene ${requestId}`); say({ type: "sceneSourceReleased", requestId }); await settle(); };
  const inGame = (guids: readonly string[], letGo: () => void) => {
    const user = { guids, release: () => { users.delete(user); letGo(); } };
    users.add(user);
    return user.release;
  };
  /** An actor's command loads what it names, and holds it until the actor goes. */
  const command = async (guids: readonly string[], fontModes?: ReadonlyMap<string, ReadonlySet<"bitmap">>) =>
    inGame(guids, await page.command(guids, { signal: new AbortController().signal, ...(fontModes ? { fontModes } : {}) }));
  const voice = async (guid: string) => inGame([guid], await page.voice(guid));
  const gated = (set: (wait: Promise<void> | null) => void) => {
    let open!: () => void;
    set(new Promise((resolve) => { open = () => { set(null); resolve(); }; }));
    return open;
  };
  const holdLoads = () => gated((wait) => { gate = wait; });
  const holdDrawing = () => gated((wait) => { drawGate = wait; });

  beforeEach(async () => {
    log = []; held = []; drawn = []; faults = []; scripts = new Map(); failures = new Map(); present = drawFailure = null;
    gate = drawGate = SourceTestWorker.takes = null;
    finishesLate = stopped = false;
    asked = new Map(); users = new Set();
    FrameTestWorker.refuses = false;
    FrameTestWorker.log = [];
    vi.stubGlobal("Worker", SourceTestWorker);
    stage = {
      log,
      savedSinceStart: false,
      rendered: () => [],
      view: createViewStandIn([], {
        presentFirstFrame: () => new Promise<void>((resolve, reject) => { present = (error) => { if (error) reject(error); else resolve(); }; }),
        async acquireSceneSources(sources: unknown, { signal }: { signal?: AbortSignal } = {}) {
          const entry = { guids: stage.rendered(sources) };
          if (drawGate) await drawGate;
          if (!finishesLate) signal?.throwIfAborted();
          if (drawFailure) throw drawFailure;
          drawn.push(entry);
          return () => { if (drawn.includes(entry)) drawn.splice(drawn.indexOf(entry), 1); else faults.push(`drawn twice: ${entry.guids.join()}`); };
        },
        // The renderer lets go of its actors' sources and voices as it goes.
        dispose: () => { stopped = true; for (const user of [...users]) user.release(); },
      }),
      live: () => [...new Set(held.flatMap(({ guids }) => [...guids]))].sort(),
      scripts: () => {
        const classes = stage.live().filter((guid) => SOURCE_ASSETS[guid]?.type === "Class");
        for (const guid of [...scripts.keys()]) if (!classes.includes(guid)) scripts.delete(guid);
        return classes.map((guid) => { const script = scripts.get(guid) ?? sourceScript(guid); scripts.set(guid, script); return script; });
      },
      async load(ids, { signal, onProgress }) {
        const name = ids.join("+");
        log.push(`load ${name}`);
        onProgress?.(0.5);
        if (gate) await gate;
        if (!finishesLate) signal.throwIfAborted();
        for (const id of ids) if (failures.has(id)) { log.push(`fail ${name}`); throw failures.get(id)!; }
        const entry = { name, guids: sourceClosure(ids) };
        held.push(entry);
        return { guids: entry.guids, release: () => { log.push(`free ${name}`); if (held.includes(entry)) held.splice(held.indexOf(entry), 1); else faults.push(`freed twice: ${name}`); } };
      },
    };
    page = await start(stage);
    await settle();
    take();
    // What the page said as it started, such as the player's whole catalog, is no answer to what a case does.
    worker().controls.length = 0;
    worker().told.clear();
  });
  afterEach(async () => {
    try {
      page.stop();
      stopped = true;
      await settle();
      holdsNothing();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });

  describe("load states", () => {
    it("go from loading to ready with a preload, and to unloaded once nothing holds it", async () => {
      await preload("a", "enemy");
      expect(states("enemy")).toEqual(["loading", "ready"]);
      expect(states("skin").at(-1)).toBe("ready");
      await drop("a");
      expect(states("enemy")).toEqual(["loading", "ready", "unloaded"]);
      expect(state("skin")).toBe("unloaded");
      expect(stage.live()).toEqual([]);
    });

    it("say failed for a preload that failed, until it loads after all", async () => {
      failures.set("broken", new Error("The file is damaged."));
      await preload("a", "broken");
      expect(states("broken")).toEqual(["loading", "failed"]);
      failures.clear();
      await preload("b", "broken");
      expect(states("broken")).toEqual(["loading", "failed", "loading", "ready"]);
    });

    it.each([["its files", () => { failures.set("enemy", new Error("The file is damaged.")); }], ["its preparation", () => { drawFailure = new Error("Device lost."); }]] as const)(
      "say failed only for the assets asked for when %s failed, whose requirements were loading and are unloaded", async (_what, fail) => {
      fail();
      await preload("a", "enemy");
      expect(states("enemy")).toEqual(["loading", "failed"]);
      expect(states("skin")).toEqual(["loading", "unloaded"]);
      failures.clear();
      drawFailure = null;
      // What did not fail itself is shared as any other.
      await preload("b", "skin");
      take();
      (await command(["skin"]))();
      expect(take()).toEqual([]);
    });

    it("stay loading while a newer load prepares an asset, whatever a stale one of it comes to", async () => {
      const draw = holdDrawing();
      await preload("a", "enemy");
      const read = holdLoads();
      await preload("b", "enemy");
      failures.set("enemy", new Error("The file is damaged."));
      await drop("a");
      draw();
      await settle();
      expect(states("enemy")).toEqual(["loading"]);
      expect(states("skin")).toEqual(["loading"]);
      read();
      await settle();
      expect(states("enemy")).toEqual(["loading", "failed"]);
      expect(states("skin")).toEqual(["loading", "unloaded"]);
    });

    it("stay ready for an asset something holds while another load prepares it, and when that one fails", async () => {
      await preload("a", "enemy");
      await preload("b", "enemy");
      failures.set("broken", new Error("The file is damaged."));
      await preload("c", "enemy", "broken");
      expect(states("enemy")).toEqual(["loading", "ready"]);
      await drop("b");
      expect(state("enemy")).toBe("ready");
      await drop("a");
      expect(state("enemy")).toBe("unloaded");
    });

    it("are sent only when they changed", async () => {
      await preload("a", "enemy");
      const sent = worker().controls.filter((control) => control.type === "assetLoadStates").length;
      expect(sent).toBeGreaterThan(0);
      await preload("b", "enemy");
      await drop("b");
      expect(worker().controls.filter((control) => control.type === "assetLoadStates")).toHaveLength(sent);
    });
  });

  describe("scripts", () => {
    it("are sent for what a load adds, with the ones that stay", async () => {
      await preload("a", "enemy");
      await preload("b", "boss");
      const sent = sentScripts().at(-1)!;
      expect(sent.scripts.map((script) => script.classId).sort()).toEqual(["boss"]);
      expect(sent.retain).toEqual([expect.stringContaining("enemy")]);
    });

    it("are told to the game when a Class goes, and not when nothing changed", async () => {
      await preload("a", "enemy");
      await preload("b", "boss");
      const sent = sentScripts().length;
      await preload("c", "enemy");
      await drop("c");
      expect(sentScripts()).toHaveLength(sent);
      await drop("b");
      expect(sentScripts()).toHaveLength(sent + 1);
      const last = sentScripts().at(-1)!;
      expect([...last.scripts.map((script) => script.classId), ...last.retain ?? []].join()).toContain("enemy");
      expect([...last.scripts.map((script) => script.classId), ...last.retain ?? []].join()).not.toContain("boss");
    });
  });

  describe("preloads", () => {
    it("tell the game how far they are, rising to 1 once the asset is ready", async () => {
      await preload("a", "enemy");
      const progress = results("a").map((result) => result.progress!);
      expect(progress.length).toBeGreaterThan(1);
      expect(progress).toEqual([...progress].sort((a, b) => a - b));
      expect(results("a").at(-1)).toMatchObject({ success: true, progress: 1 });
      const at = (test: (control: ControlMessage) => boolean) => worker().controls.findIndex(test);
      const ready = at((control) => control.type === "assetLoadStates" && control.states.some((entry) => entry.guid === "enemy" && entry.state === "ready"));
      expect(ready).toBeGreaterThanOrEqual(0);
      expect(at((control) => control.type === "assetPreloadResult" && control.progress === 1)).toBeGreaterThan(ready);
    });

    it.each([
      ["the storage stops reading", () => holdLoads(), false],
      ["the storage finishes all the same", () => holdLoads(), true],
      ["the renderer finishes all the same", () => holdDrawing(), true],
      ["the game still takes its scripts", () => gated((wait) => { SourceTestWorker.takes = wait; }), false],
    ] as const)("answer nothing once they are dropped, and let go of what still arrives: %s", async (_when, hold, late) => {
      await preload("other", "skin");
      const open = hold();
      finishesLate = late;
      await preload("a", "enemy");
      expect(results("a").some((result) => result.progress === 1)).toBe(false);
      await drop("a");
      const answers = results("a").length;
      open();
      await settle();
      expect(results("a")).toHaveLength(answers);
      expect(stage.live()).toEqual(["skin"]);
      expect(state("enemy")).toBe("unloaded");
      expect(state("skin")).toBe("ready");
    });

    it("say why they failed, with the assets the game asked for by type and name", async () => {
      failures.set("broken", new Error("The file is damaged."));
      await preload("a", "broken");
      expect(results("a").at(-1)).toEqual({ type: "assetPreloadResult", preloadId: "a", success: false, error: "The file is damaged.", assetLabel: 'Texture "Broken"' });
      await preload("b", "enemy", "broken");
      expect(results("b").at(-1)).toMatchObject({ assetLabel: 'Class "Enemy", Texture "Broken"' });
      expect(stage.live()).toEqual([]);
    });

    it("name the assets the game asked for when the renderer fails to prepare them", async () => {
      drawFailure = new Error("Device lost.");
      await preload("a", "enemy", "boss");
      expect(results("a").at(-1)).toEqual({ type: "assetPreloadResult", preloadId: "a", success: false, error: "Device lost.", assetLabel: 'Class "Enemy", Class "Boss"' });
      expect(state("enemy")).toBe("failed");
      holdsNothing();
    });

    it("are loaded once when Play is asked twice under one name, and again in the player", async () => {
      await preload("a", "enemy");
      await preload("a", "enemy");
      expect(take()).toEqual(kind === "play" ? ["load enemy"] : ["load enemy", "free enemy", "load enemy"]);
      await drop("a");
      expect(stage.live()).toEqual([]);
    });
  });

  describe("what stays loaded", () => {
    it("is shared with a command's load that a held preload covers, until the last of them goes", async () => {
      await preload("a", "enemy");
      take();
      const release = await command(["skin"]);
      expect(take()).toEqual([]);
      await drop("a");
      // The game's command uses the Texture from what the preload held.
      expect(stage.live()).toEqual(["enemy", "skin"]);
      expect(state("skin")).toBe("ready");
      release();
      release();
      await settle();
      expect(stage.live()).toEqual([]);
      expect(state("skin")).toBe("unloaded");
    });

    it("is no more of a Scene that left than a command's load needs, where a preload of less covers it too", async () => {
      await requestScene(1, "level");
      await preload("a", "enemy");
      take();
      const release = await command(["skin"]);
      expect(take()).toEqual([]);
      await releaseScene(1);
      expect(take()).toEqual(["free level"]);
      expect(stage.live()).toEqual(["enemy", "skin"]);
      expect(state("skin")).toBe("ready");
      release();
      await drop("a");
      holdsNothing();
    });

    it("is not shared with what the held load does not hold", async () => {
      await preload("a", "skin");
      take();
      const release = await command(["enemy"]);
      expect(take()).toEqual(["load enemy"]);
      release();
      await settle();
      expect(stage.live()).toEqual(["skin"]);
    });

    it("is not shared for a Font, whose load says which forms of it are needed", async () => {
      await preload("a", "sign");
      take();
      (await command(["face"]))();
      (await command(["sign"], new Map([["face", new Set(["bitmap" as const])]])))();
      expect(take()).toEqual(["load face", "free face", "load sign", "free sign"]);
    });

    it("is not shared for a Model once the Classes changed, which say whether it collides as it looks", async () => {
      await preload("a", "prop");
      take();
      (await command(["rock"]))();
      expect(take()).toEqual([]);
      await preload("b", "enemy");
      take();
      (await command(["rock"]))();
      expect(take()).toEqual(["load rock", "free rock"]);
    });

    it("lets a Change Scene go to its Scene, and drops the first one's sources after it", async () => {
      say({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
      await requestScene(1, "level");
      expect(take()).toEqual(["load level"]);
      expect(worker().controls.filter((control) => control.type === "sceneSourceResponse")).toMatchObject([{ requestId: 1 }]);
      expect(stage.live()).toEqual(["enemy", "level", "skin"]);
      say({ type: "activeScene", sceneAssetGuid: "level", sceneLoadId: 2 });
      await settle();
      expect(take()).toEqual(["free first"]);
      const release = await command(["skin"]);
      // The game goes on to another Scene while an actor that outlives this one still shows its Texture.
      await releaseScene(1);
      expect(stage.live()).toContain("skin");
      expect(state("skin")).toBe("ready");
      release();
      await settle();
      expect(stage.live()).toEqual([]);
      expect(state("level")).toBe("unloaded");
    });

    it("goes in the same order when a Change Scene leaves nothing behind that uses it", async () => {
      await requestScene(1, "level");
      const release = await command(["skin"]);
      release();
      await requestScene(2, "level");
      await releaseScene(1);
      await preload("a", "prop");
      await releaseScene(2);
      await drop("a");
      expect(take()).toEqual(["load level", "load level", "free level", "load prop", "free level", "free prop"]);
    });

    it("keeps the first Scene's sources while the game loads that Scene again, until another one", async () => {
      say({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
      await requestScene(1, "world");
      say({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 2 });
      await settle();
      expect(take()).toEqual(["load world"]);
      await requestScene(2, "level");
      say({ type: "activeScene", sceneAssetGuid: "level", sceneLoadId: 3 });
      await settle();
      expect(take()).toEqual(["load level", "free first"]);
    });

    it.runIf(kind === "play")("lets go of the first Scene's sources as it loads that Scene again when one of them was saved since", async () => {
      say({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 1 });
      await requestScene(1, "world");
      stage.savedSinceStart = true;
      say({ type: "activeScene", sceneAssetGuid: "world", sceneLoadId: 2 });
      await settle();
      expect(take()).toEqual(["load world", "free first"]);
    });

    it("goes with a stream that left, but for what another stream of the same Scene holds", async () => {
      await requestScene(1, "level", "door");
      await requestScene(2, "level", "gate");
      await releaseScene(1);
      expect(stage.live()).toEqual(["enemy", "level", "skin"]);
      expect(state("enemy")).toBe("ready");
      await releaseScene(2);
      expect(stage.live()).toEqual([]);
      expect(state("enemy")).toBe("unloaded");
    });

    it("stays with a command after the stream that loaded it left", async () => {
      await requestScene(1, "level", "door");
      take();
      const release = await command(["skin"]);
      expect(take()).toEqual([]);
      await releaseScene(1);
      expect(stage.live()).toEqual(["enemy", "level", "skin"]);
      expect(state("skin")).toBe("ready");
      release();
      await settle();
      holdsNothing();
    });

    it("goes with the voice that ends, but for a command that uses the same sources", async () => {
      const end = await voice("cry");
      const other = await voice("cry");
      expect(take()).toEqual(["load cry", "load cry"]);
      end();
      await settle();
      expect(stage.live()).toEqual(["cry", "near"]);
      const release = await command(["near"]);
      other();
      await settle();
      expect(stage.live()).toContain("near");
      release();
      await settle();
      expect(stage.live()).toEqual([]);
    });

    it("holds everything still in use after each of many loads and releases, some at once, and nothing at the end", async () => {
      // The same run every time: a small generator draws it. Commands mostly use what a Scene, stream, preload or voice
      // holds, and those mostly leave first, so that a command is often the last user of what another loaded.
      let seed = 11;
      const pick = (count: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * count); };
      type Owner = "preload" | "voice" | "scene" | "stream";
      /** `loaded` is what this user's own load holds, undefined for a command that shares another's. */
      type User = { kind: Owner | "command"; uses: string[]; loaded?: (typeof held)[number]; release: () => unknown };
      const users: User[] = [];
      /** How often what an owner of each kind loaded stayed for a command after that owner left. */
      const outlived: Record<Owner, number> = { preload: 0, voice: 0, scene: 0, stream: 0 };
      let id = 100;
      const own = async (kind: Owner) => {
        const name = id++;
        if (kind === "preload") {
          const guid = ["enemy", "boss", "prop", "sign"][pick(4)]!;
          await preload(`mix-${name}`, guid);
          users.push({ kind, uses: [guid], loaded: held.at(-1), release: () => drop(`mix-${name}`) });
        } else if (kind === "voice") {
          const release = await voice("cry");
          users.push({ kind, uses: ["cry"], loaded: held.at(-1), release });
        }
        else {
          await requestScene(name, "level", kind === "stream" ? `stream-${name}` : undefined);
          users.push({ kind, uses: ["level"], loaded: held.at(-1), release: () => releaseScene(name) });
        }
      };
      const borrow = async () => {
        const owners = users.filter(({ kind }) => kind !== "command");
        const from = owners.length && pick(5) ? sourceClosure(owners[pick(owners.length)]!.uses) : new Set(["skin", "rock", "near", "face"]);
        const guids = [...from].filter((guid) => guid !== "level");
        const guid = guids[pick(guids.length)]!, loads = held.length;
        const release = await command([guid]);
        users.push({ kind: "command", uses: [guid], ...(held.length > loads ? { loaded: held.at(-1) } : {}), release });
      };
      const leave = async (user: User) => {
        users.splice(users.indexOf(user), 1);
        await user.release();
        // Its own load is still held: only a command that shares it can be why.
        if (user.kind !== "command" && user.loaded && held.includes(user.loaded)) outlived[user.kind] += 1;
      };
      const leaver = () => (pick(4) ? users.find(({ kind }) => kind !== "command") : undefined) ?? users[pick(users.length)]!;
      const kinds: Owner[] = ["preload", "voice", "scene", "stream"];
      for (let step = 0; step < 160; step++) {
        const owners = users.filter(({ kind }) => kind !== "command").length;
        if (users.length && pick(4) === 0) {
          // A preload that is under way while another user leaves, and is itself dropped half the time.
          const open = [holdLoads, holdDrawing][pick(2)]!(), name = `under way ${id++}`, guid = ["enemy", "prop"][pick(2)]!;
          finishesLate = pick(2) === 0;
          await preload(name, guid);
          await leave(leaver());
          await settle(`step ${step}, under way,`);
          const dropped = pick(2) === 0;
          if (dropped) await drop(name);
          open();
          await settle();
          if (!dropped) users.push({ kind: "preload", uses: [guid], loaded: [...held].reverse().find(({ name: ids }) => ids === guid), release: () => drop(name) });
        } else if (users.length > 5 || (users.length > 1 && pick(5) < 2)) await leave(leaver());
        else if (owners && pick(3)) await borrow();
        else await own(kinds[pick(4)]!);
        await settle(`step ${step}`);
        const live = stage.live();
        for (const guid of inUse()) if (guid !== "level") expect(state(guid), `step ${step}: ${guid}`).toBe("ready");
        for (const guid of Object.keys(SOURCE_ASSETS)) if (guid !== "world" && !live.includes(guid)) expect(state(guid), `step ${step}: ${guid}`).not.toBe("ready");
      }
      for (const kind of kinds) expect(outlived[kind], kind).toBeGreaterThanOrEqual(2);
      while (users.length) await leave(leaver());
      await settle();
      holdsNothing();
      for (const guid of ["enemy", "boss", "skin", "rock", "cry", "near", "level"]) {
        expect(states(guid), guid).toContain("ready");
        expect(state(guid), guid).toBe("unloaded");
      }
    }, 60_000);

    it("leaves nothing of a Scene that failed to load, and what others hold stays", async () => {
      await preload("a", "enemy");
      failures.set("level", new Error("The file is damaged."));
      await requestScene(1, "level");
      expect(worker().controls.at(-1)).toMatchObject({ type: "sceneSourceResponse", requestId: 1, error: expect.stringContaining("The file is damaged.") });
      expect(stage.live()).toEqual(["enemy", "skin"]);
      expect(state("enemy")).toBe("ready");
      take();
      const release = await command(["skin"]);
      expect(take()).toEqual([]);
      await drop("a");
      expect(stage.live()).toEqual(["enemy", "skin"]);
      release();
      await settle();
      holdsNothing();
    });

    it("is nothing of a Scene the game no longer wants, which finishes loading all the same", async () => {
      for (const hold of [holdLoads, holdDrawing]) {
        const open = hold();
        finishesLate = true;
        await requestScene(1, "level");
        await releaseScene(1);
        open();
        await settle();
        holdsNothing();
        expect(state("enemy")).not.toBe("ready");
      }
      expect(worker().controls.filter((control) => control.type === "sceneSourceResponse")).toEqual([]);
    });

    it("is nothing of a command whose actor went before its load ended", async () => {
      for (const hold of [holdLoads, holdDrawing]) {
        const open = hold(), actor = new AbortController();
        finishesLate = true;
        const load = page.command(["skin"], { signal: actor.signal }).then((release) => { release(); }, () => {});
        await settle();
        actor.abort(new Error("The actor went."));
        open();
        await load;
        await settle();
        holdsNothing();
      }
      // An actor that is gone already gets nothing, not even what is held.
      await preload("a", "enemy");
      await expect(page.command(["skin"], { signal: AbortSignal.abort(new Error("The actor went.")) })).rejects.toThrow("The actor went.");
      await drop("a");
      holdsNothing();
    });

    it.each([["the storage", () => holdLoads()], ["the renderer", () => holdDrawing()]] as const)(
      "is nothing after a Stop, also of a load that %s finishes after it", async (_where, hold) => {
      await preload("a", "enemy");
      await requestScene(1, "level");
      await command(["skin"]);
      const open = hold();
      finishesLate = true;
      await preload("b", "prop");
      await requestScene(2, "level");
      page.stop();
      open();
      await settle();
      holdsNothing();
    });

    it("is nothing in the player after the graphics are lost in a Scene's load, which ends that start", async () => {
      await requestScene(1, "level");
      for (const type of ["activeScene", "sceneRealized"]) say({ type, sceneAssetGuid: "level", sceneLoadId: 2 });
      for (let i = 0; i < 20 && !present; i++) await settle();
      expect(present).not.toBeNull();
      present!(page.graphicsLost());
      await settle();
      // Play's session lives until its overlay stops it.
      expect(stage.live()).toEqual(kind === "play" ? ["enemy", "level", "skin"] : []);
      page.stop();
      await settle();
      expect(stage.live()).toEqual([]);
    });
  });
}
