import type { CodegenContext } from "@haptic/scripting";

/**
 * Declares an arithmetic helper once at module scope and returns the call
 * expression, so evaluating a node costs one call instead of a closure
 * allocation plus a call. Arguments are still evaluated once, left to right.
 *
 * `ctx.hoist` dedupes by exact source, so `name` must encode everything that
 * changes `body` (operation, axes): equal names mean equal bodies. The helper
 * uses no `this` or closure state, and `var` keeps repeated or concatenated
 * declarations valid.
 */
export function hoistedCall(
  ctx: Pick<CodegenContext, "hoist">,
  name: string,
  params: string,
  body: string,
  args: readonly string[],
): string {
  ctx.hoist(`var ${name} = (${params}) => ${body};`);
  return `${name}(${args.join(", ")})`;
}

/**
 * `value[name]`, for a name people chose: undefined where `value` is empty or does not hold it itself. Every object
 * inherits a few names (`constructor`, `toString`), and reading one of those must not give what it inherits.
 */
export function ownMember(ctx: Pick<CodegenContext, "hoist">, value: string, name: string): string {
  if (!(name in Object.prototype)) return `(${value})?.[${JSON.stringify(name)}]`;
  return hoistedCall(ctx, "__ownMember", "v, k", "v != null && Object.hasOwn(v, k) ? v[k] : undefined", [value, JSON.stringify(name)]);
}
