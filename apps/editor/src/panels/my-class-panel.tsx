import { useEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AddMemberMenu,
  AssetPicker,
  ContextMenuOverlay,
  PanelFrame,
  PinTypeMenu,
  TreeFolderIcon,
  TreeView,
  PinShapeGlyph,
  TypeColorMark,
  formatEventMemberName,
  pinShapeForContainer,
  formatEventTitle,
  pinPickerColorVar,
  pinPickerShape,
  CLASS_PIN_PICKER_TYPES,
  rangeSelectTreeIds,
  useContextMenu,
  type ClassPickerEntry,
  type ContextMenuItem,
  type TreeSelectOptions,
  type TreeViewNode,
  useEditorReadOnly,
  readOnlyMenuItems,
  classTooltip,
} from "@haptic/editor-kit";
import {
  carriesLoadingPolicy,
  classMemberCategoryPath,
  isEditorGraphHost,
  isSoftLoading,
  type GraphClassMember,
  type GraphClassMemberKind,
  type SerializedGraph,
  type SerializedScene,
} from "@haptic/core";
import { isLockedEngineClassId } from "@haptic/object-model";
import { GLOBAL_EVENT_EVENT_TYPE, isEventEntryNodeType, isLatentFunctionKey } from "@haptic/scripting";
import { nextCopyName } from "@haptic/assets";
import { Alert, AlertDescription } from "@haptic/ui/components/alert";
import { Badge } from "@haptic/ui/components/badge";
import {
  addClassMember,
  addVariableAccessNode,
  blueprintSectionsForClass,
  canRenameCustomEvent,
  classAllowsMemberKind,
  ensureEventNodeOnGraph,
  isObjectInstanceVariableType,
  nativeStubId,
  nextNewMemberName,
  variableFieldsForPickerType,
  patchClassMember,
  removeClassMember,
  renameCustomEvent,
  canDropClassMember,
  completeClassMemberDrop,
  declaredMember,
  dropVariableBinding,
  droppedRowsNotice,
  resolveClassMemberDrop,
  valueGetDropFor,
  addOwnedActorGetNode,
  sceneActorRows,
  SCENE_ACTORS_FOLDER_KEY,
  SCENE_ACTORS_FOLDER_LABEL,
  type ClassMemberDropRow,
  type DispatcherDropAction,
  type GraphDropPoint,
  type OwnedActorGetTarget,
  type SceneActorRow,
  type ValueGetDrop,
  type VariableAccessKind,
} from "../lib/class-members";
import { ownedActorsOfScene } from "../lib/owned-actor-gets";
import {
  canCopyClassMembers,
  classAncestorGraphs,
  copyClassMembers,
  pasteClassMembers,
  skippedMembersNotice,
  type ClassMemberClipboard,
  type ClassMemberCopyRow,
} from "../lib/class-member-clipboard";
import { MemberAccessChooser } from "../components/member-access-chooser";
import { DispatcherActionChooser } from "../components/dispatcher-action-chooser";
import { useDeleteWithReferenceCheck } from "../components/use-delete-with-reference-check";
import { addDispatcherNodes } from "../lib/class-member-nodes";
import { spawnInView } from "../lib/class-member-view-spawn";
import { classMemberReferenceTargets } from "../lib/class-member-references";
import { PlusIcon } from "lucide-react";
import { GraphDropHint, NodeKindIcon, nodeKind, type GraphDropHintState, type NodeKind } from "@haptic/graph-ui";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import { useValidation } from "../context/validation-context";
import { useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import { useWatchStore } from "../context/watch-store-context";
import { defaultNodeRegistry, editorLatentFunctions } from "../services/graph-validation";
import { embeddedScriptHost, logicGraphHostClass } from "../lib/embedded-script";
import { classIdForGraphPath } from "../services/script-compiler";
import { IconActionButton } from "../components/icon-action-button";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { subclassClassEntries } from "../lib/component-property-rows";
import { classAssetLabels } from "../lib/class-asset-lookup";
import { classParentLookup } from "../lib/content-browser-helpers";
import {
  collectScriptInterfacesForPalette,
  applyLogicGraphCommit,
  commitLogicGraph,
} from "../lib/logic-graph-document";
import { logicGraphOrDefault } from "../lib/logic-graph-or-default";
import {
  collectOverridableEventRows,
  implementComponentEvent,
  collectOverridableFunctionRows,
} from "../lib/overridable-functions";
import { addParentFunctionCall } from "../lib/parent-function-call";
import { componentGraphMembersForClass } from "../lib/component-graph-members";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { useClassGraphsWithEngineBases } from "../lib/use-class-graphs";
import { engineScriptInterfaceAssets } from "../lib/engine-script-interfaces";
import {
  EVENT_GRAPH_PANEL_ID,
  openFunctionGraphPanel,
} from "../shell/function-graph-panels";

const INTERFACE_KINDS = ["script-interface"] as const;

export type MyClassMember = {
  kind: "variable" | "function" | "event" | "interface" | "dispatcher";
  name: string;
  detail?: string;
  inherited?: boolean;
  /** Declaring parent class id when `inherited` is set. */
  inheritedFrom?: string;
  /** An inherited row's declaration on that parent: `detail` is only the row's id, so nodes bind to this member. */
  declaration?: GraphClassMember;
  eventType?: string;
  typeId?: string;
  typeClassId?: string;
  container?: string;
  functionId?: string;
  assetGuid?: string;
  pins?: import("@haptic/core").GraphClassMemberPin[];
  /** Functions: Pure. */
  pure?: boolean;
  /** Functions: implements a Script Interface method. */
  interfaceImplementation?: boolean;
  /** Functions: waits (Delay or another latent node, directly or through a Call). */
  latent?: boolean;
  componentId?: string;
  /** Class tree folder path; `|` separates subcategories. */
  category?: string;
  /** A read-only Scene Actors row of a Scene or Scene Layer Script: not a member, drops as Get <Actor>. */
  sceneActor?: OwnedActorGetTarget;
  /** Variables: a Soft (Load on Demand) asset or Class reference, drawn with a dashed mark like its pins. */
  soft?: boolean;
};

export type MyClassPanelProps = IDockviewPanelProps;

/** The Class tree row id of a member. */
function rowIdOf(member: MyClassMember): string {
  return member.detail ?? `${member.kind}-${member.name}`;
}

function dropRowOf(member: MyClassMember): ClassMemberDropRow {
  return {
    id: rowIdOf(member),
    kind: member.kind,
    name: member.name,
    eventType: member.eventType,
    inherited: member.inherited,
    inheritedFrom: member.inheritedFrom,
    ...(member.declaration ? { declaration: member.declaration } : {}),
    pins: member.pins,
    ...(member.pure ? { pure: true } : {}),
    typeId: member.typeId,
    typeClassId: member.typeClassId,
    componentId: member.componentId,
    ...(member.sceneActor ? { sceneActor: member.sceneActor } : {}),
  };
}

/** Scene Actors rows as tree members: object references typed as each actor's Class. */
function sceneActorMembers(rows: readonly SceneActorRow[]): MyClassMember[] {
  return rows.map((row) => ({
    kind: "variable",
    name: row.name,
    detail: row.id,
    typeId: "object",
    typeClassId: row.classId,
    sceneActor: { actorId: row.actorId, actorName: row.name, actorClassId: row.classId },
  }));
}

/** How long a floating notice stays up. */
const NOTICE_MS = 4000;

function sectionsForTree(
  activeFunctionId?: string | null,
  options?: MembersForGraphOptions,
) {
  return blueprintSectionsForClass({
    parentClass: options?.parentClass,
    parentOf: options?.parentOf,
    activeFunctionId,
    assetType: options?.assetType,
  });
}

export type MembersForGraphOptions = {
  parentClass?: string | null;
  parentOf?: (id: string) => string | null | undefined;
  parentGraphs?: Record<string, SerializedGraph>;
  assetType?: string | null;
  classId?: string;
  /** A project Class's name (`classAssetLabels`), for the rows that say which Class a member comes from. */
  classNameOf?: (classId: string) => string | undefined;
  scriptInterfaces?: import("../lib/logic-graph-document").ScriptInterfaceCatalogEntry[];
};

/** Body name for a custom/native event node (no leading "Event "). */
function eventMemberBodyName(node: SerializedGraph["nodes"][number]): string {
  const named = node.data.name;
  if (typeof named === "string" && named.trim()) {
    return formatEventMemberName(named);
  }
  const title = node.data.title;
  if (typeof title === "string" && title.trim()) {
    return formatEventMemberName(title);
  }
  const catalog = defaultNodeRegistry().get(node.type)?.title;
  if (catalog) return formatEventMemberName(catalog);
  const typeName = node.type.startsWith("flow.event.")
    ? node.type.slice("flow.event.".length)
    : node.type;
  return formatEventMemberName(typeName);
}

/** Call Custom Event / Call Parent are canvas nodes, not Class Events members. */
function isFlowEventCallNode(type: string): boolean {
  return type === "flow.event.call" || type === "flow.event.callParent";
}

/** Display label for Class Events tree (native stubs keep Event … titles). */
function eventDisplayName(node: SerializedGraph["nodes"][number]): string {
  if (node.type === "flow.event.custom") {
    return eventMemberBodyName(node);
  }
  const title = node.data.title;
  if (typeof title === "string" && title.trim()) {
    // A Global Event's receiver is titled Global <Name>, as its node is.
    return node.type === GLOBAL_EVENT_EVENT_TYPE ? title.trim() : formatEventTitle(title);
  }
  const named = node.data.name;
  if (typeof named === "string" && named.trim()) {
    return formatEventTitle(named);
  }
  const catalog = defaultNodeRegistry().get(node.type)?.title;
  if (catalog) return formatEventTitle(catalog);
  const typeName = node.type.startsWith("flow.event.")
    ? node.type.slice("flow.event.".length)
    : node.type;
  return formatEventTitle(typeName);
}

function variablePickerType(member: Pick<MyClassMember, "typeId" | "typeClassId">): string {
  return member.typeId === "struct" && member.typeClassId === "engine:TagContainer" ? "tagContainer" : member.typeId ?? "float";
}

function memberIcon(member: MyClassMember) {
  if (member.kind === "variable") {
    const shape = pinShapeForContainer(member.container);
    const color = pinPickerColorVar(variablePickerType(member));
    const testId = `class-var-type-${member.detail ?? member.name}`;
    if (shape === "circle" && member.soft) {
      return <PinShapeGlyph shape="circle" soft connected color={color} size={12} data-testid={testId} />;
    }
    return shape === "circle" ? (
      <TypeColorMark colorVar={color} shape={pinPickerShape(variablePickerType(member))} data-testid={testId} />
    ) : (
      <PinShapeGlyph shape={shape} connected color={color} size={12} data-testid={testId} />
    );
  }
  return <NodeKindIcon kind={memberNodeKind(member)} className="size-4" decorative />;
}

/** The kind a member's nodes show left of their titles, so its row shows the same icon. */
function memberNodeKind(member: MyClassMember): NodeKind {
  if (member.kind === "event") {
    const kind = member.eventType ? nodeKind({ nodeType: member.eventType }) : "event";
    return kind === "input-event" || kind === "global-event" ? kind : "event";
  }
  if (member.kind === "function") {
    if (member.interfaceImplementation) return "interface";
    if (member.pure) return "pure";
    return member.latent ? "latent" : "function";
  }
  return member.kind === "dispatcher" ? "dispatcher" : "interface";
}

function inheritedMembers(
  options: MembersForGraphOptions | undefined,
): MyClassMember[] {
  if (!options?.parentGraphs) return [];
  const parentOf = options.parentOf;
  const chain: string[] = [];
  let current = options.parentClass ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current)) {
    seen.add(current);
    chain.push(current);
    current = parentOf?.(current) ?? null;
  }
  const rows: MyClassMember[] = [];
  const seenKeys = new Set<string>();
  const push = (row: MyClassMember) => {
    const key = `${row.kind}:${row.name}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    rows.push(row);
  };
  for (const className of chain) {
    const parentGraph = options.parentGraphs[className];
    if (!parentGraph) continue;
    for (const member of parentGraph.members ?? []) {
      if (member.kind === "variable" && member.functionId) continue;
      if (member.kind === "event") continue;
      if (
        member.kind === "variable" ||
        member.kind === "function" ||
        member.kind === "dispatcher" ||
        member.kind === "interface"
      ) {
        push({
          kind: member.kind,
          name: member.name,
          detail: nativeStubId(`${member.kind}:${className}:${member.name}`),
          inherited: true,
          inheritedFrom: className,
          declaration: member,
          ...(member.typeId ? { typeId: member.typeId } : {}),
          ...(member.typeClassId ? { typeClassId: member.typeClassId } : {}),
          ...(member.container && member.container !== "single"
            ? { container: member.container }
            : {}),
          ...(member.assetGuid ? { assetGuid: member.assetGuid } : {}),
          ...(member.pins ? { pins: member.pins } : {}),
          ...functionFlags(member),
          ...softFlag(member),
          ...(member.category ? { category: member.category } : {}),
        });
      }
    }
  }
  return rows;
}

/** A Soft asset or Class variable's row mark is dashed, as its pins are. */
function softFlag(member: GraphClassMember): Pick<MyClassMember, "soft"> {
  return member.kind === "variable" && isSoftLoading(member) && carriesLoadingPolicy(member) ? { soft: true } : {};
}

/** The function flags a Class tree row shows with its kind icon. */
function functionFlags(member: GraphClassMember): Pick<MyClassMember, "pure" | "interfaceImplementation"> {
  if (member.kind !== "function") return {};
  return {
    ...(member.pure === true ? { pure: true } : {}),
    ...(member.implementsInterface ? { interfaceImplementation: true } : {}),
  };
}

function isClassTreeEventNode(type: string): boolean {
  if (isFlowEventCallNode(type)) return false;
  return isEventEntryNodeType(type) || type.startsWith("flow.event.") || type.startsWith("bt.event.");
}

/**
 * Members the current graph declares. Events come from canvas nodes that are
 * on the graph; unused natives and inherited customs stay in Events +.
 */
export function membersForGraph(
  graph: SerializedGraph | null,
  options?: MembersForGraphOptions,
): MyClassMember[] {
  if (!graph) return [];
  const declared = (graph.members ?? [])
    .filter((member) => member.kind !== "event")
    .map((member) => ({
      kind: member.kind,
      name: member.name,
      detail: member.id,
      ...(member.typeId ? { typeId: member.typeId } : {}),
      ...(member.typeClassId ? { typeClassId: member.typeClassId } : {}),
      ...(member.container && member.container !== "single"
        ? { container: member.container }
        : {}),
      ...(member.functionId ? { functionId: member.functionId } : {}),
      ...(member.assetGuid ? { assetGuid: member.assetGuid } : {}),
      ...(member.pins ? { pins: member.pins } : {}),
      ...functionFlags(member),
      ...softFlag(member),
      ...(member.category ? { category: member.category } : {}),
    }));
  const declaredKeys = new Set(
    declared.map((member) => `${member.kind}:${member.name}`),
  );
  const events: MyClassMember[] = [];
  for (const node of graph.nodes) {
    if (!isClassTreeEventNode(node.type)) continue;
    events.push({
      kind: "event",
      name: eventDisplayName(node),
      detail: node.id,
      eventType: node.type,
      ...(Array.isArray(node.data.pins)
        ? { pins: node.data.pins as NonNullable<MyClassMember["pins"]> }
        : {}),
    });
  }
  const inherited = inheritedMembers(options).filter(
    (row) => !declaredKeys.has(`${row.kind}:${row.name}`),
  );
  const componentRefs: MyClassMember[] = componentGraphMembersForClass({
    graph,
    classId: options?.classId,
    parentClass: options?.parentClass,
    parentOf: options?.parentOf,
    parentGraphs: options?.parentGraphs,
  }).map((member) => ({
    kind: "variable",
    name: member.name,
    detail: member.id,
    typeId: member.typeId,
    typeClassId: member.typeClassId,
    componentId: member.componentId,
    ...(member.category ? { category: member.category } : {}),
    ...(member.inheritedFrom
      ? { inherited: true, inheritedFrom: member.inheritedFrom }
      : {}),
  }));
  return withLatentFunctions([...declared, ...componentRefs, ...events, ...inherited], graph, options);
}

/** Marks the function rows whose Calls wait, as their Call nodes show it. */
function withLatentFunctions(
  members: MyClassMember[],
  graph: SerializedGraph,
  options: MembersForGraphOptions | undefined,
): MyClassMember[] {
  if (!members.some((member) => member.kind === "function" && !member.pure)) return members;
  const classId = options?.classId ?? "Object";
  const latent = editorLatentFunctions(defaultNodeRegistry(), {
    classId,
    graph,
    otherClassGraphs: options?.parentGraphs,
    parentOf: options?.parentOf,
  });
  if (latent.size === 0) return members;
  return members.map((member) =>
    member.kind === "function" && !member.pure &&
      isLatentFunctionKey(member.inheritedFrom ?? classId, member.name, latent, options?.parentOf)
      ? { ...member, latent: true }
      : member);
}

type CategoryFolder = {
  path: string;
  name: string;
  folders: Map<string, CategoryFolder>;
  members: MyClassMember[];
};

/** Section members nested into category folders, in first-seen order. */
function categoryFolderTree(members: MyClassMember[]): CategoryFolder {
  const root: CategoryFolder = { path: "", name: "", folders: new Map(), members: [] };
  for (const member of members) {
    let folder = root;
    for (const segment of classMemberCategoryPath(member.category)) {
      let child = folder.folders.get(segment);
      if (!child) {
        child = {
          path: folder.path ? `${folder.path}|${segment}` : segment,
          name: segment,
          folders: new Map(),
          members: [],
        };
        folder.folders.set(segment, child);
      }
      folder = child;
    }
    folder.members.push(member);
  }
  return root;
}

/** Collapse key for a category folder row (`section-` prefixed in the tree id). */
function categoryFolderKey(sectionId: string, path: string): string {
  return `${sectionId}|${path}`;
}

function memberTreeNode(
  member: MyClassMember,
  sectionId: string,
  depth: number,
): TreeViewNode {
  return {
    id: member.detail ?? `${sectionId}-${member.name}`,
    label: member.name,
    depth,
    hasChildren: false,
    expanded: false,
    icon: memberIcon(member),
    draggable: canDropClassMember(member),
    trailing: member.inherited ? (
      <Badge
        variant="secondary"
        className="px-1 py-0 text-[9px] leading-4"
        data-testid={`inherited-badge-${member.detail ?? member.name}`}
      >
        Inherited
      </Badge>
    ) : undefined,
  };
}

export function blueprintTreeNodes(
  members: MyClassMember[],
  collapsed: ReadonlySet<string>,
  options?: MembersForGraphOptions & {
    activeFunctionId?: string | null;
    /** Scene Actors rows, listed after the Class's own variables and categories. */
    sceneActors?: readonly MyClassMember[];
    /** Folders that start collapsed and are open only once expanded: Scene Actors. */
    expanded?: ReadonlySet<string>;
  },
): TreeViewNode[] {
  const rows: TreeViewNode[] = [];
  for (const section of sectionsForTree(options?.activeFunctionId, options)) {
    const kids = members.filter((member) => {
      if (section.id === "local-variables") {
        return (
          member.kind === "variable" &&
          member.functionId === options?.activeFunctionId
        );
      }
      if (section.kind === "variable") {
        return member.kind === "variable" && !member.functionId;
      }
      return member.kind === section.kind;
    });
    const expanded = !collapsed.has(section.id);
    rows.push({
      id: `section-${section.id}`,
      label: section.label,
      depth: 0,
      hasChildren: true,
      expanded,
      draggable: false,
    });
    if (!expanded) continue;
    const pushFolder = (folder: CategoryFolder, depth: number) => {
      for (const child of folder.folders.values()) {
        const key = categoryFolderKey(section.id, child.path);
        const childExpanded = !collapsed.has(key);
        rows.push({
          id: `section-${key}`,
          label: child.name,
          depth,
          hasChildren: true,
          expanded: childExpanded,
          icon: <TreeFolderIcon open={childExpanded} />,
          draggable: false,
        });
        if (childExpanded) pushFolder(child, depth + 1);
      }
      for (const member of folder.members) {
        rows.push(memberTreeNode(member, section.id, depth));
      }
    };
    pushFolder(categoryFolderTree(kids), 1);
    const sceneActors = options?.sceneActors ?? [];
    if (section.id === "variables" && sceneActors.length > 0) {
      const open = options?.expanded?.has(SCENE_ACTORS_FOLDER_KEY) === true;
      rows.push({
        id: `section-${SCENE_ACTORS_FOLDER_KEY}`,
        label: SCENE_ACTORS_FOLDER_LABEL,
        depth: 1,
        hasChildren: true,
        expanded: open,
        icon: <TreeFolderIcon open={open} />,
        draggable: false,
      });
      if (open) for (const actor of sceneActors) rows.push(memberTreeNode(actor, section.id, 2));
    }
  }
  return rows;
}

/** The menu items that change no Class. */
const READ_ONLY_MENU_ITEMS = ["select", "deselect", "add-watch", "remove-watch", "copy", "open-parent"];

function ClassMembersView({
  graph,
  onGraphChange,
  selectedId,
  onSelectMember,
  onFocusEventNode,
  interfaceAssets,
  objectClasses,
  membersOptions,
  activeFunctionId,
  classId,
  classPath,
  canvasDropApi,
  onOpenInherited,
  sceneActors,
  scriptName,
}: {
  graph: SerializedGraph | null;
  onGraphChange: (next: SerializedGraph) => void;
  selectedId?: string | null;
  onSelectMember?: (id: string, member: MyClassMember | undefined) => void;
  /** Focus a node in the graph just committed by the creation dialog. */
  onFocusEventNode?: (nodeId: string, name: string) => void;
  interfaceAssets?: Array<{ guid: string; name: string; type: string }>;
  /** Every Class an Object variable can be of, which Add Variable's type search finds. */
  objectClasses?: readonly ClassPickerEntry[];
  membersOptions?: MembersForGraphOptions;
  activeFunctionId?: string | null;
  classId?: string;
  /** The path of the script's asset: with it, a variable's menu adds or removes a watch. */
  classPath?: string;
  /** The name a watch gives this script: its asset's. */
  scriptName?: string;
  canvasDropApi?: GraphDropPoint | null;
  onOpenInherited?: (member: MyClassMember) => void;
  /** A Scene or Scene Layer Script's placed actors (`sceneActorRows`), from the live document. */
  sceneActors?: readonly SceneActorRow[];
}) {
  const readOnly = useEditorReadOnly();
  const watchStore = useWatchStore();
  const touchSizing = usePhoneTouchSizing();
  const keybinds = useKeybindings();
  const sessionState = useEditorSessionState();
  const treeRef = useRef<HTMLDivElement | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  // Scene Actors starts collapsed: it is open only while it is in this set.
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [interfacePickerOpen, setInterfacePickerOpen] = useState(false);
  const [accessDrop, setAccessDrop] = useState<{
    memberIds: string[];
    /** The drop point in the window, where the choice opens. */
    anchor: { x: number; y: number };
    /** The drop point in the graph. */
    position: { x: number; y: number };
    skipped: string[];
    /** Chosen first when the drop also held Event Dispatchers. */
    dispatcherAction?: DispatcherDropAction;
  } | null>(null);
  const [dispatcherDrop, setDispatcherDrop] = useState<{
    memberIds: string[];
    anchor: { x: number; y: number };
    position: { x: number; y: number };
    skipped: string[];
    variables: boolean;
  } | null>(null);
  const [dropHint, setDropHint] = useState<GraphDropHintState | null>(null);
  // The selected entries when there are several; `primary` is the one the
  // graph follows and always equals `selectedId` while this applies.
  const [multi, setMulti] = useState<{ primary: string; ids: string[] } | null>(null);
  // Where a Shift range starts: the entry last chosen without Shift.
  const anchor = useRef<string | null>(null);
  // A fresh object per notice, so a second one restarts the timer.
  const [notice, setNotice] = useState<{ message: string } | null>(null);
  const showNotice = (message: string | null) => {
    if (message) setNotice({ message });
  };
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const members = useMemo(
    () => membersForGraph(graph, membersOptions),
    [graph, membersOptions],
  );
  const actorRows = useMemo(() => sceneActorMembers(sceneActors ?? []), [sceneActors]);
  // Scene Actors rows select, drag and open menus like members, but are not members: they take no names.
  const rowById = useMemo(
    () => new Map([...members, ...actorRows].map((member) => [rowIdOf(member), member])),
    [members, actorRows],
  );
  // What a drop can place: the members and the Scene Actors rows.
  const dropRows = useMemo(() => [...members, ...actorRows].map(dropRowOf), [members, actorRows]);
  // Sections are a fresh array; recomputing them per render would rebuild every tree row.
  const treeSections = useMemo(
    () => sectionsForTree(activeFunctionId, membersOptions),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- sections read only these option fields
    [activeFunctionId, membersOptions?.parentClass, membersOptions?.parentOf, membersOptions?.assetType],
  );
  const renamableIds = useMemo(() => {
    const ids = new Set<string>();
    if (!graph) return ids;
    for (const member of graph.members ?? []) {
      // An override and an interface implementation are named after what they override or implement.
      if (member.kind === "function" ? !member.overrides && !member.implementsInterface : member.kind === "variable" || member.kind === "dispatcher") {
        ids.add(member.id);
      }
    }
    // Every locally declared custom event, with or without a member (Add Node places none).
    for (const node of graph.nodes) {
      if (canRenameCustomEvent(graph, node.id)) ids.add(node.id);
    }
    return ids;
  }, [graph]);
  const namesOfKind = (kind: GraphClassMemberKind) =>
    members.filter((member) => member.kind === kind).map((member) => member.name);
  const startRename = (id: string) => {
    if (renamableIds.has(id)) setRenamingId(id);
  };
  const finishRename = (id: string, name: string | null) => {
    setRenamingId(null);
    if (!graph || !name) return;
    // An event row is its node: the rename reaches its member; every Call names it by id.
    if (graph.nodes.some((node) => node.id === id && node.type === "flow.event.custom")) {
      const next = renameCustomEvent(graph, id, name);
      if (next !== graph) onGraphChange(next);
      return;
    }
    const member = (graph.members ?? []).find((entry) => entry.id === id);
    if (!member) return;
    const taken = members.some(
      (entry) =>
        entry.kind === member.kind &&
        entry.name === name &&
        (entry.detail ?? `${entry.kind}-${entry.name}`) !== id,
    );
    if (taken) return;
    onGraphChange(patchClassMember(graph, id, { name }, classId));
  };
  /** `objectClassId`: an Object of that Class, picked by its name. */
  const addVariable = (pickerType: string, local: boolean, objectClassId?: string) => {
    if (!graph) return;
    const next = addClassMember(
      graph,
      "variable",
      nextNewMemberName("variable", namesOfKind("variable")),
      undefined,
      {
        ...variableFieldsForPickerType(pickerType),
        ...(objectClassId === undefined ? {} : { typeClassId: objectClassId }),
        ...(local && activeFunctionId ? { functionId: activeFunctionId } : {}),
      },
    );
    onGraphChange(next);
    const added = next.members?.[next.members.length - 1];
    if (!added) return;
    onSelectMember?.(added.id, {
      kind: added.kind,
      name: added.name,
      detail: added.id,
      typeId: added.typeId,
    });
    setRenamingId(added.id);
  };
  const addVariableRef = useRef(addVariable);
  addVariableRef.current = addVariable;
  const addKind = (kind: GraphClassMemberKind) => {
    if (kind === "interface") {
      setInterfacePickerOpen(true);
      return;
    }
    // Like New Function: a generated name, renamed inline.
    if (kind === "dispatcher" && graph) {
      selectAddedMember(
        addClassMember(graph, "dispatcher", nextNewMemberName("dispatcher", namesOfKind("dispatcher"))),
        true,
      );
    }
  };
  const selectAddedMember = (next: SerializedGraph, rename = false) => {
    onGraphChange(next);
    const added = next.members?.[next.members.length - 1];
    if (added) {
      onSelectMember?.(added.id, {
        kind: added.kind,
        name: added.name,
        detail: added.id,
        typeId: added.typeId,
      });
      if (rename) setRenamingId(added.id);
    }
  };
  const overridableEventRows = useMemo(
    () =>
      collectOverridableEventRows({
        graph: graph ?? undefined,
        classId,
        parentClass: membersOptions?.parentClass,
        parentOf: membersOptions?.parentOf,
        parentGraphs: membersOptions?.parentGraphs,
        classNameOf: membersOptions?.classNameOf,
        assetType: membersOptions?.assetType,
      }),
    [classId, graph, membersOptions],
  );
  const overridableRows = useMemo(
    () =>
      collectOverridableFunctionRows({
        graph: graph ?? undefined,
        classId,
        parentOf: membersOptions?.parentOf,
        parentGraphs: membersOptions?.parentGraphs,
        classNameOf: membersOptions?.classNameOf,
        scriptInterfaces: membersOptions?.scriptInterfaces,
      }),
    [classId, graph, membersOptions],
  );
  const createEmptyFunction = () => {
    if (!graph) return;
    selectAddedMember(
      addClassMember(graph, "function", nextNewMemberName("function", namesOfKind("function"))),
      true,
    );
  };
  const pickFunction = (id: string) => {
    if (!graph) return;
    const row = overridableRows.find((entry) => entry.id === id);
    if (!row || row.overwritten) return;
    // Interface dispatch reads `implementsInterface`, not the function name, so
    // an implementation beside an unrelated function of that name takes a free one.
    const functionNames = namesOfKind("function");
    const name =
      row.kind === "interface" && functionNames.includes(row.name)
        ? nextCopyName(row.name, functionNames)
        : row.name;
    const added = addClassMember(graph, "function", name, undefined, {
      pins: row.pins,
      ...(row.pure ? { pure: true } : {}),
      implementsInterface: row.implementsInterface,
      overrides: row.overrides,
    });
    // A new override runs its parent's version, as an inherited event starts with Call <Event> Parent.
    const overrideId = row.overrides ? added.members?.at(-1)?.id : undefined;
    selectAddedMember(overrideId ? addParentFunctionCall(added, overrideId, { throughOutput: true })?.graph ?? added : added);
  };
  const createEmptyEvent = () => {
    if (!graph) return;
    const next = addClassMember(graph, "event", nextNewMemberName("event", namesOfKind("event")));
    onGraphChange(next);
    const node = next.nodes[next.nodes.length - 1];
    if (node) {
      onFocusEventNode?.(node.id, node.data.name as string);
      setRenamingId(node.id);
    }
  };
  const pickEvent = (id: string) => {
    if (!graph) return;
    const row = overridableEventRows.find((entry) => entry.id === id);
    if (!row || row.overwritten) return;
    if (row.kind === "component") {
      const result = implementComponentEvent(graph, row);
      onGraphChange(result.graph);
      if (result.nodeId) onFocusEventNode?.(result.nodeId, row.name);
      return;
    }
    const next =
      row.kind === "native"
        ? ensureEventNodeOnGraph(graph, row.eventType, { parentClassId: membersOptions?.parentClass })
        : ensureEventNodeOnGraph(graph, "flow.event.custom", {
            name: row.name,
            pins: row.pins,
            parentClassId: row.parentClassId,
            eventQualifier: row.eventQualifier ?? "Inherited",
            eventId: row.eventId,
          });
    onGraphChange(next);
    const node = next.nodes.find((entry) => {
      if (entry.type !== row.eventType) return false;
      if (row.eventType !== "flow.event.custom") return true;
      return row.eventId ? entry.data.eventId === row.eventId : entry.data.name === row.name;
    });
    if (node) onFocusEventNode?.(node.id, row.name);
  };
  const addMenuRef = useRef({ createEmptyFunction, pickFunction, createEmptyEvent, pickEvent });
  addMenuRef.current = { createEmptyFunction, pickFunction, createEmptyEvent, pickEvent };
  const spawnAccess = (
    access: VariableAccessKind,
    memberId: string | null | undefined = selectedId,
  ) => {
    const row = memberId ? rowById.get(memberId) : undefined;
    if (!graph || !memberId || row?.kind !== "variable") return;
    if (row.sceneActor) {
      if (access !== "set") onGraphChange(addOwnedActorGetNode(graph, row.sceneActor, { functionId: activeFunctionId }));
      return;
    }
    onGraphChange(
      spawnInView(graph, activeFunctionId, canvasDropApi, (position) =>
        addVariableAccessNode(graph, dropVariableBinding(graph, dropRowOf(row)), access, {
          functionId: activeFunctionId,
          classId: row.inheritedFrom ?? classId,
          position,
        })),
    );
  };
  /** **Call Event** / **Bind Event**: the dispatcher's node in the open graph, as Get / Set place a variable's. */
  const spawnDispatcher = (action: "call" | "bind", memberId: string) => {
    const row = rowById.get(memberId);
    if (!graph || row?.kind !== "dispatcher") return;
    const dropRow = dropRowOf(row);
    onGraphChange(
      spawnInView(graph, activeFunctionId, canvasDropApi, (position) =>
        addDispatcherNodes(graph, declaredMember(graph, dropRow) ?? dropRow, action, {
          functionId: activeFunctionId,
          classId: row.inheritedFrom ?? classId,
          position,
        })),
    );
  };
  const dropMembers = (ids: readonly string[], clientX: number, clientY: number) => {
    if (!graph) return;
    const result = resolveClassMemberDrop({
      graph,
      memberIds: ids,
      members: dropRows,
      clientX,
      clientY,
      canvas: canvasDropApi ?? null,
      functionId: activeFunctionId,
      classId,
    });
    if (result.kind === "spawn") {
      onGraphChange(result.graph);
      showNotice(droppedRowsNotice(result.skipped));
      return;
    }
    if (result.kind === "choose-dispatcher") {
      setDispatcherDrop({
        memberIds: result.memberIds,
        anchor: { x: clientX, y: clientY },
        position: result.position,
        skipped: result.skipped,
        variables: result.variables,
      });
      return;
    }
    if (result.kind === "choose-access") {
      setAccessDrop({
        memberIds: result.memberIds,
        anchor: { x: clientX, y: clientY },
        position: result.position,
        skipped: result.skipped,
      });
    }
  };
  const chooseDispatcherAction = (dispatcherAction: DispatcherDropAction) => {
    if (!graph || !dispatcherDrop) return;
    setDispatcherDrop(null);
    if (dispatcherDrop.variables) {
      setAccessDrop({ ...dispatcherDrop, dispatcherAction });
      return;
    }
    const completed = completeClassMemberDrop({
      graph,
      memberIds: dispatcherDrop.memberIds,
      members: dropRows,
      position: dispatcherDrop.position,
      dispatcherAction,
      functionId: activeFunctionId,
      classId,
    });
    onGraphChange(completed.graph);
    showNotice(droppedRowsNotice(dispatcherDrop.skipped, completed.skipped));
  };
  const chooseAccess = (access: VariableAccessKind) => {
    if (!graph || !accessDrop) return;
    const completed = completeClassMemberDrop({
      graph,
      memberIds: accessDrop.memberIds,
      members: dropRows,
      position: accessDrop.position,
      access,
      dispatcherAction: accessDrop.dispatcherAction,
      functionId: activeFunctionId,
      classId,
    });
    onGraphChange(completed.graph);
    showNotice(droppedRowsNotice(accessDrop.skipped, completed.skipped, access));
    setAccessDrop(null);
  };
  const nodes = useMemo(
    () =>
      blueprintTreeNodes(members, collapsed, {
        activeFunctionId,
        parentClass: membersOptions?.parentClass,
        parentOf: membersOptions?.parentOf,
        assetType: membersOptions?.assetType,
        sceneActors: actorRows,
        expanded,
      }).map((row) => {
        if (!row.id.startsWith("section-")) return row;
        const sectionId = row.id.replace(/^section-/, "");
        const section = treeSections.find((entry) => entry.id === sectionId);
        if (!section) return row;
        const kind = section.kind;
        if (
          !classAllowsMemberKind(kind, {
            parentClass: membersOptions?.parentClass,
            parentOf: membersOptions?.parentOf,
            assetType: membersOptions?.assetType,
            local: section.local === true,
          })
        ) {
          return row;
        }
        const addLabel = `Add ${section.label.replace(/s$/, "")}`;
        if (kind === "variable") {
          return {
            ...row,
            trailing: (
              <PinTypeMenu
                title={`${addLabel} Type`}
                types={CLASS_PIN_PICKER_TYPES}
                labels={{ struct: "Structure / Data Definition" }}
                onSelect={(type) => addVariableRef.current(type, section.local === true)}
                classes={objectClasses}
                onSelectClass={(classId) => addVariableRef.current("object", section.local === true, classId)}
                data-testid={`class-add-${section.id}-menu`}
              >
                <IconActionButton
                  edits
                  variant="ghost"
                  label={addLabel}
                  size={touchSizing ? "touch-icon" : "icon-sm"}
                  data-testid={`class-add-${section.id}`}
                >
                  <PlusIcon />
                </IconActionButton>
              </PinTypeMenu>
            ),
          };
        }
        if ((kind === "function" || kind === "event") && section.local !== true) {
          const event = kind === "event";
          return {
            ...row,
            trailing: (
              <AddMemberMenu
                title={addLabel}
                emptyLabel={event ? "New Event" : "New Function"}
                items={event ? overridableEventRows : overridableRows}
                onCreateEmpty={() =>
                  event
                    ? addMenuRef.current.createEmptyEvent()
                    : addMenuRef.current.createEmptyFunction()
                }
                onPick={(id) =>
                  event ? addMenuRef.current.pickEvent(id) : addMenuRef.current.pickFunction(id)
                }
                data-testid={event ? "add-event-menu" : "add-function-menu"}
              >
                <IconActionButton
                  edits
                  variant="ghost"
                  label={addLabel}
                  size={touchSizing ? "touch-icon" : "icon-sm"}
                  data-testid={`class-add-${section.id}`}
                >
                  <PlusIcon />
                </IconActionButton>
              </AddMemberMenu>
            ),
          };
        }
        return {
          ...row,
          trailing: (
            <IconActionButton
              edits
              variant="ghost"
                  label={addLabel}
              size={touchSizing ? "touch-icon" : "icon-sm"}
              data-testid={`class-add-${section.id}`}
              onClick={(event) => {
                event.stopPropagation();
                addKind(kind);
              }}
            >
              <PlusIcon />
            </IconActionButton>
          ),
        };
      }).map((row) => renamableIds.has(row.id) ? { ...row, renamable: true } : row),
    [
      activeFunctionId,
      collapsed,
      expanded,
      actorRows,
      members,
      membersOptions,
      objectClasses,
      treeSections,
      touchSizing,
      renamableIds,
      overridableRows,
      overridableEventRows,
    ],
  );

  const treeOrder = useMemo(() => {
    const order = new Map<string, number>();
    nodes.forEach((row, index) => order.set(row.id, index));
    return order;
  }, [nodes]);
  const inTreeOrder = (ids: readonly string[]) =>
    [...ids].sort(
      (left, right) => (treeOrder.get(left) ?? 1e9) - (treeOrder.get(right) ?? 1e9),
    );
  const selectionIds = useMemo(() => {
    if (multi && multi.primary === selectedId) {
      const live = multi.ids.filter((id) => rowById.has(id));
      if (live.length > 0) return live;
    }
    return selectedId ? [selectedId] : [];
  }, [multi, rowById, selectedId]);

  /**
   * Select entries; the graph follows `primary` like a single selection:
   * a function opens its tab, an event is focused, the Inspector shows it.
   * `refocus` follows it again even when it is already the primary one.
   */
  const applySelection = (ids: readonly string[], primary: string | null, refocus: boolean) => {
    if (primary === null || ids.length === 0) {
      setMulti(null);
      onSelectMember?.("", undefined);
      return;
    }
    setMulti(ids.length > 1 ? { primary, ids: [...ids] } : null);
    if (refocus || primary !== selectedId) onSelectMember?.(primary, rowById.get(primary));
  };
  /** Choose without Shift: the next range starts here. */
  const chooseEntries = (ids: readonly string[], primary: string | null, refocus: boolean) => {
    anchor.current = primary;
    applySelection(ids, primary, refocus);
  };
  const selectEntry = (id: string, options?: TreeSelectOptions) => {
    const current = selectionIds.filter((entry) => rowById.has(entry));
    if (options?.range) {
      // The range runs over the visible rows; section and folder rows are not members.
      const from = anchor.current && current.includes(anchor.current) ? anchor.current : current[current.length - 1];
      const range = rangeSelectTreeIds(
        nodes.map((row) => row.id),
        from,
        id,
      ).filter((entry) => rowById.has(entry));
      if (range.length === 0) return;
      applySelection(range, rowById.has(id) ? id : range[range.length - 1]!, true);
      return;
    }
    if (!rowById.has(id)) return;
    if (options?.additive) {
      if (!current.includes(id)) {
        chooseEntries([...current, id], id, true);
        return;
      }
      const rest = current.filter((entry) => entry !== id);
      chooseEntries(rest, rest[rest.length - 1] ?? null, false);
      return;
    }
    chooseEntries([id], id, true);
  };

  const copySource = {
    graph: graph ?? { nodes: [], edges: [] },
    classId,
    parentGraphs: membersOptions?.parentGraphs,
  };
  const copyRowsOf = (ids: readonly string[]): ClassMemberCopyRow[] =>
    inTreeOrder(ids).flatMap((id) => {
      const member = rowById.get(id);
      if (!member || member.sceneActor) return [];
      return [
        {
          id,
          kind: member.kind,
          name: member.name,
          ...(member.inherited && member.inheritedFrom ? { inheritedFrom: member.inheritedFrom } : {}),
          ...(member.componentId ? { componentId: member.componentId } : {}),
          ...(member.functionId ? { functionId: member.functionId } : {}),
        },
      ];
    });
  const canCopy = (ids: readonly string[]) =>
    Boolean(graph) && canCopyClassMembers(copyRowsOf(ids), copySource);
  const copyMembers = (ids: readonly string[]) => {
    if (!graph) return;
    const copied = copyClassMembers(copyRowsOf(ids), copySource);
    if (copied) sessionState.copyClassMembers(copied);
  };
  /** The Class's own function in the selection: the primary one, else the only one. */
  const selectedFunctionId = (): string | undefined => {
    const own = selectionIds.filter((id) => {
      const row = rowById.get(id);
      return row?.kind === "function" && !row.inherited;
    });
    return selectedId && own.includes(selectedId) ? selectedId : own.length === 1 ? own[0] : undefined;
  };
  /** Paste a snapshot into this Class; the copies become the selection. */
  const pasteCopied = (copied: ClassMemberClipboard | null, options?: { inPlace?: boolean }) => {
    if (!graph || !copied) return;
    const result = pasteClassMembers({
      graph,
      clipboard: copied,
      classId,
      takenNames: { variable: namesOfKind("variable"), function: namesOfKind("function") },
      ancestors: classAncestorGraphs({
        parentClass: membersOptions?.parentClass,
        parentOf: membersOptions?.parentOf,
        parentGraphs: membersOptions?.parentGraphs,
      }),
      eventOptions: membersOptions,
      // Local variables go into the selected function, else the one whose graph is open.
      targetFunctionId: selectedFunctionId() ?? activeFunctionId,
      // A duplicate keeps each local variable in its own function and sits after its original.
      ...(options?.inPlace ? { inPlace: true } : {}),
    });
    showNotice(skippedMembersNotice(result.skipped));
    const last = result.pasted[result.pasted.length - 1];
    if (!last) return;
    onGraphChange(result.graph);
    // The copies become the selection, so they can be dragged or copied on.
    const ids = result.pasted.map((entry) => entry.id);
    anchor.current = last.id;
    setMulti(ids.length > 1 ? { primary: last.id, ids } : null);
    if (last.kind === "event") {
      onFocusEventNode?.(last.id, last.name);
      return;
    }
    onSelectMember?.(last.id, {
      kind: last.kind,
      name: last.name,
      detail: last.id,
      ...(last.componentId ? { componentId: last.componentId } : {}),
      ...(last.functionId ? { functionId: last.functionId } : {}),
    });
  };
  const pasteMembers = () => pasteCopied(sessionState.readCopiedClassMembers());
  /** Copy and paste in one step, leaving the copied members alone. */
  const duplicateMembers = (ids: readonly string[]) => {
    if (!graph) return;
    pasteCopied(copyClassMembers(copyRowsOf(ids), copySource), { inPlace: true });
  };
  const removeMembers = (ids: readonly string[]) => {
    if (!graph) return;
    onGraphChange(
      ids.reduce(
        (next, id) => removeClassMember(next, id, { ...membersOptions, classId }),
        graph,
      ),
    );
    setMulti(null);
  };
  // The confirm can outlive this render, so Delete removes from the latest graph.
  const removeMembersRef = useRef(removeMembers);
  removeMembersRef.current = removeMembers;
  const deleteCheck = useDeleteWithReferenceCheck();
  /** Delete, asking first when something in the project references the members. */
  const deleteMembers = (ids: readonly string[]) => {
    if (!graph) return;
    const references = classMemberReferenceTargets(graph, ids.map((id) => rowById.get(id)), {
      ...membersOptions,
      classId,
    });
    const named = ids.length === 1 ? rowById.get(ids[0]!)?.name : undefined;
    deleteCheck.requestDelete({
      owner: classPath ? { path: classPath, content: graph, selfClassId: classId } : null,
      targets: references.targets,
      deletedFunctionIds: references.deletedFunctionIds,
      label: named ?? `${ids.length} Members`,
      plural: !named,
      removesOwnReferences: true,
      perform: () => removeMembersRef.current(ids),
    });
  };
  const canDelete = (ids: readonly string[]) =>
    ids.every((id) => {
      const member = rowById.get(id);
      return Boolean(member && !member.inherited && !member.componentId && !member.sceneActor);
    });

  const pasteItem = (): ContextMenuItem => ({
    id: "paste",
    label: "Paste",
    shortcut: keybinds.get("edit.paste")?.[0],
    disabled: readOnly || !graph || !sessionState.hasCopiedClassMembers(),
    testId: "class-menu-paste",
    onSelect: pasteMembers,
  });
  /** **Add Watch** / **Remove Watch** for a variable of the Class's objects (not a function's local or a component's). */
  const watchItem = (member: MyClassMember | undefined): ContextMenuItem[] => {
    if (!watchStore || !classPath || member?.kind !== "variable" || member.functionId || member.componentId || member.sceneActor) return [];
    const entry = { kind: "variable" as const, assetGuid: classPath, name: member.name, label: { className: scriptName ?? classId ?? classPath } };
    return watchStore.has(entry)
      ? [{ id: "remove-watch", label: "Remove Watch", onSelect: () => watchStore.remove(entry) }]
      : [{ id: "add-watch", label: "Add Watch", onSelect: () => watchStore.add(entry) }];
  };
  /**
   * The menu of an entry acts on the group when the entry is part of one, on
   * the entry alone otherwise. `previous` is the selection a long-press or
   * right-click on an unselected entry replaced: Select adds that entry back.
   */
  const entryMenuItems = (
    id: string,
    targets: readonly string[],
    previous: readonly string[],
  ): ContextMenuItem[] => {
    const member = rowById.get(id);
    const single = targets.length === 1;
    const items: ContextMenuItem[] = [
      ...(single && member?.kind === "variable"
        ? [
            { id: "get", label: "Get", onSelect: () => spawnAccess("get", id) },
            ...(member.componentId || member.sceneActor
              ? []
              : [{ id: "set", label: "Set", onSelect: () => spawnAccess("set", id) }]),
          ]
        : []),
      ...(single && member?.kind === "dispatcher"
        ? [
            { id: "call-event", label: "Call Event", testId: "class-menu-call-event", onSelect: () => spawnDispatcher("call", id) },
            { id: "bind-event", label: "Bind Event", testId: "class-menu-bind-event", onSelect: () => spawnDispatcher("bind", id) },
          ]
        : []),
      ...(targets.length > 1
        ? [
            {
              id: "deselect",
              label: "Deselect",
              testId: "class-menu-deselect",
              onSelect: () => {
                const rest = targets.filter((entry) => entry !== id);
                chooseEntries(rest, rest[rest.length - 1] ?? null, false);
              },
            },
          ]
        : previous.length > 0
          ? [
              {
                id: "select",
                label: "Select",
                testId: "class-menu-select",
                onSelect: () => chooseEntries([...previous, id], id, true),
              },
            ]
          : []),
      ...(single && renamableIds.has(id)
        ? [{ id: "rename", label: "Rename", onSelect: () => startRename(id) }]
        : []),
      ...(single ? watchItem(member) : []),
      ...(canCopy(targets)
        ? [
            {
              id: "copy",
              label: "Copy",
              shortcut: keybinds.get("edit.copy")?.[0],
              testId: "class-menu-copy",
              onSelect: () => copyMembers(targets),
            },
          ]
        : []),
      pasteItem(),
      ...(canCopy(targets)
        ? [
            {
              id: "duplicate",
              label: "Duplicate",
              shortcut: keybinds.get("edit.duplicate")?.[0],
              testId: "class-menu-duplicate",
              onSelect: () => duplicateMembers(targets),
            },
          ]
        : []),
      ...(canDelete(targets)
        ? [
            {
              id: "delete",
              label: "Delete",
              shortcut: keybinds.get("edit.delete")?.[0],
              testId: "class-menu-delete",
              onSelect: () => deleteMembers(targets),
            },
          ]
        : []),
      ...(single && member?.inherited && member.inheritedFrom
        ? [
            {
              id: "open-parent",
              label: "Open Parent Class",
              onSelect: () => onOpenInherited?.(member),
            },
          ]
        : []),
    ];
    return readOnly ? readOnlyMenuItems(items, READ_ONLY_MENU_ITEMS) : items;
  };

  // The tree background and the section and folder rows only paste.
  const { menu, closeMenu, openMenuAt, bind: backgroundMenu } = useContextMenu({
    items: () => [pasteItem()],
  });
  const onBackground = (event: { target: EventTarget | null }) =>
    !(event.target instanceof Element && event.target.closest('[role="treeitem"]'));

  const treeKeys = { focusWithinRef: treeRef };
  useKeybindCommand("edit.copy", () => copyMembers(selectionIds), {
    ...treeKeys,
    enabled: () => canCopy(selectionIds),
  });
  useKeybindCommand("edit.paste", pasteMembers, {
    ...treeKeys,
    edits: true,
    enabled: () => Boolean(graph) && sessionState.hasCopiedClassMembers(),
  });
  useKeybindCommand("edit.duplicate", () => duplicateMembers(selectionIds), {
    ...treeKeys,
    edits: true,
    enabled: () => canCopy(selectionIds),
  });
  // A row being renamed keeps the key: its name field edits text.
  useKeybindCommand("edit.delete", () => deleteMembers(selectionIds), {
    ...treeKeys,
    edits: true,
    enabled: () => renamingId === null && selectionIds.length > 0 && canDelete(selectionIds),
  });

  // The Get a drag of one value row would wire to an input, built once per drag and canvas.
  const valueDropRef = useRef<{ key: string; canvas: GraphDropPoint | null; value: ValueGetDrop | null } | null>(null);
  const valueDropOf = (id: string): ValueGetDrop | null => {
    if (!graph) return null;
    const ids = dragIdsOf(id);
    const key = ids.join("\0");
    const cached = valueDropRef.current;
    if (cached?.key === key && cached.canvas === canvasDropApi) return cached.value;
    const value = valueGetDropFor({ graph, memberIds: ids, members: dropRows, canvas: canvasDropApi ?? null, classId });
    valueDropRef.current = { key, canvas: canvasDropApi ?? null, value };
    return value;
  };
  const dragIdsOf = (id: string) =>
    selectionIds.includes(id) ? inTreeOrder(selectionIds) : [id];

  const accessVariables = accessDrop
    ? accessDrop.memberIds.flatMap((id) => {
        const row = rowById.get(id);
        return graph && row?.kind === "variable" && !row.sceneActor
          ? [dropVariableBinding(graph, dropRowOf(row))]
          : [];
      })
    : [];
  const droppedDispatchers = dispatcherDrop
    ? members.filter((member) => member.kind === "dispatcher" && dispatcherDrop.memberIds.includes(rowIdOf(member)))
    : [];

  return (
    <>
      <div
        ref={treeRef}
        className="h-full min-h-0"
        onContextMenu={(event) => {
          if (onBackground(event)) backgroundMenu.onContextMenu(event);
        }}
        onPointerDown={(event) => {
          if (onBackground(event)) backgroundMenu.onPointerDown(event);
        }}
        onPointerMove={backgroundMenu.onPointerMove}
        onPointerUp={backgroundMenu.onPointerUp}
        onPointerCancel={backgroundMenu.onPointerCancel}
      >
        <TreeView
          aria-label="Class Members"
          touchRows={touchSizing}
          nodes={nodes}
          selectedId={selectedId}
          selectedIds={selectionIds}
          renamingId={renamingId}
          onRenameRequest={startRename}
          onRenameDone={finishRename}
          onSelect={selectEntry}
          onToggleExpanded={(id) => {
            const sectionId = id.replace(/^section-/, "");
            const toggle = sectionId === SCENE_ACTORS_FOLDER_KEY ? setExpanded : setCollapsed;
            toggle((current) => {
              const next = new Set(current);
              if (next.has(sectionId)) next.delete(sectionId);
              else next.add(sectionId);
              return next;
            });
          }}
          onContextMenu={(id, x, y) => {
            if (!rowById.has(id)) {
              openMenuAt(x, y, [pasteItem()]);
              return;
            }
            // Holding or right-clicking an unselected entry replaces the
            // selection; on a selected one the menu acts on the whole group.
            const inGroup = selectionIds.includes(id);
            const targets = inGroup ? inTreeOrder(selectionIds.filter((entry) => rowById.has(entry))) : [id];
            const previous = inGroup ? [] : selectionIds.filter((entry) => rowById.has(entry));
            if (inGroup) {
              if (targets.length === 1) onSelectMember?.(id, rowById.get(id));
            } else {
              chooseEntries([id], id, true);
            }
            openMenuAt(x, y, entryMenuItems(id, targets, previous));
          }}
          // A drop adds nodes to the graph.
          onExternalDrop={readOnly ? undefined : (id, clientX, clientY) => {
            // Released on an input it snapped to: the Get, wired there, with no Get / Set choice.
            const value = valueDropOf(id);
            if (value && canvasDropApi?.valueDrag?.drop(clientX, clientY, value.node, value.pin.id)) return;
            dropMembers(dragIdsOf(id), clientX, clientY);
          }}
          onExternalDragMove={(id, clientX, clientY) => {
            const allowed = Boolean(canvasDropApi?.containsClientPoint(clientX, clientY));
            const count = dragIdsOf(id).filter((entry) => {
              const row = rowById.get(entry);
              return row && canDropClassMember(row);
            }).length;
            const value = valueDropOf(id);
            const snapped = Boolean(value && canvasDropApi?.valueDrag?.move(clientX, clientY, value.pin));
            setDropHint({
              clientX,
              clientY,
              allowed,
              ...(snapped && value ? { label: value.title } : allowed && count > 1 ? { label: `Add ${count} Nodes` } : {}),
            });
          }}
          onExternalDragEnd={() => {
            canvasDropApi?.valueDrag?.end();
            valueDropRef.current = null;
            setDropHint(null);
          }}
          onActivate={(id) => {
            const member = rowById.get(id);
            if (!member) return;
            if (member.inherited) {
              onOpenInherited?.(member);
              return;
            }
            onSelectMember?.(id, member);
          }}
          emptyLabel="No class members"
          data-testid="my-blueprint-tree"
        />
      </div>
      <GraphDropHint hint={dropHint} />
      {deleteCheck.dialog}
      <ContextMenuOverlay menu={menu} onClose={closeMenu} />
      {notice === null ? null : (
        <div className="pointer-events-none absolute inset-x-2 bottom-2 z-20 flex justify-center">
          <Alert role="status" className="w-auto max-w-sm shadow-md" data-testid="class-notice">
            <AlertDescription>{notice.message}</AlertDescription>
          </Alert>
        </div>
      )}
      <DispatcherActionChooser
        open={dispatcherDrop !== null}
        anchor={dispatcherDrop?.anchor ?? null}
        dispatcherName={droppedDispatchers[0]?.name ?? "Event Dispatcher"}
        dispatcherCount={droppedDispatchers.length}
        inEventGraph={!activeFunctionId}
        onOpenChange={(open) => {
          if (!open) setDispatcherDrop(null);
        }}
        onChoose={chooseDispatcherAction}
      />
      <MemberAccessChooser
        open={accessDrop !== null}
        anchor={accessDrop?.anchor ?? null}
        memberName={accessVariables[0]?.name ?? "Variable"}
        variableCount={accessVariables.length}
        showValidatedGet={accessVariables.some((variable) =>
          isObjectInstanceVariableType(variable.typeId, variable.container),
        )}
        showSet={accessVariables.some((variable) => !variable.componentId)}
        onOpenChange={(open) => {
          if (!open) setAccessDrop(null);
        }}
        onChoose={chooseAccess}
      />
      <AssetPicker
        open={interfacePickerOpen}
        onOpenChange={setInterfacePickerOpen}
        assets={interfaceAssets ?? []}
        allowedTypes={["ScriptInterface"]}
        allowNone={false}
        title="Pick Script Interface"
        onPick={(guid) => {
          if (!graph || !guid) return;
          const named =
            (interfaceAssets ?? []).find((asset) => asset.guid === guid)?.name ??
            "Interface";
          const next = addClassMember(graph, "interface", named, undefined, {
            assetGuid: guid,
          });
          onGraphChange(next);
          const added = next.members?.[next.members.length - 1];
          if (added) {
            onSelectMember?.(added.id, {
              kind: added.kind,
              name: added.name,
              detail: added.id,
            });
          }
        }}
        data-testid="class-interface-picker"
      />
    </>
  );
}

/** Class panel — My Blueprint member tree stacked under Components. */
export function MyClassPanel(props: MyClassPanelProps) {
  const dockApi = props.containerApi as MyClassPanelProps["containerApi"] | undefined;
  const { documentId } = useDocumentWorkspace();
  const documentActions = useDocumentActions();
  const { openDocument } = documentActions;
  const { assetRegistry, registryEpoch } = useRegistryState();
  const classGraphs = useClassGraphsWithEngineBases();
  const interfaceDocuments = useOpenDocumentsOfKinds(INTERFACE_KINDS);
  const { setFocusDiagnostic } = useValidation();
  const {
    canvasDropApi,
    setSelectedMemberId,
    setSelectedNodeIds,
    activeFunctionId,
    setActiveFunctionId,
  } = useGraphEditing();
  const { selectedMemberId, selectedNodeIds } = useGraphSelection();
  const selectedId = selectedMemberId ?? selectedNodeIds[0] ?? null;

  const doc = useOpenDocument(documentId);
  const persistGraph = (next: SerializedGraph) => {
    if (!doc) return;
    applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, next));
  };
  const docPath = doc?.ref.path;
  // Registry-only views follow the registry epoch, not edits of this Class.
  const { interfaceAssets, indexed, parentOf } = useMemo(() => {
    void registryEpoch;
    const assets = assetRegistry?.list() ?? [];
    return {
      interfaceAssets: assets
        .filter((asset) => asset.header.type === "ScriptInterface")
        .map((asset) => ({
          guid: asset.header.guid,
          name: asset.header.name,
          type: asset.header.type,
        })),
      indexed: assets.find((asset) => asset.path === docPath),
      parentOf: classParentLookup(assets),
    };
  }, [assetRegistry, docPath, registryEpoch]);
  // A Scene or Scene Layer edits its script as `Scene:<guid>` / `SceneLayer:<guid>`.
  const host = logicGraphHostClass(doc?.ref.kind, docPath, indexed, classIdForGraphPath);
  const className = host.classId ?? null;
  const embedded = embeddedScriptHost(doc?.ref.kind, indexed);
  // A script never edited has no saved graph: members are added to the seeded graph its Event Graph shows.
  const assetType = indexed?.header.type;
  const docKind = doc?.ref.kind;
  const docContent = doc?.content;
  const graph = useMemo(
    () => logicGraphOrDefault(
      docKind === undefined ? null : { ref: { kind: docKind }, content: docContent },
      { parentClass: host.parentClass, parentOf, assetType },
    ),
    [docContent, docKind, host.parentClass, parentOf, assetType],
  );
  const pickerInterfaceAssets = useMemo(
    () => [...engineScriptInterfaceAssets(host.parentClass, parentOf), ...interfaceAssets],
    [host.parentClass, interfaceAssets, parentOf],
  );
  // Not Object itself, which the Object type adds.
  const objectClasses = useMemo(() => {
    void registryEpoch;
    return subclassClassEntries("Object", assetRegistry?.list() ?? [], {
      editorGraph: isEditorGraphHost({ parentClass: host.parentClass, parentOf, assetType }),
    }).filter((entry) => entry.id !== "Object");
  }, [assetRegistry, assetType, host.parentClass, parentOf, registryEpoch]);
  // Parent graphs and interfaces also read open (unsaved) documents.
  const membersOptions = useMemo(() => {
    void registryEpoch;
    const assets = assetRegistry?.list() ?? [];
    return {
      classId: className ?? undefined,
      parentClass: host.parentClass,
      parentOf,
      parentGraphs: classGraphs,
      classNameOf: classAssetLabels(assets),
      assetType: indexed?.header.type,
      scriptInterfaces: collectScriptInterfacesForPalette({
        assets,
        openDocuments: interfaceDocuments,
      }),
    };
  }, [assetRegistry, className, classGraphs, host.parentClass, indexed, interfaceDocuments, parentOf, registryEpoch]);

  // A Scene or Scene Layer Script lists the actors its open (possibly unsaved) document places.
  const ownerActors = doc?.ref.kind === "scene" || doc?.ref.kind === "scene-layer"
    ? (doc.content as { actors?: SerializedScene["actors"] } | null)?.actors
    : undefined;
  const sceneActors = useMemo(
    () => sceneActorRows({ parentClass: host.parentClass }, ownerActors ? ownedActorsOfScene({ actors: ownerActors }) : undefined),
    [host.parentClass, ownerActors],
  );

  const focusEvent = (nodeId: string, name: string) => {
    documentActions.activateDockPanel(EVENT_GRAPH_PANEL_ID);
    setActiveFunctionId(null);
    setSelectedNodeIds([nodeId]);
    setFocusDiagnostic({
      severity: "info",
      code: "my-blueprint",
      message: name,
      assetGuid: doc?.ref.path ?? documentId,
      graphId: documentId,
      nodeId,
    });
  };

  return (
    <PanelFrame data-testid="my-class-panel">
      <div className="flex h-full min-h-0 flex-col">
      {className ? (
        <p
          className="shrink-0 px-3 pt-1 pb-1.5 text-xs text-muted-foreground"
          title={embedded ? undefined : classTooltip(indexed?.header.name ?? className, className)}
        >
          {embedded ? `${embedded.className} ${embedded.parentClass === "Scene" ? "Scene Script" : "Scene Layer Script"}` : indexed?.header.name ?? className}
        </p>
      ) : null}
      <div className="relative min-h-0 flex-1">
      <ClassMembersView
        graph={graph}
        selectedId={selectedId}
        activeFunctionId={activeFunctionId}
        classId={className ?? undefined}
        classPath={docPath}
        scriptName={embedded?.className ?? indexed?.header.name}
        canvasDropApi={canvasDropApi}
        interfaceAssets={pickerInterfaceAssets}
        objectClasses={objectClasses}
        membersOptions={membersOptions}
        sceneActors={sceneActors}
        onGraphChange={persistGraph}
        onFocusEventNode={focusEvent}
        onOpenInherited={(member) => {
          const from = member.inheritedFrom;
          if (!from || isLockedEngineClassId(from)) return;
          const asset = (assetRegistry?.list() ?? []).find((entry) => {
            if (entry.header.type !== "Class" && entry.header.type !== "Code") return false;
            return classIdForGraphPath(entry.path) === from;
          });
          if (!asset) return;
          // A Code parent's members open its Code tab.
          void openDocument({
            kind: asset.header.type === "Code" ? "code" : "graph",
            path: asset.path,
            label: asset.header.name,
          });
        }}
        onSelectMember={(id, member) => {
          if (!id) {
            setSelectedMemberId(null);
            return;
          }
          // Nothing to edit: like an inherited member, the Inspector shows no member.
          if (member?.inherited || member?.sceneActor) {
            setSelectedMemberId(id);
            setSelectedNodeIds([]);
            return;
          }
          if (member?.kind === "function") {
            setSelectedMemberId(id);
            if (dockApi) openFunctionGraphPanel(dockApi, id, member.name);
            setActiveFunctionId(id);
            return;
          }
          if (member?.kind === "event") {
            const eventType = member.eventType ?? "flow.event.custom";
            const existing =
              graph?.nodes.find((node) => node.id === member.detail) ??
              graph?.nodes.find((node) => {
                if (node.type !== eventType) return false;
                if (eventType !== "flow.event.custom") return true;
                return eventMemberBodyName(node) === member.name;
              });
            if (existing) {
              focusEvent(existing.id, member.name);
              return;
            }
            if (isFlowEventCallNode(eventType) || !graph) return;
            const next = ensureEventNodeOnGraph(graph, eventType, {
              name:
                eventType === "flow.event.custom"
                  ? formatEventMemberName(member.name)
                  : undefined,
              title:
                eventType === "flow.event.custom"
                  ? formatEventTitle(member.name)
                  : member.name,
              parentClassId: membersOptions?.parentClass,
              pins: member.pins,
            });
            persistGraph(next);
            const spawned = next.nodes.find((node) => {
              if (node.type !== eventType) return false;
              if (eventType !== "flow.event.custom") return true;
              return eventMemberBodyName(node) === formatEventMemberName(member.name);
            });
            if (spawned) focusEvent(spawned.id, member.name);
            return;
          }
          setSelectedMemberId(id);
        }}
      />
      </div>
      </div>
    </PanelFrame>
  );
}
