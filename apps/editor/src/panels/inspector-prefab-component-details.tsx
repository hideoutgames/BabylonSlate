import { useMemo, useRef, useState } from "react";
import { normalizeModelPayload } from "@haptic/assets";
import {
  componentHasTransform,
  createActor,
  identitySerializedTransform,
  isClassAssetType,
  isFocusTargetClass,
  isOverlayLayoutClass,
  normalizeRenderTargetCaptureProperties,
  OVERLAY_GRID_PANEL_CLASS_ID,
  parseOverlayGridPanelProperties,
  parseOverlayPanelProperties,
  parseText2DAppearProperties,
  parseText2DProperties,
  parseText3DProperties,
  parseUIControl2DProperties,
  type CollisionPreset,
  type SerializedActor,
  type SerializedComponent,
  type SerializedTransform,
  type ViewportMode,
  variableOverrideKey,
} from "@haptic/core";
import {
  AssetPicker,
  DocumentationOwnerContext,
  NamedListEditor,
  PropertyGrid,
  TypeVisualIcon,
  documentationMenuItem,
  humanizePropertyLabel,
  mergePropertyRows,
  resolveTypeVisual,
  useDocumentation,
  useDocumentationGesture,
  walkAncestry,
  type ClassPickerEntry,
  type DocumentationOwner,
  type PropertyRow,
} from "@haptic/editor-kit";
import { useRegistryState } from "../context/document-context";
import { useAreaEmissionStatus } from "../lib/use-area-emission-status";
import { saveGameVariables } from "../lib/save-game-property-rows";
import { MODEL_MATERIALS_PICKER_ENTRY } from "../lib/mesh-material-properties";
import { PREFAB_ROOT_ID } from "../lib/prefab-preview";
import { spatialTransformPropertyRows } from "../lib/transform-property-rows";
import { componentLayoutAxes, slottedComponentTransformRows } from "../lib/overlay-slot-property-rows";
import type { OverlaySizeEdit } from "../lib/overlay-size-rows";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { usePrefabOverlayLaidOut, type OverlayLaidOut } from "../lib/overlay-laid-out";
import { componentRenderTransformPropertyRows, hasComponentRenderTransform } from "../lib/render-transform-property-rows";
import { scaleLinkKey, useLinkedScale } from "../lib/linked-scale";
import { propertyInheritance } from "../lib/override-row";
import {
  componentPropertySections,
  type AssetPickRequest,
  type ComponentPropertyContext,
  type ComponentPropertyUpdate,
} from "../lib/component-property-rows";
import { materialDomainsFromAssets } from "../lib/content-browser-helpers";
import { materialSlotPickerAssets, materialSlotTakes } from "../lib/material-asset-filters";
import { pickRequestAssets, pickRequestTakes, updateProperties } from "../lib/component-property-row-helpers";
import { classAssetGuidLookup, classIdFromClassAsset } from "../lib/class-asset-lookup";
import { useClassGraphs } from "../lib/use-class-graphs";
import { useTimelinePropertyContext } from "../context/use-timeline-clip";
import { useValueRowEditors } from "../lib/use-value-row-editors";
import { ValueRowPickers } from "../components/value-row-pickers";
import { classVariableValueRows, lineageVariables } from "../lib/class-variable-value-rows";
import { layerComponentRowContext } from "../lib/layer-component-property-rows";
import {
  MATERIAL_DOCUMENT_KINDS,
  useOpenDocumentsOfKinds,
  SCENE_LAYER_DOCUMENT_KINDS,
} from "../lib/use-open-documents-of-kinds";
import { RagdollBoneNamesEditor } from "../components/ragdoll-bone-names-editor";
import { SceneStreamingBoundsField } from "../components/scene-streaming-bounds-field";
import { ComponentSectionRows } from "../components/component-section-rows";
import { ComponentTextField } from "../components/component-text-field";
import { ClassCaptureActorsField } from "../components/class-capture-actors-field";
import { ProjectRichTextAppearModesField } from "../components/rich-text-appear-modes-field";
import { GridPanelFillFields } from "../components/grid-panel-fill-fields";
import { NineSlicePreview } from "../components/nine-slice-preview";
import { particleParameterOverrideRows } from "../lib/particle-parameter-override-rows";
import { particleSystemGuidsOf, useParticleSystemParameters } from "../lib/use-particle-system-parameters";
import { useProjectCustomEasingCurves } from "../lib/use-custom-easing-curves";
import { useComponentHeaderMenu } from "../components/component-header-menu";
import type { CopiedComponent } from "../lib/component-clipboard";
import { componentTypeLabel, prefabComponentLabelParts } from "./add-component-catalog";

/** The Transform a component of a parent Class has there, which this Class's follows until moved. */
const inheritedTransform = (inherited: SerializedComponent | undefined) => inherited && (inherited.transform ?? identitySerializedTransform());

const MODEL_KINDS = ["model"] as const;

/** What a prefab component's Details read from the Inspector, for one component or several. */
interface PrefabDetailsSharedProps {
  actorClassId: string;
  components: readonly SerializedComponent[];
  sceneLayerClasses: ClassPickerEntry[];
  sortingLayers: readonly string[];
  collisionLayers: readonly string[];
  collisionPresets?: readonly CollisionPreset[];
  physicsWorld: "3d" | "2d";
  viewportMode: ViewportMode;
  pickerAssets: Array<{
    guid: string;
    name: string;
    type: string;
    path?: string;
  }>;
  /** Class ancestry from the Inspector, shared until the registry changes. */
  parentOf: (id: string) => string | null;
  assetLabel: (guid: string | null | undefined) => string | undefined;
  assetType: (guid: string | null | undefined) => string | undefined;
  fontHasFacetype?: (guid: string | null | undefined) => boolean;
  fontHasMsdfJson?: (guid: string | null | undefined) => boolean;
  fontHasMsdfPng?: (guid: string | null | undefined) => boolean;
  fontPixelSize?: (guid: string | null | undefined) => number;
  defaultFontGuid?: string | null;
  /** Inherited rows as the parent Classes give them: Reset on an overridden field restores the parent's value. */
  inheritedComponents?: ReadonlyMap<string, SerializedComponent>;
}

/** The row context every prefab component's Details share, and the Material domains the asset picker filters by. */
function usePrefabRowContext(props: PrefabDetailsSharedProps): {
  context: Omit<ComponentPropertyContext, "onPickAsset">;
  materialDomains: Record<string, string>;
  laidOut: OverlayLaidOut | null;
  /** The Class is a SceneLayerActor. */
  layer: boolean;
} {
  const {
    actorClassId, components, sceneLayerClasses, sortingLayers, collisionLayers, collisionPresets, physicsWorld,
    parentOf, assetLabel, assetType, fontHasFacetype, fontHasMsdfJson, fontHasMsdfPng, fontPixelSize, defaultFontGuid,
  } = props;
  const { assetRegistry, registryEpoch } = useRegistryState();
  const areaEmissionStatus = useAreaEmissionStatus();
  const customEasingCurves = useProjectCustomEasingCurves();
  // Open Class and Model tabs override saved content in these rows.
  const modelDocuments = useOpenDocumentsOfKinds(MODEL_KINDS);
  // Kept across renders, so a gizmo drag does not walk every Class again.
  const classGraphs = useClassGraphs();
  // An open Material tab's unsaved domain wins over its saved header.
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const materialDomains = useMemo(() => {
    void registryEpoch;
    return materialDomainsFromAssets(assetRegistry?.list() ?? [], materialDocuments);
  }, [assetRegistry, materialDocuments, registryEpoch]);
  const classAssetGuid = useMemo(() => {
    void registryEpoch;
    return classAssetGuidLookup(assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch]);
  const layerDocuments = useOpenDocumentsOfKinds(SCENE_LAYER_DOCUMENT_KINDS);
  const layerRows = useMemo(() => {
    void registryEpoch;
    return layerComponentRowContext(assetRegistry?.list() ?? [], classGraphs, layerDocuments);
  }, [assetRegistry, classGraphs, layerDocuments, registryEpoch]);
  // The stand-ins the Prefab preview lays out, for the sizes Fill and Size to Content decide.
  const { documentId } = useDocumentWorkspace();
  const layer = walkAncestry(actorClassId, parentOf).includes("SceneLayerActor");
  const laidOut = usePrefabOverlayLaidOut(components, { documentId, classId: actorClassId, layer });
  return {
    materialDomains,
    laidOut,
    layer,
    context: {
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
      materialDomain: (guid) => materialDomains[guid],
      modelMaterialSlots: (guid) => normalizeModelPayload(
        modelDocuments.find((doc) => doc.ref.path === assetRegistry?.getByGuid?.(guid)?.path)?.content
          ?? assetRegistry?.getByGuid?.(guid)?.header.payload ?? {},
      ).materialSlots,
      fontHasFacetype,
      fontHasMsdfJson,
      fontHasMsdfPng,
      fontPixelSize,
      defaultFontGuid,
      physicsWorld,
      areaEmissionStatus,
      actorComponents: (targetId) => targetId === PREFAB_ROOT_ID ? components : [],
      // A component slots under its parent component (the Prefab root itself is never slotted); its stand-in holds its size.
      componentLayoutAxes: laidOut
        ? (_targetId, component) => componentLayoutAxes(
          prefabLayoutOwner(components), component, () => undefined, prefabComponentLaidOut(laidOut))
        : undefined,
      // A component's stand-in is an actor carrying its blocks; a layout box is that actor's root box.
      componentClipping: laidOut ? (_targetId, component) => laidOut.clipping(component.id, isOverlayLayoutClass(component.classId) ? component.id : undefined) : undefined,
      actorSaveVariables: () => saveGameVariables(actorClassId, classGraphs, parentOf),
      componentSaveVariables: (classId) => saveGameVariables(classId, classGraphs, parentOf),
      sceneLayerClasses: sceneLayerClasses,
      ...layerRows,
      classAssetGuid,
      customEasingCurves,
      focusTargets: components.filter((entry) => isFocusTargetClass(entry.classId)).map((entry, index) => ({ value: entry.id, label: `${humanizePropertyLabel(entry.classId.replace(/Component$/, ""))} ${index + 1}` })),
    },
  };
}

/** The Prefab Root holding `components`, as `componentLayoutAxes` reads it: never slotted itself. */
const prefabLayoutOwner = (components: readonly SerializedComponent[]): SerializedActor =>
  createActor(PREFAB_ROOT_ID, PREFAB_ROOT_ID, { components: [...components] });

/** A Prefab's laid-out sizes by component (its stand-in actor), as the Scene Inspector's are by actor and component. */
function prefabComponentLaidOut(laidOut: OverlayLaidOut): OverlayLaidOut {
  return { ...laidOut, size: (_actorId, componentId) => componentId ? laidOut.size(componentId) : undefined };
}

/** A Size edit on a component: its scale through its transform, a 2D Text's wrap or its own Width and Height through its properties. */
function applyComponentSizeEdit(edit: OverlaySizeEdit, transform: SerializedTransform,
  onUpdateTransform: (transform: SerializedTransform) => void, onUpdate: ComponentPropertyUpdate): void {
  if (edit.scale) onUpdateTransform({ ...transform, scale: edit.scale });
  updateProperties(onUpdate, Object.entries({ ...edit.wrap, ...edit.size }));
}

/** Coupled properties an asset pick writes with the asset: a Font without an MSDF pair stores Bitmap in the same edit. */
function assetPickAlsoSet(
  component: SerializedComponent,
  property: string,
  guid: string | null,
  props: Pick<PrefabDetailsSharedProps, "fontHasMsdfJson" | "fontHasMsdfPng">,
): Record<string, unknown> | undefined {
  const bitmapFont =
    property === "fontAssetGuid" &&
    (component.classId === "2DTextComponent" ||
      component.classId === "2DRichTextComponent") &&
    !(guid && props.fontHasMsdfJson?.(guid) && props.fontHasMsdfPng?.(guid));
  return bitmapFont ? { renderer: "bitmap" } : undefined;
}

/** The asset picker a component's asset row opens; `onPick` gets a pick the request allows. */
function PrefabAssetPicker({
  assetPick,
  setAssetPick,
  pickerAssets,
  materialDomains,
  modelMaterials,
  onPick,
}: {
  assetPick: AssetPickRequest | null;
  setAssetPick: (request: AssetPickRequest | null) => void;
  pickerAssets: PrefabDetailsSharedProps["pickerAssets"];
  materialDomains: Record<string, string>;
  /** Offer the Model's own Materials (a Mesh with a Model). */
  modelMaterials: boolean;
  onPick: (request: AssetPickRequest, guid: string | null) => void;
}) {
  return (
    <AssetPicker
      open={assetPick !== null}
      onOpenChange={(open) => {
        if (!open) setAssetPick(null);
      }}
      assets={materialSlotPickerAssets(assetPick?.materialDomain, pickRequestAssets(assetPick, pickerAssets), (guid) => materialDomains[guid],
        assetPick?.property === "materialGuid" && modelMaterials ? MODEL_MATERIALS_PICKER_ENTRY : undefined)}
      allowedTypes={assetPick?.allowedTypes}
      // A domain row's Create New makes a Material of that domain; a parentless Instance would be refused.
      createTypes={assetPick?.materialDomain ? ["Material"] : undefined}
      createOptions={assetPick?.materialDomain ? { materialDomain: assetPick.materialDomain } : undefined}
      title={assetPick?.title ?? "Pick Asset"}
      allowNone
      onPick={(guid) => {
        if (!assetPick || !pickRequestTakes(assetPick, guid)) return;
        if (!materialSlotTakes(assetPick.materialDomain, guid, (entry) => materialDomains[entry], [MODEL_MATERIALS_PICKER_ENTRY.guid])) return;
        onPick(assetPick, guid);
        setAssetPick(null);
      }}
      data-testid="inspector-prefab-asset-picker"
    />
  );
}

export function PrefabComponentDetails({
  component,
  batch,
  onUpdate,
  onUpdateTransform,
  onPaste,
  ...shared
}: PrefabDetailsSharedProps & {
  component: SerializedComponent;
  /** Runs one edit's writes as one change: a Size edit can set the scale and a property. */
  batch: (apply: () => void) => void;
  onUpdate: ComponentPropertyUpdate;
  onUpdateTransform: (transform: SerializedTransform) => void;
  /** Applies a copied component of this class to this one, as one edit (the header menu's Paste). */
  onPaste: (copied: CopiedComponent) => void;
}) {
  const { actorClassId, viewportMode, parentOf, pickerAssets, components, assetLabel } = shared;
  const nameParts = prefabComponentLabelParts(component, (guid) => assetLabel(guid));
  // An inherited row resets each field to the parent Class's value, so Reset drops this Class's override.
  const inherited = shared.inheritedComponents?.get(component.id);
  const inheritance = (property: string, read: (properties: Record<string, unknown>) => unknown) =>
    propertyInheritance(component, inherited, property, read, onUpdate);
  const linkedScale = useLinkedScale();
  const { context, materialDomains, laidOut, layer } = usePrefabRowContext(shared);
  const [assetPick, setAssetPick] = useState<AssetPickRequest | null>(null);
  const particleParameters = useParticleSystemParameters(particleSystemGuidsOf({ components: [component] }));
  const parameterRows = component.classId === "ParticleComponent"
    ? particleParameterOverrideRows(PREFAB_ROOT_ID, component,
      particleParameters.get(String(component.properties.particleSystemGuid ?? "")) ?? [], onUpdate, inherited)
    : [];
  const renderTransformRows = componentRenderTransformPropertyRows(PREFAB_ROOT_ID, component, onUpdate, { template: inherited });
  const sections = componentPropertySections(PREFAB_ROOT_ID, component, onUpdate, { ...context, onPickAsset: setAssetPick }, inherited);
  // A project Class component's values of its Class's variables, by member id (`var:<id>` fields).
  const classGraphs = useClassGraphs();
  const { editors: valueRowEditors, picks: valuePicks } = useValueRowEditors();
  const { classLabel } = useTimelinePropertyContext();
  const classVariables = classGraphs[component.classId] ? lineageVariables(component.classId, classGraphs, parentOf) : [];
  sections.own = [...sections.own, ...classVariableValueRows({
    idPrefix: `${PREFAB_ROOT_ID}-${component.id}`,
    ownerLabel: classLabel(actorClassId) ?? actorClassId,
    className: classLabel(component.classId) ?? component.classId,
    editors: valueRowEditors,
    variables: classVariables,
    stored: component.variables,
    inherited: inherited?.variables,
    showAll: classVariables.length > 0,
    update: (memberId, value) => onUpdate(variableOverrideKey(memberId), value),
  })];
  const documentation = useComponentDocumentation(component.classId);
  const headerMenu = useComponentHeaderMenu({ component, paste: onPaste, extraItems: documentation.menuItems });
  return (
    <DocumentationOwnerContext.Provider value={documentation.owner}>
    <div
      className="flex flex-col gap-3 p-3"
      data-testid="inspector-prefab-component"
    >
      {componentHasTransform(component.classId) && <PropertyGrid
        title="Transform"
        rows={slottedComponentTransformRows(spatialTransformPropertyRows(
          component.id,
          viewportMode,
          component.transform ?? identitySerializedTransform(),
          onUpdateTransform,
          { scaleLink: linkedScale.link(scaleLinkKey.classComponent(actorClassId, component.id)), defaults: inheritedTransform(inherited), pixelUnits: layer },
        ), component, components, laidOut,
        (edit) => batch(() => applyComponentSizeEdit(edit, component.transform ?? identitySerializedTransform(), onUpdateTransform, onUpdate)), { layer })}
        data-testid="prefab-component-transform-grid"
      />}
      <div className="overflow-hidden border-t border-border pt-1">
        <div
          ref={documentation.header}
          className="flex min-h-[var(--chrome-row,28px)] items-center gap-2 px-2.5"
          data-testid={`inspector-prefab-component-header-${component.id}`}
          {...headerMenu.bind}
        >
          <TypeVisualIcon
            visual={resolveTypeVisual({
              classId: component.classId,
              ancestry: walkAncestry(component.classId, parentOf),
            })}
            data-testid={`inspector-prefab-type-icon-${component.id}`}
          />
          <span className="min-w-0 truncate text-sm font-semibold">
            {nameParts.name}
            {nameParts.detail ? <> <span className="text-muted-foreground">{nameParts.detail}</span></> : null}
          </span>
        </div>
        {headerMenu.overlay}
        {sections.layout.length ? <PropertyGrid title="Layout" rows={sections.layout} data-testid={`layout-grid-${component.id}`} /> : null}
        <ComponentSectionRows title={sections.layout.length || renderTransformRows.length ? componentTypeLabel(component.classId) : undefined}
          rows={sections.own} data-testid={`own-grid-${component.id}`} inserts={[
            ...(component.classId === "2DDropdownComponent" ? [{ before: "placeholder", node: (
              <div key="options" className="px-1">
                <NamedListEditor title="Options" values={parseUIControl2DProperties(component.classId, component.properties).options} addLabel="Add Option" onChange={(options) => onUpdate("options", options)}
                  inheritance={inheritance("options", (properties) => parseUIControl2DProperties(component.classId, properties).options)} />
              </div>
            ) }] : []),
            ...(component.classId === "2DRichTextComponent" ? [{ before: "appearStart", node: (
              <ProjectRichTextAppearModesField
                key="appear-modes"
                value={parseText2DAppearProperties(component.properties).appearModes}
                inheritedValue={inherited && parseText2DAppearProperties(inherited.properties).appearModes}
                onChange={(appearModes) => onUpdate("appearModes", appearModes)}
                data-testid={`rich-text-appear-modes-${component.id}`}
              />
            ) }] : []),
            ...(component.classId === "2DPanelComponent" ? [{ after: "nineSliceMargin", node: (
              <NineSlicePreview key="nine-slice" {...parseOverlayPanelProperties(component.properties)} />
            ) }] : []),
            ...(component.classId === "SceneStreamingComponent" ? [{ after: "boundsSize", node: (
              <SceneStreamingBoundsField key={`stream-bounds-${component.id}`} componentId={component.id} properties={component.properties}
                onFit={(bounds) => onUpdate("boundsSize", bounds.boundsSize, bounds)} />
            ) }] : []),
            ...(component.classId === OVERLAY_GRID_PANEL_CLASS_ID ? [{ node: (
              <GridPanelFillFields key="grid-fill" properties={component.properties} onChange={onUpdate} data-testid={`grid-panel-fill-${component.id}`}
                inheritance={(key) => inheritance(key, (properties) => parseOverlayGridPanelProperties(properties)[key])} />
            ) }] : []),
            ...(component.classId === "2DTextComponent" || component.classId === "2DRichTextComponent" ? [{ node: (
              <div key="text" className="p-2">
                <ComponentTextField
                  key={component.id}
                  field={{ kind: "prefab-component", componentId: component.id }}
                  id={`text2d-text-${component.id}`}
                  markup={component.classId === "2DRichTextComponent"}
                  value={parseText2DProperties(component.properties, {
                    rich: component.classId === "2DRichTextComponent",
                  }).text}
                  inheritance={inheritance("text", (properties) => parseText2DProperties(properties, { rich: component.classId === "2DRichTextComponent" }).text)}
                />
              </div>
            ) }] : []),
          ]} />
        {parameterRows.length ? (
          <PropertyGrid title="Parameters" rows={parameterRows} data-testid={`particle-parameters-grid-${component.id}`} />
        ) : null}
        {renderTransformRows.length ? (
          <PropertyGrid title="Render Transform" rows={renderTransformRows} data-testid={`render-transform-grid-${component.id}`} />
        ) : null}
        {component.classId === "RagdollComponent" ? (
          <RagdollBoneNamesEditor
            boneNames={component.properties.boneNames as string[] | undefined}
            components={components}
            onChange={(boneNames) => onUpdate("boneNames", boneNames)}
            inheritance={inheritance("boneNames", (properties) => properties.boneNames ?? [])}
            data-testid={`ragdoll-bone-names-${component.id}`}
          />
        ) : null}
        {component.classId === "RenderTargetCaptureComponent" && component.properties.captureOnlyActors === true ? (
          <ClassCaptureActorsField
            actorIds={normalizeRenderTargetCaptureProperties(component.properties).actorIds}
            onChange={(actorIds) => onUpdate("actorIds", actorIds)}
            inheritance={inheritance("actorIds", (properties) => normalizeRenderTargetCaptureProperties(properties).actorIds)} />
        ) : null}
      </div>
      {component.classId === "Text3DComponent" ? (
        <ComponentTextField
          key={component.id}
          field={{ kind: "prefab-component", componentId: component.id }}
          id={`text3d-text-${component.id}`}
          disabled={component.properties.editorOnly === true}
          value={parseText3DProperties(component.properties).text}
          inheritance={inheritance("text", (properties) => parseText3DProperties(properties).text)}
        />
      ) : null}
      <PrefabAssetPicker
        assetPick={assetPick}
        setAssetPick={setAssetPick}
        pickerAssets={pickerAssets}
        materialDomains={materialDomains}
        modelMaterials={component.classId === "MeshComponent" && Boolean(component.properties.assetGuid)}
        onPick={(request, guid) => onUpdate(request.property, guid, assetPickAlsoSet(component, request.property, guid, shared))}
      />
      <ValueRowPickers editors={valueRowEditors} picks={valuePicks} />
    </div>
    </DocumentationOwnerContext.Provider>
  );
}

/**
 * A component's page, as on a placed actor's component card: its header's menu offers it after Copy and Paste (`menuItems`), as does the Open
 * Documentation click, and its rows open it at their labels. A project's own component class has none.
 */
function useComponentDocumentation(classId: string) {
  const owner = useMemo<DocumentationOwner>(() => ({ kind: "component", classId }), [classId]);
  const docs = useDocumentation();
  const header = useRef<HTMLDivElement>(null);
  useDocumentationGesture(header, () => owner);
  const menuItems = () => {
    const item = documentationMenuItem(docs, owner);
    return item ? [item] : [];
  };
  return { owner, header, menuItems };
}

/** A Details row id without its component's own prefix, so several components' rows match by property. */
function componentRowKey(componentId: string, rowId: string): string {
  for (const prefix of [`${PREFAB_ROOT_ID}-${componentId}-`, `${componentId}-`]) {
    if (rowId.startsWith(prefix)) return rowId.slice(prefix.length);
  }
  return rowId;
}

/**
 * Several selected prefab components: only the Transform and Details rows
 * every one has, by property and kind, so two Meshes share Mesh Kind and a
 * Light and a Mesh share only what both have. Values that differ show Mixed
 * Values; an edit changes each component in one `batch` (one Undo step).
 * Lists, text bodies and other custom sections stay with a single component.
 */
export function PrefabComponentsDetails({
  selected,
  batch,
  onUpdate,
  onUpdateTransform,
  ...shared
}: PrefabDetailsSharedProps & {
  /** Two or more components. */
  selected: readonly SerializedComponent[];
  /** Runs one edit's per-component changes as one change. */
  batch: (apply: () => void) => void;
  onUpdate: (componentId: string, ...update: Parameters<ComponentPropertyUpdate>) => void;
  onUpdateTransform: (componentId: string, transform: SerializedTransform) => void;
}) {
  const { actorClassId, viewportMode, pickerAssets } = shared;
  const linkedScale = useLinkedScale();
  const { context, materialDomains, laidOut, layer } = usePrefabRowContext(shared);
  const [assetPick, setAssetPick] = useState<AssetPickRequest | null>(null);
  const particleParameters = useParticleSystemParameters(particleSystemGuidsOf({ components: selected }));
  const keys = new Map<PropertyRow, string>();
  const merge = (build: (component: SerializedComponent, update: ComponentPropertyUpdate) => PropertyRow[]) =>
    mergePropertyRows(selected.map((component) => {
      const rows = build(component, (...update) => onUpdate(component.id, ...update));
      for (const row of rows) keys.set(row, componentRowKey(component.id, row.id));
      return rows;
    }), { key: (row) => keys.get(row) ?? row.id, batch });
  const selectionKey = selected.map((component) => component.id).join();
  const transformRows = selected.some((component) => !componentHasTransform(component.classId))
    ? []
    : merge((component, update) => slottedComponentTransformRows(spatialTransformPropertyRows(
        component.id,
        viewportMode,
        component.transform ?? identitySerializedTransform(),
        (transform) => onUpdateTransform(component.id, transform),
        { scaleLink: linkedScale.link(scaleLinkKey.classComponent(actorClassId, component.id)), defaults: inheritedTransform(shared.inheritedComponents?.get(component.id)), pixelUnits: layer,
          rotation: { field: selectionKey, item: component.id } },
      ), component, shared.components, laidOut, (edit) => applyComponentSizeEdit(edit, component.transform ?? identitySerializedTransform(),
        (transform) => onUpdateTransform(component.id, transform), update), { layer }));
  const sectionRows = (section: "layout" | "own") => merge((component, update) => componentPropertySections(PREFAB_ROOT_ID, component, update,
    { ...context, onPickAsset: setAssetPick, rotation: { field: selectionKey, item: component.id } },
    shared.inheritedComponents?.get(component.id))[section]);
  const layoutRows = sectionRows("layout");
  const rows = sectionRows("own");
  const sameClass = selected.every((component) => component.classId === selected[0]!.classId);
  const renderTransformRows = selected.every((component) => hasComponentRenderTransform(component.classId))
    ? merge((component, update) => componentRenderTransformPropertyRows(PREFAB_ROOT_ID, component, update,
      { template: shared.inheritedComponents?.get(component.id) }))
    : [];
  const parameterRows = selected.every((component) => component.classId === "ParticleComponent")
    ? merge((component, update) => particleParameterOverrideRows(PREFAB_ROOT_ID, component,
      particleParameters.get(String(component.properties.particleSystemGuid ?? "")) ?? [], update, shared.inheritedComponents?.get(component.id)))
    : [];
  // Components of one class share its page, as several actors' cards of that class do.
  const classId = selected[0]?.classId;
  const documentationOwner = useMemo<DocumentationOwner | null>(
    () => (classId && selected.every((component) => component.classId === classId) ? { kind: "component", classId } : null),
    [classId, selected],
  );
  return (
    <DocumentationOwnerContext.Provider value={documentationOwner}>
    <div className="flex flex-col gap-3 p-3" data-testid="inspector-prefab-multi">
      {transformRows.length > 0 ? (
        <PropertyGrid title="Transform" rows={transformRows} data-testid="prefab-component-transform-grid" />
      ) : null}
      <div className="overflow-hidden border-t border-border pt-1">
        <div className="flex min-h-[var(--chrome-row,28px)] items-center gap-2 px-2.5">
          <span className="truncate text-sm font-semibold">{`${selected.length} Components`}</span>
        </div>
        {layoutRows.length > 0 ? <PropertyGrid title="Layout" rows={layoutRows} data-testid="inspector-prefab-multi-layout" /> : null}
        {rows.length > 0 ? (
          <PropertyGrid title={sameClass && (layoutRows.length > 0 || renderTransformRows.length > 0) ? componentTypeLabel(selected[0]!.classId) : undefined}
            rows={rows} data-testid="inspector-prefab-multi-properties" />
        ) : null}
        {parameterRows.length > 0 ? (
          <PropertyGrid title="Parameters" rows={parameterRows} data-testid="particle-parameters-grid-multi" />
        ) : null}
        {renderTransformRows.length > 0 ? (
          <PropertyGrid title="Render Transform" rows={renderTransformRows} data-testid="render-transform-grid-multi" />
        ) : null}
      </div>
      <PrefabAssetPicker
        assetPick={assetPick}
        setAssetPick={setAssetPick}
        pickerAssets={pickerAssets}
        materialDomains={materialDomains}
        modelMaterials={selected.every((component) => component.classId === "MeshComponent" && Boolean(component.properties.assetGuid))}
        onPick={(request, guid) => batch(() => {
          for (const component of selected) {
            onUpdate(component.id, request.property, guid, assetPickAlsoSet(component, request.property, guid, shared));
          }
        })}
      />
    </div>
    </DocumentationOwnerContext.Provider>
  );
}
