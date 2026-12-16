import type { ModelPayload, RetargetAnimationLoad } from "@haptic/assets";
import type { FontAssetEntry } from "./font-registry";
import type { MeshAssetContext } from "./mesh-assets";
import {
  mergeModelAnimations,
  mergeSceneSourceAssets,
  sameFontEntry,
  sameSourceValue,
  SCENE_SOURCE_ASSET_MAPS,
  type SceneSourceAssetMap,
  type SceneSourceAssets,
} from "./scene-source-assets";

/**
 * A part of the installed source union, keyed per entry: each Mesh asset map, the Mesh asset context's other
 * properties (`assets.scalar`, keyed by name), the Models' clips and retargeted loads together (`assets.animations`),
 * Material documents and functions, spawnable lights, the audio library's maps and its mixer (`audio.mixerGuid`),
 * the particle library's maps and the fonts.
 */
export type SceneSourceCategory =
  | `assets.${Exclude<SceneSourceAssetMap, "modelClipAnimationGuids" | "retargetAnimationLoads">}`
  | "assets.scalar" | "assets.animations"
  | "materialDocuments" | "materialFunctions" | "spawnableLights"
  | "audio.mixerGuid" | "audio.mixers" | "audio.channels" | "audio.audio" | "audio.attenuations" | "audio.sourceRevisions"
  | "particles.systems" | "particles.emitters"
  | "fonts";

/** The installed keys one acquire or release changed, per category; empty when the union installs as it was. */
export interface SceneSourceChange {
  readonly keys: ReadonlyMap<SceneSourceCategory, ReadonlySet<string>>;
  /** True when a category whose name is `prefix` or starts with `prefix.` changed. */
  touches(prefix: string): boolean;
}

const keyedAssetMaps = SCENE_SOURCE_ASSET_MAPS.filter(
  (key): key is Exclude<SceneSourceAssetMap, "modelClipAnimationGuids" | "retargetAnimationLoads"> =>
    key !== "modelClipAnimationGuids" && key !== "retargetAnimationLoads",
);
const assetMapKeys: ReadonlySet<string> = new Set(SCENE_SOURCE_ASSET_MAPS);
const audioMaps = ["mixers", "channels", "audio", "attenuations", "sourceRevisions"] as const;
const particleMaps = ["systems", "emitters"] as const;

/**
 * One category's union: every key lists the owners that provide it in acquire order, and the newest one's value is
 * installed. An installed value is kept while the winner's value installs alike (`equal`), so an owner that brings
 * equal content, or the release of one whose equal content another still provides, changes nothing.
 */
class KeyedUnion<T> {
  private readonly holders = new Map<string, Array<{ order: number; value: T }>>();
  /** Replaced, never mutated, when a key changes: installed services keep the map they were given. */
  value: ReadonlyMap<string, T> = new Map();

  private readonly equal: (a: T, b: T) => boolean;

  constructor(equal: (a: T, b: T) => boolean) {
    this.equal = equal;
  }

  /** `order` is newer than every holder's. */
  add(order: number, entries: Iterable<readonly [string, T]>, changed: (key: string) => void): void {
    let next: Map<string, T> | null = null;
    for (const [key, value] of entries) {
      const list = this.holders.get(key);
      if (list) list.push({ order, value });
      else this.holders.set(key, [{ order, value }]);
      const current = next ?? this.value;
      if (current.has(key) && this.equal(current.get(key)!, value)) continue;
      next ??= new Map(this.value);
      next.set(key, value);
      changed(key);
    }
    if (next) this.value = next;
  }

  remove(order: number, keys: Iterable<string>, changed: (key: string) => void): void {
    let next: Map<string, T> | null = null;
    for (const key of keys) {
      const list = this.holders.get(key);
      if (!list) continue;
      const winner = list[list.length - 1]!.order === order;
      const kept = list.filter((holder) => holder.order !== order);
      if (kept.length === list.length) continue;
      if (kept.length === 0) {
        this.holders.delete(key);
        next ??= new Map(this.value);
        next.delete(key);
        changed(key);
        continue;
      }
      this.holders.set(key, kept);
      if (!winner) continue;
      const value = kept[kept.length - 1]!.value;
      const current = next ?? this.value;
      if (current.has(key) && this.equal(current.get(key)!, value)) continue;
      next ??= new Map(this.value);
      next.set(key, value);
      changed(key);
    }
    if (next) this.value = next;
  }
}

interface OwnerEntry {
  order: number;
  row: SceneSourceAssets;
  animated: boolean;
}

type Animations = ReturnType<typeof mergeModelAnimations>;

function ownScalars(assets: MeshAssetContext | undefined): Array<[string, unknown]> {
  if (!assets) return [];
  return Object.entries(assets).filter(([key]) => !assetMapKeys.has(key));
}

function rowEntries<T>(map: ReadonlyMap<string, T> | undefined): Iterable<readonly [string, T]> {
  return map ?? [];
}

/**
 * The installed union of every owner's render sources, kept per key. It installs what `mergeSceneSourceAssets`
 * gives for the owners in acquire order (newest value per key; the Models' clips and retargeted loads as it merges
 * them; the newest mixer that names one), up to values that install alike, without merging every owner again:
 * an acquire or a release reports only the keys whose installed value changed, so one that changes none installs
 * nothing.
 */
export class SceneSourceRegistry {
  private readonly owners = new Map<number, OwnerEntry>();
  private nextOrder = 0;
  private readonly maps = new Map(keyedAssetMaps.map((key) => [key, new KeyedUnion<unknown>(sameSourceValue)]));
  private readonly scalars = new KeyedUnion<unknown>(sameSourceValue);
  private readonly materialDocuments = new KeyedUnion<NonNullable<SceneSourceAssets["materialDocuments"]> extends ReadonlyMap<string, infer V> ? V : never>(sameSourceValue);
  private readonly materialFunctions = new KeyedUnion<NonNullable<SceneSourceAssets["materialFunctions"]> extends ReadonlyMap<string, infer V> ? V : never>(sameSourceValue);
  private readonly spawnableLights = new KeyedUnion<NonNullable<SceneSourceAssets["spawnableLights"]> extends ReadonlyMap<string, infer V> ? V : never>(sameSourceValue);
  private readonly mixerGuid = new KeyedUnion<string>(Object.is);
  private readonly audio = new Map<(typeof audioMaps)[number], KeyedUnion<unknown>>(audioMaps.map((key) =>
    [key, new KeyedUnion<unknown>(key === "sourceRevisions" ? Object.is : sameSourceValue)]));
  private readonly particles = new Map(particleMaps.map((key) => [key, new KeyedUnion<unknown>(sameSourceValue)]));
  private readonly fonts = new KeyedUnion<FontAssetEntry>(sameFontEntry);
  private animations: Animations = { clips: new Map(), loads: new Map() };
  private union: SceneSourceAssets = mergeSceneSourceAssets([]);

  /** The installed union. Its parts are replaced when they change, never mutated. */
  get installed(): SceneSourceAssets {
    return this.union;
  }

  /** The owner's sources as `acquire` normalized them. */
  owned(owner: number): SceneSourceAssets | undefined {
    return this.owners.get(owner)?.row;
  }

  /** Adds a new owner as the newest; returns its normalized sources and what the union installs differently. */
  acquire(owner: number, sources: SceneSourceAssets): { row: SceneSourceAssets; change: SceneSourceChange } {
    if (this.owners.has(owner)) throw new Error(`Scene source owner ${owner} is already registered.`);
    const row = mergeSceneSourceAssets([sources]);
    const entry: OwnerEntry = {
      order: this.nextOrder++, row,
      animated: (row.assets?.modelClipAnimationGuids?.size ?? 0) > 0 || (row.assets?.retargetAnimationLoads?.size ?? 0) > 0,
    };
    this.owners.set(owner, entry);
    const change = this.apply(entry, true);
    return { row, change };
  }

  /** Removes an owner; null when it holds nothing here. */
  release(owner: number): { row: SceneSourceAssets; change: SceneSourceChange } | null {
    const entry = this.owners.get(owner);
    if (!entry) return null;
    this.owners.delete(owner);
    return { row: entry.row, change: this.apply(entry, false) };
  }

  /** Forgets every owner, installing nothing: for a disposed view, which acquires nothing again. */
  clear(): void {
    this.owners.clear();
  }

  private apply(entry: OwnerEntry, adding: boolean): SceneSourceChange {
    const keys = new Map<SceneSourceCategory, Set<string>>();
    const record = (category: SceneSourceCategory) => (key: string) => {
      let set = keys.get(category);
      if (!set) keys.set(category, set = new Set());
      set.add(key);
    };
    const { order, row } = entry;
    const visit = <T>(union: KeyedUnion<T>, entries: Iterable<readonly [string, T]>, category: SceneSourceCategory) => {
      if (adding) union.add(order, entries, record(category));
      else union.remove(order, [...entries].map(([key]) => key), record(category));
    };
    for (const key of keyedAssetMaps) {
      visit(this.maps.get(key)!, rowEntries(row.assets?.[key] as ReadonlyMap<string, unknown> | undefined), `assets.${key}`);
    }
    visit(this.scalars, ownScalars(row.assets), "assets.scalar");
    visit(this.materialDocuments, rowEntries(row.materialDocuments), "materialDocuments");
    visit(this.materialFunctions, rowEntries(row.materialFunctions), "materialFunctions");
    visit(this.spawnableLights, rowEntries(row.spawnableLights), "spawnableLights");
    const mixer = row.audioLibrary?.mixerGuid;
    visit(this.mixerGuid, mixer !== null && mixer !== undefined ? [["", mixer] as const] : [], "audio.mixerGuid");
    for (const key of audioMaps) {
      visit(this.audio.get(key)!, rowEntries(row.audioLibrary?.[key] as ReadonlyMap<string, unknown> | undefined), `audio.${key}`);
    }
    for (const key of particleMaps) {
      visit(this.particles.get(key)!, rowEntries(row.particleLibrary?.[key] as ReadonlyMap<string, unknown> | undefined), `particles.${key}`);
    }
    visit(this.fonts, (row.fonts ?? []).map((font) => [font.guid, font] as const), "fonts");
    // The Models' clips and retargeted loads merge across owners (`mergeModelAnimations`): merged again only when
    // this owner brings any, or a Model's payload (its Skeleton) changed.
    if (entry.animated || keys.has("assets.modelPayloads")) {
      const rows = [...this.owners.values()].map((owner) => owner.row);
      // The payloads in the order the full merge visits them, which orders the loads a Skeleton shares.
      const payloads = new Map<string, ModelPayload>();
      for (const owner of rows) for (const [guid, payload] of owner.assets?.modelPayloads ?? []) payloads.set(guid, payload);
      const animations = mergeModelAnimations(rows, payloads);
      if (!sameSourceValue(animations.clips, this.animations.clips) || !sameSourceValue(animations.loads, this.animations.loads)) {
        this.animations = animations;
        keys.set("assets.animations", new Set([...animations.clips.keys(), ...animations.loads.keys()]));
      }
    }
    if (keys.size > 0) this.union = this.build(keys);
    return {
      keys,
      touches: (prefix) => [...keys.keys()].some((category) => category === prefix || category.startsWith(`${prefix}.`)),
    };
  }

  private build(keys: ReadonlyMap<SceneSourceCategory, ReadonlySet<string>>): SceneSourceAssets {
    const changed = (prefix: string) => [...keys.keys()].some((category) => category === prefix || category.startsWith(`${prefix}.`));
    const previous = this.union;
    let assets = previous.assets;
    if (changed("assets")) {
      const next = Object.fromEntries(this.scalars.value) as MeshAssetContext & Record<string, unknown>;
      for (const key of keyedAssetMaps) next[key] = this.maps.get(key)!.value as never;
      next.modelClipAnimationGuids = this.animations.clips;
      next.retargetAnimationLoads = this.animations.loads as ReadonlyMap<string, readonly RetargetAnimationLoad[]>;
      assets = next;
    }
    const audioLibrary = changed("audio") ? {
      mixerGuid: this.mixerGuid.value.get("") ?? null,
      mixers: this.audio.get("mixers")!.value, channels: this.audio.get("channels")!.value,
      audio: this.audio.get("audio")!.value, attenuations: this.audio.get("attenuations")!.value,
      sourceRevisions: this.audio.get("sourceRevisions")!.value,
    } as NonNullable<SceneSourceAssets["audioLibrary"]> : previous.audioLibrary;
    const particleLibrary = changed("particles") ? {
      systems: this.particles.get("systems")!.value, emitters: this.particles.get("emitters")!.value,
    } as NonNullable<SceneSourceAssets["particleLibrary"]> : previous.particleLibrary;
    return {
      assets,
      materialDocuments: this.materialDocuments.value,
      materialFunctions: this.materialFunctions.value,
      audioLibrary,
      particleLibrary,
      fonts: changed("fonts") ? [...this.fonts.value.values()] : previous.fonts,
      spawnableLights: this.spawnableLights.value,
    };
  }
}
