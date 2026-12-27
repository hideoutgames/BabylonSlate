import { useEffect, useMemo, useState } from "react";
import type { EnumMemberChoices } from "../lib/graph-inspector";
import { AssetPicker, ClassPicker, DisclosureSection, DocumentationOwnerContext, EntryListEditor, InheritanceReset, PropertyGrid, classRowIdentity, humanizePropertyLabel, walkAncestry, type ClassPickerEntry, type PropertyRow } from "@haptic/editor-kit";
import { isClassAssetType, normalizeOverlayVisibility, parseMapDefaultEntries, sceneLayerActorSwitcherStartIndex, storedOverlayVisibility, type GraphClassMember, type SerializedGraph } from "@haptic/core";
import { Field, FieldDescription, FieldError, FieldLabel } from "@haptic/ui/components/field";
import { useDocumentActions, useRegistryState } from "../context/document-context";
import { useEditorSessionState, useSwitcherPreviewEntries } from "../context/editor-session-state-context";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { nextMapKey, useMapKeyEdits } from "../lib/map-default-keys";
import { overlayVisibilityRow } from "../lib/overlay-visibility-rows";
import { jsonEqual } from "../lib/component-overrides";
import { withoutOverride } from "../lib/override-row";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import { subclassClassEntries } from "../lib/component-property-rows";
import { classIdFromClassAsset, classParentLookup } from "../lib/content-browser-helpers";
import { collectEnumMembers, variableDefaultPropertyRows } from "../lib/graph-inspector";
import { danglingVariableValueRows, valueFitsVariable, valueTypeMismatchMessage } from "../lib/class-variable-value-rows";
import { collectGraphTypeAssets, typeSchemasFromGraphAssets } from "../lib/logic-graph-document";

/** Open type tabs override saved Structures, Enums and Data Definitions. */
const TYPE_KINDS = ["structure", "enum", "data-definition"] as const;
const CLASS_KINDS = ["graph"] as const;

/** An entry as documents store it: engine values in `defaults`, its Class variables' values in `variables` by member id. */
type SwitcherEntry = { classId: string; defaults: Record<string, unknown>; variables?: Record<string, unknown> };
const recordOf = (value: unknown): Record<string, unknown> | undefined => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
function entriesFrom(value: unknown): SwitcherEntry[] {
  return Array.isArray(value) ? value.flatMap((entry): SwitcherEntry[] => {
    if (typeof entry === "string") return [{ classId: entry, defaults: {} }];
    const record = recordOf(entry);
    if (!record || typeof record.classId !== "string") return [];
    const variables = recordOf(record.variables);
    return [{ classId: record.classId, defaults: recordOf(record.defaults) ?? {}, ...(variables && Object.keys(variables).length ? { variables } : {}) }];
  }) : [];
}

/** Where a Switcher's Preview Entry is kept: its document and its id there (a Scene Layer actor's, or a Class's Prefab Root). */
export type SwitcherPreviewTarget = { documentId: string; switcherId: string };

/**
 * Shared actor and prefab switcher authoring with inherited Class variable defaults. With `preview`, a Preview Entry
 * row chooses the entry the viewport draws: editor-only session state that never reaches the document or Play.
 * `ownDefaults`: `properties` are the Class's own (the Class window), which follow its parent Class.
 */
export function SceneLayerSwitcherFields({ properties: authoredProperties, classId, ownDefaults = false, preview, onChange }: { properties: Record<string, unknown>; classId?: string; ownDefaults?: boolean; preview?: SwitcherPreviewTarget; onChange: (properties: Record<string, unknown>) => void }) {
  const { loadGraphDocument } = useDocumentActions();
  const { assetRegistry, registryEpoch } = useRegistryState();
  const typeDocuments = useOpenDocumentsOfKinds(TYPE_KINDS);
  const classDocuments = useOpenDocumentsOfKinds(CLASS_KINDS);
  const [picking, setPicking] = useState<number | null>(null);
  const assets = useMemo(() => { void registryEpoch; return assetRegistry?.list() ?? []; }, [assetRegistry, registryEpoch]);
  const classes = useMemo(() => subclassClassEntries("SceneLayerActor", assets), [assets]);
  const parentOf = useMemo(() => classParentLookup(assets), [assets]);
  const classAssets = useMemo(() => assets.filter(asset => isClassAssetType(asset.header.type)), [assets]);
  const classGuids = useMemo(() => new Map(classAssets.map(asset => [classIdFromClassAsset(asset), asset.header.guid] as const)), [classAssets]);
  // Content Browser names (`Card B`), not class ids (`Card_B`), for the Preview Entry choices.
  const classNames = useMemo(() => new Map(classAssets.map(asset => [classIdFromClassAsset(asset), asset.header.name] as const)), [classAssets]);
  const sessionState = useEditorSessionState();
  const previewEntries = useSwitcherPreviewEntries(preview?.documentId);
  const [graphs, setGraphs] = useState<Record<string, SerializedGraph>>({});
  const [error, setError] = useState<string | null>(null);
  const ancestry = walkAncestry(classId ?? "SceneLayerActorSwitcher", parentOf).slice(ownDefaults ? 1 : 0);
  const inheritedProperties = Object.assign({}, ...[...ancestry].reverse().map(id => graphs[id]?.actorDefaults?.properties ?? {})) as Record<string, unknown>;
  const properties: Record<string, unknown> = { ...inheritedProperties, ...authoredProperties };
  /** How a property follows the project Class it comes from, until this switcher has its own; an engine Class gives none. */
  const inheritance = (key: "initialIndex" | "sceneLayerActors") => !ancestry.some(id => classGuids.has(id)) ? undefined : ({
    overridden: authoredProperties[key] !== undefined,
    onReset: () => onChange(withoutOverride(authoredProperties, key)),
  });
  const entries = entriesFrom(properties.sceneLayerActors);
  // Play starts on Initial Index (the first entry when unset); one out of range shows nothing, as -1 does.
  const startIndex = sceneLayerActorSwitcherStartIndex(properties);
  const playStart = typeof startIndex === "number" && Number.isInteger(startIndex) && startIndex >= 0 && startIndex < entries.length ? startIndex : -1;
  const stored = preview ? previewEntries.get(preview.switcherId) : undefined;
  const previewed = stored !== undefined && stored >= -1 && stored < entries.length ? stored : playStart;
  const className = (id: string) => classNames.get(id) ?? id;
  const entryClassIds = [...entries.map(entry => entry.classId), ...(classId ? [classId] : [])].join("\n");
  const schemas = useMemo(() => typeSchemasFromGraphAssets(collectGraphTypeAssets({ assets, openDocuments: typeDocuments })), [assets, typeDocuments]);
  const enumMembers = useMemo(() => collectEnumMembers(typeDocuments, assets), [assets, typeDocuments]);
  useEffect(() => {
    let active = true;
    setError(null);
    const ids = new Set(entryClassIds.split("\n").flatMap(id => walkAncestry(id, parentOf)));
    void Promise.all(assets.filter(asset => asset.header.type === "Class" && ids.has(classIdFromClassAsset(asset))).map(async asset => {
      const open = classDocuments.find(doc => doc.ref.path === asset.path);
      return [classIdFromClassAsset(asset), open ? open.content as SerializedGraph : await loadGraphDocument(asset.path)] as const;
    })).then(results => { if (active) setGraphs(Object.fromEntries(results.filter((entry): entry is readonly [string, SerializedGraph] => entry[1] !== null))); }).catch(reason => { if (active) setError(reason instanceof Error ? reason.message : "Unable to load Class defaults."); });
    return () => { active = false; };
  }, [assets, classDocuments, entryClassIds, loadGraphDocument, parentOf]);
  // `properties` shows inherited Class defaults; an edit stores only its own field.
  const changeEntries = (sceneLayerActors: SwitcherEntry[]) => onChange({ ...authoredProperties, sceneLayerActors });
  return <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.sceneLayerSwitcher}><Field className="p-2" data-testid="scene-layer-switcher-fields">
    <div className="flex min-w-0 items-center gap-1">
      <FieldLabel className="min-w-0 flex-1">Scene Layer Actors</FieldLabel>
      <InheritanceReset name="Scene Layer Actors" inheritance={inheritance("sceneLayerActors")} />
    </div>
    <PropertyGrid density="compact" rows={[{ kind: "number", id: "switcher-initial-index", label: "Initial Index", inherits: inheritance("initialIndex") !== undefined, ...inheritance("initialIndex"), value: typeof properties.initialIndex === "number" ? properties.initialIndex : 0, min: -1, max: Math.max(0, entries.length - 1), precision: 0, sensitivity: 1, description: "Zero selects the first entry. Use -1 to start empty.", onChange: initialIndex => onChange({ ...authoredProperties, initialIndex: Math.trunc(initialIndex) }) },
      ...(preview && entries.length > 0 ? [{
        kind: "enum" as const, id: "switcher-preview-entry", label: "Preview Entry", value: String(previewed), verbatim: true,
        description: "The entry the viewport shows. Play still starts with Initial Index.",
        options: [{ value: "-1", label: "None" }, ...entries.map((entry, index) => ({ value: String(index), label: `Actor ${index + 1}: ${className(entry.classId)}` }))],
        // The Play-start entry is the default, kept unstored so that it follows Initial Index.
        onChange: (value: string) => sessionState.savePreviewEntry(preview.documentId, preview.switcherId, Number(value) === playStart ? undefined : Number(value)),
      }] : [])]} />
    <EntryListEditor items={entries} inheritance={inheritance("sceneLayerActors")} onChange={changeEntries} onAdd={() => setPicking(entries.length)} addLabel="Add Scene Layer Actor" touchAdaptive data-testid="switcher-entries"
      renderItemHeader={({ item, index }) => <PropertyGrid density="compact" rows={[{ kind: "asset", id: `switcher-class-${index}`, label: `Actor ${index + 1} Class`, value: item.classId, openGuid: classGuids.get(item.classId) ?? null, ...classRowIdentity({ id: item.classId, name: className(item.classId) }), onPick: () => setPicking(index), onChange: () => {} }]} />}
      renderItem={({ item, index, onChange: update }) => {
        const variables = new Map<string, GraphClassMember>();
        for (const id of walkAncestry(item.classId, parentOf).reverse()) for (const member of graphs[id]?.members ?? []) if (member.kind === "variable" && !member.functionId) variables.set(member.propertyKey ?? member.id, member);
        return <SwitcherDefaults index={index} entry={item} className={className(item.classId)} loaded={walkAncestry(item.classId, parentOf).some(id => graphs[id])} members={[...variables.values()]} schemas={schemas} enumMembers={enumMembers} classes={subclassClassEntries("Object", assets)} assets={assets.map(asset => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path }))} onChange={update} />;
      }} />
    {error ? <FieldError>{error}</FieldError> : null}
    {entries.length === 0 ? <FieldDescription>Add the Scene Layer Actor classes available to this switcher.</FieldDescription> : null}
    <ClassPicker open={picking !== null} onOpenChange={open => { if (!open) setPicking(null); }} classes={classes} createBaseClass="SceneLayerActor" allowNone={false} title="Pick Scene Layer Actor Class" onPick={classId => { if (!classId || picking === null) return; const next = [...entries]; next[picking] = entries[picking]?.classId === classId ? entries[picking]! : { classId, defaults: {} }; changeEntries(next); setPicking(null); }} data-testid="switcher-class-picker" />
  </Field></DocumentationOwnerContext.Provider>;
}

/**
 * An entry's Defaults: its Name and Visibility (engine values, `defaults`) and its Class variables' values, stored by
 * member id in `variables` (an engine variable by its property key in `defaults`). A value whose variable was deleted is
 * kept and shown as **Unknown Variable**; one its retyped variable no longer takes is flagged, and the game uses the
 * default.
 */
function SwitcherDefaults({ index, entry, className, loaded, members, schemas, enumMembers, classes, assets, onChange }: { index: number; entry: SwitcherEntry; className: string; loaded: boolean; members: GraphClassMember[]; schemas: ReturnType<typeof typeSchemasFromGraphAssets>; enumMembers: EnumMemberChoices; classes: ClassPickerEntry[]; assets: Array<{ guid: string; name: string; type: string; path: string }>; onChange: (entry: SwitcherEntry) => void }) {
  const [open, setOpen] = useState(false);
  const { defaults } = entry;
  const stored = entry.variables ?? {};
  const withEntry = (next: Partial<SwitcherEntry>): SwitcherEntry => {
    const merged = { ...entry, ...next };
    if (!merged.variables || Object.keys(merged.variables).length === 0) delete merged.variables;
    return merged;
  };
  const setDefaults = (next: Record<string, unknown>) => onChange(withEntry({ defaults: next }));
  /** A member's stored value, and how to write it: by member id, or an engine variable by its property key. */
  const valueOf = (member: GraphClassMember) => member.propertyKey
    ? (Object.hasOwn(defaults, member.propertyKey) ? defaults[member.propertyKey] : member.defaultValue)
    : (Object.hasOwn(stored, member.id) && valueFitsVariable(member, stored[member.id]) ? stored[member.id] : member.defaultValue);
  const write = (member: GraphClassMember) => (value: unknown) => {
    // Its Class's default again is no value of its own.
    const follows = jsonEqual(value, member.defaultValue);
    if (member.propertyKey) {
      const next = { ...defaults, [member.propertyKey]: value };
      return setDefaults(follows ? withoutOverride(next, member.propertyKey) : next);
    }
    const variables = { ...stored, [member.id]: value };
    onChange(withEntry({ variables: follows ? withoutOverride(variables, member.id) : variables }));
  };
  const listInheritance = (member: GraphClassMember) => ({
    overridden: !jsonEqual(valueOf(member), member.defaultValue),
    onReset: () => write(member)(member.defaultValue),
  });
  const misfit = (member: GraphClassMember) => !member.propertyKey && Object.hasOwn(stored, member.id) && !valueFitsVariable(member, stored[member.id])
    ? valueTypeMismatchMessage(`Actor ${index + 1}`, member, stored[member.id], schemas) : undefined;
  const [pick, setPick] = useState<{ kind: "asset" | "class"; constraint: string; change: (value: string | null) => void } | null>(null);
  const scalarRows = (member: GraphClassMember, value: unknown, change: (value: unknown) => void, suffix = ""): PropertyRow[] => {
    // A pick writes through the row that asked, so a Structure field keeps the rest of the value.
    const pickFor = (kind: "asset" | "class") => (rowId: string, constraint: string) => setPick({ kind, constraint, change: (picked) => {
      const row = built.find(entry => entry.id === rowId);
      if (row?.kind === "asset") row.onChange(picked);
    } });
    const built = variableDefaultPropertyRows(member.typeId ?? "string", value, change, {
      schemas, enumMembers, typeClassId: member.typeClassId, label: humanizePropertyLabel(member.name), pinId: `${index}-${member.id}${suffix}`,
      assetEntries: assets.map(asset => ({ id: asset.guid, name: asset.name, type: asset.type })), classEntries: classes,
      onPickAsset: pickFor("asset"), onPickClass: pickFor("class"),
    });
    return built;
  };
  const rows: PropertyRow[] = [
    { kind: "text", id: `switcher-default-name-${index}`, label: "Name", value: typeof defaults.name === "string" ? defaults.name : "", onChange: name => setDefaults({ ...defaults, name }) },
    // The Visibility its actor starts with, stored only when it is not Visible, as an actor's own.
    overlayVisibilityRow(`switcher-default-visibility-${index}`, [normalizeOverlayVisibility(defaults.visibility)], (state) => {
      const rest = { ...defaults };
      delete rest.visibility;
      delete rest.visible;
      const stored = storedOverlayVisibility(state);
      setDefaults(stored ? { ...rest, visibility: stored } : rest);
    }),
    ...members.filter(member => !member.container || member.container === "single").flatMap(member => {
      const error = misfit(member);
      // What each row shows of the Class's default: a Vector's axes, a Structure's own field.
      const followed = new Map(scalarRows(member, member.defaultValue, () => undefined).map(row => [row.id, "value" in row ? row.value : undefined]));
      return scalarRows(member, valueOf(member), write(member)).map(row => ({ ...row, defaultValue: followed.get(row.id), inherits: true, ...(error ? { error } : {}) } as PropertyRow));
    }),
    // Values of deleted variables, once the entry's Class is read (before that every id would look unknown).
    ...(loaded ? danglingVariableValueRows({ idPrefix: `switcher-${index}`, className, variables: members, stored, update: (memberId) => {
      const rest = { ...stored };
      delete rest[memberId];
      onChange(withEntry({ variables: rest }));
    } }) : []),
  ];
  return <DisclosureSection data-testid={`switcher-defaults-${index}`} title="Defaults" open={open} onOpenChange={setOpen}>
    <PropertyGrid density="compact" rows={rows} />
    {members.filter(member => member.container === "array").map(member => {
      const raw = valueOf(member), items = Array.isArray(raw) ? raw : [];
      return <EntryListEditor key={member.id} title={humanizePropertyLabel(member.name)} inheritance={listInheritance(member)} items={items} onChange={write(member)} onCreate={() => member.typeId === "bool" ? false : member.typeId === "int" || member.typeId === "float" ? 0 : ""} addLabel="Add Default Item" renderItem={({ item, index: itemIndex, onChange: update }) => <PropertyGrid density="compact" rows={scalarRows(member, item, update, `-${itemIndex}`)} />} />;
    })}
    {members.filter(member => member.container === "map").map(member =>
      <SwitcherMapDefault key={member.id} member={member} entries={parseMapDefaultEntries(valueOf(member))} inheritance={listInheritance(member)} enumMembers={enumMembers} onChange={write(member)} rowsOf={scalarRows} />)}
    <AssetPicker open={pick?.kind === "asset"} onOpenChange={value => { if (!value) setPick(null); }} assets={assets} allowedTypes={pick?.constraint && pick.constraint !== "Asset" ? [pick.constraint] : undefined} allowNone onPick={value => { pick?.change(value); setPick(null); }} />
    <ClassPicker open={pick?.kind === "class"} onOpenChange={value => { if (!value) setPick(null); }} classes={classes.filter(entry => !pick?.constraint || entry.ancestry?.includes(pick.constraint) || entry.id === pick.constraint)} allowNone onPick={value => { pick?.change(value); setPick(null); }} />
  </DisclosureSection>;
}

/** A Map variable's Default entries: a key another entry has is refused (`useMapKeyEdits`). */
function SwitcherMapDefault({ member, entries, inheritance, enumMembers, onChange, rowsOf }: {
  member: GraphClassMember; entries: ReturnType<typeof parseMapDefaultEntries>; inheritance: { overridden: boolean; onReset: () => void }; enumMembers: EnumMemberChoices;
  onChange: (value: unknown) => void; rowsOf: (member: GraphClassMember, value: unknown, change: (value: unknown) => void, suffix?: string) => PropertyRow[];
}) {
  const keys = useMapKeyEdits(entries);
  const seed = (typeId: string | undefined) => typeId === "bool" ? false : typeId === "int" || typeId === "float" ? 0 : "";
  const keyMember = { ...member, name: "Key", typeId: member.keyTypeId ?? "string", typeClassId: member.keyTypeClassId };
  return <EntryListEditor title={humanizePropertyLabel(member.name)} inheritance={inheritance} items={entries} onChange={onChange} addLabel="Add Default Entry"
    onCreate={() => ({ key: nextMapKey(keyMember, entries, enumMembers, seed(keyMember.typeId)), value: seed(member.typeId) })}
    renderItem={({ item, index, onChange: update }) => <PropertyGrid density="compact" rows={[
      ...keys.rows(index, rowsOf(keyMember, item.key, keys.change(index, key => update({ ...item, key })), `-${index}-key`)),
      ...rowsOf({ ...member, name: "Value" }, item.value, value => update({ ...item, value }), `-${index}-value`),
    ]} />} />;
}
