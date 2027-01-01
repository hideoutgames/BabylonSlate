import { BOOL, pin, type CodegenContext, type GraphPin } from "@haptic/scripting";

/**
 * The Teleport checkbox of the nodes that move or turn an actor. Off, as it starts, the actor's Kinematic body is taken
 * there by the next physics step and pushes what is in its way; on, it is put there.
 */
export const teleportPin = (): GraphPin => pin("teleport", "Teleport", "in", BOOL, "data", true, false);

/** The checkbox as the last argument of the context call, which takes a missing one as off. */
export function teleportArgument(ctx: Pick<CodegenContext, "input">): string {
  const teleport = ctx.input("teleport");
  return teleport === "false" ? "" : `, ${teleport}`;
}
