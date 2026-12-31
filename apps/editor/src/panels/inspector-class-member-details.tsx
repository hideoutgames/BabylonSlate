import { useState } from "react";
import type { EnumMemberChoices } from "../lib/graph-inspector";
import { EditButton } from "../components/edit-button";
import {
  carriesLoadingPolicy,
  normalizeClassMemberCategory,
  parseMapDefaultEntries,
  type GraphClassMember,
  type GraphClassMemberKind,
  type GraphClassMemberPin,
  type SerializedGraph,
} from "@haptic/core";
import {
  AssetLoadingField,
  AssetPicker,
  AssetPickerControl,
  CLASS_PIN_PICKER_TYPES,
  ClassPicker,
  DocumentationOwnerContext,
  EntryListEditor,
  PinListEditor,
  PropertyGrid,
  SearchDropdown,
  VariableTypeFields,
  assetRowIdentity,
  classRowIdentity,
  selectedPickerIdentity,
  typeAssetRowIdentity,
  type ClassPickerEntry,
  type DelegateSignatureEntry,
  type DocumentationGuide,
  type PinListRow,
  type VariableTypeFieldsValue,
  type PropertyRow,
  ValueButton,
} from "@haptic/editor-kit";
import { newColorValue } from "../lib/class-member-sections";
import { Field, FieldLabel } from "@haptic/ui/components/field";
import {
  variableAssetPickerAllowedTypes,
  variableDefaultPropertyRows,
} from "../lib/graph-inspector";
import { unitPatchForType, valueUnitRow } from "../lib/value-unit-row";
import { defaultValueForMember, keepsTypeClassId } from "@haptic/scripting";
import { patchClassMember } from "../lib/class-members";
import { nextMapKey, useMapKeyEdits } from "../lib/map-default-keys";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import type { typeSchemasFromGraphAssets } from "../lib/logic-graph-document";
import {
  asArrayDefaults,
  committedPinRowIds,
  constrainedTypeClassId,
  defaultValueForVariableType,
  memberPinRows,
  memberPinsFromRows,
  pinRowIdsFor,
  seedVariableEntry,
  variableContainerOf,
  type CommittedPinRowIds,
} from "./inspector-member-rows";
import { FunctionPinListEditors } from "./inspector-function-pins";
import { embeddedScriptEntry } from "../lib/embedded-script";
import { assetRefPickerItems, assetRefTypeLabel, offersAssetLoadingPolicy } from "../lib/asset-ref-picker-types";
import { useExtensionAssetTypes } from "../components/use-extension-asset-types";

/** The guide each member kind's settings rows open (Open Documentation); events have no details here. */
const MEMBER_GUIDES: Readonly<Record<GraphClassMemberKind, DocumentationGuide | null>> = {
  variable: "variable",
  function: "function",
  dispatcher: "eventDispatcher",
  interface: "scriptInterface",
  event: null,
};

/** Reset makes a Color as a new one is. */
const NEW_COLOR_TUPLE = Object.values(newColorValue()) as [number, number, number, number];

/** A selected Class member's settings in the Inspector. */
export function ClassMemberDetails(props: Parameters<typeof ClassMemberRows>[0]) {
  const guide = MEMBER_GUIDES[props.member.kind];
  return (
    <DocumentationOwnerContext.Provider value={guide ? GUIDE_OWNERS[guide] : null}>
      <ClassMemberRows {...props} />
    </DocumentationOwnerContext.Provider>
  );
}

function ClassMemberRows({
  graph,
  member,
  interfaceAssets,
  classEntries,
  typeAssets,
  pickerAssets,
  schemas,
  enumMembers,
  classId,
  spawnable = false,
  functionLibrary = false,
  delegateSignatures = [],
  onChange,
}: {
  graph: SerializedGraph;
  member: GraphClassMember;
  interfaceAssets: Array<{ guid: string; name: string; type: string }>;
  classEntries: ClassPickerEntry[];
  typeAssets: Array<{ guid: string; name: string; type: string }>;
  pickerAssets: Array<{
    guid: string;
    name: string;
    type: string;
    path?: string;
  }>;
  schemas: ReturnType<typeof typeSchemasFromGraphAssets>;
  enumMembers: EnumMemberChoices;
  /** This document's class id, so renames and signature edits reach only its own Calls. */
  classId?: string;
  /** Whether Spawn Actor or Create Object can make this Class, so its variables offer Expose on Spawn. */
  spawnable?: boolean;
  /** A Function Library's functions are called by the library's name: no child replaces one, so there is no Overridable. */
  functionLibrary?: boolean;
  /** Event Dispatchers a Delegate type can take its signature from. */
  delegateSignatures?: readonly DelegateSignatureEntry[];
  onChange: (next: SerializedGraph) => void;
}) {
  const [interfacePickerOpen, setInterfacePickerOpen] = useState(false);
  const [classPickerOpen, setClassPickerOpen] = useState(false);
  const [typeAssetPickerOpen, setTypeAssetPickerOpen] = useState(false);
  /** The Default row a picker fills: the whole value or one Structure field, of an Array item or Map entry with `entry`. */
  const [defaultPick, setDefaultPick] = useState<{
    entry?: { index: number; field: "value" | "key" };
    rowId: string;
    kind: "asset" | "class";
    /** The asset type or base class picked from. */
    type: string;
  } | null>(null);
  const mapEntries = member.container === "map" ? parseMapDefaultEntries(member.defaultValue) : [];
  const mapKeys = useMapKeyEdits(mapEntries);
  const [pinRowIds, setPinRowIds] = useState<CommittedPinRowIds | null>(null);
  const extensionAssetTypes = useExtensionAssetTypes();
  const commit = (patch: Partial<GraphClassMember>) => {
    onChange(patchClassMember(graph, member.id, patch, classId));
  };
  const categoryRow = {
    id: "category",
    kind: "text" as const,
    label: "Category",
    value: member.category ?? "",
    onChange: () => {},
    onCommit: (category: string) => {
      if ((normalizeClassMemberCategory(category) ?? "") === (member.category ?? "")) return;
      commit({ category });
    },
  };

  if (member.kind === "variable") {
    const typeId = member.typeId ?? "float";
    const container = variableContainerOf(member);
    const isObject = typeId === "object";
    const isClass = typeId === "class";
    const isStruct = typeId === "struct";
    const isEnum = typeId === "enum";
    const isAsset = typeId === "asset";
    const typeClassId =
      member.typeClassId?.trim() ||
      (isObject || isClass ? "Object" : "");
    const typeAsset = typeAssets.find((asset) => asset.guid === typeClassId);
    const typeAssetIdentity = typeAssetRowIdentity(typeAsset, typeClassId, isEnum ? "Enum" : "Record");
    const assetEntries = pickerAssets.map((asset) => ({
      id: asset.guid,
      name: asset.name,
      type: asset.type,
      path: asset.path,
    }));
    const commitTypeFields = (next: VariableTypeFieldsValue) => {
      const nextContainer =
        next.container === "array" || next.container === "map"
          ? next.container
          : "single";
      const keepParam = keepsTypeClassId(next.typeId);
      const nextClassId = keepParam
        ? constrainedTypeClassId(next.typeId, next.typeClassId)
        : undefined;
      const typeChanged = next.typeId !== typeId;
      const containerChanged = nextContainer !== container;
      const keyChanged =
        (next.keyTypeId ?? "string") !== (member.keyTypeId ?? "string") ||
        (next.keyTypeClassId ?? "") !== (member.keyTypeClassId ?? "");
      const classChanged = (nextClassId ?? "") !== (typeClassId || "");
      const patch: Partial<GraphClassMember> = {
        typeId: next.typeId,
        container: nextContainer === "single" ? undefined : nextContainer,
        keyTypeId:
          nextContainer === "map" ? (next.keyTypeId ?? "string") : undefined,
        keyTypeClassId:
          nextContainer === "map" ? next.keyTypeClassId : undefined,
        typeClassId: nextClassId,
        signature: undefined,
      };
      if (next.typeId === "delegate") {
        // The signature's source dispatcher and a copy of its inputs.
        patch.typeClassId = next.typeClassId;
        patch.signature = (next.signature ?? []).map((input) => ({ ...input }));
      }
      // Loading only applies to asset and Class references, never to an extension asset type's.
      if (member.loading && (!carriesLoadingPolicy(patch) || !offersAssetLoadingPolicy(patch))) patch.loading = undefined;
      if (member.unit) Object.assign(patch, unitPatchForType(next.typeId));
      if (
        typeChanged ||
        containerChanged ||
        (classChanged && (next.typeId === "struct" || next.typeId === "enum")) ||
        (nextContainer !== "single" && (keyChanged || classChanged))
      ) {
        patch.defaultValue = defaultValueForVariableType(
          {
            typeId: next.typeId,
            typeClassId: nextClassId,
            container: nextContainer,
          },
          schemas,
        );
      }
      commit(patch);
    };
    // A delegate has no literal default; it is unbound until set.
    const singleDefaultRows = typeId === "delegate" ? [] : variableDefaultPropertyRows(
      typeId,
      member.defaultValue,
      (value) => commit({ defaultValue: value }),
      {
        typeClassId: member.typeClassId,
        schemas,
        enumMembers,
        container,
        assetEntries,
        onPickAsset: (rowId, type) => setDefaultPick({ rowId, kind: "asset", type }),
        classEntries,
        onPickClass: (rowId, type) => setDefaultPick({ rowId, kind: "class", type }),
        unit: member.unit,
      },
    ).map((row): PropertyRow => typeId === "color" && row.kind === "color4" ? { ...row, defaultValue: NEW_COLOR_TUPLE } : row);
    const entryRows = (field: "value" | "key", index: number, value: unknown, onChange: (value: unknown) => void) => {
      const key = field === "key", list = container === "array";
      const pick = (kind: "asset" | "class") => (rowId: string, type: string) => setDefaultPick({ entry: { index, field }, rowId, kind, type });
      return variableDefaultPropertyRows(key ? member.keyTypeId ?? "string" : typeId, value, onChange, {
        typeClassId: key ? member.keyTypeClassId : member.typeClassId,
        schemas,
        enumMembers,
        assetEntries,
        onPickAsset: pick("asset"),
        classEntries,
        onPickClass: pick("class"),
        label: list ? `Item ${index + 1}` : key ? "Key" : "Value",
        pinId: `${list ? "item" : field}-${index}`,
        unit: key ? undefined : member.unit,
      });
    };
    /** The picked row writes its own value, so a Structure field keeps the rest of the Structure. */
    const writePick = (picked: string) => {
      setDefaultPick(null);
      if (!defaultPick) return;
      let rows = singleDefaultRows;
      if (defaultPick.entry) {
        const { index, field } = defaultPick.entry;
        const entries: unknown[] = container === "array" ? asArrayDefaults(member.defaultValue) : parseMapDefaultEntries(member.defaultValue);
        if (!(index in entries)) return;
        const entry = entries[index] as { key: unknown; value: unknown };
        const write = (value: unknown) => {
          entries[index] = container === "array" ? value : { ...entry, [field]: value };
          commit({ defaultValue: entries });
        };
        rows = entryRows(field, index, container === "array" ? entry : entry[field], field === "key" ? mapKeys.change(index, write) : write);
      }
      const row = rows.find((candidate) => candidate.id === defaultPick.rowId);
      if (row?.kind === "asset") row.onChange(picked);
    };
    const classesOf = (base: string) => classEntries.filter((entry) => !base || entry.id === base || entry.ancestry?.includes(base));
    const unitRow = valueUnitRow("unit", typeId, member.unit, (unit) => commit({ unit }));
    return (
      <div
        className="flex flex-col gap-3 p-3"
        data-testid="inspector-member-variable"
      >
        <div className="text-sm font-medium">{member.name}</div>
        <PropertyGrid
          rows={[
            {
              id: "name",
              kind: "text",
              label: "Name",
              value: member.name,
              onChange: (name) => commit({ name }),
            },
            categoryRow,
            // A function's local variable is never set from outside, nor a variable of a Class no spawn or create node makes.
            ...(member.functionId || !spawnable
              ? []
              : [
                  {
                    id: "exposeOnSpawn",
                    kind: "boolean" as const,
                    label: "Expose on Spawn",
                    description: "Spawn Actor and Create Object show an input for it when this Class is picked.",
                    value: member.exposeOnSpawn === true,
                    onChange: (exposeOnSpawn: boolean) =>
                      commit({ exposeOnSpawn: exposeOnSpawn ? true : undefined }),
                  },
                ]),
          ]}
        />
        <VariableTypeFields
          value={{
            typeId,
            typeClassId: member.typeClassId,
            container,
            keyTypeId: member.keyTypeId,
            keyTypeClassId: member.keyTypeClassId,
            signature: member.signature,
          }}
          onChange={commitTypeFields}
          classEntries={classEntries}
          typeAssets={typeAssets}
          types={CLASS_PIN_PICKER_TYPES}
          delegateSignatures={delegateSignatures}
        />
        {isObject || isClass ? (
          <Field>
            <FieldLabel>Class Type</FieldLabel>
            <ValueButton
              type="button"
              variant="outline"
              className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
              aria-label="Class Type"
              data-testid="inspector-member-class-type"
              onClick={() => setClassPickerOpen(true)}
            >
              {selectedPickerIdentity(
                classRowIdentity(
                  classEntries.find((entry) => entry.id === typeClassId) ?? embeddedScriptEntry(typeClassId, pickerAssets),
                  typeClassId,
                ),
              )}
            </ValueButton>
          </Field>
        ) : isStruct || isEnum ? (
          <Field>
            <FieldLabel>{isEnum ? "Enum Type" : "Record Type"}</FieldLabel>
            <AssetPickerControl value={typeClassId}>
              <EditButton
                type="button"
                variant="outline"
                className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
                aria-label={isEnum ? "Enum Type" : "Record Type"}
                data-testid="inspector-member-type-asset"
                onClick={() => setTypeAssetPickerOpen(true)}
              >
                {selectedPickerIdentity(
                  typeAssetIdentity,
                  "Pick Type",
                )}
              </EditButton>
            </AssetPickerControl>
          </Field>
        ) : isAsset ? (
          <Field>
            <FieldLabel>Asset Type</FieldLabel>
            <SearchDropdown
              title="Asset Type"
              items={assetRefPickerItems(extensionAssetTypes)}
              onSelect={(id) => {
                const allowed = new Set(variableAssetPickerAllowedTypes(id));
                const guid =
                  typeof member.defaultValue === "string"
                    ? member.defaultValue.trim()
                    : "";
                const listed = guid
                  ? pickerAssets.find((asset) => asset.guid === guid)
                  : undefined;
                const keep =
                  container !== "single"
                    ? []
                    : listed && allowed.has(listed.type)
                      ? member.defaultValue
                      : "";
                // An extension asset ships inside its library, so it is never loaded Hard.
                commit({
                  typeClassId: id, defaultValue: keep,
                  ...(member.loading && !offersAssetLoadingPolicy({ ...member, typeClassId: id }) ? { loading: undefined } : {}),
                });
              }}
              data-testid="inspector-member-asset-type-picker"
            >
              <ValueButton
                type="button"
                variant="outline"
                className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
                aria-label="Asset Type"
                data-testid="inspector-member-asset-type"
              >
                {selectedPickerIdentity(
                  typeClassId
                    ? { displayLabel: assetRefTypeLabel(typeClassId, extensionAssetTypes), displayType: "Asset" }
                    : { displayLabel: undefined },
                  "Pick Type",
                )}
              </ValueButton>
            </SearchDropdown>
          </Field>
        ) : null}
        {!member.functionId &&
        carriesLoadingPolicy({ typeId, container, keyTypeId: member.keyTypeId }) &&
        offersAssetLoadingPolicy({ ...member, typeId, container }) ? (
          <AssetLoadingField
            value={member.loading}
            onChange={(policy) =>
              commit({ loading: policy === "soft" ? "soft" : undefined })
            }
            data-testid="inspector-member-loading"
          />
        ) : null}
        {unitRow ? <PropertyGrid rows={[unitRow]} /> : null}
        {singleDefaultRows.length > 0 ? (
          <PropertyGrid rows={singleDefaultRows} />
        ) : null}
        {container === "array" ? (
          <EntryListEditor
            items={asArrayDefaults(member.defaultValue)}
            onChange={(defaultValue) => commit({ defaultValue })}
            onCreate={() =>
              seedVariableEntry(typeId, member.typeClassId, schemas)
            }
            addLabel="Add Item"
            data-testid="inspector-member-defaults"
            renderItem={({ item, index, onChange: changeItem }) => {
              const rows = entryRows("value", index, item, changeItem);
              const name = `Item ${index + 1}`;
              // One value needs no name beside it; a Structure's fields do, without the item's own in front.
              if (rows.every((row) => row.label === name)) {
                return <PropertyGrid orientation="horizontal" hideLabels density="compact" rows={rows} />;
              }
              return (
                <div role="group" aria-label={name}>
                  <PropertyGrid
                    density="compact"
                    rows={rows.map((row) => ({ ...row, label: row.label.replace(`${name} `, "") }))}
                  />
                </div>
              );
            }}
          />
        ) : null}
        {container === "map" ? (
          <EntryListEditor
            items={mapEntries}
            onChange={(defaultValue) => commit({ defaultValue })}
            onCreate={() => ({
              key: nextMapKey(
                { typeId: member.keyTypeId ?? "string", typeClassId: member.keyTypeClassId },
                mapEntries,
                enumMembers,
                seedVariableEntry(member.keyTypeId ?? "string", member.keyTypeClassId, schemas),
              ),
              value: seedVariableEntry(typeId, member.typeClassId, schemas),
            })}
            addLabel="Add Entry"
            countNoun={{ one: "entry", other: "entries" }}
            data-testid="inspector-member-defaults"
            renderItem={({ item, index, onChange: changeItem }) => (
              <div className="flex flex-col gap-1">
                <PropertyGrid
                  orientation="horizontal"
                  density="compact"
                  rows={mapKeys.rows(index, entryRows("key", index, item.key, mapKeys.change(index, (key) => changeItem({ ...item, key }))))}
                />
                <PropertyGrid
                  orientation="horizontal"
                  density="compact"
                  rows={entryRows("value", index, item.value, (value) => changeItem({ ...item, value }))}
                />
              </div>
            )}
          />
        ) : null}
        <ClassPicker
          open={classPickerOpen}
          onOpenChange={setClassPickerOpen}
          classes={classEntries}
          allowNone={false}
          title="Pick Class Type"
          onPick={(classId) => {
            if (!classId) return;
            const patch: Partial<GraphClassMember> = { typeClassId: classId };
            if (container !== "single") patch.defaultValue = [];
            // A Default the new Class Type still takes stays.
            else if (isClass && !classesOf(classId).some((entry) => entry.id === member.defaultValue)) patch.defaultValue = classId;
            commit(patch);
            setClassPickerOpen(false);
          }}
          data-testid="inspector-member-class-picker"
        />
        <AssetPicker
          open={typeAssetPickerOpen}
          onOpenChange={setTypeAssetPickerOpen}
          assets={typeAssets}
          allowedTypes={isEnum ? ["Enum"] : ["Structure", "DataDefinition"]}
          allowNone
          title={isEnum ? "Pick Enum Type" : "Pick Record Type"}
          onPick={(guid) => {
            commit({
              typeClassId: guid ?? undefined,
              defaultValue:
                container === "single"
                  ? defaultValueForMember(typeId, guid ?? undefined, schemas)
                  : [],
            });
            setTypeAssetPickerOpen(false);
          }}
          data-testid="inspector-member-type-asset-picker"
        />
        <AssetPicker
          open={defaultPick?.kind === "asset"}
          onOpenChange={(open) => {
            if (!open) setDefaultPick(null);
          }}
          assets={pickerAssets}
          allowedTypes={variableAssetPickerAllowedTypes(defaultPick?.type)}
          allowNone
          title="Pick Asset"
          onPick={(guid) => writePick(guid ?? "")}
          data-testid="inspector-member-default-asset-picker"
        />
        <ClassPicker
          open={defaultPick?.kind === "class"}
          onOpenChange={(open) => {
            if (!open) setDefaultPick(null);
          }}
          classes={classesOf(defaultPick?.type.trim() ?? "")}
          allowNone
          createBaseClass={defaultPick?.type.trim() || "Object"}
          title="Pick Class"
          onPick={(classId) => writePick(classId ?? "")}
          data-testid="inspector-member-default-class-picker"
        />
      </div>
    );
  }

  if (member.kind === "function") {
    const interfaceImpl = member.implementsInterface;
    const lockSignature = Boolean(interfaceImpl);
    // An override's and an implementation's name (and an override's Pure) are what they override or implement.
    const lockName = lockSignature || Boolean(member.overrides);
    return (
      <div
        className="flex flex-col gap-3 p-3"
        data-testid="inspector-member-function"
      >
        <div className="text-sm font-medium">{member.name}</div>
        {interfaceImpl ? (
          <div
            className="text-xs text-muted-foreground"
            data-testid="inspector-member-interface-impl"
          >
            Interface Implementation
          </div>
        ) : null}
        <PropertyGrid
          rows={[
            {
              id: "name",
              kind: "text",
              label: "Name",
              value: member.name,
              disabled: lockName,
              onChange: (name) => commit({ name }),
            },
            ...(lockSignature
              ? []
              : [
                  ...(functionLibrary ? [] : [{
                    id: "overridable",
                    kind: "boolean" as const,
                    label: "Overridable",
                    value: member.overridable === true,
                    onChange: (overridable: boolean) =>
                      commit({ overridable: overridable ? true : undefined }),
                  }]),
                  ...(member.overrides ? [] : [{
                    id: "pure",
                    kind: "boolean" as const,
                    label: "Pure",
                    description: "Calls have no exec pins and run when a node reads their outputs.",
                    value: member.pure === true,
                    onChange: (pure: boolean) => commit({ pure: pure ? true : undefined }),
                  }]),
                ]),
            categoryRow,
          ]}
        />
        <FunctionPinListEditors
          graph={graph}
          member={member}
          classEntries={classEntries}
          typeAssets={typeAssets}
          classId={classId}
          delegateSignatures={delegateSignatures}
          onChange={onChange}
        />
      </div>
    );
  }

  if (member.kind === "dispatcher") {
    const inputRows = memberPinRows(member.pins, member.id, "in",
      pinRowIdsFor(pinRowIds, member.id, member.pins, "in"));
    const commitInputs = (nextInputs: PinListRow[]) => {
      const pins = memberPinsFromRows(nextInputs, []);
      setPinRowIds(committedPinRowIds(member.id, pins, nextInputs, []));
      commit({ pins });
    };
    const sources = signatureCopySources(graph, member.id, delegateSignatures);
    return (
      <div
        className="flex flex-col gap-3 p-3"
        data-testid="inspector-member-dispatcher"
      >
        <div className="text-sm font-medium">{member.name}</div>
        <PropertyGrid
          rows={[
            {
              id: "name",
              kind: "text",
              label: "Name",
              value: member.name,
              onChange: (name) => commit({ name }),
            },
            categoryRow,
          ]}
        />
        <Field>
          <FieldLabel>Copy Signature From</FieldLabel>
          <SearchDropdown
            title="Copy Signature From"
            placeholder="Search functions, events and dispatchers"
            items={sources.map((source) => ({
              id: source.id,
              label: source.label,
              description: source.description,
              group: source.group,
            }))}
            onSelect={(id) => {
              const source = sources.find((entry) => entry.id === id);
              if (source) commit({ pins: source.pins });
            }}
            data-testid="inspector-dispatcher-copy-signature-picker"
          >
            <ValueButton
              type="button"
              variant="outline"
              className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start text-muted-foreground pointer-coarse:min-h-[var(--touch-control)]"
              aria-label="Copy Signature From"
              data-testid="inspector-dispatcher-copy-signature"
            >
              Choose…
            </ValueButton>
          </SearchDropdown>
        </Field>
        <PinListEditor
          title="Inputs"
          rows={inputRows}
          types={CLASS_PIN_PICKER_TYPES}
          classEntries={classEntries}
          typeAssets={typeAssets}
          delegateSignatures={delegateSignatures.filter((entry) => !entry.id.endsWith(`::${member.name}`))}
          assetTypes={assetRefPickerItems(extensionAssetTypes)}
          itemLabel="Input"
          testIdPrefix="class-dispatcher-in"
          data-testid="inspector-dispatcher-inputs"
          showOptional={false}
          showDefault={false}
          showUnit
          onChange={commitInputs}
        />
      </div>
    );
  }

  if (member.kind === "interface") {
    const picked =
      interfaceAssets.find((asset) => asset.guid === member.assetGuid)?.name ??
      member.name;
    return (
      <div
        className="flex flex-col gap-3 p-3"
        data-testid="inspector-member-interface"
      >
        <div className="text-sm font-medium">{member.name}</div>
        <PropertyGrid
          rows={[
            {
              id: "name",
              kind: "text",
              label: "Name",
              value: member.name,
              onChange: (name) => commit({ name }),
            },
          ]}
        />
        <AssetPickerControl value={member.assetGuid}>
          <EditButton
            type="button"
            variant="outline"
            className="h-auto min-h-[var(--chrome-row,28px)] w-full justify-start pointer-coarse:min-h-[var(--touch-control)]"
            aria-label="Script Interface"
            data-testid="inspector-member-interface-pick"
            onClick={() => setInterfacePickerOpen(true)}
          >
            {selectedPickerIdentity(
              assetRowIdentity(
                interfaceAssets.find(
                  (asset) => asset.guid === member.assetGuid,
                ),
              ),
              picked || "Pick Script Interface",
            )}
          </EditButton>
        </AssetPickerControl>
        <AssetPicker
          open={interfacePickerOpen}
          onOpenChange={setInterfacePickerOpen}
          assets={interfaceAssets}
          allowedTypes={["ScriptInterface"]}
          allowNone={false}
          title="Pick Script Interface"
          onPick={(guid) => {
            if (!guid) return;
            const named =
              interfaceAssets.find((asset) => asset.guid === guid)?.name ??
              member.name;
            commit({ assetGuid: guid, name: named });
          }}
          data-testid="inspector-interface-picker"
        />
      </div>
    );
  }

  return null;
}

/**
 * Signatures an Event Dispatcher can copy its inputs from, once: this Class's
 * functions (their inputs), custom events (their outputs) and every other
 * Event Dispatcher.
 */
function signatureCopySources(
  graph: SerializedGraph,
  dispatcherId: string,
  dispatchers: readonly DelegateSignatureEntry[],
): Array<{ id: string; label: string; description?: string; group: string; pins: GraphClassMemberPin[] }> {
  const asInputs = (pins: readonly GraphClassMemberPin[] | undefined) =>
    (pins ?? []).filter((pin) => pin.typeId !== "exec").map((pin) => ({ ...pin, direction: "in" as const }));
  const sources: Array<{ id: string; label: string; description?: string; group: string; pins: GraphClassMemberPin[] }> = [];
  for (const member of graph.members ?? []) {
    if (member.kind === "function") {
      sources.push({
        id: `function:${member.id}`,
        label: member.name,
        group: "Functions",
        pins: asInputs(member.pins?.filter((pin) => pin.direction === "in")),
      });
    }
  }
  for (const node of graph.nodes) {
    if (node.type !== "flow.event.custom" || typeof node.data.name !== "string") continue;
    sources.push({
      id: `event:${node.id}`,
      label: node.data.name,
      group: "Events",
      pins: asInputs(Array.isArray(node.data.pins) ? (node.data.pins as GraphClassMemberPin[]) : []),
    });
  }
  const own = (graph.members ?? []).find((member) => member.id === dispatcherId);
  for (const entry of dispatchers) {
    if (own && entry.label === own.name) continue;
    sources.push({
      id: `dispatcher:${entry.id}`,
      label: entry.label,
      description: entry.description,
      group: "Event Dispatchers",
      pins: entry.signature.map((input, index) => ({
        ...input,
        name: entry.parameterNames?.[index] ?? `Input ${index + 1}`,
        direction: "in" as const,
      })),
    });
  }
  return sources;
}
