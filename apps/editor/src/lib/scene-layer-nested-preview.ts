import {
  isOverlaySlotParentClass, overlayActorRootBox, type SceneLayerNestedPreview, type SceneLayerPreviewClass, type SceneLayerPreviewRoot,
  type SerializedComponent,
} from "@haptic/core";
import { walkAncestry } from "@haptic/editor-kit";
import { plainDataEqual } from "./component-overrides";
import { mergedPrefabComponentsForClass } from "./prefab-instance-sync";
import { PREFAB_ROOT_ID, type PrefabComponentView } from "./prefab-preview";

type ClassGraphs = Readonly<Record<string, { components?: SerializedComponent[]; actorDefaults?: { properties?: Record<string, unknown> } } | undefined>>;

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
 * A SceneLayerActor Switcher Class's own Switcher in its Prefab preview, whose stand-ins are the Class's components:
 * its entry hangs where a placed instance's child actor is laid out, in its root layout box, else in its first root
 * 2D surface or control (the actor's cell), else free at the Prefab Root.
 */
export function prefabPreviewSwitcherRoot(classId: string, components: readonly SerializedComponent[]): SceneLayerPreviewRoot {
  const box = overlayActorRootBox({ components });
  const surface = box ?? components.find((component) => !component.parentId && isOverlaySlotParentClass(component.classId));
  return { id: PREFAB_ROOT_ID, classId, parentId: surface?.id ?? null };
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

/** A marquee's actors without generated preview content, which belongs to its Class and is never selected. */
export function withoutPreviewActors(preview: Pick<SceneLayerNestedPreview, "owners"> | null, actorIds: readonly string[]): string[] {
  return preview && preview.owners.size > 0 ? actorIds.filter((id) => !preview.owners.has(id)) : [...actorIds];
}
