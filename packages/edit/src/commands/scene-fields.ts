import type { SerializedActor, SerializedGraph, SerializedScene, SerializedTransform } from "@haptic/core";
import { sameSnapshot } from "../changed-paths";
import type { EditCommand } from "../command";
import { snapshotBytes } from "../snapshot-bytes";
import { ACTOR_EDIT_RUN, replaceActor, replaceComponent } from "./scene-actor";

// Deltas for scene fields the original command set did not cover, so
// `diffSceneCommands` can represent every authored field.

/** Per-instance actor variable overrides, including SceneLayer switcher entries. */
export class SetActorPropertiesCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorProperties";
  readonly mergeKey: string;
  #fromBytes?: number;
  #toBytes?: number;
  /**
   * Retained snapshot cost. Each side is measured on first read and memoised,
   * and inverting or coalescing carries the measured sides.
   */
  get byteSize(): number {
    this.#fromBytes ??= this.from === undefined ? 0 : snapshotBytes(this.from);
    this.#toBytes ??= this.to === undefined ? 0 : snapshotBytes(this.to);
    return this.#fromBytes + this.#toBytes;
  }
  readonly actorId: string;
  readonly from: Record<string, unknown> | undefined;
  readonly to: Record<string, unknown> | undefined;

  constructor(actorId: string, from: Record<string, unknown> | undefined, to: Record<string, unknown> | undefined) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
    this.mergeKey = `actorProperties:${actorId}`;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => {
      const next = { ...actor };
      if (this.to === undefined) delete next.properties;
      else next.properties = structuredClone(this.to);
      return next;
    });
  }

  invert(): SetActorPropertiesCommand {
    const inverse = new SetActorPropertiesCommand(this.actorId, this.to, this.from);
    inverse.#fromBytes = this.#toBytes;
    inverse.#toBytes = this.#fromBytes;
    return inverse;
  }

  /** A gesture keeps only its first `from` and its latest `to`. */
  coalesce(next: EditCommand<SerializedScene>): SetActorPropertiesCommand | undefined {
    if (!(next instanceof SetActorPropertiesCommand) || next.actorId !== this.actorId) return undefined;
    const merged = new SetActorPropertiesCommand(this.actorId, this.from, next.to);
    merged.#fromBytes = this.#fromBytes;
    merged.#toBytes = next.#toBytes;
    return merged;
  }
}

/** The actor fields no other command writes: `SetActorFieldCommand` replaces them whole. */
export type ActorField = Exclude<keyof SerializedActor,
  | "id" | "name" | "classId" | "parentId" | "folderId" | "transform" | "visible" | "locked" | "components" | "properties"
  | "suppressedComponentSourceIds">;

/** Sets one optional actor field (Class variable values, Scene Layer layout) whole; `undefined` removes it. */
export class SetActorFieldCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorField";
  readonly mergeKey: string;
  #fromBytes?: number;
  #toBytes?: number;
  /**
   * Retained snapshot cost. Each side is measured on first read and memoised,
   * and inverting or coalescing carries the measured sides.
   */
  get byteSize(): number {
    this.#fromBytes ??= this.from === undefined ? 0 : snapshotBytes(this.from);
    this.#toBytes ??= this.to === undefined ? 0 : snapshotBytes(this.to);
    return this.#fromBytes + this.#toBytes;
  }
  readonly actorId: string;
  readonly field: ActorField;
  readonly from: SerializedActor[ActorField];
  readonly to: SerializedActor[ActorField];

  constructor(actorId: string, field: ActorField, from: SerializedActor[ActorField], to: SerializedActor[ActorField]) {
    this.actorId = actorId;
    this.field = field;
    this.from = from;
    this.to = to;
    this.mergeKey = `actorField:${actorId}:${field}`;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => {
      if (this.to !== undefined) return { ...actor, [this.field]: structuredClone(this.to) };
      const next = { ...actor };
      delete next[this.field];
      return next;
    });
  }

  invert(): SetActorFieldCommand {
    const inverse = new SetActorFieldCommand(this.actorId, this.field, this.to, this.from);
    inverse.#fromBytes = this.#toBytes;
    inverse.#toBytes = this.#fromBytes;
    return inverse;
  }

  /** A gesture keeps only its first `from` and its latest `to`. */
  coalesce(next: EditCommand<SerializedScene>): SetActorFieldCommand | undefined {
    if (!(next instanceof SetActorFieldCommand) || next.mergeKey !== this.mergeKey) return undefined;
    const merged = new SetActorFieldCommand(this.actorId, this.field, this.from, next.to);
    merged.#fromBytes = this.#fromBytes;
    merged.#toBytes = next.#toBytes;
    return merged;
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to);
  }
}

/** Retargets an actor instance to another Class while keeping its id. */
export class SetActorClassCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorClass";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly actorId: string;
  readonly from: string;
  readonly to: string;

  constructor(actorId: string, from: string, to: string) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({ ...actor, classId: this.to }));
  }

  invert(): SetActorClassCommand {
    return new SetActorClassCommand(this.actorId, this.to, this.from);
  }
}

/** Changes a component's class in place, as prefab sync does for a retyped Class row. */
export class SetComponentClassCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setComponentClass";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: string;
  readonly to: string;

  constructor(actorId: string, componentId: string, from: string, to: string) {
    this.actorId = actorId;
    this.componentId = componentId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceComponent(doc, this.actorId, this.componentId, (component) => ({ ...component, classId: this.to }));
  }

  invert(): SetComponentClassCommand {
    return new SetComponentClassCommand(this.actorId, this.componentId, this.to, this.from);
  }
}

/** Sets or clears a component's editor display name. */
export class SetComponentNameCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setComponentName";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: string | undefined;
  readonly to: string | undefined;

  constructor(actorId: string, componentId: string, from: string | undefined, to: string | undefined) {
    this.actorId = actorId;
    this.componentId = componentId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceComponent(doc, this.actorId, this.componentId, (component) => {
      const next = { ...component };
      if (this.to === undefined) delete next.name;
      else next.name = this.to;
      return next;
    });
  }

  invert(): SetComponentNameCommand {
    return new SetComponentNameCommand(this.actorId, this.componentId, this.to, this.from);
  }
}

/**
 * Adds or removes a component's local transform. `SetComponentTransformCommand`
 * edits one that exists on both sides. A 2D anchor never gains a transform.
 */
export class SetComponentTransformPresenceCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setComponentTransformPresence";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: SerializedTransform | undefined;
  readonly to: SerializedTransform | undefined;

  constructor(
    actorId: string,
    componentId: string,
    from: SerializedTransform | undefined,
    to: SerializedTransform | undefined,
  ) {
    this.actorId = actorId;
    this.componentId = componentId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceComponent(doc, this.actorId, this.componentId, (component) => {
      const next = { ...component };
      if (this.to === undefined) delete next.transform;
      else next.transform = structuredClone(this.to);
      return next;
    });
  }

  invert(): SetComponentTransformPresenceCommand {
    return new SetComponentTransformPresenceCommand(this.actorId, this.componentId, this.to, this.from);
  }
}

/** Outliner folder order; `to` is the index after the folder leaves `from`. */
export class ReorderFolderCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.reorderFolder";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ folderId: this.folderId, from: this.from, to: this.to }));
  }
  readonly folderId: string;
  readonly from: number;
  readonly to: number;

  constructor(folderId: string, from: number, to: number) {
    this.folderId = folderId;
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedScene): SerializedScene {
    const index = doc.folders.findIndex((folder) => folder.id === this.folderId);
    // Only the row recorded at `from` moves, as in ReorderActorCommand.
    if (index !== this.from) return doc;
    const folders = [...doc.folders];
    const [moved] = folders.splice(index, 1);
    folders.splice(Math.max(0, Math.min(this.to, folders.length)), 0, moved!);
    return { ...doc, folders };
  }

  invert(): ReorderFolderCommand {
    return new ReorderFolderCommand(this.folderId, this.to, this.from);
  }
}

/** Editor-only SceneLayer tab flag; `undefined` removes the key. */
export class SetSceneOverlayEditorCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setOverlayEditor";
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly from: boolean | undefined;
  readonly to: boolean | undefined;

  constructor(from: boolean | undefined, to: boolean | undefined) {
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedScene): SerializedScene {
    const next = { ...doc };
    if (this.to === undefined) delete next.overlayEditor;
    else next.overlayEditor = this.to;
    return next;
  }

  invert(): SetSceneOverlayEditorCommand {
    return new SetSceneOverlayEditorCommand(this.to, this.from);
  }
}

/**
 * The Scene's or Scene Layer's embedded script graph. `mergeKey` folds one
 * continuous graph gesture (a node drag, a pin scrub) into one Undo step.
 */
export class SetSceneScriptCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setScript";
  readonly mergeKey: string | undefined;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }
  readonly from: SerializedGraph | undefined;
  readonly to: SerializedGraph | undefined;

  constructor(from: SerializedGraph | undefined, to: SerializedGraph | undefined, mergeKey?: string) {
    this.from = from;
    this.to = to;
    this.mergeKey = mergeKey;
  }

  apply(doc: SerializedScene): SerializedScene {
    const next = { ...doc };
    if (this.to === undefined) delete next.script;
    else next.script = this.to;
    return next;
  }

  invert(): SetSceneScriptCommand {
    const inverse = new SetSceneScriptCommand(this.to, this.from, this.mergeKey);
    inverse.#byteSize = this.#byteSize;
    return inverse;
  }
}

const optionalRecord = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function createSetActorPropertiesCommandFromJson(payload: Record<string, unknown>): SetActorPropertiesCommand {
  return new SetActorPropertiesCommand(String(payload.actorId), optionalRecord(payload.from), optionalRecord(payload.to));
}

export function createSetActorFieldCommandFromJson(payload: Record<string, unknown>): SetActorFieldCommand {
  return new SetActorFieldCommand(String(payload.actorId), String(payload.field) as ActorField,
    payload.from as SerializedActor[ActorField], payload.to as SerializedActor[ActorField]);
}

export function createSetActorClassCommandFromJson(payload: Record<string, unknown>): SetActorClassCommand {
  return new SetActorClassCommand(String(payload.actorId), String(payload.from), String(payload.to));
}

export function createSetComponentClassCommandFromJson(payload: Record<string, unknown>): SetComponentClassCommand {
  return new SetComponentClassCommand(String(payload.actorId), String(payload.componentId), String(payload.from), String(payload.to));
}

export function createSetComponentNameCommandFromJson(payload: Record<string, unknown>): SetComponentNameCommand {
  return new SetComponentNameCommand(String(payload.actorId), String(payload.componentId),
    typeof payload.from === "string" ? payload.from : undefined, typeof payload.to === "string" ? payload.to : undefined);
}

export function createSetComponentTransformPresenceCommandFromJson(
  payload: Record<string, unknown>,
): SetComponentTransformPresenceCommand {
  return new SetComponentTransformPresenceCommand(String(payload.actorId), String(payload.componentId),
    payload.from as SerializedTransform | undefined, payload.to as SerializedTransform | undefined);
}

export function createReorderFolderCommandFromJson(payload: Record<string, unknown>): ReorderFolderCommand {
  return new ReorderFolderCommand(String(payload.folderId), Number(payload.from), Number(payload.to));
}

export function createSetSceneOverlayEditorCommandFromJson(payload: Record<string, unknown>): SetSceneOverlayEditorCommand {
  const flag = (value: unknown) => typeof value === "boolean" ? value : undefined;
  return new SetSceneOverlayEditorCommand(flag(payload.from), flag(payload.to));
}

export function createSetSceneScriptCommandFromJson(payload: Record<string, unknown>): SetSceneScriptCommand {
  const graph = (value: unknown) => optionalRecord(value) as SerializedGraph | undefined;
  return new SetSceneScriptCommand(
    graph(payload.from),
    graph(payload.to),
    typeof payload.mergeKey === "string" ? payload.mergeKey : undefined,
  );
}
