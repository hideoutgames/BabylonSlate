import { assetLocations } from "../lib/asset-locations";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPositionFreeGraphSelector } from "../lib/position-free-graph";
import { useTypeScriptStripper } from "../lib/use-typescript-stripper";
import type { IDockviewPanelProps } from "dockview-react";
import { LazyGlslCodePreview } from "../components/lazy-code-editors";
import {
  canvasNodeTitle,
  GraphEditor,
  GRAPH_DEFAULT_ZOOM,
  hasSerializedPins,
  type GraphCanvasDropApi,
  type GraphEditorProps,
  type GraphPasteElements,
  type GraphPinDrop,
  type PaletteNode,
} from "@haptic/graph-ui";
import { formatEventMemberName, PanelFrame, useColorPalettes, useEditorReadOnly, walkAncestry, type NestedMenuItem } from "@haptic/editor-kit";
import { isClassAssetType, isEditorGraphHost, type GraphClassMemberPin, type SerializedGraph, type SerializedScene, isAnimGraphDocumentKind } from "@haptic/core";
import { STRUCT_FIELD_NODE_IDS, variableTypeFromPinType, type PinType } from "@haptic/scripting";
import { parseAnimGraphDocument } from "@haptic/anim-graph";
import { animGraphEventEntries } from "../lib/anim-graph-events";
import { nextCopyName } from "@haptic/assets";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import {
  useDocumentActions,
  useRegistryState,
  useActiveDocumentState,
  useOpenDocument,
} from "../context/document-context";
import { GraphPinDefaultHostContext } from "../context/graph-pin-defaults-provider";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { usePlay } from "../context/play-context";
import { useBreakpointStore } from "../context/breakpoints-context";
import { watchablePins, watchPinMenuItems, watchPinToggleItem, type WatchablePin } from "../lib/watch-menu";
import { useWatchStore } from "../context/watch-store-context";
import type { PinWatch } from "../services/watch-store";
import { conditionPins } from "../lib/breakpoint-settings";
import { useBreakpointSettingsEditor } from "../lib/use-breakpoint-settings-editor";
import { useKeybindChord, useKeybindCommand } from "../context/keybind-context";
import { useValidation } from "../context/validation-context";
import { useGraphEditing, useGraphSelection } from "../context/graph-editing-context";
import { useEditorSessionState } from "../context/editor-session-state-context";
import { useAppSettings } from "../context/app-settings-context";
import { useGraphSessionViewport } from "../lib/graph-session-viewport";
import { applyDataGraphAssetPicks } from "../lib/data-graph";
import { placedEventNode, prepareClassGraphPaste } from "../lib/graph-paste";
import { acceptsFunctionPinDrop, addFunctionPinFromDrop } from "../lib/function-pin-drop";
import { useScriptGraphPinActions } from "../lib/use-script-graph-pin-actions";
import { useMakeContainerRetype } from "../components/use-make-container-retype";
import {
  inheritedVariableNames,
  promotePinMenuItems,
  promotePinToVariable,
  promoteTargets,
  type PromoteTarget,
} from "../lib/promote-pin-to-variable";
import {
  DEFAULT_FUNCTION_PINS,
  addClassMember,
  addSuperNode,
  adoptBoundEventSignatures,
  canRenameCustomEvent,
  convertVariableGetNode,
  renameCustomEvent,
  dispatcherEventNodeData,
  dispatcherEventPins,
  freeDispatcherEventName,
  functionLibraryShowsEventGraphEmpty,
  superNodeAvailability,
  variableGetConversion,
  EVENT_COLUMN_X,
  nextEventRowY,
} from "../lib/class-members";
import { createEventCandidates, createEventPickData } from "../lib/create-event-members";
import { CreateEventMemberPicker } from "../components/create-event-member-picker";
import { StructFieldPicker } from "../components/struct-field-picker";
import { CREATE_EVENT_NODE_TYPE_ID, isDispatcherNodeType } from "@haptic/scripting-nodes";
import {
  classMemberSymbolsFromGraphs,
  hydrateSerializedGraphForEditor,
  knownClassIdSet,
  newCustomEventPaletteNode,
  ScriptPaletteCache,
  scriptPaletteInjectorKey,
  scriptPaletteNodes,
  scriptClassesRelated,
  scriptPinCompatibility,
  scriptReroutePaletteNode,
  uniqueMemberSymbols,
  validateSerializedGraph,
  defaultNodeRegistry,
} from "../services/graph-validation";
import { stampDerivedFunctions } from "../services/member-reference-stamp";
import { addParentFunctionCall, parentFunctionCallAvailability } from "../lib/parent-function-call";
import type { HydrateGraphOptions } from "../services/graph-node-refresh";
import { refreshScriptGraphNodes } from "../services/refresh-graph-nodes";
import { isInputWired, wiredSource, wiredTargets } from "../lib/reroute-wires";
import { mathExpressionMenuItems } from "../lib/math-expression-menu";
import { nodeStateToggle, stateNodes, toggleNodeEnabledState, type NodeStateToggle } from "../lib/graph-node-states";
import { classIdForGraphPath, functionGraphExportName } from "../services/script-compiler";
import { logicGraphHostClass } from "../lib/embedded-script";
import { ownedActorsOfScene, ownedGetDiagnostics, ownedTimelineClipDispatcherSymbols, ownedTimelineClipsOfScene, refreshOwnedGetNodes } from "../lib/owned-actor-gets";
import { refreshTimelineClipNodes, timelineGraphDiagnostics, timelineScriptClassIds, timelineScriptSymbols } from "../lib/timeline-script-catalog";
import { useAnimObjectGraphRunTrace, useClassGraphRunTrace } from "../context/graph-debug-context";
import { useExtensionMenuItems } from "../components/use-extension-menu-items";
import { sceneAssetClassId } from "@haptic/object-model";
import { belongsToDocument, shouldPublishGraphDiagnostics } from "../lib/graph-diagnostics-scope";
import {
  MODEL_DOCUMENT_KINDS,
  modelSimpleColliderCounter,
  classPhysicsDiagnostics,
} from "../lib/physics-pairing-diagnostics";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { mergedPrefabViewsForGraph } from "../lib/component-graph-members";
import { classDefaultsDiagnostics, switcherEntryValueDiagnostics } from "../lib/class-variable-value-diagnostics";
import {
  applyLogicGraphCommit,
  commitLogicGraph,
} from "../lib/logic-graph-document";
import { defaultLogicGraphForHost, logicGraphOrDefault } from "../lib/logic-graph-or-default";
import { useGraphPanelCatalogs } from "./graph-panel-catalogs";
import {
  collectImplementedInterfaceContexts,
  collectParentFunctionSignatures,
} from "../lib/overridable-functions";
import {
  EVENT_GRAPH_PANEL_ID,
  openFunctionGraphPanel,
  type FunctionGraphPanelParams,
} from "../shell/function-graph-panels";
import { claimFocusRouting, graphOwningNode } from "../lib/function-graph-focus";
import { useEndFocusOnDeselect } from "../lib/use-end-focus-on-deselect";
import { ClassParticleSystemsContext } from "../context/class-particle-systems-context";
import { particleSystemGuidsOf } from "../lib/use-particle-system-parameters";
import { meshMaterialGuidsOf } from "../lib/use-material-parameter-names";
import { ClassMaterialsContext } from "../context/class-materials-context";
import { SCRIPT_GRAPH_DOCUMENTATION } from "../lib/graph-documentation";

const VALIDATION_DEBOUNCE_MS = 250;

/**
 * The Class Event Graph (`graph` panel), or one function graph when DockView
 * passes `functionId` params (`function-graph` panels).
 */
export function GraphPanel(
  props: IDockviewPanelProps<Partial<FunctionGraphPanelParams>>,
) {
  const functionId = props.params?.functionId ?? null;
  const panelApi = props.api as IDockviewPanelProps["api"] | undefined;
  const { documentId } = useDocumentWorkspace();
  const documentActions = useDocumentActions();
  const { activateDockPanel } = documentActions;
  const { assetRegistry, registryEpoch } = useRegistryState();
  const { activeDocumentId, sceneMode } = useActiveDocumentState();
  const { clearFocusedNode } = usePlay();
  const {
    setSelectedNodeIds,
    setSelectedMemberId,
    activeFunctionId: focusedFunctionId,
    setActiveFunctionId,
    releaseActiveFunctionId,
    setCanvasDropApi,
    eventRenameRequest,
    clearEventRenameRequest,
  } = useGraphEditing();
  // Several graph tabs can be mounted at once; the last focused one owns the
  // shared Class, Inspector, drop target, and diagnostics state.
  const focused = focusedFunctionId === functionId;
  const activeFunctionId = functionId;
  const { diagnostics, setDiagnostics, focusDiagnostic, setFocusDiagnostic } =
    useValidation();
  const { settings: appSettings } = useAppSettings();
  const defaultZoom = appSettings.graphDefaultZoom ?? GRAPH_DEFAULT_ZOOM;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteCacheRef = useRef(new ScriptPaletteCache());
  const clipboard = useEditorSessionState().graphClipboard("script");
  const { sessionViewport, onSessionViewportChange } = useGraphSessionViewport(
    documentId,
    activeFunctionId ?? "event",
  );

  const doc = useOpenDocument(documentId);
  const modelDocuments = useOpenDocumentsOfKinds(MODEL_DOCUMENT_KINDS);
  const docPath = doc?.ref.path;
  const indexed = useMemo(() => {
    void registryEpoch;
    return docPath === undefined ? undefined : assetRegistry?.getByPath(docPath);
  }, [assetRegistry, registryEpoch, docPath]);
  // A Scene or Scene Layer edits its embedded script as `Scene:<guid>` / `SceneLayer:<guid>`.
  const { classId, parentClass } = logicGraphHostClass(doc?.ref.kind, doc?.ref.path, indexed, classIdForGraphPath);
  const {
    parentOf,
    otherClassGraphs,
    functionLibraries,
    subsystemClasses,
    sceneDocuments,
    scriptInterfaces,
    typeAssets,
    typeSchemas,
    hierarchy,
    inputAssets,
    saveGameDefinition,
    materialDomains,
    dataAssets,
    timelineAssets,
    globalEvents,
    sceneLayerNames,
  } = useGraphPanelCatalogs();
  // A script never edited has no saved graph: the canvas, and every edit made from it, starts from the seeded
  // default graph, as the Class panel and the Inspector do (`logicGraphOrDefault`).
  const hostAssetType = indexed?.header.type;
  const docKind = doc?.ref.kind;
  const docContent = doc?.content;
  const graphContent = useMemo(
    () => logicGraphOrDefault(
      docKind === undefined ? null : { ref: { kind: docKind }, content: docContent },
      { parentClass, parentOf, assetType: hostAssetType },
    ),
    [docContent, docKind, hostAssetType, parentClass, parentOf],
  );
  // The graph as validation and member symbols see it: a node drag changes only positions, which
  // neither reads, so it keeps this object and runs neither again.
  const [selectPositionFree] = useState(() => createPositionFreeGraphSelector<typeof graphContent>());
  const positionFreeContent = selectPositionFree(graphContent);
  // A SceneScript / SceneLayerScript names its owner's actors in Get <Actor> and Get <Component> (<Actor>).
  const ownerActors = doc?.ref.kind === "scene" || doc?.ref.kind === "scene-layer"
    ? (doc.content as SerializedScene | null)?.actors
    : undefined;
  const ownedActors = useMemo(
    () => ownerActors ? ownedActorsOfScene({ actors: ownerActors }) : undefined,
    [ownerActors],
  );
  // ... and its Timeline Clips in Get <Name> Timeline Clip.
  const ownerClips = ownerActors ? (doc?.content as SerializedScene | null)?.timelineClips : undefined;
  const ownerGuid = ownerActors && classId ? classId.slice(classId.indexOf(":") + 1) : undefined;
  const ownedTimelineClips = useMemo(
    () => ownerActors && ownerGuid ? ownedTimelineClipsOfScene(ownerGuid, { timelineClips: ownerClips }) : undefined,
    [ownerActors, ownerClips, ownerGuid],
  );
  // While a Simulation follows an instance of this Class, the canvas shows what that instance ran in this graph.
  const runGraphId = activeFunctionId
    ? functionGraphExportName({
        id: activeFunctionId,
        name: graphContent?.members?.find((member) => member.id === activeFunctionId)?.name,
      })
    : "event-graph";
  const classRunTrace = useClassGraphRunTrace(doc?.ref.kind === "graph" ? doc.ref.path : undefined, classId, runGraphId);
  // An Animation Graph's Animation Object graph is compiled like a Class graph, under its own id.
  const animObjectRunTrace = useAnimObjectGraphRunTrace(
    isAnimGraphDocumentKind(doc?.ref.kind) ? doc.ref.path : undefined,
    indexed?.header.guid,
  );
  const runTrace = classRunTrace ?? animObjectRunTrace;
  const memberSymbols = useMemo(() => {
    const graphs = { ...otherClassGraphs };
    if (classId && positionFreeContent) graphs[classId] = positionFreeContent;
    return uniqueMemberSymbols([
      ...classMemberSymbolsFromGraphs(graphs, { parentOf }),
      ...ownedTimelineClipDispatcherSymbols(ownedTimelineClips ?? []),
      // Timeline Assets' re-fired events, and the dispatchers of the clips they hold.
      ...timelineScriptSymbols(timelineAssets),
    ]);
  }, [classId, positionFreeContent, otherClassGraphs, ownedTimelineClips, parentOf, timelineAssets]);
  // Keyed on the Scene class ids alone: Scene content edits never change them.
  const sceneClassIdsKey = sceneDocuments.map((scene) => sceneAssetClassId(scene.guid)).join("\n");
  const knownClassIds = useMemo(
    () =>
      knownClassIdSet(parentOf, [
        ...Object.keys(otherClassGraphs),
        ...(sceneClassIdsKey ? sceneClassIdsKey.split("\n") : []),
        // A Scene Layer script's own `SceneLayer:<guid>` class.
        ...(classId ? [classId] : []),
        // ... and its Timeline Clips' `TimelineClip:<guid>:<clip>` classes.
        ...(ownedTimelineClips ?? []).map((clip) => clip.classId),
        // Each Timeline Asset's `Timeline:<guid>` and its clips' classes.
        ...timelineScriptClassIds(timelineAssets),
      ]),
    [classId, otherClassGraphs, ownedTimelineClips, parentOf, sceneClassIdsKey, timelineAssets],
  );
  const pinCompatibility = useMemo(
    () => scriptPinCompatibility(hierarchy),
    [hierarchy],
  );
  const classesRelated = useMemo(() => scriptClassesRelated(hierarchy), [hierarchy]);
  const pinTypeNames = useMemo(() => {
    const names: Record<string, string> = {};
    for (const [guid, schema] of Object.entries(typeSchemas.structs)) {
      names[guid] = schema.name;
    }
    for (const [guid, schema] of Object.entries(typeSchemas.enums)) {
      names[guid] = schema.name;
    }
    // The Class of a Scene, Scene Layer, Timeline Asset or Timeline Clip reads as its name on a pin and in its menu.
    for (const scene of sceneDocuments) names[sceneAssetClassId(scene.guid)] = scene.name;
    for (const asset of timelineAssets ?? []) {
      names[asset.classId] = asset.name;
      for (const clip of [...asset.clips, ...asset.clipAssets]) names[clip.classId] = clip.name;
    }
    for (const clip of ownedTimelineClips ?? []) names[clip.classId] = clip.name;
    Object.assign(names, sceneLayerNames);
    return names;
  }, [ownedTimelineClips, sceneDocuments, sceneLayerNames, timelineAssets, typeSchemas]);
  const hydrateOptions = useMemo((): HydrateGraphOptions => ({
    parentOf,
    inputAssets,
    dataAssets,
    structs: typeSchemas.structs,
    dataDefinitions: typeSchemas.dataDefinitions,
    enums: typeSchemas.enums,
    classId,
    otherClassGraphs,
    functionGraphs: graphContent?.functionGraphs,
    functionId: activeFunctionId ?? undefined,
    scriptInterfaces,
    globalEvents,
    saveGameDefinition,
  }), [
    activeFunctionId,
    classId,
    dataAssets,
    globalEvents,
    graphContent?.functionGraphs,
    inputAssets,
    otherClassGraphs,
    parentOf,
    saveGameDefinition,
    scriptInterfaces,
    typeSchemas,
  ]);
  // A Scene script's owned Get nodes and Timeline Clip nodes follow the Scene and the Timeline Assets.
  const refreshOwnedNodes = useCallback((visible: SerializedGraph) => {
    const owned = ownedActors ? refreshOwnedGetNodes(visible, ownedActors, ownedTimelineClips) : visible;
    return refreshTimelineClipNodes(owned, timelineAssets);
  }, [ownedActors, ownedTimelineClips, timelineAssets]);
  const graph = useMemo(() => {
    // Overrides and interface implementations show the name and pins of what they override or implement.
    const content = graphContent
      ? stampDerivedFunctions(graphContent, { classId, otherClassGraphs, parentOf, scriptInterfaces })
      : graphContent;
    const slice =
      activeFunctionId && content?.functionGraphs?.[activeFunctionId]
        ? content.functionGraphs[activeFunctionId]
        : null;
    const visible: SerializedGraph | null = slice
      ? {
          nodes: slice.nodes,
          edges: slice.edges,
          members: content?.members,
          components: content?.components,
        }
      : content;
    return hydrateSerializedGraphForEditor(
      visible ? refreshOwnedNodes(visible) : defaultLogicGraphForHost({ parentClass, parentOf, assetType: hostAssetType }),
      defaultNodeRegistry(),
      hydrateOptions,
    );
  }, [
    activeFunctionId,
    classId,
    graphContent,
    hostAssetType,
    hydrateOptions,
    otherClassGraphs,
    parentClass,
    parentOf,
    refreshOwnedNodes,
    scriptInterfaces,
  ]);
  // Refresh Node: the nodes rebuilt by the pipeline above, forced past the pins they were saved with.
  const refreshNodes = useCallback(
    (current: SerializedGraph, nodeIds: readonly string[]) =>
      refreshScriptGraphNodes(current, nodeIds, defaultNodeRegistry(), hydrateOptions, refreshOwnedNodes),
    [hydrateOptions, refreshOwnedNodes],
  );

  const assetGuid = doc?.ref.path ?? documentId;

  // Breakpoints use the compiler's terms: the Class path and the graph's run id.
  const breakpointStore = useBreakpointStore();
  const breakpointAsset = breakpointStore && doc?.ref.kind === "graph" ? doc.ref.path : undefined;
  // Pin watches use the same terms.
  const watchStore = useWatchStore();
  const watchAsset = watchStore && doc?.ref.kind === "graph" ? doc.ref.path : undefined;
  const graphName = activeFunctionId
    ? graphContent?.members?.find((member) => member.id === activeFunctionId)?.name ?? activeFunctionId
    : "Event Graph";
  const latestGraph = useRef(graph);
  latestGraph.current = graph;
  const breakpointLabel = useCallback((nodeId: string) => {
    const node = latestGraph.current.nodes.find((candidate) => candidate.id === nodeId);
    return {
      className: classId ?? breakpointAsset ?? "",
      graphName,
      nodeTitle: node ? canvasNodeTitle(node.data, node.type) : nodeId,
    };
  }, [breakpointAsset, classId, graphName]);
  const { edit: editBreakpoint, dialog: breakpointSettingsDialog } = useBreakpointSettingsEditor(breakpointStore);
  // Edit Breakpoint… offers the node's condition pins as the graph has them now.
  const breakpoints = useMemo(() => {
    if (!breakpointStore || !breakpointAsset) return undefined;
    const edit = (nodeId: string) => {
      const { nodes, edges } = latestGraph.current;
      const data = nodes.find((candidate) => candidate.id === nodeId)?.data;
      editBreakpoint({
        location: { assetGuid: breakpointAsset, graphId: runGraphId, nodeId },
        nodeTitle: breakpointLabel(nodeId).nodeTitle,
        pins: conditionPins(hasSerializedPins(data) ? data.__pins : [],
          (pinId) => isInputWired({ nodes, edges }, nodeId, pinId)),
      });
    };
    return breakpointStore.graphView(breakpointAsset, runGraphId, breakpointLabel, { edit });
  }, [breakpointAsset, breakpointLabel, breakpointStore, editBreakpoint, runGraphId]);
  // A function graph runs under its name, so renaming a function moves its breakpoints and watches with it.
  const functionRunIds = useMemo(() => new Map(
    Object.keys(graphContent?.functionGraphs ?? {}).map((id) => [id, functionGraphExportName({
      id,
      name: graphContent?.members?.find((member) => member.id === id)?.name,
    })]),
  ), [graphContent?.functionGraphs, graphContent?.members]);
  const previousFunctionRunIds = useRef(functionRunIds);
  useEffect(() => {
    const before = previousFunctionRunIds.current;
    previousFunctionRunIds.current = functionRunIds;
    if (before === functionRunIds) return;
    for (const [id, runId] of functionRunIds) {
      const previous = before.get(id);
      if (previous === undefined || previous === runId) continue;
      const name = graphContent?.members?.find((member) => member.id === id)?.name ?? id;
      if (breakpointStore && breakpointAsset) breakpointStore.renameGraph(breakpointAsset, previous, runId, name);
      if (watchStore && watchAsset) watchStore.renameGraph(watchAsset, previous, runId, name);
    }
  }, [breakpointAsset, breakpointStore, functionRunIds, graphContent?.members, watchAsset, watchStore]);

  useEffect(() => {
    if (!panelApi) return;
    const claim = () => setActiveFunctionId(functionId);
    if (panelApi.isActive || panelApi.isVisible) claim();
    const subscriptions = [
      panelApi.onDidActiveChange((event) => {
        if (event.isActive) claim();
      }),
      panelApi.onDidVisibilityChange((event) => {
        if (event.isVisible) claim();
      }),
    ];
    return () => {
      for (const subscription of subscriptions) subscription.dispose();
      if (functionId) releaseActiveFunctionId(functionId);
    };
  }, [functionId, panelApi, releaseActiveFunctionId, setActiveFunctionId]);

  const functionMember = functionId
    ? graphContent?.members?.find((member) => member.id === functionId)
    : undefined;
  const functionMissing =
    functionId !== null &&
    graphContent !== null &&
    graphContent !== undefined &&
    !graphContent.functionGraphs?.[functionId];
  useEffect(() => {
    if (!panelApi) return;
    // A deleted function closes its tab; a rename retitles it.
    if (functionMissing) {
      panelApi.close();
      return;
    }
    const title = functionId ? functionMember?.name : undefined;
    if (title && panelApi.title !== title) panelApi.setTitle(title);
  }, [functionId, functionMember?.name, functionMissing, panelApi]);

  // A node chosen elsewhere (Session Report, project search) can live in a
  // graph whose tab is not showing: bring that tab forward so the node frames.
  const graphContentRef = useRef(graphContent);
  graphContentRef.current = graphContent;
  const containerApi = props.containerApi as
    | IDockviewPanelProps["containerApi"]
    | undefined;
  useEffect(() => {
    const nodeId = focusDiagnostic?.nodeId;
    if (!focusDiagnostic || !nodeId || !containerApi || documentId !== activeDocumentId) return;
    const content = graphContentRef.current;
    const owner = graphOwningNode(content, nodeId);
    if (!owner || !claimFocusRouting(focusDiagnostic)) return;
    if (owner.kind === "event") {
      if (functionId !== null) activateDockPanel(EVENT_GRAPH_PANEL_ID);
      // The Event Graph itself, behind another tab (Prefab).
      else if (panelApi && !panelApi.isVisible) panelApi.setActive();
    } else if (owner.functionId !== functionId) {
      const name = content?.members?.find((member) => member.id === owner.functionId)?.name;
      openFunctionGraphPanel(containerApi, owner.functionId, name ?? owner.functionId);
    }
  }, [activateDockPanel, activeDocumentId, containerApi, documentId, focusDiagnostic, functionId, panelApi]);

  const [canvasApi, setCanvasApi] = useState<GraphCanvasDropApi | null>(null);
  // A node the Class panel would drop, hydrated as this canvas hydrates its own (its pins, title and Scene names).
  const hydrateDropNode = useRef((node: SerializedGraph["nodes"][number]) => node);
  hydrateDropNode.current = (node) =>
    hydrateSerializedGraphForEditor(
      refreshOwnedNodes({
        nodes: [node],
        edges: [],
        members: graphContent?.members,
        components: graphContent?.components,
      }),
      defaultNodeRegistry(),
      hydrateOptions,
    ).nodes[0] ?? node;
  useEffect(() => {
    if (!focused) return;
    setCanvasDropApi(canvasApi ? { ...canvasApi, hydrateNode: (node) => hydrateDropNode.current(node) } : null);
    return () => setCanvasDropApi(null);
  }, [canvasApi, focused, setCanvasDropApi]);

  // Without saved content the default graph is validated; with it, the position-free content.
  const validationGraph = positionFreeContent ?? graph;
  const colorPalettes = useColorPalettes()?.palettes;
  const transformScriptBody = useTypeScriptStripper(validationGraph);
  // Edit-time validation is debounced so typing in a node does not re-run the
  // whole pass on every keystroke; save and pre-Preview sweeps are immediate.
  useEffect(() => {
    if (
      !focused ||
      !shouldPublishGraphDiagnostics({
        documentId,
        activeDocumentId,
        documentKind: doc?.ref.kind ?? "",
        sceneMode,
      })
    ) {
      return;
    }
    const handle = window.setTimeout(() => {
      const graphPayload = validationGraph;
      setDiagnostics([
        ...validateSerializedGraph(graphPayload, {
          assetGuid,
          graphId: documentId,
          hierarchy,
          classId,
          members: memberSymbols,
          knownClassIds,
          implementedInterfaces: collectImplementedInterfaceContexts({
            graph: positionFreeContent ?? undefined,
            classId,
            parentOf,
            parentGraphs: otherClassGraphs,
            scriptInterfaces,
          }),
          parentFunctionSignatures: collectParentFunctionSignatures({
            classId,
            parentOf,
            parentGraphs: otherClassGraphs,
          }),
          scriptInterfaces,
          enums: typeSchemas.enums,
          inputAssets,
          dataAssets,
          structs: typeSchemas.structs,
          dataDefinitions: typeSchemas.dataDefinitions,
          materialDomains,
          parentOf,
          otherClassGraphs,
          subsystemClasses,
          globalEvents,
          saveGameDefinition,
          transformScriptBody,
          colorPalettes,
          assetLocations: assetRegistry ? assetLocations(assetRegistry) : undefined,
          classNames: pinTypeNames,
        }),
        ...(ownedActors
          ? ownedGetDiagnostics(graphPayload, ownedActors, { assetGuid, graphId: documentId },
            doc?.ref.kind === "scene" ? "Scene" : "Scene Layer", ownedTimelineClips)
          : []),
        ...timelineGraphDiagnostics(graphPayload, timelineAssets, { assetGuid, graphId: documentId }),
        // A Class's Class Defaults and its own Actor Switcher entries, as Play checks them: a value whose variable is
        // gone or no longer takes it, or that names a deleted Enum member.
        ...(doc?.ref.kind === "graph" && classId && positionFreeContent ? (() => {
          // Messages name a project Class by its asset's name.
          const classNames = new Map((assetRegistry?.list() ?? []).flatMap((asset) =>
            isClassAssetType(asset.header.type) ? [[classIdForGraphPath(asset.path), asset.header.name] as const] : []));
          const values = { graphs: otherClassGraphs, parentOf, schemas: typeSchemas, classLabel: (id: string) => classNames.get(id) };
          const name = indexed?.header.name ?? classId;
          const anchor = { assetGuid, graphId: documentId };
          return [
            ...classDefaultsDiagnostics(positionFreeContent, name, parentClass ?? parentOf(classId), values, anchor),
            ...switcherEntryValueDiagnostics(positionFreeContent.actorDefaults?.properties, name, values, anchor),
          ];
        })() : []),
        ...classPhysicsDiagnostics(
          positionFreeContent?.components,
          mergedPrefabViewsForGraph({ graph: positionFreeContent, classId, parentClass, parentOf, parentGraphs: otherClassGraphs }),
          {
            assetGuid,
            graphId: documentId,
            modelSimpleColliderCount: modelSimpleColliderCounter(assetRegistry, modelDocuments),
          },
        ),
        // This document's graph rows only: Play and Compile rows for other assets stay, and so do those that these
        // checks do not make (`Diagnostic.source`): a Scene's content rows, and what only Play or a compile finds.
        // Play validates this document's graphs with the same checks under the same asset and graph ids, so a row of
        // those it no longer reports is fixed and leaves other documents' Play results too.
      ], {
        replaces: (d) => !d.source && (d.assetGuid === assetGuid || d.graphId === documentId),
        settles: true,
      });
    }, VALIDATION_DEBOUNCE_MS);
    return () => window.clearTimeout(handle);
  }, [
    activeDocumentId,
    assetGuid,
    assetRegistry,
    registryEpoch,
    modelDocuments,
    classId,
    doc?.ref.kind,
    documentId,
    positionFreeContent,
    validationGraph,
    transformScriptBody,
    hierarchy,
    knownClassIds,
    memberSymbols,
    otherClassGraphs,
    parentOf,
    pinTypeNames,
    scriptInterfaces,
    setDiagnostics,
    inputAssets,
    dataAssets,
    typeSchemas,
    sceneMode,
    focused,
    materialDomains,
    subsystemClasses,
    ownedActors,
    ownedTimelineClips,
    timelineAssets,
    globalEvents,
    saveGameDefinition,
    colorPalettes,
    indexed,
    parentClass,
  ]);

  // An Animation Object offers an event node for each Animation Event its graph can fire.
  const animKind = doc?.ref.kind;
  const animContent = isAnimGraphDocumentKind(animKind) ? doc?.content : undefined;
  const animEvents = useMemo(() => {
    void registryEpoch;
    if (!animContent || !isAnimGraphDocumentKind(animKind)) return undefined;
    const dimension = animKind === "anim-graph-2d" ? "2d" : "3d";
    const parsed = parseAnimGraphDocument(animContent, dimension);
    return parsed ? animGraphEventEntries(parsed, dimension, assetRegistry?.list() ?? []) : undefined;
  }, [animContent, animKind, assetRegistry, registryEpoch]);

  const paletteInput = {
    saveGameDefinition,
    inputAssets,
    parentClass,
    parentOf,
    classId,
    graph: graphContent ?? undefined,
    otherClassGraphs,
    // Inherited prefab components become Get rows, as in hydrate and validation.
    parentGraphs: otherClassGraphs,
    activeFunctionId,
    assetType: indexed?.header.type,
    functionLibraries,
    scriptInterfaces,
    globalEvents,
    structures: typeAssets.structures,
    dataDefinitions: typeAssets.dataDefinitions,
    enums: typeAssets.enums,
    sceneDocuments,
    subsystemClasses,
    ownedActors,
    ownedTimelineClips,
    timelineAssets,
    animationGraphHost:
      isAnimGraphDocumentKind(doc?.ref.kind) ? ("object" as const) : undefined,
    animEvents,
  };
  const paletteInputRef = useRef(paletteInput);
  paletteInputRef.current = paletteInput;
  // A closed palette holds only catalog rows, which follow the host's ancestry
  // and graph slice. The injector key walks every class, asset and scene, so it
  // is built only while Add Node is open.
  const paletteKey = paletteOpen
    ? scriptPaletteInjectorKey(paletteInput)
    : JSON.stringify([
        classId ?? null,
        paletteInput.assetType ?? null,
        paletteInput.animationGraphHost ?? null,
        activeFunctionId ?? null,
        walkAncestry(parentClass ?? "Actor", parentOf),
      ]);
  const paletteNodes = useMemo(
    (): PaletteNode[] =>
      scriptPaletteNodes(defaultNodeRegistry(), paletteInputRef.current, {
        injectors: paletteOpen,
        cache: paletteCacheRef.current,
      }),
    [paletteKey, paletteOpen],
  );

  // Another asset's rows (Play's and Compile's) stay off this canvas: a duplicated asset keeps its original's node ids.
  const graphDiagnostics = useMemo(
    () =>
      diagnostics.filter((d) => belongsToDocument(d, documentId, assetGuid)).map((d) => ({
        nodeId: d.nodeId,
        pinId: d.pinId,
        severity: d.severity,
        message: d.message,
      })),
    [assetGuid, diagnostics, documentId],
  );
  const nodeTypeById = useMemo(() => {
    const nodes = activeFunctionId
      ? graphContent?.functionGraphs?.[activeFunctionId]?.nodes
      : graphContent?.nodes;
    return new Map((nodes ?? []).map((node) => [node.id, node.type]));
  }, [activeFunctionId, graphContent]);
  // A Compiler Results or Session Report focus ends once the user selects something
  // else, or nothing, in the graph that holds its node. Play's focused node is only a copy of it, so it ends too:
  // framing from the copy would hide a second visit to the same node, and the Inspector would keep showing it.
  const focusNodeId = focusDiagnostic?.nodeId;
  const endFocus = useCallback(() => {
    clearFocusedNode();
    setFocusDiagnostic(null);
  }, [clearFocusedNode, setFocusDiagnostic]);
  const heldFocusId = focusNodeId && documentId === activeDocumentId && nodeTypeById.has(focusNodeId) ? focusNodeId : undefined;
  // The selection is the focused tab's, and ends the focus this graph holds; any other open tab does not read it, so a
  // tap renders one graph and not all of them.
  const { selectedNodeIds } = useGraphSelection(focused || heldFocusId !== undefined);
  useEndFocusOnDeselect(
    heldFocusId,
    selectedNodeIds,
    endFocus,
  );
  /** Commit a change to one node's data in the open graph (Event Graph or function). */
  const commitNodeData = useCallback(
    (base: SerializedGraph, nodeId: string, patch: Record<string, unknown>) => {
      if (!doc) return;
      const patchNode = (node: SerializedGraph["nodes"][number]) => {
        if (node.id !== nodeId) return node;
        const data: Record<string, unknown> = { ...node.data, ...patch };
        delete data.__pins;
        // A key patched to undefined is removed, not stored as undefined.
        for (const [key, value] of Object.entries(patch)) if (value === undefined) delete data[key];
        return { ...node, data };
      };
      const slice = activeFunctionId ? base.functionGraphs?.[activeFunctionId] : undefined;
      const next: SerializedGraph = slice && activeFunctionId
        ? { ...base, functionGraphs: { ...base.functionGraphs, [activeFunctionId]: { ...slice, nodes: slice.nodes.map(patchNode) } } }
        : { ...base, nodes: base.nodes.map(patchNode) };
      applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, next));
    },
    [activeFunctionId, doc, documentActions, documentId],
  );
  const renderCreateEventBody = useCallback(
    (nodeId: string, data: Record<string, unknown>) => {
      if (!graphContent) return null;
      const { nodes, edges } = latestGraph.current;
      const pinOf = (id: string, pinId: string | null | undefined) => {
        const node = nodes.find((candidate) => candidate.id === id);
        return hasSerializedPins(node?.data) ? node.data.__pins.find((pin) => pin.id === pinId) : undefined;
      };
      // The Object wired in names the Class; unwired, it is Self. Wires are read through Reroute knots.
      const objectWire = wiredSource({ nodes, edges }, nodeId, "object");
      const objectType = objectWire ? pinOf(objectWire.nodeId, objectWire.pinId)?.type : undefined;
      const objectClassId = objectType?.kind === "objectRef" && typeof objectType.classId === "string" && objectType.classId
        ? objectType.classId
        : (classId ?? "Object");
      const eventWire = wiredTargets({ nodes, edges }, nodeId, "event")[0];
      const delegate = eventWire ? pinOf(eventWire.nodeId, eventWire.pinId)?.type : undefined;
      const feeds = eventWire ? graphContent.nodes.find((node) => node.id === eventWire.nodeId) : undefined;
      const graphs = { ...otherClassGraphs, ...(classId ? { [classId]: graphContent } : {}) };
      const candidates = createEventCandidates({
        objectClassId,
        ownClassId: classId,
        graphs,
        parentOf,
        delegate: delegate as PinType | undefined,
        hierarchy,
      });
      const inputs = delegate?.kind === "delegate" && Array.isArray(delegate.inputs)
        ? (delegate.inputs as PinType[])
        : null;
      // The rows a new matching member takes: a dispatcher's own inputs, else one per type.
      const matchingRows = (): GraphClassMemberPin[] => {
        if (feeds && isDispatcherNodeType(feeds.type) && Array.isArray(feeds.data.pins)) {
          return dispatcherEventPins({ pins: feeds.data.pins as GraphClassMemberPin[] })
            .map((pin) => ({ ...pin, direction: "in" as const }));
        }
        return (inputs ?? []).map((type, index) => ({
          ...variableTypeFromPinType(type),
          name: `Input ${index + 1}`,
          direction: "in" as const,
        })) as GraphClassMemberPin[];
      };
      const baseName = feeds && typeof feeds.data.name === "string" ? feeds.data.name : "Delegate";
      return (
        <CreateEventMemberPicker
          nodeId={nodeId}
          memberName={typeof data.memberName === "string" ? data.memberName : ""}
          candidates={candidates}
          classLabel={(id) => pinTypeNames[id]}
          canCreate={inputs !== null && objectClassId === classId}
          onPick={(candidate) => commitNodeData(graphContent, nodeId, createEventPickData(candidate))}
          onCreate={(kind) => {
            const rows = matchingRows();
            if (kind === "event") {
              const name = freeDispatcherEventName(graphContent, baseName);
              const eventNodeId = crypto.randomUUID();
              const withEvent: SerializedGraph = {
                ...graphContent,
                nodes: [
                  ...graphContent.nodes,
                  {
                    id: eventNodeId,
                    type: "flow.event.custom",
                    position: { x: EVENT_COLUMN_X, y: nextEventRowY(graphContent) },
                    data: dispatcherEventNodeData({ pins: rows }, name),
                  },
                ],
              };
              commitNodeData(withEvent, nodeId, createEventPickData({
                id: name, memberId: eventNodeId, kind: "event", name, classId: classId ?? "Object", implicitSelf: true, pins: rows,
              }));
              return;
            }
            const taken = (graphContent.members ?? []).filter((member) => member.kind === "function").map((member) => member.name);
            const name = nextCopyName(`${baseName.replace(/\s+/g, "")}Handler`, taken);
            const withFunction = addClassMember(graphContent, "function", name, undefined, {
              pins: [...DEFAULT_FUNCTION_PINS, ...rows],
            });
            const functionId = withFunction.members?.find((member) => member.kind === "function" && member.name === name)?.id ?? name;
            commitNodeData(withFunction, nodeId, createEventPickData({
              id: name, memberId: functionId, kind: "function", name, classId: classId ?? "Object", implicitSelf: true, pins: rows,
            }));
          }}
        />
      );
    },
    [classId, commitNodeData, graphContent, hierarchy, otherClassGraphs, parentOf, pinTypeNames],
  );
  const editorReadOnly = useEditorReadOnly();
  const renderNodeBody = useCallback(
    (nodeId: string, data: Record<string, unknown>) => {
      const type = nodeTypeById.get(nodeId);
      if (type === CREATE_EVENT_NODE_TYPE_ID) return renderCreateEventBody(nodeId, data);
      if (type && STRUCT_FIELD_NODE_IDS.has(type)) {
        return (
          <StructFieldPicker
            nodeId={nodeId}
            data={data}
            typeNames={pinTypeNames}
            disabled={editorReadOnly}
            // A typed Value no longer fits another field: the new field's Value starts empty.
            onPick={(fieldId) => { if (graphContent) commitNodeData(graphContent, nodeId, { fieldId, "default:value": undefined }); }}
          />
        );
      }
      return type === "debug.executeScript" ? (
        <div className="w-88 border-t px-3 py-2">
          <LazyGlslCodePreview
            value={String(data.body ?? "")}
            language="typescript"
          />
        </div>
      ) : null;
    },
    [commitNodeData, editorReadOnly, graphContent, nodeTypeById, pinTypeNames, renderCreateEventBody],
  );
  // Extension entries read the node the menu was opened on when they run.
  const extensionNodeRef = useRef<{ id: string; type: string | null } | null>(null);
  const nodeExtensionItems = useExtensionMenuItems("graph.node", useCallback(() => ({
    asset: doc?.ref.path ?? null,
    graphId: runGraphId,
    node: extensionNodeRef.current,
  }), [doc?.ref.path, runGraphId]));
  // Rename Event opens the custom event node's title as an inline rename field. Events live only
  // in the Event Graph, so a function tab never renames one.
  const [renamingNodeId, setRenamingNodeId] = useState<string | null>(null);
  const renameEvent = useCallback((nodeId: string) => {
    if (!activeFunctionId) setRenamingNodeId(nodeId);
  }, [activeFunctionId]);
  // Rename Event from the Inspector reaches the Event Graph through the editing context.
  useEffect(() => {
    if (!eventRenameRequest || activeFunctionId) return;
    if (!latestGraph.current.nodes.some((node) => node.id === eventRenameRequest)) return;
    setRenamingNodeId(eventRenameRequest);
    clearEventRenameRequest();
  }, [activeFunctionId, clearEventRenameRequest, eventRenameRequest, graph]);
  // The field shows the event's name without the title's `Event ` prefix.
  const renamingNodeValue = useMemo(() => {
    const data = renamingNodeId ? graph.nodes.find((node) => node.id === renamingNodeId)?.data : undefined;
    return data ? formatEventMemberName(String(data.name ?? data.title ?? "")) : undefined;
  }, [graph, renamingNodeId]);
  // As the Class panel's row rename: one graph change that renames the event, its member and this
  // Class's calls; an empty, taken or unchanged name leaves the event as it was.
  const onNodeRenameCommit = useCallback((nodeId: string, name: string) => {
    setRenamingNodeId(null);
    const current = graphContentRef.current;
    if (!doc || !current) return;
    const next = renameCustomEvent(current, nodeId, name);
    if (next !== current) applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, next));
  }, [doc, documentActions, documentId]);
  const onNodeRenameCancel = useCallback(() => setRenamingNodeId(null), []);
  // A custom event's title starts the same rename when double-clicked or double-tapped.
  const onNodeTitleDoubleClick = useCallback((nodeId: string) => {
    if (graphContentRef.current && canRenameCustomEvent(graphContentRef.current, nodeId)) renameEvent(nodeId);
  }, [renameEvent]);
  // Rename (F2) renames the one selected custom event, as the node menu's Rename Event does.
  const renameChord = useKeybindChord("edit.rename");
  const canvasRef = useRef<HTMLDivElement>(null);
  const renameTargetId = selectedNodeIds.length === 1 && graphContent && canRenameCustomEvent(graphContent, selectedNodeIds[0]!)
    ? selectedNodeIds[0]!
    : null;
  useKeybindCommand("edit.rename", () => { if (renameTargetId) renameEvent(renameTargetId); }, {
    enabled: renameTargetId !== null,
    focusWithinRef: canvasRef,
  });
  // Double-clicking a wire adds a Reroute knot on it.
  const reroute = useMemo(() => {
    const paletteNode = scriptReroutePaletteNode(defaultNodeRegistry());
    return paletteNode ? { paletteNode } : undefined;
  }, []);
  // The watch a node menu's Watch Pin submenu and a pin menu's Watch Pin add for one pin.
  const pinWatch = useCallback(
    (nodeId: string, pin: WatchablePin): PinWatch => ({
      kind: "pin", assetGuid: watchAsset ?? "", graphId: runGraphId, nodeId, pinId: pin.id, direction: pin.direction,
      label: { ...breakpointLabel(nodeId), className: classId ?? watchAsset ?? "", pinName: pin.name },
    }),
    [breakpointLabel, classId, runGraphId, watchAsset],
  );
  // Add Super Node reads the Class's parent and its ancestors' custom events; a locked canvas offers none.
  const superNodeOptions = useMemo(
    () => ({ parentClass, parentOf, parentGraphs: otherClassGraphs, assetType: indexed?.header.type, graph: graphContent ?? undefined }),
    [graphContent, indexed?.header.type, otherClassGraphs, parentClass, parentOf],
  );
  /** Whether a node's menu offers Add Super Node: only on an editable Event Graph, where the event can have it. */
  // In an override's function graph it is offered on the Input node and adds Call <Function> Parent.
  const superNodeStateFor = useCallback(
    (nodeId: string) => !graphContent || !doc || editorReadOnly
      ? null
      : activeFunctionId
        ? parentFunctionCallAvailability(graphContent, activeFunctionId, nodeId)
        : superNodeAvailability(graphContent, nodeId, superNodeOptions),
    [activeFunctionId, doc, editorReadOnly, graphContent, superNodeOptions],
  );
  /** Selects and frames a node of this graph, as the Class panel does for an event it adds. */
  const revealNode = useCallback((nodeId: string, code: string, title: unknown) => {
    setSelectedNodeIds([nodeId]);
    setFocusDiagnostic({
      severity: "info",
      code,
      message: String(title ?? ""),
      assetGuid: doc?.ref.path ?? documentId,
      graphId: documentId,
      nodeId,
    });
  }, [doc?.ref.path, documentId, setFocusDiagnostic, setSelectedNodeIds]);
  // One graph change that adds the event's Call Parent node, then selects and frames it.
  const addSuperNodeFor = useCallback((nodeId: string) => {
    if (!graphContent || !doc) return;
    const added = activeFunctionId
      ? (parentFunctionCallAvailability(graphContent, activeFunctionId, nodeId) === "add" ? addParentFunctionCall(graphContent, activeFunctionId) : null)
      : addSuperNode(graphContent, nodeId, superNodeOptions);
    if (!added) return;
    applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, added.graph));
    revealNode(added.callNodeId, "add-super-node", added.graph.nodes.find((entry) => entry.id === added.callNodeId)?.data.title);
  }, [activeFunctionId, doc, documentActions, documentId, graphContent, revealNode, superNodeOptions]);
  // Add Super Node's shortcut adds it for the one selected event while the canvas has focus; otherwise the key passes.
  const superNodeChord = useKeybindChord("graph.addSuperNode");
  const superNodeTargetId = selectedNodeIds.length === 1 && superNodeStateFor(selectedNodeIds[0]!) === "add"
    ? selectedNodeIds[0]!
    : null;
  useKeybindCommand("graph.addSuperNode", () => { if (superNodeTargetId) addSuperNodeFor(superNodeTargetId); }, {
    enabled: superNodeTargetId !== null,
    focusWithinRef: canvasRef,
  });
  // Disable Node and Development Only toggle the state of every node that can have one, in the Event Graph or the
  // open function, as one graph change: the selection for the keys, the right-clicked node's group for the menu.
  const nodeStateSlice = activeFunctionId ? graphContent?.functionGraphs?.[activeFunctionId] : graphContent;
  const canEditNodeStates = Boolean(doc && nodeStateSlice) && !editorReadOnly;
  const toggleNodeStates = useCallback((nodeIds: readonly string[], target: NodeStateToggle) => {
    const current = graphContentRef.current;
    if (!doc || !current || editorReadOnly) return;
    const next = toggleNodeEnabledState(current, nodeIds, target, activeFunctionId);
    if (next) applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, next));
  }, [activeFunctionId, doc, documentActions, documentId, editorReadOnly]);
  const disableNodeChord = useKeybindChord("graph.toggleNodeDisabled");
  const developmentOnlyChord = useKeybindChord("graph.toggleDevelopmentOnly");
  // The keys act only while a selected node can have a state; otherwise the press passes.
  const selectionHasStates = canEditNodeStates && stateNodes(nodeStateSlice!.nodes, selectedNodeIds).length > 0;
  useKeybindCommand("graph.toggleNodeDisabled", () => toggleNodeStates(selectedNodeIds, "disabled"), {
    enabled: selectionHasStates,
    focusWithinRef: canvasRef,
  });
  useKeybindCommand("graph.toggleDevelopmentOnly", () => toggleNodeStates(selectedNodeIds, "developmentOnly"), {
    enabled: selectionHasStates,
    focusWithinRef: canvasRef,
  });
  /** The node menu's state items: none on a node that cannot have a state, or on a locked canvas. */
  const nodeStateMenuItems = useCallback((nodeId: string): NestedMenuItem[] => {
    if (!canEditNodeStates || !nodeStateSlice || stateNodes(nodeStateSlice.nodes, [nodeId]).length === 0) return [];
    // A menu on an unselected node replaces the selection; on a selected node it acts on the group.
    const targets = selectedNodeIds.includes(nodeId) ? selectedNodeIds : [nodeId];
    const disabled = nodeStateToggle(nodeStateSlice.nodes, targets, "disabled");
    const developmentOnly = nodeStateToggle(nodeStateSlice.nodes, targets, "developmentOnly");
    return [
      {
        id: "toggle-node-disabled",
        label: disabled?.all ? "Enable Node" : "Disable Node",
        shortcut: disableNodeChord,
        testId: "graph-toggle-node-disabled",
        onSelect: () => toggleNodeStates(targets, "disabled"),
      },
      {
        type: "checkbox",
        id: "toggle-development-only",
        label: "Development Only",
        checked: developmentOnly?.all === true,
        shortcut: developmentOnlyChord,
        closeOnClick: true,
        testId: "graph-toggle-development-only",
        onCheckedChange: () => toggleNodeStates(targets, "developmentOnly"),
      },
    ];
  }, [canEditNodeStates, developmentOnlyChord, disableNodeChord, nodeStateSlice, selectedNodeIds, toggleNodeStates]);
  // The canvas commit, for node menu actions that replace nodes (declared below the menu).
  const commitConversionRef = useRef<((next: SerializedGraph) => void) | null>(null);
  const contextMenuItemsForNode = useCallback(
    (nodeId: string) => {
      const withExtensions = (entries: NestedMenuItem[]) => {
        const clicked = latestGraph.current.nodes.find((candidate) => candidate.id === nodeId);
        extensionNodeRef.current = { id: nodeId, type: clicked?.type ?? null };
        return [...entries, ...nodeExtensionItems];
      };
      const items: NestedMenuItem[] = graphContent && canRenameCustomEvent(graphContent, nodeId)
        ? [{ id: "rename-event", label: "Rename Event", shortcut: renameChord, onSelect: () => renameEvent(nodeId) }]
        : [];
      // Add Super Node: the event's Call Parent node, offered only where it can work and disabled once it is there.
      const superNode = superNodeStateFor(nodeId);
      if (superNode) {
        items.push({
          id: "add-super-node",
          label: "Add Super Node",
          shortcut: superNodeChord,
          testId: "graph-add-super-node",
          disabled: superNode === "present",
          onSelect: () => addSuperNodeFor(nodeId),
        });
      }
      items.push(...nodeStateMenuItems(nodeId));
      const { nodes, edges } = latestGraph.current;
      const node = nodes.find((candidate) => candidate.id === nodeId);
      const conversion = graphContent && doc
        ? variableGetConversion(
          (activeFunctionId ? graphContent.functionGraphs?.[activeFunctionId] : graphContent)?.nodes
            .find((candidate) => candidate.id === nodeId),
        )
        : null;
      if (conversion && graphContent && doc) {
        items.push({
          id: "convert-variable-get",
          label: conversion === "get" ? "Convert to Get" : "Convert to Validated Get",
          testId: "graph-convert-variable-get",
          onSelect: () => {
            const next = convertVariableGetNode(graphContent, nodeId, activeFunctionId);
            if (next) applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, next));
          },
        });
      }
      if (graphContent && doc) {
        items.push(...mathExpressionMenuItems(
          latestGraph.current,
          nodeId,
          // A menu on an unselected node replaces the selection; on a selected node it acts on the group.
          selectedNodeIds.includes(nodeId) ? selectedNodeIds : [nodeId],
          (next) => commitConversionRef.current?.(next),
        ));
      }
      if (watchStore && watchAsset) {
        const pins = watchablePins(node?.data, (pinId) => isInputWired({ nodes, edges }, nodeId, pinId));
        items.push(...watchPinMenuItems(watchStore, pins, (pin) => pinWatch(nodeId, pin)));
      }
      // The canvas adds the breakpoint items for the whole selection.
      return withExtensions(items);
    },
    [activeFunctionId, addSuperNodeFor, doc, documentActions, documentId, graphContent, nodeExtensionItems, nodeStateMenuItems,
      pinWatch, renameChord, renameEvent, selectedNodeIds, superNodeChord, superNodeStateFor, watchAsset, watchStore],
  );

  // In a function graph, a wire dropped on the Input or Output node's body adds a pin of its type.
  // It reads the latest graph through a ref, so an edit does not hand every node a new context.
  const pinDropSourceRef = useRef({ graphContent, doc, classId });
  pinDropSourceRef.current = { graphContent, doc, classId };
  const pinDrop = useMemo<GraphPinDrop | undefined>(() => {
    if (!activeFunctionId) return undefined;
    return {
      accepts: (targetNodeId, source) => {
        const { graphContent: current } = pinDropSourceRef.current;
        return Boolean(current) && acceptsFunctionPinDrop(current!, activeFunctionId, targetNodeId, source);
      },
      drop: (targetNodeId, source) => {
        const { graphContent: current, doc: target, classId: owner } = pinDropSourceRef.current;
        if (!current || !target) return;
        const next = addFunctionPinFromDrop(current, activeFunctionId, targetNodeId, source, owner);
        if (next) applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(target.ref.kind, target.content, next));
      },
    };
  }, [activeFunctionId, documentActions, documentId]);

  // Create New Custom Event…: a name free in the graph as it is now, then the
  // inline rename in the new node's header.
  const preparePaletteNode = useCallback(
    (row: PaletteNode) => row.id === "flow.event.custom" ? newCustomEventPaletteNode(row, graphContentRef.current) : row,
    [],
  );
  // An event a graph holds once and already has: Add Node shows that one instead of adding a second, which would not compile.
  const revealPlacedNode = useCallback<NonNullable<GraphEditorProps["revealPlacedNode"]>>(
    (row, current) => {
      const node = placedEventNode(row, current);
      if (node) revealNode(node.id, "add-node", node.data.title);
      return node?.id;
    },
    [revealNode],
  );
  const onPaletteNodeAdded = useCallback(
    (row: PaletteNode, nodeId: string) => { if (row.id === "flow.event.custom") renameEvent(nodeId); },
    [renameEvent],
  );

  const preparePaste = useCallback(
    (pasted: GraphPasteElements, current: GraphPasteElements, idMap: ReadonlyMap<string, string>) =>
      prepareClassGraphPaste(pasted, current, graphContent, activeFunctionId, { idMap, palette: paletteInputRef.current }),
    [activeFunctionId, graphContent],
  );

  // Own and inherited Particle components, for the particle parameter nodes' Name lists.
  const classParticleSystems = useMemo(() => {
    const components = [...(graphContent?.components ?? [])];
    const seen = new Set<string>();
    for (let ancestor = parentClass; ancestor && !seen.has(ancestor); ancestor = parentOf(ancestor) ?? "") {
      seen.add(ancestor);
      components.push(...(otherClassGraphs[ancestor]?.components ?? []));
    }
    return particleSystemGuidsOf({ components });
  }, [graphContent, otherClassGraphs, parentClass, parentOf]);
  // Own and inherited mesh components' Materials, for the Material parameter nodes' Name lists.
  const classMaterials = useMemo(() => {
    const components = [...(graphContent?.components ?? [])];
    const seen = new Set<string>();
    for (let ancestor = parentClass; ancestor && !seen.has(ancestor); ancestor = parentOf(ancestor) ?? "") {
      seen.add(ancestor);
      components.push(...(otherClassGraphs[ancestor]?.components ?? []));
    }
    return meshMaterialGuidsOf({ components });
  }, [graphContent, otherClassGraphs, parentClass, parentOf]);

  // A canvas edit (or a pin action's whole next graph) into the open slice: Event Graph or function.
  const commitCanvasGraph = useCallback((next: SerializedGraph) => {
    // With a document, `graphContent` is its graph or the seeded default the canvas shows.
    if (!doc || !graphContent) return;
    const edited = applyDataGraphAssetPicks(graph, next, dataAssets);
    const current = graphContent;
    const merged: SerializedGraph = activeFunctionId
      ? {
          ...current,
          functionGraphs: {
            ...current.functionGraphs,
            [activeFunctionId]: {
              nodes: edited.nodes,
              edges: edited.edges,
            },
          },
        }
      // The canvas holds only nodes, wires, members and components: every other field stays the document's.
      : adoptBoundEventSignatures({
          ...current,
          nodes: edited.nodes,
          edges: edited.edges,
          members: edited.members ?? current.members,
          components: edited.components ?? current.components,
        }, classId);
    applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(doc.ref.kind, doc.content, merged));
  }, [activeFunctionId, classId, dataAssets, doc, documentActions, documentId, graph, graphContent]);
  commitConversionRef.current = commitCanvasGraph;
  // Add Pin, Convert to <Type> wires and the pin menu, each one change through the canvas's commit.
  const pinActions = useScriptGraphPinActions({
    graph,
    storedEdges: (activeFunctionId ? graphContent?.functionGraphs?.[activeFunctionId] : graphContent)?.edges,
    commit: commitCanvasGraph,
    hierarchy,
    refreshNodes,
  });
  // A wire of another type onto a Make Array or Make Map holding values asks before retyping it.
  const containerRetype = useMakeContainerRetype({ graph, commit: commitCanvasGraph, hierarchy, pinTypeNames });
  // A pin's menu: the pin actions (none on a read-only canvas), then Watch Pin for a pin the node
  // menu's submenu lists, under the same conditions, so it stays while a Simulation locks the graph.
  const pinActionItems = pinActions.contextMenuItemsForPin;
  // Promote to Variable / Promote to Local Variable: the whole next document graph (a member change too, which the
  // canvas commit drops in a function tab) as one change; then the new variable is selected, as Add Variable does.
  const promoteTargetList = useMemo(() => promoteTargets({
    parentClass,
    parentOf,
    assetType: hostAssetType,
    functionId: activeFunctionId,
    animationObject: isAnimGraphDocumentKind(doc?.ref.kind),
  }), [activeFunctionId, doc?.ref.kind, hostAssetType, parentClass, parentOf]);
  // The menu's click selects the pin's node on the canvas, so the new variable is selected once the document holds it.
  const [promotedMemberId, setPromotedMemberId] = useState<string | null>(null);
  const promoteSourceRef = useRef({ otherClassGraphs, typeSchemas });
  promoteSourceRef.current = { otherClassGraphs, typeSchemas };
  const promotePin = useCallback((nodeId: string, pinId: string, target: PromoteTarget) => {
    const { graphContent: content, doc: owner, classId: ownerClassId } = pinDropSourceRef.current;
    if (!content || !owner) return;
    const { otherClassGraphs: parentGraphs, typeSchemas: schemas } = promoteSourceRef.current;
    const promoted = promotePinToVariable({
      canvas: latestGraph.current,
      content,
      nodeId,
      pinId,
      target,
      functionId: activeFunctionId,
      classId: ownerClassId,
      reservedNames: inheritedVariableNames({ graph: content, classId: ownerClassId, parentClass, parentOf, parentGraphs }),
      schemas,
    });
    if (!promoted) return;
    applyLogicGraphCommit(documentActions, documentId, commitLogicGraph(owner.ref.kind, owner.content, promoted.graph));
    setPromotedMemberId(promoted.memberId);
  }, [activeFunctionId, documentActions, documentId, parentClass, parentOf]);
  useEffect(() => {
    if (!promotedMemberId || !graphContent?.members?.some((member) => member.id === promotedMemberId)) return;
    setPromotedMemberId(null);
    setSelectedMemberId(promotedMemberId);
  }, [graphContent, promotedMemberId, setSelectedMemberId]);
  const contextMenuItemsForPin = useCallback((nodeId: string, pinId: string): NestedMenuItem[] => {
    // Read-only canvases get no pin actions, and no Promote either.
    const actions = pinActionItems
      ? [
          ...pinActionItems(nodeId, pinId),
          ...promotePinMenuItems(latestGraph.current, nodeId, pinId, promoteTargetList, (target) => promotePin(nodeId, pinId, target)),
        ]
      : [];
    if (!watchStore || !watchAsset) return actions;
    const { nodes, edges } = latestGraph.current;
    const node = nodes.find((candidate) => candidate.id === nodeId);
    const pins = watchablePins(node?.data, (id) => isInputWired({ nodes, edges }, nodeId, id));
    const watch = watchPinToggleItem(watchStore, pins, pinId, (pin) => pinWatch(nodeId, pin));
    return actions.length > 0 && watch.length > 0
      ? [...actions, { type: "separator", id: "watch-pin-separator" }, ...watch]
      : [...actions, ...watch];
  }, [pinActionItems, pinWatch, promotePin, promoteTargetList, watchAsset, watchStore]);

  const showLibraryEmpty = functionLibraryShowsEventGraphEmpty({
    parentClass,
    parentOf,
    activeFunctionId,
  });

  return (
    <PanelFrame data-testid="graph-panel">
      {showLibraryEmpty ? (
        <Empty data-testid="function-library-event-graph-empty">
          <EmptyHeader>
            <EmptyTitle>No Event Graph</EmptyTitle>
            <EmptyDescription>
              Function libraries only have functions. Add one in the Class
              panel.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <ClassParticleSystemsContext.Provider value={classParticleSystems}>
        <ClassMaterialsContext.Provider value={classMaterials}>
        <GraphPinDefaultHostContext.Provider value={isEditorGraphHost({ parentClass, parentOf, assetType: indexed?.header.type })}>
          <div ref={canvasRef} className="h-full min-h-0">
          <GraphEditor
            renderNodeBody={renderNodeBody}
            key={`${documentId}:${activeFunctionId ?? "event"}`}
            initialGraph={graph}
            runTrace={runTrace}
            breakpoints={breakpoints}
            documentation={SCRIPT_GRAPH_DOCUMENTATION}
            commitPositionsOnDragEnd
            singleExecOutputOnConnect
            colorMode="dark"
            defaultZoom={defaultZoom}
            sessionViewport={sessionViewport}
            onSessionViewportChange={onSessionViewportChange}
            focusedNodeId={focusNodeId}
            diagnostics={graphDiagnostics}
            paletteNodes={paletteNodes}
            onPaletteOpenChange={setPaletteOpen}
            pinCompatibility={pinCompatibility}
            classesRelated={classesRelated}
            pinConversion={pinActions.pinConversion}
            canResolveConnection={containerRetype.canResolveConnection}
            onResolveConnection={containerRetype.onResolveConnection}
            pinDrop={pinDrop}
            onAddPin={pinActions.onAddPin}
            reroute={reroute}
            renamingNodeId={renamingNodeId}
            renamingNodeValue={renamingNodeValue}
            onNodeRenameCommit={onNodeRenameCommit}
            onNodeRenameCancel={onNodeRenameCancel}
            onNodeTitleDoubleClick={onNodeTitleDoubleClick}
            addNodeHistoryScope="script"
            pinTypeNames={pinTypeNames}
            onCanvasApi={setCanvasApi}
            onNavigateRequest={endFocus}
            onSelectionChange={setSelectedNodeIds}
            // An empty click in a function's tab selects the function itself.
            onEmptyCanvasClick={functionMember ? () => setSelectedMemberId(functionMember.id) : undefined}
            contextMenuItemsForNode={contextMenuItemsForNode}
            contextMenuItemsForPin={contextMenuItemsForPin}
            onRefreshNodes={pinActions.onRefreshNodes}
            clipboard={clipboard}
            preparePaste={preparePaste}
            preparePaletteNode={preparePaletteNode}
            revealPlacedNode={revealPlacedNode}
            onPaletteNodeAdded={onPaletteNodeAdded}
            onChange={commitCanvasGraph}
          />
          </div>
        </GraphPinDefaultHostContext.Provider>
        </ClassMaterialsContext.Provider>
        </ClassParticleSystemsContext.Provider>
      )}
      {breakpointSettingsDialog}
      {containerRetype.dialog}
    </PanelFrame>
  );
}
