import { useDataEntryPaths } from "../context/data-tree-catalog-context";
import { EditButton } from "../components/edit-button";
import { useEffect, useMemo, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { carriesLoadingPolicy } from "@haptic/core";
import {
  AssetLoadingField,
  AssetPicker,
  AssetPickerControl,
  ClassPicker,
  PanelFrame,
  PinTypePicker,
  PropertyGrid,
  PropertySectionTitle,
  VariableTypeFields,
  selectedPickerIdentity,
  typeAssetRowIdentity,
  type PropertyRow,
} from "@haptic/editor-kit";
import { defaultValueForMember, keepsTypeClassId } from "@haptic/scripting";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useTypeAssetEditing } from "../context/type-asset-editing-context";
import { DataValueEditor } from "../components/data-value-editor";
import { useDataCatalog } from "../lib/use-data-catalog";
import { subclassClassEntries } from "../lib/component-property-rows";
import { enumMemberNameError, patchEnumMember, patchStructureField, structureFieldNameError } from "../lib/asset-settings";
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
import {
  asEnumAsset,
  asStructureAsset,
  parseMemberIndex,
} from "../lib/type-asset-payload";

/** Open Structure, Enum and Data Definition tabs override their saved types. */
const TYPE_KINDS = ["structure", "enum", "data-definition"] as const;

export function TypeDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const typeDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const { selectedMemberId } = useTypeAssetEditing();
  const [typeAssetPickerOpen, setTypeAssetPickerOpen] = useState(false);
  /** The Default row the asset picker fills: the whole value or one Structure field. */
  const [defaultAssetPick, setDefaultAssetPick] = useState<{ rowId: string; assetType: string } | null>(null);
  /** The same for a Class row: the base Class it accepts filters the picker. */
  const [defaultClassPick, setDefaultClassPick] = useState<{ rowId: string; base: string } | null>(null);
  const dataCatalog = useDataCatalog();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  const kind = doc?.ref.kind;
  const selectedIndex = parseMemberIndex(selectedMemberId);
  const typeCatalog = useMemo(() => {
    void registryEpoch;
    return collectGraphTypeAssets({ assets: assetRegistry?.list() ?? [], openDocuments: typeDocuments });
  }, [assetRegistry, registryEpoch, typeDocuments]);
  const dataEntryPaths = useDataEntryPaths();
  const typeSchemas = typeSchemasFromGraphAssets(typeCatalog, dataEntryPaths);
  const typeAssets = typeAssetPickerEntries(typeCatalog);
  const pickerAssets = (assetRegistry?.list() ?? []).map((asset) => ({
    guid: asset.header.guid,
    name: asset.header.name,
    type: asset.header.type,
    path: asset.path,
  }));
  const enumMembers = useMemo(() => {
    void registryEpoch;
    return collectEnumMembers(typeDocuments, assetRegistry?.list() ?? []);
  }, [assetRegistry, registryEpoch, typeDocuments]);

  /** `mergeKey` groups one scrub's edits into one undo entry. */
  /** Why the Name typed for the selected member was refused; it belongs to that member only. */
  const [nameError, setNameError] = useState<string | null>(null);
  useEffect(() => setNameError(null), [selectedIndex, kind]);
  const commit = (next: Record<string, unknown>, mergeKey?: string) => {
    void (mergeKey
      ? applyAssetDocumentChange(documentId, next, mergeKey)
      : applyAssetDocumentChange(documentId, next));
  };

  if (kind === "enum") {
    const asset = asEnumAsset(payload);
    const member =
      selectedIndex !== null ? asset.members[selectedIndex] : undefined;
    if (!member || selectedIndex === null) {
      return (
        <PanelFrame data-testid="enum-details-panel">
          <p className="p-3 text-sm text-muted-foreground">
            Select a member to edit details.
          </p>
        </PanelFrame>
      );
    }
    const rows: PropertyRow[] = [
      {
        id: "name",
        kind: "text",
        label: "Name",
        value: member.name,
        // The name applies when the edit ends, only if it is free. Stored values hold the member's id, so a rename
        // changes nothing else.
        onChange: () => setNameError(null),
        onCommit: (value) => {
          const refused = enumMemberNameError(asset, selectedIndex, value);
          setNameError(refused);
          const name = value.trim();
          if (refused || name === member.name) return;
          commit(patchEnumMember(asset, selectedIndex, { name }));
        },
        ...(nameError ? { error: nameError } : {}),
      },
      {
        id: "value",
        kind: "number",
        label: "Value",
        value: member.value,
        onChange: (value) =>
          commit(
            patchEnumMember(asset, selectedIndex, { value }),
            `enum:member:${selectedIndex}:value`,
          ),
      },
    ];
    return (
      <PanelFrame data-testid="enum-details-panel">
        <div className="p-2">
          <PropertyGrid rows={rows} />
        </div>
      </PanelFrame>
    );
  }

  if (kind === "structure") {
    const asset = asStructureAsset(payload);
    const field =
      selectedIndex !== null ? asset.fields[selectedIndex] : undefined;
    if (!field || selectedIndex === null) {
      return (
        <PanelFrame data-testid="structure-details-panel">
          <p className="p-3 text-sm text-muted-foreground">
            Select a field to edit details.
          </p>
        </PanelFrame>
      );
    }
    const isStruct = field.typeId === "struct";
    const isEnum = field.typeId === "enum";
    const typeClassId = field.typeClassId?.trim() ?? "";
    const container = field.container === "array" || field.container === "map" ? field.container : "single";
    /** An Array or a Map starts empty; a single value takes its type's default. */
    const defaultFor = (typeId: string, classId: string | undefined, of: typeof container = container) =>
      of === "single" ? defaultValueForMember(typeId, classId, typeSchemas) : [];
    const typeAsset = typeAssets.find((entry) => entry.guid === typeClassId);
    const typeAssetIdentity = typeAssetRowIdentity(typeAsset, typeClassId, isEnum ? "Enum" : "Record");
    const defaultRows = variableDefaultPropertyRows(
      field.typeId,
      field.defaultValue,
      (value) =>
        commit(
          patchStructureField(asset, selectedIndex, { defaultValue: value }),
          // Default editors scrub numbers, vectors and colors continuously.
          `structure:field:${selectedIndex}:defaultValue`,
        ),
      {
        typeClassId: field.typeClassId,
        schemas: typeSchemas,
        enumMembers,
        assetEntries: pickerAssets.map((entry) => ({
          id: entry.guid,
          name: entry.name,
          type: entry.type,
        })),
        onPickAsset: (rowId, assetType) => setDefaultAssetPick({ rowId, assetType }),
        classEntries: dataCatalog.classEntries,
        onPickClass: (rowId, base) => setDefaultClassPick({ rowId, base }),
        unit: field.unit,
        container,
      },
    );
    const unitRow = valueUnitRow("structure-field-unit", field.typeId, field.unit, (unit) =>
      commit(patchStructureField(asset, selectedIndex, { unit })),
    );
    return (
      <PanelFrame data-testid="structure-details-panel">
        <div className="flex flex-col gap-3 p-2">
          <PropertyGrid
            rows={[
              {
                id: "name",
                kind: "text",
                label: "Name",
                value: field.name,
                // Field names are value keys and pins: the name applies when the edit ends, if it is free.
                onChange: () => setNameError(null),
                onCommit: (value) => {
                  const refused = structureFieldNameError(asset, selectedIndex, value);
                  setNameError(refused);
                  if (!refused && value.trim() !== field.name) commit(patchStructureField(asset, selectedIndex, { name: value.trim() }));
                },
                ...(nameError ? { error: nameError } : {}),
              },
            ]}
          />
          <div className="flex flex-col gap-1">
            <div className="text-sm font-medium">Type</div>
            <PinTypePicker
              labels={{ struct: "Structure / Data Definition" }}
              value={isStruct && typeClassId === "engine:TagContainer" ? "tagContainer" : field.typeId}
              onChange={(selectedType) => {
                const typeId = selectedType === "tagContainer" ? "struct" : selectedType;
                const keep = keepsTypeClassId(typeId);
                const nextTypeClassId = selectedType === "tagContainer"
                  ? "engine:TagContainer" : keep ? field.typeClassId : undefined;
                commit(
                  patchStructureField(asset, selectedIndex, {
                    typeId,
                    typeClassId: nextTypeClassId,
                    defaultValue: defaultFor(typeId, nextTypeClassId),
                    // Loading only applies to asset and Class references.
                    ...(carriesLoadingPolicy({ ...field, typeId }) ? {} : { loading: undefined }),
                    ...unitPatchForType(typeId),
                  }),
                );
              }}
              data-testid="structure-field-type"
            />
          </div>
          {isStruct || isEnum ? (
            <div className="flex flex-col gap-1">
              <div className="text-sm font-medium">
                {isEnum ? "Enum Type" : "Record Type"}
              </div>
              <AssetPickerControl value={typeClassId}>
                <EditButton
                  type="button"
                  variant="outline"
                  className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
                  aria-label={isEnum ? "Enum Type" : "Record Type"}
                  data-testid="structure-field-type-asset"
                  onClick={() => setTypeAssetPickerOpen(true)}
                >
                  {selectedPickerIdentity(
                    typeAssetIdentity,
                    "Pick Type",
                  )}
                </EditButton>
              </AssetPickerControl>
            </div>
          ) : null}
          <VariableTypeFields
            showType={false}
            value={{ typeId: field.typeId, typeClassId: field.typeClassId, container, keyTypeId: field.keyTypeId, keyTypeClassId: field.keyTypeClassId }}
            onChange={(next) => {
              const isMap = next.container === "map";
              const patch = {
                container: next.container === "single" ? undefined : next.container,
                keyTypeId: isMap ? next.keyTypeId ?? "string" : undefined,
                keyTypeClassId: isMap ? next.keyTypeClassId : undefined,
              };
              commit(
                patchStructureField(asset, selectedIndex, {
                  ...patch,
                  // Stored items and entries fit one container and one key type only.
                  defaultValue: defaultFor(field.typeId, field.typeClassId, next.container),
                  ...(carriesLoadingPolicy({ ...field, ...patch }) ? {} : { loading: undefined }),
                }),
              );
            }}
            classEntries={dataCatalog.classEntries}
            typeAssets={typeAssets}
            data-testid="structure-field-container"
          />
          {carriesLoadingPolicy(field) ? (
            <AssetLoadingField
              value={field.loading}
              onChange={(policy) =>
                commit(
                  patchStructureField(asset, selectedIndex, {
                    loading: policy === "soft" ? "soft" : undefined,
                  }),
                )
              }
              data-testid="structure-field-loading"
            />
          ) : null}
          {unitRow ? <PropertyGrid rows={[unitRow]} /> : null}
          {defaultRows.length > 0 ? <PropertyGrid rows={defaultRows} /> : null}
          {container === "single" ? null : (
            <div>
              <PropertySectionTitle>Default</PropertySectionTitle>
              <DataValueEditor
                field={field}
                value={field.defaultValue ?? []}
                defaultValue={[]}
                onChange={(value) =>
                  commit(
                    patchStructureField(asset, selectedIndex, { defaultValue: value }),
                    `structure:field:${selectedIndex}:defaultValue`,
                  )
                }
                label="Default Value"
                path={field.name}
                disabled={false}
                catalog={dataCatalog}
                issues={[]}
              />
            </div>
          )}
          <AssetPicker
            open={typeAssetPickerOpen}
            onOpenChange={setTypeAssetPickerOpen}
            assets={typeAssets}
            allowedTypes={isEnum ? ["Enum"] : ["Structure", "DataDefinition"]}
            allowNone
            title={isEnum ? "Pick Enum Type" : "Pick Record Type"}
            onPick={(guid) => {
              commit(
                patchStructureField(asset, selectedIndex, {
                  typeClassId: guid ?? undefined,
                  defaultValue: defaultFor(field.typeId, guid ?? undefined),
                }),
              );
              setTypeAssetPickerOpen(false);
            }}
            data-testid="structure-field-type-asset-picker"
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
              // The picked row writes its own value, so a Structure field keeps
              // the rest of the Structure default.
              const row = defaultRows.find((entry) => entry.id === defaultAssetPick?.rowId);
              if (row?.kind === "asset") row.onChange(guid ?? "");
              setDefaultAssetPick(null);
            }}
            data-testid="structure-field-default-asset-picker"
          />
          <ClassPicker
            open={defaultClassPick !== null}
            onOpenChange={(open) => {
              if (!open) setDefaultClassPick(null);
            }}
            classes={subclassClassEntries(defaultClassPick?.base ?? "", dataCatalog.assets)}
            allowNone
            title="Pick Class"
            onPick={(classId) => {
              const row = defaultRows.find((entry) => entry.id === defaultClassPick?.rowId);
              if (row?.kind === "asset") row.onChange(classId ?? "");
              setDefaultClassPick(null);
            }}
            data-testid="structure-field-default-class-picker"
          />
        </div>
      </PanelFrame>
    );
  }

  return (
    <PanelFrame data-testid="type-details-panel">
      <p className="p-3 text-sm text-muted-foreground">Select a member.</p>
    </PanelFrame>
  );
}
