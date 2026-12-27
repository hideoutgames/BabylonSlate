import { variableOverrideMemberId } from "@haptic/core";
import type {
  SceneSettings,
  SerializedActor,
  SerializedComponent,
  SerializedOutlinerFolder,
  SerializedScene,
  SerializedTransform,
  ViewportMode,
} from "@haptic/core";
import type { CommandRun, EditCommand } from "../command";
import type { ReplaceSceneCommand } from "./replace-scene";
import type { SetActorSuppressedComponentsCommand, SetComponentMaterialInstanceCommand } from "./scene-instance";
import type {
  ReorderFolderCommand,
  SetActorClassCommand,
  SetActorFieldCommand,
  SetActorPropertiesCommand,
  SetComponentClassCommand,
  SetComponentNameCommand,
  SetComponentTransformPresenceCommand,
  SetSceneOverlayEditorCommand,
  SetSceneScriptCommand,
} from "./scene-fields";
import {
  AddTimelineClipCommand,
  RemoveTimelineClipCommand,
  ReorderTimelineClipCommand,
  SetTimelineClipCommand,
} from "./scene-timeline";
import { sameSnapshot } from "../changed-paths";
import { retainedFieldBytes, snapshotBytes } from "../snapshot-bytes";
import { ACTOR_EDIT_RUN, replaceActor, replaceComponent } from "./scene-actor";

/** `undefined` clears the key, as saving to JSON would. */
function withProperty(
  properties: Record<string, unknown>,
  key: string,
  value: unknown,
): Record<string, unknown> {
  const next = { ...properties, [key]: value };
  if (value === undefined) delete next[key];
  return next;
}

/**
 * `component` with one field set: `var:<member id>` (`variableOverrideKey`, as
 * in `overrideKeys`) is its value of a Class variable, any other a property.
 */
function withComponentValue(component: SerializedComponent, field: string, value: unknown): SerializedComponent {
  const memberId = variableOverrideMemberId(field);
  if (memberId === null) return { ...component, properties: withProperty(component.properties, field, value) };
  const variables = withProperty(component.variables ?? {}, memberId, value);
  const next: SerializedComponent = { ...component, variables };
  // Documents omit the record when it holds none.
  if (Object.keys(variables).length === 0) delete next.variables;
  return next;
}

export class AddActorCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.addActor";
  readonly actor: SerializedActor;
  readonly index: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.actor));
  }

  constructor(actor: SerializedActor, index = -1) {
    this.actor = actor;
    this.index = index;
  }

  get run() {
    return ADD_ACTORS_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    if (doc.actors.some((actor) => actor.id === this.actor.id)) {
      return doc;
    }
    // A copy, so an in-place write to the added actor cannot reach the snapshot.
    const actor = structuredClone(this.actor);
    const actors = [...doc.actors];
    if (this.index >= 0 && this.index <= actors.length) {
      actors.splice(this.index, 0, actor);
    } else {
      actors.push(actor);
    }
    return { ...doc, actors };
  }

  invert(): RemoveActorCommand {
    return new RemoveActorCommand(this.actor, this.index);
  }
}

/**
 * Several added actors in one pass, each where adding them one by one puts it:
 * at its index among the actors before it, or last.
 */
const ADD_ACTORS_RUN: CommandRun<SerializedScene> = {
  apply(doc, commands) {
    const ids = new Set(doc.actors.map((actor) => actor.id));
    let rest: readonly SerializedActor[] = doc.actors;
    let taken = 0;
    let actors: SerializedActor[] = [];
    const takeUpTo = (length: number) => {
      const count = Math.min(rest.length - taken, length - actors.length);
      for (let index = 0; index < count; index++) actors.push(rest[taken++]!);
    };
    let added = false;
    for (const command of commands as readonly AddActorCommand[]) {
      if (ids.has(command.actor.id)) continue;
      ids.add(command.actor.id);
      added = true;
      // Usually the indexes rise and the list is copied once; one that goes back starts over on the list so far.
      if (command.index >= 0 && command.index < actors.length) {
        takeUpTo(Infinity);
        rest = actors;
        actors = [];
        taken = 0;
      }
      const length = actors.length + rest.length - taken;
      takeUpTo(command.index >= 0 && command.index <= length ? command.index : Infinity);
      // A copy, as in `AddActorCommand.apply`.
      actors.push(structuredClone(command.actor));
    }
    if (!added) return doc;
    takeUpTo(Infinity);
    return { ...doc, actors };
  },
};

const REMOVE_ACTORS_RUN: CommandRun<SerializedScene> = {
  apply(doc, commands) {
    const ids = new Set((commands as readonly RemoveActorCommand[]).map((command) => command.actor.id));
    return { ...doc, actors: doc.actors.filter((actor) => !ids.has(actor.id)) };
  },
};

/**
 * Removing an actor keeps a snapshot of that actor so the inverse can restore
 * it; `byteSize` reports that capture to the stack's byte budget (engineplan §7.3).
 * Callers that delete a hierarchy must emit one RemoveActorCommand per actor
 * (or remove leaves first) so children are not left with dangling parentIds.
 */
export class RemoveActorCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.removeActor";
  readonly actor: SerializedActor;
  readonly index: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.actor));
  }

  constructor(actor: SerializedActor, index = -1) {
    this.actor = actor;
    this.index = index;
  }

  get run() {
    return REMOVE_ACTORS_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return {
      ...doc,
      actors: doc.actors.filter((actor) => actor.id !== this.actor.id),
    };
  }

  invert(): AddActorCommand {
    return new AddActorCommand(this.actor, this.index);
  }
}

export class SetActorTransformCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorTransform";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly mergeKey: string;
  readonly actorId: string;
  readonly from: SerializedTransform;
  readonly to: SerializedTransform;

  constructor(
    actorId: string,
    from: SerializedTransform,
    to: SerializedTransform,
  ) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
    this.mergeKey = `transform:${actorId}`;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({
      ...actor,
      transform: {
        position: [...this.to.position],
        rotation: [...this.to.rotation],
        scale: [...this.to.scale],
      },
    }));
  }

  invert(): SetActorTransformCommand {
    return new SetActorTransformCommand(this.actorId, this.to, this.from);
  }

  coalesce(next: EditCommand<SerializedScene>): SetActorTransformCommand | undefined {
    if (!(next instanceof SetActorTransformCommand) || next.actorId !== this.actorId) return undefined;
    return new SetActorTransformCommand(this.actorId, this.from, next.to);
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to);
  }
}

export interface ActorTransformEntry {
  actorId: string;
  from: SerializedTransform;
  to: SerializedTransform;
}

/** One undo step for a multi-select gizmo drag. */
export class SetActorsTransformsCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorsTransforms";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly mergeKey: string;
  readonly entries: ActorTransformEntry[];

  constructor(entries: ActorTransformEntry[]) {
    this.entries = entries.map((entry) => ({
      actorId: entry.actorId,
      from: {
        position: [...entry.from.position],
        rotation: [...entry.from.rotation],
        scale: [...entry.from.scale],
      },
      to: {
        position: [...entry.to.position],
        rotation: [...entry.to.rotation],
        scale: [...entry.to.scale],
      },
    }));
    const ids = [...new Set(this.entries.map((entry) => entry.actorId))].sort();
    this.mergeKey = `transforms:${ids.join(",")}`;
  }

  apply(doc: SerializedScene): SerializedScene {
    // One pass over the actors; a later entry for the same actor wins.
    const targets = new Map(this.entries.map((entry) => [entry.actorId, entry.to]));
    let changed = false;
    const actors = doc.actors.map((actor): SerializedActor => {
      const to = targets.get(actor.id);
      if (!to) return actor;
      changed = true;
      return {
        ...actor,
        transform: {
          position: [...to.position],
          rotation: [...to.rotation],
          scale: [...to.scale],
        },
      };
    });
    return changed ? { ...doc, actors } : doc;
  }

  invert(): SetActorsTransformsCommand {
    return new SetActorsTransformsCommand(
      this.entries.map((entry) => ({
        actorId: entry.actorId,
        from: entry.to,
        to: entry.from,
      })),
    );
  }

  coalesce(next: EditCommand<SerializedScene>): SetActorsTransformsCommand | undefined {
    if (
      !(next instanceof SetActorsTransformsCommand) ||
      next.mergeKey !== this.mergeKey ||
      next.entries.length !== this.entries.length
    ) {
      return undefined;
    }
    const fromByActor = new Map<string, SerializedTransform>();
    for (const entry of this.entries) {
      if (!fromByActor.has(entry.actorId)) fromByActor.set(entry.actorId, entry.from);
    }
    const merged: ActorTransformEntry[] = [];
    for (const entry of next.entries) {
      const from = fromByActor.get(entry.actorId);
      if (!from) return undefined;
      merged.push({ actorId: entry.actorId, from, to: entry.to });
    }
    return new SetActorsTransformsCommand(merged);
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return this.entries.every((entry) => sameSnapshot(entry.from, entry.to));
  }
}

export class RenameActorCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.renameActor";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly mergeKey: string;
  readonly actorId: string;
  readonly from: string;
  readonly to: string;

  constructor(actorId: string, from: string, to: string) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
    this.mergeKey = `rename:${actorId}`;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({
      ...actor,
      name: this.to,
    }));
  }

  invert(): RenameActorCommand {
    return new RenameActorCommand(this.actorId, this.to, this.from);
  }

  coalesce(next: EditCommand<SerializedScene>): RenameActorCommand | undefined {
    if (!(next instanceof RenameActorCommand) || next.actorId !== this.actorId) return undefined;
    return new RenameActorCommand(this.actorId, this.from, next.to);
  }
}

export class ReparentActorCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.reparentActor";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly from: string | null;
  readonly to: string | null;

  constructor(actorId: string, from: string | null, to: string | null) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({
      ...actor,
      parentId: this.to,
    }));
  }

  invert(): ReparentActorCommand {
    return new ReparentActorCommand(this.actorId, this.to, this.from);
  }
}

export class ReorderActorCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.reorderActor";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly from: number;
  readonly to: number;

  constructor(actorId: string, from: number, to: number) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedScene): SerializedScene {
    const index = doc.actors.findIndex((actor) => actor.id === this.actorId);
    // A row no longer at `from` was moved by an edit this one does not know
    // about (a journal replayed over saved content), so it is left in place.
    if (index !== this.from) return doc;
    const actors = [...doc.actors];
    const [moved] = actors.splice(index, 1);
    if (!moved) return doc;
    const target = Math.max(0, Math.min(this.to, actors.length));
    actors.splice(target, 0, moved);
    return { ...doc, actors };
  }

  invert(): ReorderActorCommand {
    return new ReorderActorCommand(this.actorId, this.to, this.from);
  }
}

export interface ActorFlags {
  visible: boolean;
  locked: boolean;
}

export class SetActorFlagsCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorFlags";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly from: ActorFlags;
  readonly to: ActorFlags;

  constructor(actorId: string, from: ActorFlags, to: ActorFlags) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({
      ...actor,
      visible: this.to.visible,
      locked: this.to.locked,
    }));
  }

  invert(): SetActorFlagsCommand {
    return new SetActorFlagsCommand(this.actorId, this.to, this.from);
  }
}

export class AddComponentCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.addComponent";
  readonly actorId: string;
  readonly component: SerializedComponent;
  readonly index: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.component));
  }

  constructor(
    actorId: string,
    component: SerializedComponent,
    index = -1,
  ) {
    this.actorId = actorId;
    this.component = component;
    this.index = index;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    const target = doc.actors.find((actor) => actor.id === this.actorId);
    // Unchanged, so Undo history records no inverse that would delete the existing row.
    if (!target || target.components.some((entry) => entry.id === this.component.id)) {
      return doc;
    }
    // A copy, so an in-place write to the added component cannot reach the snapshot.
    const component = structuredClone(this.component);
    return replaceActor(doc, this.actorId, (actor) => {
      const components = [...actor.components];
      if (this.index >= 0 && this.index <= components.length) {
        components.splice(this.index, 0, component);
      } else {
        components.push(component);
      }
      return { ...actor, components };
    });
  }

  invert(): RemoveComponentCommand {
    return new RemoveComponentCommand(this.actorId, this.component, this.index);
  }
}

export class RemoveComponentCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.removeComponent";
  readonly actorId: string;
  readonly component: SerializedComponent;
  readonly index: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.component));
  }

  constructor(actorId: string, component: SerializedComponent, index = -1) {
    this.actorId = actorId;
    this.component = component;
    this.index = index;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({
      ...actor,
      components: actor.components.filter(
        (entry) => entry.id !== this.component.id,
      ),
    }));
  }

  invert(): AddComponentCommand {
    return new AddComponentCommand(this.actorId, this.component, this.index);
  }
}

export class ReorderComponentCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.reorderComponent";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: number;
  readonly to: number;

  constructor(
    actorId: string,
    componentId: string,
    from: number,
    to: number,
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
    return replaceActor(doc, this.actorId, (actor) => {
      const index = actor.components.findIndex(
        (entry) => entry.id === this.componentId,
      );
      // Only the row recorded at `from` moves, as in ReorderActorCommand.
      if (index !== this.from) return actor;
      const components = [...actor.components];
      const [moved] = components.splice(index, 1);
      if (!moved) return actor;
      const target = Math.max(0, Math.min(this.to, components.length));
      components.splice(target, 0, moved);
      return { ...actor, components };
    });
  }

  invert(): ReorderComponentCommand {
    return new ReorderComponentCommand(
      this.actorId,
      this.componentId,
      this.to,
      this.from,
    );
  }
}

export class ReparentComponentCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.reparentComponent";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: string | null;
  readonly to: string | null;

  constructor(
    actorId: string,
    componentId: string,
    from: string | null,
    to: string | null,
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
    return replaceComponent(doc, this.actorId, this.componentId, (component) => ({
      ...component,
      parentId: this.to,
    }));
  }

  invert(): ReparentComponentCommand {
    return new ReparentComponentCommand(
      this.actorId,
      this.componentId,
      this.to,
      this.from,
    );
  }
}

export type ComponentLinkage = Pick<SerializedComponent, "sourceId" | "overrideKeys">;
export type ComponentLinkageChange = { from: ComponentLinkage; to: ComponentLinkage };

export function mergeComponentLinkage(
  earlier: ComponentLinkageChange | undefined,
  later: ComponentLinkageChange | undefined,
): ComponentLinkageChange | undefined {
  if (earlier && later) return { from: earlier.from, to: later.to };
  return earlier ?? later;
}

export function withComponentLinkage(component: SerializedComponent, linkage?: ComponentLinkage): SerializedComponent {
  if (!linkage) return component;
  const next = { ...component };
  delete next.sourceId;
  delete next.overrideKeys;
  if (linkage.sourceId !== undefined) next.sourceId = linkage.sourceId;
  if (linkage.overrideKeys !== undefined) next.overrideKeys = [...linkage.overrideKeys];
  return next;
}

/** Prefab inheritance is document state and must travel with Undo and recovery. */
export class SetComponentLinkageCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setComponentLinkage";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly componentId: string;
  readonly from: ComponentLinkage;
  readonly to: ComponentLinkage;

  constructor(
    actorId: string,
    componentId: string,
    from: ComponentLinkage,
    to: ComponentLinkage,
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
    return replaceComponent(doc, this.actorId, this.componentId, (component) =>
      withComponentLinkage(component, this.to));
  }

  invert(): SetComponentLinkageCommand {
    return new SetComponentLinkageCommand(this.actorId, this.componentId, this.to, this.from);
  }
}

/** Sets one property, or with `property` `var:<member id>` one Class variable's value. */
export class SetComponentPropertyCommand
  implements EditCommand<SerializedScene>
{
  readonly type = "scene.setComponentProperty";
  readonly mergeKey: string;
  readonly actorId: string;
  readonly componentId: string;
  readonly property: string;
  readonly from: unknown;
  readonly to: unknown;
  readonly linkage?: ComponentLinkageChange;
  #byteSize?: number;
  /**
   * Both values count toward the byte budget (landscape heights, tile data,
   * spline points); measured on first read and memoised.
   */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }

  constructor(
    actorId: string,
    componentId: string,
    property: string,
    from: unknown,
    to: unknown,
    linkage?: ComponentLinkageChange,
  ) {
    this.actorId = actorId;
    this.componentId = componentId;
    this.property = property;
    this.linkage = linkage;
    this.from = from;
    this.to = to;
    this.mergeKey = `prop:${actorId}:${componentId}:${property}`;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceComponent(doc, this.actorId, this.componentId, (component) =>
      withComponentLinkage(
        // A copy, so an in-place write to the live value cannot reach the snapshot.
        withComponentValue(component, this.property, structuredClone(this.to)),
        this.linkage?.to,
      ));
  }

  invert(): SetComponentPropertyCommand {
    const inverse = new SetComponentPropertyCommand(
      this.actorId,
      this.componentId,
      this.property,
      this.to,
      this.from,
      this.linkage ? { from: this.linkage.to, to: this.linkage.from } : undefined,
    );
    // Swapping `from` and `to` keeps the measured size.
    inverse.#byteSize = this.#byteSize;
    return inverse;
  }

  coalesce(next: EditCommand<SerializedScene>): SetComponentPropertyCommand | undefined {
    if (
      !(next instanceof SetComponentPropertyCommand) ||
      next.actorId !== this.actorId ||
      next.componentId !== this.componentId ||
      next.property !== this.property
    ) {
      return undefined;
    }
    return new SetComponentPropertyCommand(
      this.actorId,
      this.componentId,
      this.property,
      this.from,
      next.to,
      mergeComponentLinkage(this.linkage, next.linkage),
    );
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to) && sameSnapshot(this.linkage?.from, this.linkage?.to);
  }
}

export class SetComponentTransformCommand
  implements EditCommand<SerializedScene>
{
  readonly type = "scene.setComponentTransform";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly mergeKey: string;
  readonly actorId: string;
  readonly componentId: string;
  readonly from: SerializedTransform;
  readonly to: SerializedTransform;
  readonly linkage?: ComponentLinkageChange;

  constructor(
    actorId: string,
    componentId: string,
    from: SerializedTransform,
    to: SerializedTransform,
    linkage?: ComponentLinkageChange,
  ) {
    this.actorId = actorId;
    this.componentId = componentId;
    this.from = from;
    this.to = to;
    this.mergeKey = `componentTransform:${actorId}:${componentId}`;
    this.linkage = linkage;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceComponent(doc, this.actorId, this.componentId, (component) =>
      withComponentLinkage({
        ...component,
        transform: {
          position: [...this.to.position],
          rotation: [...this.to.rotation],
          scale: [...this.to.scale],
        },
      }, this.linkage?.to));
  }

  invert(): SetComponentTransformCommand {
    return new SetComponentTransformCommand(
      this.actorId,
      this.componentId,
      this.to,
      this.from,
      this.linkage ? { from: this.linkage.to, to: this.linkage.from } : undefined,
    );
  }

  coalesce(next: EditCommand<SerializedScene>): SetComponentTransformCommand | undefined {
    if (
      !(next instanceof SetComponentTransformCommand) ||
      next.actorId !== this.actorId ||
      next.componentId !== this.componentId
    ) {
      return undefined;
    }
    return new SetComponentTransformCommand(
      this.actorId,
      this.componentId,
      this.from,
      next.to,
      mergeComponentLinkage(this.linkage, next.linkage),
    );
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to) && sameSnapshot(this.linkage?.from, this.linkage?.to);
  }
}

export class SetSceneSettingCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setSceneSetting";
  readonly mergeKey: string;
  readonly key: keyof SceneSettings;
  readonly from: SceneSettings[keyof SceneSettings];
  readonly to: SceneSettings[keyof SceneSettings];
  #byteSize?: number;
  /**
   * Both values count toward the byte budget (foliage groups, the
   * post-process stack); measured on first read and memoised.
   */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes({ from: this.from, to: this.to }));
  }

  constructor(
    key: keyof SceneSettings,
    from: SceneSettings[keyof SceneSettings],
    to: SceneSettings[keyof SceneSettings],
  ) {
    this.key = key;
    this.from = from;
    this.to = to;
    this.mergeKey = `sceneSetting:${String(key)}`;
  }

  apply(doc: SerializedScene): SerializedScene {
    const settings = { ...doc.settings, [this.key]: this.to } as SceneSettings;
    if (this.to === undefined) Reflect.deleteProperty(settings, this.key);
    return {
      ...doc,
      settings,
    };
  }

  invert(): SetSceneSettingCommand {
    const inverse = new SetSceneSettingCommand(this.key, this.to, this.from);
    // Swapping `from` and `to` keeps the measured size.
    inverse.#byteSize = this.#byteSize;
    return inverse;
  }

  coalesce(next: EditCommand<SerializedScene>): SetSceneSettingCommand | undefined {
    if (!(next instanceof SetSceneSettingCommand) || next.key !== this.key) return undefined;
    return new SetSceneSettingCommand(this.key, this.from, next.to);
  }

  /** The gesture ended where it began. */
  unchanged(): boolean {
    return sameSnapshot(this.from, this.to);
  }
}

export class SetViewportModeCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setViewportMode";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly from: ViewportMode;
  readonly to: ViewportMode;

  constructor(from: ViewportMode, to: ViewportMode) {
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedScene): SerializedScene {
    return { ...doc, viewportMode: this.to };
  }

  invert(): SetViewportModeCommand {
    return new SetViewportModeCommand(this.to, this.from);
  }
}

export class AddFolderCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.addFolder";
  readonly folder: SerializedOutlinerFolder;
  readonly index: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.folder));
  }

  constructor(folder: SerializedOutlinerFolder, index = -1) {
    this.folder = folder;
    this.index = index;
  }

  apply(doc: SerializedScene): SerializedScene {
    if (doc.folders.some((folder) => folder.id === this.folder.id)) {
      return doc;
    }
    const folders = [...doc.folders];
    if (this.index >= 0 && this.index <= folders.length) {
      folders.splice(this.index, 0, this.folder);
    } else {
      folders.push(this.folder);
    }
    return { ...doc, folders };
  }

  invert(): RemoveFolderCommand {
    return new RemoveFolderCommand(this.folder, this.index);
  }
}

/**
 * Removes the folder row only. Callers promote its contents in the same edit so
 * a folder delete never destroys actors.
 */
export class RemoveFolderCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.removeFolder";
  readonly folder: SerializedOutlinerFolder;
  readonly index: number;
  #byteSize?: number;
  /** Retained snapshot cost, measured on first read and memoised. */
  get byteSize(): number {
    return (this.#byteSize ??= snapshotBytes(this.folder));
  }

  constructor(folder: SerializedOutlinerFolder, index = -1) {
    this.folder = folder;
    this.index = index;
  }

  apply(doc: SerializedScene): SerializedScene {
    return {
      ...doc,
      folders: doc.folders.filter((folder) => folder.id !== this.folder.id),
    };
  }

  invert(): AddFolderCommand {
    return new AddFolderCommand(this.folder, this.index);
  }
}

export class RenameFolderCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.renameFolder";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly mergeKey: string;
  readonly folderId: string;
  readonly from: string;
  readonly to: string;

  constructor(folderId: string, from: string, to: string) {
    this.folderId = folderId;
    this.from = from;
    this.to = to;
    this.mergeKey = `renameFolder:${folderId}`;
  }

  apply(doc: SerializedScene): SerializedScene {
    return {
      ...doc,
      folders: doc.folders.map((folder) =>
        folder.id === this.folderId ? { ...folder, name: this.to } : folder,
      ),
    };
  }

  invert(): RenameFolderCommand {
    return new RenameFolderCommand(this.folderId, this.to, this.from);
  }
}

export class ReparentFolderCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.reparentFolder";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly folderId: string;
  readonly from: string | null;
  readonly to: string | null;

  constructor(folderId: string, from: string | null, to: string | null) {
    this.folderId = folderId;
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedScene): SerializedScene {
    return {
      ...doc,
      folders: doc.folders.map((folder) =>
        folder.id === this.folderId
          ? { ...folder, parentFolderId: this.to }
          : folder,
      ),
    };
  }

  invert(): ReparentFolderCommand {
    return new ReparentFolderCommand(this.folderId, this.to, this.from);
  }
}

export class SetActorFolderCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setActorFolder";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly actorId: string;
  readonly from: string | null;
  readonly to: string | null;

  constructor(actorId: string, from: string | null, to: string | null) {
    this.actorId = actorId;
    this.from = from;
    this.to = to;
  }

  get run() {
    return ACTOR_EDIT_RUN;
  }

  apply(doc: SerializedScene): SerializedScene {
    return replaceActor(doc, this.actorId, (actor) => ({
      ...actor,
      folderId: this.to,
    }));
  }

  invert(): SetActorFolderCommand {
    return new SetActorFolderCommand(this.actorId, this.to, this.from);
  }
}

export class SetSceneNameCommand implements EditCommand<SerializedScene> {
  readonly type = "scene.setSceneName";

  /** What it retains, its own fields (`retainedFieldBytes`). */
  get byteSize(): number {
    return retainedFieldBytes(this);
  }
  readonly from: string;
  readonly to: string;

  constructor(from: string, to: string) {
    this.from = from;
    this.to = to;
  }

  apply(doc: SerializedScene): SerializedScene {
    return { ...doc, name: this.to };
  }

  invert(): SetSceneNameCommand {
    return new SetSceneNameCommand(this.to, this.from);
  }
}

export type SceneEditCommand =
  | SetActorSuppressedComponentsCommand
  | SetComponentMaterialInstanceCommand
  | SetActorPropertiesCommand
  | SetActorFieldCommand
  | SetActorClassCommand
  | SetComponentClassCommand
  | SetComponentNameCommand
  | SetComponentTransformPresenceCommand
  | ReorderFolderCommand
  | SetSceneOverlayEditorCommand
  | SetSceneScriptCommand
  | AddTimelineClipCommand
  | RemoveTimelineClipCommand
  | SetTimelineClipCommand
  | ReorderTimelineClipCommand
  | ReplaceSceneCommand
  | AddActorCommand
  | RemoveActorCommand
  | SetActorTransformCommand
  | SetActorsTransformsCommand
  | RenameActorCommand
  | ReparentActorCommand
  | ReorderActorCommand
  | SetActorFlagsCommand
  | AddComponentCommand
  | RemoveComponentCommand
  | ReorderComponentCommand
  | ReparentComponentCommand
  | SetComponentPropertyCommand
  | SetComponentLinkageCommand
  | SetComponentTransformCommand
  | SetSceneSettingCommand
  | SetViewportModeCommand
  | SetSceneNameCommand
  | AddFolderCommand
  | RemoveFolderCommand
  | RenameFolderCommand
  | ReparentFolderCommand
  | SetActorFolderCommand;

export const SCENE_COMMAND_TYPES = [
  "scene.setActorSuppressedComponents",
  "scene.setComponentMaterialInstance",
  "scene.setActorProperties",
  "scene.setActorField",
  "scene.setActorClass",
  "scene.setComponentClass",
  "scene.setComponentName",
  "scene.setComponentTransformPresence",
  "scene.reorderFolder",
  "scene.setOverlayEditor",
  "scene.setScript",
  "scene.addTimelineClip",
  "scene.removeTimelineClip",
  "scene.setTimelineClip",
  "scene.reorderTimelineClip",
  "scene.replace",
  "scene.addActor",
  "scene.removeActor",
  "scene.setActorTransform",
  "scene.setActorsTransforms",
  "scene.renameActor",
  "scene.reparentActor",
  "scene.reorderActor",
  "scene.setActorFlags",
  "scene.addComponent",
  "scene.removeComponent",
  "scene.reorderComponent",
  "scene.reparentComponent",
  "scene.setComponentProperty",
  "scene.setComponentLinkage",
  "scene.setComponentTransform",
  "scene.setSceneSetting",
  "scene.setViewportMode",
  "scene.setSceneName",
  "scene.addFolder",
  "scene.removeFolder",
  "scene.renameFolder",
  "scene.reparentFolder",
  "scene.setActorFolder",
] as const;

export function createAddActorCommandFromJson(
  payload: Record<string, unknown>,
): AddActorCommand {
  return new AddActorCommand(
    payload.actor as SerializedActor,
    Number(payload.index ?? -1),
  );
}

export function createRemoveActorCommandFromJson(
  payload: Record<string, unknown>,
): RemoveActorCommand {
  return new RemoveActorCommand(
    payload.actor as SerializedActor,
    Number(payload.index ?? -1),
  );
}

export function createSetActorTransformCommandFromJson(
  payload: Record<string, unknown>,
): SetActorTransformCommand {
  return new SetActorTransformCommand(
    String(payload.actorId),
    payload.from as SerializedTransform,
    payload.to as SerializedTransform,
  );
}

export function createSetActorsTransformsCommandFromJson(
  payload: Record<string, unknown>,
): SetActorsTransformsCommand {
  const entries = Array.isArray(payload.entries) ? payload.entries : [];
  return new SetActorsTransformsCommand(entries as ActorTransformEntry[]);
}

export function createRenameActorCommandFromJson(
  payload: Record<string, unknown>,
): RenameActorCommand {
  return new RenameActorCommand(
    String(payload.actorId),
    String(payload.from),
    String(payload.to),
  );
}

export function createReparentActorCommandFromJson(
  payload: Record<string, unknown>,
): ReparentActorCommand {
  return new ReparentActorCommand(
    String(payload.actorId),
    (payload.from as string | null) ?? null,
    (payload.to as string | null) ?? null,
  );
}

export function createReorderActorCommandFromJson(
  payload: Record<string, unknown>,
): ReorderActorCommand {
  return new ReorderActorCommand(
    String(payload.actorId),
    Number(payload.from),
    Number(payload.to),
  );
}

export function createSetActorFlagsCommandFromJson(
  payload: Record<string, unknown>,
): SetActorFlagsCommand {
  return new SetActorFlagsCommand(
    String(payload.actorId),
    payload.from as ActorFlags,
    payload.to as ActorFlags,
  );
}

export function createAddComponentCommandFromJson(
  payload: Record<string, unknown>,
): AddComponentCommand {
  return new AddComponentCommand(
    String(payload.actorId),
    payload.component as SerializedComponent,
    Number(payload.index ?? -1),
  );
}

export function createRemoveComponentCommandFromJson(
  payload: Record<string, unknown>,
): RemoveComponentCommand {
  return new RemoveComponentCommand(
    String(payload.actorId),
    payload.component as SerializedComponent,
    Number(payload.index ?? -1),
  );
}

export function createReorderComponentCommandFromJson(
  payload: Record<string, unknown>,
): ReorderComponentCommand {
  return new ReorderComponentCommand(
    String(payload.actorId),
    String(payload.componentId),
    Number(payload.from),
    Number(payload.to),
  );
}

export function createReparentComponentCommandFromJson(
  payload: Record<string, unknown>,
): ReparentComponentCommand {
  return new ReparentComponentCommand(
    String(payload.actorId),
    String(payload.componentId),
    (payload.from as string | null) ?? null,
    (payload.to as string | null) ?? null,
  );
}

export function createSetComponentPropertyCommandFromJson(
  payload: Record<string, unknown>,
): SetComponentPropertyCommand {
  return new SetComponentPropertyCommand(
    String(payload.actorId),
    String(payload.componentId),
    String(payload.property),
    payload.from,
    payload.to,
    payload.linkage as ComponentLinkageChange | undefined,
  );
}

export function createSetComponentTransformCommandFromJson(
  payload: Record<string, unknown>,
): SetComponentTransformCommand {
  return new SetComponentTransformCommand(
    String(payload.actorId),
    String(payload.componentId),
    payload.from as SerializedTransform,
    payload.to as SerializedTransform,
    payload.linkage as ComponentLinkageChange | undefined,
  );
}

export function createSetComponentLinkageCommandFromJson(
  payload: Record<string, unknown>,
): SetComponentLinkageCommand {
  return new SetComponentLinkageCommand(
    String(payload.actorId), String(payload.componentId),
    payload.from as ComponentLinkage, payload.to as ComponentLinkage,
  );
}

export function createSetSceneSettingCommandFromJson(
  payload: Record<string, unknown>,
): SetSceneSettingCommand {
  return new SetSceneSettingCommand(
    payload.key as keyof SceneSettings,
    payload.from as SceneSettings[keyof SceneSettings],
    payload.to as SceneSettings[keyof SceneSettings],
  );
}

export function createSetViewportModeCommandFromJson(
  payload: Record<string, unknown>,
): SetViewportModeCommand {
  return new SetViewportModeCommand(
    payload.from as ViewportMode,
    payload.to as ViewportMode,
  );
}

export function createSetSceneNameCommandFromJson(
  payload: Record<string, unknown>,
): SetSceneNameCommand {
  return new SetSceneNameCommand(String(payload.from), String(payload.to));
}

export function createAddFolderCommandFromJson(
  payload: Record<string, unknown>,
): AddFolderCommand {
  return new AddFolderCommand(
    payload.folder as SerializedOutlinerFolder,
    Number(payload.index ?? -1),
  );
}

export function createRemoveFolderCommandFromJson(
  payload: Record<string, unknown>,
): RemoveFolderCommand {
  return new RemoveFolderCommand(
    payload.folder as SerializedOutlinerFolder,
    Number(payload.index ?? -1),
  );
}

export function createRenameFolderCommandFromJson(
  payload: Record<string, unknown>,
): RenameFolderCommand {
  return new RenameFolderCommand(
    String(payload.folderId),
    String(payload.from),
    String(payload.to),
  );
}

export function createReparentFolderCommandFromJson(
  payload: Record<string, unknown>,
): ReparentFolderCommand {
  return new ReparentFolderCommand(
    String(payload.folderId),
    (payload.from as string | null) ?? null,
    (payload.to as string | null) ?? null,
  );
}

export function createSetActorFolderCommandFromJson(
  payload: Record<string, unknown>,
): SetActorFolderCommand {
  return new SetActorFolderCommand(
    String(payload.actorId),
    (payload.from as string | null) ?? null,
    (payload.to as string | null) ?? null,
  );
}
