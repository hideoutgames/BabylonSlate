import { DocumentationOwnerContext, PropertyGrid } from "@haptic/editor-kit";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import { identitySerializedTransform, type RootScale, type ViewportMode } from "@haptic/core";
import { usePrefabEditing } from "../context/prefab-editing-context";
import { scaleLinkKey, useLinkedScale } from "../lib/linked-scale";
import { PREFAB_ROOT_ID } from "../lib/prefab-preview";
import { spatialTransformPropertyRows } from "../lib/transform-property-rows";

/**
 * The Prefab Root's Transform: its Root Scale, the Scale row and link toggle component Transforms use, reset to the
 * inherited value. Nothing for a Root without a Scale (a Scene Layer Actor Class's, fixed to the frame pivot).
 */
export function PrefabRootTransformGrid({
  documentPath,
  kind,
  viewportMode,
}: {
  documentPath: string;
  kind: "class" | "prefab";
  viewportMode: ViewportMode;
}) {
  const { rootScaleEditable, ownRootScale, inheritedRootScale, setRootScale } = usePrefabEditing();
  const linkedScale = useLinkedScale();
  if (!rootScaleEditable) return null;
  const transform = { ...identitySerializedTransform(), scale: ownRootScale ?? inheritedRootScale };
  const scaleRowId = `${PREFAB_ROOT_ID}-scale`;
  const rows = spatialTransformPropertyRows(
    PREFAB_ROOT_ID,
    viewportMode,
    transform,
    (next) => setRootScale([...next.scale] as RootScale),
    {
      defaults: { ...identitySerializedTransform(), scale: inheritedRootScale },
      scaleLink: linkedScale.link(scaleLinkKey.prefabRoot(documentPath)),
    },
  )
    .filter((row) => row.id === scaleRowId)
    .map((row) => ({
      ...row,
      // A Prefab has no parent to follow: its Scale only has a default.
      inherits: kind === "class",
      description: kind === "class"
        ? "Scales the components of every actor of this Class, placed or spawned; an actor's own Scale multiplies on top."
        : "Scales the components of every placed copy of this Prefab; a copy's own Scale multiplies on top.",
    }));
  const grid = <PropertyGrid title="Transform" rows={rows} data-testid="inspector-prefab-root-transform" />;
  // A Class's Scale row opens its settings table, as the Actor Defaults rows do.
  return kind === "class"
    ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.classSettings}>{grid}</DocumentationOwnerContext.Provider>
    : grid;
}
