/**
 * Graphs of execution flow written as their wires, and what such a project logs in each tick. For tests of order and
 * waiting: Sequence, loops, latent functions, Call Interface.
 */
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createActor, createDefaultScene, type SerializedActor } from "@haptic/core";
import { createInProcessRuntime } from "@haptic/runtime";
import { compileDocs, exec, node, type ClassDoc, type KitEdge, type KitNode } from "./class-model-kit";

/** The ways a Class graph is compiled, as `compileDocs` options. */
export const COMPILE_MODES = [["Play", {}], ["a release export", { stripDevelopmentOnly: true }], ["the debugger's trace", { instrumentExecutionTrace: true }]] as const;
/** The seconds of a tick in `ticks`. */
export const TICK = 0.1;

/**
 * A graph from its wires: one line is a path of node names, each made by its name the first time it is used. `seq…` is a
 * Sequence, `d<n>…` a Delay that ends in the n-th tick after it started, `loop<n>…` a For Loop of n passes, `break…` a
 * Break and a name in capitals a Log of that name; `a:pin` leaves `a` by that output, `b@pin` enters `b` by that
 * input. Others are given in `nodes`.
 */
export function flowGraph(lines: readonly string[], nodes: readonly KitNode[] = [], more: readonly KitEdge[] = []): { nodes: KitNode[]; edges: KitEdge[] } {
  const made = new Map(nodes.map((entry) => [entry.id, entry]));
  const named = (name: string): KitNode => {
    const found = made.get(name);
    if (found) return found;
    const count = Number(/^[a-z]+(\d+)/.exec(name)?.[1]);
    const fresh = name.startsWith("seq") ? node(name, "flow.sequence", { count: 4 })
      : name.startsWith("loop") ? node(name, "flow.forLoop", { "default:firstIndex": 1, "default:lastIndex": count })
      : name.startsWith("break") ? node(name, "flow.break")
      : /^d\d/.test(name) ? node(name, "timers.delay", { "default:duration": count * TICK - TICK / 2 })
      : node(name, "debug.log", { "default:message": name, category: "Kit" });
    made.set(name, fresh);
    return fresh;
  };
  const edges: KitEdge[] = [...more];
  for (const line of lines) {
    const steps = line.split(" ");
    for (let index = 1; index < steps.length; index++) {
      const [from, pin] = steps[index - 1]!.split("@")[0]!.split(":"), [to, entry] = steps[index]!.split(":")[0]!.split("@");
      edges.push(exec(named(from!), named(to!), pin === undefined ? undefined : /^\d$/.test(pin) ? `then${pin}` : pin, entry));
    }
  }
  return { nodes: [...made.values()], edges };
}

/** Runs `docs` and returns what each tick logged, tick 0 being Begin Play: `"0 A B"`, and what still ran once it was stopped. */
export async function ticks(docs: readonly ClassDoc[], count: number, compile: object = {}, each?: (tick: number, runtime: ReturnType<typeof createInProcessRuntime>) => void | Promise<void>,
  { actors = [createActor("main", "Main", { classId: "Main" })], scripts = [], options = {} }: {
    actors?: SerializedActor[]; scripts?: readonly ScriptBundleEntry[]; options?: Partial<Parameters<typeof createInProcessRuntime>[0]>;
  } = {}) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    ...options, seed: 1, preferSoftwarePhysics: true, dt: TICK, playSceneGuid: "sequence", onCommand: (command) => { commands.push(command); options.onCommand?.(command); },
    playScene: { ...createDefaultScene(), actors },
  });
  await runtime.loadScripts([...scripts, ...compileDocs(docs, compile)]);
  await runtime.realizePlayWorld();
  const settle = async () => { for (let turn = 0; turn < 12; turn++) await Promise.resolve(); };
  const lines: string[] = [];
  let read = 0;
  const take = (tick: number) => {
    const logs = commands.slice(read).flatMap((command) => command.type === "log" && command.category === "Kit" ? [command.message] : []);
    read = commands.length;
    if (logs.length > 0) lines.push(`${tick} ${logs.join(" ")}`);
  };
  runtime.start();
  await settle();
  take(0);
  for (let tick = 1; tick <= count; tick++) {
    await each?.(tick, runtime);
    runtime.tick();
    await settle();
    take(tick);
  }
  const held = (runtime as unknown as { scriptHost: { latentFrames: { size: number } } }).scriptHost.latentFrames.size;
  runtime.stop();
  await settle();
  const stopped = lines.length;
  take(count);
  return { lines: lines.slice(0, stopped), afterStop: lines.slice(stopped), held, problems: commands.flatMap((command) => command.type === "diagnostic" ? [command.message] : []) };
}
