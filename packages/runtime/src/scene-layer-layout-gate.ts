import type { OverlayLayoutCanvas, OverlaySafeAreaInsets, OverlayVisibility, SerializedActor, Transform, VirtualizedItem } from "@haptic/core";
import { ActorComponent, type Actor } from "@haptic/object-model";
import type { SceneLayerWrites } from "./scene-layer-writes";
import { actorLayoutName, actorLayoutParentId, actorLayoutVisibility, holdsLayoutDesign, sameActorLayoutBlocks, sameActorVirtualItem, sameLayoutProperties, type ActorLayoutBlocks, type SceneLayerTextInputs } from "./scene-layer-layout-inputs";

type Owner = Actor | ActorComponent;
type TextureSizes = Readonly<Record<string, { width: number; height: number }>>;

const POSE_LENGTH = 10;
/** `===` that also holds for NaN, as `samePlainData` does (and, like it, for 0 and -0). */
const same = (a: unknown, b: unknown): boolean => a === b || (a !== a && b !== b);

/** Whether a transform still holds the ten numbers recorded at `at`; a non-number never does. */
function samePose(transform: Transform, poses: Float64Array, at: number): boolean {
  const { position: p, rotation: r, scale: s } = transform;
  return same(p.x, poses[at]) && same(p.y, poses[at + 1]) && same(p.z, poses[at + 2]) &&
    same(r.x, poses[at + 3]) && same(r.y, poses[at + 4]) && same(r.z, poses[at + 5]) && same(r.w, poses[at + 6]) &&
    same(s.x, poses[at + 7]) && same(s.y, poses[at + 8]) && same(s.z, poses[at + 9]);
}

function writePose(transform: Transform, poses: Float64Array, at: number): void {
  const { position: p, rotation: r, scale: s } = transform;
  poses[at] = p.x; poses[at + 1] = p.y; poses[at + 2] = p.z;
  poses[at + 3] = r.x; poses[at + 4] = r.y; poses[at + 5] = r.z; poses[at + 6] = r.w;
  poses[at + 7] = s.x; poses[at + 8] = s.y; poses[at + 9] = s.z;
}

/** Everything one layer's last layout read, in the order the layout reads it. */
interface Recorded {
  /** The list laid out and each listed actor's role: 0 another layer's, 1 destroyed, 2 owner. */
  actors: Actor[];
  roles: number[];
  actorRevisions: number[];
  /** Per listed actor of the layer: what the layout read from its variables (name, parent and visibility of an owner). */
  actorNames: string[];
  actorParentIds: Array<string | null>;
  actorVisibility: OverlayVisibility[];
  /** Per listed actor of the layer: its layout blocks (slot, container, size limits) as the layout read them. */
  actorBlocks: Array<ActorLayoutBlocks | undefined>;
  actorItems: Array<VirtualizedItem | undefined>;
  /** The very list laid out: the same array holds the same actors, so only their writes can tell them apart. */
  list: readonly Actor[];
  /** Per listed actor: where its owners start; and each actor's place in the list, made when first asked for. */
  cursors: number[];
  places: Map<Actor, number> | null;
  /** Whether an owner is a Rich Text, whose reveal the layout read. */
  richText: boolean;
  /** The owners derived from that list (an owner actor, then its live components). */
  owners: readonly Owner[];
  /** Per owner: variables revision, transform revision and, for a component, its parent id and the variables the layout read. */
  revisions: number[];
  transformRevisions: number[];
  parentIds: Array<string | null>;
  properties: Array<Readonly<Record<string, unknown>> | undefined>;
  /** Per owner: position, rotation and scale as the layout left them. */
  poses: Float64Array;
  /** Per owner: whether that pose stands for a design pose (`holdsLayoutDesign`). */
  designs: boolean[];
  safeArea: unknown[];
  /** Each textured component's guid and the size the layout measured for it. */
  textureGuids: string[];
  textureWidths: unknown[];
  textureHeights: unknown[];
  /** The text inputs' revisions the layout read (`SceneLayerTextInputs`). */
  fontsRevision: number | undefined;
  revealRevision: number | undefined;
  /** The canvas and view the layout laid out for (`OverlayLayoutCanvas`), as a key; "" without one. */
  canvas: string;
}

/** A canvas the gate compares as one string: a view change (a resize) lays the layer out again. */
const canvasKey = (canvas: OverlayLayoutCanvas | undefined): string => canvas ? JSON.stringify(canvas) : "";

/**
 * Recognises a Scene Layer whose layout inputs cannot have changed, without
 * building them. After each layout it records the listed actors, owners,
 * variables revisions, transform revisions, component parent ids, the live
 * transforms the layout left behind, pixels per unit, safe area and the texture
 * sizes it measured. `unchanged` re-reads those revisions in O(1) per owner and
 * allocates nothing; with `writes`, a list that is the very array recorded is re-read
 * only for the actors written since, so a layer nothing wrote to costs no walk at all.
 * An owner whose variables or transform revision advanced is
 * compared by the exact values the layout reads from it, so a write to an
 * unrelated variable (an opacity a Timeline animates, a script's own counter)
 * or a round-trip transform write leaves the layer unchanged. A layer that
 * cannot be recorded exactly (a non-number in a transform) is never reported
 * unchanged.
 */
export class SceneLayerLayoutGate {
  private readonly layers = new Map<string, Recorded>();
  private readonly writes: SceneLayerWrites | undefined;

  constructor(writes?: SceneLayerWrites) {
    this.writes = writes;
  }

  unchanged(layerId: string, actors: readonly Actor[], owners: readonly Owner[] | undefined,
    texturePixelSizes: TextureSizes, safeAreaInsets: Partial<OverlaySafeAreaInsets>, text?: SceneLayerTextInputs, canvas?: OverlayLayoutCanvas): boolean {
    const recorded = this.layers.get(layerId);
    if (!recorded || owners === undefined || recorded.owners !== owners || recorded.actors.length !== actors.length) return false;
    if (recorded.fontsRevision !== text?.fontsRevision) return false;
    if (recorded.canvas !== canvasKey(canvas)) return false;
    const safe = recorded.safeArea;
    if (!same(safe[0], safeAreaInsets.left) || !same(safe[1], safeAreaInsets.right) || !same(safe[2], safeAreaInsets.top) || !same(safe[3], safeAreaInsets.bottom)) return false;
    for (let index = 0; index < recorded.textureGuids.length; index++) {
      const size = texturePixelSizes[recorded.textureGuids[index]!];
      if (!same(size?.width, recorded.textureWidths[index]) || !same(size?.height, recorded.textureHeights[index])) return false;
    }
    // Some text revealed letters or draws another text: it lays out only the layers whose own Rich Texts changed.
    const revealed = recorded.revealRevision !== text?.revealRevision && recorded.richText;
    if (this.writes && !revealed && recorded.list === actors) {
      const places = recorded.places ??= new Map(actors.map((actor, index) => [actor, index]));
      for (const actor of this.writes.written(layerId)) {
        const index = places.get(actor);
        if (index !== undefined && this.next(recorded, layerId, actor, index, recorded.cursors[index]!, false, text) < 0) return false;
      }
    } else {
      let cursor = 0;
      for (let index = 0; index < actors.length; index++) {
        const actor = actors[index]!;
        if (actor !== recorded.actors[index]) return false;
        cursor = this.next(recorded, layerId, actor, index, cursor, revealed, text);
        if (cursor < 0) return false;
      }
      if (cursor !== owners.length) return false;
      recorded.list = actors;
      recorded.places = null;
    }
    this.writes?.take(layerId);
    recorded.revealRevision = text?.revealRevision;
    return true;
  }

  /** Where the owners after `actor`'s start, when everything the layout reads from it and its components is as recorded; else -1. */
  private next(recorded: Recorded, layerId: string, actor: Actor, index: number, cursor: number, revealed: boolean, text: SceneLayerTextInputs | undefined): number {
    const { owners, poses, designs, revisions, transformRevisions, parentIds, properties } = recorded;
    const role = actor.sceneLayerId !== layerId ? 0 : actor.destroyed ? 1 : 2;
    if (role !== recorded.roles[index]) return -1;
    if (role === 0) return cursor;
    if (actor.variablesRevision !== recorded.actorRevisions[index]) {
      // Every listed actor of the layer feeds the virtual item map, not only the live ones.
      if (!sameActorVirtualItem(actor, recorded.actorItems[index])) return -1;
      if (role === 2 && (actorLayoutName(actor) !== recorded.actorNames[index] || actorLayoutParentId(actor) !== recorded.actorParentIds[index] ||
        actorLayoutVisibility(actor) !== recorded.actorVisibility[index] || !sameActorLayoutBlocks(actor, recorded.actorBlocks[index]))) return -1;
      recorded.actorRevisions[index] = actor.variablesRevision;
    }
    if (role === 1) return cursor;
    if (owners[cursor] !== actor) return -1;
    if (actor.transformRevision !== transformRevisions[cursor]) {
      if (designs[cursor] && !holdsLayoutDesign(actor) || !samePose(actor.transform, poses, cursor * POSE_LENGTH)) return -1;
      transformRevisions[cursor] = actor.transformRevision;
    }
    cursor++;
    for (const component of actor.components) {
      if (component.destroyed) continue;
      if (owners[cursor] !== component || component.parentId !== parentIds[cursor]) return -1;
      if (component.transformRevision !== transformRevisions[cursor]) {
        if (!samePose(component.transform, poses, cursor * POSE_LENGTH)) return -1;
        transformRevisions[cursor] = component.transformRevision;
      }
      if (component.variablesRevision !== revisions[cursor] || revealed && component.classId === "2DRichTextComponent") {
        const read = properties[cursor];
        if (!read || !sameLayoutProperties(component, read, text)) return -1;
        revisions[cursor] = component.variablesRevision;
      }
      cursor++;
    }
    // Its owners end where the next actor's start: a component it lost would leave one over.
    const following = owners[cursor];
    return following === undefined || !(following instanceof ActorComponent) ? cursor : -1;
  }

  /**
   * Remember what the layout just read; call once its poses are applied. `source` and `virtualItems` are the inputs
   * built from `actors`: one entry per owner actor, in `owners` order, with its live components.
   */
  record(layerId: string, actors: readonly Actor[], owners: readonly Owner[],
    texturePixelSizes: TextureSizes, safeAreaInsets: Partial<OverlaySafeAreaInsets>,
    source: readonly SerializedActor[], virtualItems: Readonly<Record<string, VirtualizedItem>>, text?: SceneLayerTextInputs, canvas?: OverlayLayoutCanvas): void {
    const previous = this.layers.get(layerId);
    const poses = previous?.poses.length === owners.length * POSE_LENGTH ? previous.poses : new Float64Array(owners.length * POSE_LENGTH);
    const recorded: Recorded = previous ?? {
      actors: [], roles: [], list: actors, cursors: [], places: null, richText: false, actorRevisions: [], actorNames: [], actorParentIds: [], actorVisibility: [], actorBlocks: [], actorItems: [],
      owners, revisions: [], transformRevisions: [], parentIds: [], properties: [], poses, designs: [],
      safeArea: [], textureGuids: [], textureWidths: [], textureHeights: [], fontsRevision: undefined, revealRevision: undefined, canvas: "",
    };
    recorded.fontsRevision = text?.fontsRevision;
    recorded.revealRevision = text?.revealRevision;
    recorded.canvas = canvasKey(canvas);
    recorded.actors.length = recorded.roles.length = recorded.actorRevisions.length = actors.length;
    recorded.actorNames.length = recorded.actorParentIds.length = recorded.actorVisibility.length = recorded.actorItems.length = actors.length;
    recorded.actorBlocks.length = recorded.cursors.length = actors.length;
    recorded.list = actors;
    recorded.places = null;
    recorded.richText = false;
    recorded.properties.length = owners.length;
    let entries = 0, slot = 0;
    for (let index = 0; index < actors.length; index++) {
      const actor = actors[index]!;
      const role = actor.sceneLayerId !== layerId ? 0 : actor.destroyed ? 1 : 2;
      recorded.actors[index] = actor;
      recorded.roles[index] = role;
      recorded.actorRevisions[index] = actor.variablesRevision;
      recorded.actorItems[index] = role === 0 ? undefined : virtualItems[actor.guid];
      recorded.cursors[index] = slot;
      if (role !== 2) continue;
      const entry = source[entries++]!;
      recorded.actorNames[index] = entry.name;
      recorded.actorParentIds[index] = entry.parentId;
      recorded.actorVisibility[index] = entry.visibility ?? "visible";
      recorded.actorBlocks[index] = { layoutSlot: entry.layoutSlot, layoutContainer: entry.layoutContainer, layoutSize: entry.layoutSize, canvasSlot: entry.canvasSlot };
      // The actor's own owner slot holds no component variables.
      recorded.properties[slot++] = undefined;
      for (const component of entry.components) recorded.properties[slot++] = component.properties;
    }
    recorded.owners = owners;
    recorded.poses = poses;
    recorded.safeArea.length = 0;
    recorded.safeArea.push(safeAreaInsets.left, safeAreaInsets.right, safeAreaInsets.top, safeAreaInsets.bottom);
    recorded.revisions.length = recorded.transformRevisions.length = recorded.parentIds.length = recorded.designs.length = owners.length;
    recorded.textureGuids.length = recorded.textureWidths.length = recorded.textureHeights.length = 0;
    let exact = true;
    for (let cursor = 0; cursor < owners.length; cursor++) {
      const owner = owners[cursor]!;
      recorded.revisions[cursor] = owner.variablesRevision;
      recorded.transformRevisions[cursor] = owner.transformRevision;
      writePose(owner.transform, poses, cursor * POSE_LENGTH);
      // A Float64Array coerces; an owner whose transform is not made of numbers cannot be compared exactly.
      if (!samePose(owner.transform, poses, cursor * POSE_LENGTH)) exact = false;
      recorded.designs[cursor] = !(owner instanceof ActorComponent) && holdsLayoutDesign(owner);
      if (!(owner instanceof ActorComponent)) { recorded.parentIds[cursor] = null; continue; }
      recorded.parentIds[cursor] = owner.parentId;
      if (owner.classId === "2DRichTextComponent") recorded.richText = true;
      const guid = owner.getVariable("textureGuid");
      if (typeof guid !== "string") continue;
      const size = texturePixelSizes[guid];
      recorded.textureGuids.push(guid); recorded.textureWidths.push(size?.width); recorded.textureHeights.push(size?.height);
    }
    // What was just laid out and placed is what was recorded: only later writes count.
    this.writes?.take(layerId);
    if (exact) this.layers.set(layerId, recorded); else this.layers.delete(layerId);
  }

  remove(layerId: string): void { this.layers.delete(layerId); this.writes?.remove(layerId); }
  clear(): void { this.layers.clear(); this.writes?.clear(); }
}
