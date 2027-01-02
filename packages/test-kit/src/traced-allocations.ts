import { Session } from "node:inspector";
import { setFlagsFromString } from "node:v8";

/** What `tracedAllocations` found: per call of the run, what is made by each function that made any. */
export interface TracedAllocations {
  /** Objects of every kind but numbers, by function: `writeBounds (world-sprite-batcher.ts)`. */
  objects: Map<string, number>;
  /** Numbers that V8 made an object of: each fraction that unoptimised code works out, keeps or hands on. */
  numbers: Map<string, number>;
}

/** What one boxed number takes: nothing else a run makes is as small. */
const NUMBER_BYTES = 16;

type TraceNode = { id: number; callFrame: { functionName: string; url: string }; children: TraceNode[] };

/**
 * Keeps V8 from optimising what is compiled from now on, until the function it returns is called. Optimised code leaves
 * out an object that no one else sees, where it has inlined what makes it, and what it inlines changes with the version,
 * with coverage and with what ran before; unoptimised code makes each that is written. Call it as a test file's first
 * step, before what the file measures has run.
 */
export function neverOptimize(): () => void {
  setFlagsFromString("--no-opt");
  setFlagsFromString("--no-maglev");
  return () => { setFlagsFromString("--opt"); setFlagsFromString("--maglev"); };
}

/**
 * Every object that `run` makes, also one that it drops at once: V8's heap sampler with an interval of one byte, which
 * notes each allocation with its size and its function. After `neverOptimize` the answer is the same at every run, on
 * every version of Node and with coverage: a whole number of objects a call. V8 makes a few objects of its own beside
 * them, now and then, when it notes something about the code again after a collection: readings go on until two are the
 * same, and of each function the lowest counts.
 */
export function tracedAllocations(run: () => void, calls = 20): TracedAllocations {
  const tracedRun = () => { for (let call = 0; call < calls; call += 1) run(); };
  // A list that grows to its size does so before.
  tracedRun();
  let last = readOnce(tracedRun), { objects, numbers } = last;
  for (let reading = 1; reading < MOST_READINGS; reading += 1) {
    const next = readOnce(tracedRun), agrees = sameCounts(last.objects, next.objects);
    objects = lowerCounts(objects, next.objects);
    numbers = lowerCounts(numbers, next.numbers);
    last = next;
    if (agrees) break;
  }
  return { objects: perCall(objects, calls), numbers: perCall(numbers, calls) };
}

/** Readings at most: a run that makes another number each time, such as a part of a longer round, never has two alike. */
const MOST_READINGS = 5;

function sameCounts(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [maker, count] of a) if (b.get(maker) !== count) return false;
  return true;
}

function lowerCounts(a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): Map<string, number> {
  const both = new Map<string, number>();
  for (const [maker, count] of a) if (b.has(maker)) both.set(maker, Math.min(count, b.get(maker)!));
  return both;
}

function perCall(counts: ReadonlyMap<string, number>, calls: number): Map<string, number> {
  return new Map([...counts].map(([maker, count]) => [maker, count / calls]));
}

function readOnce(tracedRun: () => void): TracedAllocations {
  const session = new Session();
  session.connect();
  let profile: { head: TraceNode; samples: Array<{ size: number; nodeId: number }> } | undefined;
  try {
    session.post("HeapProfiler.enable");
    session.post("HeapProfiler.startSampling", { samplingInterval: 1, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true } as never);
    tracedRun();
    session.post("HeapProfiler.stopSampling", (error, result) => {
      if (error) throw error;
      profile = (result as unknown as { profile: typeof profile }).profile;
    });
  } finally { session.disconnect(); }
  const makers = new Map<number, string>();
  const name = (node: TraceNode, inRun: boolean, nearest: string) => {
    const { functionName, url } = node.callFrame, file = url.split(/[/\\]/).at(-1)!.replace(/\?.*$/, "");
    // What the language does for a function (an iterator, a copy of a list) is that function's.
    const maker = file ? `${functionName || "a function"} (${file})` : nearest, within = inRun || functionName === "tracedRun";
    if (within) makers.set(node.id, maker);
    for (const child of node.children) name(child, within, maker);
  };
  name(profile!.head, false, "");
  const objects = new Map<string, number>(), numbers = new Map<string, number>();
  for (const { size, nodeId } of profile!.samples) {
    const maker = makers.get(nodeId);
    if (maker === undefined) continue;
    const into = size === NUMBER_BYTES ? numbers : objects;
    into.set(maker, (into.get(maker) ?? 0) + 1);
  }
  return { objects, numbers };
}
