import { SimulationInspector } from "./simulation-inspector";
import { ActorDefaultsGrid, GameInstanceDefaultsGrid } from "./actor-defaults-grid";
import { PrefabRootTransformGrid } from "./prefab-root-transform-grid";
import { useSimulationInspectionStore } from "../context/simulation-inspection-context";
import { ClassEffectSources } from "../components/class-effect-sources";
import { SceneLayerSwitcherFields } from "../components/scene-layer-switcher-fields";
import { normalizeClassMemberCategory, isAnimGraphDocumentKind } from "@haptic/core";
import { useMemo, useState } from "react";
import {
  ClassPicker,
  DocumentationOwnerContext,
  PanelFrame,
  PropertyGrid,
  walkAncestry,
  type ClassPickerEntry,
} from "@haptic/editor-kit";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Button } from "@haptic/ui/components/button";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter,
  AlertDialogHeader, AlertDialogTitle,
} from "@haptic/ui/components/alert-dialog";
import type { IDockviewPanelProps } from "dockview-react";
import {
  DEFAULT_COLLISION_LAYERS,
  DEFAULT_SORTING_LAYERS,
  type SerializedGraph,
} from "@haptic/core";
import {
  animCachedPoseNames,
  parseAnimGraphDocument,
} from "@haptic/anim-graph";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useValidation } from "../context/validation-context";
import { usePlayFocusedNodeId, usePlaySimulationDocumentId } from "../context/play-context";
import {
  resolveInspectorNodeId,
  useGraphEditing,
  useGraphSelection,
} from "../context/graph-editing-context";
import { animCanvasStateId, useOptionalAnimGraphEditing } from "../context/anim-graph-editing-context";
import { usePrefabEditing } from "../context/prefab-editing-context";
import { pasteComponentData } from "../lib/component-clipboard";
import { useOptionalSceneEditing } from "../context/scene-editing-context";
import { PREFAB_ROOT_ID } from "../lib/prefab-preview";
import {
  COMPONENT_GRAPH_MEMBER_CATEGORY,
  componentGraphMembers,
} from "../lib/component-graph-members";
import { classDocumentShowsPrefab, classIdFromClassAsset } from "../lib/content-browser-helpers";
import { engineClassDisplayName } from "../lib/code-members";
import { useRetainedValue } from "../lib/use-retained-value";
import { reparentParentOptions } from "../lib/reparent-class-options";
import { physicsWorldFromOpenDocuments } from "./add-component-catalog";
import {
  applyLogicGraphCommit,
  collectScriptInterfacesForPalette,
} from "../lib/logic-graph-document";
import {
  commitGraphAtLocation,
  graphAtLocation,
  LOGIC_GRAPH_LOCATION,
  type GraphLocation,
} from "../lib/graph-location";
import { logicGraphOrDefault } from "../lib/logic-graph-or-default";
import { shouldRegeneratePins } from "../services/graph-node-refresh";
import { stampDerivedFunctions } from "../services/member-reference-stamp";
import { hydrateSerializedGraphForEditor } from "../services/graph-validation";
import { classIdForGraphPath } from "../services/script-compiler";
import { spawnsOrCreates } from "../services/spawn-variables";
import { useCustomEventRename } from "./use-custom-event-rename";
import { useClassGraphs } from "../lib/use-class-graphs";
import { useAnimGraphCatalog } from "../lib/use-anim-graph-catalog";
import { animVariableLookup, stampAnimVariableNodes } from "../services/anim-variable-nodes";
import { useGlobalEventCatalog } from "../lib/use-global-event-catalog";
import { useTimelinePropertyContext } from "../context/use-timeline-clip";
import { reparentLostUses } from "../lib/reparent-impact";
import { classVariableValueRows, lineageVariables } from "../lib/class-variable-value-rows";
import type { ValueRowEditors } from "../lib/typed-value-rows";
import { useValuePicks } from "../lib/use-value-row-editors";
import { ValueRowPickers } from "../components/value-row-pickers";
import { documentComponentClassId } from "../lib/linked-scale";
import { delegateSignatureEntries } from "../lib/delegate-signatures";
import { logicGraphHostClass } from "../lib/embedded-script";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { ClassMemberDetails } from "./inspector-class-member-details";
import { PrefabComponentDetails, PrefabComponentsDetails } from "./inspector-prefab-component-details";
import { GraphNodeDetails, GraphNodesDetails } from "./inspector-graph-node-details";
import type { CommittedPinRowIds } from "./inspector-member-rows";
import { useInspectorCatalogs } from "./use-inspector-catalogs";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import { graphLocationKey, inspectorScrollMemory, sortedIdsKey } from "../lib/inspector-view-key";

const WORLD_KINDS = ["scene", "scene-layer"] as const;
const INTERFACE_KINDS = ["script-interface"] as const;

const NO_CLASSES: ClassPickerEntry[] = [];

/**
 * The Parent Class picker: the parents that keep the Class's kind, from the same tree New Asset lists. They cover
 * every project Class, so they are listed only while it is open; closed, it keeps the last list as it fades out.
 */
function ReparentClassPicker({ open, classId, classAssets, classNameOf, parentOf, ...picker }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  classAssets: Parameters<typeof reparentParentOptions>[1];
  classNameOf: (id: string) => string;
  parentOf: (id: string) => string | null;
  onPick: (classId: string | null) => void;
  "data-testid": string;
}) {
  const classes = useRetainedValue(open ? reparentParentOptions(classId, classAssets, parentOf).map(({ id, group }): ClassPickerEntry => ({
    id,
    name: group === "Engine" ? engineClassDisplayName(id) : classNameOf(id),
    group,
    ancestry: walkAncestry(id, parentOf),
  })) : null, NO_CLASSES);
  return <ClassPicker {...picker} open={open} title="Parent Class" allowNone={false} classes={classes} />;
}

export function InspectorPanel(props: IDockviewPanelProps) {
  const { documentId } = useDocumentWorkspace();
  const simulationDocumentId = usePlaySimulationDocumentId();
  const store = useSimulationInspectionStore();
  return store && simulationDocumentId === documentId
    ? <SimulationInspector store={store} panel={props} scrollView={inspectorScrollMemory(documentId, "inspector")} />
    : <AuthoringInspectorPanel {...props} />;
}

const NO_PARENT_CHANGE = { classId: "Actor", uses: 0 };

function AuthoringInspectorPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const documentActions = useDocumentActions();
  const { reparentClassDocument } = documentActions;
  const { projectDocument } = useProjectState();
  const { assetRegistry, registryEpoch } = useRegistryState();
  // The open world Scene or Scene Layer sets the physics world.
  const worldDocuments = useOpenDocumentsOfKinds(WORLD_KINDS);
  const { focusDiagnostic } = useValidation();
  const focusedNodeId = usePlayFocusedNodeId();
  const { activeFunctionId } = useGraphEditing();
  const { selectedNodeIds, selectedMemberId } = useGraphSelection();
  const animEditing = useOptionalAnimGraphEditing();
  // The Animation Graph canvas the Inspector follows: its State Machine side or the Animation Object script.
  const animCanvas = animEditing?.canvas ?? "stateMachine";
  const {
    selectedId: prefabSelectedId,
    selectedIds: prefabSelectedIds,
    components: prefabComponents,
    inheritedComponents,
    updateComponent,
    editComponent,
    updateComponentTransform,
    setComponentCategory,
    batchComponentEdits,
  } = usePrefabEditing();
  const viewportMode = useOptionalSceneEditing()?.viewportMode ?? "3d";
  const [parentClassPickOpen, setParentClassPickOpen] = useState(false);
  const [selectedScriptPin, selectScriptPin] = useState<string | null>(null);
  const [parentClassError, setParentClassError] = useState<string | null>(null);
  /** A picked parent that lacks members the Class uses, until it is confirmed; the closing dialog keeps its text. */
  const [parentChange, setParentChange] = useState<{ classId: string; uses: number } | null>(null);
  const shownParentChange = useRetainedValue(parentChange, NO_PARENT_CHANGE);
  const [classPinPick, setClassPinPick] = useState<{
    pinId: string;
    constraintClassId: string;
  } | null>(null);
  const [assetPinPick, setAssetPinPick] = useState<{
    pinId: string;
    assetType: string;
    allowedTypes: string[];
  } | null>(null);
  const [eventPinRowIds, setEventPinRowIds] = useState<CommittedPinRowIds | null>(null);
  /** Command parameter row ids from the last commit, as for member pins. */
  const [commandRowIds, setCommandRowIds] = useState<{
    nodeId: string;
    parameters: string;
    ids: string[];
  } | null>(null);

  const doc = useOpenDocument(documentId);
  const docPath = doc?.ref.path;
  const catalogs = useInspectorCatalogs(docPath, doc?.ref.kind);
  const {
    indexed,
    parentClass,
    parentOf,
    interfaceAssets,
    pickerAssets,
    objectClassEntries,
    classAssets,
    dataAssets,
    enumMembers,
    typeSchemas,
    typeAssets,
    assetLabel,
    assetType,
    fontHasFacetype,
    fontHasMsdfJson,
    fontHasMsdfPng,
    fontPixelSize,
    defaultFontGuid,
  } = catalogs;
  // Each Class asset's own name by class id; the first file of a shared id wins.
  const classAssetNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const asset of classAssets) {
      const id = classIdFromClassAsset(asset);
      if (!names.has(id)) names.set(id, asset.header.name);
    }
    return names;
  }, [classAssets]);
  // Class Defaults are typed values, edited with the catalogs the graph's own rows use.
  const valuePicks = useValuePicks();
  const { onPick: onPickValue } = valuePicks;
  const valueRowEditors = useMemo((): ValueRowEditors => ({
    schemas: typeSchemas,
    enumMembers,
    assetEntries: pickerAssets.map((asset) => ({ id: asset.guid, name: asset.name, type: asset.type, path: asset.path })),
    classEntries: objectClassEntries,
    onPick: onPickValue,
  }), [enumMembers, objectClassEntries, onPickValue, pickerAssets, typeSchemas]);
  // Open Class and Script Interface tabs' unsaved content feeds pin hydration.
  const classGraphs = useClassGraphs();
  const { classLabel } = useTimelinePropertyContext();
  const interfaceDocuments = useOpenDocumentsOfKinds(INTERFACE_KINDS);
  const globalEvents = useGlobalEventCatalog();
  const animGraphs = useAnimGraphCatalog();
  const graphHost = logicGraphHostClass(doc?.ref.kind, docPath, indexed, classIdForGraphPath);
  const graphClassId = graphHost.classId;
  const parsedAnim = useMemo(
    () =>
      isAnimGraphDocumentKind(doc?.ref.kind)
        ? parseAnimGraphDocument(doc.content)
        : null,
    [doc?.content, doc?.ref.kind],
  );
  const openRuleId = animCanvas === "stateMachine"
    ? animEditing?.openTransitionId ?? null
    : null;
  const ruleTransition =
    openRuleId && parsedAnim
      ? (parsedAnim.stateMachine.transitions.find((transition) => transition.id === openRuleId) ?? null)
      : null;
  // A state's graph in its own tab, while that tab has the Inspector.
  const animStateId = animCanvasStateId(animCanvas);
  const poseState = animStateId && parsedAnim
    ? parsedAnim.stateMachine.states.find((row) => row.id === animStateId) ?? null
    : null;
  const poseSource = poseState?.stateGraph ?? null;
  const animDimension = doc?.ref.kind === "anim-graph-2d" ? "2d" : "3d";
  const animClipGraph = useMemo(
    () => poseState && parsedAnim
      ? { dimension: animDimension, skeletonGuid: parsedAnim.skeletonGuid, cachedPoses: animCachedPoseNames(parsedAnim.stateMachine) } as const
      : null,
    [animDimension, parsedAnim, poseState],
  );
  // The graph the Inspector edits: a state's graph or a transition rule in its own tab, else the document's logic graph.
  const ruleTransitionId = ruleTransition?.id ?? null;
  const poseStateId = poseSource ? poseState?.id ?? null : null;
  const graphLocation = useMemo<GraphLocation>(
    () => poseStateId ? { graph: "anim-state", stateId: poseStateId }
      : ruleTransitionId ? { graph: "anim-rule", transitionId: ruleTransitionId }
        : LOGIC_GRAPH_LOCATION,
    [poseStateId, ruleTransitionId],
  );
  // A script never edited has no saved graph; its seeded default events can be inspected and edited all the same.
  const hostParentClass = graphHost.parentClass;
  const hostAssetType = indexed?.header.type;
  const docKind = doc?.ref.kind;
  const docContent = doc?.content;
  const graph = useMemo(
    () => graphLocation.graph === "logic"
      ? logicGraphOrDefault(
          docKind === undefined ? null : { ref: { kind: docKind }, content: docContent },
          { parentClass: hostParentClass, parentOf, assetType: hostAssetType },
        )
      : graphAtLocation(docKind ?? "", docContent, graphLocation),
    [docContent, docKind, graphLocation, hostAssetType, hostParentClass, parentOf],
  );
  const persistGraph = (next: SerializedGraph) => {
    if (!doc) return;
    // A member chosen on an Anim Graph Variable node is stored with its Enum.
    const typed = graphLocation.graph === "logic" ? stampAnimVariableNodes(next, animVariableLookup({
      animGraphs, classId: graphClassId, components: next.components, otherClassGraphs: classGraphs, parentOf,
    })) : next;
    const commit = commitGraphAtLocation(doc.ref.kind, doc.content, graphLocation, graph, typed);
    if (commit) applyLogicGraphCommit(documentActions, documentId, commit);
  };
  // Rename Event opens the event node's inline header rename in the Event Graph.
  const renameEvent = useCustomEventRename();
  const inspectGraph = useMemo(() => {
    if (!graph) return null;
    if (!activeFunctionId) return graph;
    const slice = graph.functionGraphs?.[activeFunctionId];
    if (!slice) return graph;
    return { ...graph, nodes: slice.nodes, edges: slice.edges };
  }, [activeFunctionId, graph]);

  const selectedMember =
    graph && selectedMemberId
      ? (graph.members ?? []).find((member) => member.id === selectedMemberId)
      : undefined;

  const selectedSerializedNode = useMemo(() => {
    if (!inspectGraph || selectedMember) return null;
    const id = resolveInspectorNodeId(
      selectedNodeIds,
      focusDiagnostic?.nodeId,
      focusedNodeId,
    );
    if (!id) return null;
    return inspectGraph.nodes.find((node) => node.id === id) ?? null;
  }, [
    focusDiagnostic?.nodeId,
    focusedNodeId,
    inspectGraph,
    selectedMember,
    selectedNodeIds,
  ]);
  // Several selected nodes share one Inspector: the rows they all have.
  const selectedSerializedNodes = useMemo(() => {
    if (!inspectGraph || selectedMember || selectedNodeIds.length < 2) return [];
    const byId = new Map(inspectGraph.nodes.map((node) => [node.id, node]));
    return selectedNodeIds.flatMap((id) => byId.get(id) ?? []);
  }, [inspectGraph, selectedMember, selectedNodeIds]);
  const multiNode = selectedSerializedNodes.length > 1;
  const needsPinHydration = (multiNode ? selectedSerializedNodes : selectedSerializedNode ? [selectedSerializedNode] : [])
    .some((node) =>
      // Rebuilt from what they name, as the canvas does: the pins stored with the node can be older than that. A Save
      // Game field node keeps the stored type here: the Inspector does not load the project's Save Game.
      shouldRegeneratePins(node.type) ||
      node.type === "tags.select" ||
      !Array.isArray(node.data.__pins) ||
      node.data.__pins.length === 0);
  // Reuse editor metadata when present. Loaded graphs without pins share one
  // hydrated view across selection changes; edits still persist the raw graph.
  const hydratedInspectGraph = useMemo(() => {
    if (!needsPinHydration || !graph) return null;
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const scriptInterfaces = collectScriptInterfacesForPalette({
      assets: assetRegistry?.list() ?? [],
      openDocuments: interfaceDocuments,
    });
    // Overrides and interface implementations have the pins of what they override or implement, as on the canvas.
    const stamped = stampDerivedFunctions(graph, { classId: graphClassId, otherClassGraphs: classGraphs, parentOf, scriptInterfaces });
    const slice = activeFunctionId ? stamped.functionGraphs?.[activeFunctionId] : undefined;
    return hydrateSerializedGraphForEditor(slice ? { ...stamped, nodes: slice.nodes, edges: slice.edges } : stamped, undefined, {
      parentOf,
      structs: typeSchemas.structs,
      dataDefinitions: typeSchemas.dataDefinitions,
      enums: typeSchemas.enums,
      dataAssets,
      classId: graphClassId,
      otherClassGraphs: classGraphs,
      functionGraphs: stamped.functionGraphs,
      functionId: activeFunctionId ?? undefined,
      scriptInterfaces,
      globalEvents,
      animGraphs,
    });
  }, [
    activeFunctionId,
    animGraphs,
    assetRegistry,
    classGraphs,
    globalEvents,
    graph,
    graphClassId,
    interfaceDocuments,
    needsPinHydration,
    parentOf,
    registryEpoch,
    typeSchemas,
    dataAssets,
  ]);
  // Event Dispatchers of every Class, for a Delegate type's Signature: the open one first.
  const delegateSignatures = useMemo(() => {
    // The shared record is copied before the open graph joins it.
    const graphs = { ...classGraphs };
    if (graph && graphClassId) graphs[graphClassId] = graph;
    return delegateSignatureEntries(graphs, graphClassId);
  }, [classGraphs, graph, graphClassId]);
  const selectedNode = hydratedInspectGraph
    ? hydratedInspectGraph.nodes.find(
        (node) => node.id === selectedSerializedNode?.id,
      ) ?? null
    : selectedSerializedNode;
  const selectedNodes = hydratedInspectGraph
    ? selectedSerializedNodes.flatMap((selected) =>
        hydratedInspectGraph.nodes.find((node) => node.id === selected.id) ?? [])
    : selectedSerializedNodes;

  const sortingLayers =
    projectDocument?.settings.twoD?.sortingLayers ?? DEFAULT_SORTING_LAYERS;
  const collisionLayers =
    projectDocument?.settings.physics?.collisionLayers ??
    DEFAULT_COLLISION_LAYERS;
  const physicsWorld = physicsWorldFromOpenDocuments(worldDocuments);

  const selectedPrefabComponents = prefabComponents.filter(
    (component) => component.id !== PREFAB_ROOT_ID && prefabSelectedIds.includes(component.id),
  );
  // Only a component view builds these; the class ancestry walk is not free.
  const prefabDetailsProps = () => ({
    actorClassId: documentComponentClassId(doc?.ref),
    components: prefabComponents,
    inheritedComponents,
    sceneLayerClasses: objectClassEntries.filter(entry => walkAncestry(entry.id, parentOf).includes("SceneLayerActor")),
    sortingLayers,
    collisionLayers,
    collisionPresets: projectDocument?.settings.physics?.collisionPresets,
    physicsWorld,
    viewportMode,
    pickerAssets,
    parentOf,
    assetLabel,
    assetType,
    fontHasFacetype,
    fontHasMsdfJson,
    fontHasMsdfPng,
    fontPixelSize,
    defaultFontGuid,
  });

  // Each view below remembers its own scroll offset in this document's Inspector.
  const view = inspectorScrollMemory(documentId, "inspector");
  const graphView = `${graphLocationKey(graphLocation)}:${activeFunctionId ?? ""}`;

  if (selectedPrefabComponents.length > 1) {
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view(`components:${sortedIdsKey(selectedPrefabComponents.map((component) => component.id))}`)}>
        <PrefabComponentsDetails
          {...prefabDetailsProps()}
          selected={selectedPrefabComponents}
          batch={batchComponentEdits}
          onUpdate={updateComponent}
          onUpdateTransform={updateComponentTransform}
        />
      </PanelFrame>
    );
  }

  const selectedPrefabComponent =
    prefabSelectedId && prefabSelectedId !== PREFAB_ROOT_ID
      ? prefabComponents.find((component) => component.id === prefabSelectedId)
      : undefined;

  if (selectedPrefabComponent) {
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view(`component:${selectedPrefabComponent.id}`)}>
        <PrefabComponentDetails
          {...prefabDetailsProps()}
          component={selectedPrefabComponent}
          batch={batchComponentEdits}
          onUpdate={(property, value, alsoSet) =>
            updateComponent(selectedPrefabComponent.id, property, value, alsoSet)
          }
          onUpdateTransform={(transform) =>
            updateComponentTransform(selectedPrefabComponent.id, transform)
          }
          onPaste={(copied) =>
            editComponent(selectedPrefabComponent.id, (component) => pasteComponentData(component, copied))
          }
        />
      </PanelFrame>
    );
  }

  const selectedComponentMember =
    graph && !selectedMember && selectedMemberId && !openRuleId
      ? componentGraphMembers({ components: prefabComponents, assetLabel }).find(
          (member) => member.id === selectedMemberId,
        )
      : undefined;

  if (selectedComponentMember) {
    const { componentId, name, category } = selectedComponentMember;
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view(`member:${selectedComponentMember.id}`)}>
        <div
          className="flex flex-col gap-3 p-3"
          data-testid="inspector-member-component"
        >
          <div className="text-sm font-medium">{name}</div>
          <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.componentVariable}>
          <PropertyGrid
            rows={[
              {
                id: "category",
                kind: "text",
                label: "Category",
                value: category ?? "",
                onChange: () => {},
                onCommit: (next: string) => {
                  const normalized = normalizeClassMemberCategory(next) ?? "";
                  if (normalized === (category ?? "")) return;
                  setComponentCategory(
                    componentId,
                    normalized === COMPONENT_GRAPH_MEMBER_CATEGORY ? undefined : normalized,
                  );
                },
              },
            ]}
          />
          </DocumentationOwnerContext.Provider>
        </div>
      </PanelFrame>
    );
  }

  if (
    graph &&
    selectedMember &&
    !openRuleId &&
    selectedMember.kind !== "event"
  ) {
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view(`member:${selectedMember.id}`)}>
        <ClassMemberDetails
          graph={graph}
          member={selectedMember}
          interfaceAssets={interfaceAssets}
          classEntries={objectClassEntries}
          typeAssets={typeAssets}
          pickerAssets={pickerAssets}
          schemas={typeSchemas}
          enumMembers={enumMembers}
          classId={graphClassId}
          // Spawn Actor spawns Actors (Scene Layer Actors too) and Create Object plain Objects; never a Game Instance,
          // a subsystem or a Scene's or Scene Layer's script.
          spawnable={spawnsOrCreates(graphHost.parentClass, parentOf)}
          functionLibrary={walkAncestry(graphHost.parentClass ?? "Actor", parentOf).some((id) => id === "FunctionLibrary" || id === "EditorFunctionLibrary")}
          delegateSignatures={delegateSignatures}
          onChange={persistGraph}
        />
      </PanelFrame>
    );
  }

  if (prefabSelectedId === PREFAB_ROOT_ID && doc?.ref.kind === "prefab") {
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view("prefab-root")}>
        <div
          className="flex flex-col gap-2 p-3"
          data-testid="inspector-prefab-asset-root"
        >
          <p className="text-sm font-semibold text-foreground">Prefab Root</p>
          <p className="text-xs text-muted-foreground">
            Prefabs have no graph, events, variables, functions or Tick. Placed
            instances copy these components and add no per-frame logic.
          </p>
        </div>
        <PrefabRootTransformGrid documentPath={doc.ref.path} kind="prefab" viewportMode={viewportMode} />
      </PanelFrame>
    );
  }

  /**
   * A Class's own settings: Parent Class, the Scene Layer Actor Switcher fields, and its Actor Defaults or Game
   * Instance Defaults. Prefab Root shows them, and so does a Class with nothing selected.
   */
  const classSettings = (classDoc: { id: string; path: string; label: string }, classGraph: SerializedGraph) => {
    const showActorDefaults = classDocumentShowsPrefab(parentClass, parentOf);
    const defaults = classGraph.actorDefaults ?? {};
    const selfClassId = classIdFromClassAsset({
      path: classDoc.path,
      header: {
        type: indexed?.header.type ?? "Class",
        name: indexed?.header.name ?? classDoc.label,
        parentClass,
      },
    });
    // A Class asset's own name, or an engine class's display name (Game Instance, not GameInstance).
    const parentClassName = (id: string) => classAssetNames.get(id) ?? engineClassDisplayName(id);
    const changeParent = (classId: string) => void reparentClassDocument(classDoc.id, classId).then(setParentClassError);
    return (
      <>
        <FieldGroup className="px-2 pt-1.5">
          <Field className="gap-1.5">
            <FieldLabel className="font-normal text-foreground/74">Parent Class</FieldLabel>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="relative w-full justify-start px-2 text-xs font-normal pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-2 pointer-coarse:after:content-['']"
              data-testid="inspector-parent-class"
              onClick={() => {
                setParentClassError(null);
                setParentClassPickOpen(true);
              }}
            >
              {parentClassName(parentClass ?? "Actor")}
            </Button>
            {parentClassError ? (
              <FieldError data-testid="inspector-parent-class-error">
                {parentClassError}
              </FieldError>
            ) : null}
          </Field>
        </FieldGroup>
        <ReparentClassPicker
          open={parentClassPickOpen}
          onOpenChange={setParentClassPickOpen}
          classId={selfClassId}
          classAssets={classAssets}
          classNameOf={parentClassName}
          parentOf={parentOf}
          data-testid="inspector-parent-class-picker"
          onPick={(classId) => {
            if (!classId || classId === (parentClass ?? "Actor")) return;
            const uses = reparentLostUses({
              classId: selfClassId, graph: classGraph, parentId: parentClass ?? "Actor", newParentId: classId, classGraphs, parentOf,
            });
            if (uses > 0) setParentChange({ classId, uses });
            else changeParent(classId);
          }}
        />
        <AlertDialog open={parentChange !== null} onOpenChange={(open) => { if (!open) setParentChange(null); }}>
          <AlertDialogContent variant="destructive" data-testid="inspector-parent-class-confirm">
            <AlertDialogHeader>
              <AlertDialogTitle>Change Parent Class?</AlertDialogTitle>
              <AlertDialogDescription>
                {`${classDoc.label} uses members of ${parentClassName(parentClass ?? "Actor")} that ${parentClassName(shownParentChange.classId)} does not have, in ${shownParentChange.uses} ${shownParentChange.uses === 1 ? "place" : "places"}: nodes, overrides or Class Defaults. They stop working until you remove or replace them. Undo does not cover this change.`}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  if (parentChange) changeParent(parentChange.classId);
                  setParentChange(null);
                }}
              >
                Change Parent Class
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
        {walkAncestry(parentClass ?? "Actor", parentOf).includes("SceneLayerActorSwitcher") ? <SceneLayerSwitcherFields classId={selfClassId} ownDefaults properties={defaults.properties ?? {}} preview={{ documentId: classDoc.id, switcherId: PREFAB_ROOT_ID }} onChange={properties => persistGraph({ ...classGraph, actorDefaults: { ...defaults, properties } })} /> : null}
        {walkAncestry(parentClass ?? "Actor", parentOf).includes("GameInstance") ? (
          <GameInstanceDefaultsGrid
            parentClass={parentClass ?? "GameInstance"}
            defaults={classGraph.gameInstanceDefaults ?? {}}
            onChange={(gameInstanceDefaults) => persistGraph({ ...classGraph, gameInstanceDefaults })}
          />
        ) : null}
        {showActorDefaults ? (
          <PrefabRootTransformGrid documentPath={classDoc.path} kind="class" viewportMode={viewportMode} />
        ) : null}
        {showActorDefaults ? (
          <ActorDefaultsGrid
            parentClass={parentClass ?? "Actor"}
            defaults={defaults}
            onChange={(actorDefaults) => persistGraph({ ...classGraph, actorDefaults })}
          />
        ) : null}
        {(() => {
          // Class Defaults: this Class's own values for the variables it inherits, stored by member id.
          const inherited = parentClass ? lineageVariables(parentClass, classGraphs, parentOf) : [];
          const rows = classVariableValueRows({
            idPrefix: "class-defaults",
            ownerLabel: classDoc.label,
            className: parentClass ? classLabel(parentClass) ?? parentClass : "The parent Class",
            editors: valueRowEditors,
            variables: inherited,
            stored: classGraph.classDefaults,
            showAll: true,
            update: (memberId, value) => {
              const classDefaults = { ...(classGraph.classDefaults ?? {}) };
              if (value === undefined) delete classDefaults[memberId];
              else classDefaults[memberId] = value;
              const next: SerializedGraph = { ...classGraph, classDefaults };
              if (Object.keys(classDefaults).length === 0) delete next.classDefaults;
              persistGraph(next);
            },
          });
          return rows.length > 0 ? <PropertyGrid title="Class Defaults" rows={rows} data-testid="inspector-class-defaults" /> : null;
        })()}
        <ValueRowPickers editors={valueRowEditors} picks={valuePicks} />
      </>
    );
  };

  if (
    prefabSelectedId === PREFAB_ROOT_ID &&
    doc?.ref.kind === "graph" &&
    graph
  ) {
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view("class")}>
        {classSettings({ id: doc.id, path: doc.ref.path, label: doc.ref.label }, graph)}
      </PanelFrame>
    );
  }

  if (graph && multiNode && selectedNodes.length > 1) {
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view(`nodes:${graphView}:${sortedIdsKey(selectedNodes.map((node) => node.id))}`)}>
        <GraphNodesDetails
          graph={graph}
          inspectGraph={inspectGraph}
          hydratedInspectGraph={hydratedInspectGraph}
          selectedNodes={selectedNodes}
          activeFunctionId={activeFunctionId}
          catalogs={catalogs}
          persistGraph={persistGraph}
          classPinPick={classPinPick}
          setClassPinPick={setClassPinPick}
          assetPinPick={assetPinPick}
          setAssetPinPick={setAssetPinPick}
        />
      </PanelFrame>
    );
  }

  if (!graph || !selectedNode) {
    // A Class with nothing selected shows its own settings, as Prefab Root does.
    if (!openRuleId && doc?.ref.kind === "graph" && graph) {
      return (
        <PanelFrame data-testid="inspector-panel" scrollMemory={view("class")}>
          {classSettings({ id: doc.id, path: doc.ref.path, label: doc.ref.label }, graph)}
        </PanelFrame>
      );
    }
    return (
      <PanelFrame data-testid="inspector-panel" scrollMemory={view(`empty:${graphView}`)}>
        <p
          className="p-4 text-sm text-muted-foreground"
          data-testid={openRuleId ? "anim-rule-details-empty" : undefined}
        >
          {openRuleId
            ? "Select a Node"
            : "Select a graph node, class member, or prefab component to edit properties."}
        </p>
      </PanelFrame>
    );
  }

  return (
    <PanelFrame data-testid="inspector-panel" scrollMemory={view(`node:${graphView}:${selectedNode.id}`)}>
      <ClassEffectSources graph={graph} parentClass={hostParentClass} parentOf={parentOf} otherClassGraphs={classGraphs}>
      <GraphNodeDetails
        graph={graph}
        inspectGraph={inspectGraph}
        hydratedInspectGraph={hydratedInspectGraph}
        selectedNode={selectedNode}
        activeFunctionId={activeFunctionId}
        graphLocation={graphLocation}
        classId={graphClassId}
        focusBodyLine={focusDiagnostic?.bodyLine}
        catalogs={catalogs}
        persistGraph={persistGraph}
        selectedScriptPin={selectedScriptPin}
        selectScriptPin={selectScriptPin}
        onRenameEvent={renameEvent}
        classPinPick={classPinPick}
        setClassPinPick={setClassPinPick}
        assetPinPick={assetPinPick}
        setAssetPinPick={setAssetPinPick}
        eventPinRowIds={eventPinRowIds}
        setEventPinRowIds={setEventPinRowIds}
        commandRowIds={commandRowIds}
        setCommandRowIds={setCommandRowIds}
        delegateSignatures={delegateSignatures}
        animClipGraph={animClipGraph}
      />
      </ClassEffectSources>
    </PanelFrame>
  );
}
