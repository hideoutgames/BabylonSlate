import { describe, expect, it } from "vitest";
import { Actor, ActorComponent } from "@haptic/object-model";
import { TweenRuntime, type TweenReference, type TweenRequest } from "./tween-runtime";

function floatRequest(values: unknown[], identity = {}): TweenRequest & { reference: TweenReference } {
  return { reference: { identity, property: "amount", set: value => { values.push(value); } },
    type: "float", a: 2, b: 10, duration: 2, curve: "linear" };
}

describe("simulation-owned tweens", () => {
  it("writes the initial, intermediate and exact final value and completes only at the endpoint", async () => {
    const runtime = new TweenRuntime(), values: unknown[] = [];
    let completed = false;
    const pending = runtime.start(floatRequest(values)).then(result => { completed = result; });
    expect(values).toEqual([2]);
    runtime.advance(0.5);
    expect(values).toEqual([2, 4]);
    await Promise.resolve();
    expect(completed).toBe(false);
    runtime.advance(2);
    await pending;
    expect(values).toEqual([2, 4, 10]);
    expect(completed).toBe(true);
    runtime.advance(1);
    expect(values).toHaveLength(3);
  });

  it("advances only the tweens whose owner a game pause lets advance, and the rest hold where they are", () => {
    const menu = new Actor({ classId: "Actor" }), player = new Actor({ classId: "Actor" });
    const runtime = new TweenRuntime(), menuValues: unknown[] = [], playerValues: unknown[] = [];
    void runtime.start({ ...floatRequest(menuValues, {}), owner: menu });
    void runtime.start({ ...floatRequest(playerValues, {}), owner: player });
    runtime.advance(0.5, (owner) => owner === menu);
    expect(menuValues).toEqual([2, 4]);
    expect(playerValues).toEqual([2]);
    runtime.advance(0.5);
    expect(menuValues).toEqual([2, 4, 6]);
    expect(playerValues).toEqual([2, 4]);
  });

  it("captures endpoints and waits for both calling and target owners to be admitted", async () => {
    const caller = new Actor({ classId: "Actor" }), target = new Actor({ classId: "Actor" });
    const admitted = new Set([caller]);
    const runtime = new TweenRuntime(owner => !owner || admitted.has(owner as Actor));
    const values: unknown[] = [], a = { x: 1, y: 2 }, b = { x: 5, y: 6 };
    const pending = runtime.start({ ...floatRequest(values), owner: caller, type: "vec2", a, b,
      reference: { ...floatRequest(values).reference, owner: target } });
    a.x = 100; b.y = 100;
    runtime.advance(10);
    expect(values).toEqual([]);
    admitted.add(target);
    runtime.advance(1);
    expect(values).toEqual([{ x: 1, y: 2 }, { x: 3, y: 4 }]);
    admitted.delete(caller);
    runtime.advance(10);
    expect(values).toHaveLength(2);
    admitted.add(caller);
    runtime.advance(1);
    expect(await pending).toBe(true);
    expect(values.at(-1)).toEqual({ x: 5, y: 6 });
  });

  it("replaces overlapping channels on the same storage and preserves unrelated actions", async () => {
    const runtime = new TweenRuntime(), identity = {}, oldValues: unknown[] = [], x: unknown[] = [], other: unknown[] = [];
    const compound = floatRequest(oldValues, identity);
    compound.reference.channels = ["x", "y"];
    const old = runtime.start(compound);
    const independent = runtime.start(floatRequest(other, {}));
    const replacement = floatRequest(x, identity);
    replacement.reference.property = "x";
    const next = runtime.start(replacement);
    runtime.advance(2);
    // Over without B: what waited for it goes on all the same.
    expect(await old).toBe(true);
    expect(await next).toBe(true);
    expect(await independent).toBe(true);
    expect(oldValues).toEqual([2]);
    expect(x).toEqual([2, 10]);
    expect(other).toEqual([2, 10]);
  });

  it("ends a replaced tween as the next advance begins, where tweens that start each other again take turns", () => {
    const runtime = new TweenRuntime(), identity = {}, ended: string[] = [];
    const values: Record<string, unknown[]> = { first: [], second: [] };
    const start = (name: string) => void runtime.start(floatRequest(values[name]!, identity)).then(() => { ended.push(name); if (ended.length < 20) start(name); });
    start("first");
    start("second");
    expect([ended, runtime.size]).toEqual([[], 1]);
    runtime.advance(0.5);
    // First took over again; it begins to move in the next advance.
    expect([ended, runtime.size, values]).toEqual([["first"], 1, { first: [2, 2], second: [2] }]);
    runtime.advance(0.5);
    runtime.advance(0.5);
    expect([ended, runtime.size]).toEqual([["first", "second", "first"], 1]);
  });

  it("holds the end of a replaced tween while a game pause holds its owner", () => {
    const menu = new Actor({ classId: "Actor" }), player = new Actor({ classId: "Actor" }), runtime = new TweenRuntime(), ended: string[] = [];
    for (const [name, owner] of [["menu", menu], ["player", player]] as const) {
      const identity = {};
      void runtime.start({ ...floatRequest([], identity), owner }).then(() => ended.push(name));
      runtime.start({ ...floatRequest([], identity), owner });
    }
    runtime.advance(0.5, (owner) => owner === menu);
    expect(ended).toEqual(["menu"]);
    runtime.advance(0.5);
    expect(ended).toEqual(["menu", "player"]);
  });

  it("completes a tween whose target is destroyed, in the next advance, and none whose own object or session ends", async () => {
    const runtime = new TweenRuntime(), actor = new Actor({ classId: "Actor" });
    const component = new ActorComponent({ classId: "2DTextComponent" }); actor.attachComponent(component);
    const values: unknown[] = [], request = floatRequest(values);
    request.reference.owner = component;
    const pending = runtime.start(request);
    const ended: boolean[] = [];
    void pending.then((completed) => ended.push(completed));
    actor.destroyed = true;
    runtime.cancelInvalid();
    expect([ended, runtime.size]).toEqual([[], 0]);
    runtime.advance(10);
    expect([ended, values]).toEqual([[true], [2]]);
    const owner = new Actor({ classId: "Actor" }), owned = runtime.start({ ...floatRequest(values), owner });
    owner.destroyed = true;
    runtime.cancelInvalid();
    expect(await owned).toBe(false);
    const replaced = runtime.start(floatRequest(values, actor)), other = runtime.start(floatRequest(values, actor));
    runtime.stop();
    expect([await replaced, await other]).toEqual([false, false]);
    expect(await runtime.start(floatRequest(values))).toBe(false);
  });

  it("leaves a running tween alone when one of its value cannot start, which is over as the next advance begins", () => {
    const runtime = new TweenRuntime(), values: unknown[] = [], request = floatRequest(values), ended: string[] = [];
    const tell = (name: string, made: PromiseLike<boolean>) => void made.then((completed) => ended.push(`${name} ${completed}`));
    tell("running", runtime.start(request));
    tell("no B", runtime.start({ ...request, b: Number.NaN }));
    tell("no Duration", runtime.start({ ...request, duration: Number.NaN }));
    tell("no target", runtime.start({ ...request, reference: null }));
    tell("refused", runtime.start({ ...floatRequest([]), reference: { ...request.reference, identity: {}, set: () => false } }));
    expect([ended, runtime.size]).toEqual([[], 1]);
    runtime.advance(2);
    expect([ended, values]).toEqual([["no B true", "no Duration true", "no target true", "refused true", "running true"], [2, 10]]);
  });

  // 0.1 + 0.2 - 0.3, a time left as a game computes it, is over as soon as it starts, by the tolerance.
  it.each([-1, 0, 0.1 + 0.2 - 0.3])("writes B at once at a Duration of %d and is over in the next advance, not in the step that started it", (duration) => {
    const runtime = new TweenRuntime(), values: unknown[] = [], ended: boolean[] = [];
    void runtime.start({ ...floatRequest(values), duration }).then((completed) => ended.push(completed));
    expect([values.at(-1), ended]).toEqual([10, []]);
    runtime.advance(0);
    expect(ended).toEqual([true]);
  });

  it("ends the tweens that were replaced in one step in that order, before one that finishes", () => {
    const runtime = new TweenRuntime(), identity = {}, ended: string[] = [];
    for (const name of ["a", "b", "c", "d"]) void runtime.start({ ...floatRequest([], identity), duration: 0.5 }).then(() => ended.push(name));
    runtime.advance(0.5);
    expect(ended).toEqual(["a", "b", "c", "d"]);
  });

  it("ends a tween whose write is refused and rejects setter errors without poisoning other tweens", async () => {
    const runtime = new TweenRuntime(), values: unknown[] = [], request = floatRequest(values);
    // Refused once it runs: it is over, as when its target goes.
    let takes = true;
    const stopped = runtime.start({ ...floatRequest([]), reference: { ...request.reference, identity: {}, set: () => takes } });
    takes = false;
    runtime.advance(0.5); runtime.advance(0);
    expect(await stopped).toBe(true);
    const broken = runtime.start({ ...request, reference: { ...request.reference, set: () => { throw new Error("write failed"); } } });
    await expect(broken).rejects.toThrow("write failed");
    const healthy = runtime.start(request);
    runtime.advance(2);
    expect(await healthy).toBe(true);
  });
});
