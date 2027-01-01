import { normalizeEmbeddedScript, type SerializedGraph } from "@haptic/core";
import { sceneAssetClassId, sceneLayerAssetClassId } from "@haptic/object-model";
import { defaultNodeRegistry } from "../services/graph-hydration";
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
    byClassId.set(classId, { name: asset.header.name, meta: embeddedScriptHeaderMeta(doc.content, { classId, registry: defaultNodeRegistry() }) ?? {} });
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

/**
 * The graphs of the scripts of every Scene and Scene Layer, keyed by the class each runs as, for a compile: an open tab's
 * whole script, else the members its header lists, with what decides whether its functions wait. Play compiles what it has
 * loaded, and a script it has not can still be what a call reaches.
 */
export function embeddedScriptGraphs(
  assets: ReadonlyArray<Omit<ScriptHostAsset, "path"> & { path?: string }>,
  openDocuments: ReadonlyArray<OpenDocument>,
): Record<string, SerializedGraph> {
  const open = new Map(openDocuments.filter((doc) => (doc.ref.kind === "scene" || doc.ref.kind === "scene-layer") && doc.content).map((doc) => [doc.ref.path, doc.content]));
  return Object.fromEntries(assets.flatMap(({ path, header: { guid, type, payload } }) => {
    if ((type !== "Scene" && type !== "SceneLayer") || !guid) return [];
    const content = path === undefined ? undefined : open.get(path) as { script?: unknown } | undefined, meta = payload?.[EMBEDDED_SCRIPT_HEADER_META];
    const graph = content ? normalizeEmbeddedScript(content.script) : meta && typeof meta === "object" ? classGraphFromHeaderPayload(meta as Record<string, unknown>) : undefined;
    return graph ? [[type === "Scene" ? sceneAssetClassId(guid) : sceneLayerAssetClassId(guid), graph] as const] : [];
  }));
}

/** Every Scene Layer asset's `SceneLayer:<guid>` class id, with or without a script: each one is a known class. */
export function sceneLayerAssetClassIds(assets: ReadonlyArray<ScriptHostAsset>): string[] {
  return assets.flatMap((asset) => asset.header.type === "SceneLayer" && asset.header.guid ? [sceneLayerAssetClassId(asset.header.guid)] : []);
}
