import type { Node } from "@babylonjs/core/node";

/** A node's children as Babylon holds them (Babylon 9.40 internals): `getChildren` would allocate on every walk. */
export function childrenOf(node: Node): readonly Node[] | null | undefined {
  return (node as unknown as { _children?: Node[] | null })._children;
}
