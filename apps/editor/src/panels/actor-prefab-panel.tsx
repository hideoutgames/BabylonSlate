import { holdsSearchWords, searchWords } from "@haptic/core";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { SerializedGraph } from "@haptic/core";
import {
  ContextMenuOverlay,
  NestedMenu,
  PanelFrame,
  TreeView,
  TypeVisualIcon,
  engineParentOf,
  resolveTypeVisual,
  useContextMenu,
  walkAncestry,
  type NestedMenuItem,
  type TreeLabelPart,
  type TreeViewNode,
  useEditorReadOnly,
  readOnlyMenuItems,
} from "@haptic/editor-kit";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import { CopyPlusIcon, MoreHorizontalIcon, PencilIcon, PlusIcon, Trash2Icon, ZapIcon } from "lucide-react";
import { usePrefabEditing } from "../context/prefab-editing-context";
import { useGraphEditing } from "../context/graph-editing-context";
import { useSceneEditing } from "../context/scene-editing-context";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import {
  PREFAB_ROOT_ID,
  componentSubtreeIds,
  prefabChildrenByParent,
  type PrefabComponentView,
} from "../lib/prefab-preview";
import { useDeleteWithReferenceCheck } from "../components/use-delete-with-reference-check";
import { uniquifyLabels } from "../lib/component-graph-members";
import { applyPrefabTreeSelect } from "../lib/prefab-tree-select";
import { PanelHeaderAction, PanelHeaderSearch } from "../components/panel-header-controls";
import { AddComponentMenu } from "../components/add-component-menu";
import { anchorBelow } from "../lib/menu-anchor";
import { useRangeAnchor } from "../lib/range-anchor";
import { QUIET_ROW_ACTION } from "../lib/row-action-classes";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import {
  componentScriptName,
  isRenamedComponent,
  prefabComponentLabelParts,
  projectAddComponentItems,
  renamedComponentName,
} from "./add-component-catalog";
import { useDocumentActions, useRegistryState, useOpenDocument } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import {
  classIdFromClassAsset,
  classParentLookup,
} from "../lib/content-browser-helpers";
import { useValidation } from "../context/validation-context";
import { useClassGraphsWithEngineBases } from "../lib/use-class-graphs";
import { logicGraphHostClass } from "../lib/embedded-script";
import { classIdForGraphPath } from "../services/script-compiler";
import { applyLogicGraphCommit, commitLogicGraph, serializedGraphFromDocument } from "../lib/logic-graph-document";
import { collectOverridableEventRows, componentEventRows, implementComponentEvent, type OverridableEventRow } from "../lib/overridable-functions";
import { EVENT_GRAPH_PANEL_ID } from "../shell/function-graph-panels";
import { GraphDropHint, type GraphDropHintState } from "@haptic/graph-ui";
import { componentGraphMembersForClass } from "../lib/component-graph-members";
import { completeClassMemberDrop, resolveClassMemberDrop, type ClassMemberDropRow } from "../lib/class-member-drop";
import type { VariableAccessKind } from "../lib/class-members";
import { MemberAccessChooser } from "../components/member-access-chooser";
import { componentReplaceTarget, wrapComponentsRefusal } from "../lib/wrap-and-replace";
import { replaceWithMenuItem, wrapWithMenuItem } from "../lib/wrap-and-replace-menu";

/** The number the Class window tells each repeated component name apart by (`Mesh 2`), by component id; empty for the first. */
function prefabComponentNumbers(components: readonly PrefabComponentView[], assetLabel?: (guid: string) => string | undefined): Map<string, string> {
  const names = components.map((component) => componentScriptName(component, assetLabel));
  return new Map(uniquifyLabels(names).map((unique, index) => [components[index]!.id, unique.slice(names[index]!.length).trim()]));
}

/** What a sentence calls a component: its name, and its number where another has the same. */
function prefabComponentTitle(component: PrefabComponentView, components: readonly PrefabComponentView[], assetLabel?: (guid: string) => string | undefined): string {
  const { name } = prefabComponentLabelParts(component, assetLabel);
  const number = prefabComponentNumbers(components, assetLabel).get(component.id);
  return number ? `${name} ${number}` : name;
}

export function flattenPrefabComponents(
  components: readonly PrefabComponentView[],
  collapsed: ReadonlySet<string>,
  assetLabel?: (guid: string) => string | undefined,
  parentOf: (id: string) => string | null | undefined = engineParentOf,
  search = "",
): TreeViewNode[] {
  const rows: TreeViewNode[] = [];
  const childrenOf = prefabChildrenByParent(components);
  const roots = childrenOf.get(null) ?? [];
  // Search lists the matches flat under Prefab Root, like the Outliner.
  const words = searchWords(search);
  const searching = words.length > 0;
  rows.push({
    id: PREFAB_ROOT_ID,
    label: "Prefab Root",
    depth: 0,
    hasChildren: roots.length > 0,
    expanded: searching || !collapsed.has(PREFAB_ROOT_ID),
  });
  if (!searching && collapsed.has(PREFAB_ROOT_ID)) return rows;
  // So a row and its variable read alike.
  const numbers = prefabComponentNumbers(components, assetLabel);

  const walk = (parentId: string | null, depth: number) => {
    for (const component of childrenOf.get(parentId) ?? []) {
      const kids = childrenOf.get(component.id) ?? [];
      const expanded = searching || !collapsed.has(component.id);
      const inherited = Boolean(component.inheritedFrom);
      const { name, detail } = prefabComponentLabelParts(component, assetLabel);
      const number = numbers.get(component.id);
      // Where the number stands in the variable's name: after a given name, or after the asset of an unnamed one.
      const suffixParts: TreeLabelPart[] = [
        ...(number ? [{ text: number }] : []),
        ...(detail ? [{ text: detail, muted: true }] : []),
      ];
      if (!isRenamedComponent(component)) suffixParts.reverse();
      const suffix = suffixParts.map((part) => part.text).join(" ") || undefined;
      const label = suffix ? `${name} ${suffix}` : name;
      if (holdsSearchWords(label.toLowerCase(), words)) rows.push({
        id: component.id,
        label,
        ...(detail ? { labelParts: [{ text: name }, ...suffixParts] } : {}),
        renamable: true,
        renameValue: name,
        renameSuffix: suffix,
        depth: searching ? 1 : depth,
        hasChildren: !searching && kids.length > 0,
        expanded,
        icon: (
          <TypeVisualIcon
            visual={resolveTypeVisual({
              classId: component.classId,
              ancestry: walkAncestry(component.classId, parentOf),
            })}
          />
        ),
        trailing: inherited ? (
          <Badge
            variant="secondary"
            className="px-1 py-0 text-[9px] leading-4"
            data-testid={`prefab-inherited-${component.id}`}
          >
            Inherited
          </Badge>
        ) : undefined,
      });
      if (expanded && kids.length > 0) walk(component.id, depth + 1);
    }
  };
  walk(null, 1);
  return rows;
}

/** A row's "…" control; the panel builds its items when it opens. */
function ComponentRowMenu({
  rowId,
  label,
  size,
  onOpen,
  items,
}: {
  rowId: string;
  label: string;
  size: "touch-icon" | "icon-sm";
  onOpen: (rowId: string) => void;
  items: (rowId: string, anchor: () => { x: number; y: number }) => NestedMenuItem[];
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const anchor = () =>
    buttonRef.current ? anchorBelow(buttonRef.current) : { x: 0, y: 0 };
  return (
    <NestedMenu
      open={open}
      onOpenChange={(next) => {
        if (next) onOpen(rowId);
        setOpen(next);
      }}
      items={open ? items(rowId, anchor) : []}
      trigger={
        <Button
          ref={buttonRef}
          type="button"
          variant="ghost"
          size={size}
          aria-label={`Component Menu for ${label}`}
          className={QUIET_ROW_ACTION}
          data-testid={`prefab-row-menu-${rowId}`}
        >
          <MoreHorizontalIcon />
        </Button>
      }
    />
  );
}

/**
 * Actor component tree for Class and Prefab documents. The 3D preview lives in
 * the sibling Prefab viewport tab. Edits write the document's `components`.
 */

export function ActorPrefabPanel(_props: IDockviewPanelProps) {
  void _props;
  const readOnly = useEditorReadOnly();
  const {
    components,
    selectedId,
    selectedIds,
    setSelectedIds,
    addComponent,
    removeComponents,
    duplicateComponents,
    reparentComponent,
    renameComponent,
    wrapComponents,
    replaceContainer,
    physicsWorld,
  } = usePrefabEditing();
  const rangeAnchor = useRangeAnchor();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { documentId } = useDocumentWorkspace();
  const doc = useOpenDocument(documentId);
  const documentActions = useDocumentActions();
  const classGraphs = useClassGraphsWithEngineBases();
  const { setFocusDiagnostic } = useValidation();
  // The open world Scene or Scene Layer sets the Add Component physics world.
  const { setSelectedMemberId, setSelectedNodeIds, setActiveFunctionId, canvasDropApi, activeFunctionId } = useGraphEditing();
  const [dropHint, setDropHint] = useState<GraphDropHintState | null>(null);
  // A drop on the graph asks Get / Validated Get first, as a component variable dragged from the Class panel does.
  const [accessDrop, setAccessDrop] = useState<{ memberIds: string[]; names: string[]; anchor: { x: number; y: number }; position: { x: number; y: number } } | null>(null);
  const { frameActor } = useSceneEditing();
  const keybinds = useKeybindings();
  const touchSizing = usePhoneTouchSizing();
  const actionSize = touchSizing ? "touch-icon" : "icon-sm";
  const panelRef = useRef<HTMLDivElement>(null);
  const [addAnchor, setAddAnchor] = useState<{ x: number; y: number } | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  // `list()` returns a new array per call; keep one per registry change so the
  // tree and Add Component memos below do not rebuild on every render.
  const listedAssets = useMemo(() => {
    void registryEpoch;
    return assetRegistry?.list() ?? [];
  }, [assetRegistry, registryEpoch]);
  const isPrefabAsset = doc?.ref.kind === "prefab";
  const docPath = doc?.ref.path;
  const overlay = useMemo(() => {
    const indexed = listedAssets.find((asset) => asset.path === docPath);
    if (!indexed) return false;
    return walkAncestry(
      classIdFromClassAsset(indexed),
      classParentLookup(listedAssets),
    ).includes("SceneLayerActor");
  }, [docPath, listedAssets]);

  const assetLabel = useCallback(
    (guid: string) => listedAssets.find((asset) => asset.header.guid === guid)?.header.name,
    [listedAssets],
  );
  const nodes = useMemo(
    () => flattenPrefabComponents(components, collapsed, assetLabel, classParentLookup(listedAssets), search),
    [assetLabel, collapsed, components, listedAssets, search],
  );

  // Prefab assets stay logic-free, so scripted project components are not offered.
  const projectItems = useMemo(
    () => (isPrefabAsset ? [] : projectAddComponentItems(listedAssets)),
    [isPrefabAsset, listedAssets],
  );

  const removable = (ids: readonly string[]) =>
    ids.some((id) => {
      if (id === PREFAB_ROOT_ID) return false;
      const row = components.find((component) => component.id === id);
      return Boolean(row && !row.inheritedFrom);
    });

  // A new component nests under the selected one, so the add surfaces say where.
  const addTarget = components.find(
    (component) => component.id === selectedId && selectedId !== PREFAB_ROOT_ID,
  );
  const addTitle = `Add Component to ${
    addTarget ? prefabComponentTitle(addTarget, components, assetLabel) : "Prefab Root"
  }`;

  // A Class's graphs reach its components by id; Prefab assets hold no logic.
  const ownClassId = useMemo(() => {
    const indexed = listedAssets.find((asset) => asset.path === docPath);
    return indexed?.header.type === "Class" ? classIdFromClassAsset(indexed) : undefined;
  }, [docPath, listedAssets]);
  const deleteCheck = useDeleteWithReferenceCheck();
  /** Delete the selection, asking first when graphs use one of the components going with it. */
  const deleteSelected = () => {
    // What is selected now goes, whatever is selected once the graphs are searched and the question answered.
    const requested = selectedIds;
    const doomed = new Set<string>();
    for (const id of selectedIds) {
      if (id === PREFAB_ROOT_ID) continue;
      if (components.find((component) => component.id === id)?.inheritedFrom) continue;
      for (const doomedId of componentSubtreeIds(components, id)) doomed.add(doomedId);
    }
    const single = selectedIds.length === 1 ? components.find((component) => component.id === selectedIds[0]) : undefined;
    deleteCheck.requestDelete({
      owner: doc && ownClassId ? { path: doc.ref.path, content: doc.content, selfClassId: ownClassId } : null,
      targets: ownClassId
        ? [
            ...[...doomed].map((componentId) => ({ kind: "component" as const, classId: ownClassId, componentId })),
            // Lookups by class on Self break when the last component of that class goes.
            {
              kind: "componentLookup" as const,
              classId: ownClassId,
              deletedClassIds: components.filter((component) => doomed.has(component.id)).map((component) => component.classId),
              remainingClassIds: components.filter((component) => !doomed.has(component.id)).map((component) => component.classId),
            },
          ]
        : [],
      label: single ? prefabComponentTitle(single, components, assetLabel) : `${doomed.size} Components`,
      plural: !single,
      perform: () => latest.current.removeComponents(requested),
    });
  };

  /** The open Class graph and what resolves its members; null for a Prefab asset, which holds no logic. */
  const classGraphOptions = () => {
    if (!doc || !ownClassId) return null;
    const graph = serializedGraphFromDocument(doc.ref.kind, doc.content);
    if (!graph) return null;
    const indexed = listedAssets.find((asset) => asset.path === docPath);
    const host = logicGraphHostClass(doc.ref.kind, docPath, indexed, classIdForGraphPath);
    return {
      graph,
      classId: host.classId ?? ownClassId,
      parentClass: host.parentClass,
      parentOf: classParentLookup(listedAssets),
      parentGraphs: classGraphs,
      assetType: indexed?.header.type,
    };
  };
  /** The events the Class graph can implement for a component. */
  const eventRowsFor = (componentId: string): OverridableEventRow[] => {
    const options = classGraphOptions();
    return options ? componentEventRows(collectOverridableEventRows(options), componentId) : [];
  };
  /** The component variables of the Class, as the Class panel's Components rows drop them. */
  const componentDropRows = (options: NonNullable<ReturnType<typeof classGraphOptions>>): ClassMemberDropRow[] =>
    componentGraphMembersForClass({
      ...options,
      assetLabel,
    }).map((member) => ({
      id: member.id,
      kind: "variable",
      name: member.name,
      typeId: member.typeId,
      typeClassId: member.typeClassId,
      componentId: member.componentId,
      ...(member.inheritedFrom ? { inherited: true, inheritedFrom: member.inheritedFrom } : {}),
    }));
  /** A dragged row takes the selection it is part of with it; Prefab Root is no component. */
  const dragIdsOf = (id: string) =>
    (selectedIds.includes(id) ? nodes.map((node) => node.id).filter((entry) => selectedIds.includes(entry)) : [id])
      .filter((entry) => entry !== PREFAB_ROOT_ID);
  const persistGraph = (next: SerializedGraph) => {
    if (doc) applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, next));
  };
  /** Dropping components on the graph leaves the hierarchy alone and adds their Get nodes at the drop point. */
  const dropOnGraph = (ids: readonly string[], clientX: number, clientY: number) => {
    const options = classGraphOptions();
    if (!options) return;
    const members = componentDropRows(options);
    const result = resolveClassMemberDrop({
      graph: options.graph,
      memberIds: members.filter((member) => ids.includes(member.componentId ?? "")).map((member) => member.id),
      members,
      clientX,
      clientY,
      canvas: canvasDropApi ?? null,
      functionId: activeFunctionId,
      classId: options.classId,
    });
    if (result.kind === "spawn") persistGraph(result.graph);
    else if (result.kind === "choose-access") setAccessDrop({
      memberIds: result.memberIds,
      names: members.filter((member) => result.memberIds.includes(member.id)).map((member) => member.name),
      anchor: { x: clientX, y: clientY },
      position: result.position,
    });
  };
  const chooseAccess = (access: VariableAccessKind) => {
    const options = classGraphOptions();
    if (!options || !accessDrop) return;
    persistGraph(completeClassMemberDrop({
      graph: options.graph,
      memberIds: accessDrop.memberIds,
      members: componentDropRows(options),
      position: accessDrop.position,
      access,
      functionId: activeFunctionId,
      classId: options.classId,
    }).graph);
    setAccessDrop(null);
  };
  const accessNames = accessDrop?.names ?? [];
  /** Implements the event when the graph has no node for it, then shows that node in the Event Graph. */
  const openComponentEvent = (row: OverridableEventRow) => {
    if (!doc) return;
    const graph = serializedGraphFromDocument(doc.ref.kind, doc.content);
    if (!graph) return;
    const result = implementComponentEvent(graph, row);
    if (result.graph !== graph) persistGraph(result.graph);
    if (!result.nodeId) return;
    documentActions.activateDockPanel(EVENT_GRAPH_PANEL_ID);
    setActiveFunctionId(null);
    setSelectedMemberId(null);
    setSelectedNodeIds([result.nodeId]);
    setFocusDiagnostic({
      severity: "info",
      code: "my-blueprint",
      message: row.name,
      assetGuid: doc.ref.path,
      graphId: documentId,
      nodeId: result.nodeId,
    });
  };

  // Menus opened on a row act on the selection that opening made, so their
  // items call the latest handlers rather than those of the render that built them.
  const latest = useRef({ removeComponents, deleteSelected, duplicateComponents });
  useLayoutEffect(() => {
    latest.current = { removeComponents, deleteSelected, duplicateComponents };
  });

  /** A row menu acts on the selection, or on the row alone when it is outside it. */
  const selectRowForMenu = (rowId: string) => {
    if (!selectedIds.includes(rowId)) setSelectedIds([rowId]);
  };

  const rowMenuItems = (rowId: string, anchor: () => { x: number; y: number }): NestedMenuItem[] =>
    readOnly ? readOnlyMenuItems(editingMenuItems(rowId, anchor), ["component-events"]) : editingMenuItems(rowId, anchor);
  const editingMenuItems = (
    rowId: string,
    anchor: () => { x: number; y: number },
  ): NestedMenuItem[] => {
    if (rowId === PREFAB_ROOT_ID) {
      return [
        {
          id: "add-component",
          label: "Add Component…",
          icon: <PlusIcon />,
          testId: "prefab-row-add-component",
          onSelect: () => setAddAnchor(anchor()),
        },
      ];
    }
    const targets = selectedIds.includes(rowId) ? selectedIds : [rowId];
    const events = eventRowsFor(rowId);
    // A SceneLayerActor Class's 2D components get UMG's Wrap With and Replace With.
    const wrapIds = targets.filter((id) => id !== PREFAB_ROOT_ID);
    const replaceTarget = overlay ? componentReplaceTarget(components, rowId) : undefined;
    const hierarchyItems: NestedMenuItem[] = overlay ? [
      wrapWithMenuItem("prefab-row", wrapComponentsRefusal(components, wrapIds)?.reason ?? null, (classId) => wrapComponents(wrapIds, classId)),
      ...(replaceTarget ? [replaceWithMenuItem("prefab-row", replaceTarget.component.classId, replaceTarget.refusal?.reason ?? null,
        (classId) => replaceContainer(rowId, classId))] : []),
    ] : [];
    return [
      {
        id: "add-child-component",
        label: "Add Child Component…",
        icon: <PlusIcon />,
        testId: "prefab-row-add-child-component",
        onSelect: () => setAddAnchor(anchor()),
      },
      {
        id: "rename-component",
        label: "Rename",
        icon: <PencilIcon />,
        shortcut: keybinds.get("edit.rename")?.[0],
        testId: "prefab-row-rename",
        onSelect: () => setRenamingId(rowId),
      },
      // Copies of the component and its children, as Delete would remove them: not for the root or inherited ones.
      ...(removable(targets)
        ? [
            {
              id: "duplicate-component",
              label: "Duplicate",
              icon: <CopyPlusIcon />,
              shortcut: keybinds.get("edit.duplicate")?.[0],
              testId: "prefab-row-duplicate",
              onSelect: () => latest.current.duplicateComponents(targets),
            },
          ]
        : []),
      ...hierarchyItems,
      // Only a component with events to implement lists them; an implemented one is greyed and opens its node.
      ...(events.length > 0
        ? [
            {
              type: "submenu" as const,
              id: "component-events",
              label: "Events",
              icon: <ZapIcon />,
              testId: "prefab-row-events",
              contentTestId: "prefab-row-events-menu",
              items: events.map((row): NestedMenuItem => ({
                id: row.id,
                label: row.name,
                muted: row.overwritten,
                // An implemented one only goes to its node, which a read-only Class allows.
                disabled: readOnly && !row.overwritten,
                testId: `prefab-row-event-${row.eventType}${row.eventType === "flow.event.custom" ? `-${row.name}` : ""}`,
                onSelect: () => openComponentEvent(row),
              })),
            },
          ]
        : []),
      { type: "separator", id: "delete-separator" },
      {
        id: "delete-component",
        label: targets.length > 1 ? "Delete Selected" : "Delete",
        icon: <Trash2Icon />,
        variant: "destructive",
        disabled: !removable(targets),
        shortcut: keybinds.get("edit.delete")?.[0],
        testId: "prefab-row-delete",
        onSelect: () => latest.current.deleteSelected(),
      },
    ];
  };

  const { menu, closeMenu, openMenuAt } = useContextMenu({ items: [] });

  useKeybindCommand("edit.delete", deleteSelected, {
    enabled: removable(selectedIds),
    edits: true,
    focusWithinRef: panelRef,
  });
  useKeybindCommand("edit.duplicate", () => duplicateComponents(selectedIds), {
    enabled: removable(selectedIds) && renamingId === null,
    edits: true,
    focusWithinRef: panelRef,
  });

  const treeNodes = nodes.map((node): TreeViewNode => ({
    ...node,
    trailing: (
      <>
        {node.trailing}
        <ComponentRowMenu
          rowId={node.id}
          label={node.label}
          size={actionSize}
          onOpen={selectRowForMenu}
          items={rowMenuItems}
        />
      </>
    ),
  }));

  return (
    <PanelFrame data-testid="actor-prefab-panel">
      <div ref={panelRef} className="flex h-full min-h-0 flex-col">
        <div className="flex shrink-0 items-center gap-1 px-2 pt-0.5 pb-1.5">
          <PanelHeaderSearch
            placeholder="Search components"
            aria-label="Search components"
            value={search}
            onChange={setSearch}
            data-testid="prefab-component-search"
          />
          <PanelHeaderAction
            label={addTitle}
            edits
            onClick={(event) => setAddAnchor(anchorBelow(event.currentTarget))}
            data-testid="prefab-add-component"
          >
            <PlusIcon />
          </PanelHeaderAction>
        </div>
        <div className="min-h-0 flex-1">
          <TreeView
            aria-label="Components"
            touchRows={touchSizing}
            nodes={treeNodes}
            selectedId={selectedId}
            selectedIds={selectedIds}
            onSelect={(id, options) => {
              if (!id) return;
              const next = applyPrefabTreeSelect({
                visibleIds: nodes.map((node) => node.id),
                selectedIds,
                id,
                additive: options?.additive,
                range: options?.range,
                anchorId: rangeAnchor(selectedIds, id, options?.range),
              });
              setSelectedIds(next);
              // Prefab Root Details replace a graph node's, so picking the root
              // also leaves the canvas and Class member selection.
              if (next.length > 0) {
                setSelectedMemberId(null);
                setSelectedNodeIds([]);
              }
            }}
            onToggleExpanded={(id) =>
              setCollapsed((current) => {
                const next = new Set(current);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              })
            }
            // Search flattens the hierarchy, so a drop there would not mean what it shows.
            onReparent={search.trim() ? undefined : reparentComponent}
            // Inside the tree a drag reorders; released over the graph it adds the component's Get node instead.
            {...(ownClassId && !readOnly
              ? {
                  onExternalDrop: (id: string, clientX: number, clientY: number) => dropOnGraph(dragIdsOf(id), clientX, clientY),
                  onExternalDragMove: (id: string, clientX: number, clientY: number) => {
                    const count = dragIdsOf(id).length;
                    const allowed = count > 0 && Boolean(canvasDropApi?.containsClientPoint(clientX, clientY));
                    setDropHint({ clientX, clientY, allowed, ...(allowed && count > 1 ? { label: `Add ${count} Nodes` } : {}) });
                  },
                  onExternalDragEnd: () => setDropHint(null),
                }
              : {})}
            onActivate={(id) => frameActor(id)}
            onContextMenu={(id, x, y) => {
              selectRowForMenu(id);
              openMenuAt(x, y, rowMenuItems(id, () => ({ x, y })));
            }}
            renamingId={renamingId}
            onRenameRequest={setRenamingId}
            onRenameDone={(id, name) => {
              setRenamingId(null);
              const component = components.find((entry) => entry.id === id);
              if (name !== null && component) {
                renameComponent(id, renamedComponentName(component.classId, name));
              }
            }}
            emptyLabel="No components"
            data-testid="prefab-tree"
          />
        </div>
      </div>
      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
      <GraphDropHint hint={dropHint} />
      <MemberAccessChooser
        open={accessDrop !== null}
        anchor={accessDrop?.anchor ?? null}
        memberName={accessNames[0] ?? "Component"}
        variableCount={accessNames.length}
        countLabel="Components"
        showValidatedGet
        showSet={false}
        onOpenChange={(open) => {
          if (!open) setAccessDrop(null);
        }}
        onChoose={chooseAccess}
      />
      {deleteCheck.dialog}
      <AddComponentMenu
        open={addAnchor !== null}
        onOpenChange={(open) => {
          if (!open) setAddAnchor(null);
        }}
        anchor={addAnchor}
        onSelect={addComponent}
        projectItems={projectItems}
        overlay={overlay}
        physicsWorld={physicsWorld}
        title={addTitle}
        data-testid="prefab-add-component-catalog"
      />
    </PanelFrame>
  );
}
