import type { SerializedGraph } from "@haptic/core";
import { sceneLayerAssetClassId } from "@haptic/object-model";
import { EMBEDDED_SCRIPT_HEADER_META, embeddedScriptHeaderMeta } from "./embedded-script-header";
import { classGraphFromHeaderPayload } from "./logic-graph-document";

type ScriptHostAsset = { path: string; header: { guid?: string; type: string; name: string; payload?: Record<string, unknown> } };
type OpenDocument = { ref: { kind: string; path: string }; content: unknown };

/** Members-only graphs of the SceneLayerScripts, keyed by `SceneLayer:<guid>`, and each layer's name. */
export type SceneLayerScriptGraphs = {
  graphs: Readonly<Record<string, SerializedGraph>>;
  names: Readonly<Record<string, string>>;
};

const EMPTY: SceneLayerScriptGraphs = { graphs: {}, names: {} };

/**
 * Reads SceneLayerScript members from saved Scene Layer headers, with each open
 * `scene-layer` tab's unsaved script over its header. Every Scene Layer asset is
 * a class, so a layer without a script (or saved without its member summary)
 * still gets an entry, with no members. Only member summaries are read; a Scene
 * could join here as one more document kind and class id.
 */
function sceneLayerScriptMetas(
  assets: ReadonlyArray<ScriptHostAsset>,
  openDocuments: ReadonlyArray<OpenDocument>,
): Map<string, { name: string; meta: Record<string, unknown> }> {
  const byClassId = new Map<string, { name: string; meta: Record<string, unknown> }>();
  const byPath = new Map<string, ScriptHostAsset>();
  for (const asset of assets) {
    if (asset.header.type !== "SceneLayer" || !asset.header.guid) continue;
    byPath.set(asset.path, asset);
    const meta = asset.header.payload?.[EMBEDDED_SCRIPT_HEADER_META];
    byClassId.set(sceneLayerAssetClassId(asset.header.guid), {
      name: asset.header.name,
      meta: meta && typeof meta === "object" ? meta as Record<string, unknown> : {},
    });
  }
  for (const doc of openDocuments) {
    if (doc.ref.kind !== "scene-layer") continue;
    const asset = byPath.get(doc.ref.path);
    if (!asset?.header.guid || !doc.content) continue;
    const classId = sceneLayerAssetClassId(asset.header.guid);
    byClassId.set(classId, { name: asset.header.name, meta: embeddedScriptHeaderMeta(doc.content) ?? {} });
  }
  return byClassId;
}

/**
 * Returns a selector that rebuilds the SceneLayerScript graphs, keeping the
 * previous result's identity while every layer's members and name are
 * unchanged, so a Design edit of an open layer leaves the class catalogs and
 * Add Node's injectors alone.
 */
export function createSceneLayerScriptGraphsSelector(): (
  assets: ReadonlyArray<ScriptHostAsset>,
  openDocuments: ReadonlyArray<OpenDocument>,
) => SceneLayerScriptGraphs {
  let lastKey = "";
  let last = EMPTY;
  return (assets, openDocuments) => {
    const metas = sceneLayerScriptMetas(assets, openDocuments);
    const entries = [...metas].sort(([a], [b]) => a.localeCompare(b));
    const key = JSON.stringify(entries);
    if (key === lastKey) return last;
    const graphs: Record<string, SerializedGraph> = {};
    const names: Record<string, string> = {};
    for (const [classId, { name, meta }] of entries) {
      graphs[classId] = classGraphFromHeaderPayload(meta);
      names[classId] = name;
    }
    lastKey = key;
    last = entries.length ? { graphs, names } : EMPTY;
    return last;
  };
}

/** Every Scene Layer asset's `SceneLayer:<guid>` class id, with or without a script: each one is a known class. */
export function sceneLayerAssetClassIds(assets: ReadonlyArray<ScriptHostAsset>): string[] {
  return assets.flatMap((asset) => asset.header.type === "SceneLayer" && asset.header.guid ? [sceneLayerAssetClassId(asset.header.guid)] : []);
}
