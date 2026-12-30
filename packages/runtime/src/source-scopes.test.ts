import { expect, it, vi } from "vitest";
import { createSourceScopes, type SourceScope } from "./source-scopes";

const DEPS: Record<string, string[]> = { enemy: ["skin", "rock"], sign: ["face"] };
function scopes() {
  const failed = new Set<string>();
  let classes: unknown[] = ["Enemy"];
  const held = createSourceScopes<SourceScope>({
    closure: (ids) => new Set(ids.flatMap((id) => [id, ...DEPS[id] ?? []])),
    isFont: (guid) => guid === "face", isModel: (guid) => guid === "rock", failed: (guid) => failed.has(guid), classes: () => classes,
  });
  return { held, failed, setClasses: (next: unknown[]) => { classes = next; } };
}
const ENEMY = new Set(["enemy", "skin", "rock"]);

it("keeps a shared scope until its last user leaves, however often one of them says so", () => {
  const { held } = scopes();
  const free = vi.fn();
  const owner = held.hold({ scope: { holds: ENEMY }, release: free });
  const first = held.share(["skin"])!, second = held.share(["enemy"])!;
  owner(); owner(); first(); first();
  expect(free).not.toHaveBeenCalled();
  expect(held.holds("skin")).toBe(true);
  second();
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
  const held = createSourceScopes<SourceScope>({ closure, isFont: () => false, isModel: (guid) => guid === "rock", failed: () => false, classes });
  for (let i = 0; i < 5; i++) held.hold({ scope: { holds: new Set(["enemy"]) }, release: () => {} });
  classes.mockClear();
  expect(held.share(["enemy"])).toBeNull();
  held.hold({ scope: { holds: ENEMY }, release: () => {} });
  expect(held.covers(["enemy"])).toBe(true);
  expect([closure.mock.calls.length, classes.mock.calls.length]).toEqual([2, 3]);
});

it("uses the smallest scope that covers a load, and the oldest of equal ones", () => {
  const { held } = scopes();
  const freed: string[] = [];
  const hold = (name: string, ...holds: string[]) => held.hold({ scope: { holds: new Set(holds) }, release: () => { freed.push(name); } });
  const others = [hold("scene", "level", "enemy", "skin", "rock"), hold("preload", "skin", "a"), hold("later", "skin", "b"), hold("other", "a")];
  held.share(["skin"]);
  // All but the preload's go at once: the load uses that one.
  others[0]!(); others[2]!(); others[3]!();
  expect(freed).toEqual(["scene", "later", "other"]);
});
