import type { MaterialInstanceOverrides, SerializedScene } from "@haptic/core";
import { sameSnapshot } from "../changed-paths";
import type { EditCommand } from "../command";
import { snapshotBytes } from "../snapshot-bytes";
import { mergeComponentLinkage, withComponentLinkage, type ComponentLinkageChange } from "./scene";
import { ACTOR_EDIT_RUN, replaceActor, replaceComponent } from "./scene-actor";

export class SetActorSuppressedComponentsCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorSuppressedComponents";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly actorId: string;
  readonly from: readonly string[] | undefined;
  readonly to: readonly string[] | undefined;
  constructor(actorId: string, from: readonly string[] | undefined, to: readonly string[] | undefined) {
    this.actorId = actorId; this.from = from; this.to = to;
  }
  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => {
      const next = { ...actor };
      if (this.to === undefined) delete next.suppressedComponentSourceIds;
      else next.suppressedComponentSourceIds = [...this.to];
      return next;
    });
  }
  invert(): SetActorSuppressedComponentsCommand {
    return new SetActorSuppressedComponentsCommand(this.actorId, this.to, this.from);
  }
}

export class SetComponentMaterialInstanceCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setComponentMaterialInstance";
  readonly mergeKey: string;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: MaterialInstanceOverrides | undefined;
  readonly to: MaterialInstanceOverrides | undefined;
  readonly linkage?: ComponentLinkageChange;
  constructor(actorId: string, componentId: string,
    from: MaterialInstanceOverrides | undefined, to: MaterialInstanceOverrides | undefined, linkage?: ComponentLinkageChange) {
    this.actorId = actorId; this.componentId = componentId; this.from = from; this.to = to; this.linkage = linkage;
    this.mergeKey = `materialInstance:${actorId}:${componentId}`;
  }
  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceComponent(doc, this.actorId, this.componentId, (component) => {
      const next = { ...component };
      if (this.to === undefined) delete next.materialInstance;
      else next.materialInstance = structuredClone(this.to);
      return withComponentLinkage(next, this.linkage?.to);
    });
  }
  invert(): SetComponentMaterialInstanceCommand {
    return new SetComponentMaterialInstanceCommand(this.actorId, this.componentId, this.to, this.from,
      this.linkage ? { from: this.linkage.to, to: this.linkage.from } : undefined);
  }
  coalesce(next: EditCommand<SerializedScene>): SetComponentMaterialInstanceCommand | undefined {
    if (!(next instanceof SetComponentMaterialInstanceCommand) || next.mergeKey !== this.mergeKey) return undefined;
    return new SetComponentMaterialInstanceCommand(this.actorId, this.componentId, this.from, next.to,
      mergeComponentLinkage(this.linkage, next.linkage));
  }
  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to) && sameSnapshot(this.linkage?.from, this.linkage?.to);
  }
}

export function createSetActorSuppressedComponentsCommandFromJson(payload: Record<string, unknown>): SetActorSuppressedComponentsCommand {
  return new SetActorSuppressedComponentsCommand(String(payload.actorId), payload.from as string[] | undefined, payload.to as string[] | undefined);
}

export function createSetComponentMaterialInstanceCommandFromJson(payload: Record<string, unknown>): SetComponentMaterialInstanceCommand {
  return new SetComponentMaterialInstanceCommand(String(payload.actorId), String(payload.componentId),
    payload.from as MaterialInstanceOverrides | undefined, payload.to as MaterialInstanceOverrides | undefined,
    payload.linkage as ComponentLinkageChange | undefined);
}
