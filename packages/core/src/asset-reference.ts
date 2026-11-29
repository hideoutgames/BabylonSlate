/**
 * An Asset Reference: the text **Copy Asset Reference** puts on the clipboard and code passes to
 * `Engine.Assets.loadAsset`. Format `<project-relative path>#<guid>`, e.g.
 * `assets/Textures/Rock.texture.hasset#3f2a…`. The guid is authoritative: the asset is found by it
 * after a rename or move; the path is only a hint for people and messages. A bare guid is a
 * reference too.
 */
export interface AssetReference {
  guid: string;
  /** Where the asset was when the reference was made; empty for a bare guid. */
  path: string;
}

const GUID = /^[^\s#]+$/;

/** The reference text for an asset. */
export function formatAssetReference(reference: AssetReference): string {
  return reference.path ? `${reference.path}#${reference.guid}` : reference.guid;
}

/** The reference `text` holds, or null when it holds none (empty, or no guid after the last `#`). */
export function parseAssetReference(text: unknown): AssetReference | null {
  if (typeof text !== "string") return null;
  const trimmed = text.trim();
  const hash = trimmed.lastIndexOf("#");
  const guid = (hash >= 0 ? trimmed.slice(hash + 1) : trimmed).trim();
  if (!GUID.test(guid)) return null;
  return { guid, path: hash >= 0 ? trimmed.slice(0, hash).trim() : "" };
}

/** How a message names a reference: its path hint, else its guid. */
export function assetReferenceLabel(reference: AssetReference): string {
  return reference.path || reference.guid;
}
