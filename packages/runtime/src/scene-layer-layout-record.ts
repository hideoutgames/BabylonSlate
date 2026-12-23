import type { OverlayVisibility, SerializedActor, Transform, VirtualizedItem } from "@haptic/core";
import type { Actor, ActorComponent } from "@haptic/object-model";
import {
  actorLayoutName, actorLayoutParentId, actorLayoutVisibility, holdsLayoutDesign, layoutProperties, sameActorLayoutBlocks, sameActorVirtualItem, sameLayoutProperties,
  type SceneLayerTextInputs,
} from "./scene-layer-layout-inputs";

/** `===` that also holds for NaN, as `samePlainData` does (and, like it, for 0 and -0). */
const same = (a: unknown, b: unknown): boolean => a === b || (a !== a && b !== b);

/** Whether a transform still holds the ten numbers recorded; a non-number never does. */
function samePose(transform: Transform, pose: Float64Array): boolean {
  const { position: p, rotation: r, scale: s } = transform;
  return same(p.x, pose[0]) && same(p.y, pose[1]) && same(p.z, pose[2]) &&
    same(r.x, pose[3]) && same(r.y, pose[4]) && same(r.z, pose[5]) && same(r.w, pose[6]) &&
    same(s.x, pose[7]) && same(s.y, pose[8]) && same(s.z, pose[9]);
}

function writePose(transform: Transform, pose: Float64Array): void {
  const { position: p, rotation: r, scale: s } = transform;
  pose[0] = p.x; pose[1] = p.y; pose[2] = p.z;
  pose[3] = r.x; pose[4] = r.y; pose[5] = r.z; pose[6] = r.w;
  pose[7] = s.x; pose[8] = s.y; pose[9] = s.z;
}

interface ComponentRecord {
  component: ActorComponent;
  parentId: string | null;
  revision: number;
  transformRevision: number;
  /** Its pose as the layout left it. */
  pose: Float64Array;
  /** The variables the layout reads, as they are live: a size Fill wrote, not the authored one the layout took. */
  read: Readonly<Record<string, unknown>>;
}

/**
 * One actor of a Scene Layer as its last layout read and left it: its inputs, and its variables revisions, transform
 * revisions, component parent ids and live transforms. `holds` compares those in O(1) per component and allocates
 * nothing; an owner whose variables or transform revision advanced is compared by the exact values the layout reads
 * from it, so a write to an unrelated variable (an opacity a Timeline animates, a script's own counter) or a
 * round-trip transform write changes nothing.
 */
export class SceneLayerActorRecord {
  readonly actor: Actor;
  /** The inputs the actor was laid out from (design poses, authored sizes) and the virtualized item it stands for. */
  source: SerializedActor;
  item: VirtualizedItem | undefined;
  /** The actor as laid out; null until it is. */
  laid: SerializedActor | null = null;
  /** Its top-level actor's id: the tree it is laid out in. */
  root = "";
  /** Its place in the layer's list, which is layout order. */
  index = 0;
  /** Whether a component is a Rich Text, whose reveal the layout read. */
  richText = false;
  private revision = 0;
  private transformRevision = 0;
  private readonly pose = new Float64Array(10);
  /** Whether that pose stands for a design pose (`holdsLayoutDesign`). */
  private design = false;
  private visibility: OverlayVisibility = "visible";
  private components: ComponentRecord[] = [];
  /** False where a transform holds a non-number, which cannot be compared: such an actor always counts as changed. */
  private exact = true;

  constructor(actor: Actor, source: SerializedActor, item: VirtualizedItem | undefined) {
    this.actor = actor;
    this.source = source;
    this.item = item;
  }

  /** Remember the actor as it is now, laid out from `source` and `item`. */
  take(text: SceneLayerTextInputs | undefined): void {
    const { actor, source } = this;
    this.revision = actor.variablesRevision;
    this.transformRevision = actor.transformRevision;
    this.exact = this.poseTaken(actor.transform, this.pose);
    this.design = holdsLayoutDesign(actor);
    this.visibility = source.visibility ?? "visible";
    this.richText = false;
    const previous = this.components;
    const components: ComponentRecord[] = [];
    let entry = 0;
    for (const component of actor.components) {
      if (component.destroyed) continue;
      const pose = previous[entry]?.pose ?? new Float64Array(10);
      if (!this.poseTaken(component.transform, pose)) this.exact = false;
      if (component.classId === "2DRichTextComponent") this.richText = true;
      const taken = source.components[entry++]?.properties ?? {};
      components.push({
        component, parentId: component.parentId, revision: component.variablesRevision, transformRevision: component.transformRevision, pose,
        read: component.hasLayoutSizes ? layoutProperties(component, text) : taken,
      });
    }
    this.components = components;
  }

  /** Whether everything the layout reads from the actor and its components is as remembered. `revealed`: a text's reveal moved. */
  holds(text: SceneLayerTextInputs | undefined, revealed: boolean): boolean {
    const { actor, source } = this;
    if (!this.exact) return false;
    if (actor.variablesRevision !== this.revision) {
      if (!sameActorVirtualItem(actor, this.item) || actorLayoutName(actor) !== source.name || actorLayoutParentId(actor) !== source.parentId ||
        actorLayoutVisibility(actor) !== this.visibility || !sameActorLayoutBlocks(actor, source)) return false;
      this.revision = actor.variablesRevision;
    }
    if (actor.transformRevision !== this.transformRevision) {
      if (this.design && !holdsLayoutDesign(actor) || !samePose(actor.transform, this.pose)) return false;
      this.transformRevision = actor.transformRevision;
    }
    let at = 0;
    for (const component of actor.components) {
      if (component.destroyed) continue;
      const recorded = this.components[at++];
      if (recorded?.component !== component || component.parentId !== recorded.parentId) return false;
      if (component.transformRevision !== recorded.transformRevision) {
        if (!samePose(component.transform, recorded.pose)) return false;
        recorded.transformRevision = component.transformRevision;
      }
      if (component.variablesRevision !== recorded.revision || revealed && component.classId === "2DRichTextComponent") {
        if (!sameLayoutProperties(component, recorded.read, text)) return false;
        recorded.revision = component.variablesRevision;
      }
    }
    return at === this.components.length;
  }

  /** Whether the actor's live components are the very ones remembered. */
  sameComponents(): boolean {
    const live = this.actor.components.filter((component) => !component.destroyed);
    return live.length === this.components.length && live.every((component, index) => component === this.components[index]!.component);
  }

  private poseTaken(transform: Transform, pose: Float64Array): boolean {
    writePose(transform, pose);
    // A Float64Array coerces: a transform that is not made of numbers does not compare equal to what it stored.
    return samePose(transform, pose);
  }
}
