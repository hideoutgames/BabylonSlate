import { emitBody, emitLeaving, jumpBlock, ownRegion, type ChainGroup, type CodegenState, type EmitAlong, type ExecPath, type ForkFrame } from "./compile-codegen-state";

/** The outermost group's variable: what ends a waiting entry hands it the entry's held locals (`assembleModule`). */
export const ENTRY_CHAINS = "__chains";
/** The variable whose `end` finishes a waiting entry, in an entry that has chains (`LATENT_DRIVER`). */
export const ENTRY_WAIT = "__entry";

/**
 * The chains one place in a waiting entry has started, which run at once (`ChainGroup`). `start` runs a chain up to its
 * first wait; one that ends or leaves before it returns how, and one that fails throws, as plain statements would. After
 * a wait the group itself does what a chain leaves for: it runs on from a node the chain leads back to (`again`), or
 * hands a Break or a function's outputs to the code that waits for the group. A Break, or a wire back out of the loop,
 * waits in `left` until every chain is over, the first one reached; a function's outputs go at once, and end the function
 * all the same (`answer`) once that code has gone on or while it still starts other chains. A chain that fails is reported, the others go on, and the
 * code that waits for it ends with them, also around a loop it is left in, unless the chain's wait was only replaced from
 * inside the group: by what runs between its start and the wait for it, or in a chain of it, calls included (`run`, which
 * is the current run until then). Replaced by anything else, such as a second call of the event, it ends the code around
 * it as a wait outside a Sequence does. The outermost group frees the entry's held locals (`hold`) once its last chain is
 * over, however the entry itself ended. Whatever a chain's ending throws is reported, and the chain is over all the same:
 * nothing that waits for the group may hang. One line, declared with `var`, as the driver is.
 */
export const CHAIN_GROUP = "var __chainGroup = (ctx, around, again, answer) => { let open = 0, left, failed, waiter, release; " +
  "const runs = ctx.$runs ?? {}, starter = runs.current ?? null, run = around ? runs.current = { parent: __startedBy(starter), open: 1, starting: true } : starter; " +
  "const settled = () => { if (open > 0) return; const w = waiter; waiter = undefined; " +
  "if (w) failed ? w[1]?.(failed.error) : w[0]?.(left); const r = release; release = undefined; r?.(); }; " +
  "const fail = (error) => group.fail(ctx.$chainFailed ? ctx.$chainFailed(error) : error); " +
  "const over = (finish) => { try { try { finish(); } catch (error) { fail(error); } } finally { group.exit(); } }; " +
  "const group = { " +
  "enter() { open++; if (run) run.open++; around?.enter(); }, " +
  "exit() { open--; if (run) run.open--; try { settled(); } finally { around?.exit(); } }, " +
  "fail(error) { if (ctx.$chainEndsAlone?.(error, run)) return; failed ??= { error }; around?.fail(error); }, " +
  "leave(how) { if (typeof how !== \"object\") { left ??= how; return; } const w = waiter; waiter = undefined; if (w) { w[0]?.(how); return; } if (around) around.leave(how); else answer?.(how.value); left = how; }, " +
  "start(it) { group.enter(); let now = true, ended; " +
  "__latent(ctx, it, undefined, run).then((how) => { if (now) ended = { how }; else over(() => end(how)); }, " +
  "(error) => { if (now) ended = { error }; else over(() => fail(error)); }); " +
  "now = false; if (!ended) return; group.exit(); if (\"error\" in ended) throw ended.error; return ended.how; }, " +
  "hold(free) { if (open > 0) release = free; else free?.(); }, " +
  "then(onDone, onFail) { __startedAll(runs.current, starter); runs.current = starter; if (typeof left === \"object\") onDone?.(left); " +
  "else if (open > 0) waiter = [onDone, onFail]; else failed ? onFail?.(failed.error) : onDone?.(left); } }; " +
  "const end = (how) => { while (how !== undefined) { const next = typeof how === \"string\" ? again?.[how] : undefined; " +
  "if (!next) { group.leave(how); return; } try { how = group.start(next()); } catch (error) { fail(error); return; } } }; " +
  "return group; };";

/**
 * Emits code that waits at its end for the chains started in it. `visited`: the nodes on the way to it. A group that no
 * chain joins leaves no trace.
 */
export function withChains(s: CodegenState, visited: ExecPath, along: EmitAlong, emit: () => void): void {
  const around = s.chains;
  const group: ChainGroup = { opening: emitBody(s, ""), around, fork: s.forks.length, pass: jumpBlock(s, "pass"), visited: new Map(visited), left: { jumps: new Map(), returns: false }, restarts: new Map() };
  s.chains = group;
  emit();
  if (group.pass.used) emitBody(s, "  }");
  if (group.name) closeChains(s, group, along);
  s.chains = around;
}

function nameGroup(s: CodegenState, group: ChainGroup): string {
  if (group.name) return group.name;
  if (group.around) nameGroup(s, group.around);
  else s.outputDecls.set(ENTRY_CHAINS, `  var ${ENTRY_CHAINS};`);
  return group.name = group.around ? `${ENTRY_CHAINS}_${s.nextLabel++}` : ENTRY_CHAINS;
}

/** Starts what `emit` emits as a chain of its own, which goes on by itself once it waits. */
export function startChain(s: CodegenState, emit: () => void): void {
  const group = s.chains!, name = nameGroup(s, group);
  const opening = emitBody(s, "");
  const frame = emitChain(s, emit);
  emitBody(s, "  })());");
  const start = `${name}.start((function* () {`;
  if (frame.jumps.size === 0 && !frame.returns) {
    opening.text = `  ${start}`;
    return;
  }
  const left = `__left_${s.nextLabel++}`;
  opening.text = `  const ${left} = ${start}`;
  emitLeaving(s, left, frame, undefined);
  leaveLater(s, group, frame);
}

function emitChain(s: CodegenState, emit: () => void): ForkFrame {
  const frame: ForkFrame = { jumps: new Map(), returns: false };
  s.forks.push(frame);
  ownRegion(s, emit);
  s.forks.pop();
  return frame;
}

/** What `frame`'s chain leaves for once it has waited, when the code that started it has gone on. */
function leaveLater(s: CodegenState, group: ChainGroup, frame: ForkFrame): void {
  for (const [text, jump] of frame.jumps) {
    if (jump.to?.chains !== group) {
      group.left.jumps.set(text, jump);
      continue;
    }
    const { input } = jump.to;
    const restart = group.restarts.get(input.key) ?? { name: `__again_${s.nextLabel++}`, input, jumps: [] };
    if (!restart.jumps.includes(text)) restart.jumps.push(text);
    group.restarts.set(input.key, restart);
  }
  // A function's outputs end it from any depth, also once the loop around the chain is left.
  if (frame.returns) for (let around: ChainGroup | undefined = group; around; around = around.around) around.left.returns = true;
}

function closeChains(s: CodegenState, group: ChainGroup, along: EmitAlong): void {
  // A chain that runs on from such a node can lead back to another, which is added as this goes.
  for (const { name, input } of group.restarts.values()) {
    emitBody(s, `  function* ${name}() {`);
    const frame = emitChain(s, () => along(s, [{ id: "", targetNodeId: input.nodeId, targetPinId: input.pinId!, viaEdgeIds: [] }], new Map(group.visited)));
    emitBody(s, "  }");
    leaveLater(s, group, frame);
  }
  const again = [...group.restarts.values()].flatMap(({ name, jumps }) => jumps.map((text) => `${JSON.stringify(text)}: ${name}`));
  group.opening.text = `  ${group.around ? "const " : ""}${group.name} = __chainGroup(ctx, ${group.around?.name ?? "undefined"}${again.length > 0 ? `, { ${again.join(", ")} }` : ", undefined"}${!group.around && group.left.returns ? `, (value) => ${ENTRY_WAIT}.end(value)` : ""});`;
  if (group.left.jumps.size === 0 && !group.left.returns) {
    emitBody(s, `  yield ${group.name};`);
    return;
  }
  s.chains = group.around;
  const left = `__left_${s.nextLabel++}`;
  emitBody(s, `  const ${left} = yield ${group.name};`);
  emitLeaving(s, left, group.left, undefined);
}
