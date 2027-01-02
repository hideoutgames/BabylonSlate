import { memo, useId, useMemo, useRef, type Dispatch, type SetStateAction } from "react";
import {
  DocumentationOwnerContext,
  InlineRenameInput,
  NamedListEditor,
  PropertyGrid,
  TypeVisualIcon,
  documentationMenuItem,
  resolveTypeVisual,
  useDocumentation,
  useDocumentationGesture,
  useDoubleTap,
  walkAncestry,
  type DocumentationOwner,
  type PropertyRow,
  useEditorReadOnly,
} from "@haptic/editor-kit";
import {
  normalizeRenderTargetCaptureProperties,
  OVERLAY_GRID_PANEL_CLASS_ID,
  parseOverlayGridPanelProperties,
  parseOverlayPanelProperties,
  parseText2DAppearProperties,
  parseText2DProperties,
  parseText3DProperties,
  parseUIControl2DProperties,
  type SerializedActor,
  type SerializedComponent,
} from "@haptic/core";
import {
  ChevronDownIcon,
  ChevronUpIcon,
  Trash2Icon,
} from "lucide-react";
import { Button } from "@haptic/ui/components/button";
import { ComponentSectionRows } from "../components/component-section-rows";
import { ComponentTextField } from "../components/component-text-field";
import { useComponentHeaderMenu } from "../components/component-header-menu";
import { IconActionButton } from "../components/icon-action-button";
import { NineSlicePreview } from "../components/nine-slice-preview";
import { RagdollBoneNamesEditor } from "../components/ragdoll-bone-names-editor";
import { SceneStreamingBoundsField } from "../components/scene-streaming-bounds-field";
import { RenderTargetCaptureActorsField } from "../components/render-target-capture-actors-field";
import { ProjectRichTextAppearModesField } from "../components/rich-text-appear-modes-field";
import { GridPanelFillFields } from "../components/grid-panel-fill-fields";
import type { SceneShapeEditTarget } from "../context/scene-editing-context";
import type { NavBakeContextValue } from "../context/nav-bake-context";
import type { classParentLookup } from "../lib/content-browser-helpers";
import { pasteComponentData } from "../lib/component-clipboard";
import { patchInspectorComponentField } from "../lib/mesh-material-properties";
import { propertyInheritance } from "../lib/override-row";
import { renamedComponentName, type prefabComponentLabelParts } from "./add-component-catalog";

/** The actor with one component's `text` property set. */
/** Component card name; double-click or double-tap starts an inline rename. */
function ComponentCardName({ title, nameParts, onRename }: Pick<SceneComponentDetail, "title" | "nameParts"> & { onRename: () => void }) {
  const onTap = useDoubleTap(onRename);
  return (
    <span
      className="truncate"
      title={`${title} (double-click to rename)`}
      data-component-name=""
      onDoubleClick={(event) => {
        event.stopPropagation();
        onRename();
      }}
      onPointerUp={onTap}
    >
      {nameParts.name}
      {nameParts.detail ? <> <span className="text-muted-foreground">{nameParts.detail}</span></> : null}
    </span>
  );
}

/**
 * One component card's rows and state, built by the Inspector for the selected
 * actor. In a multi-selection the card stands for one component class every
 * selected actor has: `component` is the primary actor's, and the rows edit each.
 */
export interface SceneComponentDetail {
  component: SerializedComponent;
  template: SerializedComponent | undefined;
  index: number;
  /**
   * Whether Move Up applies: not on the first component, and only between components the actor has of its own. Those of
   * its Class or Prefab keep its order, before the actor's own (`syncActorComponentsFromPrefab`).
   */
  canMoveUp: boolean;
  title: string;
  nameParts: ReturnType<typeof prefabComponentLabelParts>;
  /** A 2D component's **Layout** rows (how its parent places it); empty for other classes. */
  layoutRows: PropertyRow[];
  /** The component's own rows; titled `ownTitle` (its type label) on a 2D component. */
  rows: PropertyRow[];
  ownTitle?: string;
  colliderRows: PropertyRow[];
  /** A Particle component's **Parameters** override rows; empty for other classes. */
  parameterRows: PropertyRow[];
  /** A 2D component's **Render Transform** rows; empty for other classes. */
  renderTransformRows: PropertyRow[];
  showExtras: boolean;
  expanded: boolean;
}

export interface SceneComponentCardProps extends SceneComponentDetail {
  actorId: string;
  actorLocked: boolean;
  actorComponents: readonly SerializedComponent[];
  /** Scene actors for `RenderTargetCaptureComponent`'s actor picker; omitted for other classes so actor moves stay memoized. */
  captureActors?: readonly SerializedActor[];
  parentOf: ReturnType<typeof classParentLookup>;
  /** Changes the primary actor; the reorder and class extras use it, so they show only for one actor. */
  updateActor: (update: (actor: SerializedActor) => SerializedActor) => void;
  /** Changes the card's component on every selected actor, as one edit. */
  editComponent: (update: (component: SerializedComponent) => SerializedComponent) => void;
  /** Removes the card's component from every selected actor, as one edit. */
  removeComponent: () => void;
  /** True only while this specific card's inline rename input is active. */
  renaming: boolean;
  setRenamingComponentKey: (key: string | null) => void;
  /** Updates this render's collapse set: the filter's while a filter is typed. */
  setCollapsedKeys: Dispatch<SetStateAction<Set<string>>>;
  shapeEditable: boolean;
  /** This card's component is the actor's active shape edit target. */
  shapeEditing: boolean;
  multiSelection: boolean;
  setShapeEditTarget: (target: SceneShapeEditTarget | null) => void;
  navBake: NavBakeContextValue | null;
}

/**
 * One component card in the actor Inspector: header with rename, reorder and
 * remove (its title's right-click / long-press menu copies, pastes and renames
 * the component), the shape edit toggle, then the rows with each class's extra editor
 * in place; a multi-selection has no reorder. Memoized so actor transform drags
 * and unrelated scene edits skip re-rendering component cards. A new
 * class-specific extra also needs its search words in the Inspector's
 * `extraLabels`.
 */
export const SceneComponentCard = memo(function SceneComponentCard(props: SceneComponentCardProps) {
  const {
    component,
    template,
    index,
    canMoveUp,
    title,
    nameParts,
    layoutRows,
    rows,
    ownTitle,
    colliderRows,
    parameterRows,
    renderTransformRows,
    showExtras,
    expanded,
    actorId,
    actorLocked,
    actorComponents,
    captureActors,
    parentOf,
    updateActor,
    editComponent,
    removeComponent,
    renaming,
    setRenamingComponentKey,
    setCollapsedKeys,
    shapeEditable,
    shapeEditing,
    multiSelection,
    setShapeEditTarget,
    navBake,
  } = props;
  const detailsId = useId();
  const readOnly = useEditorReadOnly();
  const startRename = () => { if (!readOnly) setRenamingComponentKey(`${actorId}:${component.id}`); };
  /** Writes a property edited outside the rows; `undefined` stores nothing. */
  const setProperty = (property: string, value: unknown) => updateActor((entry) => ({
    ...entry,
    components: entry.components.map((candidate) => candidate.id === component.id ? patchInspectorComponentField(candidate, property, value) : candidate),
  }));
  const inheritance = (property: string, read: (properties: Record<string, unknown>) => unknown) =>
    propertyInheritance(component, template, property, read, setProperty);
  // An engine component's page documents the card and its rows; a project's own component class has none.
  const documentationOwner = useMemo<DocumentationOwner>(
    () => ({ kind: "component", classId: component.classId }),
    [component.classId],
  );
  const docs = useDocumentation();
  const header = useRef<HTMLDivElement>(null);
  useDocumentationGesture(header, () => documentationOwner);
  // Paste changes the card's component on every selected actor, as one edit.
  const headerMenu = useComponentHeaderMenu({
    component,
    paste: (copied) => editComponent((candidate) => pasteComponentData(candidate, copied)),
    rename: startRename,
    extraItems: () => {
      const documentation = documentationMenuItem(docs, documentationOwner);
      return [
        ...(documentation ? [documentation] : []),
        { type: "separator", id: "component-remove-separator" },
        { id: "component-remove", label: "Remove", icon: <Trash2Icon />, variant: "destructive", disabled: readOnly, onSelect: removeComponent },
      ];
    },
  });
  return (
    <div
      className="overflow-hidden border-t border-border pt-1"
      data-testid={`component-card-${component.id}`}
    >
      {headerMenu.overlay}
      <div
        ref={header}
        className="flex items-center justify-between gap-1 px-1.5 py-0.5"
      >
        {renaming ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <TypeVisualIcon
              visual={resolveTypeVisual({
                classId: component.classId,
                ancestry: walkAncestry(component.classId, parentOf),
              })}
            />
            <InlineRenameInput
              value={nameParts.name}
              aria-label={`Rename ${title}`}
              data-testid={`component-rename-${component.id}`}
              onDone={(name) => {
                setRenamingComponentKey(null);
                if (name === null) return;
                editComponent((candidate) => {
                  const next = { ...candidate };
                  const renamed = renamedComponentName(candidate.classId, name);
                  if (renamed === undefined) delete next.name;
                  else next.name = renamed;
                  return next;
                });
              }}
            />
            {nameParts.detail ? (
              <span className="shrink-0 text-[13px] text-muted-foreground">{nameParts.detail}</span>
            ) : null}
          </div>
        ) : (
          <Button
            variant="ghost"
            size="sm"
            className="min-w-0 flex-1 justify-start gap-1.5 px-1 text-sm font-semibold aria-expanded:bg-transparent aria-expanded:hover:bg-accent"
            aria-label={title}
            aria-expanded={expanded}
            aria-controls={detailsId}
            data-testid={`component-header-${component.id}`}
            {...headerMenu.bind}
            onClick={() => {
              setCollapsedKeys((current) => {
                const next = new Set(current);
                const key = `${actorId}:${component.id}`;
                if (expanded) next.add(key);
                else next.delete(key);
                return next;
              });
            }}
          >
            <ChevronDownIcon
              className={expanded ? "text-muted-foreground" : "-rotate-90 text-muted-foreground"}
            />
            <TypeVisualIcon
              visual={resolveTypeVisual({
                classId: component.classId,
                ancestry: walkAncestry(
                  component.classId,
                  parentOf,
                ),
              })}
              data-testid={`component-type-icon-${component.id}`}
            />
            <ComponentCardName title={title} nameParts={nameParts} onRename={startRename} />
          </Button>
        )}
        <div className="flex shrink-0 items-center text-muted-foreground">
          {multiSelection ? null : (
            <IconActionButton edits
              variant="ghost"
              label={`Move ${title} Up`}
              disabled={!canMoveUp}
              onClick={() =>
                updateActor((entry) => {
                  const components = [...entry.components];
                  const [moved] = components.splice(index, 1);
                  components.splice(index - 1, 0, moved!);
                  return { ...entry, components };
                })
              }
              data-testid={`component-up-${component.id}`}
            >
              <ChevronUpIcon />
            </IconActionButton>
          )}
          <IconActionButton
            edits
            variant="ghost"
            label={`Remove ${title}`}
            onClick={removeComponent}
            data-testid={`component-remove-${component.id}`}
          >
            <Trash2Icon />
          </IconActionButton>
        </div>
      </div>
      {shapeEditable ? (
        <div className="flex px-2.5 py-1">
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:min-h-[var(--touch-control)]"
            aria-label={`Edit ${title} in Viewport`}
            aria-pressed={shapeEditing}
            disabled={readOnly || actorLocked || multiSelection}
            onClick={() => setShapeEditTarget({ actorId, componentId: component.id })}
            data-testid={`component-shape-edit-${component.id}`}
          >
            {shapeEditing ? "Editing in Viewport" : "Edit in Viewport"}
          </Button>
        </div>
      ) : null}
      {expanded ? (
        <DocumentationOwnerContext.Provider value={documentationOwner}>
        <div id={detailsId}>
          {layoutRows.length ? <PropertyGrid title="Layout" rows={layoutRows} data-testid={`layout-grid-${component.id}`} /> : null}
          <ComponentSectionRows title={ownTitle} rows={rows} data-testid={`own-grid-${component.id}`} inserts={showExtras ? [
            ...(component.classId === "2DDropdownComponent" ? [{ before: "placeholder", node: (
              <div key="options" className="px-1">
                <NamedListEditor title="Options" values={parseUIControl2DProperties(component.classId, component.properties).options} addLabel="Add Option" onChange={(options) => setProperty("options", options)}
                  inheritance={inheritance("options", (properties) => parseUIControl2DProperties(component.classId, properties).options)} />
              </div>
            ) }] : []),
            ...(component.classId === "2DRichTextComponent" ? [{ before: "appearStart", node: (
              <ProjectRichTextAppearModesField
                key="appear-modes"
                value={parseText2DAppearProperties(component.properties).appearModes}
                inheritedValue={template && parseText2DAppearProperties(template.properties).appearModes}
                onChange={(appearModes) => setProperty("appearModes", appearModes)}
                data-testid={`rich-text-appear-modes-${component.id}`}
              />
            ) }] : []),
            ...(component.classId === "2DPanelComponent" ? [{ after: "nineSliceMargin", node: (
              <NineSlicePreview key="nine-slice" {...parseOverlayPanelProperties(component.properties)} />
            ) }] : []),
            ...(component.classId === "SceneStreamingComponent" ? [{ after: "boundsSize", node: (
              <SceneStreamingBoundsField key={`stream-bounds-${actorId}:${component.id}`} componentId={component.id} properties={component.properties}
                onFit={(bounds) => editComponent((entry) => patchInspectorComponentField(entry, "boundsSize", bounds.boundsSize, bounds))} />
            ) }] : []),
            ...(component.classId === OVERLAY_GRID_PANEL_CLASS_ID ? [{ node: (
              <GridPanelFillFields key="grid-fill" properties={component.properties} data-testid={`grid-panel-fill-${component.id}`}
                onChange={setProperty} inheritance={(key) => inheritance(key, (properties) => parseOverlayGridPanelProperties(properties)[key])} />
            ) }] : []),
            ...(component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent" ? [{ node: (
              <div key="text" className="p-2">
                <ComponentTextField
                  key={`${actorId}:${component.id}`}
                  field={{ kind: "scene-component", actorId, componentId: component.id }}
                  id={`text2d-text-${component.id}`}
                  markup={component.classId === "2DRichTextComponent"}
                  value={parseText2DProperties(component.properties, {
                    rich: component.classId === "2DRichTextComponent",
                  }).text}
                  inheritance={inheritance("text", (properties) => parseText2DProperties(properties, { rich: component.classId === "2DRichTextComponent" }).text)}
                />
              </div>
            ) }] : []),
          ] : []} />
          {showExtras && component.classId === "RenderTargetCaptureComponent" && component.properties.captureOnlyActors === true ? (
            <RenderTargetCaptureActorsField actors={captureActors ?? []} actorIds={normalizeRenderTargetCaptureProperties(component.properties).actorIds}
              onChange={(actorIds) => setProperty("actorIds", actorIds)} inheritance={inheritance("actorIds", (properties) => normalizeRenderTargetCaptureProperties(properties).actorIds)} />
          ) : null}
          {showExtras && component.classId === "RagdollComponent" ? (
            <RagdollBoneNamesEditor
              boneNames={component.properties.boneNames as string[] | undefined}
              components={actorComponents}
              onChange={(boneNames) => setProperty("boneNames", boneNames)}
              inheritance={inheritance("boneNames", (properties) => properties.boneNames ?? [])}
              data-testid={`ragdoll-bone-names-${component.id}`}
            />
          ) : null}
          {showExtras && component.classId === "Text3DComponent" ? (
            <div className="p-2">
              <ComponentTextField
                key={`${actorId}:${component.id}`}
                field={{ kind: "scene-component", actorId, componentId: component.id }}
                id={`text3d-text-${component.id}`}
                disabled={component.properties.editorOnly === true && actorComponents.some((entry) => entry.id === component.parentId && entry.classId === "SceneStreamingComponent")}
                value={parseText3DProperties(component.properties).text}
                inheritance={inheritance("text", (properties) => parseText3DProperties(properties).text)}
              />
            </div>
          ) : null}
          {parameterRows.length ? (
            <PropertyGrid
              title="Parameters"
              rows={parameterRows}
              data-testid={`particle-parameters-grid-${component.id}`}
            />
          ) : null}
          {renderTransformRows.length ? (
            <PropertyGrid title="Render Transform" rows={renderTransformRows} data-testid={`render-transform-grid-${component.id}`} />
          ) : null}
          {colliderRows.length ? (
            <PropertyGrid
              title="Transform"
              rows={colliderRows}
              data-testid={`${component.classId === "ColliderComponent" ? "collider" : "component"}-transform-grid-${component.id}`}
            />
          ) : null}
          {showExtras && component.classId === "NavMeshComponent" && component.properties.type !== "dynamic" ? (
            <div className="p-2">
              <Button
                type="button"
                variant="outline"
                className="w-full"
                data-testid={`navmesh-bake-${component.id}`}
                disabled={navBake?.baking}
                onClick={() => {
                  void navBake?.startBake(component.properties);
                }}
              >
                Bake NavMesh
              </Button>
            </div>
          ) : null}
        </div>
        </DocumentationOwnerContext.Provider>
      ) : null}
    </div>
  );
});
