import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { NullEngine } from "@babylonjs/core/Engines/nullEngine";
import { CubeTexture } from "@babylonjs/core/Materials/Textures/cubeTexture";
import { Texture } from "@babylonjs/core/Materials/Textures/texture";
import { Scene } from "@babylonjs/core/scene";
import {
  MATERIAL_CATALOG,
  createDefaultMaterialDocument,
  createDefaultMaterialFunctionDocument,
  lowerMaterialDocument,
  materialNodeNeedsSeeThrough,
  materialNodeTakesCubeTexture,
  materialPaletteNodes,
  newCustomGlslProperties,
  type MaterialDocument,
  type MaterialDomain,
  type MaterialFunctionDocument,
  type MaterialNodeDefinition, isNumericType, type MaterialValueType } from "@haptic/shader-graph";
import { compileMaterialPlan } from "./material-compiler";

const DOMAINS = ["surface", "landscape", "decal", "postProcess", "particle", "text", "ui", "portal"] as const satisfies readonly MaterialDomain[];
/** Nodes that hold other nodes' values: the reroute and function cases below compile every node through them. */
const PLUMBING = /^(output|function|reroute|global)\./;
type Definition = MaterialNodeDefinition;
type Graph = Pick<MaterialDocument, "nodes" | "edges">;

let engine: NullEngine, scene: Scene, image: Texture, cube: CubeTexture;
beforeAll(() => {
  engine = new NullEngine();
  engine.getCaps().textureLOD = true;
  scene = new Scene(engine);
  image = new Texture(null, scene);
  cube = new CubeTexture("", scene);
  for (const texture of [image, cube]) vi.spyOn(texture, "isReady").mockReturnValue(true);
});
afterAll(() => { scene.dispose(); engine.dispose(); });

function node(graph: Graph, id: string, type: string, properties: Record<string, unknown> = {}) {
  graph.nodes.push({ id, type, position: { x: 0, y: 0 }, properties });
}
function wire(graph: Graph, source: string, sourcePin: string, target: string, targetPin: string) {
  graph.edges.push({ id: `${source}-${sourcePin}-${target}-${targetPin}`, sourceNodeId: source, sourcePinId: sourcePin, targetNodeId: target, targetPinId: targetPin });
}

/** The first output's pin id and type; Custom GLSL's come from its own interface. */
function outputs(definition: Definition): { id: string; type: MaterialValueType }[] {
  if (definition.type === "custom.glsl") return [{ id: "out", type: "float" }];
  // Two unwired Floats together.
  if (definition.type === "vector.append") return [{ id: "out", type: "vec2" }];
  // A generic output of unwired inputs is as narrow as their defaults: a Float.
  return definition.outputs.map(({ id, type }) => ({ id, type: type.kind === "generic" || type.kind === "wildcard" ? "float" : type.kind }));
}

/** The node with its inputs unwired, but for a Texture it cannot pick itself. What it needs is typed in, and a cube picked. */
function place(graph: Graph, definition: Definition, added: Record<string, unknown> = {}): void {
  const texture = definition.inputs.find((pin) => pin.type.kind === "texture");
  const typed = definition.inputs.filter(({ required, type }) => required && isNumericType(type.kind)).map(({ id, type }) => [`default:${id}`, Array(type.kind === "vec3" ? 3 : 2).fill(0.5)]);
  added = { ...added, ...Object.fromEntries(typed), ...(materialNodeTakesCubeTexture(definition.type) ? { textureGuid: "cube" } : {}) };
  node(graph, "probe", definition.type, definition.type === "custom.glsl" ? newCustomGlslProperties() : definition.type === "param.texture" ? { name: "Probe", textureGuid: "image" } : { name: "Probe", ...added });
  const surfaces = definition.inputs.filter((pin) => pin.type.kind === "attributes");
  if (surfaces.length) node(graph, "surface", "attributes.make", { "default:baseColor": [0.2, 0.4, 0.6], "default:roughness": [0.3] });
  for (const { id } of surfaces) wire(graph, "surface", "out", "probe", id);
  if (!texture) return;
  node(graph, "image", "param.texture", { name: "Image", textureGuid: "image" });
  wire(graph, "image", "out", "probe", texture.id);
}

function empty(domain: MaterialDomain, definition: Definition): MaterialDocument {
  const doc = createDefaultMaterialDocument("Node", domain);
  if (domain === "surface" && materialNodeNeedsSeeThrough(definition.type)) doc.blendMode = "translucent";
  doc.nodes = doc.nodes.filter((entry) => entry.type.startsWith("output."));
  doc.edges = [];
  return doc;
}

/** Sums `sources` into the output's colour, so each is read; a Texture is sampled first. */
function read(doc: MaterialDocument, domain: MaterialDomain, sources: readonly { node: string; pin: string; type: string }[]): void {
  let total: [string, string] | null = null;
  sources.forEach(({ node: source, pin, type }, index) => {
    let value: [string, string] = [source, pin];
    if (type === "texture") {
      node(doc, `sample${index}`, "texture.sample");
      wire(doc, source, pin, `sample${index}`, "texture");
      value = [`sample${index}`, "rgb"];
    } else if (type === "attributes") {
      node(doc, `channels${index}`, "attributes.break");
      wire(doc, source, pin, `channels${index}`, "in");
      value = [`channels${index}`, "baseColor"];
    } else if (type === "textureCube") {
      node(doc, `sample${index}`, "texture.sampleCube", { "default:direction": [0, 1, 0] });
      wire(doc, source, pin, `sample${index}`, "texture");
      value = [`sample${index}`, "rgb"];
    }
    if (total) {
      node(doc, `sum${index}`, "math.add");
      wire(doc, ...total, `sum${index}`, "a");
      wire(doc, ...value, `sum${index}`, "b");
      value = [`sum${index}`, "out"];
    }
    total = value;
  });
  const output = doc.nodes.find((entry) => entry.type.startsWith("output."))!;
  wire(doc, ...total!, output.id, domain === "surface" || domain === "landscape" || domain === "decal" ? "baseColor" : domain === "portal" ? "emissive" : "color");
}

async function shader(doc: MaterialDocument, functions: Record<string, MaterialFunctionDocument> = {}): Promise<string> {
  const lowered = lowerMaterialDocument(doc, { functions });
  if (!lowered.ok) throw new Error(JSON.stringify(lowered.diagnostics));
  const compiled = compileMaterialPlan(lowered.plan, { scene, name: "node", resolveTexture: (_guid, filter) => filter === "cube" ? cube as never : image });
  if (!compiled.ok) throw new Error(JSON.stringify(compiled.diagnostics));
  try {
    const errors = await compiled.ready;
    if (errors.length) throw new Error(JSON.stringify(errors));
    return compiled.material.compiledShaders;
  } finally {
    compiled.dispose();
  }
}

/** Each entry's error by node type, so one run names every node that fails. */
async function failures(definitions: readonly Definition[], check: (definition: Definition) => Promise<string | null>): Promise<Record<string, string>> {
  const failed: Record<string, string> = {};
  for (const definition of definitions) {
    const message = await check(definition).catch((error: unknown) => (error instanceof Error ? error.message : String(error)));
    if (message) failed[definition.type] = message;
  }
  return failed;
}

const offered = (domain: MaterialDomain): Definition[] => {
  const types = new Set(materialPaletteNodes(domain).map(({ id }) => id));
  return MATERIAL_CATALOG.filter(({ type }) => types.has(type) && !PLUMBING.test(type));
};

describe("every Material node", () => {
  it.each(DOMAINS)("compiles in the %s domain, where the Add Node menu offers it", async (domain) => {
    const definitions = offered(domain);
    expect(definitions.length).toBeGreaterThan(90);
    expect(await failures(definitions, async (definition) => {
      const doc = empty(domain, definition);
      place(doc, definition, materialPaletteNodes(domain).find(({ id }) => id === definition.type)!.defaultData);
      read(doc, domain, outputs(definition).map(({ id, type }) => ({ node: "probe", pin: id, type })));
      await shader(doc);
      return null;
    })).toEqual({});
  });

  // Every node, once: in the first domain that offers it.
  const once = [...new Map(DOMAINS.flatMap((domain) => offered(domain).map((definition) => [definition.type, { definition, domain }] as const)).reverse()).values()];
  const domainOf = new Map(once.map(({ definition, domain }) => [definition.type, domain]));

  it("compiles to the same shader inside a Material Function and through a Named Reroute", async () => {
    expect(await failures(once.map(({ definition }) => definition), async (definition) => {
      const domain = domainOf.get(definition.type)!;
      const pins = outputs(definition).filter(({ type }) => isNumericType(type));
      if (!pins.length) return null;
      const direct = empty(domain, definition);
      place(direct, definition);
      read(direct, domain, pins.map(({ id, type }) => ({ node: "probe", pin: id, type })));

      const rerouted = empty(domain, definition);
      place(rerouted, definition);
      for (const { id } of pins) {
        node(rerouted, `declare_${id}`, "reroute.declaration", { name: `Named ${id}` });
        node(rerouted, `use_${id}`, "reroute.usage", { declarationId: `declare_${id}` });
        wire(rerouted, "probe", id, `declare_${id}`, "in");
      }
      read(rerouted, domain, pins.map(({ id, type }) => ({ node: `use_${id}`, pin: "out", type })));

      const body: MaterialFunctionDocument = {
        ...createDefaultMaterialFunctionDocument("Body"),
        inputs: [], outputs: pins.map(({ id, type }) => ({ id, name: id, type })), nodes: [], edges: [],
      };
      place(body, definition);
      node(body, "result", "function.output");
      for (const { id } of pins) wire(body, "probe", id, "result", id);
      const called = empty(domain, definition);
      node(called, "call", "function.call", { functionGuid: "body" });
      read(called, domain, pins.map(({ id, type }) => ({ node: "call", pin: id, type })));

      // Names carry the path of the node they came from; the code does not differ.
      const code = (source: string) => source.replace(/\w*(?:probe|image|sum|call|sample|material|custom_)\w*/gi, "name").replace(/\/\/.*$/gm, "");
      const expected = code(await shader(direct));
      if (code(await shader(rerouted)) !== expected) return "differs through a Named Reroute";
      if (code(await shader(called, { body })) !== expected) return "differs inside a Material Function";
      return null;
    })).toEqual({});
  }, 30_000);

  /** Read at the position before World Position Offset, which only the vertex stage has: carried to the pixels from it. */
  const BEFORE_THE_OFFSET = new Set(["input.worldPosition", "landscape.uv", "landscape.height"]);
  /** The level or steps typed in are kept in another uniform when both stages read them; the sample is the same. */
  const LITERAL_MOVES = new Set(["texture.sampleLod", "texture.sampleDerivatives"]);
  /** Interpolated between vertices they keep their value: uniforms, constants and what the mesh holds per vertex. */
  const SAME_INTERPOLATED = /^(const|param)\.|^input\.(time|uv|vertexColor|cameraPosition|objectPosition|objectPivot|waterSurface)$|^landscape\.layers$/;

  it.each(["surface", "landscape"] as const)("runs per pixel for a %s input when World Position Offset reads it too", async (domain) => {
    let both = 0;
    expect(await failures(offered(domain), async (definition) => {
      const pin = outputs(definition).find(({ type }) => isNumericType(type));
      if (!pin) return null;
      const alone = empty(domain, definition);
      place(alone, definition);
      read(alone, domain, [{ node: "probe", pin: pin.id, type: pin.type }]);
      const shared = structuredClone(alone);
      wire(shared, "probe", pin.id, shared.nodes[0]!.id, "worldPositionOffset");
      const lowered = lowerMaterialDocument(shared);
      if (!lowered.ok) return lowered.diagnostics.every(({ code }) => code === "material.stageMismatch") ? null : JSON.stringify(lowered.diagnostics);
      both += 1;
      const body = (source: string) => {
        const text = source.split("// Fragment shader")[1]!;
        // The names of locals and varyings count up through both stages.
        return text.slice(text.indexOf("void main")).replace(/([A-Za-z_])\d+\b/g, "$1");
      };
      const [expected, actual] = [body(await shader(alone)), body(await shader(shared))];
      return BEFORE_THE_OFFSET.has(definition.type) || SAME_INTERPOLATED.test(definition.type) || LITERAL_MOVES.has(definition.type) || actual === expected ? null : "reads another value in the pixel stage";
    })).toEqual({});
    expect(both).toBeGreaterThan(70);
  });
});
