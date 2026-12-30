import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSourceScopes, type LoadedSources, type SourceScope } from "./source-scopes";

const DEPS: Record<string, string[]> = { enemy: ["skin", "rock"], sign: ["face"] };
function scopes() {
  const failed = new Set<string>();
  let classes: unknown[] = ["Enemy"];
  /** What happened, in order: `load skin`, `abort skin`, `free <name>`, `failed skin: <why>`. */
  const log: string[] = [];
  /** The loads asked for, each of which ends when the case says so. */
  const loads: Array<{ finish(...more: string[]): void; fail(why: string): void }> = [];
  /** What the page does as it is called, before it answers. */
  let meanwhile: (event: string) => void = () => {};
  const say = (event: string) => { log.push(event); meanwhile(event); };
  const held = createSourceScopes<SourceScope>({
    closure: (ids) => new Set(ids.flatMap((id) => [id, ...DEPS[id] ?? []])),
    isFont: (guid) => guid === "face", isModel: (guid) => guid === "rock", failed: (guid) => failed.has(guid), classes: () => classes,
    load: (ids, signal) => new Promise<LoadedSources>((resolve, reject) => {
      const name = ids.join("+");
      signal.addEventListener("abort", () => { say(`abort ${name}`); });
      loads.push({
        finish: (...more) => { resolve({ scope: { holds: new Set([...ids.flatMap((id) => [id, ...DEPS[id] ?? []]), ...more]) }, release: () => { say(`free ${name}`); } }); },
        fail: (why) => { reject(new Error(why)); },
      });
      say(`load ${name}`);
    }),
    loadFailed: (ids, error) => { log.push(`failed ${ids.join("+")}: ${(error as Error).message}`); },
  });
  return {
    held, failed, loads, setClasses: (next: unknown[]) => { classes = next; }, stop: () => { held.dispose(); },
    during: (run: (event: string) => void) => { meanwhile = run; },
    /** An owner's load of what `name` stands for, held. */
    own: (name: string, ...holds: string[]) => held.hold({ scope: { holds: new Set(holds) }, release: () => { say(`free ${name}`); } }),
    take: () => log.splice(0),
  };
}
beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }); });
afterEach(() => { vi.useRealTimers(); });
/** The time after which the sharers of a scope without an owner are handed over. */
const pass = () => { vi.advanceTimersByTime(1000); };
const settled = () => new Promise<void>((resolve) => { setImmediate(resolve); });
const ENEMY = new Set(["enemy", "skin", "rock"]);

it("keeps a shared scope until its last user leaves, however often one of them says so", () => {
  const { held, loads } = scopes();
  const free = vi.fn();
  const owner = held.hold({ scope: { holds: ENEMY }, release: free });
  const first = held.share(["skin"])!, second = held.share(["enemy"])!;
  owner(); owner(); first(); first();
  expect(free).not.toHaveBeenCalled();
  expect(held.holds("skin")).toBe(true);
  second();
  expect(loads).toEqual([]);
  expect(free).toHaveBeenCalledTimes(1);
  expect(held.holds("skin")).toBe(false);
  expect(held.share(["skin"])).toBeNull();
});

it("shares nothing a load of its own could read differently", () => {
  const { held, failed, setClasses } = scopes();
  let current = true;
  held.hold({ scope: { holds: ENEMY, current: () => current }, release: () => {} });
  held.hold({ scope: { holds: new Set(["sign", "face"]) }, release: () => {} });
  expect(held.covers(["skin"])).toBe(true);
  expect(held.covers(["skin", "sign"])).toBe(false);
  expect(held.covers(["face"])).toBe(false);
  expect(held.share(["skin"], new Map([["face", new Set(["bitmap"])]]))).toBeNull();
  // The Class needs the Model whose load failed since; the Texture beside it does not.
  failed.add("rock");
  expect([held.covers(["enemy"]), held.covers(["skin"])]).toEqual([false, true]);
  failed.clear();
  setClasses(["Enemy", "Boss"]);
  expect([held.covers(["rock"]), held.covers(["enemy"]), held.covers(["skin"])]).toEqual([false, false, true]);
  current = false;
  expect(held.covers(["skin"])).toBe(false);
});

it("works out what a load needs, and lists the Classes, once however many scopes it looks at", () => {
  const closure = vi.fn((ids: readonly string[]) => new Set([...ids, "rock"])), classes = vi.fn((): readonly unknown[] => ["Enemy"]);
  const held = createSourceScopes<SourceScope>({ closure, isFont: () => false, isModel: (guid) => guid === "rock", failed: () => false, classes,
    load: () => Promise.reject(new Error("Nothing loads here.")), loadFailed: () => {} });
  for (let i = 0; i < 5; i++) held.hold({ scope: { holds: new Set(["enemy"]) }, release: () => {} });
  classes.mockClear();
  expect(held.share(["enemy"])).toBeNull();
  held.hold({ scope: { holds: ENEMY }, release: () => {} });
  expect(held.covers(["enemy"])).toBe(true);
  expect([closure.mock.calls.length, classes.mock.calls.length]).toEqual([2, 3]);
});

it("uses the smallest scope that covers a load, and the oldest of equal ones", () => {
  const { held, own, take, stop } = scopes();
  const scene = own("scene", "level", "enemy", "skin", "rock"), preload = own("preload", "skin", "a"), later = own("later", "skin", "b");
  const actor = held.share(["skin"])!;
  // After a stop nothing is handed over: what stays is what the load uses.
  stop();
  scene(); later(); preload();
  pass();
  expect(take()).toEqual(["free scene", "free later"]);
  actor();
  expect(take()).toEqual(["free preload"]);
});

describe("once the last owner of a scope left", () => {
  it("is released at once when nobody shares it, and loads nothing", () => {
    const { own, take } = scopes();
    own("scene", "enemy", "skin", "rock")();
    expect(take()).toEqual(["free scene"]);
  });

  it("goes only when a load of what its sharer uses is complete, whose own release frees that load", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), actor = held.share(["skin"])!;
    scene();
    pass();
    await settled();
    expect(take()).toEqual(["load skin"]);
    expect(held.holds("rock")).toBe(true);
    loads[0]!.finish();
    await settled();
    expect(take()).toEqual(["free scene"]);
    expect([held.holds("rock"), held.covers(["skin"])]).toEqual([false, true]);
    actor(); actor();
    expect(take()).toEqual(["free skin"]);
    expect(held.holds("skin")).toBe(false);
  });

  it("waits before it loads anything, and loads only for the sharers that are left by then", async () => {
    const { held, own, take } = scopes();
    const scene = own("scene", "level", "enemy", "skin", "rock", "sign", "face");
    const first = held.share(["skin"])!, second = held.share(["sign"])!;
    scene();
    vi.advanceTimersByTime(600);
    first();
    // Until then it is shared as any other, and nobody who comes or goes makes the others wait longer.
    const third = held.share(["rock"])!;
    expect([take(), held.holds("skin")]).toEqual([[], true]);
    vi.advanceTimersByTime(400);
    expect(take()).toEqual(["load sign", "load rock"]);
    second(); third();
    expect(take()).toEqual(["abort sign", "abort rock", "free scene"]);
  });

  it("goes with its last sharer while it waits, and nothing comes of the wait", () => {
    const { held, own, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), actor = held.share(["skin"])!;
    scene(); actor();
    expect(take()).toEqual(["free scene"]);
    expect(vi.getTimerCount()).toBe(0);
    pass();
    expect(take()).toEqual([]);
  });

  it("loads nothing when a stop comes while it waits", () => {
    const { held, own, take, stop } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), actor = held.share(["skin"])!;
    scene();
    stop();
    expect(vi.getTimerCount()).toBe(0);
    pass();
    expect(take()).toEqual([]);
    actor();
    expect(take()).toEqual(["free scene"]);
  });

  it("loads each list of assets once, and one sharer's never waits for another's", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "level", "enemy", "skin", "rock", "sign", "face");
    const first = held.share(["skin", "rock"])!, second = held.share(["sign"])!, third = held.share(["rock", "skin"])!;
    scene();
    pass();
    expect(take()).toEqual(["load skin+rock", "load sign"]);
    loads[1]!.finish();
    await settled();
    second();
    expect(take()).toEqual(["free sign"]);
    // A load may bring more than its assets are known to require: that is no reason to load them again.
    loads[0]!.finish("lookup");
    await settled();
    expect(take()).toEqual(["free scene"]);
    first();
    expect(take()).toEqual([]);
    third();
    expect(take()).toEqual(["free skin+rock"]);
  });

  it("stays without a load while its sharers use all of it, and no longer than that", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock", "sign", "face"), enemy = held.share(["enemy"])!, sign = held.share(["sign"])!;
    scene();
    pass();
    expect(take()).toEqual([]);
    enemy();
    pass();
    expect(take()).toEqual(["load sign"]);
    loads[0]!.finish();
    await settled();
    sign();
    expect(take()).toEqual(["free scene", "free sign"]);
  });

  it("gives its sharers to another scope that covers them, without a load, and that one does the same in its turn", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), actor = held.share(["skin"])!, next = own("next", "level", "enemy", "skin", "rock");
    scene();
    pass();
    expect(take()).toEqual(["free scene"]);
    next();
    pass();
    expect(take()).toEqual(["load skin"]);
    loads[0]!.finish();
    await settled();
    // The replacement's owner is the actor now: another that shares it is left alone with it, and uses all of it.
    const other = held.share(["skin"])!;
    actor();
    pass();
    expect(take()).toEqual(["free next"]);
    other();
    expect(take()).toEqual(["free skin"]);
  });

  it("hands a replacement over again only when the last of those it was loaded for left", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "level", "enemy", "skin", "rock"), first = held.share(["enemy"])!, second = held.share(["enemy"])!;
    scene();
    pass();
    loads[0]!.finish();
    await settled();
    held.share(["skin"]);
    first();
    pass();
    expect(take()).toEqual(["load enemy", "free scene"]);
    second();
    pass();
    expect(take()).toEqual(["load skin"]);
    loads[1]!.finish();
    await settled();
    expect(take()).toEqual(["free enemy"]);
  });

  it.each([
    ["ends all the same", (load: { finish(): void }) => { load.finish(); }, ["free skin"]],
    ["fails", (load: { fail(why: string): void }) => { load.fail("It was aborted."); }, []],
  ] as const)("aborts a load whose last user goes, and keeps nothing of it when it %s", async (_how, end, freed) => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), first = held.share(["skin"])!, second = held.share(["skin"])!;
    scene(); first();
    pass();
    expect(take()).toEqual(["load skin"]);
    second();
    expect(take()).toEqual(["abort skin", "free scene"]);
    end(loads[0]!);
    await settled();
    expect(take()).toEqual(freed);
    expect(held.holds("skin")).toBe(false);
  });

  it("keeps nothing of a load whose user goes just as it ends", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), actor = held.share(["skin"])!;
    scene();
    pass();
    loads[0]!.finish();
    actor();
    await settled();
    expect(take()).toEqual(["load skin", "abort skin", "free scene", "free skin"]);
    expect(held.holds("skin")).toBe(false);
  });

  it("is shared with nothing new while it goes, whose own load is then a scope of its own", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), actor = held.share(["skin"])!;
    scene();
    pass();
    expect([held.share(["skin"]), held.covers(["rock"]), held.holds("rock")]).toEqual([null, false, true]);
    const late = own("late", "skin");
    loads[0]!.finish();
    await settled();
    actor(); late();
    expect(take()).toEqual(["load skin", "free scene", "free skin", "free late"]);
  });

  it("stays whole after a load that failed, is shared with nothing new, and tries again once another of its users left", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), first = held.share(["skin"])!, second = held.share(["rock"])!;
    scene();
    pass();
    loads[0]!.fail("The file is damaged.");
    await settled();
    // The other's load is still under way.
    expect([take(), held.covers(["skin"])]).toEqual([["load skin", "load rock", "failed skin: The file is damaged."], false]);
    loads[1]!.finish();
    await settled();
    expect([held.share(["enemy"]), held.covers(["skin"]), held.holds("enemy")]).toEqual([null, false, true]);
    pass();
    expect(take()).toEqual(["load skin"]);
    loads[2]!.fail("The file is damaged.");
    await settled();
    // Nobody left since: it does not try by itself.
    pass(); pass();
    expect(take()).toEqual(["failed skin: The file is damaged."]);
    second(); first();
    expect(take()).toEqual(["free rock", "free scene"]);
  });

  it("gives none of its sharers to a scope whose own load failed, though that one covers them", async () => {
    const { held, own, loads, take } = scopes();
    const scene = own("scene", "level", "enemy", "skin", "rock"), first = held.share(["skin"])!;
    scene();
    pass();
    loads[0]!.fail("The device is lost.");
    await settled();
    const other = own("other", "enemy", "skin", "rock"), lasting = held.share(["skin"])!;
    take();
    other();
    pass();
    expect(take()).toEqual(["load skin", "load skin"]);
    loads[1]!.finish();
    loads[2]!.fail("The device is lost.");
    await settled();
    expect(take()).toEqual(["free other", "failed skin: The device is lost."]);
    lasting();
    expect(take()).toEqual(["free skin"]);
    expect(held.holds("enemy")).toBe(true);
    first();
    expect(take()).toEqual(["free scene"]);
  });

  it("waits for its sharers after a stop, and loads nothing", () => {
    const { held, own, take, stop } = scopes();
    const scene = own("scene", "enemy", "skin", "rock"), first = held.share(["skin"])!, second = held.share(["rock"])!;
    stop();
    scene(); first();
    expect(vi.getTimerCount()).toBe(0);
    pass();
    expect(take()).toEqual([]);
    second();
    expect(take()).toEqual(["free scene"]);
  });

  it("is released once, whichever of its users go while the page loads, aborts or releases", async () => {
    const start = () => {
      const page = scopes(), scene = page.own("scene", "level", "enemy", "skin", "rock");
      return { ...page, scene, skin: page.held.share(["skin"])!, rock: page.held.share(["rock"])! };
    };
    // As the first load starts, both go: the second is never asked for.
    const starting = start();
    starting.during((event) => { if (event === "load skin") { starting.skin(); starting.rock(); } });
    starting.scene();
    pass();
    expect(starting.take()).toEqual(["load skin", "abort skin", "free scene"]);
    // As the first load is aborted, the other goes too.
    const aborting = start();
    aborting.during((event) => { if (event === "abort skin") aborting.rock(); });
    aborting.scene();
    pass();
    aborting.skin();
    expect(aborting.take()).toEqual(["load skin", "load rock", "abort skin", "abort rock", "free scene"]);
    // As the scope is released, its users go from where they are by then.
    const releasing = start();
    releasing.during((event) => { if (event === "free scene") { releasing.skin(); releasing.rock(); } });
    releasing.scene();
    pass();
    for (const load of releasing.loads) load.finish();
    await settled();
    expect(releasing.take()).toEqual(["load skin", "load rock", "free scene", "free skin", "free rock"]);
  });
});
