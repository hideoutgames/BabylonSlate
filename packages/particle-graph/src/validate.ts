import {
  PARTICLE_CPU_CAPACITY_BUDGET,
  findGraphCycle,
  findPin,
  globalParameterNodeWarning,
  humanizePropertyLabel,
  indexIncomingPinEdges,
  type GlobalParameterCatalog,
  type IncomingPinEdges,
} from "@haptic/core";
import { PARTICLE_GLOBAL_PARAMETER_NODE_TYPE } from "./global-parameter";
import {
  PARTICLE_PARAMETER_NODE_TYPE,
  PARTICLE_OUTPUT_NODE_TYPE,
  PARTICLE_UNSUPPORTED_V1_TYPES,
  particleNodeDefinitionFor,
  type ParticleNodeDefinition,
} from "./catalog";
import type {
  ParticleGraphDocument,
  ParticleGraphEdge,
  ParticleGraphNode,
} from "./document";
import { readParticlePinDefault } from "./pin-defaults";
import { collapseParticleReroutes } from "./reroute";
import { PARTICLE_SPAWN_LIMITS, particleSpawnSettings } from "./spawn";
import {
  createParticleTypeResolver,
  particleGenericGroup,
  type ParticleTypeResolver,
} from "./resolve";
import { particleTypeLabel, particleTypesAreAssignable } from "./types";

export type ParticleDiagnosticSeverity = "error" | "warning";

export interface ParticleGraphDiagnostic {
  /** `particle.*`; render adds `particle.compile.*` for Babylon build throws. */
  code: string;
  message: string;
  severity: ParticleDiagnosticSeverity;
  nodeId?: string;
  pinId?: string;
  edgeId?: string;
}

export interface ParticleGraphValidationContext {
  /** The project's Global Parameter Collections, so a Global Parameter node whose parameter is gone or retyped warns. */
  globalParameters?: Readonly<GlobalParameterCatalog>;
  /**
   * Material domain by asset guid (`"particle"` for particle Materials); null
   * when the Material is not in the project. Omitted: only an unset Material
   * is reported.
   */
  materialDomain?: (guid: string) => string | null;
  /**
   * The emitter asset a Spawn Emitter plays: a Basic emitter, a Particle Graph with the emitters
   * its own Spawn Emitters play, or null when it is not in the project. Omitted: only an unset
   * Emitter is reported.
   */
  spawnEmitter?: (guid: string) => { kind: "basic" } | { kind: "graph"; spawns: readonly string[] } | null;
  /** The validated graph's own asset guid, so a Spawn Emitter that leads back to it is a cycle. */
  documentGuid?: string;
}

interface GraphLike {
  nodes: readonly ParticleGraphNode[];
  edges: readonly ParticleGraphEdge[];
}

/** The edge into an input pin (the first of a pin wired twice); `undefined` when the pin is unwired. */
type ParticleIncomingEdges = IncomingPinEdges<ParticleGraphEdge>;

/**
 * Node ids on the Particle spine, Create → … → Emitter Output (the update
 * queue order). Walks the first Emitter Output's Particle input back; a
 * broken spine returns the part that still reaches the output.
 */
function spineOf(graph: GraphLike, incoming: ParticleIncomingEdges): string[] {
  const output = graph.nodes.find((node) => node.type === PARTICLE_OUTPUT_NODE_TYPE);
  if (!output) return [];
  const ids = new Set(graph.nodes.map((node) => node.id));
  const chain = [output.id];
  let current = output.id;
  for (;;) {
    const edge = incoming(current, "particle");
    if (!edge || !ids.has(edge.sourceNodeId) || chain.includes(edge.sourceNodeId)) break;
    chain.push(edge.sourceNodeId);
    current = edge.sourceNodeId;
  }
  return chain.reverse();
}

/** Shapes that emit radially unless both direction pins are set. */
const RADIAL_SHAPES = new Set(["shape.sphere", "shape.cone", "shape.cylinder"]);
/** Update closures that move particles; without one nothing moves. */
const MOTION_UPDATES = new Set(["update.position", "update.basicPosition"]);
/**
 * Updates whose Babylon blocks never set the build state's particle context
 * (`AlignAngleBlock`, `UpdateAttractorBlock`). An Attractor after only these
 * still reads the previous particle, or none on the first one.
 */
const NO_PARTICLE_CONTEXT_UPDATES = new Set(["update.alignAngle", "force.attractor", "sprite.setup"]);
/** Update nodes that change the cell a Sprite Sheet on the spine set up. */
const SPRITE_CELL_UPDATES = new Set(["update.basicSprite", "update.spriteCell"]);

/**
 * The first ancestor (including `startNodeId`) that must not feed a value
 * read outside a particle evaluation: a particle attribute, a Per Particle
 * Random, or a vector system source.
 */
function particleContextHazard(
  graph: GraphLike,
  definitions: ReadonlyMap<string, ParticleNodeDefinition>,
  startNodeId: string,
  includeSystemVectors: boolean,
): { nodeId: string; title: string; kind: "particle" | "system" } | null {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const seen = new Set<string>();
  const stack = [startNodeId];
  while (stack.length > 0) {
    const nodeId = stack.pop()!;
    if (seen.has(nodeId)) continue;
    seen.add(nodeId);
    const node = nodesById.get(nodeId);
    const definition = definitions.get(nodeId);
    if (node && definition) {
      if (definition.perParticleSource) return { nodeId, title: definition.title, kind: "particle" };
      if (node.type === "random.range" && node.properties.lock !== "everyRead") {
        return { nodeId, title: definition.title, kind: "particle" };
      }
      if (includeSystemVectors && definition.systemVectorSource) {
        return { nodeId, title: definition.title, kind: "system" };
      }
    }
    for (const edge of graph.edges) {
      if (edge.targetNodeId === nodeId) stack.push(edge.sourceNodeId);
    }
  }
  return null;
}

/** Node types feeding `startNodeId`, including its own. */
function upstreamTypes(graph: GraphLike, startNodeId: string): Set<string> {
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const types = new Set<string>();
  const seen = new Set<string>();
  const stack = [startNodeId];
  while (stack.length > 0) {
    const nodeId = stack.pop()!;
    if (seen.has(nodeId)) continue;
    seen.add(nodeId);
    const type = nodesById.get(nodeId)?.type;
    if (type) types.add(type);
    for (const edge of graph.edges) {
      if (edge.targetNodeId === nodeId) stack.push(edge.sourceNodeId);
    }
  }
  return types;
}

/**
 * The last Update Color on the spine that leaves Create Particle's Color
 * behind, or null while that Color still reaches the particle. Babylon copies
 * Create Particle's Color into Initial Color, and each Update Color replaces
 * Particle Color, so an update that reads neither discards it until a later
 * one reads Initial Color again.
 */
function createColorOverwrittenBy(
  graph: GraphLike,
  incoming: ParticleIncomingEdges,
  spine: readonly string[],
  nodesById: ReadonlyMap<string, ParticleGraphNode>,
): string | null {
  let overwrittenBy: string | null = null;
  for (const nodeId of spine) {
    const node = nodesById.get(nodeId);
    if (node?.type !== "update.color" || !isPinSet(incoming, node, "color")) continue;
    const edge = incoming(nodeId, "color");
    const reads = edge ? upstreamTypes(graph, edge.sourceNodeId) : new Set<string>();
    if (reads.has("input.contextual.initialColor")) overwrittenBy = null;
    else if (!reads.has("input.contextual.color")) overwrittenBy = nodeId;
  }
  return overwrittenBy;
}

/** Wired, or (for value pins) given an authored default. A Particle pin needs a wire. */
function isPinSet(
  incoming: ParticleIncomingEdges,
  node: ParticleGraphNode,
  pinId: string,
  particle = false,
): boolean {
  return (
    incoming(node.id, pinId) !== undefined ||
    (!particle && readParticlePinDefault(node.properties, pinId) !== undefined)
  );
}

function validateGraph(graph: GraphLike, incoming: ParticleIncomingEdges): {
  diagnostics: ParticleGraphDiagnostic[];
  definitions: Map<string, ParticleNodeDefinition>;
  /** Null when a cycle stopped the type checks. */
  resolver: ParticleTypeResolver | null;
} {
  const diagnostics: ParticleGraphDiagnostic[] = [];
  const nodesById = new Map(graph.nodes.map((node) => [node.id, node]));
  const definitions = new Map<string, ParticleNodeDefinition>();

  for (const node of graph.nodes) {
    const definition = particleNodeDefinitionFor(node);
    if (definition) {
      definitions.set(node.id, definition);
      continue;
    }
    const feature = PARTICLE_UNSUPPORTED_V1_TYPES[node.type];
    diagnostics.push(
      feature
        ? {
            code: "particle.unsupportedNode",
            message: `"${feature}" is not available in Particle Graphs yet. Delete the node.`,
            severity: "error",
            nodeId: node.id,
          }
        : {
            code: "particle.unknownNode",
            message: "This node is not in the Particle Graph catalog: it comes from a newer editor. Delete the node.",
            severity: "error",
            nodeId: node.id,
          },
    );
  }

  for (const edge of graph.edges) {
    const source = nodesById.get(edge.sourceNodeId);
    const target = nodesById.get(edge.targetNodeId);
    if (!source || !target) {
      diagnostics.push({
        code: "particle.danglingEdge",
        message: "A wire leads to a node that is no longer in the graph. Delete the wire.",
        severity: "error",
        edgeId: edge.id,
        ...(source ?? target ? { nodeId: (source ?? target)!.id } : {}),
      });
      continue;
    }
    const sourceDefinition = definitions.get(source.id);
    const targetDefinition = definitions.get(target.id);
    if (sourceDefinition && !findPin(sourceDefinition.outputs, edge.sourcePinId)) {
      diagnostics.push({
        code: "particle.unknownPin",
        message: `"${sourceDefinition.title}" has no output pin "${humanizePropertyLabel(edge.sourcePinId)}". Delete the wire.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: source.id,
        pinId: edge.sourcePinId,
      });
    }
    if (targetDefinition && !findPin(targetDefinition.inputs, edge.targetPinId)) {
      diagnostics.push({
        code: "particle.unknownPin",
        message: `"${targetDefinition.title}" has no input pin "${humanizePropertyLabel(edge.targetPinId)}". Delete the wire.`,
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
      const definition = definitions.get(edge.targetNodeId);
      const title = definition?.title ?? "a node";
      const pinName = (definition ? findPin(definition.inputs, edge.targetPinId)?.name : undefined) ?? humanizePropertyLabel(edge.targetPinId);
      diagnostics.push({
        code: "particle.duplicateConnection",
        message: `"${pinName}" on ${title} already has a wire; an input takes one. Remove one of the wires.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: edge.targetNodeId,
        pinId: edge.targetPinId,
      });
    }
    seenTargets.add(key);
  }

  const cycle = findGraphCycle(graph);
  let resolver: ParticleTypeResolver | null = null;
  if (cycle) {
    diagnostics.push({
      code: "particle.cycle",
      message: `Nodes form a loop: ${[...cycle, cycle[0]!].map((id) => definitions.get(id)?.title ?? "an unknown node").join(" → ")}. Remove a wire to break the loop.`,
      severity: "error",
      nodeId: cycle[0],
    });
  } else {
    resolver = createParticleTypeResolver(graph, incoming);
    for (const nodeId of resolver.conflicts()) {
      diagnostics.push({
        code: "particle.genericConflict",
        message: `"${definitions.get(nodeId)?.title ?? "A node"}" has inputs of different vector types. Use Split and Combine to convert them.`,
        severity: "error",
        nodeId,
      });
    }
    for (const edge of graph.edges) {
      const sourceDefinition = definitions.get(edge.sourceNodeId);
      const targetDefinition = definitions.get(edge.targetNodeId);
      if (!sourceDefinition || !targetDefinition) continue;
      const targetPin = findPin(targetDefinition.inputs, edge.targetPinId);
      if (!targetPin || !findPin(sourceDefinition.outputs, edge.sourcePinId)) continue;
      const from = resolver.outputType(edge.sourceNodeId, edge.sourcePinId);
      const to = resolver.inputType(edge.targetNodeId, edge.targetPinId);
      if (!from) continue;
      const group = targetPin.type.kind === "generic" ? particleGenericGroup(targetDefinition) : null;
      // A generic group accepts Float (as a splat) and its listed types; conflicts are reported above.
      const ok = group
        ? from !== "particle" && (from === "float" || group.accepts.includes(from))
        : to === null || particleTypesAreAssignable(from, to);
      if (ok) continue;
      const targetLabel = group || !to ? `"${targetPin.name}"` : `${particleTypeLabel(to)} "${targetPin.name}"`;
      diagnostics.push({
        code: "particle.typeMismatch",
        message: `${particleTypeLabel(from)} from "${sourceDefinition.title}" cannot connect to ${targetLabel} on "${targetDefinition.title}". Delete the wire, or convert the value first.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: edge.targetNodeId,
        pinId: edge.targetPinId,
      });
    }
  }

  for (const node of graph.nodes) {
    const definition = definitions.get(node.id);
    if (!definition) continue;
    for (const pin of definition.inputs) {
      if (!pin.required || isPinSet(incoming, node, pin.id, pin.type.kind === "particle")) continue;
      diagnostics.push({
        code: "particle.missingInput",
        message: `"${definition.title}" needs a connection on "${pin.name}", so the graph cannot compile. Wire a value into it.`,
        severity: "error",
        nodeId: node.id,
        pinId: pin.id,
      });
    }
  }

  return { diagnostics, definitions, resolver };
}

function validateSpine(
  graph: GraphLike,
  definitions: ReadonlyMap<string, ParticleNodeDefinition>,
  incoming: ParticleIncomingEdges,
): ParticleGraphDiagnostic[] {
  const diagnostics: ParticleGraphDiagnostic[] = [];
  const outputs = graph.nodes.filter((node) => node.type === PARTICLE_OUTPUT_NODE_TYPE);
  if (outputs.length === 0) {
    diagnostics.push({
      code: "particle.noOutput",
      message: "Particle Graph needs an Emitter Output node. Add one.",
      severity: "error",
    });
  }
  for (const extra of outputs.slice(1)) {
    diagnostics.push({
      code: "particle.multipleOutputs",
      message: "A Particle Graph can only have one Emitter Output. Delete this one.",
      severity: "error",
      nodeId: extra.id,
    });
  }

  const usedParticleOutputs = new Set<string>();
  for (const edge of graph.edges) {
    const definition = definitions.get(edge.sourceNodeId);
    const pin = definition ? findPin(definition.outputs, edge.sourcePinId) : undefined;
    if (pin?.type.kind !== "particle") continue;
    const key = `${edge.sourceNodeId}:${edge.sourcePinId}`;
    if (usedParticleOutputs.has(key)) {
      diagnostics.push({
        code: "particle.spineFanOut",
        message: `"${definition!.title}" already feeds a node; a Particle output takes one wire, and a second branch never reaches Emitter Output. Delete one of the wires.`,
        severity: "error",
        edgeId: edge.id,
        nodeId: edge.sourceNodeId,
        pinId: edge.sourcePinId,
      });
    }
    usedParticleOutputs.add(key);
  }

  const output = outputs[0];
  if (!output) return diagnostics;
  const spine = spineOf(graph, incoming);
  const onSpine = new Set(spine);
  // The first node with each id, as `nodes.find` answered.
  const nodesById = new Map<string, ParticleGraphNode>();
  for (const node of graph.nodes) if (!nodesById.has(node.id)) nodesById.set(node.id, node);

  const emitRate = incoming(output.id, "emitRate");
  const hazard = emitRate
    ? particleContextHazard(graph, definitions, emitRate.sourceNodeId, true)
    : null;
  if (hazard) {
    diagnostics.push({
      code: "particle.perParticleInEmitRate",
      message:
        hazard.kind === "particle"
          ? `Emit Rate is read without a particle, so "${hazard.title}" gives no value and the emitter may never spawn. Wire an emitter value into Emit Rate instead.`
          : `Emit Rate is first read before the emitter runs, so "${hazard.title}" gives no value and the build fails. Wire an emitter value into Emit Rate instead.`,
      severity: "error",
      nodeId: output.id,
      pinId: "emitRate",
    });
  }

  let sawContextUpdate = false;
  const shapes: string[] = [];
  const spriteSheets: string[] = [];
  const spriteCellUpdates: string[] = [];
  let moves = false;
  for (const nodeId of spine) {
    const node = nodesById.get(nodeId)!;
    const definition = definitions.get(nodeId);
    if (!definition) continue;
    if (definition.role === "shape") shapes.push(nodeId);
    if (node.type === "sprite.setup") spriteSheets.push(nodeId);
    if (SPRITE_CELL_UPDATES.has(node.type)) spriteCellUpdates.push(nodeId);
    if (MOTION_UPDATES.has(node.type)) moves = true;
    if (definition.role !== "update") continue;
    if (node.type === "force.attractor" && !sawContextUpdate) {
      for (const pinId of ["position", "strength"]) {
        const edge = incoming(nodeId, pinId);
        const found = edge ? particleContextHazard(graph, definitions, edge.sourceNodeId, false) : null;
        if (!found) continue;
        diagnostics.push({
          code: "particle.attractorParticleInput",
          message: `"${found.title}" reads the previous particle here: no update before the Attractor sets the particle (Align Angle and Attractor do not). Place the Attractor after another update.`,
          severity: "warning",
          nodeId,
          pinId,
        });
      }
    }
    if (!NO_PARTICLE_CONTEXT_UPDATES.has(node.type)) sawContextUpdate = true;
  }
  for (const nodeId of shapes.slice(0, -1)) {
    diagnostics.push({
      code: "particle.multipleShapes",
      message: `"${definitions.get(nodeId)?.title}" is overridden by a later Shape on the spine. Delete one of the Shapes.`,
      severity: "warning",
      nodeId,
    });
  }
  // The Sprite Sheet nearest Emitter Output builds last, so its settings win.
  for (const nodeId of spriteSheets.slice(0, -1)) {
    diagnostics.push({
      code: "particle.multipleSpriteSheets",
      message: `"${definitions.get(nodeId)?.title}" is overridden by a later Sprite Sheet on the spine. Delete one of them.`,
      severity: "warning",
      nodeId,
    });
  }
  if (spriteSheets.length === 0) {
    for (const nodeId of spriteCellUpdates) {
      diagnostics.push({
        code: "particle.spriteSheetMissing",
        message: `"${definitions.get(nodeId)?.title}" has no Sprite Sheet on the spine and has no effect. Add a Sprite Sheet to the spine before it.`,
        severity: "warning",
        nodeId,
      });
    }
  }
  const first = spine[0] ? definitions.get(spine[0]) : undefined;
  const overwrittenBy = first?.role === "create" ? createColorOverwrittenBy(graph, incoming, spine, nodesById) : null;
  if (overwrittenBy) {
    diagnostics.push({
      code: "particle.colorOverridden",
      message: `"${first!.title}" Color is overwritten every frame by "${definitions.get(overwrittenBy)?.title ?? "a later node"}". Read Initial Color or Particle Color there to keep it.`,
      severity: "warning",
      nodeId: spine[0],
      pinId: "color",
    });
  }
  if (first?.role === "create" && !moves) {
    diagnostics.push({
      code: "particle.noMotion",
      message: "Particles never move. Add Apply Velocity or Update Position to the spine.",
      severity: "warning",
      nodeId: output.id,
    });
  }

  for (const node of graph.nodes) {
    const definition = definitions.get(node.id);
    if (!definition || definition.role === "output") continue;
    if (definition.role !== "create" && definition.role !== "shape" && definition.role !== "update") continue;
    if (onSpine.has(node.id)) continue;
    diagnostics.push({
      code: "particle.unreachable",
      message: `"${definition.title}" does not reach Emitter Output and has no effect. Connect it to the spine, or delete it.`,
      severity: "warning",
      nodeId: node.id,
    });
  }

  for (const node of graph.nodes) {
    if (!RADIAL_SHAPES.has(node.type)) continue;
    const first = isPinSet(incoming, node, "direction1");
    const second = isPinSet(incoming, node, "direction2");
    if (first === second) continue;
    diagnostics.push({
      code: "particle.shapeDirectionPair",
      message: `"${definitions.get(node.id)?.title ?? "A Shape"}" emits radially until both Direction 1 and Direction 2 are set. Set the other Direction, or clear both.`,
      severity: "warning",
      nodeId: node.id,
      pinId: first ? "direction2" : "direction1",
    });
  }
  for (const node of graph.nodes) {
    if (node.type !== "shape.mesh" || node.properties.source !== "model" || node.properties.modelGuid) continue;
    diagnostics.push({
      code: "particle.meshShapeModel",
      message: `"${definitions.get(node.id)?.title ?? "Mesh Shape"}" has no Model, so particles spawn at the emitter. Choose a Model in the Inspector.`,
      severity: "warning",
      nodeId: node.id,
    });
  }
  return diagnostics;
}

function validateSettings(
  doc: ParticleGraphDocument,
  context: ParticleGraphValidationContext,
): ParticleGraphDiagnostic[] {
  const diagnostics: ParticleGraphDiagnostic[] = [];
  if (doc.settings.capacity > PARTICLE_CPU_CAPACITY_BUDGET) {
    diagnostics.push({
      code: "particle.cpuBudget",
      message: `Particle Graphs simulate on the CPU; a Capacity above ${PARTICLE_CPU_CAPACITY_BUDGET} costs more on iPad. Lower Capacity on Emitter Output.`,
      severity: "warning",
    });
  }
  const guid = doc.materialGuid;
  const domain = guid && context.materialDomain ? context.materialDomain(guid) : undefined;
  if (!guid || domain === null) {
    diagnostics.push({
      code: "particle.missingMaterial",
      message: guid
        ? "The Material chosen for the emitter is no longer in this project, so it will not render. Choose another particle Material on Emitter Output."
        : "The emitter has no Material, so it will not render. Choose a particle Material on Emitter Output.",
      severity: "warning",
    });
  } else if (domain !== undefined && domain !== "particle") {
    diagnostics.push({
      code: "particle.materialDomain",
      message: "The Material is not a particle Material; the emitter will not render. Choose a Material whose Domain is Particle.",
      severity: "warning",
    });
  }
  return diagnostics;
}

/**
 * Validation plus the type resolver it built, so lowering does not resolve the
 * graph a second time. The resolver is null when a cycle stopped type checks.
 * Both read the graph with its Reroutes collapsed.
 */
export function checkParticleGraphDocument(
  authored: ParticleGraphDocument,
  context: ParticleGraphValidationContext = {},
): { diagnostics: ParticleGraphDiagnostic[]; resolver: ParticleTypeResolver | null } {
  // Wires through Reroutes are checked as the direct wires they stand for; a dangling knot is no error.
  const doc = collapseParticleReroutes(authored);
  const incoming = indexIncomingPinEdges(doc.edges);
  const { diagnostics, definitions, resolver } = validateGraph(doc, incoming);
  diagnostics.push(...validateSpine(doc, definitions, incoming));
  diagnostics.push(...validateSpawns(doc, context));
  diagnostics.push(...validateSettings(doc, context));
  diagnostics.push(...validateParameterNodes(doc));
  for (const node of doc.nodes) {
    const message = node.type === PARTICLE_GLOBAL_PARAMETER_NODE_TYPE ? globalParameterNodeWarning(node.properties, context.globalParameters) : null;
    if (message) diagnostics.push({ code: "particle.globalParameter", message, severity: "warning", nodeId: node.id });
  }
  return { diagnostics, resolver };
}

/** A Parameter node must name a declared parameter (deleting one leaves its nodes in error). */
function validateParameterNodes(doc: ParticleGraphDocument): ParticleGraphDiagnostic[] {
  const declared = new Set((doc.parameters ?? []).map((parameter) => parameter.id));
  return doc.nodes
    .filter((node) => node.type === PARTICLE_PARAMETER_NODE_TYPE && !declared.has(String(node.properties.parameterId ?? "")))
    .map((node) => ({
      code: "particle.parameterMissing",
      message: "This Parameter node's parameter no longer exists. Delete the node, and add a new parameter from Add Node if you need one.",
      severity: "error" as const,
      nodeId: node.id,
    }));
}

/**
 * Spawn Emitter references: an Emitter to play, one the project has, no reference cycle back
 * to this graph, and no chain deeper than `PARTICLE_SPAWN_LIMITS.depth` (deeper spawns never play).
 */
function validateSpawns(doc: ParticleGraphDocument, context: ParticleGraphValidationContext): ParticleGraphDiagnostic[] {
  const diagnostics: ParticleGraphDiagnostic[] = [];
  const lookup = context.spawnEmitter;
  /** Spawn levels below a graph (1 for an emitter that spawns nothing); Infinity on a cycle back to `doc`. */
  const levels = (guid: string, path: ReadonlySet<string>): number => {
    if (guid === context.documentGuid || path.has(guid)) return Number.POSITIVE_INFINITY;
    const emitter = lookup?.(guid);
    if (!emitter || emitter.kind === "basic") return 1;
    const next = new Set(path).add(guid);
    let deepest = 0;
    for (const child of emitter.spawns) deepest = Math.max(deepest, levels(child, next));
    return 1 + deepest;
  };
  for (const node of doc.nodes) {
    if (node.type !== "trigger.spawn") continue;
    const guid = particleSpawnSettings(node.properties).emitterGuid;
    if (!guid) {
      diagnostics.push({ code: "particle.spawnEmitterMissing", message: "Spawn Emitter has no Emitter and spawns nothing. Choose one in the Inspector.",
        severity: "warning", nodeId: node.id });
      continue;
    }
    if (!lookup) continue;
    if (guid !== context.documentGuid && !lookup(guid)) {
      diagnostics.push({ code: "particle.spawnEmitterUnknown", message: "Spawn Emitter's Emitter is not in the project and spawns nothing. Choose another one in the Inspector.",
        severity: "warning", nodeId: node.id });
      continue;
    }
    const depth = levels(guid, new Set());
    if (depth === Number.POSITIVE_INFINITY) {
      diagnostics.push({ code: "particle.spawnCycle", message: "Spawn Emitter leads back to this Particle Graph; an emitter cannot spawn itself. Choose another Emitter.",
        severity: "error", nodeId: node.id });
    } else if (depth > PARTICLE_SPAWN_LIMITS.depth) {
      diagnostics.push({ code: "particle.spawnDepth",
        message: `Spawn Emitter's Emitter spawns more emitters ${depth} levels deep; emitters more than ${PARTICLE_SPAWN_LIMITS.depth} levels below the effect do not play. Spawn fewer levels.`,
        severity: "warning", nodeId: node.id });
    }
  }
  return diagnostics;
}

/** Errors block lowering; warnings do not. */
export function validateParticleGraphDocument(
  doc: ParticleGraphDocument,
  context: ParticleGraphValidationContext = {},
): ParticleGraphDiagnostic[] {
  return checkParticleGraphDocument(doc, context).diagnostics;
}
