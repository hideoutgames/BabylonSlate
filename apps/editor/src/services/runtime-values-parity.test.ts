import { describe, expect, it, vi } from "vitest";
import {
  createActor,
  createDefaultScene,
  createEmptyProject,
  DEFAULT_RENDER_PROJECT_SETTINGS,
  isOk,
  normalizeRenderSettings,
  SCENE_SCHEMA_VERSION,
} from "@haptic/core";
import { MemoryStorageAdapter } from "@haptic/vfs";
import {
  AssetRegistry,
  collectAssetDependencyMetadata,
  createDefaultMigrationRegistry,
  createRegistryAssetLoadingService,
  projectContentRoot,
  type IndexedAsset,
} from "@haptic/assets";
import { encodeHasset } from "@haptic/assets/hasset";
import { acquirePlayAssetSources } from "./play-asset-sources";
import { assetsFromIndexed, collectAndExportGame } from "./export-game";
import { loadFixtureExportDocuments } from "../testing/export-document-fixtures";
// Collect the real compiler with the suite so cold transforms are not timed as export work.
import "./script-compiler";

const formats = createDefaultMigrationRegistry();

/**
 * One project, renamed after its values were stored: Team's member `m-blue` was Blue and is now Navy, and Hero's
 * variable `speed` was Speed and is now Velocity. A placed actor's value, an Actor Switcher entry's values, a Timeline
 * track and a Data Tree entry hold them by id.
 */
function teamProject(): Array<{ guid: string; type: string; path: string; payload: Record<string, unknown> }> {
  // A Code Component of the Code class Mover holds its Enum field Mode's value by the field's member id `code:mode`.
  const mover = { id: "mover", classId: "Mover", properties: {}, variables: { "code:mode": "m-blue" } };
  const hero = createActor("hero", "Hero", { classId: "Hero", components: [mover] });
  // An Actor Switcher entry starts Hero with values by member id: `gone` names a deleted variable, and `flag` holds a
  // String its retyped (now Boolean) variable no longer takes.
  const switcher = createActor("switcher", "Switcher", { classId: "SceneLayerActorSwitcher", properties: {
    sceneLayerActors: [{ classId: "Hero", defaults: { name: "First" }, variables: { side: "m-blue", speed: 4, gone: 1, flag: "yes" } }],
  } });
  const key = (id: string, time: number, value: unknown) => ({ id, Time: time, Value: value, Interpolation: "linear", ArriveTangent: 0, LeaveTangent: 0 });
  const scene = {
    ...createDefaultScene(),
    // Stats' field `f-power` was Power and is now Strength; `f-gone` was deleted after the value was stored.
    actors: [{ ...hero, variables: { side: "m-blue", squad: ["m-red", "m-blue"], stats: { "f-power": 5, "f-team": "m-blue", "f-gone": 1 } } }, switcher],
    // Tracks name Hero's variables by member id: `gone` was deleted, and `flag` was a Float when its track was made.
    timelineClips: [{ id: "clip", name: "Run", length: 2, frameRate: 30, playRate: 1, loopMode: "once", autoPlay: true, whenFinished: "keep", eventTracks: [],
      objects: [{ id: "o", actorId: "hero", tracks: [
        { id: "t-speed", target: { kind: "variable", property: "speed" }, valueType: "float", keys: [key("k1", 0, 1), key("k2", 2, 3)] },
        { id: "t-side", target: { kind: "variable", property: "side" }, valueType: "enum", keys: [key("k3", 0, "m-blue")] },
        { id: "t-gone", target: { kind: "variable", property: "gone" }, valueType: "float", keys: [key("k4", 0, 1)] },
        { id: "t-flag", target: { kind: "variable", property: "flag" }, valueType: "float", keys: [key("k5", 0, 1)] },
      ] }] }],
  };
  return [
    { guid: "team", type: "Enum", path: "assets/Team.hasset", payload: {
      kind: "enum", guid: "team", name: "Team",
      members: [{ id: "m-red", name: "Red", value: 0 }, { id: "m-blue", name: "Navy", value: 1 }],
    } },
    { guid: "hero-class", type: "Class", path: "assets/Hero.class.hasset", payload: {
      nodes: [], edges: [],
      members: [
        { id: "side", kind: "variable", name: "Side", typeId: "enum", typeClassId: "team", defaultValue: "m-red" },
        { id: "squad", kind: "variable", name: "Squad", typeId: "enum", typeClassId: "team", container: "array", defaultValue: [] },
        { id: "stats", kind: "variable", name: "Stats", typeId: "struct", typeClassId: "stats-struct", defaultValue: {} },
        { id: "speed", kind: "variable", name: "Velocity", typeId: "float", defaultValue: 0 },
        { id: "flag", kind: "variable", name: "Flag", typeId: "bool", defaultValue: false },
      ],
    } },
    { guid: "stats-struct", type: "Structure", path: "assets/Stats.hasset", payload: {
      kind: "structure", guid: "stats-struct", name: "Stats",
      fields: [{ id: "f-power", name: "Strength", typeId: "int" }, { id: "f-team", name: "Team", typeId: "enum", typeClassId: "team" }],
    } },
    // Kit's field Main holds a Stats default, keyed by Stats' field ids.
    { guid: "kit-struct", type: "Structure", path: "assets/Kit.hasset", payload: {
      kind: "structure", guid: "kit-struct", name: "Kit",
      fields: [{ id: "f-main", name: "Main", typeId: "struct", typeClassId: "stats-struct", defaultValue: { "f-power": 2, "f-team": "m-blue" } }],
    } },
    { guid: "scene", type: "Scene", path: "assets/Main.scene.hasset", payload: scene as unknown as Record<string, unknown> },
    // A Code asset's header lists its fields as a Class header lists variables (`codeHeaderMeta`).
    { guid: "mover-code", type: "Code", path: "assets/Mover.code.hasset", payload: {
      source: "export default class Mover extends ActorComponent {\n  mode = \"Red\";\n}\n",
      variables: [{ id: "code:mode", name: "mode", typeId: "enum", typeClassId: "team" }],
    } },
    { guid: "def", type: "DataDefinition", path: "assets/Unit.hasset", payload: {
      kind: "dataDefinition", fields: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team" }, { id: "f-rank", name: "Rank", typeId: "int" }],
    } },
    { guid: "tree", type: "DataTree", path: "assets/Units.hasset", payload: {
      kind: "dataTree", defaultDefinitionGuid: "def",
      entries: [{ id: "e1", parentId: null, name: "Scout", values: { "f-side": "m-blue", "f-rank": 3 },
        schema: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team" }, { id: "f-rank", name: "Level", typeId: "int" }] },
        // A None branch only groups: its child still takes the tree's Default Definition.
        { id: "g1", parentId: null, name: "Reserve", definitionGuid: null, values: {} },
        { id: "e2", parentId: "g1", name: "Medic", values: { "f-side": "m-blue", "f-rank": 1 } }],
    } },
  ];
}

function indexedAssets(): IndexedAsset[] {
  return teamProject().map(({ guid, type, path, payload }) => ({
    rootId: "project", path,
    header: {
      guid, type, name: guid, engineVersion: "0.0.0", version: type === "Scene" ? SCENE_SCHEMA_VERSION : formats.currentVersion(type) || 1,
      mode: "thin", payload, ...collectAssetDependencyMetadata(type, payload), chunks: [],
    },
  }));
}

async function playGame(roots: string[]) {
  const storage = new MemoryStorageAdapter();
  await storage.pickProjectFolder();
  await storage.mkdir("assets");
  for (const asset of indexedAssets()) {
    const { chunks, ...header } = asset.header;
    void chunks;
    await storage.writeBinary(asset.path, await encodeHasset({ header, chunks: [] }));
  }
  const registry = new AssetRegistry(storage);
  await registry.mountRoot(projectContentRoot());
  const loading = createRegistryAssetLoadingService(registry, { projectId: "parity" });
  const host = { registry, project: createEmptyProject("Parity"), createScope: (owner: string) => loading.createScope(owner),
    compile: vi.fn(async () => ({ bundles: [], diagnostics: [] })) };
  const prepared = await acquirePlayAssetSources(host, roots, { consumer: "Play Scene", signal: new AbortController().signal });
  const scene = structuredClone(prepared.game.scenes.get("scene"));
  const tree = structuredClone(prepared.game.decodedPayloads?.get("tree"));
  const kit = structuredClone(prepared.game.decodedPayloads?.get("kit-struct"));
  prepared.release();
  loading.dispose();
  return { scene, tree, kit };
}

async function exportedGame() {
  const indexed = indexedAssets();
  const loaded = await loadFixtureExportDocuments({
    assets: indexed,
    loadDocument: async (_kind, path) => indexed.find((entry) => entry.path === path)?.header.payload ?? null,
    readAssetChunk: async () => null,
  });
  const result = await collectAndExportGame({
    platform: "web", startupSceneGuid: "scene", assets: assetsFromIndexed(indexed),
    plugins: [], projectPluginOverrides: {}, parentOf: () => null, ...loaded,
    renderSettings: normalizeRenderSettings(DEFAULT_RENDER_PROJECT_SETTINGS), playFrameCap: 60, physicsWorld: "3d",
    playerFiles: new Map([["index.html", new TextEncoder().encode("<html></html>")]]),
    alwaysPackageFolders: ["assets"],
    // The fixture is the user's own project: its Code runs.
    assertTrustGatedNodesAllowed: () => {},
  });
  if (!isOk(result)) throw new Error(result.error);
  const file = (guid: string) => {
    const entry = result.value.manifest.assets.find((asset) => asset.guid === guid);
    return entry?.path ? JSON.parse(new TextDecoder().decode(result.value.files.get(entry.path))) : undefined;
  };
  return { scene: file("scene"), tree: file("tree"), kit: file("kit-struct") };
}

describe("Enum and Structure values in what Play and Export hand the game", () => {
  it("rename an Enum member and a Structure field: a placed value, a Structure default and a Data entry reach the game by current names, the same from Play and Export", async () => {
    const play = await playGame(["scene", "tree", "kit-struct"]);
    const exported = await exportedGame();
    expect(play.scene?.actors[0]?.variables).toEqual({ side: "Navy", squad: ["Red", "Navy"], stats: { Strength: 5, Team: "Navy" } });
    expect(play.scene?.actors[0]?.components.find((component) => component.id === "mover")?.variables).toEqual({ "code:mode": "Navy" });
    expect((play.tree as { entries: Array<{ values: unknown }> }).entries[0]).toMatchObject({ values: { Side: "Navy", Rank: 3 } });
    // The game keys Data by field name; the field-id snapshot stays in the editor.
    expect((play.tree as { entries: Array<Record<string, unknown>> }).entries[0]).not.toHaveProperty("schema");
    expect((play.kit as { fields: Array<{ defaultValue?: unknown }> }).fields[0]?.defaultValue).toEqual({ Strength: 2, Team: "Navy" });
    // Parity: the exported game reads exactly what Play hands the runtime.
    expect(exported.scene.actors[0].variables).toEqual(play.scene?.actors[0]?.variables);
    expect(exported.scene.actors[0].components.find((component: { id: string }) => component.id === "mover")?.variables).toEqual({ "code:mode": "Navy" });
    expect(exported.tree.entries[0].values).toEqual((play.tree as { entries: Array<{ values: unknown }> }).entries[0]?.values);
    expect((play.tree as { entries: Array<{ values: unknown }> }).entries[2]).toMatchObject({ values: { Side: "Navy", Rank: 1 } });
    expect(exported.tree.entries[2].values).toEqual({ Side: "Navy", Rank: 1 });
    expect(exported.kit.fields[0].defaultValue).toEqual({ Strength: 2, Team: "Navy" });
  });

  it("rename a Class variable and an Enum member: a Timeline track and an Actor Switcher entry still drive it by its current name, the same from Play and Export", async () => {
    const play = await playGame(["scene"]);
    const exported = await exportedGame();
    const entries = (scene: { actors: Array<{ id: string; properties?: Record<string, unknown> }> } | undefined) =>
      scene?.actors.find((actor) => actor.id === "switcher")?.properties?.sceneLayerActors;
    // The game spawns the entry with each value under its variable's key; the deleted variable's and the misfit value are left out.
    expect(entries(play.scene)).toEqual([{ classId: "Hero", defaults: { name: "First", $Side: "Navy", $Velocity: 4 } }]);
    const tracks = (scene: { timelineClips?: Array<{ objects: Array<{ tracks: unknown[] }> }> } | undefined) => scene?.timelineClips?.[0]?.objects[0]?.tracks;
    // Tracks name the variable's key in the game; one whose variable is gone or retyped does not animate.
    expect(tracks(play.scene)).toEqual([
      expect.objectContaining({ id: "t-speed", target: { kind: "variable", property: "$Velocity" } }),
      expect.objectContaining({ id: "t-side", target: { kind: "variable", property: "$Side" }, keys: [expect.objectContaining({ Value: "Navy" })] }),
    ]);
    expect(entries(exported.scene)).toEqual(entries(play.scene));
    expect(tracks(exported.scene)).toEqual(tracks(play.scene));
  });
});
