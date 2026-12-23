import { describe, expect, it } from "vitest";
import { ObjectCollector, canHoldReference } from "./object-collector";
import { EngineObject } from "./objects";

let next = 0;
const object = (variables: Record<string, unknown> = {}, classId = "Thing") =>
  new EngineObject({ classId, guid: `o${++next}`, variables });

function collector(scalars: Record<string, string[]> = {}) {
  return new ObjectCollector((classId) => (scalars[classId] ? new Set(scalars[classId]) : undefined));
}

describe("ObjectCollector", () => {
  it("keeps collectable objects a root reaches through variables, arrays, maps and structures", () => {
    const gc = collector();
    const direct = object();
    const inArray = object();
    const mapKey = object();
    const mapValue = object();
    const inStruct = object();
    const chained = object();
    const orphan = object();
    for (const target of [direct, inArray, mapKey, mapValue, inStruct, chained, orphan]) gc.register(target);
    direct.setVariable("Next", chained);
    const root = object({
      Direct: direct,
      List: [null, inArray],
      Lookup: new Map<unknown, unknown>([[mapKey, 1], ["k", mapValue]]),
      Hit: { Actor: inStruct, Distance: 3 },
    });

    const result = gc.collect([root]);

    expect([direct, inArray, mapKey, mapValue, inStruct, chained].map((entry) => entry.destroyed)).toEqual([false, false, false, false, false, false]);
    expect(orphan.destroyed).toBe(true);
    expect(result.collected).toBe(1);
    expect(gc.size).toBe(6);
  });

  it("collects an object once nothing references it any more, and never revives it", () => {
    const gc = collector();
    const held = object();
    gc.register(held);
    const root = object({ Held: held });
    gc.collect([root]);
    expect(held.destroyed).toBe(false);

    root.setVariable("Held", null);
    expect(gc.collect([root]).collected).toBe(1);
    expect(held.destroyed).toBe(true);

    root.setVariable("Held", held);
    expect(gc.collect([root]).collected).toBe(0);
    expect(gc.size).toBe(0);
  });

  it("collects a cycle that no root reaches", () => {
    const gc = collector();
    const a = object();
    const b = object({ Other: a });
    a.setVariable("Other", b);
    gc.register(a);
    gc.register(b);
    expect(gc.collect([object()]).collected).toBe(2);
  });

  it("sets stored references to destroyed objects to None and drops map entries keyed by them", () => {
    const gc = collector();
    const gone = object();
    gone.destroyed = true;
    const kept = object();
    const root = object({
      Direct: gone,
      List: [gone, kept],
      ByKey: new Map([[gone, "x"], [kept, "y"]]),
      ByValue: new Map([["a", gone]]),
      Hit: { Actor: gone },
    });

    const result = gc.collect([root]);

    expect(root.getVariable("Direct")).toBeNull();
    expect(root.getVariable("List")).toEqual([null, kept]);
    expect([...(root.getVariable("ByKey") as Map<unknown, unknown>).keys()]).toEqual([kept]);
    expect((root.getVariable("ByValue") as Map<unknown, unknown>).get("a")).toBeNull();
    expect(root.getVariable("Hit")).toEqual({ Actor: null });
    expect(result.cleared).toBe(5);
  });

  it("keeps objects reported by root sources until the source is removed", () => {
    const gc = collector();
    const pending = object();
    gc.register(pending);
    const remove = gc.addRootSource((visit) => visit([pending]));
    expect(gc.collect([]).collected).toBe(0);
    remove();
    expect(gc.collect([]).collected).toBe(1);
  });

  it("never keeps an object alive through a class instance such as a delegate", () => {
    class Delegate {
      constructor(readonly target: EngineObject) {}
    }
    const gc = collector();
    const listener = object();
    gc.register(listener);
    expect(gc.collect([object({ OnHit: new Delegate(listener) })]).collected).toBe(1);
  });

  it("skips variables the class declares as never holding an object", () => {
    const gc = collector({ Scorer: ["Score"] });
    const hidden = object();
    gc.register(hidden);
    // A scalar-declared variable is not scanned, so what it holds is not a reference.
    expect(gc.collect([object({ Score: { stray: hidden } }, "Scorer")]).collected).toBe(1);
  });

  it("runs release handlers for each collected object, in creation order", () => {
    const gc = collector();
    const first = object();
    const second = object();
    gc.register(first);
    gc.register(second);
    const released: EngineObject[] = [];
    gc.onRelease((entry) => released.push(entry));
    gc.collect([]);
    expect(released).toEqual([first, second]);
  });
});

describe("ObjectCollector cost", () => {
  it("marks each reachable object once, however many references reach it", () => {
    const gc = collector({ Node: ["Index"] });
    const nodes = Array.from({ length: 2000 }, (_, index) => object({ Index: index }, "Node"));
    for (const node of nodes) gc.register(node);
    // A chain, every node also listed in one array, and a cycle back to the start.
    nodes.forEach((node, index) => node.setVariable("Next", nodes[(index + 1) % nodes.length]));
    const root = object({ All: [...nodes], First: nodes[0], Twice: [nodes[0], nodes[0]] });

    const result = gc.collect([root, root]);

    expect(result).toEqual({ marked: nodes.length + 1, collected: 0, cleared: 0 });
    expect(gc.collect([root]).marked).toBe(nodes.length + 1);
  });

  it("scans each container once, however many paths lead to it", () => {
    const gc = collector();
    const held = object();
    gc.register(held);
    // A tree with parent links: every kid leads back to the whole tree.
    const tree = { kids: [] as unknown[], held };
    tree.kids.push({ parent: tree }, { parent: tree });
    const before = gc.workDone;

    // The root (1), its variable (1), the tree's fields (2), two slots, one field per kid (2).
    expect(gc.collect([object({ Tree: tree })])).toEqual({ marked: 2, collected: 0, cleared: 0 });
    expect(gc.workDone - before).toBeLessThanOrEqual(1 + 1 + 2 + 2 + 2 + 1);

    // Each of 20 arrays holds the next one twice: two million paths, 40 slots.
    const last = object();
    gc.register(last);
    let chain: unknown[] = [last, last];
    for (let level = 1; level < 20; level++) chain = [chain, chain];
    const beforeChain = gc.workDone;
    gc.collect([object({ Tree: tree, Chain: chain })]);
    expect(last.destroyed).toBe(false);
    expect(gc.workDone - beforeChain).toBeLessThan(60);
  });

  it("stops a step inside one owner's nested containers, between two of them", () => {
    const gc = collector();
    const held = object();
    gc.register(held);
    const cells = Array.from({ length: 100 }, () => [null, null, null, null] as unknown[]);
    cells[70]![2] = held;
    const root = object({ Grid: cells });

    gc.begin([root]);
    let steps = 0;
    for (let done = false; !done; steps++) {
      const before = gc.workDone;
      done = gc.step(10);
      // The grid itself is one container of 100 slots; nothing else is longer than 4.
      expect(gc.workDone - before).toBeLessThanOrEqual(10 + 100);
    }

    expect(steps).toBeGreaterThan(30);
    expect(gc.finish([root]).collected).toBe(0);
    expect(held.destroyed).toBe(false);
  });
});

describe("ObjectCollector containers", () => {
  it("keeps an object nested deeper than any depth limit, and one first reached at the end of a long path", () => {
    const gc = collector();
    const deep = object();
    const shared = object();
    gc.register(deep);
    gc.register(shared);
    const near = { inner: { held: shared } };
    // A linked list of records; the shared record hangs at its far end too, and is scanned first there.
    let list: unknown = { held: deep, near };
    for (let index = 0; index < 5000; index++) list = { next: list };

    gc.collect([object({ Near: near, List: list })]);
    expect([deep.destroyed, shared.destroyed]).toEqual([false, false]);
    gc.collect([object({ List: list, Near: near })]);
    expect([deep.destroyed, shared.destroyed]).toEqual([false, false]);
  });

  it("ends on data that makes more of itself each time it is read, and keeps what the first such values hold", () => {
    let made = 0;
    let held: EngineObject;
    type Make = () => object;
    // Code can store any plain value in a public field: each of these never ends when followed.
    const makers: Record<string, (make: Make) => object> = {
      getter: (make) => ({ held, get next() { return make(); } }),
      "getter that keeps what it made": (make) => ({ held, get next(): unknown { return ((this as { made?: unknown }).made ??= make()); } }),
      "getter in a stored record": (make) => ({ held, inner: [{ get next() { return make(); } }] }),
      "getter returning a Map": (make) => ({ held, get next() { return new Map([["next", make()]]); } }),
      Proxy: (make) => new Proxy({ held, next: null }, { get: (target, key) => (key === "next" ? make() : Reflect.get(target, key)) }),
      "Proxy of an array": (make) => new Proxy([held, null], { get: (target, key) => (key === "1" ? make() : Reflect.get(target, key)) }),
    };
    for (const [label, maker] of Object.entries(makers)) {
      const gc = collector();
      held = object();
      const inFirst = object();
      gc.register(held);
      gc.register(inFirst);
      made = 0;
      const make: Make = () => (made++, maker(make));
      // What a getter returns is followed like stored data: the object it alone holds stays.
      const root = object({ Data: make(), View: { get first() { return [{ item: inFirst }]; } } });

      gc.begin([root]);
      let steps = 0;
      while (!gc.step(100) && steps < 200) steps++;
      expect(steps, label).toBeLessThan(200);
      expect(gc.finish([root]).collected, label).toBe(0);
      expect(gc.collect([root]).collected, label).toBe(0);
      expect([held.destroyed, inFirst.destroyed], label).toEqual([false, false]);
      // Three passes over the data (the steps, their recheck, the atomic pass), each 64 made values deep, some read twice.
      expect(made, label).toBeLessThan(500);
    }
  });

  it("keeps an object put into a shared container after the first owner to reach it died", () => {
    const list: unknown[] = [];
    const inner: unknown[] = [];
    const map = Object.freeze(new Map<unknown, unknown>([["a", null]]));
    // The units a step spends on the first two roots, their variable and what is in the container.
    const cases: [string, object, (value: unknown) => void, number][] = [
      ["array", list, (value) => list.push(value), 4],
      ["array in a frozen record", Object.freeze({ inner }), (value) => inner.push(value), 5],
      ["frozen Map", map, (value) => map.set("a", value), 6],
    ];
    for (const [label, holder, put, units] of cases) {
      const gc = collector();
      const late = object();
      gc.register(late);
      const dying = object({ Shared: holder });
      const living = object({ Shared: holder });
      const elsewhere = object({ Held: late });

      gc.begin([dying, living, elsewhere]);
      // Both owners and the shared container are scanned; `elsewhere` is not.
      gc.step(units);
      expect(late.collectorMark).toBe(0);
      put(late);
      elsewhere.setVariable("Held", null);
      dying.destroyed = true;
      dying.releaseState();
      while (!gc.step(1)) { /* mark */ }

      expect(gc.finish([living, elsewhere]).collected, label).toBe(0);
      expect(late.destroyed).toBe(false);
    }
  });

  it("clears destroyed references nested in containers that several owners share, and leaves a frozen one alone", () => {
    const gc = collector();
    const gone = object();
    const kept = object();
    gone.destroyed = true;
    const record: Record<string, unknown> = { Actor: gone, Other: kept };
    const map = new Map<unknown, unknown>([["a", gone], [gone, 1], ["list", [gone, kept]], ["record", record]]);
    record.Self = record;
    const frozen = Object.freeze([gone]);

    const result = gc.collect([object({ A: [map, record] }), object({ B: map, C: frozen })]);

    expect(result.cleared).toBe(4);
    expect(record.Actor).toBeNull();
    expect([...map]).toEqual([["a", null], ["list", [null, kept]], ["record", record]]);
    expect(frozen).toEqual([gone]);
  });
});

describe("ObjectCollector incremental cycles", () => {
  it("keeps an object moved in place from a container not yet scanned into one already scanned", () => {
    const gc = collector();
    const moved = object();
    gc.register(moved);
    const scanned = object({ List: [] as unknown[] });
    const later = object({ Hold: [moved] });

    gc.begin([scanned, later]);
    // Take `scanned` (1) and scan its one variable holding an empty array (1): `later` is not reached yet.
    expect(gc.step(2)).toBe(false);
    // A script moves the object between arrays in place: no variable write records it.
    (later.getVariable("Hold") as unknown[]).splice(0, 1);
    (scanned.getVariable("List") as unknown[]).push(moved);
    while (!gc.step(2)) { /* mark */ }

    expect(gc.finish([scanned, later]).collected).toBe(0);
    expect(moved.destroyed).toBe(false);
  });

  it("keeps an object written into a variable already scanned, and one held by a root that appeared", () => {
    const gc = collector();
    const moved = object();
    const created = object();
    gc.register(moved);
    const scanned = object({ Score: 1 });
    const later = object({ Hold: moved });

    gc.begin([scanned, later]);
    expect(gc.step(2)).toBe(false);
    later.setVariable("Hold", null);
    scanned.setVariable("Slot", moved);
    // Created during the cycle and held only by an owned object spawned during it.
    gc.register(created);
    const spawned = object({ Held: created });
    while (!gc.step(2)) { /* mark */ }

    expect(gc.finish([scanned, later, spawned]).collected).toBe(0);
    expect([moved.destroyed, created.destroyed]).toEqual([false, false]);
  });

  it("never collects what an atomic pass at the same moment keeps, under random script changes between steps", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const run = randomGraph(seed);
      for (let cycle = 0; cycle < 12; cycle++) {
        run.gc.begin(run.roots);
        for (let done = false; !done;) {
          run.mutate(run.random.int(4));
          done = run.gc.step(1 + run.random.int(40));
        }
        run.mutate(run.random.int(4));
        const kept = reachableFrom(run.roots, run.sourceValues);
        run.gc.finish(run.roots);
        const lost = run.collectables.filter((entry) => kept.has(entry) && entry.destroyed);
        expect(lost.map((entry) => entry.guid), `seed ${seed}, cycle ${cycle}`).toEqual([]);
      }
      // Bound: once the graph stops changing, the next cycle collects every unreachable object.
      const kept = reachableFrom(run.roots, run.sourceValues);
      run.gc.begin(run.roots);
      while (!run.gc.step(1 + run.random.int(40))) { /* mark */ }
      run.gc.finish(run.roots);
      const alive = run.collectables.filter((entry) => !entry.destroyed);
      expect(alive.map((entry) => entry.guid), `seed ${seed}`).toEqual(run.collectables.filter((entry) => kept.has(entry)).map((entry) => entry.guid));
      expect(destroyedReferences(run.roots, run.sourceValues), `seed ${seed}`).toBe(0);
    }
  });

  it("generates graphs whose data is shared, leads back to itself and holds destroyed references", () => {
    const seen = { shared: 0, cyclic: 0, destroyed: 0 };
    for (let seed = 1; seed <= 60; seed++) {
      const run = randomGraph(seed);
      run.mutate(40);
      const shape = containerShape(run.roots);
      if (shape.shared) seen.shared++;
      if (shape.cyclic) seen.cyclic++;
      if (destroyedReferences(run.roots, []) > 0) seen.destroyed++;
    }
    expect(seen.shared).toBeGreaterThan(20);
    expect(seen.cyclic).toBeGreaterThan(20);
    expect(seen.destroyed).toBeGreaterThan(20);
  });

  it("keeps what is reachable wherever between two units of work the scripts change the graph", () => {
    for (let seed = 1; seed <= 25; seed++) {
      for (let split = 0, done = false; !done; split++) {
        const run = randomGraph(seed);
        run.mutate(20);
        run.gc.begin(run.roots);
        for (let step = 0; step < split && !done; step++) done = run.gc.step(1);
        run.mutate(6);
        while (!run.gc.step(1)) { /* mark */ }
        const kept = reachableFrom(run.roots, run.sourceValues);
        run.gc.finish(run.roots);
        const lost = run.collectables.filter((entry) => kept.has(entry) && entry.destroyed);
        expect(lost.map((entry) => entry.guid), `seed ${seed}, split ${split}`).toEqual([]);

        const left = reachableFrom(run.roots, run.sourceValues);
        run.gc.collect(run.roots);
        expect(run.collectables.filter((entry) => !entry.destroyed), `seed ${seed}, split ${split}`).toEqual(run.collectables.filter((entry) => left.has(entry)));
        expect(destroyedReferences(run.roots, run.sourceValues), `seed ${seed}, split ${split}`).toBe(0);
      }
    }
  });

  it("clears destroyed references held by root sources and by owners no step reached, with nothing to collect", () => {
    const gc = collector();
    const gone = object();
    gone.destroyed = true;
    const board = () => ({ target: gone, seen: [gone], byName: new Map([["last", gone]]) });
    const cleared = { target: null, seen: [null], byName: new Map([["last", null]]) };
    let blackboard = board();
    gc.addRootSource((visit) => visit(blackboard));
    const roots = [object({ Score: 1 }), object({ Target: gone })];

    // All steps ran.
    gc.begin(roots);
    while (!gc.step(1)) { /* mark */ }
    expect(gc.finish(roots)).toEqual({ marked: 2, collected: 0, cleared: 4 });
    expect(blackboard).toEqual(cleared);

    // Collect Garbage or a Scene change finishes the cycle after its first step.
    blackboard = board();
    roots[1]!.setVariable("Target", gone);
    gc.begin(roots);
    expect(gc.step(1)).toBe(false);
    expect(gc.finish(roots).cleared).toBe(4);
    expect(blackboard).toEqual(cleared);
    expect(roots[1]!.getVariable("Target")).toBeNull();
  });

  it("marks what a root source holds within the budget of the steps", () => {
    const gc = collector();
    const held = object();
    gc.register(held);
    const lists = Array.from({ length: 200 }, (_, index) => [index, index === 150 ? held : null]);
    gc.addRootSource((visit) => visit({ lists }));

    gc.begin([]);
    for (let done = false; !done;) {
      const before = gc.workDone;
      done = gc.step(20);
      expect(gc.workDone - before).toBeLessThanOrEqual(20 + lists.length);
    }
    expect(held.collectorMark).not.toBe(0);
    const before = gc.workDone;
    expect(gc.finish([]).collected).toBe(0);
    // Every live collectable was reached, so nothing is scanned again.
    expect(gc.workDone - before).toBe(1);
  });

  it("collects as an atomic pass does when nothing changes during the cycle", () => {
    const gc = collector();
    const held = object();
    const orphan = object();
    gc.register(held);
    gc.register(orphan);
    const roots = Array.from({ length: 40 }, (_, index) => object({ Index: index, Tags: ["a", "b"], Hit: { Actor: index === 7 ? held : null } }));

    gc.begin(roots);
    let steps = 0;
    while (!gc.step(16)) steps++;

    expect(steps).toBeGreaterThan(3);
    expect(gc.finish(roots)).toEqual({ marked: roots.length + 1, collected: 1, cleared: 0 });
    expect([held.destroyed, orphan.destroyed]).toEqual([false, true]);
  });

  it("skips scanning primitive-only owners in O(1) while still catching references written during an incremental cycle", () => {
    const gc = collector();
    const held = object();
    gc.register(held);
    const primOnly = object({ Score: 42, Label: "ok", Alive: true });
    const holder = object({ Held: held });
    expect(primOnly.hasNonPrimitiveVariables).toBe(false);

    gc.begin([primOnly, holder]);
    const workBefore = gc.workDone;
    // Taking primOnly (1) + scanning it (0 map entries walked) does not touch holder yet.
    expect(gc.step(1)).toBe(false);
    expect(gc.workDone - workBefore).toBe(1);

    // Move `held` onto `primOnly` mid-cycle and clear `holder`.
    holder.setVariable("Held", null);
    primOnly.setVariable("Ref", held);
    expect(primOnly.hasNonPrimitiveVariables).toBe(true);
    while (!gc.step(2)) { /* mark */ }

    expect(gc.finish([primOnly, holder]).collected).toBe(0);
    expect(held.destroyed).toBe(false);
  });
});

/** Deterministic random numbers for the differential test. */
function randomSource(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n) };
}

/** The values an object, array, map or record holds; none for anything else. */
function heldValues(value: unknown): unknown[] {
  if (value === null || typeof value !== "object") return [];
  if (value instanceof EngineObject) return value.destroyed ? [] : [...value.variables.values()];
  if (Array.isArray(value)) return value;
  if (value instanceof Map) return [...value].flat(1);
  return Object.getPrototypeOf(value) === Object.prototype ? Object.values(value) : [];
}

/** Everything reached from `start`, found independently of the collector by a plain recursive walk. */
function walk(start: readonly unknown[], seen = new Set<unknown>()): Set<unknown> {
  for (const value of start) {
    if (value === null || typeof value !== "object" || seen.has(value)) continue;
    seen.add(value);
    walk(heldValues(value), seen);
  }
  return seen;
}

/** Objects an atomic pass keeps. */
function reachableFrom(roots: readonly EngineObject[], sourceValues: readonly unknown[]): Set<EngineObject> {
  const reached = [...walk([...roots, ...sourceValues])];
  return new Set(reached.filter((value): value is EngineObject => value instanceof EngineObject && !value.destroyed));
}

/** Slots of reachable owners and unfrozen containers that still hold a destroyed object. */
function destroyedReferences(roots: readonly EngineObject[], sourceValues: readonly unknown[]): number {
  let count = 0;
  for (const holder of walk([...roots, ...sourceValues])) {
    if (Object.isFrozen(holder) && !(holder instanceof Map)) continue;
    for (const value of heldValues(holder)) if (value instanceof EngineObject && value.destroyed) count++;
  }
  return count;
}

/** Whether some container is held twice, and whether one leads back to itself through containers alone. */
function containerShape(roots: readonly EngineObject[]): { shared: boolean; cyclic: boolean } {
  const isContainer = (value: unknown) => value !== null && typeof value === "object" && !(value instanceof EngineObject);
  const holders = new Map<unknown, number>();
  let cyclic = false;
  for (const holder of walk(roots)) {
    for (const value of heldValues(holder)) if (isContainer(value)) holders.set(value, (holders.get(value) ?? 0) + 1);
    if (!isContainer(holder)) continue;
    const inside = new Set<unknown>();
    const stack = heldValues(holder).filter(isContainer);
    for (let value = stack.pop(); value; value = stack.pop()) {
      if (inside.has(value)) continue;
      inside.add(value);
      stack.push(...heldValues(value).filter(isContainer));
    }
    if (inside.has(holder)) cyclic = true;
  }
  return { shared: [...holders.values()].some((count) => count > 1), cyclic };
}

/**
 * Owned roots, collectable objects and a root source, and the changes scripts
 * make between collector steps: variable writes and deletes, in-place array,
 * structure and map edits, aliasing a container into a second variable, moving
 * a reference between owners, Create Object, destroying an owned object and
 * spawning one. Writes reach unreachable objects too, as delegates and the
 * Objects tick list let scripts do. A stored value may be a container some
 * object already holds, so data is shared and leads back to itself, and a
 * frozen structure is around one that still changes (a frozen Map does itself).
 */
function randomGraph(seed: number) {
  const random = randomSource(seed);
  const gc = collector();
  const roots: EngineObject[] = [];
  const collectables: EngineObject[] = [];
  let sourceValues: unknown[] = [];
  gc.addRootSource((visit) => sourceValues.forEach(visit));
  const names = ["A", "B", "C"];
  const pick = <T>(list: readonly T[]): T | undefined => list[random.int(list.length)];
  const live = () => [...roots, ...collectables].filter((entry) => !entry.destroyed);
  const leaf = (): unknown => {
    switch (random.int(8)) {
      case 0: return null;
      case 1: return random.int(10);
      case 2: return [pick(live()) ?? null, 1];
      case 3: return { Actor: pick(live()) ?? null, Distance: 2 };
      case 4: {
        const map = new Map<unknown, unknown>([[pick(live()) ?? "k", pick(live()) ?? null]]);
        return random.int(3) ? map : Object.freeze(map);
      }
      case 5: return pick(containersOf(pick(live()) ?? object())) ?? null;
      case 6: return Object.freeze({ Actor: pick(live()) ?? null, List: [pick(live()) ?? null] });
      default: return pick(live()) ?? null;
    }
  };
  const containersOf = (owner: EngineObject): object[] => {
    const found = new Set<object>();
    const visit = (value: unknown): void => {
      if (value === null || typeof value !== "object" || value instanceof EngineObject || found.has(value)) return;
      found.add(value);
      heldValues(value).forEach(visit);
    };
    owner.variables.forEach(visit);
    return [...found];
  };
  const create = () => {
    const created = object({ [pick(names)!]: leaf() });
    gc.register(created);
    collectables.push(created);
    return created;
  };
  for (let index = 0; index < 4; index++) roots.push(object({ A: leaf() }));
  for (let index = 0; index < 12; index++) {
    const created = create();
    pick(live())!.setVariable(pick(names)!, random.int(2) ? created : [created]);
  }

  const mutate = (count: number) => {
    for (let change = 0; change < count; change++) {
      const owner = pick(live())!;
      const container = pick(containersOf(owner));
      switch (random.int(13)) {
        case 0: owner.setVariable(pick(names)!, leaf()); break;
        case 1: owner.variables.delete(pick(names)!); break;
        case 2: if (Array.isArray(container)) container.push(leaf()); break;
        case 3: if (Array.isArray(container) && container.length > 0) container.splice(random.int(container.length), 1); break;
        case 4: if (Array.isArray(container) && container.length > 0) container[random.int(container.length)] = leaf(); break;
        case 5:
          if (container instanceof Map) container.set(pick(live()) ?? "k", leaf());
          else if (container && !Array.isArray(container) && !Object.isFrozen(container)) (container as Record<string, unknown>)[pick(["Actor", "Other"])!] = leaf();
          break;
        case 6: if (container instanceof Map) container.delete(pick([...container.keys()])); break;
        case 7: {
          // Alias: a script reads a container from one object and stores it on another.
          const alias = pick(containersOf(pick(live())!));
          if (alias) owner.setVariable(pick(names)!, alias);
          break;
        }
        case 8: {
          // Move a reference from one owner to another (a reparent).
          const name = pick(names)!;
          const moved = owner.getVariable(name);
          owner.setVariable(name, null);
          pick(live())!.setVariable(pick(names)!, moved);
          break;
        }
        case 9: {
          const created = create();
          if (random.int(2)) owner.setVariable(pick(names)!, created);
          break;
        }
        case 10:
          if (roots.length > 1 && random.int(2)) {
            const [gone] = roots.splice(random.int(roots.length), 1);
            gone!.destroyed = true;
            gone!.releaseState();
          } else {
            roots.push(object({ A: leaf(), B: leaf() }));
          }
          break;
        case 11: {
          // A parent link: the container, or one it is in, goes into one of the same variable tree.
          const child = pick(containersOf(owner));
          if (Array.isArray(child)) child.push(container);
          else if (child instanceof Map) child.set("parent", container);
          else if (child && !Object.isFrozen(child)) (child as Record<string, unknown>).Parent = container;
          break;
        }
        default: sourceValues = random.int(2) ? [leaf()] : []; break;
      }
    }
  };
  return { gc, roots, collectables, random, mutate, get sourceValues() { return sourceValues; } };
}

describe("canHoldReference", () => {
  it.each([
    [{ type: "object" }, true],
    [{ type: "struct" }, true],
    [{ type: "wildcard" }, true],
    [{ type: "float" }, false],
    [{ type: "vec3", container: "array" }, false],
    [{ type: "int", container: "map", keyTypeId: "object" }, true],
    [{ type: "string", container: "map", keyTypeId: "string" }, false],
  ])("%j → %s", (variable, expected) => {
    expect(canHoldReference(variable)).toBe(expected);
  });
});
