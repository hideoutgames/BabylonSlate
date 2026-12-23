import { rangeSelectTreeIds, type TreeDropPlacement, type TreeSelectOptions } from "@haptic/editor-kit";
import {
  actorSubtree,
  findActor,
  findFolder,
  folderSubtree,
  isOverlayGridClass,
  overlayActorRootBox,
  overlaySlotInNextGridCell,
  overlaySlotParent,
  wouldCreateCycle,
  wouldCreateFolderCycle,
  type OverlayLayoutSlot,
  type SerializedActor,
  type SerializedScene,
} from "@haptic/core";
import { authoredActorTransformUnder } from "@haptic/render";
import { moveIdsRelativeTo } from "./move-ids-relative-to";

const FOLDER_ROW_PREFIX = "folder:";
const ACTOR_ROW_PREFIX = "actor:";

export function folderRowId(folderId: string): string {
  return `${FOLDER_ROW_PREFIX}${folderId}`;
}

export function actorRowId(actorId: string): string {
  return `${ACTOR_ROW_PREFIX}${actorId}`;
}

export type OutlinerRowTarget =
  | { kind: "folder"; id: string }
  | { kind: "actor"; id: string };

/** Rows are namespaced so a folder can never be mistaken for an actor. */
export function outlinerRowTarget(
  rowId: string | null,
): OutlinerRowTarget | null {
  if (!rowId) return null;
  if (rowId.startsWith(FOLDER_ROW_PREFIX)) {
    return { kind: "folder", id: rowId.slice(FOLDER_ROW_PREFIX.length) };
  }
  if (rowId.startsWith(ACTOR_ROW_PREFIX)) {
    return { kind: "actor", id: rowId.slice(ACTOR_ROW_PREFIX.length) };
  }
  return null;
}

function splitOutlinerRowIds(rowIds: readonly string[]): {
  folderIds: string[];
  actorIds: string[];
} {
  const folderIds: string[] = [];
  const actorIds: string[] = [];
  for (const rowId of rowIds) {
    const target = outlinerRowTarget(rowId);
    if (target?.kind === "folder") folderIds.push(target.id);
    else if (target?.kind === "actor") actorIds.push(target.id);
  }
  return { folderIds, actorIds };
}

export function applyOutlinerRowSelect(
  rowId: string,
  options: TreeSelectOptions | undefined,
  visibleRowIds: readonly string[],
  selectedRowIds: readonly string[],
  /** Where a Shift range starts (`useRangeAnchor`). */
  anchorRowId = selectedRowIds[selectedRowIds.length - 1],
): { folderIds: string[]; actorIds: string[] } {
  const target = outlinerRowTarget(rowId);
  if (!target) return { folderIds: [], actorIds: [] };
  if (options?.range) {
    return splitOutlinerRowIds(rangeSelectTreeIds(visibleRowIds, anchorRowId, rowId));
  }
  if (options?.additive) {
    const next = selectedRowIds.includes(rowId)
      ? selectedRowIds.filter((id) => id !== rowId)
      : [...selectedRowIds, rowId];
    return splitOutlinerRowIds(next);
  }
  if (target.kind === "folder") {
    return { folderIds: [target.id], actorIds: [] };
  }
  return { folderIds: [], actorIds: [target.id] };
}

export type OutlinerDropMove =
  | {
      kind: "folder";
      id: string;
      parentFolderId: string | null;
      beforeId?: string;
      afterId?: string;
    }
  | {
      kind: "actor";
      id: string;
      parentId: string | null;
      folderId: string | null;
      beforeId?: string;
      afterId?: string;
    };

function ancestorFolderSelected(
  scene: SerializedScene,
  folderId: string,
  selected: ReadonlySet<string>,
): boolean {
  const seen = new Set<string>();
  let parent = findFolder(scene, folderId)?.parentFolderId ?? null;
  while (parent && !seen.has(parent)) {
    if (selected.has(parent)) return true;
    seen.add(parent);
    parent = findFolder(scene, parent)?.parentFolderId ?? null;
  }
  return false;
}

function ancestorActorSelected(
  scene: SerializedScene,
  actorId: string,
  selected: ReadonlySet<string>,
): boolean {
  // A parent cycle (a damaged scene) ends the walk instead of looping forever.
  const seen = new Set<string>();
  let parent = findActor(scene, actorId)?.parentId ?? null;
  while (parent && !seen.has(parent)) {
    if (selected.has(parent)) return true;
    seen.add(parent);
    parent = findActor(scene, parent)?.parentId ?? null;
  }
  return false;
}

function coveredFolderIds(
  scene: SerializedScene,
  folderRoots: readonly string[],
): Set<string> {
  const ids = new Set<string>();
  for (const folderId of folderRoots) {
    for (const folder of folderSubtree(scene, folderId)) ids.add(folder.id);
  }
  return ids;
}

function actorFolderCovered(
  scene: SerializedScene,
  actorId: string,
  folders: ReadonlySet<string>,
): boolean {
  const folderId = findActor(scene, actorId)?.folderId ?? null;
  return folderId !== null && folders.has(folderId);
}

function actorMoveForTarget(
  scene: SerializedScene,
  actorId: string,
  target: OutlinerRowTarget | null,
  placement: TreeDropPlacement,
): OutlinerDropMove | null {
  const around = placement === "before" || placement === "after";
  if (!around) {
    if (target?.kind === "folder") {
      return { kind: "actor", id: actorId, parentId: null, folderId: target.id };
    }
    const parentId = target?.kind === "actor" ? target.id : null;
    if (parentId && wouldCreateCycle(scene, actorId, parentId)) return null;
    const folderId = parentId
      ? (findActor(scene, parentId)?.folderId ?? null)
      : null;
    return { kind: "actor", id: actorId, parentId, folderId };
  }
  if (!target) {
    return { kind: "actor", id: actorId, parentId: null, folderId: null };
  }
  if (target.kind === "folder") {
    const folder = findFolder(scene, target.id);
    if (!folder) return null;
    return {
      kind: "actor",
      id: actorId,
      parentId: null,
      folderId: folder.parentFolderId,
    };
  }
  const anchor = findActor(scene, target.id);
  if (!anchor) return null;
  if (wouldCreateCycle(scene, actorId, anchor.parentId)) return null;
  return {
    kind: "actor",
    id: actorId,
    parentId: anchor.parentId,
    folderId: anchor.folderId,
    ...(placement === "before" ? { beforeId: anchor.id } : { afterId: anchor.id }),
  };
}

function folderMoveForTarget(
  scene: SerializedScene,
  folderId: string,
  target: OutlinerRowTarget | null,
  placement: TreeDropPlacement,
): OutlinerDropMove | null {
  const around = placement === "before" || placement === "after";
  if (!around) {
    // A folder cannot nest under an actor.
    if (target?.kind === "actor") return null;
    const parentFolderId = target?.kind === "folder" ? target.id : null;
    if (parentFolderId === folderId) return null;
    if (wouldCreateFolderCycle(scene, folderId, parentFolderId)) return null;
    return { kind: "folder", id: folderId, parentFolderId };
  }
  if (!target) {
    return { kind: "folder", id: folderId, parentFolderId: null };
  }
  if (target.kind === "actor") {
    const parentFolderId = findActor(scene, target.id)?.folderId ?? null;
    // Beside an actor of its own, the folder would go into itself.
    if (wouldCreateFolderCycle(scene, folderId, parentFolderId)) return null;
    return { kind: "folder", id: folderId, parentFolderId };
  }
  const anchor = findFolder(scene, target.id);
  if (!anchor) return null;
  const parentFolderId = anchor.parentFolderId;
  if (parentFolderId === folderId) return null;
  if (wouldCreateFolderCycle(scene, folderId, parentFolderId)) return null;
  return {
    kind: "folder",
    id: folderId,
    parentFolderId,
    ...(placement === "before" ? { beforeId: anchor.id } : { afterId: anchor.id }),
  };
}

export function outlinerTreeDropMoves(options: {
  dragRowId: string;
  targetRowId: string | null;
  selectedRowIds: readonly string[];
  scene: SerializedScene;
  placement?: TreeDropPlacement;
}): OutlinerDropMove[] {
  const { dragRowId, targetRowId, scene } = options;
  const placement = options.placement ?? "into";
  if (!outlinerRowTarget(dragRowId)) return [];
  const inSelection = options.selectedRowIds.includes(dragRowId);
  const selected = splitOutlinerRowIds(
    inSelection ? options.selectedRowIds : [dragRowId],
  );
  const selectedFolders = new Set(selected.folderIds);
  const selectedActors = new Set(selected.actorIds);
  const folderRoots = selected.folderIds.filter(
    (id) => !ancestorFolderSelected(scene, id, selectedFolders),
  );
  const folderCover = coveredFolderIds(scene, folderRoots);
  const actorRoots = selected.actorIds.filter(
    (id) =>
      !ancestorActorSelected(scene, id, selectedActors) &&
      !actorFolderCovered(scene, id, folderCover),
  );

  const target = outlinerRowTarget(targetRowId);

  const movingFolders = coveredFolderIds(scene, folderRoots);
  const movingActors = new Set<string>();
  for (const actorId of actorRoots) {
    for (const actor of actorSubtree(scene, actorId)) movingActors.add(actor.id);
  }
  if (target?.kind === "folder" && movingFolders.has(target.id)) return [];
  if (target?.kind === "actor" && movingActors.has(target.id)) return [];

  const moves: OutlinerDropMove[] = [];
  for (const folderId of folderRoots) {
    const move = folderMoveForTarget(scene, folderId, target, placement);
    if (!move) return [];
    moves.push(move);
  }
  for (const actorId of actorRoots) {
    const move = actorMoveForTarget(scene, actorId, target, placement);
    if (!move) return [];
    moves.push(move);
  }
  return moves;
}

/**
 * The transform that keeps `actor` where it stands once `parentId` holds it. Its own transform stays when a Scene
 * Layer container places it or an actor above it, before or after the move: the layout sets the place there.
 */
function transformUnderNewParent(scene: SerializedScene, actor: SerializedActor, parentId: string | null): SerializedActor["transform"] {
  const byId = new Map(scene.actors.map((entry) => [entry.id, entry]));
  for (const start of [actor, { ...actor, parentId }]) {
    const seen = new Set<string>();
    for (let entry: SerializedActor | undefined = start; entry && !seen.has(entry.id); entry = entry.parentId ? byId.get(entry.parentId) : undefined) {
      if (overlaySlotParent(entry, (id) => byId.get(id))) return actor.transform;
      seen.add(entry.id);
    }
  }
  return authoredActorTransformUnder(scene.actors, actor, parentId) ?? actor.transform;
}

export function applyOutlinerDropMoves(
  scene: SerializedScene,
  moves: readonly OutlinerDropMove[],
): SerializedScene {
  const folderParent = new Map<string, string | null>();
  const actorMove = new Map<string, Extract<OutlinerDropMove, { kind: "actor" }>>();
  for (const move of moves) {
    if (move.kind === "folder") folderParent.set(move.id, move.parentFolderId);
    else actorMove.set(move.id, move);
  }
  let folders = scene.folders.map((folder) =>
    folderParent.has(folder.id)
      ? { ...folder, parentFolderId: folderParent.get(folder.id)! }
      : folder,
  );
  let actors = scene.actors.map((actor) => {
    const move = actorMove.get(actor.id);
    if (!move) return actor;
    const moved = { ...actor, parentId: move.parentId, folderId: move.folderId };
    if (move.parentId !== actor.parentId) moved.transform = transformUnderNewParent(scene, actor, move.parentId);
    // A Named Slot choice belongs to the old parent: a new parent places the actor where Default does.
    if (move.parentId !== actor.parentId && actor.layoutSlot?.slotName !== undefined) {
      const { slotName: _slotName, ...slot } = actor.layoutSlot;
      void _slotName;
      if (Object.keys(slot).length > 0) moved.layoutSlot = slot; else delete moved.layoutSlot;
    }
    return moved;
  });
  const folderAnchor = moves.find(
    (move): move is Extract<OutlinerDropMove, { kind: "folder" }> =>
      move.kind === "folder" && Boolean(move.beforeId || move.afterId),
  );
  if (folderAnchor) {
    const ids = moves
      .filter((move) => move.kind === "folder")
      .map((move) => move.id);
    folders = moveIdsRelativeTo(
      folders,
      ids,
      folderAnchor.beforeId ?? folderAnchor.afterId!,
      folderAnchor.beforeId ? "before" : "after",
    );
  }
  const actorAnchor = moves.find(
    (move): move is Extract<OutlinerDropMove, { kind: "actor" }> =>
      move.kind === "actor" && Boolean(move.beforeId || move.afterId),
  );
  if (actorAnchor) {
    const ids = moves
      .filter((move) => move.kind === "actor")
      .map((move) => move.id);
    actors = moveIdsRelativeTo(
      actors,
      ids,
      actorAnchor.beforeId ?? actorAnchor.afterId!,
      actorAnchor.beforeId ? "before" : "after",
    );
  }
  return {
    ...scene,
    folders,
    actors: placeDroppedInGrids(scene.actors, actors, [...actorMove.keys()]),
  };
}

/**
 * Actors dropped into a Uniform Grid or Grid Panel from another parent take its next free cells in drop order
 * (`overlaySlotInNextGridCell`), rather than all stacking in its first cell; any other drop keeps its slot.
 */
function placeDroppedInGrids(before: readonly SerializedActor[], actors: SerializedActor[], moved: readonly string[]): SerializedActor[] {
  const previousParent = new Map(before.map((actor) => [actor.id, actor.parentId]));
  const byId = new Map(actors.map((actor) => [actor.id, actor]));
  const pending = new Set(moved.filter((id) => {
    const parentId = byId.get(id)?.parentId;
    return !!parentId && previousParent.get(id) !== parentId;
  }));
  const slots = new Map<string, OverlayLayoutSlot | undefined>();
  for (const id of moved) {
    if (!pending.delete(id)) continue;
    const actor = byId.get(id)!, parent = byId.get(actor.parentId!);
    const box = parent ? overlayActorRootBox(parent) : undefined;
    if (!box || !isOverlayGridClass(box.classId)) continue;
    const siblings = actors.filter((sibling) => sibling.parentId === actor.parentId && sibling.id !== id && !pending.has(sibling.id))
      .map((sibling) => slots.has(sibling.id) ? slots.get(sibling.id) : sibling.layoutSlot);
    slots.set(id, overlaySlotInNextGridCell(actor.layoutSlot, box, siblings));
  }
  if (slots.size === 0) return actors;
  return actors.map((actor) => {
    if (!slots.has(actor.id)) return actor;
    const next = { ...actor }, slot = slots.get(actor.id);
    if (slot) next.layoutSlot = slot; else delete next.layoutSlot;
    return next;
  });
}
