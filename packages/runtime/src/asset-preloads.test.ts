import { describe, expect, it } from "vitest";
import type { CommandMessage } from "@haptic/bridge";
import { RuntimeAssetPreloads } from "./asset-preloads";

const flush = async () => { for (let index = 0; index < 12; index++) await Promise.resolve(); };

it("deduplicates automatic preparation per owner and retries failed work after releasing ownership", async () => {
  const commands: CommandMessage[] = [];
  const manager = new RuntimeAssetPreloads(command => commands.push(command));
  const first = manager.prepare(["tree"], "actor");
  const shared = manager.prepare(["tree", "tree"], "actor");
  const request = commands[0];
  if (request?.type !== "assetPreload") throw new Error("Expected asset request");
  expect(commands).toHaveLength(1);
  manager.receive({ preloadId: request.preloadId, success: true });
  await Promise.all([first, shared]);
  await manager.prepare(["tree"], "actor");
  expect(commands).toHaveLength(1);
  manager.releaseOwner("actor");
  const retry = manager.prepare(["tree"], "actor");
  // The failure names the asset as the host does and keeps where its cause lies.
  const source = { code: "member.missing_function", message: 'Class "Guard" does not compile. Guard no longer has the function Go.',
    assetGuid: "assets/Guard.class.hasset", graphId: "graph:assets/Guard.class.hasset", nodeId: "call-go" };
  const rejected = expect(retry).rejects.toMatchObject({
    name: "RuntimeAssetLoadError", message: 'Behaviour Tree "Patrol" could not be loaded: Missing tree', sources: [source] });
  const second = commands.at(-1);
  if (second?.type !== "assetPreload") throw new Error("Expected asset request");
  manager.receive({ preloadId: second.preloadId, success: false, error: "Missing tree", assetLabel: 'Behaviour Tree "Patrol"', sources: [source] });
  await rejected;
  const recovered = manager.prepare(["tree"], "actor");
  const third = commands.at(-1);
  if (third?.type !== "assetPreload") throw new Error("Expected asset request");
  expect(third.preloadId).not.toBe(second.preloadId);
  manager.receive({ preloadId: third.preloadId, success: true });
  await recovered;
  manager.dispose();
});

it("submits automatic multi-asset preparation transactionally instead of retaining partial roots", async () => {
  const commands: CommandMessage[] = [];
  const manager = new RuntimeAssetPreloads(command => commands.push(command));
  const operation = manager.prepare(["tree", "definition"], "reader");
  const rejected = expect(operation).rejects.toThrow("Missing definition");
  expect(commands).toHaveLength(1);
  const request = commands[0];
  if (request?.type !== "assetPreload") throw new Error("Expected asset request");
  expect(request.assetGuids).toEqual(["definition", "tree"]);
  manager.receive({ preloadId: request.preloadId, success: false, error: "Missing definition" });
  await rejected;
  expect(commands.at(-1)).toEqual({ type: "assetPreloadRelease", preloadId: request.preloadId });
});

it("keeps preload ownership until explicit release and waits for usable-resource acknowledgement", async () => {
  const commands: CommandMessage[] = [];
  const manager = new RuntimeAssetPreloads(command => commands.push(command));
  let settled = false;
  const operation = manager.acquire(["mesh", "mesh", "texture"], "actor").then(result => { settled = true; return result; });
  const request = commands[0];
  if (request?.type !== "assetPreload") throw new Error("Expected asset request");
  expect(request.assetGuids).toEqual(["mesh", "texture"]);
  manager.receive({ preloadId: request.preloadId, success: true, progress: 0.6 });
  await Promise.resolve();
  expect(settled).toBe(false);
  manager.setStates([{ guid: "mesh", state: "loading" }]);
  expect(manager.getState("mesh")).toBe("loading");
  manager.receive({ preloadId: request.preloadId, success: true, progress: 1 });
  expect(await operation).toMatchObject({ success: true, preloadId: request.preloadId });
  expect(commands.filter(command => command.type === "assetPreloadRelease")).toHaveLength(0);
  manager.setStates([{ guid: "mesh", state: "ready" }]);
  manager.release(request.preloadId);
  expect(manager.getState("mesh")).toBe("ready"); // Main still owns readiness while another consumer retains it.
  expect(commands.at(-1)).toEqual({ type: "assetPreloadRelease", preloadId: request.preloadId });
});

it("cancels only the requested candidate source scope and ignores late readiness", async () => {
  const commands: CommandMessage[] = [];
  const manager = new RuntimeAssetPreloads(command => commands.push(command));
  const abort = new AbortController();
  const candidate = manager.acquire(["new"], "component", {}, abort.signal);
  const predecessor = manager.acquire(["old"], "component");
  const requests = commands.filter(command => command.type === "assetPreload");
  abort.abort();
  expect(await candidate).toMatchObject({ success: false });
  manager.receive({ preloadId: requests[0]!.preloadId, success: true });
  expect(commands.filter(command => command.type === "assetPreloadRelease")).toEqual([
    { type: "assetPreloadRelease", preloadId: requests[0]!.preloadId },
  ]);
  manager.receive({ preloadId: requests[1]!.preloadId, success: true });
  expect(await predecessor).toMatchObject({ success: true });
  manager.dispose();
});

it("cancels destroyed owners, ignores late completions, and retains session-wide preloads until stop", async () => {
  const commands: CommandMessage[] = [];
  const manager = new RuntimeAssetPreloads(command => commands.push(command));
  const owner = manager.acquire(["sound"], "actor");
  const session = manager.acquire(["font"], "actor", { sessionWide: true });
  const requests = commands.filter(command => command.type === "assetPreload");
  manager.releaseOwner("actor");
  expect(await owner).toMatchObject({ success: false, errorMessage: "Asset preload cancelled for actor" });
  manager.receive({ preloadId: requests[0]!.preloadId, success: true });
  expect(commands.filter(command => command.type === "assetPreloadRelease")).toHaveLength(1);
  manager.dispose();
  expect(await session).toMatchObject({ success: false });
  expect(commands.filter(command => command.type === "assetPreloadRelease")).toHaveLength(2);
  const newer = new RuntimeAssetPreloads(command => commands.push(command));
  const retry = newer.acquire(["sound"], "actor");
  const newRequest = commands.at(-1);
  if (newRequest?.type !== "assetPreload") throw new Error("Expected asset request");
  expect(newRequest.preloadId).not.toBe(requests[0]!.preloadId);
  newer.receive({ preloadId: newRequest.preloadId, success: false, error: "Missing sound" });
  expect(await retry).toMatchObject({ success: false, errorMessage: "Missing sound" });
  expect(commands.at(-1)).toEqual({ type: "assetPreloadRelease", preloadId: newRequest.preloadId });
});

function handleSetup() {
  const commands: CommandMessage[] = [];
  const manager = new RuntimeAssetPreloads(command => commands.push(command));
  const releases = () => commands.flatMap(command => command.type === "assetPreloadRelease" ? [command.preloadId] : []);
  return { commands, manager, releases };
}

it("tracks a script handle from Loading with monotonic progress to Loaded and settles its waiters", async () => {
  const { commands, manager, releases } = handleSetup();
  const handle = manager.request(["mesh", "mesh", "texture"], "actor", { priority: "High" });
  expect(commands).toEqual([{ type: "assetPreload", preloadId: handle, ownerId: "actor", assetGuids: ["mesh", "texture"], priority: "gameplay" }]);
  expect(manager.handleState(handle)).toBe("Loading");
  expect(manager.handleProgress(handle)).toBe(0);
  let settled: unknown;
  const waiting = manager.wait(handle).then(result => { settled = result; return result; });
  manager.receive({ preloadId: handle, success: true, progress: 0.6 });
  manager.receive({ preloadId: handle, success: true, progress: 0.3 });
  expect(manager.handleProgress(handle)).toBe(0.6);
  await Promise.resolve();
  expect(settled).toBeUndefined();
  expect(manager.handleState(handle)).toBe("Loading");
  manager.receive({ preloadId: handle, success: true, progress: 1 });
  expect(await waiting).toEqual({ preloadId: handle, success: true, progress: 1, errorMessage: "" });
  expect(manager.handleState(handle)).toBe("Loaded");
  expect(manager.handleProgress(handle)).toBe(1);
  expect(await manager.wait(handle)).toMatchObject({ success: true, progress: 1 });
  expect(releases()).toEqual([]);
});

it.each([
  ["High", "gameplay"], ["Normal", "preload"], ["Low", "background"], [undefined, "preload"],
  // A cleared enum pin or a script's arbitrary string must not reach the host unscheduled.
  ["", "preload"], ["Urgent", "preload"],
] as const)("asks the host for %s priority loads as %s", (priority, scheduled) => {
  const { commands, manager } = handleSetup();
  manager.request(["texture"], "actor", { priority: priority as "High" | undefined });
  expect(commands[0]).toMatchObject({ type: "assetPreload", priority: scheduled });
});

it("keeps a failed handle's error and progress queryable and releases its host ownership once", async () => {
  const { manager, releases } = handleSetup();
  const handle = manager.request(["tree"], "actor");
  manager.receive({ preloadId: handle, success: true, progress: 0.5 });
  manager.receive({ preloadId: handle, success: false, error: "Missing tree" });
  expect(manager.handleState(handle)).toBe("Failed");
  expect(manager.handleProgress(handle)).toBe(0.5);
  expect(await manager.wait(handle)).toEqual({ preloadId: handle, success: false, progress: 0.5, errorMessage: "Missing tree" });
  expect(releases()).toEqual([handle]);
  manager.releaseHandle(handle);
  expect(manager.handleState(handle)).toBe("Released");
  expect(releases()).toEqual([handle]);
});

it("fails a pending wait when its handle is released and ignores the host's late answer", async () => {
  const { manager, releases } = handleSetup();
  const handle = manager.request(["tree"], "actor");
  const waiting = manager.wait(handle);
  manager.releaseHandle(handle);
  expect(await waiting).toMatchObject({ success: false, errorMessage: "Asset preload cancelled for actor" });
  manager.receive({ preloadId: handle, success: true });
  expect(manager.handleState(handle)).toBe("Released");
  expect(releases()).toEqual([handle]);
  expect(await manager.wait(handle)).toMatchObject({ success: false, errorMessage: `Load handle ${handle} was released or does not exist` });
});

it("treats unknown handles and consumers' own loads as released handles that scripts cannot free", async () => {
  const { commands, manager, releases } = handleSetup();
  expect(manager.handleState("never")).toBe("Released");
  expect(manager.handleProgress("never")).toBe(0);
  expect(await manager.wait("never")).toMatchObject({ success: false, errorMessage: "Load handle never was released or does not exist" });
  expect(await manager.wait("")).toMatchObject({ success: false, errorMessage: "Load handle was released or does not exist" });
  void manager.acquire(["font"], "actor");
  const consumer = commands[0];
  if (consumer?.type !== "assetPreload") throw new Error("Expected asset request");
  expect(manager.handleState(consumer.preloadId)).toBe("Released");
  manager.releaseHandle(consumer.preloadId);
  expect(releases()).toEqual([]);
  manager.dispose();
});

it("loads, reports and unloads a Sprite made from a Texture as that Texture", async () => {
  const { commands, manager, releases } = handleSetup();
  const handle = manager.request(["texture-sprite:photo", "photo"], "actor");
  void manager.prepare(["texture-sprite:badge"], "actor");
  expect(commands.flatMap(command => command.type === "assetPreload" ? [command.assetGuids] : [])).toEqual([["photo"], ["badge"]]);
  expect(manager.getState("texture-sprite:photo")).toBe("unloaded");
  manager.setStates([{ guid: "photo", state: "ready" }]);
  expect(manager.getState("texture-sprite:photo")).toBe("ready");
  manager.unload("texture-sprite:photo", "actor");
  expect(manager.handleState(handle)).toBe("Released");
  expect(releases()).toEqual([handle]);
});

it("unloads only the calling owner's handles that include the asset, whole, and never a consumer's load", () => {
  const { manager, releases } = handleSetup();
  const mine = manager.request(["tree", "rock"], "actor");
  const rockOnly = manager.request(["rock"], "actor");
  const other = manager.request(["tree"], "enemy");
  // Distinct sets, so each handle is its own host request.
  const session = manager.request(["tree", "leaf"], "actor", { sessionWide: true });
  void manager.acquire(["tree", "bark"], "actor");
  manager.unload("tree", "actor");
  expect(manager.handleState(mine)).toBe("Released");
  expect([rockOnly, other, session].map(handle => manager.handleState(handle))).toEqual(["Loading", "Loading", "Loading"]);
  expect(releases()).toEqual([mine]);
  manager.unload("tree", "session");
  expect(manager.handleState(session)).toBe("Released");
  expect(releases()).toEqual([mine, session]);
});

it("releases an owner's handles with it, keeps session-wide handles until stop, then refuses new ones", async () => {
  const { manager } = handleSetup();
  const owned = manager.request(["tree"], "actor");
  const session = manager.request(["font"], "actor", { sessionWide: true });
  const sessionWait = manager.wait(session);
  manager.releaseOwner("actor");
  expect(manager.handleState(owned)).toBe("Released");
  expect(manager.handleState(session)).toBe("Loading");
  manager.dispose();
  expect(await sessionWait).toMatchObject({ success: false });
  expect(manager.handleState(session)).toBe("Released");
  expect(manager.request(["tree"], "actor")).toBe("");
});

it("completes a request with nothing to load at once and fails one the host cannot attempt without contacting it", async () => {
  const { commands, manager } = handleSetup();
  const empty = manager.request([" ", ""], "actor");
  expect(manager.handleState(empty)).toBe("Loaded");
  expect(manager.handleProgress(empty)).toBe(1);
  const failed = manager.requestFailed("actor", "Class Boss is missing from the asset catalog");
  expect(manager.handleState(failed)).toBe("Failed");
  expect(await manager.wait(failed)).toMatchObject({ success: false, errorMessage: "Class Boss is missing from the asset catalog" });
  expect(commands).toEqual([]);
});

describe("references to an asset set the host already holds", () => {
  /** A manager whose completions of prepared sets run only when the test says. */
  function sharedSetup() {
    const commands: CommandMessage[] = [];
    const later: (() => void)[] = [];
    const manager = new RuntimeAssetPreloads(command => commands.push(command), run => later.push(run));
    const requests = () => commands.flatMap(command => command.type === "assetPreload" ? [command.preloadId] : []);
    const releases = () => commands.flatMap(command => command.type === "assetPreloadRelease" ? [command.preloadId] : []);
    const runLater = () => { for (const run of later.splice(0)) run(); };
    return { manager, requests, releases, runLater, later };
  }

  it("completes repeated requests for a prepared set without asking the host, on a later task, never in the caller's stack", async () => {
    const commands: CommandMessage[] = [];
    const manager = new RuntimeAssetPreloads(command => commands.push(command));
    const first = manager.request(["item-class"], "spawner");
    manager.receive({ preloadId: first, success: true });
    const handles = Array.from({ length: 5 }, () => manager.request(["item-class"], "spawner"));
    const consumer = manager.acquire(["item-class"], "item");
    expect(commands).toHaveLength(1);
    // As with a host answer: Loading in the requesting stack and through its microtasks.
    let settled = 0;
    for (const handle of handles) void manager.wait(handle).then(() => { settled++; });
    await flush();
    expect(handles.map(handle => manager.handleState(handle))).toEqual(Array(5).fill("Loading"));
    expect(settled).toBe(0);
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(handles.map(handle => manager.handleState(handle))).toEqual(Array(5).fill("Loaded"));
    expect(await manager.wait(handles[0]!)).toEqual({ preloadId: handles[0], success: true, progress: 1, errorMessage: "" });
    // Progress reads 1 only with the state Loaded.
    const next = manager.request(["item-class"], "spawner");
    expect([manager.handleState(next), manager.handleProgress(next)]).toEqual(["Loading", 0]);
    await manager.wait(next);
    expect([manager.handleState(next), manager.handleProgress(next)]).toEqual(["Loaded", 1]);
    const acquired = await consumer;
    expect(acquired).toMatchObject({ success: true, progress: 1 });
    expect(new Set([first, ...handles, acquired.preloadId]).size).toBe(7);
    expect(commands).toHaveLength(1);
    manager.dispose();
  });

  it("joins a set the host is still preparing: one request, every reference completes with its answer and progress", async () => {
    const { manager, requests, releases } = sharedSetup();
    const handle = manager.request(["mesh", "texture"], "actor", { priority: "Low" });
    const consumer = manager.acquire(["texture", "mesh", "mesh"], "enemy", { priority: "High" });
    expect(requests()).toEqual([handle]);
    manager.receive({ preloadId: handle, success: true, progress: 0.4 });
    expect(manager.handleProgress(handle)).toBe(0.4);
    manager.receive({ preloadId: handle, success: true });
    const result = await consumer;
    expect(result).toMatchObject({ success: true, progress: 1 });
    expect(result.preloadId).not.toBe(handle);
    expect(manager.handleState(handle)).toBe("Loaded");
    // A different set is its own request.
    manager.request(["mesh"], "actor");
    expect(requests()).toHaveLength(2);
    expect(releases()).toEqual([]);
  });

  it("fails every reference of a joined load that fails and releases the host request once; the next request asks again", async () => {
    const { manager, requests, releases } = sharedSetup();
    const handle = manager.request(["tree"], "actor");
    const waiting = manager.wait(handle);
    const consumer = manager.acquire(["tree"], "enemy");
    const prepared = manager.prepare(["tree"], "reader");
    const rejected = expect(prepared).rejects.toThrow('Tree "Oak" could not be loaded: Missing tree');
    manager.receive({ preloadId: handle, success: false, error: "Missing tree", assetLabel: 'Tree "Oak"' });
    expect(await waiting).toMatchObject({ success: false, errorMessage: "Missing tree" });
    expect(await consumer).toMatchObject({ success: false, errorMessage: "Missing tree", assetLabel: 'Tree "Oak"' });
    await rejected;
    expect(manager.handleState(handle)).toBe("Failed");
    expect(releases()).toEqual([handle]);
    manager.releaseHandle(handle);
    expect(releases()).toEqual([handle]);
    const retry = manager.request(["tree"], "actor");
    expect(requests()).toEqual([handle, retry]);
  });

  it("releases a set only once the requests that found their assets ready through it have settled", () => {
    const { manager, requests, releases } = sharedSetup();
    // A console command's Class load, whose Classes the command spawns while they are ready.
    const command = manager.request(["command-class"], "command");
    manager.receive({ preloadId: command, success: true });
    manager.setStates([{ guid: "guard-class", state: "ready" }, { guid: "door-class", state: "ready" }]);
    const [guard, door] = [manager.request(["guard-class"], "guard"), manager.request(["door-class"], "door")];
    // Not ready when requested, so it does not rely on what another load holds.
    manager.request(["cold-class"], "reader");
    manager.releaseOwner("command");
    expect(releases()).toEqual([]);
    manager.receive({ preloadId: guard, success: true });
    expect(releases()).toEqual([]);
    // A hold that ends without loading waits for nothing more either.
    manager.releaseOwner("door");
    expect(releases()).toEqual([door, command]);
    expect(manager.loading("reader")).toBe(true);
    expect(manager.loading("guard")).toBe(false);
    expect(requests()).toHaveLength(4);
  });

  it("takes up a set whose release still waits, and releases it at Stop", () => {
    const { manager, requests, releases, runLater } = sharedSetup();
    const command = manager.request(["command-class"], "command");
    manager.receive({ preloadId: command, success: true });
    manager.setStates([{ guid: "guard-class", state: "ready" }]);
    const guard = manager.request(["guard-class"], "guard");
    manager.releaseOwner("command");
    const again = manager.request(["command-class"], "command");
    runLater();
    expect(manager.handleState(again)).toBe("Loaded");
    manager.receive({ preloadId: guard, success: true });
    expect(releases()).toEqual([]);
    expect(requests()).toEqual([command, guard]);
    manager.request(["guard-class", "command-class"], "other");
    manager.setStates([{ guid: "other-class", state: "ready" }]);
    const other = manager.request(["other-class"], "other");
    manager.releaseOwner("command");
    expect(releases()).toEqual([]);
    manager.dispose();
    expect(releases().filter((id) => id === command)).toHaveLength(1);
    expect(releases()).toEqual(expect.arrayContaining([guard, other]));
  });

  it("releases the host request once, after its last reference goes, by any release path", async () => {
    const { manager, requests, releases, runLater } = sharedSetup();
    const spawner = manager.request(["item-class"], "spawner");
    manager.receive({ preloadId: spawner, success: true });
    const items = ["item-1", "item-2"].map(owner => manager.acquire(["item-class"], owner));
    const again = manager.request(["item-class"], "spawner");
    const scene = manager.request(["item-class"], "scene");
    runLater();
    const [, second] = await Promise.all(items);
    expect(requests()).toEqual([spawner]);
    manager.releaseOwner("item-1");
    manager.release(second!.preloadId);
    manager.release(second!.preloadId);
    manager.releaseHandle(spawner);
    manager.releaseHandle(spawner);
    manager.unload("item-class", "spawner");
    expect(manager.handleState(again)).toBe("Released");
    expect(releases()).toEqual([]);
    // Scene change releases the Scene's references: the last one releases the set.
    manager.releaseOwner("scene");
    expect(manager.handleState(scene)).toBe("Released");
    expect(releases()).toEqual([spawner]);
    // The set is gone: the next reference asks the host again.
    manager.request(["item-class"], "spawner");
    expect(requests()).toHaveLength(2);
  });

  it("keeps the host request when one waiting reference is released, and a completion pending at Stop never arrives", async () => {
    const { manager, requests, releases, later } = sharedSetup();
    const first = manager.request(["font"], "actor");
    const second = manager.request(["font"], "enemy");
    const secondWait = manager.wait(second);
    manager.releaseHandle(first);
    expect(releases()).toEqual([]);
    manager.receive({ preloadId: first, success: true });
    expect(await secondWait).toMatchObject({ success: true });
    const pending = manager.request(["font"], "actor");
    const pendingWait = manager.wait(pending);
    manager.dispose();
    for (const run of later) run();
    expect(await pendingWait).toMatchObject({ success: false });
    expect(manager.handleState(pending)).toBe("Released");
    expect(requests()).toEqual([first]);
    expect(releases()).toEqual([first]);
  });
});
