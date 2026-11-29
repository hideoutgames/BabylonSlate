import { COW_HELPERS, type CodegenContext } from "@haptic/scripting";

export function hoistCowHelpers(ctx: Pick<CodegenContext, "hoist">): void {
  ctx.hoist(COW_HELPERS);
}
