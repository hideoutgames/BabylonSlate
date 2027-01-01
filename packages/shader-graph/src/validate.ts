import { findGraphCycle, findPin, humanizePropertyLabel, materialDomainLabel, type GlobalParameterCatalog } from "@haptic/core";
import {
  materialNodeDefinition,
  materialNodeNeedsSeeThrough,
  materialNodeTakesCubeTexture,
  materialNodeTakesTextureAsset,
  nodeIsLegalInDomain,
  nodeIsLegalInStage,
  terminalNodeTypeFor,
  type MaterialCapability,
  type MaterialDomain,
  type MaterialNodeDefinition,
} from "./catalog";

/** A pin id the node does not have, as the author would read it (`alphaClip` → Alpha Clip). */
function unknownPinLabel(pinId: string): string {
  return humanizePropertyLabel(pinId);
}

/** What a device must support for a node, as a message names it. */
const CAPABILITY_LABELS: Record<keyof MaterialCapabilities, string> = {
  derivatives: "screen-space derivative",
  textureLod: "texture mip level",
  sceneDepth: "Scene Depth",
  sceneNormal: "Scene Normal",
  vertexTexture: "vertex texture",
};

/** A Material Function loop by function names, back to the first so it reads closed. */
function functionLoopLabel(recursion: readonly string[], functions: Record<string, MaterialFunctionDocument>): string {
  return recursion.map((guid) => functions[guid]?.name.trim() || "a missing Material Function").join(" → ");
}

function materialTerminalTitle(domain: MaterialDomain): string {
  if (domain === "text") return "Text Output";
  if (domain === "ui") return "User Interface Output";
  if (domain === "postProcess") return "Post-Process Output";
  if (domain === "particle") return "Particle Output";
  if (domain === "decal") return "Decal Output";
  if (domain === "portal") return "Portal Output";
  return "Material Output";
}
import type {
  MaterialDocument,
  MaterialFunctionDocument,
  MaterialGraphEdge,
  MaterialGraphNode,
} from "./document";
import { callDefinition, createTypeResolver, type TypeResolver } from "./resolve";
import { APPEND_VECTOR_TYPE, appendedChannels } from "./append-vector";
import { customGlslDefinition, customGlslFunctionBodyError, customGlslInterfaceError } from "./custom-glsl";
import { swizzleDefinition, swizzleError, vectorMaskDefinition, vectorMaskError } from "./vector-mask";
import { isSpaceTransformType, spaceTransformDefinition, spaceTransformError } from "./space-transform";
import { MATERIAL_GLOBAL_PARAMETER_NODE_TYPE, materialGlobalParameterDefinition, validateMaterialGlobalParameter } from "./global-parameter";
import { validateMaterialParameterNames } from "./parameters";
import { ignoredMaterialOutputPins } from "./output-pin-use";
import { attributeBlend, BLEND_ATTRIBUTES_TYPE, BREAK_ATTRIBUTES_TYPE, MAKE_ATTRIBUTES_TYPE, OUTPUT_ATTRIBUTES_PIN, outputDefinition, outputUsesAttributes, SET_ATTRIBUTES_TYPE, VERTEX_ATTRIBUTE } from "./material-attributes";
import { isCompileTimeSwitch } from "./static-switch";
import { readMaterialPinDefault, resolveMaterialPinDefault } from "./pin-defaults";
import { namedRerouteLoopDeclarations, validateNamedReroutes } from "./named-reroute";
import { NAMED_REROUTE_DECLARATION_TYPE, isNamedRerouteUsageType, namedRerouteDeclarationId } from "./catalog";
import {
  isMaterialTextureType,
  materialTypeLabel,
  typesAreAssignable,
  type MaterialValueType,
} from "./types";

export type MaterialDiagnosticSeverity = "error" | "warning";

export interface MaterialDiagnostic {
  code: string;
  message: string;
  severity: MaterialDiagnosticSeverity;
  /** Graph node the message anchors to. Function bodies use `call/inner`. */
  nodeId?: string;
  pinId?: string;
  edgeId?: string;
  line?: number;
  stage?: "vertex" | "fragment";
}

export type MaterialCapabilities = Partial<Record<MaterialCapability, boolean>>;

export interface MaterialValidationContext {
  /** Material Function documents by asset guid. */
  functions?: Record<string, MaterialFunctionDocument>;
  /** Registry lookup so a deleted texture is reported at the node. */
  textureExists?: (guid: string, cube: boolean) => boolean;
  capabilities?: MaterialCapabilities;
  /** Surface the iPad fill-rate warning (project baseline setting). */
  warnPostProcessCost?: boolean;
  /** The project's Global Parameter Collections, so a Global Parameter node whose parameter is gone or retyped warns. */
  globalParameters?: Readonly<GlobalParameterCatalog>;
  /** The checked Material Function's own asset guid: a call that leads back to it does not check its body again. */
  functionGuid?: string;
}

const DEFAULT_CAPABILITIES: Required<MaterialCapabilities> = {
  derivatives: true,
  textureLod: true,
  // Authoring assumes buffers exist; the FrameGraph post-process task checks its logical buffers.
  sceneDepth: true,
  sceneNormal: true,
  vertexTexture: false,
};

function customGlslBody(node: MaterialGraphNode): string {
  return typeof node.properties.body === "string" ? node.properties.body : "";
}

interface GraphLike {
  nodes: MaterialGraphNode[];
  edges: MaterialGraphEdge[];
}

/** Function guids reachable from a graph, or the recursion chain that fails. */
export function collectFunctionDependencies(
  graph: GraphLike,
  functions: Record<string, MaterialFunctionDocument>,
  visiting: readonly string[] = [],
): { guids: string[]; recursion: string[] | null; missing: string[] } {
  const guids = new Set<string>();
  const missing = new Set<string>();
  const active = new Set(visiting);
  const path = [...visiting];
  const stack: Array<{ graph: GraphLike; index: number; guid?: string }> = [{ graph, index: 0 }];
  let recursion: string[] | null = null;
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    const node = frame.graph.nodes[frame.index++];
    if (!node) {
      stack.pop();
      if (frame.guid !== undefined) {
        active.delete(frame.guid);
        path.pop();
      }
      continue;
    }
    if (node.type !== "function.call") continue;
    const guid = node.properties.functionGuid;
    if (typeof guid !== "string" || guid === "") continue;
    if (active.has(guid)) {
      recursion ??= [...path, guid];
      continue;
    }
    if (guids.has(guid) || missing.has(guid)) continue;
    const fn = functions[guid];
    if (!fn) {
      missing.add(guid);
      continue;
    }
    guids.add(guid);
    active.add(guid);
    path.push(guid);
    stack.push({ graph: fn, index: 0, guid });
  }
  return { guids: [...guids], recursion, missing: [...missing] };
}

interface ValidateGraphOptions extends MaterialValidationContext {
  domain?: MaterialDomain;
  /** Function graphs use their interface pins instead of a terminal node. */
  functionInterface?: MaterialFunctionDocument;
}

function definitionForNode(
  node: MaterialGraphNode,
  options: ValidateGraphOptions,
): MaterialNodeDefinition | undefined {
  if (node.type === "function.call") {
    return functionCallDefinition(node, options.functions ?? {});
  }
  if (node.type === "function.input" || node.type === "function.output") {
    return functionPlumbingDefinition(node.type, options.functionInterface);
  }
  const definition = materialNodeDefinition(node.type);
  if (definition && outputUsesAttributes(node)) return outputDefinition(node, definition);
  if (definition && node.type === "vector.mask") return vectorMaskDefinition(node, definition);
  if (definition && node.type === "vector.swizzle") return swizzleDefinition(node, definition);
  if (definition && isSpaceTransformType(node.type)) return spaceTransformDefinition(node, definition);
  if (definition && node.type === MATERIAL_GLOBAL_PARAMETER_NODE_TYPE) return materialGlobalParameterDefinition(node, definition);
  return definition && node.type === "custom.glsl" ? customGlslDefinition(node, definition) : definition;
}

/** Call node pins mirror the target function's declared interface. */
function functionCallDefinition(
  node: MaterialGraphNode,
  functions: Record<string, MaterialFunctionDocument>,
): MaterialNodeDefinition | undefined {
  const base = materialNodeDefinition("function.call");
  if (!base) return undefined;
  const guid = node.properties.functionGuid;
  const fn = typeof guid === "string" ? functions[guid] : undefined;
  return fn ? callDefinition(base, fn) : base;
}

/**
 * Unlike the resolver's plumbing pins, these carry no declared defaults, so a
 * declared default never satisfies an unwired texture Function Output pin.
 */
function functionPlumbingDefinition(
  type: "function.input" | "function.output",
  fn: MaterialFunctionDocument | undefined,
): MaterialNodeDefinition | undefined {
  const base = materialNodeDefinition(type);
  if (!base || !fn) return base;
  if (type === "function.input") {
    return {
      ...base,
      inputs: [],
      outputs: fn.inputs.map((pin) => ({
        id: pin.id,
        name: pin.name,
        type: { kind: pin.type },
      })),
    };
  }
  return {
    ...base,
    inputs: fn.outputs.map((pin) => ({
      id: pin.id,
      name: pin.name,
      type: { kind: pin.type },
    })),
    outputs: [],
  };
}

/** The output node of every Material domain. */
/** Every domain once: a domain missing here fails to compile, so its output node cannot slip into a function. */
const EVERY_DOMAIN: { readonly [domain in MaterialDomain]: true } = {
  surface: true, landscape: true, text: true, ui: true, postProcess: true, particle: true, decal: true, portal: true,
};
const MATERIAL_TERMINAL_NODE_TYPES: ReadonlySet<string> = new Set(
  (Object.keys(EVERY_DOMAIN) as MaterialDomain[]).map((domain) => terminalNodeTypeFor(domain)),
);

/** A graph's diagnostics, and the type resolver they were checked with (null when the graph has a loop). */
interface GraphCheck {
  diagnostics: MaterialDiagnostic[];
  resolver: TypeResolver | null;
}

function validateGraph(
  graph: GraphLike,
  options: ValidateGraphOptions,
): GraphCheck {
  // A usage feeding its own declaration is a loop the wires alone do not show (`findGraphCycle`).
  const rerouteLoops = namedRerouteLoopDeclarations(graph);
  const diagnostics: MaterialDiagnostic[] = [
    ...validateMaterialParameterNames(graph),
    ...validateNamedReroutes(graph, rerouteLoops),
  ];
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const definitions = new Map<string, MaterialNodeDefinition>();
  const capabilities = { ...DEFAULT_CAPABILITIES, ...options.capabilities };

  for (const node of graph.nodes) {
    const definition = definitionForNode(node, options);
    if (!definition) {
      diagnostics.push({
        code: "material.unknownNode",
        message: "This node is not in the Material catalog: it comes from a newer editor or an extension that is off. Delete the node.",
        severity: "error",
        nodeId: node.id,
      });
      continue;
    }
    definitions.set(node.id, definition);

    if (
      node.type !== "function.call" &&
      node.type !== "function.input" &&
      node.type !== "function.output" &&
      options.domain !== undefined &&
      !nodeIsLegalInDomain(node.type, options.domain)
    ) {
      diagnostics.push({
        code: "material.domainMismatch",
        message: `"${definition.title}" cannot be used in a ${materialDomainLabel(
          options.domain,
        )} Material. Delete it, or change the Material's Domain.`,
        severity: "error",
        nodeId: node.id,
      });
    }

    for (const capability of definition.requires ?? []) {
      if (capabilities[capability] === false) {
        diagnostics.push({
          code: "material.capability",
          message: `"${definition.title}" needs ${CAPABILITY_LABELS[capability] ?? capability} support, which this device does not report. Use another node.`,
          severity: "error",
          nodeId: node.id,
        });
      }
    }

    if (node.type === MATERIAL_GLOBAL_PARAMETER_NODE_TYPE) {
      const diagnostic = validateMaterialGlobalParameter(node, options.globalParameters);
      if (diagnostic) diagnostics.push(diagnostic);
    }
    if (node.type === "vector.mask") {
      const message = vectorMaskError(node.properties);
      if (message) diagnostics.push({ code: "material.vectorMask", message, severity: "error", nodeId: node.id, pinId: "value" });
    }
    if (node.type === "vector.swizzle") {
      const message = swizzleError(node.properties);
      if (message) diagnostics.push({ code: "material.swizzle", message, severity: "error", nodeId: node.id, pinId: "value" });
    }
    if (isSpaceTransformType(node.type)) {
      const message = spaceTransformError(node, definition.title, options.domain);
      if (message) diagnostics.push({ code: "material.space", message, severity: "error", nodeId: node.id });
    }
    if (node.type === "custom.glsl") {
      const message = customGlslInterfaceError(node.properties) ?? customGlslFunctionBodyError(customGlslBody(node));
      if (message) diagnostics.push({ code: "material.customGlsl", message, severity: "error", nodeId: node.id });
    }

    if (node.type === "function.call") {
      const guid = node.properties.functionGuid;
      if (typeof guid !== "string" || guid === "") {
        diagnostics.push({
          code: "material.function.missing",
          message: "Material Function node has no function selected. Choose one in the Inspector.",
          severity: "error",
          nodeId: node.id,
        });
      } else if (options.functions && !options.functions[guid]) {
        diagnostics.push({
          code: "material.function.missing",
          message: "The Material Function this node calls is no longer in this project. Choose another one in the Inspector.",
          severity: "error",
          nodeId: node.id,
        });
      }
    }

    const textureGuid = materialNodeTakesTextureAsset(node.type) ? node.properties.textureGuid : undefined;
    if (
      typeof textureGuid === "string" &&
      textureGuid !== "" &&
      options.textureExists &&
      !options.textureExists(textureGuid, materialNodeTakesCubeTexture(node.type))
    ) {
      diagnostics.push({
        code: "material.missingTexture",
        message: `The Texture chosen on "${definition.title}" is no longer in this project. Choose another Texture.`,
        severity: "error",
        nodeId: node.id,
      });
    }
  }

  for (const edge of graph.edges) {
    const source = nodesById.get(edge.sourceNodeId);
    const target = nodesById.get(edge.targetNodeId);
    if (!source || !target) {
      diagnostics.push({
        code: "material.danglingEdge",
        message: "A wire leads to a node that is no longer in the graph. Delete the wire.",
        severity: "error",
        edgeId: edge.id,
        nodeId: source?.id ?? target?.id,
      });
      continue;
    }
    const sourceDefinition = definitions.get(source.id);
    const targetDefinition = definitions.get(target.id);
    if (!sourceDefinition || !targetDefinition) continue;
    if (!findPin(sourceDefinition.outputs, edge.sourcePinId)) {
      diagnostics.push({
        code: "material.unknownPin",
        message: `"${sourceDefinition.title}" has no output pin "${unknownPinLabel(edge.sourcePinId)}". Delete the wire.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: source.id,
        pinId: edge.sourcePinId,
      });
    }
    if (!findPin(targetDefinition.inputs, edge.targetPinId)) {
      diagnostics.push({
        code: "material.unknownPin",
        message: `"${targetDefinition.title}" has no input pin "${unknownPinLabel(edge.targetPinId)}". Delete the wire.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: target.id,
        pinId: edge.targetPinId,
      });
    }
  }

  const seenTargets = new Set<string>();
  for (const edge of graph.edges) {
    const key = `${edge.targetNodeId}:${edge.targetPinId}`;
    if (seenTargets.has(key)) {
      const target = nodesById.get(edge.targetNodeId);
      const targetDefinition = definitions.get(edge.targetNodeId);
      const pinName = (targetDefinition && findPin(targetDefinition.inputs, edge.targetPinId)?.name) ?? unknownPinLabel(edge.targetPinId);
      diagnostics.push({
        code: "material.duplicateConnection",
        message: `Input "${pinName}" on "${
          targetDefinition?.title ?? target?.type ?? "node"
        }" already has a connection. Remove one of the wires.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: edge.targetNodeId,
        pinId: edge.targetPinId,
      });
    }
    seenTargets.add(key);
  }

  const cycle = findGraphCycle(graph);
  if (cycle) {
    diagnostics.push({
      code: "material.cycle",
      // By node title (a parameter, having no input, is never on a loop), back to the first so the loop reads closed.
      message: `Nodes form a loop: ${[...cycle, cycle[0]!].map((id) => definitions.get(id)?.title ?? "an unknown node").join(" → ")}. Remove a wire to break the loop.`,
      severity: "error",
      nodeId: cycle[0],
    });
  }

  // Generic resolution and type checks only make sense on an acyclic graph.
  let resolver: TypeResolver | null = null;
  if (!cycle && rerouteLoops.size === 0) {
    resolver = createTypeResolver(graph, {
      functions: options.functions,
      functionInterface: options.functionInterface,
    });

    for (const nodeId of resolver.conflicts()) {
      const definition = definitions.get(nodeId), title = definition?.title ?? "A node";
      diagnostics.push({
        code: "material.genericConflict",
        message: definition && isCompileTimeSwitch(definition.type) ? `"${title}" takes Material Attributes on all of its inputs, or numbers and vectors on all of them. Connect one kind.`
          : `"${title}" requires numeric inputs. Connect numbers or vectors to it.`,
        severity: "error",
        nodeId,
      });
    }

    for (const node of graph.nodes) {
      if (node.type !== APPEND_VECTOR_TYPE) continue;
      const channels = appendedChannels(resolver.inputType(node.id, "a") ?? "float", resolver.inputType(node.id, "b") ?? "float");
      if (channels <= 4) continue;
      diagnostics.push({
        code: "material.appendVector",
        message: `Append Vector joins ${channels} channels, and a value has 4 at most. Take fewer with Component Mask or Swizzle first.`,
        severity: "error",
        nodeId: node.id,
        pinId: "b",
      });
    }

    for (const edge of graph.edges) {
      const source = nodesById.get(edge.sourceNodeId);
      const target = nodesById.get(edge.targetNodeId);
      if (!source || !target) continue;
      const sourceDefinition = definitions.get(source.id);
      const targetDefinition = definitions.get(target.id);
      if (!sourceDefinition || !targetDefinition) continue;
      if (!findPin(sourceDefinition.outputs, edge.sourcePinId)) continue;
      if (!findPin(targetDefinition.inputs, edge.targetPinId)) continue;
      const from: MaterialValueType | null = resolver.outputType(
        source.id,
        edge.sourcePinId,
      );
      const to: MaterialValueType | null = resolver.inputType(
        target.id,
        edge.targetPinId,
      );
      if (!from || !to) continue;
      if (typesAreAssignable(from, to)) continue;
      diagnostics.push({
        code: "material.typeMismatch",
        message: `${materialTypeLabel(from)} from "${
          sourceDefinition.title
        }" cannot connect to ${materialTypeLabel(to)} on "${
          targetDefinition.title
        }". Delete the wire, or convert the value first.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: target.id,
        pinId: edge.targetPinId,
      });
    }
  }

  const wiredInputs = new Map<string, Set<string>>();
  for (const edge of graph.edges) {
    let pins = wiredInputs.get(edge.targetNodeId);
    if (!pins) wiredInputs.set(edge.targetNodeId, (pins = new Set()));
    pins.add(edge.targetPinId);
  }
  for (const node of graph.nodes) {
    const definition = definitions.get(node.id);
    if (!definition) continue;
    for (const pin of definition.inputs) {
      const isTexture = isMaterialTextureType(pin.type.kind), required = pin.required ?? isTexture;
      if (!required) continue;
      const wired = wiredInputs.get(node.id)?.has(pin.id) ?? false;
      // Only a wire, or a texture picked on a node that takes one (`materialNodeTakesTextureAsset`), satisfies a
      // Texture pin; a numeric default cannot.
      if (wired || (!isTexture && resolveMaterialPinDefault(node, pin) !== undefined)) continue;
      if (isTexture && materialNodeTakesTextureAsset(node.type)) {
        const guid = node.properties.textureGuid;
        if (typeof guid === "string" && guid !== "") continue;
      }
      diagnostics.push({
        code: "material.missingInput",
        message: `"${definition.title}" needs a value on "${pin.name}", so the graph cannot compile. ${
          isTexture && materialNodeTakesTextureAsset(node.type) ? `Pick a ${materialNodeTakesCubeTexture(node.type) ? "cube " : ""}Texture on the node, or wire one into it.` : "Wire a value into it."}`,
        severity: "error",
        nodeId: node.id,
        pinId: pin.id,
      });
    }
  }

  return { diagnostics, resolver };
}

/**
 * A Material document's diagnostics, with the type resolvers validation built: the document's own (null when its
 * graph has a loop) and one per reached Material Function body by guid (absent for a body with a loop). Lowering the
 * same document with the same functions record reuses them instead of resolving every type again.
 */
export interface MaterialDocumentCheck {
  diagnostics: MaterialDiagnostic[];
  resolver: TypeResolver | null;
  functionResolvers: Map<string, TypeResolver>;
}

export function validateMaterialDocument(
  doc: MaterialDocument,
  context: MaterialValidationContext = {},
): MaterialDiagnostic[] {
  return checkMaterialDocument(doc, context).diagnostics;
}

export function checkMaterialDocument(
  doc: MaterialDocument,
  context: MaterialValidationContext = {},
): MaterialDocumentCheck {
  const { diagnostics, resolver } = validateGraph(doc, { ...context, functions: context.functions ?? {}, domain: doc.domain });
  const functionResolvers = new Map<string, TypeResolver>();
  diagnostics.push(...validateCalledFunctions(doc, context, doc.domain, functionResolvers));
  // Function Input and Function Output only mean something inside a Material Function: here they would do nothing.
  for (const node of doc.nodes) {
    if (node.type !== "function.input" && node.type !== "function.output") continue;
    diagnostics.push({
      code: "material.function.misplaced",
      message: `"${materialNodeDefinition(node.type)?.title ?? "This node"}" can only be used in a Material Function. Delete it.`,
      severity: "error",
      nodeId: node.id,
    });
  }
  const terminalType = terminalNodeTypeFor(doc.domain);
  const terminals = doc.nodes.filter((node) => node.type === terminalType);
  if (terminals.length === 0) {
    diagnostics.push({
      code: "material.noOutput",
      message: `Material needs a ${materialTerminalTitle(doc.domain)} node. Add one.`,
      severity: "error",
    });
  } else {
    diagnostics.push(...validateIgnoredOutputPins(doc, terminals[0]!));
  }
  if (terminals.length > 1) {
    for (const extra of terminals.slice(1)) {
      diagnostics.push({
        code: "material.multipleOutputs",
        message: "A Material can only have one output node. Delete this one.",
        severity: "error",
        nodeId: extra.id,
      });
    }
  }

  const functions = context.functions ?? {};
  const dependencies = collectFunctionDependencies(doc, functions);
  if (dependencies.recursion) {
    diagnostics.push({
      code: "material.function.recursive",
      message: `Material Functions call each other in a loop: ${functionLoopLabel(dependencies.recursion, functions)}. Remove one of the calls.`,
      severity: "error",
    });
  }

  if ((doc.domain === "surface" || doc.domain === "landscape") && !dependencies.recursion) {
    diagnostics.push(
      ...validateWorldPositionOffsetStage(doc, context.functions ?? {}),
    );
  }

  if (doc.domain === "surface" && (doc.blendMode === "opaque" || doc.blendMode === "masked")) {
    for (const nodeId of sceneColorReaders(doc, context.functions ?? {})) diagnostics.push({
      code: "material.sceneColorBlend",
      message: `"${materialNodeDefinition("input.sceneColor")!.title}" reads what lies behind the surface, so the Material must be see-through. Set its Blend Mode to Translucent, Additive or Multiply.`,
      severity: "error",
      nodeId,
    });
  }

  if (doc.domain === "postProcess" && context.warnPostProcessCost) {
    diagnostics.push({
      code: "material.postProcessCost",
      message:
        `${materialDomainLabel("postProcess")} Materials run a full-screen pass and are off by default on iPad. Keep this Material cheap, or turn it on only where it is needed.`,
      severity: "warning",
    });
  }

  return { diagnostics, resolver, functionResolvers };
}

/** The nodes of `doc` that read the scene's color: Scene Color, and calls of functions that hold one. Each function is read once. */
function sceneColorReaders(doc: MaterialDocument, functions: Record<string, MaterialFunctionDocument>): string[] {
  const known = new Map<string, boolean>();
  const reads = (node: MaterialGraphNode): boolean => {
    if (materialNodeNeedsSeeThrough(node.type)) return true;
    const guid = node.type === "function.call" ? node.properties.functionGuid : undefined;
    if (typeof guid !== "string") return false;
    const seen = known.get(guid);
    if (seen !== undefined) return seen;
    // A function that calls itself is an error of its own.
    known.set(guid, false);
    const found = functions[guid]?.nodes.some(reads) === true;
    known.set(guid, found);
    return found;
  };
  return doc.nodes.filter(reads).map(({ id }) => id);
}

/**
 * A warning on each output-node input the Material's Blend Mode or Shading Model leaves unread
 * (`ignoredMaterialOutputPins`): one that is wired, or that holds a typed value other than the pin's default (an
 * Opacity of 0 on an Opaque Material). Nothing is removed from lowering or the parameter catalog.
 */
function validateIgnoredOutputPins(doc: MaterialDocument, terminal: MaterialGraphNode): MaterialDiagnostic[] {
  const definition = materialNodeDefinition(terminal.type);
  // Material Attributes carry every channel, whichever the Material reads.
  if (!definition || outputUsesAttributes(terminal)) return [];
  const wired = new Set(doc.edges.filter((edge) => edge.targetNodeId === terminal.id).map((edge) => edge.targetPinId));
  const typed = (pinId: string) => readMaterialPinDefault(terminal.properties, pinId);
  const ignored = ignoredMaterialOutputPins(doc, wired.has("alphaClip") || typed("alphaClip") !== undefined);
  return definition.inputs.flatMap((pin): MaterialDiagnostic[] => {
    const message = ignored.get(pin.id);
    if (!message) return [];
    const value = typed(pin.id);
    const differs = value !== undefined && (value.length !== pin.defaultValue?.length || value.some((component, index) => component !== pin.defaultValue![index]));
    if (!wired.has(pin.id) && !differs) return [];
    return [{ code: "material.ignoredInput", message, severity: "warning", nodeId: terminal.id, pinId: pin.id }];
  });
}

interface WorldPositionOffsetWalkFrame {
  graph: GraphLike;
  functions: Record<string, MaterialFunctionDocument>;
  /** Diagnostic node-id prefix so function bodies stay `call/inner`. */
  prefix: string;
  parent?: {
    frame: WorldPositionOffsetWalkFrame;
    callNodeId: string;
  };
  /** Built when the walk first reads this frame, once per validation. */
  index?: {
    nodes: Map<string, MaterialGraphNode>;
    /** Edges by target node, in document order. */
    incoming: Map<string, MaterialGraphEdge[]>;
  };
}

function frameIndex(frame: WorldPositionOffsetWalkFrame) {
  if (!frame.index) {
    const nodes = new Map<string, MaterialGraphNode>();
    for (const node of frame.graph.nodes) if (!nodes.has(node.id)) nodes.set(node.id, node);
    const incoming = new Map<string, MaterialGraphEdge[]>();
    for (const edge of frame.graph.edges) {
      const edges = incoming.get(edge.targetNodeId);
      if (edges) edges.push(edge);
      else incoming.set(edge.targetNodeId, [edge]);
    }
    frame.index = { nodes, incoming };
  }
  return frame.index;
}

/**
 * World Position Offset compiles in the vertex stage. Walk only the ancestors
 * of that pin — including Material Function bodies — and reject fragment-only
 * nodes such as derivatives.
 */
function validateWorldPositionOffsetStage(
  doc: MaterialDocument,
  functions: Record<string, MaterialFunctionDocument>,
): MaterialDiagnostic[] {
  const terminal = doc.nodes.find((node) => node.type === "output.surface");
  if (!terminal) return [];
  const diagnostics: MaterialDiagnostic[] = [];
  const seen = new Set<string>();
  const root: WorldPositionOffsetWalkFrame = {
    graph: doc,
    functions,
    prefix: "",
  };
  if (outputUsesAttributes(terminal)) walkWorldPositionOffsetPin(root, terminal.id, OUTPUT_ATTRIBUTES_PIN, seen, diagnostics, VERTEX_ATTRIBUTE);
  else walkWorldPositionOffsetPin(root, terminal.id, "worldPositionOffset", seen, diagnostics);
  return diagnostics;
}

/**
 * Whether anything on the way to `pinId`, which takes Material Attributes, sets `channel`: if nothing does on either side
 * of a Blend Material Attributes, its Alpha is not read for that channel.
 */
function setsAttribute(frame: WorldPositionOffsetWalkFrame, nodeId: string, pinId: string, channel: string, seen = new Set<string>()): boolean {
  const key = `${frame.prefix}${nodeId}:${pinId}`;
  if (seen.has(key)) return false;
  seen.add(key);
  const { nodes, incoming } = frameIndex(frame);
  const edge = incoming.get(nodeId)?.find((entry) => entry.targetPinId === pinId), node = edge && nodes.get(edge.sourceNodeId);
  if (!edge || !node) return false;
  const sets = (pin: string) => setsAttribute(frame, node.id, pin, channel, seen);
  if (node.type === "function.input") return frame.parent !== undefined && setsAttribute(frame.parent.frame, frame.parent.callNodeId, edge.sourcePinId, channel, seen);
  if (node.type === "function.call") {
    const body = calledFrame(frame, node);
    return body !== null && setsAttribute(body.frame, body.output.id, edge.sourcePinId, channel, seen);
  }
  if (isNamedRerouteUsageType(node.type)) return setsAttribute(frame, namedRerouteDeclarationId(node), "in", channel, seen);
  if (node.type === MAKE_ATTRIBUTES_TYPE || node.type === SET_ATTRIBUTES_TYPE)
    return setsItself(frame, node, channel) || (node.type === SET_ATTRIBUTES_TYPE && sets("in"));
  if (node.type === BLEND_ATTRIBUTES_TYPE) {
    const blend = attributeBlend(node.properties, channel);
    return (blend !== "useB" && sets("a")) || (blend !== "useA" && sets("b"));
  }
  return isCompileTimeSwitch(node.type) && (materialNodeDefinition(node.type)?.inputs ?? []).some((pin) => pin.type.kind === "generic" && sets(pin.id));
}

/** Whether a Make or Set Material Attributes has `channel` wired or typed in. */
function setsItself(frame: WorldPositionOffsetWalkFrame, node: MaterialGraphNode, channel: string): boolean {
  return readMaterialPinDefault(node.properties, channel) !== undefined || (frameIndex(frame).incoming.get(node.id) ?? []).some((edge) => edge.targetPinId === channel);
}

/** The body of the function `node` calls, and its output node. */
function calledFrame(frame: WorldPositionOffsetWalkFrame, node: MaterialGraphNode): { frame: WorldPositionOffsetWalkFrame; output: MaterialGraphNode } | null {
  const guid = node.properties.functionGuid;
  const fn = typeof guid === "string" ? frame.functions[guid] : undefined, output = fn?.nodes.find((entry) => entry.type === "function.output");
  return fn && output ? { frame: { graph: fn, functions: frame.functions, prefix: `${frame.prefix}${node.id}/`, parent: { frame, callNodeId: node.id } }, output } : null;
}

/** `channel`: the pin takes Material Attributes, of which the offset reads that one. */
function walkWorldPositionOffsetPin(
  frame: WorldPositionOffsetWalkFrame,
  targetNodeId: string,
  targetPinId: string,
  seen: Set<string>,
  diagnostics: MaterialDiagnostic[],
  channel?: string,
): void {
  const pinKey = `pin:${frame.prefix}${targetNodeId}:${targetPinId}:${channel ?? ""}`;
  if (seen.has(pinKey)) return;
  seen.add(pinKey);
  for (const edge of frameIndex(frame).incoming.get(targetNodeId) ?? []) {
    if (edge.targetPinId !== targetPinId) continue;
    walkWorldPositionOffsetNode(frame, edge.sourceNodeId, edge.sourcePinId, seen, diagnostics, channel);
  }
}

function walkWorldPositionOffsetNode(
  frame: WorldPositionOffsetWalkFrame,
  nodeId: string,
  sourcePinId: string,
  seen: Set<string>,
  diagnostics: MaterialDiagnostic[],
  channel?: string,
): void {
  const nodeKey = `node:${frame.prefix}${nodeId}:${sourcePinId}:${channel ?? ""}`;
  if (seen.has(nodeKey)) return;
  seen.add(nodeKey);
  const { nodes, incoming } = frameIndex(frame);
  const node = nodes.get(nodeId);
  if (!node) return;
  const walk = (pinId: string, of?: string) => walkWorldPositionOffsetPin(frame, node.id, pinId, seen, diagnostics, of);

  if (node.type === "function.call") {
    const body = calledFrame(frame, node);
    if (body) walkWorldPositionOffsetPin(body.frame, body.output.id, sourcePinId, seen, diagnostics, channel);
    return;
  }

  if (isNamedRerouteUsageType(node.type)) {
    // A usage carries its declaration's input; the declaration is in the same graph.
    const declarationId = namedRerouteDeclarationId(node);
    if (nodes.get(declarationId)?.type === NAMED_REROUTE_DECLARATION_TYPE) walkWorldPositionOffsetPin(frame, declarationId, "in", seen, diagnostics, channel);
    return;
  }

  if (node.type === "function.input") {
    if (frame.parent) walkWorldPositionOffsetPin(frame.parent.frame, frame.parent.callNodeId, sourcePinId, seen, diagnostics, channel);
    return;
  }

  // Of a surface on one wire only what sets the channel runs there, however far from here that is.
  if (node.type === BREAK_ATTRIBUTES_TYPE) return walk("in", sourcePinId);
  if (channel !== undefined) {
    if (node.type === MAKE_ATTRIBUTES_TYPE || (node.type === SET_ATTRIBUTES_TYPE && setsItself(frame, node, channel))) return walk(channel);
    if (node.type === SET_ATTRIBUTES_TYPE) return walk("in", channel);
    if (node.type === BLEND_ATTRIBUTES_TYPE) {
      const blend = attributeBlend(node.properties, channel);
      if (blend !== "useB") walk("a", channel);
      if (blend !== "useA") walk("b", channel);
      if (blend === "blend" && (setsAttribute(frame, node.id, "a", channel) || setsAttribute(frame, node.id, "b", channel))) walk("alpha");
      return;
    }
  }

  const definition = definitionForNode(node, { functions: frame.functions });
  const output = definition && findPin(definition.outputs, sourcePinId);
  const fragmentPin = output?.stages !== undefined && !output.stages.includes("vertex");
  if (
    definition &&
    node.type !== "function.output" &&
    (fragmentPin || (definition.stages ? !definition.stages.includes("vertex") : !nodeIsLegalInStage(node.type, "vertex")))
  ) {
    diagnostics.push({
      code: "material.stageMismatch",
      message: `${fragmentPin ? `"${output.name}" of "${definition.title}"` : `"${definition.title}"`} cannot feed World Position Offset because it only runs in the fragment stage. Use another node for the offset.`,
      severity: "error",
      nodeId: `${frame.prefix}${node.id}`,
    });
  }

  // A switch hands the channel on from each of its inputs.
  for (const edge of incoming.get(node.id) ?? [])
    walk(edge.targetPinId, channel !== undefined && definition && findPin(definition.inputs, edge.targetPinId)?.type.kind === "generic" ? channel : undefined);
}

export function validateMaterialFunctionDocument(
  fn: MaterialFunctionDocument,
  context: MaterialValidationContext = {},
): MaterialDiagnostic[] {
  const { diagnostics } = validateGraph(fn, {
    ...context,
    // The caller supplies the domain; standalone functions may use any domain.
    functionInterface: fn,
  });
  diagnostics.push(...validateFunctionInterface(fn));
  diagnostics.push(...validateCalledFunctions(fn, context, undefined, undefined, context.functionGuid));
  // A Material's output node has nothing to write to in a function: its results leave through Function Output.
  for (const node of fn.nodes) {
    if (!MATERIAL_TERMINAL_NODE_TYPES.has(node.type)) continue;
    diagnostics.push({
      code: "material.function.misplaced",
      message: `"${materialNodeDefinition(node.type)?.title ?? "This node"}" cannot be used in a Material Function. Delete it, and return values through Function Outputs.`,
      severity: "error",
      nodeId: node.id,
    });
  }

  const dependencies = collectFunctionDependencies(fn, context.functions ?? {});
  if (dependencies.recursion) {
    diagnostics.push({
      code: "material.function.recursive",
      message: `Material Functions call each other in a loop: ${functionLoopLabel(dependencies.recursion, context.functions ?? {})}. Remove one of the calls.`,
      severity: "error",
    });
  }
  return diagnostics;
}

function validateCalledFunctions(
  graph: GraphLike,
  context: MaterialValidationContext,
  domain?: MaterialDomain,
  resolvers?: Map<string, TypeResolver>,
  /** The checked graph's own function, whose body its caller has checked already. */
  ownGuid?: string,
): MaterialDiagnostic[] {
  const functions = context.functions ?? {};
  const diagnostics: MaterialDiagnostic[] = [];
  // Body validation is independent of call-site input values. Anchor a shared
  // body's diagnostics at its first call path instead of expanding every path.
  const visited = new Set<string>(ownGuid === undefined ? [] : [ownGuid]);
  const stack = [{ graph, index: 0, prefix: "" }];
  while (stack.length) {
    const frame = stack[stack.length - 1]!;
    const call = frame.graph.nodes[frame.index++];
    if (!call) {
      stack.pop();
      continue;
    }
    if (call.type !== "function.call") continue;
    const guid = call.properties.functionGuid;
    if (typeof guid !== "string" || visited.has(guid)) continue;
    visited.add(guid);
    const fn = functions[guid];
    if (!fn) continue; // validateGraph reports the missing call at this level.
    const callPrefix = `${frame.prefix}${call.id}/`;
    const body = validateGraph(fn, { ...context, functions, domain, functionInterface: fn });
    if (body.resolver) resolvers?.set(guid, body.resolver);
    const local = [...body.diagnostics, ...validateFunctionInterface(fn)];
    diagnostics.push(...local.map((diagnostic) => ({
      ...diagnostic,
      nodeId: diagnostic.nodeId ? `${callPrefix}${diagnostic.nodeId}` : `${frame.prefix}${call.id}`,
    })));
    stack.push({ graph: fn, index: 0, prefix: callPrefix });
  }
  return diagnostics;
}

function validateFunctionInterface(fn: MaterialFunctionDocument): MaterialDiagnostic[] {
  const diagnostics: MaterialDiagnostic[] = [];

  if (fn.outputs.length === 0) {
    diagnostics.push({
      code: "material.function.noOutputs",
      message: "Material Function needs at least one output. Add one in its Outputs.",
      severity: "error",
    });
  }

  const outputNode = fn.nodes.find((node) => node.type === "function.output");
  for (const pin of fn.outputs) {
    const wired =
      outputNode &&
      fn.edges.some(
        (edge) =>
          edge.targetNodeId === outputNode.id && edge.targetPinId === pin.id,
      );
    if (wired) continue;
    diagnostics.push({
      code: "material.function.unboundOutput",
      message: `Output "${pin.name}" has nothing wired into it. Wire a value into it on Function Outputs.`,
      severity: "error",
      nodeId: outputNode?.id,
      pinId: pin.id,
    });
  }

  const seen = new Set<string>();
  for (const pin of [...fn.inputs, ...fn.outputs]) {
    if (seen.has(pin.id)) {
      diagnostics.push({
        code: "material.function.duplicatePin",
        message: `Pin "${pin.name}" is listed twice in the Inputs and Outputs. Delete one of them.`,
        severity: "error",
        pinId: pin.id,
      });
    }
    seen.add(pin.id);
  }

  return diagnostics;
}
