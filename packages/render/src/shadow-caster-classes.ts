import { Material } from "@babylonjs/core/Materials/material";
import { MultiMaterial } from "@babylonjs/core/Materials/multiMaterial";
import type { AbstractMesh } from "@babylonjs/core/Meshes/abstractMesh";
import { InstancedMesh } from "@babylonjs/core/Meshes/instancedMesh";
import type { Node } from "@babylonjs/core/node";
import type { Scene } from "@babylonjs/core/scene";
import { FrameSet } from "@haptic/core";
import { journalFollows, openRenderChangeReader, RenderChange, type RenderChangeReader } from "./render-change-journal";
import { castsNoShadowDepth, drawsNoShadow } from "./shadow-mesh-policy";

/** Each classification asks one caster in this many again, whatever the journal says. */
const CHECK_STRIDE = 32;

/** What an answer follows, and what a world box does. */
const ANSWERS = RenderChange.Visibility | RenderChange.Material | RenderChange.Geometry | RenderChange.Dispatch | RenderChange.Ready;
const BOXES = RenderChange.Transform | RenderChange.Bounds | RenderChange.Geometry;

/** The casters that draw one source's instances and answer as one: asked once, for whichever member. */
interface Batch {
  readonly source: AbstractMesh;
  readonly members: Set<AbstractMesh>;
}

/** Where a caster is kept: a mesh without geometry (null), a batch, or among those asked every time. */
type Place = Batch | "asked" | null;

/**
 * Which of a Scene's casters may draw into a shadow map (`castsNoShadowDepth`), asked before every caster walk. The answer
 * follows geometry, levels of detail and each part's blending, and a Material's blending has no write point, so it is
 * polled; but ten thousand casters are a handful of Materials. So a caster is asked every time only where its answer is
 * its own. An instance fully visible and without vertex alpha answers as its source's others do, once for the batch; a
 * mesh without geometry (the root over every pooled visual) draws nothing until the Scene's render change journal names
 * it. Each classification also asks a rotating share of all of them (`misses`, which must stay 0).
 */
export class ShadowCasterClasses {
  private readonly scene: Scene;
  private reader: RenderChangeReader | null = null;
  private readonly places = new Map<AbstractMesh, Place>();
  private readonly asked = new Set<AbstractMesh>();
  private readonly batches = new Map<AbstractMesh, Batch>();
  /** Casters to place at the next classification: new ones, and those the journal named. */
  private readonly unplaced = new FrameSet<AbstractMesh>();
  private blended: boolean | null = null;
  private checking: IterableIterator<AbstractMesh> | null = null;
  /** Answers the rotating check found changed with nothing having named them. */
  misses = 0;

  /** Told of each caster whose world box the journal says may have changed. */
  private readonly moved: (mesh: AbstractMesh) => void;

  constructor(scene: Scene, moved: (mesh: AbstractMesh) => void) {
    this.scene = scene;
    this.moved = moved;
  }

  add(mesh: AbstractMesh): void {
    this.unplaced.add(mesh);
  }

  remove(mesh: AbstractMesh): void {
    this.unplaced.delete(mesh);
    this.leave(mesh);
    this.places.delete(mesh);
  }

  /** Stops reading the journal while nothing classifies (an unread one keeps its entries); the next call asks everyone. */
  pause(): void {
    if (!this.reader) return;
    this.reader.dispose();
    this.reader = null;
    this.blended = null;
  }

  /** Gives `answer` each caster whose answer may have changed since the last call, with whether it draws no depth. */
  classify(blendedDraws: boolean, answer: (mesh: AbstractMesh, noDepth: boolean) => void): void {
    this.reader ??= openRenderChangeReader(this.scene, ANSWERS | BOXES);
    const heard = this.reader.drain(this.named);
    if (!heard || this.blended !== blendedDraws) {
      this.blended = blendedDraws;
      for (const mesh of this.places.keys()) {
        this.unplaced.add(mesh);
        this.moved(mesh);
      }
    }
    if (this.unplaced.size) {
      for (const mesh of this.unplaced) {
        this.leave(mesh);
        this.places.set(mesh, this.place(mesh));
        answer(mesh, castsNoShadowDepth(mesh, blendedDraws));
      }
      this.unplaced.clear();
    }
    this.answer = answer;
    this.asked.forEach(this.askOne);
    this.batches.forEach(this.askBatch);
    this.answer = null;
    this.check(blendedDraws, answer);
  }

  /** What the `classify` under way tells; its visitors are kept, since it asks every caster in every frame. */
  private answer: ((mesh: AbstractMesh, noDepth: boolean) => void) | null = null;
  private readonly askOne = (mesh: AbstractMesh): void => this.answer!(mesh, castsNoShadowDepth(mesh, this.blended!));
  private readonly askBatch = ({ source, members }: Batch): void => {
    if (!answersAlike(source)) {
      members.forEach(this.askOne);
      return;
    }
    const first = members.values().next().value!;
    const noDepth = castsNoShadowDepth(first, this.blended!);
    // The others follow only a change: `answer` tells for the first.
    if (this.answers.get(source) === noDepth) return;
    this.answers.set(source, noDepth);
    for (const mesh of members) this.answer!(mesh, noDepth);
  };

  dispose(): void {
    this.reader?.dispose();
    this.reader = null;
    this.places.clear();
    this.asked.clear();
    this.batches.clear();
    this.unplaced.clear();
    this.checking = null;
  }

  /** Per source whose batch answers alike, the answer every member was last given. */
  private readonly answers = new WeakMap<AbstractMesh, boolean>();

  private readonly named = (node: Node, kinds: number): void => {
    const mesh = node as AbstractMesh;
    if (kinds & BOXES) this.moved(mesh);
    if (kinds & ANSWERS && this.places.has(mesh)) this.unplaced.add(mesh);
  };

  private place(mesh: AbstractMesh): Place {
    if (drawsNoShadow(mesh) && journalFollows(mesh)) return null;
    if (!(mesh instanceof InstancedMesh) || mesh.visibility < 1 || mesh.hasVertexAlpha || !mesh.subMeshes?.length ||
      !journalFollows(mesh) || !journalFollows(mesh.sourceMesh)) {
      this.asked.add(mesh);
      return "asked";
    }
    const source = mesh.sourceMesh;
    let batch = this.batches.get(source);
    if (!batch) this.batches.set(source, (batch = { source, members: new Set() }));
    batch.members.add(mesh);
    // It has its own answer; the batch's next one goes to every member.
    this.answers.delete(source);
    return batch;
  }

  private leave(mesh: AbstractMesh): void {
    const place = this.places.get(mesh);
    if (!place) return;
    if (place === "asked") this.asked.delete(mesh);
    else if (place.members.delete(mesh) && place.members.size === 0) this.batches.delete(place.source);
  }

  private check(blendedDraws: boolean, answer: (mesh: AbstractMesh, noDepth: boolean) => void): void {
    for (let left = Math.ceil(this.places.size / CHECK_STRIDE); left > 0; left--) {
      const next = (this.checking ??= this.places.keys()).next();
      if (next.done) {
        this.checking = null;
        return;
      }
      const mesh = next.value, place = this.places.get(mesh);
      if (place === "asked" || place === undefined) continue;
      const kept = place ? this.answers.get(place.source) : true;
      if (kept === undefined) continue;
      const noDepth = castsNoShadowDepth(mesh, blendedDraws);
      if (noDepth === kept) continue;
      this.misses += 1;
      this.unplaced.add(mesh);
      answer(mesh, noDepth);
    }
  }
}

/** Whether `castsNoShadowDepth` asks nothing of an instance of `source` that sets it apart from its others. */
function answersAlike(source: AbstractMesh): boolean {
  const scene = source.getScene(), material = source.material ?? (scene._hasDefaultMaterial ? scene.defaultMaterial : null);
  return !material || !(material instanceof MultiMaterial) &&
    material.needAlphaBlendingForMesh === Material.prototype.needAlphaBlendingForMesh;
}
