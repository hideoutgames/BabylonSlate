import { cn } from "@haptic/ui/lib/utils";
import type { EnumMemberChoices } from "../lib/graph-inspector";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { PinNameEditor, isPinNameRequest } from "../components/pin-name-editor";
import { ENGINE_DATA_TREE_ENTRY_STRUCT_ID, isEditorGraphClass, type DataEntryPaths } from "@haptic/core";
import {
  AssetPicker, ClassPicker, PropertyGrid, humanizePropertyLabel,
  type AssetPickerEntry, type ClassPickerEntry,
} from "@haptic/editor-kit";
import {
  PinDefaultDataEntriesContext, PinDefaultEditorContext, type PinDefaultEditorRenderer, type PinDefaultEditorRequest,
} from "@haptic/graph-ui";
import { pinDefaultPropertyKey, type PinType } from "@haptic/scripting";
import { CREATE_OBJECT_NODE_ID } from "@haptic/scripting-nodes";
import { useRegistryState } from "./document-context";
import { subclassClassEntries } from "../lib/component-property-rows";
import { classParentLookup, filterInspectorPinPickerAssets } from "../lib/content-browser-helpers";
import { graphPinMaterialDomain, materialDomainsFromAssets, materialSlotRowState } from "../lib/material-asset-filters";
import {
  assetPickerAllowedTypes, collectEnumMembers, dataNodePathOptions, inputEventBindingRow, inputTypeAssetTypes, pinDefaultPropertyRows,
} from "../lib/graph-inspector";
import { MATERIAL_DOCUMENT_KINDS, useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { useExtensionAssetTypes } from "../components/use-extension-asset-types";
import type { ExtensionAssetTypeDescriptor } from "../lib/extension-asset-types";
import { DataTreeEntryField } from "../components/data-tree-entry-picker";
import { DataEntryPathsContext, DataTreesContext } from "./data-tree-catalog-context";
import { collectDataGraphAssets, dataEntryPathsOf, dataGraphAssetCreateOptions, sameDataEntryPaths, type DataGraphAssetEntry } from "../lib/data-graph";

const ENUM_KINDS = ["enum"] as const;
const DATA_TREE_KINDS = ["data-tree"] as const;

type IndexedAssets = Parameters<typeof filterInspectorPinPickerAssets>[1];

/** Characters of a picker's label a node shows before it ends in an ellipsis. */
const PICKER_LABEL_MAX_CHARS = 24;

type PickerRow = ReturnType<typeof pinDefaultPropertyRows>[number];

/** The label a closed enum, Class or asset picker shows, and whether a type icon precedes it. */
function pickerLabel(row: PickerRow | undefined): { text: string; icon: boolean } | undefined {
  if (row?.kind === "enum") {
    const label = row.options.find((option) => option.value === row.value)?.label ?? String(row.value ?? "");
    return { text: row.verbatim ? label : humanizePropertyLabel(label), icon: false };
  }
  if (row?.kind === "asset") {
    const text = row.displayLabel ?? row.value ?? row.placeholder ?? "None";
    return { text, icon: Boolean((row.displayLabel ?? row.value) && (row.visual || row.displayType)) };
  }
  return undefined;
}

/**
 * A closed picker on a node is as wide as its label, up to {@link PICKER_LABEL_MAX_CHARS} characters, plus its
 * padding, chevron or icon; never narrower than the 6rem string input. React Flow measures the node again when it
 * changes, so wires follow.
 */
function pickerWidth(label: { text: string; icon: boolean }): string {
  return `calc(${Math.min(label.text.length, PICKER_LABEL_MAX_CHARS)}ch + ${label.icon ? "3.5rem" : "2.5rem"})`;
}
type MaterialDocuments = Parameters<typeof filterInspectorPinPickerAssets>[2];

export interface GraphPinDefaultCatalogs {
  assets: ReadonlyArray<IndexedAssets[number] & Parameters<typeof subclassClassEntries>[1][number]>;
  pickerAssets: AssetPickerEntry[];
  assetEntries: Array<{ id: string; name: string; type: string; path?: string }>;
  classEntries: ClassPickerEntry[];
  parentOf: (classId: string) => string | null;
  enumMembers: EnumMemberChoices;
  materialDocuments: MaterialDocuments;
  dataTrees: readonly DataGraphAssetEntry[];
  /** The project's extension asset types, for their titles. */
  extensionAssetTypes?: readonly ExtensionAssetTypeDescriptor[];
}

const CatalogContext = createContext<GraphPinDefaultCatalogs | null>(null);
/** The owning canvas supplies editor-class access independently of active tabs. */
export const GraphPinDefaultHostContext = createContext(false);

type PickerTarget =
  | { kind: "class"; rowId: string; classId: string; source: string }
  | { kind: "asset"; rowId: string; assetType: string; source: string };

function entryPathOptions(request: PinDefaultEditorRequest, dataTrees: readonly DataGraphAssetEntry[]) {
  return request.pin.type.kind === "string"
    ? dataNodePathOptions(request.nodeType ?? "", request.pin.id, request.nodeData, dataTrees,
      (pinId) => request.connectedInputIds?.includes(pinId) === true)
    : undefined;
}

/** An Input pin (`engine:InputType`) or an Event Input node's Input Binding pin: an Input asset dropdown. */
function isInputAssetPin(request: Pick<PinDefaultEditorRequest, "nodeType" | "pin">): boolean {
  const type = request.pin.type as PinType;
  if (type.kind !== "structRef") return false;
  if (type.guid === "engine:InputType") return true;
  return type.guid === "engine:InputBinding" && request.pin.id === "binding" &&
    (request.nodeType === "input.actionEvent" || request.nodeType === "input.axisEvent");
}

/** A pin of the Data Tree Entry type: its Tree and Entry pickers, one above the other. */
function isDataTreeEntryPin(request: Pick<PinDefaultEditorRequest, "pin">): boolean {
  const type = request.pin.type as PinType;
  return type.kind === "structRef" && type.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID;
}

/** Project-backed pin controls share the same rows and pickers as Inspector. */
export function GraphPinDefaultEditor({ request, catalogs, editorGraph: hostEditorGraph = false }: {
  request: PinDefaultEditorRequest;
  catalogs: GraphPinDefaultCatalogs;
  editorGraph?: boolean;
}) {
  const { pin, value, disabled, onChange } = request;
  const [pick, setPick] = useState<PickerTarget | null>(null);
  const type = pin.type as PinType;
  const valueSignature = JSON.stringify([type, value]);
  const activePick = !disabled && pick?.source === valueSignature ? pick : null;
  useEffect(() => {
    if (disabled || (pick && pick.source !== valueSignature)) setPick(null);
  }, [disabled, pick, valueSignature]);
  const rootId = `${request.nodeId}:${pin.id}`;
  const propertyKey = pinDefaultPropertyKey(rootId);
  const rows = pinDefaultPropertyRows(
    [{ pinId: rootId, name: humanizePropertyLabel(pin.name), type, value }],
    (patch) => {
      if (!disabled && Object.hasOwn(patch, propertyKey)) onChange(patch[propertyKey]);
    },
    {
      enumMembers: catalogs.enumMembers,
      classEntries: catalogs.classEntries,
      assetEntries: catalogs.assetEntries,
      onPickClass: (rowId, classId) => { if (!disabled) setPick({ kind: "class", rowId, classId, source: valueSignature }); },
      onPickAsset: (rowId, assetType) => { if (!disabled) setPick({ kind: "asset", rowId, assetType, source: valueSignature }); },
      inputAssetTypes: inputTypeAssetTypes(request.nodeType),
      extensionAssetTypes: catalogs.extensionAssetTypes,
      schemas: { enums: {}, structs: {}, dataEntryPaths: dataEntryPathsOf(catalogs.dataTrees) },
    },
  );
  // The event's pin holds a whole Input Binding; its dropdown is the Inspector's, which sets only its Input.
  const bindingRow = isInputAssetPin(request) && type.kind === "structRef" && type.guid === "engine:InputBinding"
    ? inputEventBindingRow(request.nodeType ?? "", value, (next) => { if (!disabled) onChange(next); }, catalogs.assetEntries)
    : undefined;
  const pathOptions = entryPathOptions(request, catalogs.dataTrees);
  const slotDomain = graphPinMaterialDomain(request.nodeType ?? "");
  // A Material pin of one domain refuses a pasted Material of another, as its picker never lists one.
  const slotDomains = slotDomain ? materialDomainsFromAssets(catalogs.assets, catalogs.materialDocuments) : null;
  const domainOf = slotDomains ? (guid: string) => slotDomains[guid] : undefined;
  const controls = (bindingRow ? [bindingRow] : rows).map((row) => ({
    ...row,
    id: `${rootId}:${row.id}`,
    ...(row.kind === "asset" && slotDomain && domainOf ? materialSlotRowState(slotDomain, row.value, domainOf) : {}),
  })) as typeof rows;
  const commitPick = (selected: string | null) => {
    const row = rows.find((entry) => entry.id === activePick?.rowId);
    if (activePick && row?.kind === "asset") row.onChange(selected ?? "");
    setPick(null);
  };
  const parentOf = catalogs.parentOf;
  const classConstraint = activePick?.kind === "class" ? activePick.classId : "Object";
  const editorGraph = hostEditorGraph || request.nodeData.__editorOnly === true ||
    isEditorGraphClass(classConstraint, parentOf) ||
    isEditorGraphClass(String(request.nodeData.classId ?? ""), parentOf);
  const classes = useMemo(() => activePick?.kind === "class"
    ? subclassClassEntries(activePick.classId, catalogs.assets, { editorGraph, creatableOnly: request.nodeType === CREATE_OBJECT_NODE_ID }) : [],
  [activePick, catalogs.assets, editorGraph, request.nodeType]);
  const assets = useMemo(() => activePick?.kind === "asset"
    ? filterInspectorPinPickerAssets(catalogs.pickerAssets, catalogs.assets, catalogs.materialDocuments, { nodeType: request.nodeType ?? "" }) : [],
  [activePick, catalogs.pickerAssets, catalogs.assets, catalogs.materialDocuments, request.nodeType]);
  const pinMaterialDomain = slotDomain;

  if (pathOptions) return <div className="min-w-24 max-w-(--graph-pin-default-max-width)">
    <DataTreeEntryField {...pathOptions} value={typeof value === "string" ? value : ""} onChange={onChange}
      disabled={disabled} hideLabel label={pin.name} testId={`property-${rootId}`} />
  </div>;
  if (type.kind !== "enumRef" && type.kind !== "classRef" && type.kind !== "assetRef" && !isInputAssetPin(request) && !isDataTreeEntryPin(request)) return null;
  // An Input picker keeps its fixed width; enum, Class and asset pickers fit their label.
  const sizedLabel = isInputAssetPin(request) || controls.length !== 1 ? undefined : pickerLabel(controls[0]);
  return (
    // The grid's container query gives it no content width: an Input picker takes a fixed one that fits typical names.
    <div className={cn("min-w-24", sizedLabel ? "max-w-none" : "max-w-(--graph-pin-default-max-width)", (isInputAssetPin(request) || isDataTreeEntryPin(request)) && "w-44")}
      style={sizedLabel ? { width: pickerWidth(sizedLabel) } : undefined}
      data-pin-default={type.kind} data-pin-default-sized={sizedLabel ? "" : undefined}>
      <PropertyGrid rows={controls} hideLabels density="compact" orientation="horizontal" readOnly={disabled} />
      <ClassPicker open={activePick?.kind === "class"} onOpenChange={(open) => { if (!open) setPick(null); }}
        classes={classes} createBaseClass={classConstraint} allowNone={false} onPick={commitPick}
        data-testid="graph-pin-class-picker" />
      <AssetPicker open={activePick?.kind === "asset"} onOpenChange={(open) => { if (!open) setPick(null); }}
        assets={assets} allowedTypes={activePick?.kind === "asset"
          ? assetPickerAllowedTypes(activePick.assetType) : undefined}
        createOptions={pinMaterialDomain ? { materialDomain: pinMaterialDomain }
          : dataGraphAssetCreateOptions(request.nodeType ?? "", request.pin.id, request.nodeData)}
        allowNone onPick={commitPick} data-testid="graph-pin-asset-picker" />
    </div>
  );
}

function ProjectPinEditor({ request }: { request: PinDefaultEditorRequest }) {
  const catalogs = useContext(CatalogContext);
  const editorGraph = useContext(GraphPinDefaultHostContext);
  if (!catalogs) return null;
  return <GraphPinDefaultEditor request={request} catalogs={catalogs} editorGraph={editorGraph} />;
}

/** One catalog snapshot serves every graph canvas in the open project. */
export function GraphPinDefaultsProvider({ children }: { children: ReactNode }) {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const enumDocuments = useOpenDocumentsOfKinds(ENUM_KINDS);
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const treeDocuments = useOpenDocumentsOfKinds(DATA_TREE_KINDS);
  const assets = useMemo(() => {
    void registryEpoch;
    return assetRegistry?.list() ?? [];
  }, [assetRegistry, registryEpoch]);
  const registryCatalogs = useMemo(() => ({
    pickerAssets: assets.map((asset) => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path })),
    assetEntries: assets.map((asset) => ({ id: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path })),
    classEntries: subclassClassEntries("Object", assets, { editorGraph: true }),
    parentOf: classParentLookup(assets),
  }), [assets]);
  const extensionAssetTypes = useExtensionAssetTypes();
  const enumMembers = useMemo(() => collectEnumMembers(enumDocuments, assets), [enumDocuments, assets]);
  const dataTrees = useMemo(() => collectDataGraphAssets(assets, treeDocuments), [assets, treeDocuments]);
  // Edits of entry values leave every path as it is: the readers of the paths then keep what they made from them.
  const lastPaths = useRef<DataEntryPaths | undefined>(undefined);
  const dataEntryPaths = useMemo(() => {
    const next = dataEntryPathsOf(dataTrees);
    if (!sameDataEntryPaths(next, lastPaths.current)) lastPaths.current = next;
    return lastPaths.current;
  }, [dataTrees]);
  const catalogs = useMemo<GraphPinDefaultCatalogs>(() => ({
    ...registryCatalogs, assets, materialDocuments, enumMembers, dataTrees, extensionAssetTypes,
  }), [registryCatalogs, assets, materialDocuments, enumMembers, dataTrees, extensionAssetTypes]);
  // Pin rows re-render whenever this renderer changes, so it reads only the Data Trees that decide
  // whether a string pin gets an entry picker; the editors read the other catalogs from context.
  const render = useCallback<PinDefaultEditorRenderer>((request) => {
    const kind = request.pin.type.kind;
    if (isPinNameRequest(request)) return <PinNameEditor key={`${request.nodeId}:${request.pin.id}`} request={request} />;
    if (kind !== "enumRef" && kind !== "classRef" && kind !== "assetRef" && !isInputAssetPin(request) && !isDataTreeEntryPin(request) &&
      entryPathOptions(request, dataTrees) === undefined) return null;
    return <ProjectPinEditor key={`${request.nodeId}:${request.pin.id}`} request={request} />;
  }, [dataTrees]);
  return <CatalogContext.Provider value={catalogs}>
    <DataTreesContext.Provider value={dataTrees}>
      <DataEntryPathsContext.Provider value={dataEntryPaths}>
        <PinDefaultDataEntriesContext.Provider value={dataEntryPaths}>
          <PinDefaultEditorContext.Provider value={render}>{children}</PinDefaultEditorContext.Provider>
        </PinDefaultDataEntriesContext.Provider>
      </DataEntryPathsContext.Provider>
    </DataTreesContext.Provider>
  </CatalogContext.Provider>;
}
