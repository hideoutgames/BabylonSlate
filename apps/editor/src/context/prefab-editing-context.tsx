import { isClassAssetType, type PhysicsWorldKind } from "@haptic/core";
import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { IndexedAsset } from "@haptic/assets";
import type { OpenDocument } from "../services/document-service";
import {
  identitySerializedTransform,
  isIdentityRootScale,
  newGuid,
  normalizeRootScale,
  setSceneStreamingTarget,
  type RootScale,
  type SerializedComponent,
  type SerializedGraph,
  type SerializedPrefab,
  type SerializedTransform,
} from "@haptic/core";
import { walkAncestry, type TreeDropPlacement } from "@haptic/editor-kit";
import { patchInspectorComponentField } from "../lib/mesh-material-properties";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "./document-context";
import { useDocumentWorkspace } from "./document-workspace-context";
import { useOptionalSceneEditing } from "./scene-editing-context";
import {
  applyPrefabComponentTransform,
  authoredTransformFromPreview,
  applyPrefabPivotDelta,
  componentSubtreeIds,
  mergePrefabComponents,
  prefabComponentsFromGraph,
  PREFAB_ROOT_ID,
  reparentPrefabComponents,
  type PrefabComponentView,
} from "../lib/prefab-preview";
import {
  NO_PREFAB_ANCESTORS as NO_ANCESTORS,
  prefabAncestors,
  authoredPrefabComponentsFromViews,
  inheritedRootScale as inheritedClassRootScale,
  type PrefabAncestor,
} from "../lib/prefab-component-views";
import {
  defaultPropertiesFor,
  type AddComponentSelection,
} from "../panels/add-component-catalog";
import { fittedColliderTransform } from "../lib/fitted-collider";
import { classParentLookup } from "../lib/content-browser-helpers";
import { componentPropertiesUnder, componentSlotUnder } from "../lib/add-into-container";
import { replaceComponentContainer, wrapComponents as wrapComponentViews } from "../lib/wrap-and-replace";
import { duplicatePrefabComponents } from "../lib/duplicate-prefab-components";
import { useAuthoringDimension } from "../lib/use-authoring-dimension";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { classIdForGraphPath } from "../services/script-compiler";

const CLASS_KINDS = ["graph"] as const;

interface PrefabEditingContextValue {
  /** The Physics World its colliders are made for: 2D in a SceneLayerActor Class, else the project's (`useAuthoringDimension`). */
  physicsWorld: PhysicsWorldKind;
  components: PrefabComponentView[];
  /**
   * Each inherited row as the parents give it, by id: what a Class's override of that row departs from, so the
   * Inspector's Reset restores it and drops the override. Empty for a Prefab asset.
   */
  inheritedComponents: ReadonlyMap<string, SerializedComponent>;
  selectedId: string | null;
  selectedIds: string[];
  setSelectedId: (id: string | null) => void;
  setSelectedIds: (ids: string[]) => void;
  addComponent: (selection: AddComponentSelection) => void;
  /**
   * Delete: removes each owned component with its subtree, as one edit. The root and inherited components (and any
   * with inherited children) are skipped. A selection it empties becomes the root.
   */
  removeComponents: (componentIds: readonly string[]) => void;
  /**
   * Duplicate: copies each owned component with its subtree right after it, as one edit, and selects the copies.
   * The root and inherited components (and any with inherited children) are skipped, as Delete skips them.
   */
  duplicateComponents: (componentIds: readonly string[]) => void;
  reparentComponent: (
    dragId: string,
    targetId: string | null,
    placement?: TreeDropPlacement,
  ) => void;
  /** Wrap With: puts the components (sharing one parent) in a new `classId` container, selected, as one edit. */
  wrapComponents: (componentIds: readonly string[], classId: string) => void;
  /** Replace With: changes a container component's class in place, as one edit. */
  replaceContainer: (componentId: string, classId: string) => void;
  /** Writes one Details property plus any coupled `alsoSet` properties as one edit. */
  updateComponent: (
    componentId: string,
    property: string,
    value: unknown,
    alsoSet?: Readonly<Record<string, unknown>>,
  ) => void;
  /**
   * Replaces one component with `update`'s result, as one edit (or as part of an open `batchComponentEdits`): an
   * inherited row then stores only the fields that differ from what it inherits.
   */
  editComponent: (
    componentId: string,
    update: (component: PrefabComponentView) => PrefabComponentView,
  ) => void;
  /** Sets the display name; undefined restores the class label. */
  renameComponent: (componentId: string, name: string | undefined) => void;
  /** Sets the object-ref variable's class tree category; undefined restores Components. */
  setComponentCategory: (componentId: string, category: string | undefined) => void;
  updateComponentTransform: (
    componentId: string,
    transform: SerializedTransform,
  ) => void;
  /**
   * Runs several `updateComponent` / `updateComponentTransform` calls as one
   * edit: each applies to the result of the one before, and the components
   * are written once, as one Undo step.
   */
  batchComponentEdits: (apply: () => void) => void;
  commitComponentProperties: (
    componentId: string,
    properties: Record<string, unknown>,
  ) => void;
  commitComponentGizmo: (
    componentId: string,
    transform: SerializedTransform,
    properties?: Record<string, unknown>,
  ) => void;
  commitComponentTransforms: (
    changes: readonly {
      componentId: string;
      transform: SerializedTransform;
    }[],
  ) => void;
  /**
   * Prefab Root gizmo release: its Scale multiplies the Root Scale; a move or turn is baked into the top-level
   * components (`applyPrefabPivotDelta`), so the origin stays put.
   */
  applyPivotTransform: (transform: SerializedTransform) => void;
  /** Whether the Prefab Root has a Scale: every Class and Prefab asset except a Scene Layer Actor Class. */
  rootScaleEditable: boolean;
  /** The Root Scale this document stores; undefined when it inherits one. */
  ownRootScale: RootScale | undefined;
  /** The Root Scale this document inherits: its nearest parent Class's, else 1, 1, 1. */
  inheritedRootScale: RootScale;
  /** The Root Scale the preview shows: stored, else inherited; 1, 1, 1 where the Root has no Scale. */
  previewRootScale: RootScale;
  /**
   * Sets the Root Scale as one edit; a value equal to the inherited one removes the stored value, and a value
   * with a zero or non-finite axis is ignored.
   */
  setRootScale: (scale: RootScale) => void;
}

const IDENTITY_ROOT_SCALE: RootScale = [1, 1, 1];
/** A Root gizmo release whose scale differs from 1 by no more than this on every axis changes no Root Scale. */
const ROOT_GIZMO_SCALE_EPSILON = 1e-6;

function sameRootScale(a: Readonly<RootScale>, b: Readonly<RootScale>): boolean {
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
}

const PrefabEditingContext = createContext<PrefabEditingContextValue | null>(
  null,
);

const NO_ASSETS: readonly IndexedAsset[] = [];

/** Changes whenever a Class asset is added, removed, renamed or reparented. */
function classParentSignature(assets: readonly IndexedAsset[]): string {
  let signature = "";
  for (const asset of assets) {
    if (!isClassAssetType(asset.header.type)) continue;
    signature += `${asset.path}\u0000${asset.header.name}\u0000${asset.header.parentClass ?? ""}\n`;
  }
  return signature;
}

export function PrefabEditingProvider({
  children,
  initialSelectedId = PREFAB_ROOT_ID,
  initialSelectedIds,
}: {
  children: ReactNode;
  initialSelectedId?: string | null;
  initialSelectedIds?: readonly string[];
}) {
  const { documentId } = useDocumentWorkspace();
  const { applyGraphChange, applyAssetDocumentChange } =
    useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const classDocuments = useOpenDocumentsOfKinds(CLASS_KINDS);
  const viewportMode = useOptionalSceneEditing()?.viewportMode ?? "3d";
  const [selectedIds, setSelectedIds] = useState<string[]>(() => {
    if (initialSelectedIds && initialSelectedIds.length > 0) {
      return [...initialSelectedIds];
    }
    return initialSelectedId ? [initialSelectedId] : [];
  });
  const selectedId = selectedIds[selectedIds.length - 1] ?? null;
  const setSelectedId = useCallback((id: string | null) => {
    setSelectedIds(id ? [id] : []);
  }, []);

  const doc = useOpenDocument(documentId);
  // Only Class documents have prefab components; Scene and Scene Layer
  // workspaces skip the registry walk entirely.
  const graph =
    doc?.ref.kind === "graph" && doc.content
      ? (doc.content as SerializedGraph)
      : null;
  // Prefab assets carry components only: no parent class, graph or members.
  const prefab =
    doc?.ref.kind === "prefab" && doc.content
      ? (doc.content as SerializedPrefab)
      : null;
  const classId = graph && doc ? classIdForGraphPath(doc.ref.path) : null;
  const assets = graph ? (assetRegistry?.list() ?? NO_ASSETS) : NO_ASSETS;

  // Keyed by the class parents, not the registry instance: a reparent updates
  // the registry header in place.
  const parentSignature = classParentSignature(assets);
  const parentOf = useMemo(
    () => classParentLookup(assets),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- parentSignature is the input that matters
    [parentSignature],
  );

  // Only open ancestor Classes feed the inherited components. Keep that list
  // while its documents are unchanged, so an edit to this Class or to an
  // unrelated one does not rebuild and compare the ancestor data.
  const ancestorIds = useMemo(() => {
    const ids = new Set<string>();
    let current = classId ? parentOf(classId) : null;
    while (current && !ids.has(current)) {
      ids.add(current);
      current = parentOf(current);
    }
    return ids;
  }, [classId, parentOf]);
  // DocumentService edits an open document in place, so the entry keeps its
  // identity across edits. Key the list on each entry's path and content too.
  const ancestorDocumentsRef = useRef<{
    documents: readonly OpenDocument[];
    keys: readonly (readonly [string, unknown])[];
  }>({ documents: [], keys: [] });
  const ancestorDocuments = useMemo(() => {
    const next = classDocuments.filter(
      (entry) =>
        entry.ref.kind === "graph" &&
        ancestorIds.has(classIdForGraphPath(entry.ref.path)),
    );
    const previous = ancestorDocumentsRef.current;
    if (
      next.length !== previous.keys.length ||
      next.some(
        (entry, index) =>
          entry.ref.path !== previous.keys[index]![0] ||
          entry.content !== previous.keys[index]![1],
      )
    ) {
      ancestorDocumentsRef.current = {
        documents: next,
        keys: next.map((entry) => [entry.ref.path, entry.content] as const),
      };
    }
    return ancestorDocumentsRef.current.documents;
  }, [ancestorIds, classDocuments]);

  const ancestorsRef = useRef<readonly PrefabAncestor[]>(NO_ANCESTORS);
  // Rebuilt when the registry or an open ancestor Class document changes.
  const isClassDocument = graph !== null;
  const ancestors = useMemo(() => {
    void registryEpoch;
    const latest = prefabAncestors(
      classId,
      parentOf,
      isClassDocument ? (assetRegistry?.list() ?? NO_ASSETS) : NO_ASSETS,
      ancestorDocuments,
    );
    // Header payloads parse into fresh arrays; keep the previous list while
    // the inherited components are unchanged so the published value stays
    // stable.
    if (JSON.stringify(latest) !== JSON.stringify(ancestorsRef.current)) {
      ancestorsRef.current = latest;
    }
    return ancestorsRef.current;
  }, [
    ancestorDocuments,
    assetRegistry,
    classId,
    isClassDocument,
    parentOf,
    registryEpoch,
  ]);

  // A SceneLayerActor Class has no Root Scale: its Prefab Root is the frame pivot.
  const overlayClass = useMemo(
    () => classId !== null && walkAncestry(classId, parentOf).includes("SceneLayerActor"),
    [classId, parentOf],
  );

  const dimension = useAuthoringDimension();
  const physicsWorld: PhysicsWorldKind = overlayClass ? "2d" : dimension?.physicsWorld ?? "3d";

  const components = useMemo(() => {
    if (prefab) return mergePrefabComponents(NO_ANCESTORS, prefab.components);
    // A Class that never authored components adds none of its own, as Play spawns none.
    return mergePrefabComponents(ancestors, prefabComponentsFromGraph(graph));
  }, [ancestors, graph, prefab]);

  const persistLocal = useCallback(
    (nextLocal: SerializedComponent[]) => {
      if (prefab) {
        const next: SerializedPrefab = { ...prefab, components: nextLocal };
        void applyAssetDocumentChange(documentId, next as unknown as Record<string, unknown>);
        return;
      }
      if (!graph) return;
      void applyGraphChange(documentId, { ...graph, components: nextLocal });
    },
    [applyAssetDocumentChange, applyGraphChange, documentId, graph, prefab],
  );

  // The components an open `batchComponentEdits` has written so far.
  const batchViewsRef = useRef<PrefabComponentView[] | null>(null);

  const upsertLocalFromViews = useCallback(
    (views: PrefabComponentView[]) => {
      if (batchViewsRef.current) {
        batchViewsRef.current = views;
        return;
      }
      // Persist owned components and the fields this Class overrides on
      // inherited ones; inherited rows it leaves alone keep following its parents.
      persistLocal(authoredPrefabComponentsFromViews(views, prefab ? NO_ANCESTORS : ancestors));
    },
    [ancestors, persistLocal, prefab],
  );

  const batchComponentEdits = useCallback(
    (apply: () => void) => {
      if (batchViewsRef.current) {
        apply();
        return;
      }
      batchViewsRef.current = components;
      try {
        apply();
      } catch (error) {
        batchViewsRef.current = null;
        throw error;
      }
      const next = batchViewsRef.current;
      batchViewsRef.current = null;
      if (next !== components) persistLocal(authoredPrefabComponentsFromViews(next, prefab ? NO_ANCESTORS : ancestors));
    },
    [ancestors, components, persistLocal, prefab],
  );

  const addComponent = useCallback(
    (selection: AddComponentSelection) => {
      // Never the id of a deleted component: placed copies and child Classes keep what they changed or removed by id.
      const id = newGuid();
      const selectedComponent =
        selectedId && selectedId !== PREFAB_ROOT_ID
          ? components.find((component) => component.id === selectedId)
          : undefined;
      // A child takes its parent's default slot, or a grid's next free cell, as a dropped one does.
      const slot = selectedComponent ? componentSlotUnder(components, selectedComponent) : undefined;
      const next: PrefabComponentView[] = [
        ...components,
        {
          id,
          classId: selection.classId,
          // A box added under a Scroll Box grows with its content along the scroll direction.
          properties: componentPropertiesUnder(selection.classId, {
            ...defaultPropertiesFor(
              selection.classId,
              physicsWorld,
              viewportMode,
              components,
              selectedComponent?.id,
            ),
            ...selection.properties,
            ...(slot ? { layoutSlot: slot } : {}),
          }, selectedComponent),
          parentId: selectedComponent ? selectedComponent.id : null,
          transform: selection.classId === "ColliderComponent"
            ? fittedColliderTransform(components, selectedComponent?.id ?? null) : identitySerializedTransform(),
        },
      ];
      upsertLocalFromViews(next);
      setSelectedIds([id]);
    },
    [components, physicsWorld, selectedId, upsertLocalFromViews, viewportMode],
  );

  const removeComponents = useCallback((componentIds: readonly string[]) => {
    const doomed = new Set<string>();
    for (const id of componentIds) {
      if (id === PREFAB_ROOT_ID) continue;
      const selected = components.find((component) => component.id === id);
      if (selected?.inheritedFrom) continue;
      const subtree = componentSubtreeIds(components, id);
      if (
        components.some(
          (component) => subtree.has(component.id) && component.inheritedFrom,
        )
      ) {
        continue;
      }
      for (const doomedId of subtree) doomed.add(doomedId);
    }
    if (doomed.size === 0) return;
    upsertLocalFromViews(
      components.filter((component) => !doomed.has(component.id)),
    );
    setSelectedIds((current) => {
      const kept = current.filter((id) => !doomed.has(id));
      return kept.length > 0 ? kept : [PREFAB_ROOT_ID];
    });
  }, [components, upsertLocalFromViews]);

  const duplicateComponents = useCallback(
    (componentIds: readonly string[]) => {
      const owned = componentIds.filter((id) => {
        if (id === PREFAB_ROOT_ID) return false;
        const subtree = componentSubtreeIds(components, id);
        return (
          components.some((component) => component.id === id) &&
          !components.some((component) => subtree.has(component.id) && component.inheritedFrom)
        );
      });
      if (owned.length === 0) return;
      // A copy's variable name is free among the Class's variables too, as a pasted component's is.
      const variables = (graph?.members ?? [])
        .filter((member) => member.kind === "variable" && !member.functionId)
        .map((member) => member.name);
      const result = duplicatePrefabComponents(components, owned, variables);
      upsertLocalFromViews(result.components);
      setSelectedIds(result.copyIds);
    },
    [components, graph, upsertLocalFromViews],
  );

  const reparentComponent = useCallback(
    (
      dragId: string,
      targetId: string | null,
      placement?: TreeDropPlacement,
    ) => {
      upsertLocalFromViews(
        reparentPrefabComponents(
          components,
          dragId,
          targetId,
          selectedIds,
          placement,
        ),
      );
    },
    [components, selectedIds, upsertLocalFromViews],
  );

  const wrapComponents = useCallback(
    (componentIds: readonly string[], classId: string) => {
      const containerId = newGuid();
      const next = wrapComponentViews(components, componentIds, classId, containerId);
      if (!next) return;
      upsertLocalFromViews(next);
      setSelectedIds([containerId]);
    },
    [components, upsertLocalFromViews],
  );

  const replaceContainer = useCallback(
    (componentId: string, classId: string) => {
      const next = replaceComponentContainer(components, componentId, classId);
      if (next) upsertLocalFromViews(next);
    },
    [components, upsertLocalFromViews],
  );

  const updateComponent = useCallback(
    (
      componentId: string,
      property: string,
      value: unknown,
      alsoSet?: Readonly<Record<string, unknown>>,
    ) => {
      const views = batchViewsRef.current ?? components;
      if (property === "sceneGuid" && views.some((component) => component.id === componentId && component.classId === "SceneStreamingComponent")) {
        const guid = typeof value === "string" ? value : null;
        upsertLocalFromViews(setSceneStreamingTarget(views, componentId, guid, guid ? assetRegistry?.getByGuid(guid)?.header.name ?? "" : ""));
        return;
      }
      upsertLocalFromViews(
        views.map((component) =>
          component.id === componentId
            ? patchInspectorComponentField(component, property, value, alsoSet)
            : component,
        ),
      );
    },
    [assetRegistry, components, upsertLocalFromViews],
  );

  const editComponent = useCallback(
    (componentId: string, update: (component: PrefabComponentView) => PrefabComponentView) => {
      const views = batchViewsRef.current ?? components;
      if (!views.some((component) => component.id === componentId)) return;
      upsertLocalFromViews(views.map((component) => (component.id === componentId ? update(component) : component)));
    },
    [components, upsertLocalFromViews],
  );

  const renameComponent = useCallback(
    (componentId: string, name: string | undefined) => {
      const target = components.find((component) => component.id === componentId);
      if (!target || target.name === name) return;
      upsertLocalFromViews(components.map((component) => {
        if (component.id !== componentId) return component;
        const next = { ...component };
        if (name === undefined) delete next.name;
        else next.name = name;
        return next;
      }));
    },
    [components, upsertLocalFromViews],
  );

  const setComponentCategory = useCallback(
    (componentId: string, category: string | undefined) => {
      const target = components.find((component) => component.id === componentId);
      if (!target || target.category === category) return;
      upsertLocalFromViews(components.map((component) => {
        if (component.id !== componentId) return component;
        const next = { ...component };
        if (category === undefined) delete next.category;
        else next.category = category;
        return next;
      }));
    },
    [components, upsertLocalFromViews],
  );

  const updateComponentTransform = useCallback(
    (componentId: string, transform: SerializedTransform) => {
      upsertLocalFromViews(
        applyPrefabComponentTransform(batchViewsRef.current ?? components, componentId, transform),
      );
    },
    [components, upsertLocalFromViews],
  );

  const commitComponentProperties = useCallback(
    (componentId: string, properties: Record<string, unknown>) => {
      if (!components.some((component) => component.id === componentId)) return;
      upsertLocalFromViews(components.map((component) =>
        component.id === componentId
          ? { ...component, properties: { ...component.properties, ...properties } }
          : component,
      ));
    },
    [components, upsertLocalFromViews],
  );

  const rootScaleEditable = Boolean(prefab) || (Boolean(graph) && !overlayClass);
  const ownRootScale = useMemo(
    () => normalizeRootScale(prefab ? prefab.rootScale : graph?.actorDefaults?.rootScale),
    [graph?.actorDefaults?.rootScale, prefab],
  );
  // A parent Class's Root Scale reaches this Class through the same open-over-saved reads as its components.
  const inheritedRootScaleKey = useMemo(() => {
    void registryEpoch;
    if (!graph || overlayClass) return JSON.stringify(IDENTITY_ROOT_SCALE);
    return JSON.stringify(inheritedClassRootScale(classId, parentOf, assetRegistry?.list() ?? NO_ASSETS, ancestorDocuments));
  }, [ancestorDocuments, assetRegistry, classId, graph, overlayClass, parentOf, registryEpoch]);
  const inheritedRootScale = useMemo(() => JSON.parse(inheritedRootScaleKey) as RootScale, [inheritedRootScaleKey]);
  const previewRootScale = useMemo(
    () => (rootScaleEditable ? ownRootScale ?? inheritedRootScale : IDENTITY_ROOT_SCALE),
    [inheritedRootScale, ownRootScale, rootScaleEditable],
  );

  const commitComponentGizmo = useCallback(
    (
      componentId: string,
      transform: SerializedTransform,
      properties?: Record<string, unknown>,
    ) => {
      const withProps = properties
        ? components.map((component) =>
            component.id === componentId
              ? {
                  ...component,
                  properties: { ...component.properties, ...properties },
                }
              : component,
          )
        : components;
      upsertLocalFromViews(
        applyPrefabComponentTransform(
          withProps,
          componentId,
          authoredTransformFromPreview(withProps, componentId, transform, previewRootScale),
        ),
      );
    },
    [components, previewRootScale, upsertLocalFromViews],
  );

  /**
   * One edit of the Prefab Root: a new Root Scale (stored only where it differs from the inherited one) and, for a
   * gizmo move or turn, the top-level components with the pivot baked in.
   */
  const editRoot = useCallback(
    (scale: RootScale | null, views: PrefabComponentView[] | null) => {
      let stored: RootScale | undefined;
      if (scale) {
        const valid = rootScaleEditable ? normalizeRootScale(scale) : undefined;
        if (!valid) scale = null;
        else stored = sameRootScale(valid, inheritedRootScale) ? undefined : valid;
      }
      if (!scale && !views) return;
      if (prefab) {
        const next: SerializedPrefab = { ...prefab };
        if (views) next.components = authoredPrefabComponentsFromViews(views, NO_ANCESTORS);
        if (scale) {
          if (stored && !isIdentityRootScale(stored)) next.rootScale = stored;
          else delete next.rootScale;
        }
        void applyAssetDocumentChange(documentId, next as unknown as Record<string, unknown>);
        return;
      }
      if (!graph) return;
      const next: SerializedGraph = { ...graph };
      if (views) next.components = authoredPrefabComponentsFromViews(views, ancestors);
      if (scale) {
        const actorDefaults = { ...graph.actorDefaults };
        if (stored) actorDefaults.rootScale = stored;
        else delete actorDefaults.rootScale;
        if (Object.keys(actorDefaults).length > 0) next.actorDefaults = actorDefaults;
        else delete next.actorDefaults;
      }
      void applyGraphChange(documentId, next);
    },
    [ancestors, applyAssetDocumentChange, applyGraphChange, documentId, graph, inheritedRootScale, prefab, rootScaleEditable],
  );

  const setRootScale = useCallback((scale: RootScale) => editRoot(scale, null), [editRoot]);

  const applyPivotTransform = useCallback(
    (transform: SerializedTransform) => {
      const [sx, sy, sz] = transform.scale;
      const scaled = rootScaleEditable && [sx, sy, sz].some((axis) => Math.abs(axis - 1) > ROOT_GIZMO_SCALE_EPSILON);
      const [x, y, z] = previewRootScale;
      const pivot: SerializedTransform = { ...transform, scale: [1, 1, 1] };
      const moved = applyPrefabPivotDelta(components, pivot, previewRootScale);
      const changed = moved.some((component, index) => component !== components[index]);
      editRoot(scaled ? [x * sx, y * sy, z * sz] : null, changed ? moved : null);
    },
    [components, editRoot, previewRootScale, rootScaleEditable],
  );

  const commitComponentTransforms = useCallback(
    (
      changes: readonly {
        componentId: string;
        transform: SerializedTransform;
      }[],
    ) => {
      const transforms = new Map(
        changes
          .filter((change) => change.componentId !== PREFAB_ROOT_ID)
          .map((change) => [change.componentId, change.transform]),
      );
      if (!components.some((component) => transforms.has(component.id))) return;
      upsertLocalFromViews(
        components.map((component) => {
          const transform = transforms.get(component.id);
          if (!transform) return component;
          // The preview shows top-level rows under the Root Scale and a Spring Arm's children at its socket; store what they author.
          const authored = authoredTransformFromPreview(components, component.id, transform, previewRootScale);
          return {
            ...component,
            transform: {
              position: [...authored.position],
              rotation: [...authored.rotation],
              scale: [...authored.scale],
            },
          };
        }),
      );
    },
    [components, previewRootScale, upsertLocalFromViews],
  );

  const inheritedComponents = useMemo(
    () => new Map(prefab ? [] : mergePrefabComponents(ancestors, []).map((row) => [row.id, row] as const)),
    [ancestors, prefab],
  );

  const value = useMemo(
    () => ({
      physicsWorld,
      components,
      inheritedComponents,
      selectedId,
      selectedIds,
      setSelectedId,
      setSelectedIds,
      addComponent,
      removeComponents,
      duplicateComponents,
      reparentComponent,
      wrapComponents,
      replaceContainer,
      updateComponent,
      editComponent,
      renameComponent,
      setComponentCategory,
      updateComponentTransform,
      batchComponentEdits,
      commitComponentProperties,
      commitComponentGizmo,
      commitComponentTransforms,
      applyPivotTransform,
      rootScaleEditable,
      ownRootScale,
      inheritedRootScale,
      previewRootScale,
      setRootScale,
    }),
    [
      rootScaleEditable,
      ownRootScale,
      inheritedRootScale,
      previewRootScale,
      setRootScale,
      physicsWorld,
      addComponent,
      applyPivotTransform,
      components,
      inheritedComponents,
      removeComponents,
      duplicateComponents,
      reparentComponent,
      wrapComponents,
      replaceContainer,
      selectedId,
      selectedIds,
      setSelectedId,
      updateComponent,
      editComponent,
      renameComponent,
      setComponentCategory,
      updateComponentTransform,
      batchComponentEdits,
      commitComponentProperties,
      commitComponentGizmo,
      commitComponentTransforms,
    ],
  );

  return (
    <PrefabEditingContext.Provider value={value}>
      {children}
    </PrefabEditingContext.Provider>
  );
}

/* eslint-disable react-refresh/only-export-components -- context module */
export function usePrefabEditing(): PrefabEditingContextValue {
  const context = useContext(PrefabEditingContext);
  if (!context) {
    throw new Error(
      "usePrefabEditing must be used within PrefabEditingProvider",
    );
  }
  return context;
}

export function useOptionalPrefabEditing(): PrefabEditingContextValue | null {
  return useContext(PrefabEditingContext);
}
/* eslint-enable react-refresh/only-export-components */
