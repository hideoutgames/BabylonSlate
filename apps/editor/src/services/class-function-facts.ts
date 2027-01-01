import type { SerializedGraph } from "@haptic/core";
import { functionCalls, functionNodes, latentFunctionKey, type NodeRegistry } from "@haptic/scripting";

/** What the header of a graph Class, or of a Scene or Scene Layer with a script, reads beyond that graph (`classHeaderContextForSave`). */
export interface ClassHeaderContext {
  /** The Class's class id, or the one its Scene or Scene Layer runs as. */
  classId: string;
  /** The latent functions of the project (`latentFunctionKey`), the Class's own included; without it only a wait of its own marks a function. */
  latentFunctions?: ReadonlySet<string>;
  /** Which nodes wait by themselves. */
  registry: NodeRegistry;
  /** A Function Library's functions that need a running game, by name: the first node that does (`GraphClassMember.needsGame`). */
  gameFunctions?: ReadonlyMap<string, string>;
}

/**
 * `graph` with each of its own functions that waits marked `async`, as a Code class's `async` method is, with what it
 * calls where that decides whether it waits, and a library's that needs a running game with the node that does.
 */
export function withFunctionFacts(graph: SerializedGraph, { classId, latentFunctions, registry, gameFunctions }: ClassHeaderContext): SerializedGraph {
  return {
    ...graph,
    members: graph.members?.map((member) => {
      if (member.kind !== "function") return member;
      const needsGame = gameFunctions?.get(member.name), calls = functionCalls(functionNodes(graph.functionGraphs?.[member.id]), registry);
      return {
        ...member,
        ...((latentFunctions ? latentFunctions.has(latentFunctionKey(classId, member.name)) : calls === undefined) ? { async: true as const } : {}),
        ...(calls?.length ? { calls } : {}),
        ...(needsGame ? { needsGame } : {}),
      };
    }),
  };
}
