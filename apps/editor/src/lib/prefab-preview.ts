import {
  componentHasTransform,
  createActor,
  createDefaultScene,
  createDefaultSceneSettings,
  createMeshComponent,
  deformerBindings,
  identitySerializedTransform,
  normalizeMaterialInstanceOverrides,
  springArmChildOffset,
  isOverlayGridClass,
  normalizeOverlayLayoutBlocks,
  storedOverlayVisibility,
  normalizeRenderTransform,
  normalizeOverlayLayoutSlot,
  overlaySlotInNextGridCell,
  overlaySlotSchemaForComponent,
  isIdentityRootScale,
  rootScaledTransform,
  rootUnscaledTransform,
  wouldCreateComponentCycle,
  type PhysicsWorldKind,
  type RootScale,
  type SerializedActor,
  type SerializedComponent,
  type SerializedScene,
  type SerializedTransform,
  type ViewportMode,
} from "@haptic/core";
import type { TreeDropPlacement } from "@haptic/editor-kit";
import { moveIdsRelativeTo } from "./move-ids-relative-to";
import { withInheritedOverrides } from "./component-overrides";

export const PREFAB_ROOT_ID = "prefab-root";

/**
 * What New Asset authors on a new Prefab or world Actor Class: the box in 3D, nothing in a 2D scene or Scene Layer.
 * Only creation uses it; a Class that never authored components has none anywhere, as Play spawns none.
 */
export function defaultPrefabComponents(viewportMode: ViewportMode = "3d"): SerializedComponent[] {
  return viewportMode === "2d" ? [] : [createMeshComponent("prefab-mesh", "box")];
}

/** The authored list, including an empty one; undefined when the graph never authored components. */
export function authoredPrefabComponents(
  graph: { components?: SerializedComponent[] } | null | undefined,
): SerializedComponent[] | undefined {
  return graph && Array.isArray(graph.components) ? graph.components : undefined;
}

/** The authored list, or none for a graph that never authored components: what Play spawns and placement copies. */
export function prefabComponentsFromGraph(
  graph: { components?: SerializedComponent[] } | null | undefined,
): SerializedComponent[] {
  return authoredPrefabComponents(graph) ?? [];
}

export type PrefabComponentView = SerializedComponent & {
  /** Declaring parent class id when this row comes from inheritance. */
  inheritedFrom?: string;
};

function copyComponentRow(component: SerializedComponent): SerializedComponent {
  const { overrideKeys: _keys, ...row } = component;
  void _keys;
  return {
    ...row,
    properties: { ...component.properties },
    ...(component.transform ? { transform: cloneTransform(component.transform) } : {}),
  };
}

/**
 * Merge a Class lineage's prefab components: each ancestor (root first), then
 * `local`, layered over the rows before it. A row with `overrideKeys` overrides
 * those fields of the row it inherits under the same id, so every other field
 * keeps following the ancestors; one whose inherited row is gone is dropped. A
 * row without them is the Class's own and replaces any inherited row of its
 * id. A row first introduced by an ancestor keeps `inheritedFrom`; the merged
 * rows carry no `overrideKeys`.
 */
export function mergePrefabComponents(
  ancestors: ReadonlyArray<{
    classId: string;
    components: readonly SerializedComponent[];
  }>,
  local: readonly SerializedComponent[],
): PrefabComponentView[] {
  const byId = new Map<string, PrefabComponentView>();
  const layer = (components: readonly SerializedComponent[], classId: string | null) => {
    for (const component of components) {
      const prior = byId.get(component.id);
      const inheritedFrom = prior?.inheritedFrom ?? classId ?? undefined;
      let row: SerializedComponent;
      if (component.overrideKeys !== undefined) {
        if (!prior) continue;
        row = withInheritedOverrides(prior, component);
      } else {
        row = copyComponentRow(component);
      }
      const { inheritedFrom: _from, ...plain } = row as PrefabComponentView;
      void _from;
      byId.set(component.id, inheritedFrom ? { ...plain, inheritedFrom } : plain);
    }
  };
  for (const ancestor of ancestors) layer(ancestor.components, ancestor.classId);
  layer(local, null);
  return [...byId.values()];
}

export function instantiatePrefabComponents(
  components: readonly SerializedComponent[],
  actorId: string,
): SerializedComponent[] {
  const idMap = new Map<string, string>();
  for (const [index, component] of components.entries()) {
    idMap.set(component.id, `${actorId}-${component.classId}-${index + 1}`);
  }
  return components.map((component, index) => {
    const parentId =
      component.parentId && idMap.has(component.parentId)
        ? (idMap.get(component.parentId) ?? null)
        : null;
    return {
      id:
        idMap.get(component.id) ??
        `${actorId}-${component.classId}-${index + 1}`,
      classId: component.classId,
      ...(component.name ? { name: component.name } : {}),
      properties: { ...component.properties },
      ...(component.variables ? { variables: structuredClone(component.variables) } : {}),
      parentId,
      sourceId: component.id,
      ...(component.materialInstance ? { materialInstance: normalizeMaterialInstanceOverrides(component.materialInstance) } : {}),
      transform: component.transform
        ? {
            position: [...component.transform.position] as [
              number,
              number,
              number,
            ],
            rotation: [...component.transform.rotation] as [
              number,
              number,
              number,
              number,
            ],
            scale: [...component.transform.scale] as [number, number, number],
          }
        : identitySerializedTransform(),
    };
  });
}

/**
 * Components grouped under the parent the tree lists them beneath (`null` is
 * Prefab Root). A parent missing from the list, or a chain that loops back to
 * the component, lists it under Prefab Root so it stays visible.
 */
export function prefabChildrenByParent<T extends SerializedComponent>(
  components: readonly T[],
): Map<string | null, T[]> {
  const parentById = new Map(
    components.map((component) => [component.id, component.parentId ?? null]),
  );
  const listedParent = (id: string): string | null => {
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
  };
  const children = new Map<string | null, T[]>();
  for (const component of components) {
    const parent = listedParent(component.id);
    const bucket = children.get(parent) ?? [];
    bucket.push(component);
    children.set(parent, bucket);
  }
  return children;
}

export function componentSubtreeIds(
  components: readonly SerializedComponent[],
  rootId: string,
): Set<string> {
  const ids = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const component of components) {
      if (
        component.parentId &&
        ids.has(component.parentId) &&
        !ids.has(component.id)
      ) {
        ids.add(component.id);
        grew = true;
      }
    }
  }
  return ids;
}

/** Drop on Prefab Root / null unparents; drop on a row makes that row the parent. */
export function reparentPrefabComponents(
  components: SerializedComponent[],
  dragId: string,
  targetId: string | null,
  selectedIds: readonly string[] = [],
  placement: TreeDropPlacement = "into",
): SerializedComponent[] {
  if (dragId === PREFAB_ROOT_ID) return components;
  const around = placement === "before" || placement === "after";
  const targetIsRoot = !targetId || targetId === PREFAB_ROOT_ID;
  const inSelection = selectedIds.includes(dragId);
  const selected = inSelection
    ? selectedIds.filter((id) => id !== PREFAB_ROOT_ID)
    : [dragId];
  const selectedSet = new Set(selected);
  const byId = new Map(
    components.map((component) => [component.id, component]),
  );
  const roots = selected.filter((id) => {
    const seen = new Set<string>([id]);
    let parent = byId.get(id)?.parentId ?? null;
    // A cyclic parent chain in saved data must not hang the drop.
    while (parent && !seen.has(parent)) {
      if (selectedSet.has(parent)) return false;
      seen.add(parent);
      parent = byId.get(parent)?.parentId ?? null;
    }
    return true;
  });
  const parentId =
    !around || targetIsRoot
      ? targetIsRoot
        ? null
        : targetId
      : (byId.get(targetId!)?.parentId ?? null);
  if (parentId && roots.includes(parentId)) return components;
  for (const id of roots) {
    if (parentId === id) return components;
    if (wouldCreateComponentCycle(components, id, parentId)) return components;
  }
  const rootSet = new Set(roots);
  // Components dropped into a Uniform Grid or Grid Panel from another parent take its next free cells in drop order.
  const grid = parentId ? byId.get(parentId) : undefined;
  const cells = new Map<string, Record<string, unknown>>();
  if (grid && isOverlayGridClass(grid.classId)) {
    for (const id of roots) {
      const component = byId.get(id);
      if (!component || component.parentId === parentId) continue;
      const siblings = components.filter((sibling) => sibling.parentId === parentId).map((sibling) => sibling.properties.layoutSlot);
      const placed = [...cells.values()].map((properties) => properties.layoutSlot);
      const properties: Record<string, unknown> = { ...component.properties };
      const slot = overlaySlotInNextGridCell(component.properties.layoutSlot, grid, [...siblings, ...placed]);
      if (slot) properties.layoutSlot = slot; else delete properties.layoutSlot;
      cells.set(id, properties);
    }
  }
  const reparented = components.map((component) =>
    rootSet.has(component.id) ? { ...component, parentId, ...(cells.has(component.id) ? { properties: cells.get(component.id)! } : {}) } : component,
  );
  if (!around || targetIsRoot || !targetId) return reparented;
  return moveIdsRelativeTo(reparented, roots, targetId, placement);
}

/** Viewport tap: Prefab Root, a component actor, or nothing on empty space. */
export function prefabSelectedIdFromPick(
  actorId: string | null,
  componentIds: ReadonlySet<string>,
): string | null {
  if (actorId == null) return null;
  if (actorId === PREFAB_ROOT_ID) return PREFAB_ROOT_ID;
  return componentIds.has(actorId) ? actorId : null;
}

/** Gizmo attaches to the selected preview actor (component or Prefab Root). */
export function prefabSelectedActorIds(selectedId: string | null): string[] {
  return selectedId == null ? [] : [selectedId];
}

export function applyPrefabComponentTransform(
  components: readonly SerializedComponent[],
  componentId: string,
  transform: SerializedTransform,
): SerializedComponent[] {
  return components.map((component) =>
    component.id === componentId
      ? {
          ...component,
          transform: cloneTransform(transform),
        }
      : component,
  );
}

const TRANSFORM_EPS = 1e-8;

/** A copy of `transform`, or the identity when there is none. */
export function cloneTransform(
  transform: SerializedTransform | undefined,
): SerializedTransform {
  const source = transform ?? identitySerializedTransform();
  return {
    position: [...source.position] as [number, number, number],
    rotation: [...source.rotation] as [number, number, number, number],
    scale: [...source.scale] as [number, number, number],
  };
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= TRANSFORM_EPS;
}

function isIdentityTransform(transform: SerializedTransform): boolean {
  const identity = identitySerializedTransform();
  return (
    near(transform.position[0], identity.position[0]) &&
    near(transform.position[1], identity.position[1]) &&
    near(transform.position[2], identity.position[2]) &&
    near(transform.rotation[0], identity.rotation[0]) &&
    near(transform.rotation[1], identity.rotation[1]) &&
    near(transform.rotation[2], identity.rotation[2]) &&
    near(transform.rotation[3], identity.rotation[3]) &&
    near(transform.scale[0], identity.scale[0]) &&
    near(transform.scale[1], identity.scale[1]) &&
    near(transform.scale[2], identity.scale[2])
  );
}

function quatConjugate(
  q: [number, number, number, number],
): [number, number, number, number] {
  return [-q[0], -q[1], -q[2], q[3]];
}

function quatMul(
  a: [number, number, number, number],
  b: [number, number, number, number],
): [number, number, number, number] {
  return [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
}

function rotateVec(
  q: [number, number, number, number],
  v: [number, number, number],
): [number, number, number] {
  const p: [number, number, number, number] = [v[0], v[1], v[2], 0];
  const rotated = quatMul(quatMul(q, p), quatConjugate(q));
  return [rotated[0], rotated[1], rotated[2]];
}

function invertHelperOnLocal(
  helper: SerializedTransform,
  local: SerializedTransform,
): SerializedTransform {
  const invR = quatConjugate(helper.rotation);
  const shifted: [number, number, number] = [
    local.position[0] - helper.position[0],
    local.position[1] - helper.position[1],
    local.position[2] - helper.position[2],
  ];
  const rotated = rotateVec(invR, shifted);
  const sx = helper.scale[0] === 0 ? 1 : helper.scale[0];
  const sy = helper.scale[1] === 0 ? 1 : helper.scale[1];
  const sz = helper.scale[2] === 0 ? 1 : helper.scale[2];
  return {
    position: [rotated[0] / sx, rotated[1] / sy, rotated[2] / sz],
    rotation: quatMul(invR, local.rotation),
    scale: [local.scale[0] / sx, local.scale[1] / sy, local.scale[2] / sz],
  };
}

/** Whether a template row takes the Root Scale (`applyRootScaleToComponents`): a top-level row with a transform. */
function rootScaled(component: SerializedComponent): boolean {
  return !component.parentId && componentHasTransform(component.classId);
}

/** A Root Scale that changes anything, else undefined. */
function activeRootScale(rootScale: Readonly<RootScale> | undefined): Readonly<RootScale> | undefined {
  return rootScale && !isIdentityRootScale(rootScale) ? rootScale : undefined;
}

/**
 * Bake Prefab Root gizmo motion into root-level component locals so the
 * origin stays at (0,0,0) and nested locals are unchanged. Under a Root Scale
 * the motion applies to the components as the preview shows them (scaled) and
 * the result is stored back unscaled, so they stay where they were drawn.
 */
export function applyPrefabPivotDelta(
  components: readonly SerializedComponent[],
  helper: SerializedTransform,
  rootScale?: Readonly<RootScale>,
): SerializedComponent[] {
  if (isIdentityTransform(helper)) return [...components];
  const scale = activeRootScale(rootScale);
  return components.map((component) => {
    if (component.parentId) return component;
    const local = component.transform ?? identitySerializedTransform();
    const shownScaled = scale && rootScaled(component) ? scale : undefined;
    const moved = invertHelperOnLocal(helper, shownScaled ? rootScaledTransform(local, shownScaled) : local);
    return {
      ...component,
      transform: shownScaled ? rootUnscaledTransform(moved, shownScaled) : moved,
    };
  });
}

function previewVisualComponent(
  components: readonly SerializedComponent[],
  component: SerializedComponent,
): SerializedComponent {
  return {
    ...component,
    parentId: null,
    transform: identitySerializedTransform(),
    properties: previewCableTarget(components, component) ?? component.properties,
  };
}

/**
 * Each Class component previews as its own actor whose id is the component id,
 * so a cable's local Target Component is that preview actor's origin. Without
 * this the cable would look for the target on its own single-component actor.
 */
function previewCableTarget(
  components: readonly SerializedComponent[],
  component: SerializedComponent,
): SerializedComponent["properties"] | null {
  if (component.classId !== "CableComponent") return null;
  const { targetActorId, targetComponentId } = component.properties;
  if (targetActorId || typeof targetComponentId !== "string" || !targetComponentId) return null;
  const target = components.find(
    (entry) => entry.id === targetComponentId || entry.sourceId === targetComponentId,
  );
  if (!target) return null;
  return { ...component.properties, targetActorId: target.id, targetComponentId: null };
}

function prefabRootPreviewActor() {
  return createActor(PREFAB_ROOT_ID, "Prefab Root", {
    components: [
      {
        id: `${PREFAB_ROOT_ID}-marker`,
        classId: "MeshComponent",
        properties: { meshKind: "pivot", assetGuid: null },
        parentId: null,
        transform: identitySerializedTransform(),
      },
    ],
  });
}

/**
 * Stable key for Prefab mesh-asset loads. `openDocuments` identity churn
 * (compiler bump, Save All) rebuilds the component list even when the
 * authored payload is unchanged; keying on that array restarts collection
 * and can cancel `setMaterialDocuments` before MeshComponent materials bind.
 * Transforms do not change what loads, so a Details scrub or gizmo commit
 * only reloads the preview scene (`prefabPreviewTransformKey`).
 */
export function prefabPreviewLoadKey(
  components: readonly SerializedComponent[],
): string {
  return JSON.stringify(
    components.map((component) => ({
      id: component.id,
      classId: component.classId,
      parentId: component.parentId ?? null,
      properties: component.properties,
    })),
  );
}

/** Changes when a component moves or the Root Scale changes, so the preview scene reloads without restarting asset loads. */
export function prefabPreviewTransformKey(
  components: readonly SerializedComponent[],
  rootScale?: Readonly<RootScale>,
): string {
  return JSON.stringify([activeRootScale(rootScale) ?? null, components.map((component) => component.transform ?? null)]);
}

/** Preview: Prefab Root at the origin plus one actor per component. */
function springArmOffsetOf(
  components: readonly SerializedComponent[],
  component: SerializedComponent,
): [number, number, number] | null {
  const parent = component.parentId
    ? components.find((entry) => entry.id === component.parentId)
    : undefined;
  return parent ? springArmChildOffset(parent) : null;
}

/**
 * Preview actors parent to their component parent's actor. Children of a spring
 * arm sit at its socket, so their preview position includes the arm offset. A
 * top-level row shows the Root Scale baked in, as a placed copy's row holds it;
 * children inherit it through their preview parents.
 */
function previewTransformFor(
  components: readonly SerializedComponent[],
  component: SerializedComponent,
  rootScale: Readonly<RootScale> | undefined,
): SerializedTransform {
  const transform = component.transform ?? identitySerializedTransform();
  const scale = activeRootScale(rootScale);
  if (scale && rootScaled(component)) return rootScaledTransform(transform, scale);
  const offset = springArmOffsetOf(components, component);
  if (!offset) return transform;
  const [x, y, z] = transform.position;
  return { ...transform, position: [x + offset[0], y + offset[1], z + offset[2]] };
}

/** Inverse of the preview placement: a gizmo transform back to the authored local transform. */
export function authoredTransformFromPreview(
  components: readonly SerializedComponent[],
  componentId: string,
  transform: SerializedTransform,
  rootScale?: Readonly<RootScale>,
): SerializedTransform {
  const component = components.find((entry) => entry.id === componentId);
  const scale = activeRootScale(rootScale);
  if (component && scale && rootScaled(component)) return rootUnscaledTransform(transform, scale);
  const offset = component ? springArmOffsetOf(components, component) : null;
  if (!offset) return transform;
  const [x, y, z] = transform.position;
  return { ...transform, position: [x - offset[0], y - offset[1], z - offset[2]] };
}

export function previewSceneFor(
  components: SerializedComponent[],
  physicsWorld: PhysicsWorldKind = "3d",
  rootScale?: Readonly<RootScale>,
): SerializedScene {
  const base = createDefaultScene();
  const deformersByTarget = new Map(deformerBindings(PREFAB_ROOT_ID, components).map((binding) => [binding.targetMeshComponentId, binding]));
  return {
    ...base,
    name: "Prefab preview",
    settings: {
      ...base.settings,
      physicsWorld,
      environmentColor: createDefaultSceneSettings().environmentColor,
    },
    actors: [
      prefabRootPreviewActor(),
      ...components.map((component) => withStandInRenderTransform(component,
        createActor(component.id, component.classId, {
          parentId: component.parentId ?? null,
          // A stand-in is placed by its parent stand-in as the component is by its parent component.
          ...normalizeOverlayLayoutBlocks(component.properties),
          ...standInSlot(components, component),
          // Its component's Visibility reaches the stand-ins it holds, as it reaches its child components.
          ...(storedOverlayVisibility(component.properties.visibility) ? { visibility: storedOverlayVisibility(component.properties.visibility) } : {}),
          transform: previewTransformFor(components, component, rootScale),
          components: component.classId === "DeformerComponent" ? [] : [previewVisualComponent(components, component),
            ...(deformersByTarget.has(component.id) ? [{
              id: deformersByTarget.get(component.id)!.id, classId: "DeformerComponent",
              // The binding's own id is not a property; shape edits commit these back to the component.
              properties: Object.fromEntries(Object.entries(deformersByTarget.get(component.id)!).filter(([key]) => key !== "id")),
            }] : []),
          ],
        }),
      )),
    ],
  };
}

/**
 * The slot of a component on a panel that a 2D Button beside it makes a button, which centres what it holds: the panel's
 * stand-in holds no button, so the slot says it.
 */
function standInSlot(components: readonly SerializedComponent[], component: SerializedComponent): Pick<SerializedActor, "layoutSlot"> {
  const parent = component.parentId ? components.find((entry) => entry.id === component.parentId) : undefined;
  if (!parent) return {};
  const { defaults } = overlaySlotSchemaForComponent(parent, components);
  if (defaults === overlaySlotSchemaForComponent(parent).defaults) return {};
  const { horizontalAlignment, verticalAlignment } = defaults;
  return { layoutSlot: { horizontalAlignment, verticalAlignment, ...normalizeOverlayLayoutSlot(component.properties.layoutSlot) } };
}

/**
 * A stand-in draws its component's render transform as its actor's: a stand-in holds only that component, so the
 * pivot rectangle is the same, and the child stand-ins (the component's child components) then follow it, as in a
 * placed instance a component's transform carries the components attached beneath it (a layout box's included).
 */
function withStandInRenderTransform(component: SerializedComponent, standIn: SerializedActor): SerializedActor {
  const renderTransform = normalizeRenderTransform(component.properties.renderTransform);
  if (!renderTransform) return standIn;
  return {
    ...standIn,
    renderTransform,
    components: standIn.components.map((entry) => {
      if (entry.id !== component.id) return entry;
      const properties = { ...entry.properties };
      delete properties.renderTransform;
      return { ...entry, properties };
    }),
  };
}
