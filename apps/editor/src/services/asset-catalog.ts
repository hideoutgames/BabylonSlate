import type { AssetRegistry } from "@haptic/assets";
import { isEditorOnlyAsset, renderEffectsAssetGuids, type ProjectSettings, type RuntimeAssetCatalogEntry } from "@haptic/core";
import { collectHeaderReachability, runtimeAssetCatalogFromIndexed } from "@haptic/exporter";
import { RuntimeAssetCatalog } from "@haptic/runtime";
import { classParentLookup } from "../lib/content-browser-helpers";
import { folderTreePaths } from "../lib/content-browser-tree";
import { assetsFromIndexed, exportRootSettings } from "./export-game";
import type { PlayDocumentOverride } from "./play-asset-sources";

type CatalogRegistry = Pick<AssetRegistry, "list" | "listRoots">;

/** Registry entries that are real assets, not the placeholder kept for a missing guid. */
function authoredAssets(registry: CatalogRegistry) {
  return registry.list().filter((asset) => !asset.placeholder);
}

/** `roots` with the project's LUT while its Color Grading is on: headers do not tell which Scenes show it. */
function withProjectLut<T extends { renderAssetGuids?: readonly string[] }>(settings: ProjectSettings, roots: T): T {
  return { ...roots, renderAssetGuids: [...(roots.renderAssetGuids ?? []), ...renderEffectsAssetGuids(settings.render.effects)] };
}

/** What Editor Play gives the Asset Registry nodes. */
export interface PlayAssetCatalog {
  /** The packaged set: what a game exported from the same settings would ship, plus the Scene Play starts from. */
  assetCatalog: RuntimeAssetCatalogEntry[];
  /** Every other authored project asset, so a query that misses them because its folder was built at runtime warns. */
  unpackagedAssetCatalog: RuntimeAssetCatalogEntry[];
}

/**
 * The assets Editor Play lists to Asset Registry nodes, computed from headers when Play
 * starts. An open document's working copy stands in for its saved header
 * (`documentOverrides`), so references and Asset Registry queries added since the last
 * save count, as they do in the Play closure.
 */
export function playAssetCatalog(options: {
  registry: CatalogRegistry;
  settings: ProjectSettings;
  /** The Scene Play starts from. */
  sceneGuid: string;
  /** Open documents' working copies by guid (`playDocumentOverrides`). */
  documentOverrides?: ReadonlyMap<string, Pick<PlayDocumentOverride, "metadata">>;
}): PlayAssetCatalog {
  const { registry, settings, documentOverrides } = options;
  const assets = authoredAssets(registry).map((asset) => {
    const metadata = documentOverrides?.get(asset.header.guid)?.metadata;
    const previews = (metadata ?? asset.header).previewDependencies;
    if (!metadata && !previews) return asset;
    const { requiredDependencies, classReferences, requiredClassReferences, packageQueries, ...rest } = metadata ?? asset.header;
    // An export leaves out the Model an asset is only previewed on (`editorPreviewModelGuid`).
    const dependencies = previews ? rest.dependencies.filter((guid) => !previews.includes(guid)) : rest.dependencies;
    return { ...asset, header: { ...asset.header, dependencies, requiredDependencies, classReferences, requiredClassReferences, packageQueries } };
  });
  const indexed = assetsFromIndexed(assets);
  const parentOf = classParentLookup(assets);
  const packaged = collectHeaderReachability({
    startupSceneGuid: settings.startupSceneGuid,
    extraSceneGuids: [options.sceneGuid],
    ...withProjectLut(settings, exportRootSettings({
      saveGameDefinitionGuid: settings.saveGame.definitionGuid,
      defaultFontGuid: settings.fonts.defaultFontGuid,
      gameInstanceClass: settings.gameInstanceClass,
      audioMixerGuid: settings.audio.audioMixerGuid,
      renderSettings: settings.render,
      sceneLayerPostProcessStack: settings.sceneLayerPostProcessStack,
      alwaysPackageFolders: settings.alwaysPackageFolders,
    })),
    assets: indexed,
    // The registry mounts exactly the enabled plugins.
    pluginEnabledGuids: new Set(
      registry.listRoots().flatMap((root) => (root.id.startsWith("plugin:") ? [root.id.slice("plugin:".length)] : [])),
    ),
    parentOf,
  });
  if (!packaged.ok) return { assetCatalog: [], unpackagedAssetCatalog: [] };
  const included = new Set(packaged.value.guids);
  return {
    assetCatalog: runtimeAssetCatalogFromIndexed(indexed, included),
    // Editor-only assets never ship, so a query missing them is no surprise.
    unpackagedAssetCatalog: runtimeAssetCatalogFromIndexed(indexed.filter((asset) =>
      !included.has(asset.guid) && !isEditorOnlyAsset({ type: asset.type, parentClass: asset.parentClass ?? null }, parentOf))),
  };
}

/**
 * The catalog editor graph hosts query: every asset of every mounted root,
 * including editor-only assets, and the registry's empty folders. It is rebuilt
 * on first use after the registry's generation changes.
 */
export function createRegistryCatalogSource(
  getRegistry: () => (CatalogRegistry & Pick<AssetRegistry, "generation" | "folderTree">) | null | undefined,
): () => RuntimeAssetCatalog | null {
  let cached: { registry: object; generation: number; catalog: RuntimeAssetCatalog } | null = null;
  return () => {
    const registry = getRegistry();
    if (!registry) return null;
    if (cached?.registry === registry && cached.generation === registry.generation) return cached.catalog;
    const catalog = new RuntimeAssetCatalog(
      runtimeAssetCatalogFromIndexed(assetsFromIndexed(authoredAssets(registry))),
      { folders: registry.listRoots().flatMap((root) => folderTreePaths(registry.folderTree(root.id))) },
    );
    cached = { registry, generation: registry.generation, catalog };
    return catalog;
  };
}
