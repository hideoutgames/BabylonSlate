import type { ScriptBodyTransform, TagRegistry, TrustGatedNode } from "@haptic/core";
import type { NodeRegistry } from "./node-registry";
import type { DefaultSchemas } from "./type-default-literal";

export type CompileAnchor = {
  line: number;
  column: number;
  assetGuid: string;
  graphId: string;
  nodeId: string;
  bodyLine?: number;
};

/** Lifecycle events an entry node can bind to at runtime. */
export type ScriptEventName =
  "onBeginPlay" | "onTick" | "onCommandRun" | string;

export type CompiledEntryPoint = {
  /** Exported function name. */
  name: string;
  /** Lifecycle event when the entry node is an event node. */
  event?: ScriptEventName;
  /** Entry node id, for diagnostics. */
  nodeId?: string;
  /** The graph the entry node is in, for diagnostics that open it. */
  graphId?: string;
  /** True when the entry point waits on a latent node: calling it returns a thenable for its end. */
  isAsync: boolean;
  /** Prefab component id when this entry is bound to an attached component. */
  componentId?: string;
};

export type CompileResult = {
  source: string;
  anchors: CompileAnchor[];
  /** Name of the first exported entry point. */
  exportName: string;
  /** True when any entry point is async. */
  isAsync: boolean;
  entryPoints: CompiledEntryPoint[];
  /**
   * The trust-gated nodes (`NodeDefinition.trustGate`) whose code this module carries: Execute
   * JavaScript with a body, Open URL and Extension nodes. An unrooted, stripped or excluded node
   * (an empty Execute Script) is not here, as none of its code ships.
   */
  trustGatedNodes: TrustGatedNode[];
};

export type CompileOptions = {
  assetGuid: string;
  registry: NodeRegistry;
  /**
   * Display name of the class whose graph this is. Null-access errors start with it:
   * `Hero: "Target" on Destroy Actor is empty, so the node did nothing. …`
   */
  className?: string;
  /**
   * The project's Enums, Structures and Data Definitions: a missing value reads as the Enum's first member or as a new
   * value of the Structure. One that is not here reads as an empty value.
   */
  typeSchemas?: DefaultSchemas;
  /** Project definitions are embedded so numeric Tag matching survives export. */
  tagRegistry?: TagRegistry;
  exportName?: string;
  /** Export names other modules joined with this one use (a Class's functions): an event of the same name takes another. */
  reservedExportNames?: Iterable<string>;
  /**
   * Release export compiles skip Development Only nodes (Print defaults to it) exactly as every
   * compile skips a disabled node (`isSkippedNode`): exec continues at `then` / Sequence `then_*`,
   * and data outputs pass an input through (`skippedNodePassthroughPin`). Editor Play leaves this unset.
   */
  stripDevelopmentOnly?: boolean;
  /**
   * Editor / debugger compiles insert `ctx.checkInfiniteLoop()` so Play can
   * abort runaway scripts. Release export leaves this unset.
   */
  instrumentInfiniteLoops?: boolean;
  /**
   * Editor Play and Simulation compiles carry the graph debugger's probes:
   * - they report what runs for the instance the editor observes
   *   (`ctx.debugTrace`): each exec node visit, the exec edge taken, and the
   *   values nodes read and produce. An unobserved instance pays one null
   *   check per probe.
   * - they check each exec node against the session's breakpoints
   *   (`ctx.breakpoints`), for every instance. With no breakpoint in the graph
   *   a check is one null check.
   * Ignored when `stripDevelopmentOnly` is set, so release exports never carry it.
   */
  instrumentExecutionTrace?: boolean;
  /** The project has Code classes, whose code changes the vectors and Structures of any object's variables in place. */
  changedByCode?: boolean;
  /** Function-local `let` lines inserted at the start of each export. */
  localPreamble?: string[];
  /**
   * Call Function awaits `invokeFunction` when this returns true for the
   * target class + export name.
   */
  isLatentFunction?: (classId: string, functionName: string) => boolean;
  /** Whether an implementation of the interface method a Call Interface node with `properties` calls waits (`isLatentInterfaceMethod`). */
  isLatentInterfaceCall?: (properties: Record<string, unknown>) => boolean;
  /**
   * Strips the types from each Execute Script body before it is inlined. Without it a body
   * compiles as plain JavaScript, so TypeScript-only syntax fails to parse.
   */
  transformScriptBody?: ScriptBodyTransform;
};
