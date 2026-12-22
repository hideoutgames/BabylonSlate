import { CLASS_REF_PREFIX, variableOverrideKey } from "@haptic/core";
import { TIMELINE_CLIP_CLASS_ID, sceneAssetClassId, sceneLayerAssetClassId, timelineClassId } from "@haptic/object-model";
import { TEXTURE_SPRITE_ID_PREFIX } from "./texture-sprite";

/** What a stored id names: an asset by its guid, a Class by its class id, or a Class member, Enum member or field. */
type StoredIdKind = "asset" | "class" | "member";

/**
 * Every form in which a document stores an id inside a longer text: what comes before the id, whether the id is a URI
 * component there, and whether more follows it after a colon. Whatever follows an id through a document (a copy's or
 * import's new ids, a deleted asset's or renamed Class's in Undo) finds it through this table, so a new form of id is
 * added here.
 */
const WRAPPERS: ReadonlyArray<{ prefix: string; kind: StoredIdKind; encoded?: true; tail?: true }> = [
  // The pins of a Switch on Enum and of a Select, and the key of any pin's value.
  { prefix: "case:", kind: "member" },
  { prefix: "option:", kind: "member", encoded: true },
  { prefix: "default:", kind: "member" },
  // A component's own value of a Class variable, in its `overrideKeys`.
  { prefix: variableOverrideKey(""), kind: "member" },
  // A Class where an Enum value is stored, such as a custom easing curve.
  { prefix: CLASS_REF_PREFIX, kind: "class" },
  // The classes the engine makes for an asset. A Timeline Clip's names its document, then the clip.
  { prefix: timelineClassId(""), kind: "asset" },
  { prefix: `${TIMELINE_CLIP_CLASS_ID}:`, kind: "asset", tail: true },
  { prefix: sceneAssetClassId(""), kind: "asset" },
  { prefix: sceneLayerAssetClassId(""), kind: "asset" },
  // A component placed in another Scene: `scene:<guid>:component:<component id>`.
  { prefix: "scene:", kind: "asset", tail: true },
  { prefix: TEXTURE_SPRITE_ID_PREFIX, kind: "asset" },
];

interface WrappedId {
  kind: StoredIdKind;
  id: string;
  /** The text with `next` in place of the id. */
  wrap(next: string): string;
}

/** The id inside a text that holds one in a form of `WRAPPERS`, at any depth (`default:option:<id>`); null for any other text. */
export function unwrapId(text: string): WrappedId | null {
  const wrapper = WRAPPERS.find(({ prefix }) => text.startsWith(prefix));
  if (!wrapper) return null;
  const { prefix, kind, encoded, tail } = wrapper;
  let inner = text.slice(prefix.length);
  if (encoded) {
    try { inner = decodeURIComponent(inner); } catch { return null; }
  }
  const nested = unwrapId(inner);
  const end = tail ? inner.indexOf(":") : -1;
  const id = end < 0 ? inner : inner.slice(0, end);
  const wrap = (next: string) => `${prefix}${encoded ? encodeURIComponent(next) : next}`;
  return nested
    ? { kind: nested.kind, id: nested.id, wrap: (next) => wrap(nested.wrap(next)) }
    : { kind, id, wrap: (next) => wrap(next + inner.slice(id.length)) };
}

/** `text` with the id it is, or holds as an id of `kind`, replaced by its entry in `ids`; any other text as it is. */
export function remapStoredId(text: string, kind: StoredIdKind, ids: ReadonlyMap<string, string>): string {
  const direct = ids.get(text);
  if (direct !== undefined) return direct;
  const wrapped = unwrapId(text);
  const next = wrapped?.kind === kind ? ids.get(wrapped.id) : undefined;
  return next === undefined ? text : wrapped!.wrap(next);
}
