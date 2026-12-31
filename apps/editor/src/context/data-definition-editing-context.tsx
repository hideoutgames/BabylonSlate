/* eslint-disable react-refresh/only-export-components -- context module */
import { useEditorReadOnly } from "@haptic/editor-kit";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { carriesLoadingPolicy, normalizeDataDefinitionAsset, type AssetLoadingPolicy, type DataDefinitionField } from "@haptic/core";
import { ENGINE_CURVE_STRUCT_IDS, ENGINE_DATA_TREE_ENTRY_STRUCT_ID, ENGINE_RANGE_STRUCT_IDS, ENGINE_STRUCTS, reconcileDataDefinitionDefault, structFieldKey, structInstanceDefaultWithSchema, validateDataDefinition } from "@haptic/scripting";
import type { PinListRow } from "@haptic/editor-kit";
import {
  useDocumentActions,
  useRegistryState,
  useSourceControl,
  useOpenDocument,
} from "./document-context";
import { useDocumentWorkspace } from "./document-workspace-context";
import { useDataCatalog } from "../lib/use-data-catalog";
import { offersAssetLoadingPolicy } from "../lib/asset-ref-picker-types";

export const DATA_DEFINITION_FIELD_TYPES = ["bool", "int", "float", "string", "tag", "tagContainer", "enum", "vec2", "vec3", "vec4", "rotator", "quat", "color", "transform", "class", "asset", "struct"];

function useDataDefinitionState() {
  const { documentId } = useDocumentWorkspace();
  const documents = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const { sourceControl } = useSourceControl();
  const editorReadOnly = useEditorReadOnly();
  const catalog = useDataCatalog();
  const doc = useOpenDocument(documentId);
  const definition = useMemo(() => normalizeDataDefinitionAsset(doc?.content ?? {}), [doc?.content]);
  const asset = catalog.assets.find(entry => entry.path === doc?.ref.path);
  const readOnly = editorReadOnly || Boolean(asset && assetRegistry?.getRoot(asset.rootId)?.readOnly) || Boolean(doc && sourceControl.isDocumentReadOnly(doc.ref.path));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = definition.fields.find(field => field.id === selectedId) ?? definition.fields[0];
  const issues = useMemo(() => validateDataDefinition(definition, catalog.schemas, asset?.header.guid), [definition, catalog.schemas, asset?.header.guid]);
  const recursive = issues.some(issue => issue.code === "recursive-schema");
  const projectedSelected = useMemo(() => selected && !recursive ? reconcileDataDefinitionDefault(selected, catalog.schemas) : selected, [selected, recursive, catalog.schemas]);
  const selectedDefault = useMemo(() => selected && !recursive ? structInstanceDefaultWithSchema([{ ...selected, defaultValue: undefined }], catalog.schemas) : undefined, [selected, recursive, catalog.schemas]);
  const typeAssets = useMemo(() => [
    ...catalog.types.dataDefinitions.filter(entry => entry.guid !== asset?.header.guid).map(entry => ({ guid: entry.guid, name: entry.name, type: "DataDefinition" })),
    ...catalog.types.enums.map(entry => ({ guid: entry.guid, name: entry.name, type: "Enum" })),
    // Built-in range and curve Structures and the Data Tree Entry; the Inspector edits them with their own rows.
    ...[...Object.values(ENGINE_RANGE_STRUCT_IDS), ...Object.values(ENGINE_CURVE_STRUCT_IDS), ENGINE_DATA_TREE_ENTRY_STRUCT_ID].map(guid => ({ guid, name: ENGINE_STRUCTS.find(entry => entry.id === guid)?.name ?? guid, type: "Structure" })),
  ], [catalog.types, asset?.header.guid]);

  const commit = (fields: DataDefinitionField[], mergeKey?: string) => {
    if (readOnly || !doc) return;
    setError(null);
    void documents.applyAssetDocumentChange(documentId, { ...definition, fields }, mergeKey).catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  };
  const patchSelected = (patch: Partial<DataDefinitionField>, mergeKey?: string) => {
    if (!selected) return;
    commit(definition.fields.map(field => field.id === selected.id ? { ...field, ...patch } : field), mergeKey);
  };
  const setSelectedLoading = (policy: AssetLoadingPolicy) => {
    if (!selected) return;
    const next: DataDefinitionField = { ...selected };
    delete next.loading;
    if (policy === "soft") next.loading = "soft";
    commit(definition.fields.map(field => field.id === selected.id ? next : field));
  };
  const changeFields = (rows: PinListRow[]) => {
    if (readOnly) return;
    const current = new Map(definition.fields.map(field => [field.id, field]));
    const fields = rows.map(row => {
      const previous = current.get(row.id);
      const field: DataDefinitionField = {
        ...previous, id: row.id, name: row.name, typeId: row.type,
        typeClassId: row.typeClassId, container: row.container ?? "single",
        keyTypeId: row.keyTypeId, keyTypeClassId: row.keyTypeClassId,
      };
      if (!previous || previous.typeId !== field.typeId || previous.typeClassId !== field.typeClassId ||
        (previous.container ?? "single") !== field.container || previous.keyTypeId !== field.keyTypeId || previous.keyTypeClassId !== field.keyTypeClassId) {
        delete field.fields;
        delete field.keyFields;
        // An extension asset ships inside its library, so it is never loaded Hard.
        if (!carriesLoadingPolicy(field) || !offersAssetLoadingPolicy(field)) delete field.loading;
        const defaults = structInstanceDefaultWithSchema([{ ...field, defaultValue: undefined }], catalog.schemas);
        Object.assign(field, defaults.schema[0], { defaultValue: defaults.values[structFieldKey(field)] });
        delete field.min;
        delete field.max;
      }
      return field;
    });
    const added = fields.find(field => !current.has(field.id));
    if (added) setSelectedId(added.id);
    commit(fields);
  };

  /** Removes the field from the Definition as it is now, which can have changed while its references were checked. */
  const removeField = (field: DataDefinitionField) => {
    const current = documents.getOpenDocuments().find(entry => entry.id === documentId)?.content;
    if (readOnly || !current) return;
    setError(null);
    const next = normalizeDataDefinitionAsset(current);
    void documents.applyAssetDocumentChange(documentId, { ...next, fields: next.fields.filter(entry => entry.id !== field.id) })
      .catch(reason => setError(reason instanceof Error ? reason.message : String(reason)));
  };

  /** A duplicated field copies the whole original, default and settings included. */
  const duplicateField = (sourceId: string, rows: PinListRow[]) => {
    if (readOnly) return;
    const current = new Map(definition.fields.map(field => [field.id, field]));
    const source = current.get(sourceId);
    const copy = rows.find(row => !current.has(row.id));
    if (!source || !copy) return changeFields(rows);
    const fields = rows.flatMap(row => {
      if (row.id === copy.id) return [{ ...structuredClone(source), id: row.id, name: row.name }];
      const field = current.get(row.id);
      return field ? [field] : [];
    });
    setSelectedId(copy.id);
    commit(fields);
  };

  const changeSelectedType = (patch: Partial<DataDefinitionField>) => {
    if (!selected) return;
    changeFields(definition.fields.map(field => {
      const next = field.id === selected.id ? { ...field, ...patch } : field;
      return { ...next, type: next.typeId, defaultValue: undefined };
    }));
  };
  return { catalog, doc, guid: asset?.header.guid, definition, readOnly, selected, setSelectedId, error, issues, recursive, projectedSelected, selectedDefault, typeAssets, commit, patchSelected, setSelectedLoading, changeFields, removeField, duplicateField, changeSelectedType };
}

const DataDefinitionEditingContext = createContext<ReturnType<typeof useDataDefinitionState> | null>(null);

/** Field selection survives closing a dock while schema edits share document history. */
export function DataDefinitionEditingProvider({ children }: { children: ReactNode }) {
  const value = useDataDefinitionState();
  return <DataDefinitionEditingContext.Provider value={value}>{children}</DataDefinitionEditingContext.Provider>;
}

export function useDataDefinitionEditing() {
  const context = useContext(DataDefinitionEditingContext);
  if (!context) throw new Error("Data Definitions require their document provider");
  return context;
}
