import { COW_HELPERS, mayBeCowContainer, type CodegenContext, type PinType } from "@haptic/scripting";

export function hoistCowHelpers(ctx: Pick<CodegenContext, "hoist">): void {
  ctx.hoist(COW_HELPERS);
}

/**
 * `expr` marked shared (`__cowShare`) when a value of `type` can be an array or Map, for a node that
 * reads it out of another value or a store, or hands it to a call or back from one, whose slot or
 * argument a loop can read many times; otherwise `expr` unchanged.
 */
export function shareIfContainerType(ctx: Pick<CodegenContext, "hoist">, type: PinType | undefined, expr: string): string {
  if (!mayBeCowContainer(type)) return expr;
  hoistCowHelpers(ctx);
  return `__cowShare(${expr})`;
}

/** The type of `node`'s output pin `pinId`. */
export function outputPinType(ctx: Pick<CodegenContext, "node">, pinId: string): PinType | undefined {
  return ctx.node.pins.find((entry) => entry.id === pinId && entry.direction === "out")?.type;
}
