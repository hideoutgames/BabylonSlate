import type { CodegenContext } from "@haptic/scripting";

/** The output a node leaves at its empty value when it makes nothing: `name` from `ctx.output`, shown as `label`. */
export type EmptyOutput = { name: string; label: string; value?: "null" | "false" };

/**
 * The statement of a node whose work needs the Class or asset on input `pinId` (Spawn Actor, Create Object, Spawn
 * Particles, Change Scene): `run(value)` runs only when the input holds one. With none, as unset, cleared or a wired
 * None, the node does nothing, its `output` keeps its empty value (None, or false), and Play reports it at the node
 * once (`runtime.nullAccess`); it never falls back to a base Class or hands "" to the host. `did` is what the report
 * says the node did (`spawned nothing`).
 */
export function withPick(
  ctx: CodegenContext,
  pinId: string,
  did: string,
  run: (value: string) => string,
  output?: EmptyOutput,
): string {
  const pickedType = ctx.node.pins.find((entry) => entry.id === pinId)?.type.kind;
  const noun = pickedType === "classRef" ? "Class" : "asset";
  const article = noun === "Class" ? "a" : "an";
  const empty = output?.value ?? "null";
  const tail = output ? ` and its ${output.label} is ${empty === "null" ? "None" : empty}` : "";
  const report = ctx.reportEmpty?.(pinId,
    `has no ${noun}, so the node ${did}${tail}. Choose ${article} ${noun}, or check the ${noun} wired into it.`);
  const none = [report, output ? `${output.name} = ${empty}` : ""].filter(Boolean).join("; ");
  const value = ctx.input(pinId);
  // A picked value stays a literal in the call, which the spawnable-light and preload scans read.
  if (!ctx.isWired(pinId)) return value === '""' ? (none ? `${none};` : "") : run(value);
  return `{ const __picked = ${value}; if (!__picked) { ${none ? `${none};` : ""} } else { ${run("__picked")} } }`;
}

/**
 * The value of Class input `pinId` of a node that filters or tests by it (Get All Actors of Class, Cast to, Class Is
 * Child Of): a wired Class that is None as the node runs is reported at the node once (`runtime.nullAccess`), saying
 * the node `did` (`found nothing and its Out is None`), and the node then does what it does with none. An unwired
 * empty pick is a compile warning (`whenEmpty`) and reports nothing here.
 */
export function wiredClassInput(ctx: CodegenContext, pinId: string, did: string): string {
  const value = ctx.input(pinId);
  if (!ctx.isWired(pinId) || !ctx.reportEmpty || !ctx.allocTemp) return value;
  const report = ctx.reportEmpty(pinId, `has no Class, so the node ${did}. Check the Class wired into it.`);
  const held = ctx.allocTemp();
  return `(${held} = (${value}), ${held} || ${report}, ${held})`;
}
