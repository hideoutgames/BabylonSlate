import type { ScriptBodyTransform, TrustGateKind } from "@haptic/core";
import type { PinType } from "./types";
import type { GraphNode, GraphPin, LogicGraph } from "./ir";
import { registerDevelopmentOnlyByDefaultTypeId } from "./node-enabled-state";
import type { StructuredFlowMeta } from "./structured-flow";

/** 1-based line in a hoist chunk mapped to an Execute Script body line. */
export type HoistBodyAnchor = {
  relativeLine: number;
  bodyLine: number;
};

/**
 * Unboxed scalar representation of a vector/quat/color wire. When a pure node
 * emits `codegenUnboxed`, consumers read individual scalar expressions (`x`, `y`,
 * `z`, `w`) directly after running `setup` once, avoiding intermediate object
 * allocations across math chains.
 */
export type UnboxedVector =
  | { kind: "vec2"; x: string; y: string; setup?: string }
  | { kind: "vec3"; x: string; y: string; z: string; setup?: string }
  | { kind: "rotator"; pitch: string; yaw: string; roll: string; setup?: string }
  | { kind: "vec4" | "quat" | "color"; x: string; y: string; z: string; w: string; setup?: string };

export type CodegenContext = {
  graph: LogicGraph;
  node: GraphNode;
  /** Resolved expression text for an input data pin (or default). */
  input(pinName: string): string;
  /**
   * Unboxed scalar expressions for a vector/quat/color input pin when available
   * (either wired from an unboxed producer or a disconnected constant default).
   * Returns undefined when the input must be read as a boxed object.
   */
  inputUnboxed?(pinName: string): UnboxedVector | undefined;
  /**
   * Resolve a writable variable input without evaluating its current value: an expression for the
   * variable's reference (`{ get, peek, set }`, see `CONTAINER_REFERENCE_HELPERS`), or `null` when none
   * is wired or the object holding it is gone.
   */
  reference?(pinName: string): string;
  /**
   * `reference(pinName)`, reporting at this node why it is null when the variable belongs to another object: a Target
   * that is None as `runtime.nullAccess` (`"<Pin>" on <Node> is the variable "<Name>" of a Target that is None, …`),
   * a destroyed one as a destroyed access setting the variable. Each once per node in the Output Log, counted in the
   * Session Report. The node still does nothing with a null reference.
   */
  ownedReference?(pinName: string): string;
  /**
   * After `input(pinName)`: the reference of the variable that value was read from, with the same Target, for a node
   * that may have to store into it. Undefined when it comes from no variable. It may only be evaluated after the input.
   */
  readReference?(pinName: string): string | undefined;
  /** Run this node's outgoing execution chain only when this expression is true. */
  continueIf?(expression: string): void;
  /** Choose exactly one outgoing execution pin after this node completes. */
  branch?(expression: string, truePin: string, falsePin: string): void;
  /** As `branch` among several: the output whose `literal` the expression's value is, else `otherwise`. */
  selectOutput?(expression: string, outputs: readonly { literal: string; pinId: string }[], otherwise: string): void;
  /** The execution input this code runs the node from. */
  enteredBy?: string;
  /**
   * A latent node whose outputs run at different times: run output pin `pinId`'s execution chain here, between the
   * node's own statements, when `expression` is true. Once a node runs an output this way, nothing runs after it.
   */
  runOutputIf?(expression: string, pinId: string): void;
  /** As `runOutputIf`: runs `truePin`'s chain when `expression` is true, else `falsePin`'s. Where both lead to the same node, it is written once. */
  runOneOutput?(expression: string, truePin: string, falsePin: string): void;
  /**
   * A latent node with an output that waits while its other outputs go on (Move to's On Finished): starts output
   * `pinId`'s chain here as its own wait, which runs it once `expression` (it may `yield`) is true, and returns its name
   * for `joinOutput`. The entry must be latent (`requestAsync`). It ends the block of the node's subject inputs: without
   * them the chain ends at once and the outputs the node runs after it still run.
   */
  forkOutputIf?(expression: string, pinId: string): string;
  /**
   * Waits here for a chain `forkOutputIf` started. A chain that left for a node outside it (a wire back, a Break, a
   * function Output) goes on from here.
   */
  joinOutput?(fork: string): void;
  /**
   * A latent node with one output that waits while the other goes on, each as an output of a Sequence does (a Tween's
   * Completed beside its Out): `expression` is evaluated now and must `yield` something that does not end in this step;
   * `waited`'s chain runs once it is true. `now`'s chain runs after the node has started. Nothing runs after the node.
   * Without a subject input only `now` runs.
   */
  waitBeside?(expression: string, waited: string, now: string): void;
  /** Ends the function with this object of outputs, from inside a started chain too. */
  returnValue?(expression: string): void;
  /**
   * Static type of the source pin wired into an input data pin (resolved in
   * compileGraph; declared in transition-rule graphs). Undefined when the
   * input is disconnected or its source is stripped from this build.
   */
  inputType?(pinName: string): PinType | undefined;
  /**
   * True when any edge targets the input pin with this id, whatever its
   * source (a stripped or dangling source still counts as wired).
   */
  isWired(pinId: string): boolean;
  /**
   * True when any outgoing edge reads the output pin with this id, or when
   * execution tracing / breakpoints observe all node outputs.
   */
  isOutputWired?(pinId: string): boolean;
  /**
   * True when an outgoing edge reads the output pin with this id. Unlike
   * `isOutputWired`, execution tracing and breakpoints do not count.
   */
  hasOutputConsumer?(pinId: string): boolean;
  /**
   * Deduplicate and hoist an immutable module-scope constant (`Object.freeze(...)`),
   * returning its identifier so hot loops allocate nothing for constant fallbacks.
   */
  poolConstant?(literal: string): string;
  /**
   * The value a missing `type` reads as: an Enum's first member, a new value of a Structure (each field at its default),
   * the type's own default for any other. A new object at each evaluation.
   */
  defaultLiteral?(type: PinType): string;
  /** What a value of Structure `guid` that lacks its field `name` reads for it; undefined for a field the project does not have. */
  fieldDefaultLiteral?(guid: string, name: string): string | undefined;
  /** Allocate a function-local scalar temporary name (`__u0`, …), declared only when used. */
  allocTemp?(): string;
  /**
   * True when this `variables.get` reads a container (`array` or `map`) whose
   * reference escapes to a non-observer consumer and must be marked shared, or,
   * in a project with Code, a vector or Structure that stays in use.
   */
  mustShareContainer?: boolean;
  /** True when this `variables.get` reads a container that nothing keeps after the nodes reading it, so it takes no ownership of it. */
  onlyLooksAtContainer?: boolean;
  /**
   * The statement that reports input `pinName` empty as the node runs (`runtime.nullAccess` at this node, once per
   * node in the Output Log, counted in the Session Report): `"<Pin>" on <Node> <tail>`, after the Class name.
   */
  reportEmpty?(pinName: string, tail: string): string;
  /** Temp var name for an output data pin. */
  output(pinName: string): string;
  /** Emit a statement with an optional anchor override. */
  emit(statement: string, anchorNodeId?: string): void;
  /**
   * Hoist a module-scope function or constant, declared once per graph. Declare it with `var` or
   * `function`: a Class joins its graphs' modules, so another graph's code may declare it again.
   * `bodyAnchors` are 1-based lines within this chunk that map to the user body.
   */
  hoist(
    source: string,
    bodyAnchors?: readonly HoistBodyAnchor[],
  ): void;
  /**
   * Mark the entry point latent: it compiles to a generator, and a statement waits with
   * `(yield <thenable>)`, never `await`. Latent definitions are marked automatically.
   */
  requestAsync(): void;
  /** The compile's `transformScriptBody`: strips an Execute Script body's types, keeping its lines. */
  transformScriptBody?: ScriptBodyTransform;
  /**
   * True when Call Function should `await` the target (Delay or other latent
   * work inside that Function).
   */
  isLatentFunction?(classId: string, functionName: string): boolean;
  /** Whether the method this Call Interface node calls can have to be waited for. */
  isLatentInterfaceCall?(properties: Record<string, unknown>): boolean;
  /**
   * Pure codegen: an expression reading `expression` evaluated at most once
   * per executing statement, so several outputs can share one evaluation.
   * Returns `expression` unchanged when the node has fewer than two wired
   * outputs. Missing where the host compiles without statements (callers fall
   * back to `expression`).
   */
  shared?(expression: string): string;
  /**
   * Pure codegen for outputs that describe one result, such as Random Array Item's Item and Index:
   * the returned function gives an output's read of one evaluation of `expression`. Reads within a
   * statement share an evaluation; a later statement keeps it until it reads an output already read
   * since, which evaluates `expression` again. So outputs read by different nodes belong together,
   * and a node that reads again gets a new evaluation. Reads `expression` afresh each time when the
   * node has fewer than two wired outputs. Missing where the host compiles without statements
   * (callers fall back to `shared`).
   */
  sharedResult?(expression: string): (outputId: string) => string;
  indent: string;
};

export type NodeDefinition = {
  id: string;
  title: string;
  category: string;
  /**
   * An extension node's description, written by its author. Catalog nodes leave it out: their description is the
   * first paragraph of their documentation page (`docs/scripting/<graph>/<node>.md`).
   */
  description?: string;
  /** Add Node search metadata; never part of an authored graph. */
  searchAliases?: readonly string[];
  pins: (properties: Record<string, unknown>) => GraphPin[];
  /** Pure expression nodes return a map of output pin name → expression. */
  codegen: (ctx: CodegenContext) => void | Record<string, string>;
  /** Optional unboxed scalar codegen for pure vector/quat/color outputs. */
  codegenUnboxed?: (ctx: CodegenContext) => Record<string, UnboxedVector> | undefined;
  pure?: boolean;
  /**
   * Purity set by the node's properties: a Call of a Pure function. The node
   * is pure when `pure` is set or this returns true (`isPureNode`).
   */
  pureWhen?: (properties: Record<string, unknown>) => boolean;
  /** No observable reads/effects beyond inputs. Allows caching immutable outputs
   * only when every dependency is also referentially transparent. */
  referentiallyTransparent?: boolean;
  latent?: boolean;
  /**
   * A latent node that waits only while this exec output is wired (Move to's On Finished): unwired, its entry
   * compiles without waiting. A function holding one still counts as latent (its callers wait on it, inline).
   */
  latentOutput?: string;
  /**
   * Pins a Code function of the node leaves out (Move to's On Finished and Result): the function is the node's
   * call without them, so it neither waits nor returns them.
   */
  nodeApiOmits?: readonly string[];
  /** Its Code function gives the engine's own record, for code to change, where every other one gives a copy. */
  nodeApiLive?: true;
  /**
   * A latent node drawn as an ordinary function call: it still compiles with a
   * yield and is restricted like any latent node (Event Graph only), but it
   * usually completes in the same frame, so it takes no latent colour or clock.
   * Spawn Actor and Spawn Actor Deferred use it.
   */
  showAsFunction?: boolean;
  /**
   * Render pins in their declared order instead of lifting exec pins to the
   * top. Function Input, Output, and Call nodes follow the signature order
   * the author arranged in the Inspector.
   */
  declaredPinOrder?: boolean;
  /** Hidden from runtime graph palettes unless the host is an editor graph. */
  editorOnly?: boolean;
  /** A compile root for tools and tests: no Add Node list offers it and it has no reference page. */
  internal?: boolean;
  /**
   * Class ids whose graphs (and their subclasses') offer this node in Add Node;
   * absent or empty means every Class that allows it otherwise.
   */
  hosts?: readonly string[];
  /**
   * The engine classes whose objects the node's target (its Self pin, else its subject first input) works on,
   * when the pin's type is broader: a pin typed Object because several unrelated classes are accepted. The node
   * API makes its function a member of `this` only in Code classes of these classes and their subclasses
   * (`NodeApiFunction.selfParam.classIds`, the manifest's `thisOf`); `["Object"]` for a function that works on
   * every object, `[]` for one whose target no Code class can be (a Scene). A node whose target is typed Object
   * must set it (`node-api.test.ts`). Graphs ignore it.
   */
  targetClasses?: readonly string[];
  /**
   * What each named data output reads when a subject input (Target) is empty or destroyed, as plain JSON values;
   * an output it does not name reads its type's default. The subject guard reports the empty reference once and
   * returns this, so Get Actor Scale reads 1 on every axis rather than 0.
   */
  emptySubjectOutputs?: Readonly<Record<string, unknown>>;
  /**
   * Its code runs for an empty or destroyed subject too, after the report, and copes with it. For a node that waits: a
   * Tween without its Target is over in the next tick, where a skipped wait would let a loop run on within the step.
   */
  runsWithoutSubject?: true;
  /**
   * The node's default enabled state is Development Only (`defaultNodeEnabledState`): a node that
   * stores no `enabledState` runs in editor Play and is skipped by release export compiles. Print,
   * Print String and Draw Debug opt in so shipping games stay clean unless the author enables them.
   */
  developmentOnlyByDefault?: boolean;
  /**
   * Workspace Trust: in a project this computer does not trust, Play, Simulate, Preview Build and
   * packaging refuse a script whose compiled code holds this node. The compiler records every such
   * node it emits (`CompileResult.trustGatedNodes`); a node opts in with this one field.
   */
  trustGate?: TrustGateKind;
  /** Narrows `trustGate` by the node's properties: the node is gated only when this holds. */
  trustGateWhen?: (properties: Record<string, unknown>) => boolean;
  /**
   * Structured control-flow discriminator. Preferred over scattered typeId
   * checks for Switch on Int / String, loops / Break, and stateful flow.
   */
  structuredFlow?: StructuredFlowMeta;
};

/** Whether a node of `def` draws as latent (colour and clock): `latent` without `showAsFunction`. */
export function drawsAsLatent(def: Pick<NodeDefinition, "latent" | "showAsFunction"> | undefined): boolean {
  return def?.latent === true && def.showAsFunction !== true;
}

/** Whether `node` compiles as a pure expression: its definition is `pure`, or `pureWhen` holds for its properties. */
export function isPureNode(
  def: Pick<NodeDefinition, "pure" | "pureWhen"> | undefined,
  node: { properties: Record<string, unknown> },
): boolean {
  return def?.pure === true || def?.pureWhen?.(node.properties) === true;
}

/** The trust kind `node` needs, or undefined when its definition is not gated or `trustGateWhen` excludes it. */
export function trustGateOf(
  def: Pick<NodeDefinition, "trustGate" | "trustGateWhen"> | undefined,
  node: { properties: Record<string, unknown> },
): TrustGateKind | undefined {
  if (!def?.trustGate) return undefined;
  return def.trustGateWhen && !def.trustGateWhen(node.properties) ? undefined : def.trustGate;
}

export class NodeRegistry {
  private readonly defs = new Map<string, NodeDefinition>();

  register(def: NodeDefinition): void {
    if (this.defs.has(def.id)) {
      throw new Error(`Node already registered: ${def.id}`);
    }
    this.defs.set(def.id, def);
    if (def.developmentOnlyByDefault) {
      registerDevelopmentOnlyByDefaultTypeId(def.id);
    }
  }

  registerAll(defs: readonly NodeDefinition[]): void {
    for (const def of defs) this.register(def);
  }

  /** Removes a definition; graphs holding the node keep it and report it as missing. */
  unregister(id: string): boolean {
    return this.defs.delete(id);
  }

  get(id: string): NodeDefinition | undefined {
    return this.defs.get(id);
  }

  list(): NodeDefinition[] {
    return [...this.defs.values()];
  }
}

export function pin(
  id: string,
  name: string,
  direction: "in" | "out",
  type: PinType,
  kind: "exec" | "data" = type.kind === "exec" ? "exec" : "data",
  optional = false,
  defaultValue?: unknown,
): GraphPin {
  return {
    id,
    name,
    direction,
    type,
    kind,
    optional,
    ...(defaultValue !== undefined ? { defaultValue } : {}),
  };
}
