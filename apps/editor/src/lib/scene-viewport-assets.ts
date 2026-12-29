import { sceneComponentAssets, type ComponentAssetUse, type IndexedAsset } from "@haptic/assets";
import { areaEmissionTextureGuids, componentTextFont, text2DEffectiveFontGuid, type SerializedScene, type TextFontMode } from "@haptic/core";
import {
  environmentTextureGuidsFromScenes, materialInstanceTextureGuidsFromScenes, postProcessMaterialGuidsFromScene, postProcessTextureGuidsFromScenes,
} from "./play-content";
import { assetHeaderDependencyMetadata } from "./content-browser-helpers";
import { textureContentSignature, textureEncodingSignature } from "./texture-upload-signature";

const resourceTypes = new Set(["Water", "Material", "MaterialInstance", "MaterialFunction", "RenderTarget", "RenderTargetTexture", "Model", "Texture", "Sprite",
  "SpriteAnimation", "Tilemap", "Tileset", "Font", "Animation", "Skeleton"]);

/**
 * Live authored values choose roots; deferred Scene/prefab references stay cold. Saved headers say what each asset
 * needs in turn; an open tab's unsaved content in `openDocuments` does too.
 */
export function sceneViewportRequiredAssets(
  scene: SerializedScene,
  assets: readonly IndexedAsset[],
  extraGuids: readonly string[] = [],
  openDocuments: readonly { ref: { kind: string; path: string }; content?: unknown }[] = [],
): Set<string> {
  const open = openWorkingDocuments(openDocuments);
  const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset]));
  const pending = [...assetHeaderDependencyMetadata("Scene", scene as unknown as Record<string, unknown>, assets).requiredDependencies, ...extraGuids];
  const result = new Set<string>();
  while (pending.length) {
    const guid = pending.pop()!;
    if (result.has(guid)) continue;
    result.add(guid);
    const asset = byGuid.get(guid);
    if (!asset || asset.placeholder) continue;
    pending.push(...asset.header.requiredDependencies);
    const content = open.get(asset.path);
    if (content) pending.push(...openDocumentDependencies(asset.header.type, content, assets));
  }
  return result;
}

/** Match the viewport collectors, for the assets `sceneViewportRootGuids` gave. Transforms and scene autosaves do not alter
 * their inputs. Include saved resource revisions for transitive model slots,
 * material functions, fonts and late texture/emission publication. */
export function sceneViewportAssetKey(roots: Iterable<string>, assets: readonly IndexedAsset[]): string {
  return `${JSON.stringify([...roots].sort())}\n${resourceRevisionKey(assets)}`;
}

/**
 * The Fonts `scene`'s texts and labelled controls draw with, each with the representation it is read as, as
 * `fontGuidsForSceneRepresentation` picks them: one Font can be read as several, so its guid alone does not say what to load.
 * In a fixed order, whatever the actors' own is.
 */
export function sceneViewportFonts(scene: SerializedScene | null, defaultFontGuid?: string | null): readonly (readonly [guid: string, representation: TextFontMode])[] {
  const fonts = new Map<string, readonly [string, TextFontMode]>();
  for (const actor of scene?.actors ?? []) for (const component of actor.components) {
    const font = componentTextFont(component.classId, component.properties);
    const guid = font && text2DEffectiveFontGuid(font[0], defaultFontGuid);
    if (font && guid) fonts.set(`${guid} ${font[1]}`, [guid, font[1]]);
  }
  return [...fonts].sort(([left], [right]) => (left < right ? -1 : 1)).map(([, font]) => font);
}

/** The component assets a viewport reads besides Fonts and emissions, which `sceneViewportRootGuids` takes with their other sources. */
const VIEWPORT_COMPONENT_ASSET_USES: readonly ComponentAssetUse[] = ["Model", "Sprite", "Tilemap", "Texture", "SkyboxFace", "Water", "RenderTarget", "Material"];

/** The assets a viewport showing `scene` reads directly; what they use in turn is their dependency closure. A 2D Text without a Font and a labelled control read `defaultFontGuid`. */
export function sceneViewportRootGuids(scene: SerializedScene | null, defaultFontGuid?: string | null): Set<string> {
  const named = sceneComponentAssets(scene);
  return new Set([
    ...VIEWPORT_COMPONENT_ASSET_USES.flatMap((use) => [...named.get(use) ?? []]), ...postProcessMaterialGuidsFromScene(scene),
    ...sceneViewportFonts(scene, defaultFontGuid).map(([guid]) => guid), ...environmentTextureGuidsFromScenes([scene]),
    ...postProcessTextureGuidsFromScenes([scene]), ...materialInstanceTextureGuidsFromScenes([scene]), ...areaEmissionTextureGuids(scene),
  ]);
}

type ResourceSource = readonly [asset: IndexedAsset, header: unknown, payload: unknown, chunks: unknown];
let resourceKeyCache: { sources: readonly ResourceSource[]; key: string } | null = null;

/** One resource's serialized entry in the key, valid while its header, guid, type, payload and chunk list are the same objects and values. */
const resourceEntries = new WeakMap<IndexedAsset["header"], { guid: string; type: string; payload: unknown; chunks: unknown; json: string }>();

/** The entry as `JSON.stringify` writes it inside the key's array. */
function resourceEntryJson({ header }: IndexedAsset): string {
  const known = resourceEntries.get(header);
  if (known && known.guid === header.guid && known.type === header.type && known.payload === header.payload && known.chunks === header.chunks) return known.json;
  const json = JSON.stringify(header.type === "Texture"
    // A Texture's stored encoding changes without touching what it shows; that is
    // `sceneViewportTextureEncodings`, so an encode never reloads the viewport.
    ? [header.guid, header.type, ...textureContentSignature(header)]
    : [header.guid, header.type, header.payload, header.chunks.map((chunk) => [chunk.id, chunk.sha256])]);
  resourceEntries.set(header, { guid: header.guid, type: header.type, payload: header.payload, chunks: header.chunks, json });
  return json;
}

/** Scene edits recompute the asset key; reuse the resource part while the
 * registry still holds the same headers, payloads and chunk lists, and when it
 * does not, serialize only the resources whose own header changed. */
function resourceRevisionKey(assets: readonly IndexedAsset[]): string {
  const resources = assets.filter(({ header }) => resourceTypes.has(header.type));
  const cached = resourceKeyCache;
  if (cached && cached.sources.length === resources.length && resources.every((asset, index) => {
    const [source, header, payload, chunks] = cached.sources[index]!;
    return source === asset && header === asset.header && payload === asset.header.payload && chunks === asset.header.chunks;
  })) return cached.key;
  const key = `[${[...resources]
    .sort((a, b) => a.header.guid.localeCompare(b.header.guid))
    .map(resourceEntryJson)
    .join(",")}]`;
  resourceKeyCache = {
    sources: resources.map((asset): ResourceSource => [asset, asset.header, asset.header.payload, asset.header.chunks]),
    key,
  };
  return key;
}

const PAYLOAD_DOCUMENT_KINDS = new Map([["Tilemap", "tilemap"], ["Tileset", "tileset"], ["Water", "water"]]);
/** Every open-document kind that viewport asset collectors can read instead of the saved registry header. */
const VIEWPORT_OPEN_DOCUMENT_KINDS = new Set([
  "tilemap", "tileset", "water",
  "material", "material-instance", "material-function",
  "model", "sprite", "sprite-animation",
  "render-target", "render-target-texture",
  "font", "texture",
]);
/**
 * The open-tab kinds whose unsaved content a viewport's collectors read, and whose edits must reach the viewport.
 * Tilemaps are left out: their edits are patched in live (`useLiveTilemapEdits`) without collecting again.
 */
export const VIEWPORT_WORKING_DOCUMENT_KINDS = [
  "tileset", "water",
  "material", "material-instance", "material-function",
  "model", "sprite", "sprite-animation",
  "render-target", "render-target-texture",
  "font", "texture",
] as const;
const WORKING_KINDS: ReadonlySet<string> = new Set(VIEWPORT_WORKING_DOCUMENT_KINDS);

/** The open documents whose unsaved content a viewport's collectors read, by path. */
function openWorkingDocuments(openDocuments: readonly { ref: { kind: string; path: string }; content?: unknown }[]): Map<string, object> {
  const open = new Map<string, object>();
  for (const { ref, content } of openDocuments) {
    if (WORKING_KINDS.has(ref.kind) && content && typeof content === "object") open.set(ref.path, content);
  }
  return open;
}

/** An open document's own references, read once per document object (an edit replaces it). */
const workingDependencies = new WeakMap<object, readonly string[]>();
function openDocumentDependencies(type: string, content: object, assets: readonly IndexedAsset[]): readonly string[] {
  let dependencies = workingDependencies.get(content);
  if (!dependencies) {
    dependencies = assetHeaderDependencyMetadata(type, content as Record<string, unknown>, assets).dependencies;
    workingDependencies.set(content, dependencies);
  }
  return dependencies;
}

/**
 * The unsaved open documents a viewport showing `roots` reads, through any depth of references: a Material Instance's
 * parent and its parent, a Sprite Animation's Sprites and their Texture, a Tilemap's Tilesets. Each open document in
 * that closure contributes its identity, so an edit to one changes the key and the viewport collects again, while an
 * edit to an asset the viewport does not reach leaves it alone. Saved references come from the headers; an open
 * document's own references come from its unsaved content, so a reference it has just gained is followed too.
 */
export function viewportWorkingDocumentKey(
  roots: Iterable<string>,
  assets: readonly IndexedAsset[],
  openDocuments: readonly { ref: { kind: string; path: string }; content?: unknown }[],
): string {
  const open = openWorkingDocuments(openDocuments);
  if (open.size === 0) return "";
  const byGuid = new Map(assets.map((asset) => [asset.header.guid, asset]));
  const visited = new Set<string>();
  const parts: string[] = [];
  const pending = [...roots];
  while (pending.length > 0) {
    const guid = pending.pop()!;
    if (visited.has(guid)) continue;
    visited.add(guid);
    const asset = byGuid.get(guid);
    if (!asset || asset.placeholder) continue;
    pending.push(...asset.header.dependencies);
    const content = open.get(asset.path);
    if (!content) continue;
    parts.push(`${guid}=${identityOf(content)}`);
    pending.push(...openDocumentDependencies(asset.header.type, content, assets));
  }
  return parts.sort().join("\n");
}

const identities = new WeakMap<object, number>();
let lastIdentity = 0;
/** A number that stays with the object, so equal numbers mean the same object. */
function identityOf(value: object): number {
  let identity = identities.get(value);
  if (identity === undefined) identities.set(value, identity = ++lastIdentity);
  return identity;
}

/**
 * Compact fingerprint of every open tab's unsaved content that viewport asset collection can read.
 * Changes immediately whenever any Material, Model, Sprite, Font, RenderTarget, Tilemap, Tileset,
 * Water or Texture tab opens, closes or edits its document.
 */
export function viewportOpenDocumentKey(
  openDocuments: readonly { ref: { kind: string; path: string }; content?: unknown }[],
): string {
  const parts: string[] = [];
  for (const { ref, content } of openDocuments) {
    if (!VIEWPORT_OPEN_DOCUMENT_KINDS.has(ref.kind) || !content || typeof content !== "object") continue;
    parts.push(`${ref.kind}\0${ref.path}=${identityOf(content)}`);
  }
  parts.sort();
  return parts.join("\n");
}

/**
 * A revision per Tilemap, Tileset and Water, by guid, for the engine's
 * `MeshAssetContext.payloadRevisions`: an unchanged revision means the payload
 * collected for the guid is unchanged, so the engine does not serialize it
 * again to compare installs. Collection prefers an open tab's document to the
 * saved asset, so that document's identity is the revision while a tab holds
 * one (an edit replaces the document); otherwise it is the identity of the
 * saved header's payload and chunk list, which the registry replaces when the
 * asset is saved or re-read. A document that is not an object has no revision.
 */
export function viewportPayloadRevisions(
  assets: readonly IndexedAsset[],
  openDocuments: readonly { ref: { kind: string; path: string }; content?: unknown }[],
): Map<string, string> {
  const open = new Map<string, unknown>();
  for (const { ref, content } of openDocuments) if (content) open.set(`${ref.kind}\0${ref.path}`, content);
  const revisions = new Map<string, string>();
  for (const { header, path } of assets) {
    const kind = PAYLOAD_DOCUMENT_KINDS.get(header.type);
    if (!kind) continue;
    const content = open.get(`${kind}\0${path}`);
    if (content === undefined) {
      const payload: unknown = header.payload;
      const chunks: unknown = header.chunks;
      if (payload && typeof payload === "object" && chunks && typeof chunks === "object") {
        revisions.set(header.guid, `saved:${identityOf(payload)}:${identityOf(chunks)}`);
      }
    } else if (content && typeof content === "object") {
      revisions.set(header.guid, openDocumentPayloadRevision(content));
    }
  }
  return revisions;
}

/** The payload revision `viewportPayloadRevisions` gives an open tab's document. */
export function openDocumentPayloadRevision(content: object): string {
  return `open:${identityOf(content)}`;
}

/**
 * The revisions that held from before a collection to after it. A document
 * edited while the collection ran may be newer than the revision read at either
 * end, so only a revision that did not move across the collection is kept.
 */
export function stableViewportPayloadRevisions(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): Map<string, string> {
  return new Map([...after].filter(([guid, revision]) => before.get(guid) === revision));
}

/**
 * How each Texture is stored (committed KTX2 and retained encodes), by guid.
 * A change here with an unchanged `sceneViewportAssetKey` means only the stored
 * representation of the same pixels and settings changed.
 */
export function sceneViewportTextureEncodings(assets: readonly IndexedAsset[]): Map<string, string> {
  const encodings = new Map<string, string>();
  for (const { header } of assets) {
    if (header.type === "Texture") encodings.set(header.guid, textureEncodingSignature(header));
  }
  return encodings;
}

/** Installed Textures whose stored encoding differs from the one the viewport applied. */
export function changedTextureEncodings(applied: ReadonlyMap<string, string>, current: ReadonlyMap<string, string>): string[] {
  const changed: string[] = [];
  for (const [guid, signature] of applied) {
    if ((current.get(guid) ?? "") !== signature) changed.push(guid);
  }
  return changed;
}
