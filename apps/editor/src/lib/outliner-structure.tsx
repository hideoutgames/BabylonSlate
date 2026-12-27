import { holdsSearchWords, overlayActorVisibility, overlayVisibilityDrawn, searchWords } from "@haptic/core";
import type { SerializedActor, SerializedComponent, SerializedOutlinerFolder, SerializedScene } from "@haptic/core";
import { engineParentOf, TreeFolderIcon, type TreeViewNode } from "@haptic/editor-kit";
import { OutlinerActorIcon } from "./outliner-actor-icon";
import { actorRowId, folderRowId } from "./outliner-drop";
import { componentAssetGuid } from "../panels/add-component-catalog";

/** Whether the Outliner shows an actor hidden: a 3D actor not Visible, a Scene Layer actor Collapsed or Hidden. */
const actorMuted = (actor: SerializedActor) => !actor.visible || !overlayVisibilityDrawn(overlayActorVisibility(actor));
import { sceneActorLabels, type ActorLabelNames } from "./scene-actor-labels";

const defaultParentOf = (id: string): string | null => engineParentOf(id) ?? null;
const NO_ASSET_NAMES: ActorLabelNames = { classAssetName: () => undefined, assetName: () => undefined };

/**
 * The parent a row is listed under. A parent that is not in the scene, or a
 * chain that loops back to the row, lists it at the root so it stays visible.
 */
function listedParent(
  id: string,
  parentById: ReadonlyMap<string, string | null>,
): string | null {
  const parent = parentById.get(id) ?? null;
  if (parent === null || !parentById.has(parent)) return null;
  const seen = new Set<string>();
  let cursor: string | null = parent;
  while (cursor !== null && parentById.has(cursor) && !seen.has(cursor)) {
    if (cursor === id) return null;
    seen.add(cursor);
    cursor = parentById.get(cursor) ?? null;
  }
  return parent;
}

/**
 * Depth-first walk so children follow their parent in the flattened list.
 * Folders come first at each level, then the actors they hold. Transform
 * children stay under their parent actor regardless of folder, because
 * `parentId` is attachment and `folderId` is only organization. An actor's
 * label follows a custom name with its type, drawn muted
 * (`sceneActorLabels`); renaming edits only the name, with the type shown
 * after the field.
 */
export function flattenOutliner(
  scene: SerializedScene,
  options: {
    collapsed: ReadonlySet<string>;
    search: string;
    parentOf?: (id: string) => string | null;
    /** The asset names actor labels read; without them, labels use engine type names only. */
    names?: ActorLabelNames;
  },
): TreeViewNode[] {
  const parentOf = options.parentOf ?? defaultParentOf;
  const actorIcon = (actor: SerializedActor) => (
    <OutlinerActorIcon
      actorId={actor.id}
      classId={actor.classId}
      components={actor.components}
      parentOf={parentOf}
    />
  );
  const folderIcon = (folder: SerializedOutlinerFolder, open: boolean) => (
    <TreeFolderIcon open={open} data-testid={`outliner-folder-icon-${folder.id}`} />
  );

  const labels = sceneActorLabels(scene, options.names ?? NO_ASSET_NAMES);
  /** An actor row's label and rename fields. */
  const actorLabel = (actor: SerializedActor) => {
    const parts = labels.get(actor.id)!;
    return {
      label: parts.label,
      ...(parts.labelParts ? { labelParts: parts.labelParts } : {}),
      renamable: true,
      renameValue: actor.name,
      ...(parts.detail ? { renameSuffix: parts.detail } : {}),
    };
  };
  const words = searchWords(options.search);
  const actorParentById = new Map(
    scene.actors.map((actor) => [actor.id, actor.parentId]),
  );
  const folderParentById = new Map(
    scene.folders.map((folder) => [folder.id, folder.parentFolderId]),
  );
  const childrenOf = new Map<string | null, SerializedActor[]>();
  for (const actor of scene.actors) {
    const parentId = listedParent(actor.id, actorParentById);
    const bucket = childrenOf.get(parentId) ?? [];
    bucket.push(actor);
    childrenOf.set(parentId, bucket);
  }
  const foldersByParent = new Map<string | null, SerializedOutlinerFolder[]>();
  for (const folder of scene.folders) {
    const parentFolderId = listedParent(folder.id, folderParentById);
    const bucket = foldersByParent.get(parentFolderId) ?? [];
    bucket.push(folder);
    foldersByParent.set(parentFolderId, bucket);
  }
  const folderById = new Map(
    scene.folders.map((folder) => [folder.id, folder]),
  );

  const folderPath = (folderId: string | null): string => {
    const parts: string[] = [];
    const seen = new Set<string>();
    let cursor = folderId;
    while (cursor !== null && !seen.has(cursor)) {
      seen.add(cursor);
      const folder = folderById.get(cursor);
      if (!folder) break;
      parts.unshift(folder.name);
      cursor = folder.parentFolderId;
    }
    return parts.join(" / ");
  };

  if (words.length > 0) {
    // Search flattens the hierarchy: matches are what the user is looking for.
    const rows: TreeViewNode[] = [];
    for (const folder of scene.folders) {
      if (!holdsSearchWords(folder.name.toLowerCase(), words)) continue;
      rows.push({
        id: folderRowId(folder.id),
        label: folderPath(folder.id),
        renamable: true,
        renameValue: folder.name,
        depth: 0,
        hasChildren: false,
        expanded: false,
        icon: folderIcon(folder, false),
      });
    }
    for (const actor of scene.actors) {
      const row = actorLabel(actor);
      // The name, or the type a custom name shows after it.
      if (!holdsSearchWords(`${actor.name} ${row.renameSuffix ?? ""}`.toLowerCase(), words)) continue;
      const path = folderPath(actor.folderId);
      rows.push({
        id: actorRowId(actor.id),
        ...row,
        ...(path ? {
          label: `${path} / ${row.label}`,
          // The path leads the name's piece, in the name's colour.
          ...(row.labelParts ? { labelParts: row.labelParts.map((part, at) => (at === 0 ? { text: `${path} / ${part.text}` } : part)) } : {}),
        } : {}),
        depth: 0,
        hasChildren: false,
        expanded: false,
        muted: actorMuted(actor),
        icon: actorIcon(actor),
      });
    }
    return rows;
  }

  const rows: TreeViewNode[] = [];

  const walkActors = (parentId: string | null, depth: number) => {
    for (const actor of childrenOf.get(parentId) ?? []) {
      const children = childrenOf.get(actor.id) ?? [];
      const rowId = actorRowId(actor.id);
      const expanded = !options.collapsed.has(rowId);
      rows.push({
        id: rowId,
        ...actorLabel(actor),
        depth,
        hasChildren: children.length > 0,
        expanded,
        muted: actorMuted(actor),
        icon: actorIcon(actor),
      });
      if (expanded) walkActors(actor.id, depth + 1);
    }
  };

  const rootActorsByFolder = new Map<
    string | null | undefined,
    SerializedActor[]
  >();
  for (const actor of childrenOf.get(null) ?? []) {
    const folderId =
      actor.folderId !== null && folderById.has(actor.folderId)
        ? actor.folderId
        : null;
    const bucket = rootActorsByFolder.get(folderId) ?? [];
    bucket.push(actor);
    rootActorsByFolder.set(folderId, bucket);
  }
  const actorsAtFolderRoot = (folderId: string | null) =>
    rootActorsByFolder.get(folderId) ?? [];

  const walkFolders = (parentFolderId: string | null, depth: number) => {
    for (const folder of foldersByParent.get(parentFolderId) ?? []) {
      const rowId = folderRowId(folder.id);
      const expanded = !options.collapsed.has(rowId);
      const hasChildren =
        (foldersByParent.get(folder.id)?.length ?? 0) > 0 ||
        actorsAtFolderRoot(folder.id).length > 0;
      rows.push({
        id: rowId,
        label: folder.name,
        renamable: true,
        depth,
        hasChildren,
        expanded,
        icon: folderIcon(folder, hasChildren && expanded),
      });
      if (!expanded) continue;
      walkFolders(folder.id, depth + 1);
      for (const actor of actorsAtFolderRoot(folder.id)) {
        const children = childrenOf.get(actor.id) ?? [];
        const actorRow = actorRowId(actor.id);
        const actorExpanded = !options.collapsed.has(actorRow);
        rows.push({
          id: actorRow,
          ...actorLabel(actor),
          depth: depth + 1,
          hasChildren: children.length > 0,
          expanded: actorExpanded,
          muted: actorMuted(actor),
          icon: actorIcon(actor),
        });
        if (actorExpanded) walkActors(actor.id, depth + 2);
      }
    }
  };

  walkFolders(null, 0);
  for (const actor of actorsAtFolderRoot(null)) {
    const children = childrenOf.get(actor.id) ?? [];
    const rowId = actorRowId(actor.id);
    const expanded = !options.collapsed.has(rowId);
    rows.push({
      id: rowId,
      ...actorLabel(actor),
      depth: 0,
      hasChildren: children.length > 0,
      expanded,
      muted: actorMuted(actor),
      icon: actorIcon(actor),
    });
    if (expanded) walkActors(actor.id, 1);
  }
  return rows;
}

/** The component fields an actor label reads: its class, the asset it shows and a streamed Scene's name. */
function sameComponentLabelInputs(a: SerializedComponent, b: SerializedComponent): boolean {
  return a.classId === b.classId &&
    (a.properties === b.properties || (
      componentAssetGuid(a.properties) === componentAssetGuid(b.properties) &&
      a.properties.sceneName === b.properties.sceneName
    ));
}

/**
 * Whether two Scenes list the same Outliner rows: every field
 * `flattenOutliner` and the lock toggles read (actor names, hierarchy,
 * folders, visibility, locks, classes, Prefab links, component classes and
 * the assets their labels name) is unchanged. Other property edits and
 * transform edits keep all of them.
 */
export function sameOutlinerStructure(a: SerializedScene, b: SerializedScene): boolean {
  if (a.actors.length !== b.actors.length || a.folders.length !== b.folders.length) return false;
  const sameActors = a.actors.every((actor, index) => {
    const other = b.actors[index]!;
    return actor === other || (
      actor.id === other.id &&
      actor.name === other.name &&
      actor.parentId === other.parentId &&
      actor.folderId === other.folderId &&
      actor.visible === other.visible &&
      actor.visibility === other.visibility &&
      actor.locked === other.locked &&
      actor.classId === other.classId &&
      actor.prefabGuid === other.prefabGuid &&
      (actor.components === other.components || (
        actor.components.length === other.components.length &&
        actor.components.every((component, at) => sameComponentLabelInputs(component, other.components[at]!))
      ))
    );
  });
  return sameActors && (a.folders === b.folders || a.folders.every((folder, index) => {
    const other = b.folders[index]!;
    return folder === other || (
      folder.id === other.id && folder.name === other.name && folder.parentFolderId === other.parentFolderId
    );
  }));
}
