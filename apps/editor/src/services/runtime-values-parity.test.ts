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
 * One project, renamed after its values were stored: Team's member `m-blue` was Blue and is now Navy. A placed
 * actor's value, an Actor Switcher's spawn default and a Data Tree entry hold it by id.
 */
function teamProject(): Array<{ guid: string; type: string; path: string; payload: Record<string, unknown> }> {
  // A Code Component of the Code class Mover holds its Enum field Mode's value by the field's member id `code:mode`.
  const mover = { id: "mover", classId: "Mover", properties: {}, variables: { "code:mode": "m-blue" } };
  const hero = createActor("hero", "Hero", { classId: "Hero", components: [mover] });
  const scene = {
    ...createDefaultScene(),
    actors: [{ ...hero, variables: { side: "m-blue", squad: ["m-red", "m-blue"] } }],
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
      ],
    } },
    { guid: "scene", type: "Scene", path: "assets/Main.scene.hasset", payload: scene as unknown as Record<string, unknown> },
    // A Code asset's header lists its fields as a Class header lists variables (`codeHeaderMeta`).
    { guid: "mover-code", type: "Code", path: "assets/Mover.code.hasset", payload: {
      source: "export default class Mover extends ActorComponent {\n  mode = \"Red\";\n}\n",
      variables: [{ id: "code:mode", name: "mode", typeId: "enum", typeClassId: "team" }],
    } },
    { guid: "def", type: "DataDefinition", path: "assets/Unit.hasset", payload: {
      kind: "dataDefinition", fields: [{ id: "f-side", name: "Side", typeId: "enum", typeClassId: "team" }],
    } },
    { guid: "tree", type: "DataTree", path: "assets/Units.hasset", payload: {
      kind: "dataTree", defaultDefinitionGuid: "def",
      entries: [{ id: "e1", parentId: null, name: "Scout", values: { Side: "m-blue" } }],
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
  prepared.release();
  loading.dispose();
  return { scene, tree };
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
  return { scene: file("scene"), tree: file("tree") };
}

describe("Enum values in what Play and Export hand the game", () => {
  it("rename an Enum member: a placed value and a Data asset value reach the game as the member's current name, the same from Play and Export", async () => {
    const play = await playGame(["scene", "tree"]);
    const exported = await exportedGame();
    expect(play.scene?.actors[0]?.variables).toEqual({ side: "Navy", squad: ["Red", "Navy"] });
    expect(play.scene?.actors[0]?.components.find((component) => component.id === "mover")?.variables).toEqual({ "code:mode": "Navy" });
    expect((play.tree as { entries: Array<{ values: unknown }> }).entries[0]?.values).toEqual({ Side: "Navy" });
    // Parity: the exported game reads exactly what Play hands the runtime.
    expect(exported.scene.actors[0].variables).toEqual(play.scene?.actors[0]?.variables);
    expect(exported.scene.actors[0].components.find((component: { id: string }) => component.id === "mover")?.variables).toEqual({ "code:mode": "Navy" });
    expect(exported.tree.entries[0].values).toEqual((play.tree as { entries: Array<{ values: unknown }> }).entries[0]?.values);
  });
});
