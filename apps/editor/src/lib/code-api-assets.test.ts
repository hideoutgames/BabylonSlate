import { describe, expect, it } from "vitest";
import type { CommandMessage, ScriptBundleEntry } from "@haptic/bridge";
import { createDefaultScene, type RuntimeAssetCatalogEntry } from "@haptic/core";
import { AssetRegistry, encodeAssetDocument, projectContentRoot } from "@haptic/assets";
import { createInProcessRuntime } from "@haptic/runtime";
import { MemoryStorageAdapter } from "@haptic/vfs";
import { compileGraph, NodeRegistry, type GraphNode, type LogicGraph } from "@haptic/scripting";
import { createDefaultNodeRegistry } from "@haptic/scripting-nodes";
import { loadCodeTools } from "./code-tools";
import { compileCodeDocumentsWith, type CodeCompileOptions } from "../services/code-compiler";

const CATALOG: RuntimeAssetCatalogEntry[] = [
  { guid: "rock", name: "Rock", type: "Texture", path: "assets/Textures/Rock.texture.hasset", dependencies: [], requiredDependencies: [] },
  { guid: "click", name: "Click", type: "Audio", path: "assets/Click.audio.hasset", dependencies: [], requiredDependencies: [] },
  { guid: "hero-guid", name: "Hero", type: "Class", path: "assets/Hero.class.hasset", dependencies: [], requiredDependencies: [], classId: "Hero", parentClass: "Actor" },
  { guid: "crate-guid", name: "Crate", type: "Code", path: "assets/Crate.code.hasset", dependencies: [], requiredDependencies: [], classId: "Crate", parentClass: "Actor" },
];

const PROJECT = new Map(CATALOG.map((entry) => [entry.guid, { type: entry.type }]));

async function compile(source: string, options: Partial<CodeCompileOptions> = {}, extra: Array<{ name: string; source: string }> = []) {
  const tools = await loadCodeTools();
  const docs = [{ name: "Loader", source }, ...extra];
  return compileCodeDocumentsWith(tools, docs.map((doc) => ({
    path: `assets/${doc.name}.code.hasset`, parentClassId: "Actor",
    content: { source: doc.source, tickEnabled: true, tickInterval: 0, defaults: {} },
  })), { parentOf: () => "Actor", codeClassIds: new Set(docs.map((doc) => doc.name)), assetOf: (guid) => PROJECT.get(guid), ...options });
}

async function play(scripts: ScriptBundleEntry[], classId: string, ticks = 3, assetCatalog: RuntimeAssetCatalogEntry[] = CATALOG) {
  const commands: CommandMessage[] = [];
  const runtime = createInProcessRuntime({
    seed: 1, preferSoftwarePhysics: true, onCommand: (command) => commands.push(command),
    playSceneGuid: "scene", playScene: createDefaultScene(), assetCatalog,
  });
  // Play keys each script by its asset's guid; its anchors keep the path the editor opens.
  await runtime.loadScripts(scripts.map((script) => ({ ...script, assetGuid: script.assetGuid.replace(/\W/g, "-") })));
  await runtime.realizePlayWorld();
  runtime.start();
  try {
    runtime.spawnScriptedActor({ classId });
    for (let tick = 0; tick < ticks; tick++) {
      runtime.tick();
      for (let turn = 0; turn < 12; turn++) await Promise.resolve();
    }
    return {
      logs: commands.flatMap((command) => command.type === "log" && command.category === "Code" ? [command.message] : []),
      errors: commands.flatMap((command) => command.type === "diagnostic" ? [command] : []),
      world: runtime.getWorld().getActors().map((actor) => actor.classId),
    };
  } finally {
    runtime.stop();
  }
}

/** A graph Class whose Begin Play captures what Make Asset and Make Class hold for these pin values. */
function literalGraph(values: Array<{ typeId: "literal.makeAsset" | "literal.makeClass"; value: string }>): ScriptBundleEntry {
  const registry = new NodeRegistry();
  registry.registerAll(createDefaultNodeRegistry().list());
  registry.register({
    id: "test.capture", title: "Capture", category: "test", internal: true, pins: () => [],
    codegen: (ctx) => ctx.emit(`globalThis.__assetValues.push(${ctx.input("value")});`),
  });
  const begin = registry.get("flow.event.beginPlay")!;
  const nodes: GraphNode[] = [{ id: "begin", typeId: begin.id, position: { x: 0, y: 0 }, pins: begin.pins({}), properties: {} }];
  const edges: LogicGraph["edges"] = [];
  let from = { node: "begin", pin: "execOut" };
  values.forEach((entry, index) => {
    const def = registry.get(entry.typeId)!;
    nodes.push({ id: `v${index}`, typeId: def.id, position: { x: 0, y: 0 }, pins: def.pins({ "default:in": entry.value }), properties: { "default:in": entry.value } });
    nodes.push({
      id: `c${index}`, typeId: "test.capture", position: { x: 0, y: 0 }, properties: {},
      pins: [
        { id: "execIn", name: "execIn", kind: "exec", direction: "in", type: { kind: "exec" } },
        { id: "execOut", name: "execOut", kind: "exec", direction: "out", type: { kind: "exec" } },
        { id: "value", name: "value", kind: "data", direction: "in", type: { kind: "boxedWildcard" } },
      ],
    });
    edges.push({ id: `x${index}`, sourceNodeId: from.node, sourcePinId: from.pin, targetNodeId: `c${index}`, targetPinId: "execIn" });
    edges.push({ id: `d${index}`, sourceNodeId: `v${index}`, sourcePinId: "out", targetNodeId: `c${index}`, targetPinId: "value" });
    from = { node: `c${index}`, pin: "execOut" };
  });
  const result = compileGraph({ id: "literals", kind: "event", nodes, edges }, { assetGuid: "literals", registry });
  return {
    assetGuid: "literals", classId: "Literals", className: "Literals", parentClassId: "Actor",
    source: result.source, anchors: result.anchors,
    entryPoints: result.entryPoints.map((point) => ({ name: point.name, event: point.event, isAsync: point.isAsync })),
  };
}

describe("Engine.Assets.loadAsset", () => {
  it("gives the value an asset or class pin holds for the asset, and its Class spawns", async () => {
    const { bundles, diagnostics } = await compile(`export default class Loader extends Actor {
  override async beginPlay() {
    globalThis.__assetValues.push(Engine.Assets.loadAsset<Texture>("assets/Textures/Rock.texture.hasset#rock"));
    globalThis.__assetValues.push(Engine.Assets.loadAsset<Class>("assets/Hero.class.hasset#hero-guid"));
    const crate = Engine.Assets.loadAsset<Class>("assets/Crate.code.hasset#crate-guid");
    globalThis.__assetValues.push(crate);
    await Engine.Actor.spawnActor(crate);
  }
}`, {}, [{ name: "Crate", source: "export default class Crate extends Actor {}" }]);
    expect(diagnostics).toEqual([]);
    const values: unknown[] = [];
    (globalThis as { __assetValues?: unknown[] }).__assetValues = values;
    try {
      const fromCode = await play(bundles, "Loader");
      expect(fromCode.errors).toEqual([]);
      expect(fromCode.world.filter((id) => id === "Crate")).toHaveLength(1);
      const graph = [literalGraph([
        { typeId: "literal.makeAsset", value: "rock" },
        { typeId: "literal.makeClass", value: "Hero" },
        { typeId: "literal.makeClass", value: "Crate" },
      ]), ...bundles.filter((bundle) => bundle.classId === "Crate")];
      const fromGraph = values.splice(0);
      await play(graph, "Literals", 1);
      expect(fromGraph).toEqual(["rock", "Hero", "Crate"]);
      expect(values).toEqual(fromGraph);
    } finally {
      delete (globalThis as { __assetValues?: unknown[] }).__assetValues;
    }
  });

  it("runs in a call written over several lines with a trailing comma, as do Global Event calls", async () => {
    const { bundles, diagnostics } = await compile(`export default class Loader extends Actor {
  override beginPlay() {
    Engine.GlobalEvents.bind(
      "assets/Scored.globalevent.hasset#scored",
      (fields) => this.log("scored", fields.Points),
    );
    Engine.GlobalEvents.call(
      "assets/Scored.globalevent.hasset#scored",
      { Points: 2 },
    );
    this.log(Engine.Assets.loadAsset<Texture>(
      "assets/Textures/Rock.texture.hasset#rock", // the rock
    ));
  }
}`, { globalEvents: [{ guid: "scored", name: "Scored", fields: [{ id: "points", name: "Points", typeId: "int" }] }] });
    expect(diagnostics).toEqual([]);
    const { logs, errors } = await play(bundles, "Loader", 1);
    expect(errors).toEqual([]);
    expect(logs).toEqual(["scored 2", "rock"]);
  });

  it("resolves by guid when the path in the reference is stale, as after a rename or move", async () => {
    const { bundles, diagnostics } = await compile(`export default class Loader extends Actor {
  override beginPlay() { this.log(Engine.Assets.loadAsset("assets/Old Name.texture.hasset#rock", "Texture")); }
}`);
    expect(diagnostics).toEqual([]);
    expect((await play(bundles, "Loader")).logs).toEqual(["rock"]);
  });

  it("throws naming the Code asset, the line, the expected and the actual type when the asset is of another type", async () => {
    const { bundles, diagnostics } = await compile(`export default class Loader extends Actor {
  override beginPlay() {
    const name = "assets/Textures/Rock.texture.hasset#" + "rock";
    Engine.Assets.loadAsset<Audio>(name);
    this.log("after");
  }
}`);
    // A reference built at runtime cannot be checked or packed ahead: a warning, and it still runs.
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.bodyLine, entry.message])).toEqual([
      ["warning", "code.asset_reference_dynamic", 4, "Line 4: This asset reference is not a literal, so the asset may be missing from an exported game."],
    ]);
    const { logs, errors } = await play(bundles, "Loader");
    expect(logs).toEqual([]);
    expect(errors).toEqual([expect.objectContaining({
      assetGuid: "assets/Loader.code.hasset",
      bodyLine: 4,
      message: expect.stringContaining("Engine.Assets.loadAsset: expected Audio, but assets/Textures/Rock.texture.hasset is Texture (Loader line 4)."),
    })]);
  });

  it("throws naming the reference's path when the asset is not in the game, and warns at a literal no asset has", async () => {
    const { bundles, diagnostics } = await compile(`export default class Loader extends Actor {
  override beginPlay() { Engine.Assets.loadAsset("assets/Gone.texture.hasset#gone"); }
}`);
    expect(diagnostics.map((entry) => [entry.severity, entry.code, entry.message])).toEqual([
      ["warning", "code.asset_missing", "Line 2: No asset has the reference assets/Gone.texture.hasset#gone, so loadAsset fails when it runs."],
    ]);
    const { errors } = await play(bundles, "Loader");
    expect(errors).toEqual([expect.objectContaining({
      bodyLine: 2,
      message: expect.stringContaining("Engine.Assets.loadAsset: the asset assets/Gone.texture.hasset is not in this game (Loader line 2)."),
    })]);
  });

  it("refuses a type name that is no asset type, a literal of another type and text that is no reference", async () => {
    const { bundles, diagnostics } = await compile(`export default class Loader extends Actor {
  override beginPlay() {
    Engine.Assets.loadAsset<Picture>("assets/Textures/Rock.texture.hasset#rock");
    Engine.Assets.loadAsset<Audio>("assets/Textures/Rock.texture.hasset#rock");
    Engine.Assets.loadAsset("not a reference");
  }
}`);
    expect(bundles).toEqual([]);
    expect(diagnostics.map((entry) => [entry.code, entry.bodyLine])).toEqual([
      ["code.asset_type", 3],
      ["code.asset_type_mismatch", 4],
      ["code.asset_reference", 5],
    ]);
    expect(diagnostics[0]!.message).toMatch(/^Line 3: Picture is not an asset type: loadAsset takes .*\bClass\b.*\bTexture\b/);
  });
});

describe("a literal Asset Reference after its asset is renamed and moved", () => {
  it("still finds the asset by its guid: a dependency, no missing warning, and the same value in Play", async () => {
    const storage = new MemoryStorageAdapter("documents");
    await storage.openDocumentsProject("test.hproject");
    await storage.writeBinary("assets/Stats.datadefinition.hasset", await encodeAssetDocument({
      guid: "stats", type: "DataDefinition", name: "Stats", version: 1, payload: { kind: "dataDefinition", fields: [] },
    }));
    // The reference as Copy Asset Reference wrote it before the rename and the move.
    const source = `export default class Loader extends Actor {
  override beginPlay() { this.log(Engine.Assets.loadAsset<DataDefinition>("assets/Stats.datadefinition.hasset#stats")); }
}`;
    // The source is the asset's `.ts` (written here as an external editor would, after the asset): the registry reads
    // its references from that file.
    await storage.writeBinary("assets/Loader.code.hasset", await encodeAssetDocument({
      guid: "loader", type: "Code", name: "Loader", version: 1, payload: {},
    }, { parentClass: "Actor" }));
    await storage.writeText("assets/Loader.ts", source);
    const registry = new AssetRegistry(storage);
    await registry.mountRoot(projectContentRoot());
    await registry.renameAsset("stats", "Weapon Stats");
    await registry.moveAsset("stats", "project", "Data/Weapon Stats.datadefinition.hasset");
    expect(registry.getByGuid("stats")?.path).toBe("assets/Data/Weapon Stats.datadefinition.hasset");
    // The Code asset still depends on it, so Play loads it and the export packs it.
    expect(registry.showReferences("stats").inbound).toEqual(["loader"]);
    const { bundles, diagnostics } = await compile(source, {
      assetOf: (guid) => {
        const asset = registry.getByGuid(guid);
        return asset ? { type: asset.header.type } : undefined;
      },
    });
    expect(diagnostics).toEqual([]);
    const moved = registry.getByGuid("stats")!;
    const catalog = [...CATALOG, { guid: "stats", name: moved.header.name, type: moved.header.type, path: moved.path, dependencies: [], requiredDependencies: [] }];
    expect((await play(bundles, "Loader", 1, catalog)).logs).toEqual(["stats"]);
  });
});
