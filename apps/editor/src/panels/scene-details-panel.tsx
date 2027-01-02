import { usePlaySimulationDocumentId } from "../context/play-context";
import { SimulationInspector } from "./simulation-inspector";
import { useSimulationInspectionStore } from "../context/simulation-inspection-context";
import { saveGameVariables } from "../lib/save-game-property-rows";
import { SceneLayerSwitcherFields } from "../components/scene-layer-switcher-fields";
import { sameActorTags, useInheritedActorTags, withActorTags } from "./actor-defaults-grid";

import { isEnvironmentTexturePayload, normalizeModelPayload } from "@haptic/assets";
import { MODEL_MATERIALS_PICKER_ENTRY, patchInspectorComponentField, patchInspectorComponentProperty } from "../lib/mesh-material-properties";
import type { IDockviewPanelProps } from "dockview-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAreaEmissionStatus } from "../lib/use-area-emission-status";

import {
  AssetPicker,
  DocumentationOwnerContext,
  PanelFrame,
  PropertyGrid,
  PropertySectionTitle,
  SearchDialog,
  humanizePropertyLabel,
  mergePropertyRows,
  walkAncestry,
  type PropertyRow,
  type SearchDialogItem,
} from "@haptic/editor-kit";
import { portalLinkFromId, portalLinkId, portalLinkItems } from "../lib/portal-links";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import {
  ACTOR_TAGS_PROPERTY,
  DEFAULT_COLLISION_LAYERS,
  DEFAULT_SORTING_LAYERS,
  newGuid,
  normalizeTagContainer,
  identitySerializedTransform,
  isFocusTargetClass,
  isSceneLayer3DActor,
  normalizeSceneLayerCanvasDesign,
  overlayActorVisibility,
  sceneLayerDesignResolution,
  sceneLayerPlayCanvas,
  withOverlayActorVisibility,
  patchComponentProperties,
  setSceneStreamingTarget,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
  type TagContainer,
  isSceneWorkspaceKind,
  normalizeScenePostProcessStack,
  waterKindForClass,
  DEFORMER_COMPONENT_CLASS_ID,
  isClassAssetType,
  variableOverrideKey,
  PORTAL_CLASS_ID,
  portalLinkOf,
  portalLinkValue,
  holdsSearchWords,
  searchWords,
} from "@haptic/core";
import { PlusIcon } from "lucide-react";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import {
  useDocumentActions,
  useProjectState,
  useRegistryState,
  useOpenDocument,
  useDocumentSceneMode,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { inspectorScrollMemory, sortedIdsKey } from "../lib/inspector-view-key";
import { useOptionalSceneTools } from "../context/scene-tools-context";
import { TimelineInspector } from "./timeline-inspector";
import { useTimelineActorInspector } from "../lib/use-timeline-actor-inspector";
import {
  useSceneEditing,
  selectionAfterLockChange,
} from "../context/scene-editing-context";
import { useOptionalNavBake } from "../context/nav-bake-context";
import { PanelHeaderAction, PanelHeaderSearch } from "../components/panel-header-controls";
import { AddComponentMenu } from "../components/add-component-menu";
import { addedComponentPlacement, componentPropertiesUnder } from "../lib/add-into-container";
import { anchorBelow } from "../lib/menu-anchor";
import {
  componentTypeLabel,
  defaultPropertiesFor,
  prefabComponentLabelParts,
  projectAddComponentItems,
} from "./add-component-catalog";
import { SceneComponentCard } from "./scene-details-component-card";
import { SceneDetailsSettings } from "./scene-details-settings";
import {
  componentPropertySections,
  gameInstanceClassEntries,
  subclassClassEntries,
  type AssetPickRequest,
  type ComponentPropertyContext,
} from "../lib/component-property-rows";
import { pickRequestAssets, pickRequestTakes } from "../lib/component-property-row-helpers";
import { classAssetGuidLookup, classIdFromClassAsset } from "../lib/class-asset-lookup";
import {
  classParentLookup,
  materialPickerEntries,
  materialDomainsFromAssets,
} from "../lib/content-browser-helpers";
import { materialSlotPickerAssets, materialSlotTakes } from "../lib/material-asset-filters";
import { spatialTransformPropertyRows, type TransformRowsMode } from "../lib/transform-property-rows";
import { selectionTransformPropertyRows } from "../lib/selection-transform-property-rows";
import { overlayVisibilityRow } from "../lib/overlay-visibility-rows";
import { componentLayoutAxes, keepSlottedPosition, overlayContainerPropertyRows, overlayElementSizeToContent, overlaySizeLimitPropertyRows, overlaySlotPropertyRows, overlayTransformGroups } from "../lib/overlay-slot-property-rows";
import { useOverlayLaidOut } from "../lib/overlay-laid-out";
import { fittedColliderTransform } from "../lib/fitted-collider";
import { overlayCanvasPropertyRows } from "../lib/overlay-canvas-property-rows";
import { useSceneLayerNestedPreview } from "../lib/use-scene-layer-nested-preview";
import { actorRenderTransformPropertyRows, componentRenderTransformPropertyRows } from "../lib/render-transform-property-rows";
import { scaleLinkKey, useLinkedScale } from "../lib/linked-scale";
import {
  fontAssetHasFacetype,
  fontAssetHasMsdfJson,
  fontAssetHasMsdfPng,
  textFontPixelSize,
} from "../lib/play-fonts";
import { useClassGraphs } from "../lib/use-class-graphs";
import { useTimelinePropertyContext } from "../context/use-timeline-clip";
import { useValueRowEditors } from "../lib/use-value-row-editors";
import type { ValueRowEditors } from "../lib/typed-value-rows";
import { sceneActorEntriesOf } from "../lib/scene-actor-entries";
import { ValueRowPickers } from "../components/value-row-pickers";
import { classVariableValueRows, lineageVariables } from "../lib/class-variable-value-rows";
import { layerComponentRowContext } from "../lib/layer-component-property-rows";
import {
  mergedPrefabComponentsForClass,
  prefabAssetTemplate,
  prefabTemplateKey,
} from "../lib/prefab-instance-sync";
import { physicsConstraintTargets } from "../lib/physics-constraint-targets";
import { classLabel as classMenuLabel } from "../lib/code-members";
import { createActorDisplayNamesSelector } from "../lib/scene-actor-names";
import { streamedSceneGuids, useStreamedPortals } from "../lib/use-streamed-portals";
import { useRetainedValue } from "../lib/use-retained-value";
import type { ComponentPropertyUpdate } from "../lib/component-property-row-helpers";
import { particleParameterOverrideRows } from "../lib/particle-parameter-override-rows";
import { particleSystemGuidsOf, useParticleSystemParameters } from "../lib/use-particle-system-parameters";
import { projectPixelMatchedLens } from "../lib/pixel-matched-camera-status";
import {
  MATERIAL_DOCUMENT_KINDS,
  useOpenDocumentsOfKinds,
  SCENE_LAYER_DOCUMENT_KINDS,
} from "../lib/use-open-documents-of-kinds";
import { projectCustomEasingCurves } from "../lib/custom-easing-curves";
import { useRenderSettings } from "../lib/device-render-settings";
import type { PostProcessPassPick } from "../components/post-process-pass-list";

const NO_SEARCH_ITEMS: SearchDialogItem[] = [];
const EMPTY_FOCUS_TARGETS: Array<{ value: string; label: string }> = [];
const PREFAB_KINDS = ["prefab"] as const;
const MODEL_KINDS = ["model"] as const;

/** Transform-independent slice of a selected actor that component cards depend on. */
type ComponentOwner = Pick<SerializedActor, "id" | "name" | "classId" | "prefabGuid" | "components">;
/** One selected actor's component that a component card edits. */
type ComponentTarget = { owner: ComponentOwner; component: SerializedComponent };

/** `scene` with its actors replaced by their `changed` versions; `scene` itself without any. */
function withChangedActors(scene: SerializedScene, changed: ReadonlyMap<string, SerializedActor>): SerializedScene {
  return changed.size === 0 ? scene : { ...scene, actors: scene.actors.map((actor) => changed.get(actor.id) ?? actor) };
}

export function SceneDetailsPanel(props: IDockviewPanelProps) {
  const { documentId } = useDocumentWorkspace();
  const simulationDocumentId = usePlaySimulationDocumentId();
  const store = useSimulationInspectionStore();
  const doc = useOpenDocument(documentId);
  const sceneMode = useDocumentSceneMode(documentId);
  const sceneTools = useOptionalSceneTools();
  const actorsSelected = useSceneEditing().selectedActorIds.length > 0;
  // A mode change starts Timeline mode on the clip again, as does a new document (its own SceneTools).
  const setSubject = sceneTools?.setTimelineInspectorSubject;
  const modeSeen = useRef(sceneMode);
  useEffect(() => {
    if (modeSeen.current === sceneMode) return;
    modeSeen.current = sceneMode;
    setSubject?.("timeline");
  }, [sceneMode, setSubject]);
  const view = inspectorScrollMemory(documentId, "scene-details");
  if (store && simulationDocumentId === documentId) return <SimulationInspector store={store} panel={props} scrollView={view} />;
  // Timeline mode shows the most recent selection: the selected clip's key, track, row or settings, or the
  // actors selected after them. Without actors selected (none, or pruned by an Undo) it shows the clip.
  const timelineClip = sceneMode === "timeline" && sceneTools?.timelineClipId
    && !(sceneTools.timelineInspectorSubject === "actors" && actorsSelected)
    ? (doc?.content as SerializedScene | undefined)?.timelineClips?.some((clip) => clip.id === sceneTools.timelineClipId)
    : false;
  return timelineClip && sceneTools
    ? <TimelineInspector scrollMemory={view(`timeline:${sceneTools.timelineClipId}:${sceneTools.timelineRowId ?? ""}:${sortedIdsKey([...sceneTools.timelineKeySelection])}`)} />
    : <AuthoringSceneDetailsPanel {...props} />;
}

function AuthoringSceneDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { updateProjectSettings } = useDocumentActions();
  const { projectDocument } = useProjectState();
  const renderSettings = useRenderSettings(projectDocument?.settings.render);
  const { assetRegistry, registryEpoch } = useRegistryState();
  const areaEmissionStatus = useAreaEmissionStatus();
  const linkedScale = useLinkedScale();
  // Open Model tabs' unsaved material slots win over saved headers.
  const modelDocuments = useOpenDocumentsOfKinds(MODEL_KINDS);
  const { selectedActorIds, setSelectedActorIds, shapeEditTarget, setShapeEditTarget, overlayLayoutOptions } = useSceneEditing();
  const navBake = useOptionalNavBake();
  const [propertyQuery, setPropertyQuery] = useState("");
  const [expandedOverrides, setExpandedOverrides] = useState<Set<string>>(() => new Set());
  const [filterCollapsedOverrides, setFilterCollapsedOverrides] = useState<Set<string>>(() => new Set());
  const [collapsedComponents, setCollapsedComponents] = useState<Set<string>>(
    () => new Set(),
  );
  const [filterCollapsedComponents, setFilterCollapsedComponents] = useState<
    Set<string>
  >(() => new Set());
  const [renamingComponentKey, setRenamingComponentKey] = useState<string | null>(null);
  const needle = propertyQuery.trim().toLowerCase();
  // Both sides humanized, so a label typed as shown (`Screen-Space Shadows`) finds itself.
  const words = useMemo(() => searchWords(humanizePropertyLabel(needle)), [needle]);
  const matches = useCallback(
    (label: string) => holdsSearchWords(humanizePropertyLabel(label).toLowerCase(), words),
    [words],
  );
  const overrideOpen = useCallback(
    (id: string) => (needle ? !filterCollapsedOverrides.has(id) : expandedOverrides.has(id)),
    [expandedOverrides, filterCollapsedOverrides, needle],
  );
  const setOverrideOpen = useCallback(
    (id: string, open: boolean) => {
      const update = needle ? setFilterCollapsedOverrides : setExpandedOverrides;
      update((previous) => {
        const next = new Set(previous);
        if (needle ? !open : open) next.add(id);
        else next.delete(id);
        return next;
      });
    },
    [needle],
  );
  const filterRows = useCallback(
    (rows: PropertyRow[], section = "") =>
      matches(section)
        ? rows
        : rows.filter(
            (row) => matches(row.label) || matches(row.description ?? ""),
          ),
    [matches],
  );
  const propertySearch = (
    <div className="sticky top-0 z-10 bg-sidebar px-2 py-1">
      <PanelHeaderSearch
        aria-label="Filter Properties"
        placeholder="Filter Properties"
        value={propertyQuery}
        onChange={(value) => {
          setPropertyQuery(value);
          setFilterCollapsedComponents(new Set());
          setFilterCollapsedOverrides(new Set());
        }}
      />
    </div>
  );
  const noMatchingProperties = useMemo(
    () => (
      <Empty className="gap-2 p-4">
        <EmptyHeader>
          <EmptyTitle>No Matching Properties</EmptyTitle>
          <EmptyDescription>
            Try a property or component name, or clear the filter.
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    ),
    [],
  );
  const [addComponentAnchor, setAddComponentAnchor] = useState<{ x: number; y: number } | null>(null);
  const [componentSearch, setComponentSearch] = useState("");
  const [assetPick, setAssetPick] = useState<AssetPickRequest | null>(null);
  const [constraintTargetPick, setConstraintTargetPick] = useState<{ actorId: string; componentId: string } | null>(null);
  const [cameraPickerOpen, setCameraPickerOpen] = useState(false);
  const [envTexturePickOpen, setEnvTexturePickOpen] = useState(false);
  const [effectsLutPickOpen, setEffectsLutPickOpen] = useState(false);
  const [postProcessPick, setPostProcessPick] = useState<PostProcessPassPick>(null);
  const [sceneLayerPick, setSceneLayerPick] = useState<"add" | number | null>(
    null,
  );
  // Registry-derived views: rebuilt when the registry changes, not on every
  // edit of this Scene.
  const registryViews = useMemo(() => {
    void registryEpoch;
    const assets = assetRegistry?.list() ?? [];
    const pickerAssets = assets.map((asset) => ({
      guid: asset.header.guid,
      name: asset.header.name,
      type: asset.header.type,
      path: asset.path,
    }));
    const environmentGuids = new Set(assets
      .filter((asset) => isEnvironmentTexturePayload(asset.header.payload))
      .map((asset) => asset.header.guid));
    return {
      parentOf: classParentLookup(assets),
      pickerAssets,
      environmentPickerAssets: pickerAssets.filter((entry) => environmentGuids.has(entry.guid)),
      classEntries: gameInstanceClassEntries(assets),
      sceneLayerClasses: subclassClassEntries("SceneLayerActor", assets),
      classAssetGuid: classAssetGuidLookup(assets),
      projectComponentItems: projectAddComponentItems(assets),
      customEasingCurves: projectCustomEasingCurves(assets),
    };
  }, [assetRegistry, registryEpoch]);
  const { parentOf, pickerAssets, environmentPickerAssets, classEntries, sceneLayerClasses, classAssetGuid, projectComponentItems, customEasingCurves } = registryViews;
  // An open Material tab's unsaved domain wins over its saved header.
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const materialDomains = useMemo(() => {
    void registryEpoch;
    return materialDomainsFromAssets(assetRegistry?.list() ?? [], materialDocuments);
  }, [assetRegistry, materialDocuments, registryEpoch]);
  const postProcessPickerAssets = useMemo(() => {
    void registryEpoch;
    return materialPickerEntries(assetRegistry?.list() ?? [], materialDocuments, "postProcess");
  }, [assetRegistry, materialDocuments, registryEpoch]);
  const prefabDocuments = useOpenDocumentsOfKinds(PREFAB_KINDS);
  const sortingLayers =
    projectDocument?.settings.twoD.sortingLayers ?? DEFAULT_SORTING_LAYERS;
  const collisionLayers =
    projectDocument?.settings.physics?.collisionLayers ??
    DEFAULT_COLLISION_LAYERS;
  const assetLabel = useCallback(
    (guid: string | null | undefined) => {
      if (!guid) return undefined;
      return (
        assetRegistry?.getByGuid?.(guid)?.header.name ??
        pickerAssets.find((asset) => asset.guid === guid)?.name
      );
    },
    [assetRegistry, pickerAssets],
  );
  const assetType = useCallback(
    (guid: string | null | undefined) => {
      if (!guid) return undefined;
      return (
        assetRegistry?.getByGuid?.(guid)?.header.type ??
        pickerAssets.find((asset) => asset.guid === guid)?.type
      );
    },
    [assetRegistry, pickerAssets],
  );
  const fontHasFacetype = useCallback(
    (guid: string | null | undefined) => {
      if (!guid) return false;
      return fontAssetHasFacetype(
        assetRegistry?.getByGuid?.(guid)?.header.payload,
      );
    },
    [assetRegistry],
  );
  const fontHasMsdfJson = useCallback(
    (guid: string | null | undefined) => {
      if (!guid) return false;
      return fontAssetHasMsdfJson(
        assetRegistry?.getByGuid?.(guid)?.header.payload,
      );
    },
    [assetRegistry],
  );
  const fontHasMsdfPng = useCallback(
    (guid: string | null | undefined) => {
      if (!guid) return false;
      return fontAssetHasMsdfPng(
        assetRegistry?.getByGuid?.(guid)?.header.payload,
      );
    },
    [assetRegistry],
  );
  const defaultFontGuid = projectDocument?.settings.fonts.defaultFontGuid;
  const fontPixelSize = useCallback(
    (guid: string | null | undefined) =>
      textFontPixelSize(guid, defaultFontGuid, (target) => assetRegistry?.getByGuid?.(target)?.header.payload),
    [assetRegistry, defaultFontGuid],
  );

  const doc = useOpenDocument(documentId);
  const documentScene = isSceneWorkspaceKind(doc?.ref.kind)
    ? (doc.content as SerializedScene)
    : null;
  // In Timeline mode the selected actors show, and edit, what the clip previews at the playhead.
  const { scene, commit: commitScene } = useTimelineActorInspector(documentId, documentScene, selectedActorIds);
  const sceneRef = useRef<SerializedScene | null>(scene);
  sceneRef.current = scene;
  const overlay = doc?.ref.kind === "scene-layer";
  const postProcessEntries = useMemo(
    () => normalizeScenePostProcessStack(scene?.settings.postProcessStack),
    [scene?.settings.postProcessStack],
  );
  // Actors by id, first of an id winning as `findActor` does: a large selection looks each up once.
  const sceneActors = scene?.actors;
  const actorsById = useMemo(() => {
    const byId = new Map<string, SerializedActor>();
    for (const entry of sceneActors ?? []) if (!byId.has(entry.id)) byId.set(entry.id, entry);
    return byId;
  }, [sceneActors]);
  // Follows `sceneRef`, for callbacks that keep their identity across edits.
  const actorsByIdRef = useRef(actorsById);
  actorsByIdRef.current = actorsById;
  // What Scene Layer layout makes of the current document, for the sizes Fill and Size to Content decide. Only a
  // Scene Layer's component rows read the actors for it, so a world Scene's stay memoized across actor edits. The
  // nested content the viewport previews is laid out with them, so a Switcher sized to its entry shows that size.
  const nestedPreview = useSceneLayerNestedPreview(overlay ? sceneActors : null, { documentId, layoutOptions: overlayLayoutOptions });
  const laidOut = useOverlayLaidOut(nestedPreview?.actors ?? null);
  const layoutActorsById = overlay ? actorsById : null;
  const actorId = selectedActorIds[0] ?? null;
  const actor = actorId ? (actorsById.get(actorId) ?? null) : null;
  // The primary actor first; stabilized element-by-element so unrelated actor edits keep the same array.
  const selectedActorsRef = useRef<SerializedActor[]>([]);
  const selectedActors = useMemo(() => {
    const next = selectedActorIds
      .map((id) => actorsById.get(id))
      .filter((entry): entry is SerializedActor => entry !== undefined);
    const prev = selectedActorsRef.current;
    if (prev.length === next.length && prev.every((entry, idx) => entry === next[idx])) {
      return prev;
    }
    selectedActorsRef.current = next;
    return next;
  }, [actorsById, selectedActorIds]);
  // Transform-independent slice of selected actors: stays referentially identical during transform drags.
  const componentOwnersRef = useRef<ComponentOwner[]>([]);
  const selectedComponentOwners = useMemo(() => {
    const prev = componentOwnersRef.current;
    if (
      prev.length === selectedActors.length &&
      prev.every((entry, idx) => {
        const candidate = selectedActors[idx]!;
        return (
          entry.id === candidate.id &&
          entry.name === candidate.name &&
          entry.classId === candidate.classId &&
          entry.prefabGuid === candidate.prefabGuid &&
          entry.components === candidate.components
        );
      })
    ) {
      return prev;
    }
    const next: ComponentOwner[] = selectedActors.map(({ id, name, classId, prefabGuid, components }) => ({
      name,
      id,
      classId,
      prefabGuid,
      components,
    }));
    componentOwnersRef.current = next;
    return next;
  }, [selectedActors]);
  // Components of any external actor targeted by a selected CableComponent; unchanged by transform moves.
  const cableTargetComponentsRef = useRef<Map<string, readonly SerializedComponent[]>>(new Map());
  const cableTargetComponents = useMemo(() => {
    const next = new Map<string, readonly SerializedComponent[]>();
    for (const owner of selectedComponentOwners) {
      for (const component of owner.components) {
        if (component.classId !== "CableComponent") continue;
        const targetId = component.properties.targetActorId;
        if (typeof targetId === "string" && targetId && !next.has(targetId)) {
          const target = actorsById.get(targetId);
          if (target) next.set(targetId, target.components);
        }
      }
    }
    const prev = cableTargetComponentsRef.current;
    if (prev.size === next.size) {
      let same = true;
      for (const [id, comps] of next) {
        if (prev.get(id) !== comps) {
          same = false;
          break;
        }
      }
      if (same) return prev;
    }
    cableTargetComponentsRef.current = next;
    return next;
  }, [actorsById, selectedComponentOwners]);
  // Kept while the actors' ids and names are unchanged (a transform edit), so what reads it stays put.
  const [selectActorDisplayNames] = useState(createActorDisplayNamesSelector);
  const actorDisplayNames = selectActorDisplayNames(scene);
  const pickingClass = actor?.components.find((component) => component.id === constraintTargetPick?.componentId)?.classId;
  const pickingCableTarget = pickingClass === "CableComponent", pickingPortalLink = pickingClass === PORTAL_CLASS_ID;
  // Read while a Portal is chosen, or to name the one a selected Portal is linked with.
  const streamedPortalActors = useMemo(() => new Set(pickingPortalLink ? streamedSceneGuids(scene).keys()
    : selectedComponentOwners.flatMap((owner) => owner.components.flatMap((component) =>
      component.classId === PORTAL_CLASS_ID ? portalLinkOf(component.properties.linkTo)?.streamingActorId ?? [] : []))), [pickingPortalLink, scene, selectedComponentOwners]);
  const streamedPortals = useStreamedPortals(scene, actorDisplayNames, streamedPortalActors);
  const selectedParticleGuids = useMemo(
    () => particleSystemGuidsOf({ components: selectedComponentOwners.flatMap((entry) => entry.components) }),
    [selectedComponentOwners],
  );
  const particleParameters = useParticleSystemParameters(selectedParticleGuids);
  const classSaveGraphs = useClassGraphs();
  // Class variable values are edited with the project's types, assets and Classes, and name a Class by its asset's name.
  const { editors: valueEditors, picks: valuePicks } = useValueRowEditors();
  // An Object variable of an Actor Class can hold one of the Scene's actors.
  const valueRowEditors = useMemo((): ValueRowEditors => ({
    ...valueEditors,
    sceneActors: (classId) => sceneActorEntriesOf(sceneRef.current?.actors ?? [], classId, actorDisplayNames, parentOf),
  }), [actorDisplayNames, parentOf, valueEditors]);
  const pickEachValue = valuePicks.pickEach;
  const { classLabel } = useTimelinePropertyContext();
  const layerDocuments = useOpenDocumentsOfKinds(SCENE_LAYER_DOCUMENT_KINDS);
  const layerRows = useMemo(() => {
    void registryEpoch;
    return layerComponentRowContext(assetRegistry?.list() ?? [], classSaveGraphs, layerDocuments);
  }, [assetRegistry, classSaveGraphs, layerDocuments, registryEpoch]);
  const selectedClassIds = useMemo(
    () => selectedComponentOwners.map((entry) => entry.classId),
    [selectedComponentOwners],
  );
  const inheritedActorTags = useInheritedActorTags(selectedClassIds);
  // An actor's prefab template: its Prefab asset's when placed from one, else
  // its Class's ancestor-merged components. Cached per Prefab and Class.
  const templateOf = useMemo(() => {
    void registryEpoch; // Registry headers mutate without replacing the registry.
    const cache = new Map<string, SerializedComponent[] | undefined>();
    const resolve = ({ classId, prefabGuid }: Pick<SerializedActor, "classId" | "prefabGuid">) => {
      if (prefabGuid) {
        return prefabAssetTemplate({ asset: assetRegistry?.getByGuid(prefabGuid), openDocuments: prefabDocuments });
      }
      if (!Object.hasOwn(classSaveGraphs, classId)) return undefined;
      return mergedPrefabComponentsForClass({ classId, parentOf, graphs: classSaveGraphs }) ?? undefined;
    };
    return (owner: Pick<SerializedActor, "classId" | "prefabGuid">) => {
      const key = prefabTemplateKey(owner);
      if (!cache.has(key)) cache.set(key, resolve(owner));
      return cache.get(key);
    };
  }, [assetRegistry, classSaveGraphs, parentOf, prefabDocuments, registryEpoch]);

  const mutate = commitScene;

  // While a multi-selection edit runs, each actor's change lands on this
  // working copy instead of the Scene this render read. Reading `sceneRef`
  // keeps edit callbacks referentially stable across transform drags so
  // memoized component cards stay untouched.
  // Its changed actors wait in `changed` until the whole Scene is needed, so
  // the actor list is rebuilt once for the edit and not once per actor.
  const workingSceneRef = useRef<{ scene: SerializedScene; changed: Map<string, SerializedActor> } | null>(null);
  const changeScene = useCallback(
    (update: (current: SerializedScene) => SerializedScene) => {
      const working = workingSceneRef.current;
      if (working) {
        working.scene = update(withChangedActors(working.scene, working.changed));
        working.changed.clear();
      } else if (sceneRef.current) mutate(update(sceneRef.current));
    },
    [mutate],
  );
  /** Runs one edit's per-actor changes on one working copy and applies it once: one Scene change, one Undo step. */
  const batchSceneChange = useCallback(
    (apply: () => void) => {
      const currentScene = sceneRef.current;
      if (workingSceneRef.current || !currentScene) {
        apply();
        return;
      }
      const working = { scene: currentScene, changed: new Map<string, SerializedActor>() };
      workingSceneRef.current = working;
      let next: SerializedScene;
      try {
        apply();
        next = withChangedActors(working.scene, working.changed);
      } finally {
        workingSceneRef.current = null;
      }
      if (next !== currentScene) mutate(next);
    },
    [mutate],
  );

  const updateActorById = useCallback(
    (id: string, update: (actor: SerializedActor) => SerializedActor) => {
      const working = workingSceneRef.current;
      if (!working) {
        changeScene((current) => ({
          ...current,
          actors: current.actors.map((entry) => entry.id === id ? update(entry) : entry),
        }));
        return;
      }
      const actor = working.changed.get(id) ?? (working.scene === sceneRef.current
        ? actorsByIdRef.current.get(id)
        : working.scene.actors.find((entry) => entry.id === id));
      if (actor) working.changed.set(id, update(actor));
    },
    [changeScene],
  );
  const updateActor = useCallback(
    (update: (actor: SerializedActor) => SerializedActor) => {
      if (actorId) updateActorById(actorId, update);
    },
    [actorId, updateActorById],
  );
  const editTargets = useCallback(
    (
      targets: readonly ComponentTarget[],
      update: (component: SerializedComponent, ownerId: string) => SerializedComponent | null,
    ) =>
      batchSceneChange(() => {
        for (const { owner, component } of targets) {
          updateActorById(owner.id, (entry) => ({
            ...entry,
            components: entry.components.flatMap((candidate) => {
              if (candidate.id !== component.id) return [candidate];
              const next = update(candidate, owner.id);
              return next ? [next] : [];
            }),
          }));
        }
      }),
    [batchSceneChange, updateActorById],
  );

  // Focus Target choices across the Scene, read only by the focus rows of focus-target components
  // (`isFocusTargetClass`): stabilized across actor transform edits so component rows stay memoized.
  const selectionHasFocusRows = useMemo(
    () => selectedComponentOwners.some((entry) => entry.components.some((component) => isFocusTargetClass(component.classId))),
    [selectedComponentOwners],
  );
  // Auto Load of a Scene Streaming component needs one; asked only while such a component is selected.
  const sceneHasCamera = useMemo(
    () => scene?.viewportMode === "3d" && selectedComponentOwners.some((entry) => entry.components.some(({ classId }) => classId === "SceneStreamingComponent"))
      ? scene.actors.some((entry) => entry.components.some(({ classId }) => classId === "CameraComponent"))
      : undefined,
    [scene, selectedComponentOwners],
  );
  // A NavMesh says whether it reaches the Scenes they bring; asked only while one is selected.
  const sceneStreams = useMemo(
    () => scene !== null && selectedComponentOwners.some((entry) => entry.components.some(({ classId }) => classId === "NavMeshComponent")) &&
      scene.actors.some((entry) => entry.components.some(({ classId }) => classId === "SceneStreamingComponent")),
    [scene, selectedComponentOwners],
  );
  const focusTargetsCacheRef = useRef<{
    actorDisplayNames: ReadonlyMap<string, string>;
    actors: readonly SerializedActor[];
    targets: Array<{ value: string; label: string }>;
  } | null>(null);
  const focusTargets = useMemo(() => {
    if (!scene || !selectionHasFocusRows) return EMPTY_FOCUS_TARGETS;
    const prev = focusTargetsCacheRef.current;
    if (
      prev &&
      prev.actorDisplayNames === actorDisplayNames &&
      prev.actors.length === scene.actors.length &&
      prev.actors.every((entry, idx) => entry.id === scene.actors[idx]!.id && entry.components === scene.actors[idx]!.components)
    ) {
      return prev.targets;
    }
    const targets = scene.actors.flatMap((candidate) =>
      candidate.components
        .filter((entry) => isFocusTargetClass(entry.classId))
        .map((entry, index) => ({
          value: entry.id,
          label: `${actorDisplayNames.get(candidate.id) ?? candidate.name} / ${humanizePropertyLabel(entry.classId.replace(/Component$/, ""))} ${index + 1}`,
        })),
    );
    focusTargetsCacheRef.current = { actorDisplayNames, actors: scene.actors, targets };
    return targets;
  }, [actorDisplayNames, scene, selectionHasFocusRows]);

  const pixelMatchedCamera = useMemo(
    () => projectPixelMatchedLens(projectDocument),
    [projectDocument],
  );
  const collisionPresets = projectDocument?.settings.physics?.collisionPresets;
  const hasScene = scene !== null;
  const sceneViewportMode = scene?.viewportMode ?? "3d";
  const scenePhysicsWorld = scene?.settings.physicsWorld ?? "3d";
  const activeCollapsedComponents = needle ? filterCollapsedComponents : collapsedComponents;
  const componentDetails = useMemo(() => {
    void registryEpoch;
    const primaryOwner = selectedComponentOwners[0];
    if (!hasScene || !primaryOwner) return [];
    const isMulti = selectedComponentOwners.length > 1;
    const ownersById = new Map(selectedComponentOwners.map((entry) => [entry.id, entry] as const));
    const cardComponents = isMulti
      ? primaryOwner.components.filter((component, index, all) =>
          all.findIndex((candidate) => candidate.classId === component.classId) === index &&
          selectedComponentOwners.every((entry) => entry.components.some((candidate) => candidate.classId === component.classId)))
      : primaryOwner.components;
    const componentTargets = (component: SerializedComponent): ComponentTarget[] =>
      isMulti
        ? selectedComponentOwners.flatMap((owner) => {
            const match = owner.components.find((candidate) => candidate.classId === component.classId);
            return match ? [{ owner, component: match }] : [];
          })
        : [{ owner: primaryOwner, component }];
    const componentContext = (owner: ComponentOwner): ComponentPropertyContext => ({
      sceneHasCamera,
      sceneStreams,
      sortingLayers,
      collisionLayers,
      collisionPresets,
      assetLabel,
      assetType,
      assetPayload: (guid) => assetRegistry?.getByGuid?.(guid)?.header.payload,
      classAncestry: (guid) => {
        const asset = assetRegistry?.getByGuid?.(guid);
        return asset && isClassAssetType(asset.header.type) ? walkAncestry(classIdFromClassAsset(asset), parentOf) : [];
      },
      modelMaterialSlots: (guid) => normalizeModelPayload(
        modelDocuments.find((doc) => doc.ref.path === assetRegistry?.getByGuid?.(guid)?.path)?.content
          ?? assetRegistry?.getByGuid?.(guid)?.header.payload ?? {},
      ).materialSlots,
      fontHasFacetype,
      fontHasMsdfJson,
      fontHasMsdfPng,
      fontPixelSize,
      defaultFontGuid,
      physicsWorld: scenePhysicsWorld,
      viewportMode: sceneViewportMode,
      pixelMatchedCamera,
      onPickAsset: setAssetPick,
      materialDomain: (guid) => materialDomains[guid],
      areaEmissionStatus,
      actorLabel: (targetId) => actorDisplayNames.get(targetId),
      streamedPortals: streamedPortals.lookup,
      componentLayoutAxes: layoutActorsById
        ? (targetId, component) => {
            const target = layoutActorsById.get(targetId);
            return target ? componentLayoutAxes(target, component, (id) => layoutActorsById.get(id), laidOut) : null;
          }
        : undefined,
      componentClipping: laidOut ? (targetId, component) => laidOut.clipping(targetId, component.id) : undefined,
      elementSizeToContent: (targetId, component) => {
        const target = actorsByIdRef.current.get(targetId);
        return target ? overlayElementSizeToContent(target, component, (update) => updateActorById(targetId, update), (id) => actorsByIdRef.current.get(id)) : undefined;
      },
      actorComponents: (targetId) =>
        ownersById.get(targetId)?.components
          ?? cableTargetComponents.get(targetId)
          ?? actorsByIdRef.current.get(targetId)?.components
          ?? [],
      actorSaveVariables: () => saveGameVariables(owner.classId, classSaveGraphs, parentOf),
      componentSaveVariables: (classId) => saveGameVariables(classId, classSaveGraphs, parentOf),
      sceneLayerClasses,
      ...layerRows,
      classAssetGuid,
      focusTargets,
      customEasingCurves,
      onPickActor: (componentId) => setConstraintTargetPick({ actorId: owner.id, componentId }),
    });
    /** The Class's or Prefab's component a placed one follows. */
    const componentTemplate = (owner: ComponentOwner, component: SerializedComponent) => component.sourceId
      ? templateOf(owner)?.find((entry) => entry.id === component.sourceId)
      : undefined;
    const targetKey = ({ owner, component }: ComponentTarget) => `${owner.id}-${component.id}`;
    /** `card` names every component the card edits together: what its rotation rows edit (`rotationField`). */
    const componentRowSets = ({ owner, component }: ComponentTarget, card: string) => {
      const rotation = { field: card, item: targetKey({ owner, component }) };
      const template = componentTemplate(owner, component);
      const updateComponent: ComponentPropertyUpdate = (property, value, alsoSet) => {
        if (component.classId === "SceneStreamingComponent" && property === "sceneGuid") {
          const guid = typeof value === "string" ? value : null;
          updateActorById(owner.id, (entry) => ({ ...entry, components: setSceneStreamingTarget(entry.components, component.id, guid, assetLabel(guid) ?? "") }));
          return;
        }
        updateActorById(owner.id, (entry) => ({
          ...entry,
          components: entry.components.map((candidate) =>
            candidate.id === component.id
              ? patchInspectorComponentField(candidate, property, value, alsoSet)
              : candidate,
          ),
        }));
      };
      const sections = componentPropertySections(owner.id, component, updateComponent, { ...componentContext(owner), rotation }, template);
      const layoutRows = sections.layout;
      // A project Class component's values of its Class's variables, by member id (`var:<id>` fields).
      const classVariables = classSaveGraphs[component.classId] ? lineageVariables(component.classId, classSaveGraphs, parentOf) : [];
      const rows = [
        ...sections.own,
        ...classVariableValueRows({
          idPrefix: `${owner.id}-${component.id}`,
          ownerLabel: owner.name,
          className: classLabel(component.classId) ?? component.classId,
          editors: valueRowEditors,
          variables: classVariables,
          stored: component.variables,
          inherited: template?.variables,
          showAll: classVariables.length > 0,
          update: (memberId, value) => updateComponent(variableOverrideKey(memberId), value),
        }),
      ];
      const colliderRows =
        component.classId === "ColliderComponent" || component.classId === "SceneStreamingComponent"
          ? spatialTransformPropertyRows(
              `${owner.id}-${component.id}`,
              sceneViewportMode,
              component.transform ?? identitySerializedTransform(),
              (transform) =>
                updateActorById(owner.id, (entry) => ({
                  ...entry,
                  components: entry.components.map((candidate) =>
                    candidate.id === component.id
                      ? { ...candidate, transform }
                      : candidate,
                  ),
                })),
              {
                defaults: template && (template.transform ?? identitySerializedTransform()),
                scaleLink: linkedScale.link(scaleLinkKey.actorComponent(owner.id, component.id)),
                pixelUnits: overlay,
                rotation,
              },
            )
          : [];
      const parameterRows = component.classId === "ParticleComponent"
        ? particleParameterOverrideRows(owner.id, component,
          particleParameters.get(String(component.properties.particleSystemGuid ?? "")) ?? [], updateComponent, template)
        : [];
      // Render Transform: the card's own grid (drawn only, never laid out or hit).
      const renderTransformRows = componentRenderTransformPropertyRows(owner.id, component, updateComponent, { template });
      return { template, layoutRows, rows, colliderRows, parameterRows, renderTransformRows };
    };
    const mergeTargetRows = (targets: readonly ComponentTarget[], sets: readonly PropertyRow[][]) => {
      const card = `${targets[0]!.owner.id}-${targets[0]!.component.id}-`;
      const items = sets.map((rows, index) => {
        const own = `${targets[index]!.owner.id}-${targets[index]!.component.id}-`;
        return own === card ? rows : rows.map((row) => row.id.startsWith(own) ? { ...row, id: card + row.id.slice(own.length) } : row);
      });
      const merged = mergePropertyRows(items, { batch: batchSceneChange });
      if (items.length < 2) return merged;
      // A Class variable's Asset or Class pick goes to every actor; a component's own asset rows pick by property.
      return merged.map((row): PropertyRow => row.kind !== "asset" ? row : {
        ...row,
        onPick: () => pickEachValue(items.flatMap((rows) => {
          const entry = rows.find((candidate) => candidate.id === row.id);
          return entry?.kind === "asset" ? [entry.onPick] : [];
        }), batchSceneChange),
      });
    };
    return cardComponents
      .map((component) => {
        const index = primaryOwner.components.indexOf(component);
        const targets = componentTargets(component);
        const card = targets.map(targetKey).join();
        const sets = targets.map((target) => componentRowSets(target, card));
        // One label when every selected component shows the same one; else the type label, with the asset all share.
        const labels = targets.map((target) => prefabComponentLabelParts(target.component, assetLabel));
        const unnamed = targets.map((target) => prefabComponentLabelParts({ ...target.component, name: undefined }, assetLabel));
        const nameParts = labels.every((parts) => parts.name === labels[0]!.name && parts.detail === labels[0]!.detail)
          ? labels[0]!
          : unnamed.every((parts) => parts.detail === unnamed[0]!.detail)
            ? unnamed[0]!
            : { name: unnamed[0]!.name };
        const title = nameParts.detail ? `${nameParts.name} ${nameParts.detail}` : nameParts.name;
        const typeLabel = componentTypeLabel(component.classId);
        const extraLabels = component.classId === "2DDropdownComponent" ? "Options Items Select Dropdown" :
          component.classId === "2DGridPanelComponent" ? "Column Fill Row Fill" :
          component.classId === "SceneStreamingComponent" ? "Fit Bounds to Target Scene" :
          component.classId === "NavMeshComponent" && component.properties.type !== "dynamic"
            ? "Bake NavMesh"
            : component.classId === "2DRichTextComponent"
              ? "Text Appear Modes Fade Scale Slide Instant Off"
            : [
                  "Text3DComponent",
                  "2DTextComponent",
                ].includes(component.classId)
              ? "Text"
              : component.classId === "2DPanelComponent"
                ? "Nine Slice"
                : component.classId === "RenderTargetCaptureComponent"
                  ? "Capture Actors"
                  : component.classId === "RagdollComponent"
                    ? "Bone Names"
                    : "";
        return {
          component,
          template: sets[0]!.template,
          index,
          canMoveUp: index > 0 && [component, primaryOwner.components[index - 1]!].every((entry) => !componentTemplate(primaryOwner, entry)),
          title,
          nameParts,
          editComponent: (update: (candidate: SerializedComponent) => SerializedComponent) => editTargets(targets, update),
          removeComponent: () => editTargets(targets, () => null),
          layoutRows: filterRows(mergeTargetRows(targets, sets.map((set) => set.layoutRows)), `${title} Layout`),
          rows: filterRows(mergeTargetRows(targets, sets.map((set) => set.rows)), `${title} ${typeLabel}`),
          // A 2D component's own rows sit under its type label, after its Layout and before its Render Transform.
          ownTitle: sets.some((set) => set.layoutRows.length > 0 || set.renderTransformRows.length > 0) ? typeLabel : undefined,
          colliderRows: filterRows(mergeTargetRows(targets, sets.map((set) => set.colliderRows)), `${title} Transform`),
          parameterRows: filterRows(mergeTargetRows(targets, sets.map((set) => set.parameterRows)), `${title} Parameters`),
          renderTransformRows: filterRows(mergeTargetRows(targets, sets.map((set) => set.renderTransformRows)), `${title} Render Transform`),
          // Class extras edit one component's own data, so a multi-selection leaves them out.
          showExtras: !isMulti &&
            (matches(title) || Boolean(extraLabels && matches(extraLabels))),
          expanded: !activeCollapsedComponents.has(`${primaryOwner.id}:${component.id}`),
        };
      })
      .filter(
        (entry) =>
          matches(entry.title) ||
          entry.layoutRows.length ||
          entry.rows.length ||
          entry.colliderRows.length ||
          entry.parameterRows.length ||
          entry.renderTransformRows.length ||
          entry.showExtras,
      );
  }, [
    sceneHasCamera,
    sceneStreams,
    classLabel,
    valueRowEditors,
    pickEachValue,
    selectedComponentOwners,
    hasScene,
    overlay,
    layoutActorsById,
    laidOut,
    sortingLayers,
    collisionLayers,
    collisionPresets,
    assetLabel,
    assetType,
    assetRegistry,
    registryEpoch,
    modelDocuments,
    fontHasFacetype,
    fontHasMsdfJson,
    fontHasMsdfPng,
    fontPixelSize,
    defaultFontGuid,
    scenePhysicsWorld,
    sceneViewportMode,
    pixelMatchedCamera,
    materialDomains,
    areaEmissionStatus,
    actorDisplayNames,
    streamedPortals,
    cableTargetComponents,
    classSaveGraphs,
    parentOf,
    sceneLayerClasses,
    layerRows,
    classAssetGuid,
    focusTargets,
    customEasingCurves,
    templateOf,
    updateActorById,
    linkedScale,
    particleParameters,
    batchSceneChange,
    editTargets,
    filterRows,
    matches,
    activeCollapsedComponents,
  ]);

  // The constraint / cable target list covers every actor, so it is built only
  // while its picker is open; closed, the picker keeps the last list so it
  // fades out intact. A selected actor never targets itself, so the list
  // leaves out every selected actor.
  const constraintPickerOpen =
    actor !== null && constraintTargetPick?.actorId === actor.id;
  const openConstraintTargets = useMemo((): SearchDialogItem[] | null => {
    if (!constraintPickerOpen || !scene || !actor) return null;
    if (pickingPortalLink) return portalLinkItems(scene.actors, actorDisplayNames, constraintTargetPick!, streamedPortals.sources);
    const selected = new Set(selectedActors.map((entry) => entry.id));
    return [
      {
        id: "",
        label: pickingCableTarget ? "Self" : "None",
        description: pickingCableTarget
          ? "Use this actor's cable or a local component"
          : "Leave the constraint unconnected",
      },
      ...(pickingCableTarget
        ? scene.actors
            .filter((candidate) => candidate.id !== actor.id && !selected.has(candidate.id))
            .map((candidate) => ({
              id: candidate.id,
              label: actorDisplayNames.get(candidate.id)!,
              description: classMenuLabel(candidate.classId, classLabel),
              group: "Actors",
            }))
        : physicsConstraintTargets(scene, actor.id, classLabel).filter((candidate) => !selected.has(candidate.id))),
    ];
  }, [actor, actorDisplayNames, classLabel, constraintPickerOpen, constraintTargetPick, pickingCableTarget, pickingPortalLink, scene, selectedActors, streamedPortals]);
  const constraintTargetItems = useRetainedValue(openConstraintTargets, NO_SEARCH_ITEMS);

  if (!scene) {
    return (
      <PanelFrame data-testid="scene-details-panel">
        <p className="p-4 text-sm text-muted-foreground">Open a scene.</p>
      </PanelFrame>
    );
  }

  // The Scene's settings and each actor selection remember their own scroll offset in this document's Inspector.
  const view = inspectorScrollMemory(documentId, "scene-details");
  if (!actor) {
    return (
      <PanelFrame data-testid="scene-details-panel" scrollMemory={view("scene")}>
        {propertySearch}
        <SceneDetailsSettings
          scene={scene}
          overlay={overlay}
          projectDocument={projectDocument}
          renderSettings={renderSettings}
          changeScene={changeScene}
          classEntries={classEntries}
          pickerAssets={pickerAssets}
          environmentPickerAssets={environmentPickerAssets}
          postProcessPickerAssets={postProcessPickerAssets}
          postProcessEntries={postProcessEntries}
          matches={matches}
          filterRows={filterRows}
          overrideOpen={overrideOpen}
          setOverrideOpen={setOverrideOpen}
          noMatchingProperties={noMatchingProperties}
          envTexturePickOpen={envTexturePickOpen}
          setEnvTexturePickOpen={setEnvTexturePickOpen}
          effectsLutPickOpen={effectsLutPickOpen}
          setEffectsLutPickOpen={setEffectsLutPickOpen}
          cameraPickerOpen={cameraPickerOpen}
          setCameraPickerOpen={setCameraPickerOpen}
          postProcessPick={postProcessPick}
          setPostProcessPick={setPostProcessPick}
          sceneLayerPick={sceneLayerPick}
          setSceneLayerPick={setSceneLayerPick}
          updateProjectSettings={updateProjectSettings}
        />
      </PanelFrame>
    );
  }

  const multiSelection = selectedActors.length > 1;
  const sceneActorById = (id: string) => actorsById.get(id);
  const spatialActors = selectedActors;
  // Layer 3D geometry rotates and scales in 3D but keeps 2D placement; the viewport keeps the 2D box.
  const transformMode: TransformRowsMode = overlay && spatialActors.length > 0 && spatialActors.every(isSceneLayer3DActor)
    ? "layer3d"
    : scene.viewportMode;
  const shapeComponents = actor.components.filter((component) =>
    component.classId === "SplineComponent" || component.classId === DEFORMER_COMPONENT_CLASS_ID || waterKindForClass(component.classId) !== null,
  );
  const activeShapeComponent = !multiSelection && !actor.locked
    ? shapeComponents.find((component) => shapeEditTarget?.actorId === actor.id && shapeEditTarget.componentId === component.id) ?? shapeComponents[0]
    : undefined;
  const updateSelectedActors = (
    update: (entry: SerializedActor) => SerializedActor,
  ) => {
    const ids = new Set(selectedActorIds);
    changeScene((current) => ({
      ...current,
      actors: current.actors.map((entry) =>
        ids.has(entry.id) ? update(entry) : entry,
      ),
    }));
  };
  const tagsOf = (entry: SerializedActor): TagContainer =>
    entry.properties?.[ACTOR_TAGS_PROPERTY] === undefined
      ? inheritedActorTags(entry.classId)
      : normalizeTagContainer(entry.properties[ACTOR_TAGS_PROPERTY]);
  const withTags = (entry: SerializedActor, tags: TagContainer): SerializedActor => {
    const properties = withActorTags(entry.properties, tags, inheritedActorTags(entry.classId));
    const next = { ...entry, ...(properties ? { properties } : {}) };
    if (!properties) delete next.properties;
    return next;
  };
  const tagsRow = ((): PropertyRow | null => {
    if (!multiSelection) {
      return {
        kind: "tag-container",
        id: "actor-tags",
        label: "Tags",
        value: tagsOf(actor),
        defaultValue: inheritedActorTags(actor.classId),
        inherits: true,
        overridden: actor.properties?.[ACTOR_TAGS_PROPERTY] !== undefined,
        onReset: () => updateActor((entry) => withTags(entry, inheritedActorTags(entry.classId))),
        onChange: (tags) => updateActor((entry) => withTags(entry, tags)),
      };
    }
    const tagLists = selectedActors.map((entry) => tagsOf(entry).Tags);
    const common = tagLists[0]!.filter((tag) => tagLists.every((tags) => tags.includes(tag)));
    const inherited = selectedActors.map((entry) => inheritedActorTags(entry.classId));
    const sharedDefault = inherited.every((tags) => sameActorTags(tags, inherited[0]!)) ? inherited[0] : undefined;
    return {
      kind: "tag-container",
      id: "actor-tags",
      label: "Tags",
      value: { Tags: common },
      mixed: tagLists.some((tags) => !sameActorTags({ Tags: tags }, { Tags: tagLists[0]! })),
      defaultValue: sharedDefault,
      inherits: true,
      overridden: selectedActors.some((entry) => entry.properties?.[ACTOR_TAGS_PROPERTY] !== undefined),
      // Reset gives each actor its Class's Tags; picking a Tag adds it to, or
      // removes it from, every actor and keeps the rest of each actor's own.
      onReset: () => updateSelectedActors((entry) => withTags(entry, inheritedActorTags(entry.classId))),
      onChange: (tags) => updateSelectedActors((entry) => {
        const kept = tagsOf(entry).Tags.filter((tag) => !common.includes(tag) || tags.Tags.includes(tag));
        return withTags(entry, { Tags: [...new Set([...kept, ...tags.Tags])] });
      }),
    };
  })();
  // Scene Layer layout splits the transform: 2D content shows Size (pixels) for Scale, and a slotted selection's Size
  // and Z-Order go to their own groups.
  const layoutTransform = overlayTransformGroups(spatialActors.length === 0 ? [] : multiSelection
    ? selectionTransformPropertyRows(
        spatialActors,
        transformMode,
        (update) => updateSelectedActors((entry) => keepSlottedPosition(entry, update(entry), sceneActorById)),
        linkedScale,
        overlay,
      )
    : spatialTransformPropertyRows(
        "actor",
        transformMode,
        actor.transform,
        (transform) => updateActor((entry) => ({ ...entry, transform })),
        { scaleLink: linkedScale.link(scaleLinkKey.actor(actor.id)), pixelUnits: overlay, rotation: { field: actor.id } },
      ), overlay ? spatialActors : [], sceneActorById, laidOut, updateSelectedActors);
  const transformRows: PropertyRow[] = [
    {
      kind: "text",
      id: "actor-name",
      label: "Name",
      required: true,
      value: actor.name,
      mixed: selectedActors.some((entry) => entry.name !== actor.name),
      onChange: (name) => updateSelectedActors((entry) => ({ ...entry, name })),
    },
    ...layoutTransform.transform,
    // A Scene Layer actor's Visibility replaces Visible (`overlay-visibility.ts`).
    ...(spatialActors.length === 0 || !overlay ? [] : [overlayVisibilityRow("actor-visibility", spatialActors.map(overlayActorVisibility),
      (state) => updateSelectedActors((entry) => withOverlayActorVisibility(entry, state)))]),
    ...(spatialActors.length === 0 || overlay ? [] : [{
      kind: "boolean",
      id: "actor-visible",
      label: "Visible",
      value: spatialActors[0]?.visible ?? true,
      mixed: spatialActors.some((entry) => entry.visible !== spatialActors[0]?.visible),
      defaultValue: true,
      onChange: (visible) =>
        updateSelectedActors((entry) => ({ ...entry, visible })),
    } satisfies PropertyRow]),
    {
      kind: "boolean",
      id: "actor-locked",
      label: "Locked",
      value: actor.locked,
      mixed: selectedActors.some((entry) => entry.locked !== actor.locked),
      defaultValue: false,
      onChange: (locked) => {
        updateSelectedActors((entry) => ({ ...entry, locked }));
        setSelectedActorIds(selectedActors.reduce(
          (ids, entry) => selectionAfterLockChange(ids, entry.id, locked),
          selectedActorIds,
        ));
      },
    },
    ...(tagsRow ? [tagsRow] : []),
    // Every variable of the placed actor's Class lineage, with its own value where it has one (by member id), and any
    // value whose variable is gone.
    ...(multiSelection ? [] : classVariableValueRows({
      idPrefix: `actor-${actor.id}`,
      ownerLabel: actor.name,
      className: classLabel(actor.classId) ?? actor.classId,
      editors: valueRowEditors,
      variables: lineageVariables(actor.classId, classSaveGraphs, parentOf),
      stored: actor.variables,
      showAll: true,
      update: (memberId, value) => updateActor((entry) => {
        const variables = { ...(entry.variables ?? {}) };
        if (value === undefined) delete variables[memberId];
        else variables[memberId] = value;
        const next: SerializedActor = { ...entry, variables };
        if (Object.keys(variables).length === 0) delete next.variables;
        return next;
      }),
    })),
  ];

  const visibleTransformRows = filterRows(transformRows, "Actor Transform");
  const visibleSlotRows = overlay ? filterRows(overlaySlotPropertyRows(spatialActors, sceneActorById, updateSelectedActors), "Layout Slot") : [];
  // A top-level element's Canvas slot: how it follows the screen when the screen is not the canvas's shape.
  const layerCanvas = normalizeSceneLayerCanvasDesign(scene.settings.layerCanvas);
  const visibleCanvasRows = overlay ? filterRows(overlayCanvasPropertyRows(spatialActors, sceneActorById, {
    design: sceneLayerPlayCanvas(layerCanvas, { resolution: sceneLayerDesignResolution(projectDocument?.settings.render) }, null),
    rootAnchor: layerCanvas.rootAnchor,
    laidOut,
  }, updateSelectedActors), "Layout Canvas") : [];
  const visibleSizeRows = overlay ? filterRows(layoutTransform.size, "Layout Size") : [];
  const visibleSizeLimitRows = overlay ? filterRows(overlaySizeLimitPropertyRows(spatialActors, sceneActorById, updateSelectedActors), "Layout Size Limits") : [];
  const visibleZOrderRows = overlay ? filterRows(layoutTransform.zOrder, "Order") : [];
  const visibleContainerRows = overlay ? filterRows(overlayContainerPropertyRows(spatialActors, updateSelectedActors, laidOut ? (id) => laidOut.clipping(id) : undefined, sceneActorById), "Layout Container") : [];
  // Render Transform: drawn only, never laid out or hit (`render-transform-property-rows.ts`).
  const visibleRenderTransformRows = overlay && spatialActors.length > 0 ? filterRows(actorRenderTransformPropertyRows(spatialActors, updateSelectedActors,
    { scaleLink: linkedScale.link(`${scaleLinkKey.actor(actor.id)}/renderScale`) }), "Render Transform") : [];

  const componentTargets = (component: SerializedComponent): ComponentTarget[] =>
    multiSelection
      ? selectedComponentOwners.flatMap((owner) => {
          const match = owner.components.find((candidate) => candidate.classId === component.classId);
          return match ? [{ owner, component: match }] : [];
        })
      : [{ owner: selectedComponentOwners[0] ?? actor, component }];
  /** The components an edit from the card of the primary actor's `componentId` changes. */
  const pickTargets = (componentId: string): ComponentTarget[] => {
    const component = actor.components.find((candidate) => candidate.id === componentId);
    return component ? componentTargets(component) : [];
  };
  const componentWords = searchWords(componentSearch);
  const shownComponentDetails = componentWords.length > 0
    ? componentDetails.filter(({ title }) => holdsSearchWords(title.toLowerCase(), componentWords))
    : componentDetails;
  const addComponentLabel = `Add Component to ${multiSelection ? `${selectedActors.length} Actors` : actor.name}`;
  // Model Materials is offered when every Mesh the pick changes shows a Model.
  const pickedComponents = assetPick ? pickTargets(assetPick.componentId) : [];
  const pickedMeshesHaveModels = assetPick?.property === "materialGuid" && pickedComponents.length > 0 &&
    pickedComponents.every(({ component }) => component.classId === "MeshComponent" && Boolean(component.properties.assetGuid));

  return (
    <PanelFrame data-testid="scene-details-panel" scrollMemory={view(`actors:${sortedIdsKey(selectedActors.map((entry) => entry.id))}`)}>
      {propertySearch}
      <div className="flex flex-col gap-2 pb-4">
        {visibleTransformRows.length > 0 ? (
          <DocumentationOwnerContext.Provider value={overlay ? GUIDE_OWNERS.sceneLayerActor : GUIDE_OWNERS.actor}>
            <PropertyGrid
              title={
                multiSelection ? `${selectedActors.length} Actors` : actor.name
              }
              rows={visibleTransformRows}
              data-testid="actor-transform-grid"
            />
          </DocumentationOwnerContext.Provider>
        ) : null}
        {/* Layout: how the actor's parent places it (Slot, Size, Size Limits) and how it holds its children (Container). */}
        {visibleSlotRows.length + visibleCanvasRows.length + visibleSizeRows.length + visibleSizeLimitRows.length + visibleContainerRows.length > 0 ? (
          <div className="flex flex-col" data-testid="actor-layout-section">
            <PropertySectionTitle>Layout</PropertySectionTitle>
            {visibleSlotRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerSlot}><PropertyGrid rows={visibleSlotRows} data-testid="actor-slot-grid" /></DocumentationOwnerContext.Provider> : null}
            {visibleCanvasRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerCanvas}><PropertyGrid title="Canvas" rows={visibleCanvasRows} data-testid="actor-canvas-grid" /></DocumentationOwnerContext.Provider> : null}
            {visibleSizeRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerSize}><PropertyGrid rows={visibleSizeRows} data-testid="actor-size-grid" /></DocumentationOwnerContext.Provider> : null}
            {visibleSizeLimitRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerSize}><PropertyGrid rows={visibleSizeLimitRows} data-testid="actor-size-limits-grid" /></DocumentationOwnerContext.Provider> : null}
            {visibleContainerRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerContainer}><PropertyGrid rows={visibleContainerRows} data-testid="actor-container-grid" /></DocumentationOwnerContext.Provider> : null}
          </div>
        ) : null}
        {visibleZOrderRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerOrder}><PropertyGrid title="Order" rows={visibleZOrderRows} data-testid="actor-order-grid" /></DocumentationOwnerContext.Provider> : null}
        {visibleRenderTransformRows.length > 0 ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerRenderTransform}><PropertyGrid title="Render Transform" rows={visibleRenderTransformRows} data-testid="actor-render-transform-grid" /></DocumentationOwnerContext.Provider> : null}
        {!multiSelection && walkAncestry(actor.classId, parentOf).includes("SceneLayerActorSwitcher") && matches("Scene Layer Actors Switcher Initial Index Preview Entry Defaults") ? <SceneLayerSwitcherFields classId={actor.classId} properties={actor.properties ?? {}} preview={{ documentId, switcherId: actor.id }} onChange={properties => updateActor(entry => ({ ...entry, properties }))} /> : null}
        {!visibleTransformRows.length && !componentDetails.length
          ? noMatchingProperties
          : null}
        {/* The Components panel's header: find a component, or add one to every selected actor. */}
        <div className="mx-2 flex items-center gap-1" data-testid="details-components-header">
          <PanelHeaderSearch
            placeholder="Search components"
            aria-label="Search components"
            value={componentSearch}
            onChange={setComponentSearch}
            data-testid="details-component-search"
          />
          <PanelHeaderAction
            edits
            label={addComponentLabel}
            onClick={(event) => setAddComponentAnchor(anchorBelow(event.currentTarget))}
            data-testid="details-add-component"
          >
            <PlusIcon />
          </PanelHeaderAction>
        </div>
        {componentWords.length > 0 && !shownComponentDetails.length && componentDetails.length ? (
          <p className="mx-2 text-xs text-muted-foreground" data-testid="details-component-search-empty">
            No Matching Components
          </p>
        ) : null}
        {shownComponentDetails.map(({ editComponent, removeComponent, ...detail }) => (
          <SceneComponentCard
            key={detail.component.id}
            {...detail}
            actorId={actor.id}
            actorLocked={actor.locked}
            actorComponents={actor.components}
            captureActors={
              detail.showExtras &&
              detail.component.classId === "RenderTargetCaptureComponent" &&
              detail.component.properties.captureOnlyActors === true
                ? scene.actors
                : undefined
            }
            parentOf={parentOf}
            updateActor={updateActor}
            editComponent={editComponent}
            removeComponent={removeComponent}
            renaming={renamingComponentKey === `${actor.id}:${detail.component.id}`}
            setRenamingComponentKey={setRenamingComponentKey}
            setCollapsedKeys={needle ? setFilterCollapsedComponents : setCollapsedComponents}
            shapeEditable={!multiSelection && shapeComponents.includes(detail.component)}
            shapeEditing={activeShapeComponent?.id === detail.component.id}
            multiSelection={multiSelection}
            setShapeEditTarget={setShapeEditTarget}
            navBake={navBake}
          />
        ))}
      </div>
      <AssetPicker
        open={assetPick !== null}
        onOpenChange={(open) => {
          if (!open) setAssetPick(null);
        }}
        assets={materialSlotPickerAssets(assetPick?.materialDomain, pickRequestAssets(assetPick, pickerAssets), (guid) => materialDomains[guid],
          pickedMeshesHaveModels ? MODEL_MATERIALS_PICKER_ENTRY : undefined)}
        allowedTypes={assetPick?.allowedTypes}
        // Domain rows (Text Material) only accept Materials of that domain, so
        // Create New makes one; a parentless Material Instance would be refused.
        createTypes={assetPick?.materialDomain ? ["Material"] : undefined}
        createOptions={assetPick?.materialDomain ? { materialDomain: assetPick.materialDomain } : undefined}
        title={assetPick?.title ?? "Pick Asset"}
        allowNone
        onPick={(guid) => {
          if (!assetPick || !pickRequestTakes(assetPick, guid)) return;
          if (!materialSlotTakes(assetPick.materialDomain, guid, (entry) => materialDomains[entry], [MODEL_MATERIALS_PICKER_ENTRY.guid])) return;
          const { componentId, property } = assetPick;
          batchSceneChange(() => {
            for (const { owner, component: picked } of pickTargets(componentId)) {
              if (property === "sceneGuid" && picked.classId === "SceneStreamingComponent") {
                updateActorById(owner.id, (entry) => ({ ...entry, components: setSceneStreamingTarget(entry.components, picked.id, guid, assetLabel(guid) ?? "") }));
                continue;
              }
              updateActorById(owner.id, (entry) => ({
                ...entry,
                components: entry.components.map((candidate) => {
                  if (candidate.id !== picked.id) return candidate;
                  let properties = patchInspectorComponentProperty(
                    candidate,
                    property,
                    guid,
                  );
                  if (
                    property === "fontAssetGuid" &&
                    (candidate.classId === "2DTextComponent" ||
                      candidate.classId === "2DRichTextComponent")
                  ) {
                    const pair = Boolean(
                      guid && fontHasMsdfJson(guid) && fontHasMsdfPng(guid),
                    );
                    if (!pair) {
                      properties = patchComponentProperties(
                        properties,
                        "renderer",
                        "bitmap",
                      );
                    }
                  }
                  return { ...candidate, properties };
                }),
              }));
            }
          });
          setAssetPick(null);
        }}
        data-testid="details-asset-picker"
      />
      <ValueRowPickers editors={valueRowEditors} picks={valuePicks} />
      <SearchDialog
        open={constraintPickerOpen}
        onOpenChange={(open) => { if (!open) setConstraintTargetPick(null); }}
        title={pickingPortalLink ? "Pick Portal" : "Pick Target Actor"}
        description={pickingPortalLink ? "Choose the Portal this one shows and leads to." : pickingCableTarget ? "Choose an actor for the cable end, or Self for a local attachment." : "Choose a physics actor in this scene. Both actors need collision; at least one must be dynamic."}
        placeholder={pickingPortalLink ? "Search Portals" : pickingCableTarget ? "Search Actors" : "Search Physics Actors"}
        emptyLabel={pickingPortalLink ? "No Matching Portals" : pickingCableTarget ? "No Matching Actors" : "No Matching Physics Actors"}
        items={constraintTargetItems}
        onSelect={(targetActorId) => {
          if (constraintTargetPick?.actorId !== actor.id) return;
          const pickedSelf = targetActorId === portalLinkId(constraintTargetPick);
          editTargets(pickTargets(constraintTargetPick.componentId), (component, ownerId) => ({
            ...component,
            // Self is each edited Portal's own.
            properties: pickingPortalLink
              ? patchInspectorComponentProperty(component, "linkTo", portalLinkValue(pickedSelf ? { actorId: ownerId, componentId: component.id } : portalLinkFromId(targetActorId)))
              : pickingCableTarget
              ? patchInspectorComponentProperty(component, "targetActorId", targetActorId || null)
              : { ...component.properties, targetActorId },
          }));
          setConstraintTargetPick(null);
        }}
        data-testid={pickingPortalLink ? "details-portal-link-picker" : pickingCableTarget ? "details-cable-target-picker" : "details-constraint-target-picker"}
      />
      <AddComponentMenu
        open={addComponentAnchor !== null}
        onOpenChange={(open) => {
          if (!open) setAddComponentAnchor(null);
        }}
        anchor={addComponentAnchor}
        title={addComponentLabel}
        projectItems={projectComponentItems}
        overlay={overlay}
        physicsWorld={scene.settings.physicsWorld}
        onSelect={(selection) =>
          updateSelectedActors((entry) => {
            // In a Scene Layer, a 2D element added to one actor goes into its root container.
            const placement = overlay && !multiSelection
              ? addedComponentPlacement(entry.components, selection.classId, selection.ancestry)
              : null;
            return {
              ...entry,
              components: [
                ...entry.components,
                {
                  id: newGuid(),
                  classId: selection.classId,
                  ...(placement ? { parentId: placement.parentId } : {}),
                  ...(selection.classId === "ColliderComponent" ? { transform: fittedColliderTransform(entry.components, null) } : {}),
                  // A box added under another element takes its content's size.
                  properties: componentPropertiesUnder(selection.classId, {
                    ...defaultPropertiesFor(
                      selection.classId,
                      overlay ? "2d" : scene.settings.physicsWorld,
                      overlay ? "2d" : scene.viewportMode,
                      entry.components,
                      placement?.parentId,
                    ),
                    ...selection.properties,
                    ...(placement?.layoutSlot ? { layoutSlot: placement.layoutSlot } : {}),
                  }, placement ? entry.components.find((component) => component.id === placement.parentId) : undefined),
                },
              ],
            };
          })
        }
        data-testid="add-component-catalog"
      />
    </PanelFrame>
  );
}
