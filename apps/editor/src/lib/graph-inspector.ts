import {
  ENGINE_CURVE_INTERPOLATION_ENUM_ID, INPUT_KEYS, declaredValueUnit, isCustomEasingCurveRef, normalizeTag, normalizeTagContainer, normalizePaletteColorValue, EMPTY_PALETTE_COLOR,
  ENGINE_DATA_TREE_ENTRY_STRUCT_ID, dataTreeEntryRefWithEntry, dataTreeEntryRefWithTree, currentDataTreeEntryRef, type DataTreeEntryRef,
} from "@haptic/core";
import { createElement } from "react";
import { DataTreeEntryValueField } from "../components/data-tree-entry-picker";
import { transformValueRows } from "./transform-value-rows";
import { assetRefTypeLabel } from "./asset-ref-picker-types";
import { danglingEnumValueMessage } from "./enum-member-messages";
import type { ExtensionAssetTypeDescriptor } from "./extension-asset-types";
import { isPreloadingNodeType, NODE_PRELOAD_SETTINGS, nodePreloadsPick, type PreloadingNodeType } from "@haptic/assets";
import { dataGraphMetadata, dataGraphNodeTitle, isDataGraphNode, type DataGraphAssetEntry } from "./data-graph";
import { inputAssetLabels } from "./input-asset-catalog";
import { projectCustomEasingCurves } from "./custom-easing-curves";
import type {
  ParameterRow,
  PinListRow,
  ParameterValueType,
  CurveEditorValue,
  PropertyRow,
  RangeFieldValue,
} from "@haptic/editor-kit";
import {
  ASSET_REF_PICKER_TYPES,
  normalizeRangeFieldValue,
  classRowIdentity,
  assetRowIdentity,
  unresolvedPickerLabel,
  humanizePropertyLabel,
} from "@haptic/editor-kit";
import type { GraphPin, LiteralPinDefault, PinType } from "@haptic/scripting";
import { displayPinTypesForGraph, type PinDisplayLookup } from "@haptic/graph-ui";
import {
  BOOL,
  ENGINE_ENUMS,
  ENGINE_STRUCTS,
  enumMemberId,
  isEngineEnumGuid,
  FLOAT,
  INT,
  STRING,
  customEasingCurveEnumLabel,
  defaultJsValue,
  enumAcceptsCustomEasingCurves,
  curveKindForStruct,
  hydrateStructInstance,
  rangeKindForStruct,
  canSetNodeEnabledState,
  defaultNodeEnabledState,
  NODE_ENABLED_STATES,
  nodeEnabledState,
  type NodeEnabledState,
  listUnconnectedLiteralPinDefaults,
  normalizeIntSwitchCases,
  normalizeStringSwitchCases,
  pinDefaultAsBoolean,
  pinDefaultAsNumber,
  pinDefaultAsString,
  pinDefaultAsVec3Tuple,
  pinDefaultAsVec4Tuple,
  pinDefaultPropertyKey,
  pinTypeForMember,
  assetTypeStandIns,
  pinTypeForVariable,
  pinTypeKey,
  structFieldKey,
  variableTypeFromPinType,
  vec3TupleToObject,
  vec4TupleToObject,
  type TypeSchemas,
  type StructField,
  ENUM_TYPED_NODE_IDS,
  enumTypedNodeTitle,
  STRUCT_TYPED_NODE_IDS,
  structTypedNodeTitle,
} from "@haptic/scripting";
import { growablePinList } from "./graph-pin-lists";
import { nodeEnabledStatePatch } from "./graph-node-states";
import {
  isNumericOperandType,
  numericOperandChoices,
  numericOperandTypePatch,
  numericOperands,
  numericOperandType,
  numericOperandTypeName,
} from "@haptic/scripting-nodes";

export function connectedInputPinIds(
  edges: ReadonlyArray<{ target: string; targetHandle?: string }>,
  nodeId: string,
): Set<string> {
  const ids = new Set<string>();
  for (const edge of edges) {
    if (edge.target === nodeId && edge.targetHandle) {
      ids.add(edge.targetHandle);
    }
  }
  return ids;
}

export function pinsFromNodeData(data: Record<string, unknown>): GraphPin[] {
  return Array.isArray(data.__pins) ? (data.__pins as GraphPin[]) : [];
}

type InspectorNodes = ReadonlyArray<{ id: string; data: Record<string, unknown> }>;
type InspectorEdges = ReadonlyArray<{ source?: string; sourceHandle?: string; target: string; targetHandle?: string }>;

const displayTypes = new WeakMap<InspectorNodes, WeakMap<InspectorEdges, PinDisplayLookup>>();

/** The whole graph's pin display types, resolved once per version of it: every selected node's rows read them. */
function graphDisplayTypes(nodes: InspectorNodes, edges: InspectorEdges): PinDisplayLookup {
  let byEdges = displayTypes.get(nodes);
  if (!byEdges) displayTypes.set(nodes, byEdges = new WeakMap());
  let display = byEdges.get(edges);
  if (!display) {
    display = displayPinTypesForGraph(nodes, edges.map((edge) => ({ ...edge, source: edge.source ?? "" })));
    byEdges.set(edges, display);
  }
  return display;
}

export function inspectorLiteralPinDefaults(
  node: { id: string; data: Record<string, unknown> },
  edges: InspectorEdges,
  nodes?: InspectorNodes,
) {
  const display = nodes ? graphDisplayTypes(nodes, edges) : undefined;
  return listUnconnectedLiteralPinDefaults(
    pinsFromNodeData(node.data).map((pin) => ({
      ...pin,
      type: display?.get(pinTypeKey(node.id, pin.id)) ?? pin.type,
    })),
    node.data,
    connectedInputPinIds(edges, node.id),
  );
}

const LOG_SEVERITY_OPTIONS = [
  { value: "verbose", label: "Verbose" },
  { value: "log", label: "Log" },
  { value: "warning", label: "Warning" },
  { value: "error", label: "Error" },
] as const;

/** One Enum member a value can name: its id (the stored value, `enumMemberId`) and its name (the label). */
export type EnumMemberChoice = { id: string; name: string };

/** Each Enum's members a value can name, by Enum guid (`collectEnumMembers`). */
export type EnumMemberChoices = Readonly<Record<string, readonly EnumMemberChoice[]>>;

function memberChoicesFromUnknown(members: unknown): EnumMemberChoice[] | null {
  if (!Array.isArray(members)) return null;
  const choices: EnumMemberChoice[] = [];
  for (const row of members) {
    if (typeof row === "object" && row !== null) {
      const { id, name } = row as { id?: unknown; name?: unknown };
      if (typeof name === "string" && name) choices.push({ id: enumMemberId({ id: typeof id === "string" ? id : undefined, name }), name });
    }
  }
  return choices;
}

/**
 * Members by enum guid: project Enum assets and open Enum documents, then the engine enums. The enums that accept
 * custom easing curves (Easing Curve, Curve Interpolation, Text 2D Appear Transition) list the project's after their
 * members, as `class:<ClassId>`. Engine members and custom curves have no ids: their name is their id.
 */
export function collectEnumMembers(
  documents: ReadonlyArray<{ content: unknown }>,
  assets: ReadonlyArray<{
    path?: string;
    header: { guid: string; type: string; name?: string; parentClass?: string | null; payload?: Record<string, unknown> };
  }> = [],
): Record<string, EnumMemberChoice[]> {
  const result: Record<string, EnumMemberChoice[]> = {};
  for (const asset of assets) {
    if (asset.header.type !== "Enum") continue;
    const choices = memberChoicesFromUnknown(asset.header.payload?.members);
    if (choices) result[asset.header.guid] = choices;
  }
  for (const doc of documents) {
    const content = doc.content;
    if (typeof content !== "object" || content === null) continue;
    const record = content as Record<string, unknown>;
    if (record.kind !== "enum" || typeof record.guid !== "string" || !record.guid) {
      continue;
    }
    const choices = memberChoicesFromUnknown(record.members);
    if (choices) result[record.guid] = choices;
  }
  const customCurves = projectCustomEasingCurves(assets);
  for (const entry of ENGINE_ENUMS) {
    if (!result[entry.id]) {
      result[entry.id] = entry.members.map((member) => ({ id: member.name, name: member.name }));
      if (enumAcceptsCustomEasingCurves(entry.id)) result[entry.id]!.push(...customCurves.map((name) => ({ id: name, name })));
    }
  }
  return result;
}

/**
 * An Enum value row's options: each member by id, labelled by name; a stored value no member has any more (a deleted
 * member's id) is kept as a `Missing Member` option, and `missing` carries the message the row shows for it.
 */
export function enumValueChoices(
  enumGuid: string,
  members: readonly EnumMemberChoice[],
  current: string,
  enumName?: string,
): { options: Array<{ value: string; label: string }>; missing: string | null } {
  const options = members.map((member) => ({ value: member.id, label: enumMemberLabel(enumGuid, member.name) }));
  if (!current || members.some((member) => member.id === current)) return { options, missing: null };
  // An engine Enum's values are names (a custom easing curve whose Class is gone reads as its Class).
  if (isEngineEnumGuid(enumGuid)) return { options: [...options, { value: current, label: enumMemberLabel(enumGuid, current) }], missing: null };
  return {
    options: [...options, { value: current, label: "Missing Member" }],
    missing: danglingEnumValueMessage(enumName),
  };
}


/**
 * How an enum value reads in a list: a project Enum's member as typed, an Input Key by its label, a custom easing curve
 * as `<Class> (Custom)`, and an engine Enum's in Title Case.
 */
export function enumMemberLabel(enumGuid: string, name: string): string {
  if (!isEngineEnumGuid(enumGuid)) return name;
  if (enumGuid === "engine:Key") return INPUT_KEYS.find((key) => key.key === name)?.label ?? name;
  return customEasingCurveEnumLabel(enumGuid, name) ?? humanizePropertyLabel(name);
}

type PinDefaultMapping = NonNullable<
  Parameters<typeof pinDefaultPropertyRows>[2]
>;

const INPUT_ASSET_TYPES = ["InputAction", "InputAxis"] as const;

/** The Input asset types an `engine:InputType` pin of this node takes: the typed binding and polling nodes take only their own. */
export function inputTypeAssetTypes(nodeType: string | undefined): readonly string[] {
  if (nodeType === "input.addActionBinding" || nodeType === "input.removeActionBinding" || nodeType === "input.isActionHeld") return ["InputAction"];
  if (nodeType === "input.addAxisBinding" || nodeType === "input.removeAxisBinding" || nodeType === "input.getAxisValue") return ["InputAxis"];
  return INPUT_ASSET_TYPES;
}

function inputTypeRow(
  value: unknown,
  onChange: (value: Record<string, unknown>) => void,
  assets: PinDefaultMapping["assetEntries"],
  label: string,
  assetTypes: readonly string[] = INPUT_ASSET_TYPES,
): PropertyRow {
  const input = value && typeof value === "object" ? value as { Asset?: string } : {};
  const available = (assets ?? []).filter((asset) => assetTypes.includes(asset.type));
  const current = input.Asset ?? "";
  // Names as typed; same-named Inputs show their folder.
  const labels = inputAssetLabels(available.map((asset) => ({ label: `${asset.name} ${asset.type === "InputAction" ? "Action" : "Axis"}`, path: asset.path })));
  // None clears the choice, so a picked Input can be unset again on the pin and in the Inspector.
  return { id: `${label}:input`, kind: "enum", label: label || "Input", value: current, verbatim: true,
    options: [{ value: "", label: "None" }, ...available.map((asset, index) => ({ value: asset.id, label: labels[index]! })), ...(current && !available.some((asset) => asset.id === current) ? [{ value: current, label: "Missing Input Asset" }] : [])],
    onChange: (guid) => onChange({ Name: available.find((asset) => asset.id === guid)?.name ?? "", Asset: guid }),
  };
}

/**
 * A built-in range Structure as one Min – Max row (`RangeField`); crossing loaded ends read as swapped, and an end that
 * is not stored is the Structure's default, as in the game.
 */
function rangeStructRow(id: string, label: string, structId: string, value: unknown, onChange: (value: RangeFieldValue) => void, unit?: string): PropertyRow | undefined {
  const rangeKind = rangeKindForStruct(structId);
  if (!rangeKind) return undefined;
  const fields = ENGINE_STRUCTS.find((entry) => entry.id === structId)?.fields ?? [];
  const defaults = Object.fromEntries(fields.map((field) => [field.name, field.defaultValue])) as RangeFieldValue;
  return {
    kind: "value-range", id, label, rangeKind, unit,
    value: normalizeRangeFieldValue(rangeKind, { ...defaults, ...(value as RangeFieldValue | undefined) }),
    defaultValue: defaults,
    onChange,
  };
}

/** A built-in curve Structure as one expanding curve row (`CurveValueField`). */
function curveStructRow(id: string, label: string, structId: string, value: unknown, onChange: (value: CurveEditorValue) => void, enumMembers?: EnumMemberChoices): PropertyRow | undefined {
  const curveKind = curveKindForStruct(structId);
  if (!curveKind) return undefined;
  const curve = value && typeof value === "object" && Array.isArray((value as CurveEditorValue).Keys)
    ? value as CurveEditorValue
    : { Keys: [], Before: "constant", After: "constant" };
  return {
    kind: "value-curve", id, label, curveKind, value: curve,
    defaultValue: { Keys: [], Before: "constant", After: "constant" },
    // The project's custom easing curves, listed after the Curve Interpolation members (`collectEnumMembers`).
    customEasingCurves: (enumMembers?.[ENGINE_CURVE_INTERPOLATION_ENUM_ID] ?? []).map((member) => member.id).filter(isCustomEasingCurveRef),
    onChange,
  };
}

/** The dedicated row of a built-in range or curve Structure, if `structId` is one. */
function builtInStructRow(id: string, label: string, structId: string, value: unknown, onChange: (value: unknown) => void, unit?: string, enumMembers?: EnumMemberChoices): PropertyRow | undefined {
  return rangeStructRow(id, label, structId, value, onChange, unit) ?? curveStructRow(id, label, structId, value, onChange, enumMembers);
}

/**
 * A Data Tree Entry (`DataTreeEntryRef`) as its two rows: the Tree, an asset row of Data Trees, and the Entry, picked
 * among that tree's entries. Another Tree keeps the Entry only when it has one at the same path. A host without an
 * asset picker gets no rows, as nothing could be chosen there.
 */
function dataTreeEntryRows(
  id: string, label: string, value: unknown, onChange: (value: Record<string, unknown>) => void, mapping: PinDefaultMapping | undefined,
): PropertyRow[] {
  if (!mapping?.onPickAsset) return [];
  // The current path, so any edit stores it, and a value that follows its default reads as it does after a rename.
  const ref = currentDataTreeEntryRef(value, mapping.schemas?.dataEntryPaths);
  const named = (field: string) => label ? `${label} ${field}` : field;
  const treeId = `${id}:Tree`;
  const { Entry, EntryId } = ref;
  return [
    ...pinDefaultPropertyRows([{ pinId: treeId, name: named("Tree"), type: { kind: "assetRef", assetType: "DataTree" }, value: ref.Tree }],
      (patch) => {
        const tree = patch[pinDefaultPropertyKey(treeId)];
        onChange(dataTreeEntryRefWithTree(ref, typeof tree === "string" ? tree : "", mapping.schemas?.dataEntryPaths));
      }, mapping),
    {
      kind: "custom", id: `${id}:Entry`, label: named("Entry"),
      value: { Entry, ...(EntryId ? { EntryId } : {}) }, defaultValue: { Entry: "" },
      // A default of the level above may name an entry of another Tree than this value's.
      onChange: (entry) => onChange(dataTreeEntryRefWithEntry(ref.Tree, entry as DataTreeEntryRef, mapping.schemas?.dataEntryPaths)),
      render: (control) => createElement(DataTreeEntryValueField, {
        id: control.id, label: control.name, disabled: control.disabled, testId: `property-${id}:Entry`, value: ref, onChange,
      }),
    },
  ];
}

function flattenStructFieldRows(
  fields: readonly StructField[],
  value: unknown,
  onChange: (next: Record<string, unknown>) => void,
  mapping: PinDefaultMapping | undefined,
  labelPrefix: string,
  /** Structure guids already being expanded; a field that re-enters one gets no rows. */
  visiting: ReadonlySet<string>,
): PropertyRow[] {
  const schemas = mapping?.schemas;
  const instance = hydrateStructInstance(fields, value, schemas);
  const rows: PropertyRow[] = [];
  for (const field of fields) {
    if (!field.name) continue;
    const type = pinTypeForVariable(field);
    const label = labelPrefix
      ? `${labelPrefix} ${humanizePropertyLabel(field.name)}`
      : humanizePropertyLabel(field.name);
    // Stored values are keyed by field id (`structFieldKey`).
    const key = structFieldKey(field);
    const fieldValue = instance[key];
    if (type.kind === "structRef" && type.guid === "engine:InputType") {
      rows.push(inputTypeRow(fieldValue, (next) => onChange({ ...instance, [key]: next }), mapping?.assetEntries, label, mapping?.inputAssetTypes));
      continue;
    }
    if (type.kind === "structRef" && type.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) {
      rows.push(...dataTreeEntryRows(`${labelPrefix}:${field.name}`, label, fieldValue, (next) => onChange({ ...instance, [key]: next }), mapping));
      continue;
    }
    if (type.kind === "transform" && mapping?.transformRows) {
      rows.push(...transformValueRows({ id: `${labelPrefix}:${field.name}`, label, value: fieldValue, onChange: (next) => onChange({ ...instance, [key]: next }) }));
      continue;
    }
    const range = type.kind === "structRef"
      ? builtInStructRow(`${labelPrefix}:${field.name}`, label, type.guid, fieldValue, (next) => onChange({ ...instance, [key]: next }), field.unit, mapping?.enumMembers)
      : undefined;
    if (range) {
      rows.push(range);
      continue;
    }
    if (type.kind === "structRef" && type.guid !== "engine:TagContainer") {
      if (type.guid && visiting.has(type.guid)) continue;
      const nested = type.guid ? schemas?.structs[type.guid] : undefined;
      if (nested) {
        rows.push(
          ...flattenStructFieldRows(
            nested.fields,
            fieldValue,
            (nestedValue) =>
              onChange({ ...instance, [key]: nestedValue }),
            mapping,
            label,
            new Set([...visiting, type.guid]),
          ),
        );
        continue;
      }
    }
    const fieldPinId = `${labelPrefix}:${field.name}`;
    rows.push(
      ...pinDefaultPropertyRows(
        [
          {
            pinId: fieldPinId,
            name: label,
            type,
            value: fieldValue,
            unit: field.unit,
          },
        ],
        (patch) => {
          const patchKey = pinDefaultPropertyKey(fieldPinId);
          if (patchKey in patch) {
            onChange({ ...instance, [key]: patch[patchKey] });
          }
        },
        mapping,
      ),
    );
  }
  return rows;
}

/**
 * Content Browser types an asset pin's picker offers: the pin's asset type
 * plus the types that work in its place. The empty asset type accepts any
 * asset, so it lists them all (no type filter).
 */
export function assetPickerAllowedTypes(pinAssetType: string): string[] {
  const type = pinAssetType.trim();
  if (!type) return [];
  return [type, ...assetTypeStandIns(type)];
}

/** Asset Variable Default picker kinds: the pre-cast Asset Type, or the catalog list. */
export function variableAssetPickerAllowedTypes(typeClassId?: string): string[] {
  const trimmed = typeClassId?.trim();
  if (trimmed) return assetPickerAllowedTypes(trimmed);
  return [...ASSET_REF_PICKER_TYPES];
}

/** Definition literals use recursive value controls so collection fields retain their shape. */
export function graphDataLiteralField(entry: LiteralPinDefault, schemas: TypeSchemas): StructField | undefined {
  if (entry.type.kind !== "structRef" || !schemas.dataDefinitions?.[entry.type.guid]) return undefined;
  return { id: entry.name, name: entry.name, typeId: "struct", typeClassId: entry.type.guid };
}

export function pinDefaultPropertyRows(
  entries: readonly LiteralPinDefault[],
  onPatch: (patch: Record<string, unknown>) => void,
  mappingNames?: {
    enumMembers?: EnumMemberChoices;
    classEntries?: ReadonlyArray<{ id: string; name: string }>;
    onPickClass?: (pinId: string, constraintClassId: string) => void;
    /** `path` tells same-named Input assets apart in an Input dropdown. */
    assetEntries?: ReadonlyArray<{ id: string; name: string; type: string; path?: string }>;
    onPickAsset?: (pinId: string, assetType: string) => void;
    schemas?: TypeSchemas;
    /** The Input asset types an Input pin lists ({@link inputTypeAssetTypes}); both by default. */
    inputAssetTypes?: readonly string[];
    /** The project's extension asset types, whose titles name an asset pin of one of them. */
    extensionAssetTypes?: readonly ExtensionAssetTypeDescriptor[];
    /** A Structure's Transform fields get Location, Rotation and Scale rows: a stored value, never a node's pin. */
    transformRows?: true;
  },
): PropertyRow[] {
  const rows: PropertyRow[] = [];
  for (const entry of entries) {
    const first = rows.length;
    pushPinDefaultRows(rows, entry, onPatch, mappingNames);
    const unit = declaredValueUnit(entry.type.kind, entry.unit);
    if (unit) {
      for (let index = first; index < rows.length; index += 1) {
        const row = rows[index]!;
        if (row.kind === "number" || row.kind === "vector3") rows[index] = { ...row, unit };
      }
    }
  }
  return rows;
}

function pushPinDefaultRows(
  rows: PropertyRow[],
  entry: LiteralPinDefault,
  onPatch: (patch: Record<string, unknown>) => void,
  mappingNames: Parameters<typeof pinDefaultPropertyRows>[2],
): void {
  {
    const key = pinDefaultPropertyKey(entry.pinId);
    // A row resets to what the unset pin reads: the catalog default (Add's Float B is 1), else the type's.
    const typeDefault = entry.defaultValue !== undefined ? entry.defaultValue : defaultJsValue(entry.type);
    switch (entry.type.kind) {
      case "tag":
        rows.push({
          kind: "tag",
          id: entry.pinId,
          label: entry.name,
          value: normalizeTag(entry.value),
          defaultValue: 0,
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      case "paletteColor":
        rows.push({
          kind: "palette-color",
          id: entry.pinId,
          label: entry.name,
          value: normalizePaletteColorValue(entry.value),
          defaultValue: { ...EMPTY_PALETTE_COLOR },
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      case "bool":
        rows.push({
          kind: "boolean",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsBoolean(entry.value),
          defaultValue: pinDefaultAsBoolean(typeDefault),
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      case "int":
      case "float":
        rows.push({
          kind: "number",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsNumber(entry.value),
          defaultValue: pinDefaultAsNumber(typeDefault),
          // An Int holds a whole number: a typed fraction is cut off, as on the node.
          ...(entry.type.kind === "int" ? { precision: 0, sensitivity: 1 } : {}),
          onChange: (value) => onPatch({ [key]: entry.type.kind === "int" ? Math.trunc(value) : value }),
        });
        break;
      case "string": {
        const current = pinDefaultAsString(entry.value);
        rows.push({
          kind: "text",
          id: entry.pinId,
          label: entry.name,
          value: current,
          defaultValue: pinDefaultAsString(typeDefault),
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      }
      case "vec2":
        rows.push({
          kind: "vector3",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsVec3Tuple(entry.value, ["x", "y"]),
          defaultValue: pinDefaultAsVec3Tuple(typeDefault, ["x", "y"]),
          axes: ["X", "Y"],
          onChange: (value) =>
            onPatch({ [key]: vec3TupleToObject(value, ["x", "y"]) }),
        });
        break;
      case "vec3":
        rows.push({
          kind: "vector3",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsVec3Tuple(entry.value, ["x", "y", "z"]),
          defaultValue: pinDefaultAsVec3Tuple(typeDefault, ["x", "y", "z"]),
          axes: ["X", "Y", "Z"],
          onChange: (value) =>
            onPatch({ [key]: vec3TupleToObject(value, ["x", "y", "z"]) }),
        });
        break;
      case "rotator":
        rows.push({
          kind: "vector3",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsVec3Tuple(entry.value, ["pitch", "yaw", "roll"]),
          defaultValue: pinDefaultAsVec3Tuple(typeDefault, [
            "pitch",
            "yaw",
            "roll",
          ]),
          axes: ["Pitch", "Yaw", "Roll"],
          onChange: (value) =>
            onPatch({
              [key]: vec3TupleToObject(value, ["pitch", "yaw", "roll"]),
            }),
        });
        break;
      case "color":
        rows.push({
          kind: "color4",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsVec4Tuple(entry.value),
          defaultValue: pinDefaultAsVec4Tuple(typeDefault),
          onChange: (value) => onPatch({ [key]: vec4TupleToObject(value) }),
        });
        break;
      case "vec4":
      case "quat":
        rows.push({
          kind: "vector3",
          id: entry.pinId,
          label: entry.name,
          value: pinDefaultAsVec4Tuple(entry.value),
          defaultValue: pinDefaultAsVec4Tuple(typeDefault),
          axes: ["X", "Y", "Z", "W"],
          onChange: (value) => onPatch({ [key]: vec4TupleToObject(value) }),
        });
        break;
      case "enumRef": {
        const enumGuid = entry.type.guid;
        const listed = enumGuid === "engine:Key"
          ? INPUT_KEYS.map((key) => ({ id: key.key, name: key.key }))
          : mappingNames?.enumMembers?.[enumGuid] ?? [];
        // An enum value is never empty: unset reads as the first member, as it compiles. Values are member ids.
        const first = listed.find((member) => member.name.trim())?.id ?? "";
        const current = pinDefaultAsString(entry.value) || first;
        const choices = enumValueChoices(enumGuid, listed, current, mappingNames?.schemas?.enums[enumGuid]?.name);
        rows.push({
          kind: "enum",
          id: entry.pinId,
          label: entry.name,
          value: current,
          defaultValue: pinDefaultAsString(typeDefault) || first,
          options: choices.options,
          // Labels are final: a custom easing curve shows its Class name as written.
          verbatim: true,
          ...(choices.missing ? { error: choices.missing } : {}),
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      }
      case "classRef": {
        const classId = entry.type.classId;
        const current =
          pinDefaultAsString(entry.value) || pinDefaultAsString(typeDefault);
        const display =
          mappingNames?.classEntries?.find((item) => item.id === current)
            ?.name ?? current;
        const identity = classRowIdentity(
          current
            ? { id: current, name: display || current }
            : undefined,
        );
        rows.push({
          kind: "asset",
          id: entry.pinId,
          label: entry.name,
          value: current || null,
          defaultValue: pinDefaultAsString(typeDefault) || null,
          displayLabel: identity.displayLabel,
          displayType: identity.displayType,
          displayTooltip: identity.displayTooltip,
          visual: identity.visual,
          // An unset Class is None (the compiler reports it); the base class only filters the picker.
          placeholder: "None",
          onPick: () => mappingNames?.onPickClass?.(entry.pinId, classId),
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      }
      case "assetRef": {
        const assetType = entry.type.assetType;
        const typeLabel = (type: string) => assetRefTypeLabel(type, mappingNames?.extensionAssetTypes ?? []);
        const current = pinDefaultAsString(entry.value);
        const listed = mappingNames?.assetEntries?.find(
          (item) => item.id === current,
        );
        const identity = assetRowIdentity(
          listed
            ? { name: listed.name, type: listed.type }
            : current
              ? { name: unresolvedPickerLabel(current), type: assetType }
              : undefined,
        );
        rows.push({
          kind: "asset",
          id: entry.pinId,
          label: entry.name,
          value: current || null,
          defaultValue: pinDefaultAsString(typeDefault) || null,
          displayLabel: identity.displayLabel,
          displayType: identity.displayType && typeLabel(identity.displayType),
          visual: identity.visual,
          placeholder: assetType ? typeLabel(assetType) : "Any Asset",
          ...(assetType ? { assetTypes: [assetType] } : {}),
          onPick: () => mappingNames?.onPickAsset?.(entry.pinId, assetType),
          onChange: (value) => onPatch({ [key]: value }),
        });
        break;
      }
      case "structRef": {
        if (entry.type.guid === "engine:TagContainer") {
          rows.push({
            kind: "tag-container",
            id: entry.pinId,
            label: entry.name,
            value: normalizeTagContainer(entry.value),
            defaultValue: { Tags: [] },
            onChange: (value) => onPatch({ [key]: value }),
          });
          break;
        }
        const range = builtInStructRow(entry.pinId, entry.name, entry.type.guid, entry.value, (next) => onPatch({ [key]: next }), entry.unit, mappingNames?.enumMembers);
        if (range) {
          rows.push(range);
          break;
        }
        if (entry.type.guid === "engine:InputType") {
          rows.push(inputTypeRow(entry.value, (next) => onPatch({ [pinDefaultPropertyKey(entry.pinId)]: next }), mappingNames?.assetEntries, entry.name, mappingNames?.inputAssetTypes));
          break;
        }
        if (entry.type.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) {
          rows.push(...dataTreeEntryRows(entry.pinId, entry.name === "Default" ? "" : humanizePropertyLabel(entry.name), entry.value,
            (next) => onPatch({ [key]: next }), mappingNames));
          break;
        }
        const schema = entry.type.guid
          ? mappingNames?.schemas?.structs[entry.type.guid]
          : undefined;
        if (!schema) break;
        rows.push(
          ...flattenStructFieldRows(
            schema.fields,
            entry.value,
            (next) => onPatch({ [key]: next }),
            mappingNames,
            entry.name === "Default" ? "" : humanizePropertyLabel(entry.name),
            new Set([entry.type.guid]),
          ),
        );
        break;
      }
      default:
        break;
    }
  }
}

export function variableDefaultPropertyRows(
  typeId: string,
  value: unknown,
  onChange: (value: unknown) => void,
  options?: {
    typeClassId?: string;
    schemas?: TypeSchemas;
    enumMembers?: EnumMemberChoices;
    container?: "single" | "array" | "map";
    /** `path` tells same-named Input assets apart in an Input dropdown. */
    assetEntries?: ReadonlyArray<{ id: string; name: string; type: string; path?: string }>;
    onPickAsset?: (pinId: string, assetType: string) => void;
    classEntries?: ReadonlyArray<{ id: string; name: string }>;
    onPickClass?: (pinId: string, constraintClassId: string) => void;
    label?: string;
    pinId?: string;
    /** Display unit for a number or vector (`VALUE_UNITS`). */
    unit?: string;
  },
): PropertyRow[] {
  if (options?.container === "array" || options?.container === "map") return [];
  if (
    typeId === "object" ||
    typeId === "wildcard" ||
    (typeId === "class" && !options?.onPickClass)
  ) {
    return [];
  }
  const pinId = options?.pinId ?? "default";
  const label = options?.label ?? "Default";
  const type = pinTypeForMember(typeId, options?.typeClassId);
  const mapping = {
    enumMembers: options?.enumMembers,
    schemas: options?.schemas,
    assetEntries: options?.assetEntries,
    onPickAsset: options?.onPickAsset,
    classEntries: options?.classEntries,
    onPickClass: options?.onPickClass,
    transformRows: true as const,
  };
  if (type.kind === "transform") return transformValueRows({ id: pinId, label: label === "Default" ? "" : label, value, onChange });
  if (type.kind === "structRef" && type.guid === "engine:InputType") return [inputTypeRow(value, onChange, options?.assetEntries, label)];
  if (type.kind === "structRef" && type.guid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) {
    return dataTreeEntryRows(pinId, label === "Default" ? "" : label, value, onChange, mapping);
  }
  if (type.kind === "structRef" && (rangeKindForStruct(type.guid) || curveKindForStruct(type.guid))) {
    const row = builtInStructRow(pinId, label, type.guid, value, onChange, options?.unit, options?.enumMembers);
    return row ? [row] : [];
  }
  if (type.kind === "structRef" && type.guid !== "engine:TagContainer") {
    const schema = type.guid ? options?.schemas?.structs[type.guid] : undefined;
    if (!schema) return [];
    return flattenStructFieldRows(
      schema.fields,
      value,
      (next) => onChange(next),
      mapping,
      label === "Default" ? "" : label,
      new Set([type.guid]),
    );
  }
  const resolved = value === undefined ? defaultJsValue(type) : value;
  return pinDefaultPropertyRows(
    [{ pinId, name: label, type, value: resolved, unit: options?.unit }],
    (patch) => {
      const key = pinDefaultPropertyKey(pinId);
      if (key in patch) onChange(patch[key]);
    },
    mapping,
  );
}

/** Dynamic Tag cases keep numeric IDs for execution and readable pin names. */
export function tagNodePropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
  tags: ReadonlyArray<{ id: number; path: string }>,
): PropertyRow[] {
  if (typeId !== "tags.switch" && typeId !== "tags.select") return [];
  return [{
    kind: "tag-container",
    id: "cases",
    label: "Cases",
    value: normalizeTagContainer({ Tags: data.cases }),
    defaultValue: { Tags: [] },
    onChange: (value) => {
      const cases = normalizeTagContainer(value).Tags;
      const priorNames = data.caseNames && typeof data.caseNames === "object"
        ? data.caseNames as Record<string, unknown> : {};
      const names = new Map(tags.map((tag) => [tag.id, tag.path]));
      onPatch({
        cases,
        caseNames: Object.fromEntries(cases.map((id) => [
          id,
          names.get(id) ?? (typeof priorNames[id] === "string" ? priorNames[id] : "Unresolved Tag"),
        ])),
      });
    },
  }];
}

export function enumNodePropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
  options: {
    enums: ReadonlyArray<{ guid: string; name: string; members: Array<{ id?: string; name: string }> }>;
    typeSelectDisabled?: boolean;
  },
): PropertyRow[] {
  const guid = typeof data.enumGuid === "string" ? data.enumGuid : "";
  const rows: PropertyRow[] = [
    {
      kind: "enum",
      id: "enumGuid",
      label: "Enum Type",
      value: guid,
      defaultValue: "",
      disabled: options.typeSelectDisabled === true,
      options: options.enums.map((entry) => ({
        value: entry.guid,
        label: entry.name,
      })),
      onChange: (nextGuid) => {
        const next = options.enums.find((entry) => entry.guid === nextGuid);
        const title = next && ENUM_TYPED_NODE_IDS.has(typeId) ? enumTypedNodeTitle(typeId, next.name) : undefined;
        onPatch({
          enumGuid: nextGuid,
          members: next?.members ?? [],
          ...(typeId === "enum.make"
            ? { "default:value": next?.members[0] ? enumMemberId(next.members[0]) : "" }
            : {}),
          ...(typeId === "enum.select"
            ? { "default:index": next?.members[0] ? enumMemberId(next.members[0]) : "" }
            : {}),
          ...(title ? { title } : {}),
        });
      },
    },
  ];
  return rows;
}

export function structNodePropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
  structures: ReadonlyArray<{ guid: string; name: string; fields: StructField[] }>,
  dataDefinitions: ReadonlyArray<{ guid: string; name: string; fields: StructField[] }> = [],
): PropertyRow[] {
  if (!STRUCT_TYPED_NODE_IDS.has(typeId)) return [];
  const definition = data.dataDefinition === true || dataDefinitions.some((entry) => entry.guid === data.structGuid);
  const entries = definition ? dataDefinitions : structures;
  return [{
    kind: "enum",
    id: "structGuid",
    label: definition ? "Data Definition" : "Structure Type",
    value: typeof data.structGuid === "string" ? data.structGuid : "",
    options: entries.map((entry) => ({ value: entry.guid, label: entry.name })),
    onChange: (guid) => {
      const selected = entries.find((entry) => entry.guid === guid);
      if (!selected) return;
      const clearedDefaults = Object.fromEntries(
        Object.keys(data).filter((key) => key.startsWith("default:")).map((key) => [key, undefined]),
      );
      onPatch({
        ...clearedDefaults,
        structGuid: guid,
        ...(definition ? { dataDefinition: true } : {}),
        fields: selected.fields,
        title: structTypedNodeTitle(typeId, `${selected.name}${definition ? " Data" : ""}`),
      });
    },
  }];
}

/**
 * Literal trees expose canonical paths; wired tree inputs ignore stale defaults. Beside the data nodes' path pins, the
 * Entry pin of a Data Tree Entry's Make and Set Members, by its Tree pin.
 */
export function dataNodePathOptions(typeId: string, pinId: string, data: Record<string, unknown>,
  trees: readonly DataGraphAssetEntry[], wired: (pinId: string) => boolean = () => false) {
  if ((typeId === "struct.make" || typeId === "struct.setMembers") && data.structGuid === ENGINE_DATA_TREE_ENTRY_STRUCT_ID) {
    const tree = pinId === "Entry" && !wired("Tree") && !wired("Entry") ? trees.find((entry) => entry.guid === data["default:Tree"]) : undefined;
    return tree ? { entries: tree.entries, includeRoot: false } : undefined;
  }
  const path = dataGraphMetadata(typeId)?.pathPins?.find((entry) => entry.pinId === pinId);
  if (!path || wired("tree") || wired(pinId)) return undefined;
  const tree = trees.find((entry) => entry.guid === data["default:tree"]);
  return tree ? { entries: tree.entries, includeRoot: path.root } : undefined;
}

export function dataNodePropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
  definitions: ReadonlyArray<{ guid: string; name: string }>,
): PropertyRow[] {
  if (!isDataGraphNode(typeId)) return [];
  const metadata = dataGraphMetadata(typeId)!;
  // Unknown reads show their Definition as the Data Definition pin's row instead.
  if (metadata.schema === false || metadata.definitionPin) return [];
  const adding = typeId === "editorData.addEntry";
  const inherited = adding && (data.definitionMode === "inherit" || (!data.definitionMode && !data.definitionGuid));
  const required = metadata.required || (adding && data.definitionMode === "override");
  const emptyLabel = required ? "Select Data Definition"
    : adding ? "Use Effective Defaults" : typeId === "editorData.createTree" ? "No Default Definition" : "Any Data Definition";
  const rows: PropertyRow[] = [{
    kind: "enum",
    id: "definitionGuid",
    label: inherited ? "Expected Data Definition" : "Data Definition",
    disabled: adding && data.definitionMode === "none",
    description: inherited ? "Select the inherited Definition to author typed values, or leave empty to copy its defaults."
      : typeId === "editorData.createTree" ? "The default Definition inherited by new entries."
        : required ? "The Data Definition used by this node's entry values." : "An empty selection accepts every Data Definition.",
    value: typeof data.definitionGuid === "string" ? data.definitionGuid : "",
    options: [
      { value: "", label: emptyLabel, disabled: required },
      ...definitions.map((entry) => ({ value: entry.guid, label: entry.name })),
    ],
    onChange: (guid) => {
      const selected = definitions.find((entry) => entry.guid === guid);
      if (!selected && (required || guid)) return;
      onPatch({
        definitionGuid: guid,
        title: dataGraphNodeTitle(typeId, selected?.name),
        ...(guid !== data.definitionGuid ? { "default:values": undefined, dataSchema: undefined } : {}),
      });
    },
  }];
  if (typeId === "editorData.addEntry") {
    rows.unshift({ kind: "enum", id: "definitionMode", label: "Definition Mode",
      value: typeof data.definitionMode === "string" ? data.definitionMode : data.definitionGuid ? "override" : "inherit",
      options: [{ value: "inherit", label: "Use Parent / Tree" }, { value: "override", label: "Override" }, { value: "none", label: "None (Grouping Entry)" }],
      onChange: (definitionMode) => onPatch({ definitionMode }),
    });
  }
  return rows;
}

/**
 * The Input Action or Input Axis dropdown of an Event Input node's unwired Input Binding pin, shared by the
 * Inspector and the pin's inline editor. It edits only the binding's `Input`, keeping its other fields.
 */
export function inputEventBindingRow(
  typeId: string,
  binding: unknown,
  onChange: (binding: Record<string, unknown>) => void,
  assets: PinDefaultMapping["assetEntries"],
): PropertyRow | undefined {
  if (typeId !== "input.actionEvent" && typeId !== "input.axisEvent") return undefined;
  const action = typeId === "input.actionEvent";
  const current = binding && typeof binding === "object" ? binding as { Input?: unknown } : undefined;
  return inputTypeRow(
    current?.Input,
    (Input) => onChange({ ...current, Input }),
    assets,
    action ? "Input Action" : "Input Axis",
    [action ? "InputAction" : "InputAxis"],
  );
}

export function inputEventPropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
  assets: PinDefaultMapping["assetEntries"],
  wired: boolean,
): PropertyRow[] {
  if (typeId === "input.getAxisValue") {
    // Its Input Axis row is the pin's own; Value's dimensions are set here only while the axis is unknown.
    const input = data["default:input"] as { Asset?: string } | undefined;
    if (!wired && (assets ?? []).some((asset) => asset.type === "InputAxis" && asset.id === input?.Asset)) return [];
    return [axisDimensionsRow(data, onPatch)];
  }
  if (typeId !== "input.actionEvent" && typeId !== "input.axisEvent") return [];
  const action = typeId === "input.actionEvent";
  const binding = data["default:binding"] as { Input?: { Asset?: string } } | undefined;
  const bindingRow = wired ? undefined : inputEventBindingRow(typeId, binding, (next) => onPatch({ "default:binding": next }), assets);
  const rows: PropertyRow[] = bindingRow ? [bindingRow] : [];
  const available = (assets ?? []).filter((asset) => asset.type === (action ? "InputAction" : "InputAxis"));
  if (!action && (wired || !available.some((asset) => asset.id === binding?.Input?.Asset))) rows.push(axisDimensionsRow(data, onPatch));
  return rows;
}

/** Whether an Input Axis node's Value is a Float (1D) or a Vector2 (2D) while its axis is unknown. */
function axisDimensionsRow(data: Record<string, unknown>, onPatch: (patch: Record<string, unknown>) => void): PropertyRow {
  return {
    kind: "enum", id: "valueType", label: "Axis Dimensions",
    value: data.valueType === "2d" ? "2d" : "1d",
    options: [{ value: "1d", label: "1D" }, { value: "2d", label: "2D" }],
    onChange: (valueType) => onPatch({ valueType }),
  };
}

/** A growable pin list's count row; its limits and default come from {@link growablePinList}. */
function pinListCountRows(
  typeId: string,
  data: Record<string, unknown>,
  label: string,
  onPatch: (patch: Record<string, unknown>) => void,
): PropertyRow[] {
  const list = growablePinList(typeId);
  if (!list) return [];
  return [
    {
      kind: "number",
      id: list.property,
      label,
      value: list.count(data),
      defaultValue: list.defaultCount,
      min: list.min,
      max: list.max,
      precision: 0,
      sensitivity: 0.1,
      onChange: (value) => {
        if (!Number.isFinite(value)) return;
        onPatch({ [list.property]: Math.max(list.min, Math.min(list.max, Math.floor(value))) });
      },
    },
  ];
}

/** Make Array's **Items** and Make Map's **Pairs** rows. */
export function containerConstructorPropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
): PropertyRow[] {
  if (typeId !== "array.make" && typeId !== "map.make") return [];
  return pinListCountRows(typeId, data, typeId === "array.make" ? "Items" : "Pairs", onPatch);
}

/**
 * A numeric operator's **A Type** and **B Type** rows (**Value Type** on Negate), for each unwired
 * operand: a wired one takes its wire's type. Each lists only the types valid against the other
 * operand. A pick drops the operand's stored value, which was of the old type.
 */
export function numericOperandPropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
  wired: (pinId: string) => boolean,
): PropertyRow[] {
  const operands = numericOperands(typeId);
  return operands.flatMap((operand, index): PropertyRow[] => {
    if (wired(operand.pinId)) return [];
    const other = operands.length === 2 ? operands[1 - index] : undefined;
    const current = numericOperandType(data, operand.property);
    return [{
      kind: "enum",
      id: operand.property,
      label: other ? `${operand.pinId.toUpperCase()} Type` : "Value Type",
      value: current,
      options: numericOperandChoices(typeId, other ? numericOperandType(data, other.property) : undefined)
        .map((type) => ({ value: type, label: numericOperandTypeName(type) })),
      onChange: (value) => {
        if (value !== current && isNumericOperandType(value)) onPatch(numericOperandTypePatch(operand, value));
      },
    }];
  });
}

/** The Sequence node's **Outputs** row: how many Then outputs it runs, in order. */
export function sequencePropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
): PropertyRow[] {
  if (typeId !== "flow.sequence") return [];
  return pinListCountRows(typeId, data, "Outputs", onPatch);
}

const PRELOAD_ROWS: Readonly<Record<PreloadingNodeType, { label: string; description: string }>> = {
  "actor.spawn": {
    label: "Preload Class",
    description: "On, the picked Class loads with the graph's owner (Hard). Off, it is Soft (Load on Demand) and loads when it first spawns.",
  },
  "scene.change": {
    label: "Preload Scene",
    description: "On, the picked Scene loads with the graph's owner (Hard). Off, it is Soft (Load on Demand) and loads when the node runs.",
  },
};

/** Spawn Actor's **Preload Class** and Change Scene's **Preload Scene** row: whether what is picked on the node loads with the graph's owner. */
export function nodePreloadPropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
): PropertyRow[] {
  if (!isPreloadingNodeType(typeId)) return [];
  const setting = NODE_PRELOAD_SETTINGS[typeId];
  return [{
    kind: "boolean",
    id: setting.property,
    ...PRELOAD_ROWS[typeId],
    value: nodePreloadsPick(setting, data),
    defaultValue: true,
    onChange: (value) => onPatch({ [setting.property]: value }),
  }];
}

export function isFlowSwitchTypeId(typeId: string): boolean {
  return typeId === "flow.switchInt" || typeId === "flow.switchString";
}

/** NamedListEditor display values for Switch on Int / String cases. */
export function flowSwitchCaseListValues(
  typeId: string,
  data: Record<string, unknown>,
): string[] {
  if (typeId === "flow.switchInt") {
    return normalizeIntSwitchCases(data.cases).cases.map(String);
  }
  if (typeId === "flow.switchString") {
    return normalizeStringSwitchCases(data.cases).cases;
  }
  return [];
}

export function patchFlowSwitchCases(
  typeId: string,
  values: readonly string[],
): Record<string, unknown> {
  if (typeId === "flow.switchInt") {
    return { cases: normalizeIntSwitchCases(values).cases };
  }
  if (typeId === "flow.switchString") {
    return { cases: normalizeStringSwitchCases(values).cases };
  }
  return {};
}

/** Why a Switch cannot take `name` as another case, as its field says it; undefined when it can. */
export function flowSwitchCaseRefusal(typeId: string, cases: readonly string[], name: string): string | undefined {
  const [value] = flowSwitchCaseListValues(typeId, patchFlowSwitchCases(typeId, [name]));
  if (value === undefined) return "Enter a whole number.";
  // By its value: 01 is the case 1 another row has.
  return cases.includes(value) ? `Case "${value}" already exists.` : undefined;
}

export function connectedEnumGuidFromSerialized(
  graph: {
    nodes: ReadonlyArray<{
      id: string;
      data: Record<string, unknown>;
    }>;
    edges: ReadonlyArray<{
      source: string;
      target: string;
      sourceHandle?: string;
      targetHandle?: string;
    }>;
  },
  nodeId: string,
): string | undefined {
  const handles = new Set(["value", "a", "b", "in"]);
  for (const edge of graph.edges) {
    if (edge.target !== nodeId || !edge.targetHandle) continue;
    if (!handles.has(edge.targetHandle)) continue;
    const source = graph.nodes.find((node) => node.id === edge.source);
    if (!source) continue;
    const pins = pinsFromNodeData(source.data);
    const pin = pins.find(
      (entry) => entry.id === edge.sourceHandle || entry.name === edge.sourceHandle,
    );
    if (
      pin?.type &&
      typeof pin.type === "object" &&
      pin.type.kind === "enumRef" &&
      pin.type.guid.trim()
    ) {
      return pin.type.guid.trim();
    }
  }
  return undefined;
}

export function logNodePropertyRows(
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
): PropertyRow[] {
  return [
    {
      kind: "enum",
      id: "severity",
      label: "severity",
      value: pinDefaultAsString(data.severity) || "log",
      defaultValue: "log",
      options: [...LOG_SEVERITY_OPTIONS],
      onChange: (value) => onPatch({ severity: value }),
    },
    {
      kind: "text",
      id: "category",
      label: "category",
      value: pinDefaultAsString(data.category) || "Script",
      defaultValue: "Script",
      onChange: (value) => onPatch({ category: value }),
    },
  ];
}

const NODE_STATE_LABELS: Record<NodeEnabledState, string> = {
  enabled: "Enabled",
  disabled: "Disabled",
  developmentOnly: "Development Only",
};

/** Node State: Enabled, Disabled or Development Only, for every node that can have one. */
export function nodeStatePropertyRows(
  typeId: string,
  data: Record<string, unknown>,
  onPatch: (patch: Record<string, unknown>) => void,
): PropertyRow[] {
  if (!canSetNodeEnabledState(typeId)) return [];
  return [
    {
      kind: "enum",
      id: "nodeState",
      label: "Node State",
      value: nodeEnabledState({ typeId, properties: data }),
      defaultValue: defaultNodeEnabledState(typeId),
      options: NODE_ENABLED_STATES.map((state) => ({ value: state, label: NODE_STATE_LABELS[state] })),
      onChange: (value) => onPatch(nodeEnabledStatePatch(typeId, data, value as NodeEnabledState)),
    },
  ];
}

const PARAMETER_TYPES = new Set<ParameterValueType>([
  "string",
  "float",
  "int",
  "bool",
  "enum",
]);

export function parameterTypeFromPin(type: unknown): ParameterValueType {
  if (typeof type === "string" && PARAMETER_TYPES.has(type as ParameterValueType)) {
    return type as ParameterValueType;
  }
  if (type && typeof type === "object" && "kind" in type) {
    const kind = (type as { kind: string }).kind;
    if (PARAMETER_TYPES.has(kind as ParameterValueType)) {
      return kind as ParameterValueType;
    }
  }
  return "float";
}

export function pinTypeFromParameterType(type: ParameterValueType): PinType {
  switch (type) {
    case "string":
    case "enum":
      return STRING;
    case "int":
      return INT;
    case "bool":
      return BOOL;
    default:
      return FLOAT;
  }
}

export function executeScriptPinRows(
  rows: ReadonlyArray<{ id?: string; name: string; type?: unknown }>,
  prefix: string,
): PinListRow[] {
  return rows.map((row, index) => {
    const type = row.type && typeof row.type === "object" && "kind" in row.type
      ? row.type as PinType : pinTypeFromParameterType(parameterTypeFromPin(row.type));
    const { typeId, ...fields } = variableTypeFromPinType(type);
    return { id: row.id ?? `${prefix}-${index}`, name: row.name, type: typeId, ...fields };
  });
}

export function executeScriptPinsFromRows(rows: readonly PinListRow[]) {
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    type: pinTypeForVariable({ ...row, typeId: row.type }),
  }));
}

/**
 * Rows for saved command parameters, which have no ids. Ids are positional
 * unless `ids` carries the editor's ids from the last commit, so a rename keeps
 * its input mounted and a moved row stays selected.
 */
export function commandParameterRows(
  rows: ReadonlyArray<{
    name: string;
    type?: unknown;
    optional?: boolean;
    defaultValue?: unknown;
    enumValues?: unknown;
  }>,
  ids?: readonly string[],
): ParameterRow[] {
  return rows.map((row, index) => ({
    id: ids?.[index] ?? `cmd-${index}`,
    name: row.name,
    type: parameterTypeFromPin(row.type),
    optional: row.optional === true,
    defaultValue:
      row.defaultValue == null ? undefined : String(row.defaultValue),
    enumValues: Array.isArray(row.enumValues)
      ? row.enumValues.filter((value): value is string => typeof value === "string")
      : undefined,
  }));
}

export function commandParametersFromRows(rows: readonly ParameterRow[]): Array<{
  name: string;
  type: ParameterValueType;
  optional?: boolean;
  defaultValue?: string;
  enumValues?: string[];
}> {
  return rows.map((row) => ({
    name: row.name,
    type: row.type,
    optional: row.optional,
    defaultValue: row.defaultValue,
    enumValues: row.enumValues ? [...row.enumValues] : undefined,
  }));
}
