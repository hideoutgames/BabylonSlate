/**
 * Why a node needs a trusted project (Workspace Trust). In a project this computer does not trust,
 * Play, Simulate, Preview Build and packaging refuse a script whose compiled code holds such a node.
 * - `executeScript`: Execute Script with a body, whose code runs unsandboxed.
 * - `openUrl`: Open URL, which opens any web address the graph builds.
 * - `extension`: a node an Extension contributes, which calls that Extension's game code.
 * - `code`: a Code asset's class, whose TypeScript runs unsandboxed like an Execute Script body.
 */
export type TrustGateKind = "executeScript" | "openUrl" | "extension" | "code";

/** One node of a compiled script that only a trusted project may run (`NodeDefinition.trustGate`). */
export interface TrustGatedNode {
  nodeId: string;
  kind: TrustGateKind;
  /** The node's display name (`Execute Script`, `Open URL`, an Extension node's title, a Code asset's name), for the refusal. */
  title: string;
}
