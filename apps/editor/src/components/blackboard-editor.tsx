import { useDataEntryPaths } from "../context/data-tree-catalog-context";
import { useEffect, useMemo, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { CopyPlusIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { memberNameError, nextCopyName } from "@haptic/assets";
import {
  createDefaultBlackboard,
  parseBlackboardDocument,
  type BlackboardDocument,
  type BlackboardKey,
} from "@haptic/behaviour-tree";
import {
  AssetPicker,
  PanelFrame,
  PinTypePicker,
  PropertyGrid,
  PropertySectionTitle,
  TreeView,
  assetRowIdentity,
  useListRowHeight,
  type PropertyRow,
} from "@haptic/editor-kit";
import {
  defaultValueForMember,
  keepsTypeClassId,
  pinTypeForMember,
  typeClassIdFromPinType,
  typeIdFromPinType,
} from "@haptic/scripting";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useBlackboardEditing } from "../context/blackboard-editing-context";
import { useDeleteWithReferenceCheck } from "./use-delete-with-reference-check";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { IconActionButton } from "./icon-action-button";
import { blackboardKeyPickerType } from "../lib/blackboard-key-type";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import {
  collectEnumMembers,
  variableAssetPickerAllowedTypes,
  variableDefaultPropertyRows,
} from "../lib/graph-inspector";
import { unitPatchForType, valueUnitRow } from "../lib/value-unit-row";
import {
  collectGraphTypeAssets,
  typeAssetPickerEntries,
  typeSchemasFromGraphAssets,
} from "../lib/logic-graph-document";

function asBoard(payload: Record<string, unknown>): BlackboardDocument {
  return parseBlackboardDocument(payload) ?? createDefaultBlackboard();
}

/** The keys with a deep copy of key `index` right after it, under the next free copy name. */
function duplicateBlackboardKey(keys: readonly BlackboardKey[], index: number): BlackboardKey[] | null {
  const original = keys[index];
  if (!original) return null;
  const next = [...keys];
  next.splice(index + 1, 0, { ...structuredClone(original), name: nextCopyName(original.name, keys.map((key) => key.name)) });
  return next;
}

/** Behaviour Tree nodes read keys by exact name, so a name must be non-empty and unique. */
function keyNameError(keys: readonly BlackboardKey[], index: number, name: string): string | null {
  return memberNameError(name, keys.filter((_, at) => at !== index).map((key) => key.name), { noun: "key" });
}

/** Open Structure, Enum and Data Definition tabs override their saved types. */
const TYPE_KINDS = ["structure", "enum", "data-definition"] as const;

const keyRowId = (index: number) => `key:${index}`;
const keyIndexFromRow = (id: string) => {
  const index = Number(id.slice("key:".length));
  return id.startsWith("key:") && Number.isInteger(index) ? index : null;
};

function useBlackboardDocument() {
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  return {
    payload,
    path: doc?.ref.path,
    commit: (next: Record<string, unknown>, mergeKey?: string) =>
      void applyAssetDocumentChange(documentId, next, mergeKey),
  };
}

export function BlackboardKeysPanel(_props: IDockviewPanelProps) {
  void _props;
  const { payload, path, commit } = useBlackboardDocument();
  const { selected, select } = useBlackboardEditing();
  return <BlackboardKeys payload={payload} documentPath={path} onChange={commit} selected={selected} onSelect={select} />;
}

export function BlackboardInspectorPanel(_props: IDockviewPanelProps) {
  void _props;
  const { payload, commit } = useBlackboardDocument();
  const { selected, select } = useBlackboardEditing();
  return <BlackboardInspector payload={payload} onChange={commit} selected={selected} onSelect={select} />;
}

type BlackboardEditorProps = {
  payload: Record<string, unknown>;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
  selected: number | null;
  onSelect: (index: number | null) => void;
};

const commitBoard = (onChange: BlackboardEditorProps["onChange"]) => (next: BlackboardDocument, mergeKey?: string) => {
  const record = next as unknown as Record<string, unknown>;
  if (mergeKey) onChange(record, mergeKey);
  else onChange(record);
};

/**
 * The keys as rows: type colour, name (double-tap or F2 renames) and a compact type picker.
 * With `documentPath`, Delete Key first checks the Behaviour Trees that use the key.
 */
export function BlackboardKeys({ payload, documentPath, onChange, selected, onSelect }: BlackboardEditorProps & { documentPath?: string }) {
  const doc = useMemo(() => asBoard(payload), [payload]);
  const commit = commitBoard(onChange);
  // The type buttons fill the rows, so a row is as tall as a touch control.
  const rowHeight = useListRowHeight();
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const { assetRegistry, registryEpoch } = useRegistryState();
  const openDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const typeSchemas = useMemo(() => {
    void registryEpoch;
    return typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets: assetRegistry?.list() ?? [], openDocuments }));
  }, [assetRegistry, openDocuments, registryEpoch]);
  const current = selected !== null && selected < doc.keys.length ? selected : null;
  const deleteCheck = useDeleteWithReferenceCheck();
  const blackboardGuid = documentPath ? assetRegistry?.getByPath?.(documentPath)?.header.guid : undefined;
  const setType = (index: number, selectedType: string) => {
    const entry = doc.keys[index];
    if (!entry) return;
    const typeId = selectedType === "tagContainer" ? "struct" : selectedType;
    const previousClass = typeClassIdFromPinType(entry.type);
    const nextTypeClassId = selectedType === "tagContainer"
      ? "engine:TagContainer" : keepsTypeClassId(typeId) ? previousClass : undefined;
    commit({
      ...doc,
      keys: doc.keys.map((row, at) => at === index
        ? { ...row, type: pinTypeForMember(typeId, nextTypeClassId), defaultValue: defaultValueForMember(typeId, nextTypeClassId, typeSchemas), ...unitPatchForType(typeId) }
        : row),
    });
  };
  return (
    <PanelFrame
      data-testid="blackboard-keys-panel"
      toolbar={
        <>
          <IconActionButton
            edits
            label="Add Key"
            data-testid="blackboard-add-key"
            onClick={() => {
              const next: BlackboardKey = { name: nextCopyName("key", doc.keys.map((key) => key.name)), type: pinTypeForMember("bool"), defaultValue: false };
              commit({ ...doc, keys: [...doc.keys, next] });
              onSelect(doc.keys.length);
              setRenamingId(keyRowId(doc.keys.length));
            }}
          >
            <PlusIcon />
          </IconActionButton>
          <IconActionButton
            edits
            label="Duplicate Key"
            disabled={current === null}
            data-testid="blackboard-duplicate-key"
            onClick={() => {
              const keys = current === null ? null : duplicateBlackboardKey(doc.keys, current);
              if (current === null || !keys) return;
              commit({ ...doc, keys });
              onSelect(current + 1);
            }}
          >
            <CopyPlusIcon />
          </IconActionButton>
          <IconActionButton
            edits
            label="Delete Key"
            disabled={current === null}
            data-testid="blackboard-delete-key"
            onClick={() => {
              const key = current === null ? undefined : doc.keys[current];
              if (current === null || !key) return;
              // Behaviour Trees name keys in their node, decorator and service fields.
              deleteCheck.requestDelete({
                owner: documentPath && blackboardGuid ? { path: documentPath, content: payload } : null,
                targets: blackboardGuid ? [{ kind: "blackboardKey", blackboardGuid, keyName: key.name }] : [],
                label: key.name,
                perform: (content) => {
                  const board = asBoard((content ?? payload) as Record<string, unknown>);
                  const index = board.keys.findIndex((entry) => entry.name === key.name);
                  if (index < 0) return;
                  commit({ ...board, keys: board.keys.filter((_, at) => at !== index) });
                  onSelect(board.keys.length > 1 ? Math.max(0, index - 1) : null);
                },
              });
            }}
          >
            <Trash2Icon />
          </IconActionButton>
        </>
      }
    >
      <TreeView
        nodes={doc.keys.map((entry, index) => ({
          id: keyRowId(index),
          label: entry.name,
          depth: 0,
          hasChildren: false,
          expanded: false,
          renamable: true,
          draggable: false,
          // The picker carries the type's color, so the name has no second mark.
          trailing: (
            <PinTypePicker
              compact
              labels={{ struct: "Structure / Data Definition" }}
              value={blackboardKeyPickerType(entry)}
              onChange={(type) => setType(index, type)}
              aria-label={`${entry.name} Type`}
              data-testid={`blackboard-key-type-${index}`}
            />
          ),
        }))}
        selectedId={current === null ? null : keyRowId(current)}
        onSelect={(id) => onSelect(keyIndexFromRow(id))}
        renamingId={renamingId}
        onRenameRequest={setRenamingId}
        validateRename={(id, name) => {
          const index = keyIndexFromRow(id);
          return index === null ? null : keyNameError(doc.keys, index, name);
        }}
        onRenameDone={(id, name) => {
          setRenamingId(null);
          const index = keyIndexFromRow(id);
          if (name === null || index === null || keyNameError(doc.keys, index, name)) return;
          commit({ ...doc, keys: doc.keys.map((entry, at) => (at === index ? { ...entry, name: name.trim() } : entry)) });
        }}
        emptyLabel="No Keys"
        rowHeight={rowHeight}
        aria-label="Blackboard Keys"
        data-testid="blackboard-keys-tree"
      />
      {deleteCheck.dialog}
    </PanelFrame>
  );
}

/** The selected key's name, type, record or enum type and default value. */
export function BlackboardInspector({ payload, onChange, selected }: BlackboardEditorProps) {
  const { assetRegistry, registryEpoch } = useRegistryState();
  const openDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const doc = useMemo(() => asBoard(payload), [payload]);
  const [typeAssetPickerOpen, setTypeAssetPickerOpen] = useState(false);
  /** The default row that asked for an asset, so a Structure field pick writes only that field. */
  const [defaultAssetPick, setDefaultAssetPick] = useState<{ rowId: string; assetType: string } | null>(null);
  const registryAssets = useMemo(() => {
    void registryEpoch;
    return assetRegistry?.list() ?? [];
  }, [assetRegistry, registryEpoch]);
  const typeCatalog = useMemo(
    () => collectGraphTypeAssets({ assets: registryAssets, openDocuments }),
    [openDocuments, registryAssets],
  );
  const dataEntryPaths = useDataEntryPaths();
  const typeSchemas = useMemo(() => typeSchemasFromGraphAssets(typeCatalog, dataEntryPaths), [typeCatalog, dataEntryPaths]);
  const typeAssets = useMemo(() => typeAssetPickerEntries(typeCatalog), [typeCatalog]);
  const pickerAssets = useMemo(
    () =>
      registryAssets.map((asset) => ({
        guid: asset.header.guid,
        name: asset.header.name,
        type: asset.header.type,
        path: asset.path,
      })),
    [registryAssets],
  );
  const assetEntries = useMemo(
    () => pickerAssets.map((entry) => ({ id: entry.guid, name: entry.name, type: entry.type })),
    [pickerAssets],
  );
  const enumMembers = useMemo(
    () => collectEnumMembers(openDocuments, registryAssets),
    [openDocuments, registryAssets],
  );
  const commit = commitBoard(onChange);
  const index = selected !== null && selected < doc.keys.length ? selected : null;
  const key = index === null ? undefined : doc.keys[index];
  const pickerTypeId = key ? typeIdFromPinType(key.type) : "bool";
  const typeClassId = key ? typeClassIdFromPinType(key.type) : undefined;
  const isStruct = pickerTypeId === "struct";
  const isEnum = pickerTypeId === "enum";
  const typeAsset = typeAssets.find((entry) => entry.guid === typeClassId);
  const [nameError, setNameError] = useState<string | null>(null);
  // A refused name belongs to the key it was typed for.
  useEffect(() => setNameError(null), [index]);
  const patchKey = (patch: Partial<BlackboardKey>, mergeKey?: string) =>
    commit({ ...doc, keys: doc.keys.map((entry, at) => (at === index ? { ...entry, ...patch } : entry)) }, mergeKey);

  if (!key || index === null) {
    return (
      <PanelFrame data-testid="blackboard-inspector-panel">
        <p className="p-3 text-xs text-muted-foreground">Select a key to edit its type and default value.</p>
      </PanelFrame>
    );
  }

  const keyRows: PropertyRow[] = [
    {
      id: "name",
      kind: "text",
      label: "Name",
      value: key.name,
      // Nodes look keys up by name: the name applies when the edit ends, and only if it is free.
      onChange: () => setNameError(null),
      onCommit: (name) => {
        const refused = keyNameError(doc.keys, index, name);
        setNameError(refused);
        if (!refused && name.trim() !== key.name) patchKey({ name: name.trim() });
      },
      ...(nameError ? { error: nameError } : {}),
    },
  ];
  if (isStruct && typeClassId !== "engine:TagContainer" || isEnum) {
    keyRows.push({
      id: "type-asset",
      kind: "asset",
      label: isEnum ? "Enum Type" : "Record Type",
      value: typeClassId ?? null,
      placeholder: "Pick Type",
      onPick: () => setTypeAssetPickerOpen(true),
      onChange: (guid) => patchKey({
        type: pinTypeForMember(pickerTypeId, guid ?? undefined),
        defaultValue: defaultValueForMember(pickerTypeId, guid ?? undefined, typeSchemas),
      }),
      ...assetRowIdentity(
        typeAsset
          ? { name: typeAsset.name, type: typeAsset.type }
          : typeClassId
            ? { name: typeClassId, type: isEnum ? "Enum" : "Record" }
            : undefined,
      ),
      testId: "blackboard-key-type-asset",
    });
  }
  const defaultRows = variableDefaultPropertyRows(
    pickerTypeId,
    key.defaultValue,
    // Default editors scrub numbers, vectors and colors continuously.
    (value) => patchKey({ defaultValue: value }, `blackboard:key:${index}:defaultValue`),
    {
      typeClassId,
      schemas: typeSchemas,
      enumMembers,
      assetEntries,
      onPickAsset: (rowId, assetType) => setDefaultAssetPick({ rowId, assetType }),
      unit: key.unit,
    },
  );
  const unitRow = valueUnitRow("unit", pickerTypeId, key.unit, (unit) => patchKey({ unit }));
  if (unitRow) keyRows.push(unitRow);

  return (
    <PanelFrame data-testid="blackboard-inspector-panel">
      <div className="flex flex-col" data-testid="blackboard-details">
        <PropertySectionTitle>Key</PropertySectionTitle>
        <PropertyGrid rows={keyRows.slice(0, 1)} />
        <div className="flex items-center justify-between gap-2 px-2 py-1">
          <span className="text-sm leading-snug text-foreground/75">Type</span>
          <PinTypePicker
            labels={{ struct: "Structure / Data Definition" }}
            value={blackboardKeyPickerType(key)}
            onChange={(selectedType) => {
              const typeId = selectedType === "tagContainer" ? "struct" : selectedType;
              const nextTypeClassId = selectedType === "tagContainer"
                ? "engine:TagContainer" : keepsTypeClassId(typeId) ? typeClassId : undefined;
              patchKey({
                type: pinTypeForMember(typeId, nextTypeClassId),
                defaultValue: defaultValueForMember(typeId, nextTypeClassId, typeSchemas),
                ...unitPatchForType(typeId),
              });
            }}
            data-testid="blackboard-key-type"
          />
        </div>
        {keyRows.length > 1 ? <PropertyGrid rows={keyRows.slice(1)} /> : null}
        {defaultRows.length > 0 ? (
          <>
            <PropertySectionTitle>Default Value</PropertySectionTitle>
            <PropertyGrid rows={defaultRows} />
          </>
        ) : null}
      </div>
      <AssetPicker
        open={typeAssetPickerOpen}
        onOpenChange={setTypeAssetPickerOpen}
        assets={typeAssets}
        allowedTypes={isEnum ? ["Enum"] : ["Structure", "DataDefinition"]}
        allowNone
        title={isEnum ? "Pick Enum Type" : "Pick Record Type"}
        onPick={(guid) => {
          patchKey({
            type: pinTypeForMember(pickerTypeId, guid ?? undefined),
            defaultValue: defaultValueForMember(pickerTypeId, guid ?? undefined, typeSchemas),
          });
          setTypeAssetPickerOpen(false);
        }}
        data-testid="blackboard-key-type-asset-picker"
      />
      <AssetPicker
        open={defaultAssetPick !== null}
        onOpenChange={(open) => {
          if (!open) setDefaultAssetPick(null);
        }}
        assets={pickerAssets}
        allowedTypes={variableAssetPickerAllowedTypes(defaultAssetPick?.assetType)}
        allowNone
        title="Pick Asset"
        onPick={(guid) => {
          const row = defaultRows.find((entry) => entry.id === defaultAssetPick?.rowId);
          if (row?.kind === "asset") row.onChange(guid ?? "");
          setDefaultAssetPick(null);
        }}
        data-testid="blackboard-key-default-asset-picker"
      />
    </PanelFrame>
  );
}
