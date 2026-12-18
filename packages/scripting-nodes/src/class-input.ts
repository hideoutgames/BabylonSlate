import type { CodegenContext } from "@haptic/scripting";

/**
 * The statement of a node that makes something from the Class on input `pinId` (Spawn Actor, Create Object, Add
 * Component): `make(classId)` runs only when the input holds a Class. With none, as unset, cleared or a wired None,
 * the node makes nothing, output `out` stays None, and Play reports it at the node once (`runtime.nullAccess`); it
 * never falls back to the pin's base Class. `made` is what the report says the node did (`spawned nothing`) and
 * `outLabel` the output's label.
 */
export function withClass(
  ctx: CodegenContext,
  pinId: string,
  made: string,
  out: string,
  outLabel: string,
  make: (classId: string) => string,
): string {
  const report = ctx.reportEmpty?.(pinId,
    `has no Class, so the node ${made} and its ${outLabel} is None. Choose a Class, or check the Class wired into it.`);
  const empty = `${report ? `${report}; ` : ""}${out} = null;`;
  const classId = ctx.input(pinId);
  // A picked Class stays a literal in the call, which the spawnable-light and preload scans read.
  if (!ctx.isWired(pinId)) return classId === '""' ? empty : make(classId);
  return `{ const __class = ${classId}; if (!__class) { ${empty} } else { ${make("__class")} } }`;
}
