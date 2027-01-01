import { declarableIdent, sourceUrlComment } from "@haptic/core";
import type { GraphNode, LogicGraph } from "./ir";
import { tagRuntimeSource, usesTagRuntime } from "./tags";
import type {
  CompileAnchor,
  CompiledEntryPoint,
  CompileOptions,
  CompileResult,
} from "./compile-types";
import { eventNameForEntry } from "./compile-events";
import {
  beginEntry,
  emitBody,
  entryDeclarations,
  ENTRY_CHAINS,
  type BodyLine,
  type CodegenState,
  type HoistChunk,
} from "./compile-codegen-state";
import { emitAlong, emitExecChain } from "./compile-exec-chain";
import { CHAIN_GROUP, ENTRY_WAIT, withChains } from "./compile-exec-chains";

/** The module's first lines: its source URL, the probe helpers and the Tag runtime. */
export function modulePreamble(graph: LogicGraph, options: CompileOptions): string[] {
  const preamble = [sourceUrlComment(options.assetGuid)];
  // `var` stays valid when a document concatenates its graphs' modules.
  const traced = options.instrumentExecutionTrace === true && options.stripDevelopmentOnly !== true;
  if (traced) {
    // `text` gives what the debugger shows for a value that holds tags (`tagTextFunction`).
    preamble.push("var __dv = (t, node, pin, value, text) => (t === null ? value : (t.read(node, pin, text === undefined ? value : text(value)), value));");
    preamble.push("var __dw = (t, node, pin, value, text) => (t === null ? value : (t.write(node, pin, text === undefined ? value : text(value)), value));");
    preamble.push("var __bv = (b, node, pin, value) => (b === null ? value : b.read(node, pin, value));");
  }
  if (usesTagRuntime(graph, traced)) {
    preamble.push(...tagRuntimeSource(options.tagRegistry).split("\n"));
  }
  return preamble;
}

/**
 * Runs a latent entry's generator and returns its wait. Each `yield` hands over what the entry
 * waits on: a thenable is waited for, anything else continues at once. A thenable that settles
 * synchronously (the runtime's tick waits) resumes the generator in that same call stack, so a
 * Delay continues inside the tick it ended in; a Promise resumes it in a microtask. A rejected
 * wait is thrown into the generator, which ends the entry through its `finally`. The result is a
 * minimal thenable: `then` calls back at once when the entry has finished, else when it does. `entry` is given an `end`
 * before the first step, which finishes the entry with a value while its generator goes on: a function whose Return a
 * chain of it reached (`CHAIN_GROUP`), which can be while the first step still starts other chains. An error that ends
 * the generator after that has no caller left to go to, so it is reported here. Around each step it
 * notes the run in `ctx.$runs`, whose `parent` is the run that started it, so a wait knows which run replaced it.
 * `open` counts what can still ask about a run: its own graph, and the outputs of its Sequence that wait on. At 0 the runs
 * it started forget it (`__startedBy`), so an event that starts itself again keeps no record of the rounds before.
 * One line, declared with `var`, so concatenated modules may repeat it.
 */
const LATENT_DRIVER = "var __latent = (ctx, it, entry, parent) => { let state = 0, value, waiting = []; " +
  "const runs = ctx.$runs ?? {}, run = { parent: __startedBy(parent ?? runs.current), open: 1 }; " +
  "const settle = (s, v) => { if (state !== 0) { if (s === 2) ctx.$chainFailed?.(v); return; } state = s; value = v; for (const w of waiting.splice(0)) w[s - 1]?.(v); }; " +
  "const step = (input, thrown) => { const before = runs.current; let over = 0, result; runs.current = run; try { for (;;) { let r; " +
  "try { r = thrown ? it.throw(input) : it.next(input); } catch (error) { over = 2; result = error; break; } " +
  "if (r.done) { over = 1; result = r.value; break; } " +
  "const wait = r.value; " +
  "if (wait == null || typeof wait.then !== \"function\") { input = wait; thrown = false; continue; } " +
  "let inline = true, resumed = false; " +
  "wait.then((v) => { if (inline) { resumed = true; input = v; thrown = false; } else step(v, false); }, " +
  "(e) => { if (inline) { resumed = true; input = e; thrown = true; } else step(e, true); }); " +
  "inline = false; if (!resumed) break; } } finally { " +
  "__startedAll(runs.current, run); runs.current = before; if (over) run.open--; } if (over) settle(over, result); }; " +
  "if (entry) entry.end = (v) => settle(1, v); step(undefined, false); " +
  "return { then(onDone, onFail) { if (state === 0) waiting.push([onDone, onFail]); else (state === 1 ? onDone : onFail)?.(value); } }; }; " +
  "var __startedBy = (run) => { for (let at = run; at; at = at.parent) while (at.parent && !at.parent.open) at.parent = at.parent.parent; return run ?? null; }; " +
  // Back in run `to`: a Sequence begun since, by now waited for or left by a Break or a Return, starts nothing more.
  "var __startedAll = (at, to) => { for (; at && at !== to; at = at.parent) if (at.starting) { at.starting = false; at.open--; } };";

/**
 * The wait of an input event's entry: each run it started this tick waits on its own. A run that fails calls back on
 * its own too, so every failure is reported. One line, as above.
 */
const LATENT_RUNS = "var __latentRuns = (runs) => ({ then(onDone, onFail) { let left = runs.length; " +
  "for (const run of runs) run.then(() => { if (--left === 0) onDone?.(); }, onFail); } });";

/** One exported function: its entry point, function-scope declarations and statements. */
export type CompiledEntry = {
  entry: CompiledEntryPoint;
  declLines: string[];
  bodyLines: BodyLine[];
  /** The lines where each run of an input event that waits becomes a function of its own (`emitInputRun`). */
  runs: ReadonlyMap<BodyLine, "start" | "end">;
  /** Whether an output of a Sequence in it waits while the outputs after it go on. */
  chains: boolean;
};

/** Emits the function for `entry`; `null` is the single export of a graph without one. */
export function compileEntry(
  s: CodegenState,
  entry: GraphNode | null,
  exportName: string,
  usedNames: Set<string>,
): CompiledEntry {
  s.entryNodeId = entry?.id ?? "";
  const emit = () => {
    beginEntry(s);
    // Always track epoch boundaries during exec emission; `entryDeclarations` strips them when no memo is used.
    s.useEpoch = true;
    if (entry) withChains(s, new Map(), emitAlong, true, () => emitExecChain(s, entry.id));
    else emitBody(s, `  // empty graph`);
  };
  s.waits.clear();
  s.hasOutputsInOrder = false;
  emit();
  // Which outputs of a Sequence wait, and that there is one, is known once every node on them has been compiled.
  if (s.hasOutputsInOrder && s.waits.size > 0) emit();

  const name = uniqueName(
    entry ? entryExportName(entry, exportName) : exportName,
    usedNames,
  );
  // Before `s.body` is read below: an entry without memos drops its epoch lines.
  const closures = entryDeclarations(s);
  const runs = new Map<BodyLine, "start" | "end">(s.isAsync ? s.inputRuns.flatMap(({ start, end }) => [[start, "start"], [end, "end"]] as const) : []);
  return {
    entry: {
      name,
      event: entry ? eventNameForEntry(entry) : undefined,
      nodeId: entry?.id,
      ...(entry ? { graphId: s.graph.id } : {}),
      isAsync: s.isAsync,
      ...(entry ? entryComponentId(entry) : {}),
    },
    declLines: [
      ...(s.usesLoopGuard ? ["  const __lg = ctx.loopGuard;"] : []),
      ...(s.traceExecution
        ? [`  const __dbg = ctx.debugTrace === null ? null : ctx.debugTrace.graph(${JSON.stringify(s.options.assetGuid)}, ${JSON.stringify(s.graph.id)});`]
        : []),
      ...(s.checkBreakpoints
        ? [`  const __bp = ctx.breakpoints === null ? null : ctx.breakpoints.graph(${JSON.stringify(s.options.assetGuid)}, ${JSON.stringify(s.graph.id)});`]
        : []),
      ...s.outputDecls.values(),
      ...closures,
    ],
    bodyLines: s.body.filter((line) => line.text !== "" || runs.has(line)),
    runs,
    chains: s.outputDecls.has(ENTRY_CHAINS),
  };
}

/** Joins the preamble, hoisted chunks and entry functions into the module and its anchors. */
export function assembleModule(
  s: CodegenState,
  preamble: string[],
  compiledEntries: CompiledEntry[],
  exportName: string,
): CompileResult {
  const finalLines = [...preamble];
  if (compiledEntries.some((compiled) => compiled.entry.isAsync)) finalLines.push(LATENT_DRIVER);
  if (compiledEntries.some((compiled) => compiled.runs.size > 0)) finalLines.push(LATENT_RUNS);
  if (compiledEntries.some((compiled) => compiled.chains)) finalLines.push(CHAIN_GROUP);
  const anchors: CompileAnchor[] = [];

  // Chunks without body anchors (math helpers) go first. A stack frame inside
  // one then has no preceding anchor, so error mapping falls through to the
  // calling statement instead of landing on an earlier ExecuteScript body.
  const hasBodyAnchors = (chunk: HoistChunk) => (chunk.bodyAnchors?.length ?? 0) > 0;
  for (const chunk of [
    ...s.hoisted.filter((entry) => !hasBodyAnchors(entry)),
    ...s.hoisted.filter(hasBodyAnchors),
  ]) {
    const lines = chunk.source.split("\n");
    for (let i = 0; i < lines.length; i++) {
      finalLines.push(lines[i]!);
      const bodyAnchor = chunk.bodyAnchors?.find(
        (entry) => entry.relativeLine === i + 1,
      );
      if (bodyAnchor) {
        anchors.push({
          line: finalLines.length,
          column: 1,
          assetGuid: s.options.assetGuid,
          graphId: s.graph.id,
          nodeId: chunk.nodeId,
          bodyLine: bodyAnchor.bodyLine,
        });
      }
    }
  }

  for (const { entry, declLines, bodyLines, runs, chains } of compiledEntries) {
    const locals = [...(s.options.localPreamble ?? []), ...declLines];
    // A waiting latent frame holds its locals in a promise the engine cannot
    // see; registering them keeps the objects they hold alive meanwhile.
    const held = entry.isAsync ? heldValues(locals, bodyLines) : [];
    // A latent function is a generator that yields each wait; `__latent` runs it.
    const answered = chains && runs.size === 0;
    const openLatent = (before: string) => {
      finalLines.push(`  ${before}__latent(ctx, (function* () {`, ...locals);
      if (held.length > 0) finalLines.push(`  const __haptic_frame = ctx.holdFrame?.(() => [${held.join(", ")}]);`, `  try {`);
    };
    const closeLatent = (after: string, entry = "") => {
      // What the chains still waiting hold stays alive until the last of them is over.
      if (held.length > 0) finalLines.push(chains ? `  } finally { ${ENTRY_CHAINS} ? ${ENTRY_CHAINS}.hold(__haptic_frame) : __haptic_frame?.(); }` : `  } finally { __haptic_frame?.(); }`);
      finalLines.push(`  })()${entry})${after}`);
    };
    // The export stays an ordinary function, whose result is the entry's wait.
    const waitsAsOne = entry.isAsync && runs.size === 0;
    finalLines.push(`export function ${entry.name}(ctx) {`);
    if (answered) finalLines.push(`  const ${ENTRY_WAIT} = {};`);
    if (waitsAsOne) openLatent("return ");
    else finalLines.push(...locals);
    if (runs.size > 0) finalLines.push("  let __runs;");
    for (const line of bodyLines) {
      const run = runs.get(line);
      if (run === "start") openLatent("(__runs ??= []).push(");
      else if (run === "end") closeLatent(");");
      else finalLines.push(line.text);
      if (line.anchor) {
        anchors.push({ ...line.anchor, line: finalLines.length });
      }
    }
    if (waitsAsOne) closeLatent(";", answered ? `, ${ENTRY_WAIT}` : "");
    if (runs.size > 0) finalLines.push("  return __runs && __latentRuns(__runs);");
    finalLines.push(`}`);
  }

  return {
    source: finalLines.join("\n") + "\n",
    anchors,
    exportName: compiledEntries[0]?.entry.name ?? exportName,
    isAsync: compiledEntries.some((c) => c.entry.isAsync),
    entryPoints: compiledEntries.map((c) => c.entry),
    trustGatedNodes: [...s.trustGatedNodes.values()],
  };
}

function uniqueName(base: string, used: Set<string>): string {
  let name = base;
  let index = 2;
  while (used.has(name)) name = `${base}_${index++}`;
  used.add(name);
  return name;
}

function entryExportName(entry: GraphNode, fallback: string): string {
  const event = eventNameForEntry(entry);
  // The runtime dispatches events by `CompiledEntryPoint.event`, so only the export is renamed.
  return event === undefined ? fallback : declarableIdent(event);
}

function entryComponentId(entry: GraphNode): { componentId?: string } {
  const id = entry.properties.componentId;
  if (typeof id !== "string" || !id.trim()) return {};
  return { componentId: id.trim() };
}

/** What a waiting frame can still read: the names `let` lines declare (locals, node outputs, subject slots) and its arguments. */
function heldValues(lines: readonly string[], body: readonly BodyLine[]): string[] {
  const names: string[] = [];
  const readsArguments = (text: string) => /\bctx\.(?:args|commandArgs)\b/.test(text);
  if (lines.some(readsArguments) || body.some((line) => readsArguments(line.text))) names.push("ctx.args");
  for (const line of lines) {
    const match = /^\s*let\s+([^;=]+)/.exec(line);
    if (!match) continue;
    for (const part of match[1]!.split(",")) {
      const name = part.trim();
      if (/^[A-Za-z_$][\w$]*$/.test(name)) names.push(name);
    }
  }
  return names;
}
