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
  /** Every asset something holds, sorted. */
  live(): string[];
  /** The scripts of the Classes something holds, the same objects while they stay. */
  scripts(): ScriptBundleEntry[];
}

export interface SourceHostPage {
  stop(): void;
  /** Loads what a command of the game names, such as a Texture an actor is given. */
  command(guids: readonly string[], fontModes?: ReadonlyMap<string, ReadonlySet<"bitmap">>): Promise<() => void>;
  voice(guid: string): Promise<() => void>;
  /** The renderer's error for a graphics context lost while a Scene loads. */
  graphicsLost(): Error;
}

class SourceTestWorker extends FrameTestWorker {
  static last: SourceTestWorker;
  readonly controls: ControlMessage[] = [];
  constructor() { super(); SourceTestWorker.last = this; }
  override postMessage(message: BridgeHostMessage): void {
    super.postMessage(message);
    if (message.channel !== "control") return;
    this.controls.push(message.payload);
    if (message.payload.type === "loadScripts" && message.payload.requestId !== undefined) {
      const { requestId } = message.payload;
      queueMicrotask(() => this.command({ type: "assetSourcesReady", requestId, success: true }));
    }
  }
}

export function describeAssetSources(kind: SourceHostKind, start: (stage: SourceStage) => Promise<SourceHostPage>): void {
  let page: SourceHostPage;
  let log: string[];
  let held: Array<Set<string>>;
  let scripts: Map<string, ScriptBundleEntry>;
  /** What the next loads wait for, and the error the loads of an asset end with. */
  let gate: Promise<void> | null;
  let failures: Map<string, Error>;
  let present: ((error?: Error) => void) | null;
  let stage: SourceStage;

  const worker = () => SourceTestWorker.last;
  const say = (command: Record<string, unknown>) => worker().command(command as unknown as CommandMessage);
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise<void>((resolve) => { setTimeout(resolve, 0); }); };
  const take = () => log.splice(0);
  const states = (guid: string) => worker().controls.flatMap((control) => control.type === "assetLoadStates" ? control.states.filter((entry) => entry.guid === guid).map((entry) => entry.state) : []);
  const state = (guid: string) => states(guid).at(-1);
  const results = (preloadId: string) => worker().controls.flatMap((control) => control.type === "assetPreloadResult" && control.preloadId === preloadId ? [control] : []);
  const sentScripts = () => worker().controls.flatMap((control) => control.type === "loadScripts" && control.replace ? [control] : []);
  const preload = async (preloadId: string, ...assetGuids: string[]) => {
    say({ type: "assetPreload", preloadId, ownerId: `owner-${preloadId}`, assetGuids, priority: "preload" });
    await settle();
  };
  const drop = async (preloadId: string) => { say({ type: "assetPreloadRelease", preloadId }); await settle(); };
  const requestScene = async (requestId: number, assetGuid: string, stream?: string) => {
    say({ type: "sceneSourceRequested", requestId, assetGuid, consumer: "transition", ...(stream ? { streamActorGuid: stream, streamLoadId: 1 } : {}) });
    await settle();
  };
  const releaseScene = async (requestId: number) => { say({ type: "sceneSourceReleased", requestId }); await settle(); };
  const holdLoads = () => { let open!: () => void; gate = new Promise((resolve) => { open = () => { gate = null; resolve(); }; }); return open; };

  beforeEach(async () => {
    log = []; held = []; scripts = new Map(); gate = null; failures = new Map(); present = null;
    FrameTestWorker.refuses = false;
    FrameTestWorker.log = [];
    vi.stubGlobal("Worker", SourceTestWorker);
    stage = {
      log,
      view: createViewStandIn([], { presentFirstFrame: () => new Promise<void>((resolve, reject) => { present = (error) => { if (error) reject(error); else resolve(); }; }) }),
      live: () => [...new Set(held.flatMap((guids) => [...guids]))].sort(),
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
        signal.throwIfAborted();
        for (const id of ids) if (failures.has(id)) { log.push(`fail ${name}`); throw failures.get(id)!; }
        const guids = sourceClosure(ids);
        held.push(guids);
        return { guids, release: () => { log.push(`free ${name}`); held.splice(held.indexOf(guids), 1); } };
      },
    };
    page = await start(stage);
    await settle();
    take();
    worker().controls.length = 0;
  });
  afterEach(() => {
    page.stop();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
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
      // Play lets go of the load's own hold before it says why it ended.
      const failed = kind === "play" ? ["loading", "unloaded", "failed"] : ["loading", "failed"];
      expect(states("broken")).toEqual(failed);
      failures.clear();
      await preload("b", "broken");
      expect(states("broken")).toEqual([...failed, "loading", "ready"]);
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
      expect(at((control) => control.type === "assetLoadStates" && control.states.some((entry) => entry.guid === "enemy" && entry.state === "ready")))
        .toBeLessThan(at((control) => control.type === "assetPreloadResult" && control.progress === 1));
    });

    it("answer nothing once they are dropped, and let go of what still arrives", async () => {
      const open = holdLoads();
      await preload("a", "enemy");
      await drop("a");
      worker().controls.length = 0;
      open();
      await settle();
      expect(results("a")).toEqual([]);
      expect(stage.live()).toEqual([]);
      expect(state("enemy")).not.toBe("ready");
    });

    it("say why they failed, with the assets the game asked for by type and name", async () => {
      failures.set("broken", new Error("The file is damaged."));
      await preload("a", "broken");
      expect(results("a").at(-1)).toEqual({ type: "assetPreloadResult", preloadId: "a", success: false, error: "The file is damaged.", assetLabel: 'Texture "Broken"' });
      await preload("b", "enemy", "broken");
      expect(results("b").at(-1)).toMatchObject({ assetLabel: 'Class "Enemy", Texture "Broken"' });
      expect(stage.live()).toEqual([]);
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
      const release = await page.command(["skin"]);
      expect(take()).toEqual(kind === "play" ? ["load skin"] : []);
      await drop("a");
      // The game's command uses the Texture from what the preload held.
      expect(stage.live()).toEqual(kind === "play" ? ["skin"] : ["enemy", "skin"]);
      expect(state("skin")).toBe("ready");
      release();
      release();
      await settle();
      expect(stage.live()).toEqual([]);
      expect(state("skin")).toBe("unloaded");
    });

    it("is not shared with what the held load does not hold", async () => {
      await preload("a", "skin");
      take();
      const release = await page.command(["enemy"]);
      expect(take()).toEqual(["load enemy"]);
      release();
      await settle();
      expect(stage.live()).toEqual(["skin"]);
    });

    it("is not shared for a Font, whose load says which forms of it are needed", async () => {
      await preload("a", "sign");
      take();
      (await page.command(["face"]))();
      (await page.command(["sign"], new Map([["face", new Set(["bitmap" as const])]])))();
      expect(take()).toEqual(["load face", "free face", "load sign", "free sign"]);
    });

    it("is not shared for a Model once the Classes changed, which say whether it collides as it looks", async () => {
      await preload("a", "prop");
      take();
      (await page.command(["rock"]))();
      expect(take()).toEqual(kind === "play" ? ["load rock", "free rock"] : []);
      await preload("b", "enemy");
      take();
      (await page.command(["rock"]))();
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
      const release = await page.command(["skin"]);
      // The game goes on to another Scene while an actor that outlives this one still shows its Texture.
      await releaseScene(1);
      expect(stage.live()).toContain("skin");
      expect(state("skin")).toBe("ready");
      release();
      await settle();
      expect(stage.live()).toEqual([]);
      expect(state("level")).toBe("unloaded");
    });

    it("goes with a stream that left, but for what another stream of the same Scene holds", async () => {
      await requestScene(1, "level", "door");
      await requestScene(2, "level", "gate");
      await releaseScene(1);
      expect(stage.live()).toEqual(["enemy", "level", "skin"]);
      expect(state("enemy")).not.toBe("unloaded");
      await releaseScene(2);
      expect(stage.live()).toEqual([]);
      expect(state("enemy")).toBe("unloaded");
    });

    it("goes with the voice that ends, but for a command that uses the same sources", async () => {
      const end = await page.voice("cry");
      const other = await page.voice("cry");
      expect(take()).toEqual(["load cry", "load cry"]);
      end();
      await settle();
      expect(stage.live()).toEqual(["cry", "near"]);
      const release = await page.command(["near"]);
      other();
      await settle();
      expect(stage.live()).toContain("near");
      release();
      await settle();
      expect(stage.live()).toEqual([]);
    });

    it("holds everything still in use after each of many releases in any order, and nothing at the end", async () => {
      // The same sequence every run: loads and releases of preloads, commands, voices and Scenes, drawn by a small generator.
      let seed = 7;
      const pick = (count: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * count); };
      const users: Array<{ uses: string[]; release: () => unknown }> = [];
      let id = 100;
      const loads: Array<() => Promise<void>> = [
        async () => { const name = `mix-${id++}`, guid = ["enemy", "boss", "prop", "sign"][pick(4)]!; await preload(name, guid); users.push({ uses: [guid], release: () => drop(name) }); },
        async () => { const guid = ["skin", "rock", "near", "enemy", "face"][pick(5)]!; users.push({ uses: [guid], release: await page.command([guid]) }); },
        async () => { users.push({ uses: ["cry"], release: await page.voice("cry") }); },
        async () => { const request = id++; await requestScene(request, "level", `stream-${request}`); users.push({ uses: ["level"], release: () => releaseScene(request) }); },
      ];
      for (let step = 0; step < 80; step++) {
        if (users.length < 2 || (users.length < 7 && pick(2))) await loads[pick(4)]!();
        else await users.splice(pick(users.length), 1)[0]!.release();
        const live = stage.live();
        for (const user of users) for (const guid of sourceClosure(user.uses)) expect(live, `step ${step}`).toContain(guid);
      }
      while (users.length) await users.splice(pick(users.length), 1)[0]!.release();
      await settle();
      expect(stage.live()).toEqual([]);
      for (const guid of ["enemy", "skin", "rock", "near", "level"]) expect(state(guid), guid).toBe("unloaded");
    });

    it("leaves nothing of a Scene that failed to load, and what others hold stays", async () => {
      await preload("a", "enemy");
      failures.set("level", new Error("The file is damaged."));
      await requestScene(1, "level");
      expect(worker().controls.at(-1)).toMatchObject({ type: "sceneSourceResponse", requestId: 1, error: expect.stringContaining("The file is damaged.") });
      expect(stage.live()).toEqual(["enemy", "skin"]);
      expect(state("enemy")).toBe("ready");
      const release = await page.command(["skin"]);
      expect(stage.live()).toEqual(["enemy", "skin"]);
      release();
    });

    it("is nothing after a Stop, also of a load that was still under way", async () => {
      await preload("a", "enemy");
      await requestScene(1, "level");
      const open = holdLoads();
      await preload("b", "prop");
      page.stop();
      open();
      await settle();
      expect(stage.live()).toEqual([]);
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
