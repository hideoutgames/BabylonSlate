import {
  expandSceneLayerNestedPreview, type SceneLayerNestedPreview, type SceneLayerNestedPreviewOptions, type SceneLayerPreviewClass, type SceneLayerPreviewRoot,
  type RootScale, type SerializedActor, type SerializedComponent,
} from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { plainDataEqual } from "./component-overrides";
import { mergedPrefabComponentsForClass } from "./prefab-instance-sync";
import { PREFAB_ROOT_ID, type PrefabComponentView } from "./prefab-preview";

type ClassGraphs = Readonly<Record<string, { components?: SerializedComponent[]; actorDefaults?: { properties?: Record<string, unknown>; rootScale?: RootScale } } | undefined>>;

/**
 * The Scene Layer Actor Classes the nested preview realizes, from the Class graphs the editor shows (open tabs'
 * unsaved content over closed Classes' headers): each one's ancestor-merged Prefab components and Actor Defaults
 * properties, as Play compiles them. Null for a Class that is no Scene Layer Actor or is unknown. Each Class is
 * resolved once per resolver.
 */
export function sceneLayerPreviewClasses(graphs: ClassGraphs, parentOf: (classId: string) => string | null | undefined): (classId: string) => SceneLayerPreviewClass | null {
  const resolved = new Map<string, SceneLayerPreviewClass | null>();
  return (classId) => {
    if (resolved.has(classId)) return resolved.get(classId)!;
    const lineage = walkAncestry(classId, parentOf);
    let result: SceneLayerPreviewClass | null = null;
    if (lineage.includes("SceneLayerActor")) {
      const merged = mergedPrefabComponentsForClass({ classId, parentOf, graphs }) ?? [];
      result = {
        components: (merged as PrefabComponentView[]).map(({ inheritedFrom: _from, ...component }) => { void _from; return component; }),
        // Root first, so a Class's own Actor Defaults win over its parents'.
        properties: Object.assign({}, ...[...lineage].reverse().map((id) => graphs[id]?.actorDefaults?.properties ?? {})),
        switcher: lineage.includes("SceneLayerActorSwitcher"),
        name: classId,
      };
    }
    resolved.set(classId, result);
    return result;
  };
}

/**
 * Expands a scene's actors with their nested preview (`expandSceneLayerNestedPreview`), each call against the last
 * one's result kept in `memory` (`stableNestedPreview`): a viewport calls it for every frame it shows (a Timeline
 * frame included) and keeps the generated actors it showed before wherever they hold the same data.
 */
export function nestedPreviewExpander(options: SceneLayerNestedPreviewOptions, memory: { current: SceneLayerNestedPreview | null } = { current: null }):
  (actors: readonly SerializedActor[]) => SceneLayerNestedPreview {
  return (actors) => {
    const next = stableNestedPreview(memory.current, expandSceneLayerNestedPreview(actors, options));
    memory.current = next;
    return next;
  };
}

/**
 * The scene a viewport shows for `scene` (the document or one Timeline frame of it): its actors with the nested preview
 * `expand` generates from those very actors, so a frame's lists show the window that frame lays out.
 */
export function sceneWithNestedPreview<T extends { actors: SerializedActor[] }>(scene: T,
  expand: (actors: readonly SerializedActor[]) => SceneLayerNestedPreview): { scene: T; preview: SceneLayerNestedPreview } {
  const preview = expand(scene.actors);
  if (preview.actors === scene.actors) return { scene, preview };
  // The same preview of the same scene is the same object, so a viewport that keys its loads on it loads nothing again.
  const known = shownScenes.get(preview);
  if (known?.source === scene) return { scene: known.shown as T, preview };
  const shown = { ...scene, actors: [...preview.actors] };
  shownScenes.set(preview, { source: scene, shown });
  return { scene: shown, preview };
}

const shownScenes = new WeakMap<SceneLayerNestedPreview, { source: object; shown: object }>();

/**
 * A SceneLayerActor Switcher Class's own Switcher in its Prefab preview, whose stand-ins are the Class's components: the
 * expansion lays its entry out as a placed instance of the Class lays its child actor out.
 */
export function prefabPreviewSwitcherRoot(classId: string, components: readonly SerializedComponent[]): SceneLayerPreviewRoot {
  return { id: PREFAB_ROOT_ID, classId, components };
}

/**
 * `next`, keeping `previous`'s objects where they hold the same data: a generated actor whose Class, entry or item
 * did not change stays the same object, so the viewport keeps its meshes and its asset scans, and a preview equal to
 * the last one is that one.
 */
export function stableNestedPreview(previous: SceneLayerNestedPreview | null, next: SceneLayerNestedPreview): SceneLayerNestedPreview {
  if (!previous || previous.generated.length === 0 || next.generated.length === 0) return next;
  const before = new Map(previous.generated.map((actor) => [actor.id, actor]));
  let changed = next.generated.length !== previous.generated.length;
  const generated = next.generated.map((actor, index) => {
    const prior = before.get(actor.id);
    if (prior && plainDataEqual(prior, actor)) {
      if (previous.generated[index] !== prior) changed = true;
      return prior;
    }
    changed = true;
    return actor;
  });
  const sourceLength = next.actors.length - next.generated.length;
  const sameSource = previous.actors.length - previous.generated.length === sourceLength &&
    next.actors.slice(0, sourceLength).every((actor, index) => actor === previous.actors[index]);
  if (!changed && sameSource) return previous;
  return { ...next, actors: [...next.actors.slice(0, sourceLength), ...generated], generated };
}

/** The owner a pick on generated preview content selects instead (its Switcher or list's actor), else the id itself. */
export function previewPickOwner(preview: Pick<SceneLayerNestedPreview, "owners"> | null, actorId: string | null): string | null {
  return actorId === null ? null : preview?.owners.get(actorId) ?? actorId;
}

const previewTokens = new WeakMap<object, number>();
let nextPreviewToken = 0;

/**
 * Changes exactly when the generated actors do (`stableNestedPreview` keeps unchanged ones as the same objects), for
 * effects that apply the preview without rebuilding on every unrelated render.
 */
export function nestedPreviewKey(preview: Pick<SceneLayerNestedPreview, "generated"> | null): string {
  if (!preview) return "";
  return preview.generated.map((actor) => {
    let token = previewTokens.get(actor);
    if (token === undefined) previewTokens.set(actor, token = ++nextPreviewToken);
    return token;
  }).join(",");
}

/** How soon a second tap on the same nested preview actor counts as a double tap, which opens its Class. */
export const NESTED_PREVIEW_DOUBLE_TAP_MS = 400;

/**
 * Follows a viewport's taps: answers the Class of the nested preview actor a tap lands on when it is the second tap on
 * that actor within `NESTED_PREVIEW_DOUBLE_TAP_MS`, else null. Each tap still selects the actor's owner.
 */
export function nestedPreviewDoubleTaps(): (preview: Pick<SceneLayerNestedPreview, "generated"> | null, actorId: string | null, now: number) => string | null {
  let last: { actorId: string; at: number } | null = null;
  return (preview, actorId, now) => {
    const actor = actorId ? preview?.generated.find((entry) => entry.id === actorId) : undefined;
    if (!actor) { last = null; return null; }
    const double = last?.actorId === actor.id && now - last.at <= NESTED_PREVIEW_DOUBLE_TAP_MS;
    last = double ? null : { actorId: actor.id, at: now };
    return double ? actor.classId : null;
  };
}

/** A marquee's actors without generated preview content, which belongs to its Class and is never selected. */
export function withoutPreviewActors(preview: Pick<SceneLayerNestedPreview, "owners"> | null, actorIds: readonly string[]): string[] {
  return preview && preview.owners.size > 0 ? actorIds.filter((id) => !preview.owners.has(id)) : [...actorIds];
}
