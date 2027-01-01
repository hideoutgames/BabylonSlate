import { isLockedEngineClassId } from "@haptic/object-model";
import { engineClassDisplayName } from "../lib/code-members";
import { useEffect, useMemo, useRef, useState, type FocusEvent } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { RUNTIME_VISIBILITY_TYPE_ID, runtimeIdentityKey, type RuntimeInspectorValue, type RuntimeObjectIdentity, type RuntimePropertyDescriptor } from "@haptic/bridge";
import {
  assetTypeLabel,
  type MaterialParameterValue,
  type SerializedTransform,
  type ViewportMode,
  holdsSearchWords,
  searchWords,
} from "@haptic/core";
import { AssetPicker, DocumentationOwnerContext, EditorReadOnlyContext, PanelFrame, PropertyGrid, SearchInput, type AssetPickerEntry, type DocumentationOwner, type PropertyRow, type ScrollMemoryBinding } from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { useRegistryState } from "../context/document-context";
import { useOptionalSceneEditing } from "../context/scene-editing-context";
import { useSimulationInspection } from "../context/simulation-inspection-context";
import type { SimulationInspectionStore } from "../services/simulation-inspection-store";
import { spatialTransformPropertyRows } from "../lib/transform-property-rows";
import { scaleLinkKey, useLinkedScale } from "../lib/linked-scale";
import {
  componentMaterialDomain,
  isMaterialSamplerTextureAsset,
  materialDomainsFromAssets,
  materialSlotPickerAssets,
  materialSlotRowState,
  materialSlotTakes,
  type MaterialDomainLookup,
} from "../lib/material-asset-filters";
import { MATERIAL_DOCUMENT_KINDS, useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { GUIDE_OWNERS } from "../lib/documentation-targets";
import { componentNamedValueRows, type NamedValueRow } from "../lib/component-choice-rows";
import { inspectNodeName } from "../lib/play-inspect-tree";
import { OVERLAY_VISIBILITY_OPTIONS } from "../lib/overlay-visibility-rows";

const MATERIAL_ASSET_TYPES = ["Material", "MaterialInstance"];
const TEXTURE_ASSET_TYPES = ["Texture"];

/** A live object's class: its class id, an engine class's display name, or the name of the asset whose own class it is (`SceneLayer:<guid>`). */
function runtimeClassLabel(classId: unknown, assets: readonly AssetPickerEntry[]): string {
  const id = String(classId ?? "Object");
  const [kind, guid] = id.split(":");
  return guid ? assets.find(asset => asset.guid === guid)?.name ?? assetTypeLabel(kind!) : isLockedEngineClassId(id) ? engineClassDisplayName(id) : id;
}

function valueLabel(value: RuntimeInspectorValue, assets: readonly AssetPickerEntry[]): string {
  if (value === null) return "None";
  if (value && typeof value === "object" && !Array.isArray(value)) {
    if (value.$runtime === "unavailable") return String(value.reason ?? "Unavailable");
    if (value.$runtime === "undefined") return "Not Set";
    if (value.$runtime === "reference" || value.$runtime === "object") return `Reference to ${runtimeClassLabel(value.classId, assets)}`;
    if (value.$runtime === "array" || value.$runtime === "map") return `${value.$runtime === "array" ? "Array" : "Map"} of ${value.length} ${value.length === 1 ? "Item" : "Items"}`;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}

function useRuntimeDraft<T>(value: T) {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const sequence = useRef(0);
  useEffect(() => { if (!focused && !pending) setDraft(value); }, [value, focused, pending]);
  const write = (next: T, request: () => Promise<unknown>) => {
    setDraft(next); setPending(true); setStatus("Pending…");
    const id = ++sequence.current;
    void request().then(() => { if (sequence.current === id) setStatus("Applied"); }, error => {
      if (sequence.current === id) setStatus(error instanceof Error ? error.message : String(error));
    }).finally(() => { if (sequence.current === id) setPending(false); });
  };
  return { draft, setDraft, write, status, pending,
    focusProps: { onFocusCapture: () => setFocused(true), onBlurCapture: (event: FocusEvent<HTMLDivElement>) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setFocused(false);
    } } };
}

function RuntimeTransformFields({ store, target, transform, mode, disabled, reason }: {
  store: SimulationInspectionStore; target: RuntimeObjectIdentity; transform: SerializedTransform;
  mode: ViewportMode; disabled: boolean; reason?: string;
}) {
  const field = useRuntimeDraft(transform);
  const update = (next: SerializedTransform, final: boolean) => field.write(next, () => store.request(
    { kind: "setTransform", target, transform: next }, final ? { final: true } : { continuous: true }));
  const linkedScale = useLinkedScale();
  const scaleKey = scaleLinkKey.runtime(target);
  const rotation = { field: scaleKey };
  const rows = spatialTransformPropertyRows("simulation-transform", mode, field.draft, next => update(next, false),
    { scaleLink: linkedScale.link(scaleKey), rotation });
  const commits = spatialTransformPropertyRows("simulation-transform", mode, field.draft, next => update(next, true), { rotation });
  for (const [index, row] of rows.entries()) {
    row.disabled = disabled;
    if (index === 0) row.description = "Pause to place a moving actor without gameplay overwriting the pose.";
    const commit = commits[index];
    if (row.kind === "number" && commit?.kind === "number") row.onCommit = commit.onChange;
    if (row.kind === "vector3" && commit?.kind === "vector3") row.onCommit = commit.onChange;
  }
  return <div {...field.focusProps}>
    <PropertyGrid title="Local Transform" rows={rows} />
    <p role="status" className="px-2 text-xs text-muted-foreground">{reason ?? field.status}</p>
  </div>;
}

function RuntimePropertyField({ descriptor, target, store, materialGuid, assets, cubeTextures, authored, materialDomain, domainOf }: {
  descriptor: RuntimePropertyDescriptor; target: RuntimeObjectIdentity; store: SimulationInspectionStore; materialGuid?: string; assets: AssetPickerEntry[];
  /** The Textures among `assets` that are cubes: a Cube Texture Parameter's row lists those, and a Texture Parameter's the others. */
  cubeTextures: ReadonlySet<string>;
  /** The property's row in the authoring Inspector, when that shows a choice or On and Off; it holds the default of an unset one. */
  authored?: NamedValueRow;
  /** The domain the selected component's Material field draws, as its Inspector row; undefined takes any Material. */
  materialDomain?: string;
  domainOf: MaterialDomainLookup;
}) {
  const field = useRuntimeDraft(descriptor.value);
  const [picker, setPicker] = useState(false);
  const [expandedValue, setExpandedValue] = useState<RuntimeInspectorValue | null>(null);
  const [nextOffset, setNextOffset] = useState<number | undefined>();
  const [valueError, setValueError] = useState<string | null>(null);
  const material = descriptor.key.startsWith("material:");
  const writable = ["live", "rebuild"].includes(descriptor.capability);
  const description = descriptor.reason ?? (descriptor.capability === "rebuild" ? "Changing this property rebuilds its runtime resource." : undefined);
  const send = (value: RuntimeInspectorValue, final = true) => field.write(value, async () => {
    if (material) {
      if (!materialGuid) throw new Error("The selected component's material identity is unavailable on this page.");
      return store.request({ kind: "setMaterialParameter", target, materialGuid, parameter: descriptor.key.slice(9), value: value as MaterialParameterValue }, final ? { final: true } : { continuous: true });
    }
    return store.request({ kind: "setProperty", target, property: descriptor.key, value }, final ? { final: true } : { continuous: true });
  });
  const colorFinalRef = useRef<(() => void) | null>(null);
  const colorTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const finishColor = () => {
    clearTimeout(colorTimerRef.current); colorTimerRef.current = undefined;
    const commit = colorFinalRef.current; colorFinalRef.current = null; commit?.();
  };
  useEffect(() => () => { clearTimeout(colorTimerRef.current); colorFinalRef.current?.(); }, []);
  const sendColor = (value: RuntimeInspectorValue) => {
    send(value, false);
    colorFinalRef.current = () => send(value, true);
    clearTimeout(colorTimerRef.current);
    colorTimerRef.current = setTimeout(finishColor, 150);
  };
  const draft = field.draft;
  const unset = draft !== null && typeof draft === "object" && !Array.isArray(draft) && draft.$runtime === "undefined";
  const raw = unset && authored && !authored.mixed ? authored.value : draft;
  const materialValue = material && raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  const value = materialValue ? materialValue.kind === "texture" ? materialValue.textureAssetGuid : materialValue.value : raw;
  const wrap = (next: RuntimeInspectorValue): RuntimeInspectorValue => materialValue
    ? materialValue.kind === "texture" ? { kind: "texture", textureAssetGuid: next } : { kind: materialValue.kind!, value: next }
    : next;
  const base = { id: `simulation-${descriptor.key}`, label: descriptor.name, disabled: !writable, description };
  const assetType = descriptor.key === "materialGuid" ? "Material" : descriptor.typeId === "material:texture" || descriptor.typeId === "material:textureCube" ? "Texture" : null;
  // A Material field lists, pastes and accepts only Materials of the domain it draws, as in the Inspector.
  const slotDomain = assetType === "Material" ? materialDomain : undefined;
  let row: PropertyRow;
  if (assetType && (value === null || typeof value === "string")) {
    const selected = assets.find(asset => asset.guid === value);
    row = { ...base, kind: "asset", value: value as string | null, displayLabel: selected?.name, displayType: selected?.type,
      onPick: () => setPicker(true), onChange: next => send(wrap(next)),
      ...materialSlotRowState(slotDomain, value as string | null, domainOf) };
  } else if (descriptor.typeId === "material:color" && Array.isArray(value) && value.length === 4 && value.every(item => typeof item === "number")) {
    row = { ...base, kind: "color4", value: value as [number, number, number, number], onChange: next => sendColor(wrap(next)) };
  } else if ((descriptor.typeId === "material:vec2" || descriptor.typeId === "material:vec3") && Array.isArray(value) &&
    value.every(item => typeof item === "number")) {
    // Material vectors travel as arrays of their width.
    const width = descriptor.typeId === "material:vec2" ? 2 : 3;
    const [x = 0, y = 0, z = 0] = value as number[];
    const encode = (next: readonly number[]) => wrap(next.slice(0, width) as RuntimeInspectorValue);
    row = { ...base, kind: "vector3", value: [x, y, z], axes: ["X", "Y", "Z"].slice(0, width),
      onChange: next => send(encode(next), false), onCommit: next => send(encode(next)) };
  } else if (["color", "particle:color"].includes(descriptor.typeId) && value && typeof value === "object" && !Array.isArray(value) &&
    typeof value.x === "number") {
    // Colors travel as X, Y, Z, W records; one without a W, such as a Light's, has no alpha.
    const rgb: [number, number, number] = [value.x, Number(value.y), Number(value.z)];
    row = value.w === undefined
      ? { ...base, kind: "color", value: rgb, onChange: ([x, y, z]) => sendColor({ x, y, z }) }
      : { ...base, kind: "color4", value: [...rgb, Number(value.w)], onChange: ([x, y, z, w]) => sendColor({ x, y, z, w }) };
  } else if (descriptor.typeId === RUNTIME_VISIBILITY_TYPE_ID && typeof value === "string") {
    // A Scene Layer element's Visibility, as its Inspector row offers it.
    row = { ...base, kind: "enum", value, options: OVERLAY_VISIBILITY_OPTIONS, verbatim: true, onChange: next => send(next) };
  } else if (typeof value === "string" && authored?.kind === "enum" && authored.options.some(option => option.value === value)) {
    row = { ...base, kind: "enum", value, options: authored.options, verbatim: authored.verbatim, onChange: next => send(next) };
  } else if (descriptor.typeId === "asset" && typeof value === "string") {
    row = { ...base, kind: "text", value: assets.find(asset => asset.guid === value)?.name ?? value, readOnly: true, disabled: false, onChange: () => {} };
  } else if (typeof value === "number") {
    row = { ...base, kind: "number", value, onChange: next => send(wrap(next), false), onCommit: next => send(wrap(next), true) };
  } else if (typeof value === "boolean") {
    row = { ...base, kind: "boolean", value, onChange: next => send(wrap(next)) };
  } else if (typeof value === "string") {
    row = { ...base, kind: "text", value, readOnly: !writable, disabled: false,
      onChange: next => field.setDraft(wrap(next)), onCommit: next => send(wrap(next)) };
  } else {
    const vector = value && typeof value === "object" && !Array.isArray(value) && ["vec2", "vec3", "vec4", "quat", "particle:vec2", "particle:vec3"].includes(descriptor.typeId) ? value : null;
    if (vector && typeof vector.x === "number" && typeof vector.y === "number") {
      const count = typeof vector.w === "number" ? 4 : typeof vector.z === "number" ? 3 : 2;
      const encode = (next: [number, number, number] | [number, number, number, number]) => Object.fromEntries(["x", "y", "z", "w"].slice(0, count).map((key, index) => [key, next[index]!])) as RuntimeInspectorValue;
      row = { ...base, kind: "vector3", value: count === 4 ? [vector.x, vector.y, Number(vector.z), Number(vector.w)] : [vector.x, vector.y, Number(vector.z ?? 0)], axes: ["X", "Y", "Z", "W"].slice(0, count), onChange: next => send(encode(next), false), onCommit: next => send(encode(next)) };
    } else row = { ...base, kind: "text", disabled: false, readOnly: true, value: valueLabel(raw, assets), onChange: () => {} };
  }
  const controlWritable = writable && !(row.kind === "text" && row.readOnly);
  const capabilityLabel = !controlWritable ? descriptor.capability === "restart" ? "Restart Required"
    : writable ? "Value inspection only for this type." : "Read-only" : null;
  const canExpand = raw !== null && typeof raw === "object" && !material && descriptor.container && descriptor.container !== "single";
  const expand = async (offset = 0) => {
    try {
      const result = await store.request({ kind: "value", target, property: descriptor.key, offset });
      if (result.payload?.kind === "value") { setExpandedValue(result.payload.value); setNextOffset(result.payload.nextOffset); setValueError(null); }
    } catch (error) { setValueError(String(error)); }
  };
  return <div {...field.focusProps} onPointerUpCapture={finishColor}
    onBlurCapture={event => { field.focusProps.onBlurCapture(event); finishColor(); }}>
    <PropertyGrid rows={[row]} />
    <p role="status" className="px-2 text-xs text-muted-foreground">{field.status ?? capabilityLabel}</p>
    {canExpand ? <Button size="sm" variant="ghost" onClick={() => { if (expandedValue) setExpandedValue(null); else void expand(); }}>{expandedValue ? "Close Value" : "Inspect Value"}</Button> : null}
    {expandedValue ? <div className="px-2"><pre className="max-h-48 overflow-auto whitespace-pre-wrap text-xs">{JSON.stringify(expandedValue, null, 2)}</pre><p className="text-xs text-muted-foreground">Last requested value; it does not poll while expanded.</p>{nextOffset !== undefined ? <Button size="sm" variant="outline" onClick={() => void expand(nextOffset)}>Next Value Page</Button> : null}</div> : null}
    {valueError ? <p role="status" className="px-2 text-xs text-destructive">{valueError}</p> : null}
    {assetType ? <AssetPicker open={picker} onOpenChange={setPicker} assets={assetType === "Texture" ? assets.filter(({ guid }) => cubeTextures.has(guid) === (descriptor.typeId === "material:textureCube")) : materialSlotPickerAssets(slotDomain, assets, domainOf)}
      allowedTypes={assetType === "Material" ? MATERIAL_ASSET_TYPES : TEXTURE_ASSET_TYPES} createTypes={[]} title={descriptor.typeId === "material:textureCube" ? "Pick Cube Texture" : `Pick ${assetTypeLabel(assetType)}`}
      onPick={guid => { if (!materialSlotTakes(slotDomain, guid, domainOf)) return; send(wrap(guid)); setPicker(false); }} /> : null}
  </div>;
}

export function SimulationInspector({ store, panel, scrollView }: {
  store: SimulationInspectionStore;
  panel: IDockviewPanelProps;
  /** Binds a view key to the hosting Inspector's scroll memory. */
  scrollView?: (key: string | null) => ScrollMemoryBinding;
}) {
  const state = useSimulationInspection(store, panel, "selection");
  const { assetRegistry, registryEpoch } = useRegistryState();
  const assets = useMemo(() => {
    void registryEpoch;
    return (assetRegistry?.list() ?? []).map(asset => ({ guid: asset.header.guid, name: asset.header.name, type: asset.header.type, path: asset.path }));
  }, [assetRegistry, registryEpoch]);
  const cubeTextures = useMemo(() => {
    void registryEpoch;
    return new Set((assetRegistry?.list() ?? []).filter(({ header }) => isMaterialSamplerTextureAsset(header, true)).map(({ header }) => header.guid));
  }, [assetRegistry, registryEpoch]);
  // An open Material tab's unsaved domain wins over its saved header.
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const materialDomains = useMemo(() => {
    void registryEpoch;
    return materialDomainsFromAssets(assetRegistry?.list() ?? [], materialDocuments);
  }, [assetRegistry, materialDocuments, registryEpoch]);
  const domainOf = useMemo<MaterialDomainLookup>(() => guid => materialDomains[guid], [materialDomains]);

  const mode = useOptionalSceneEditing()?.viewportMode ?? "3d";
  const [search, setSearch] = useState("");
  const selection = state.selection;
  const identity = state.selected ? runtimeIdentityKey(state.selected) : null;
  const selectedRow = state.rows.find(row => runtimeIdentityKey(row.identity) === identity);
  const materialGuid = selection?.materialGuid ?? selection?.properties.find(property => property.key === "materialGuid")?.value;
  // A component's properties are its settings, documented as in Edit mode; the rest is the Simulation Inspector's own.
  const componentClassId = selection?.target.componentGuid ? selection.classId : null;
  const authoredRows = useMemo(() => selection && componentClassId
    ? componentNamedValueRows("simulation", { id: "component", classId: componentClassId, 
        // Plain values only: a runtime placeholder (`$runtime`) is no setting the rows could read.
        properties: Object.fromEntries(selection.properties.filter(property => property.value === null || typeof property.value !== "object").map(property => [property.key, property.value])) })
    : null, [selection, componentClassId]);
  const propertyDocumentation = useMemo<DocumentationOwner>(
    () => componentClassId ? { kind: "component", classId: componentClassId } : GUIDE_OWNERS.simulationInspector,
    [componentClassId],
  );
  return <PanelFrame data-testid="simulation-inspector" scrollMemory={scrollView?.(`runtime:${identity ?? ""}`)}>
    <div className="p-2"><SearchInput value={search} onChange={setSearch} placeholder="Search Runtime Properties" /></div>
    <p className="px-2 pb-2 text-xs text-muted-foreground">{selectedRow ? `${inspectNodeName({ label: selectedRow.name || selectedRow.classId, classId: selectedRow.classId })}, tick ${state.tickIndex}` : state.selected ? "Selected Runtime Object" : "Select a runtime object in the Outliner or viewport."}</p>
    {state.selectionError ? <p role="status" className="p-2 text-xs text-destructive">{state.selectionError}</p> : null}
    {selection ? <EditorReadOnlyContext.Provider value={false}><div key={identity} className="space-y-2 pb-2">
      {!search ? <DocumentationOwnerContext.Provider value={GUIDE_OWNERS.simulationInspector}>
        <RuntimeTransformFields store={store} target={selection.target} transform={selection.transform} mode={mode}
          disabled={selection.transformCapability !== "live"} reason={selection.transformReason} />
      </DocumentationOwnerContext.Provider> : null}
      <DocumentationOwnerContext.Provider value={propertyDocumentation}>
      {selection.properties.filter(property => holdsSearchWords(`${property.name} ${property.typeId}`.toLowerCase(), searchWords(search))).map(descriptor =>
        <RuntimePropertyField key={descriptor.key} descriptor={descriptor} target={selection.target} store={store} assets={assets} cubeTextures={cubeTextures} authored={authoredRows?.get(descriptor.key)}
          materialGuid={typeof materialGuid === "string" ? materialGuid : undefined} materialDomain={componentMaterialDomain(selection.classId)} domainOf={domainOf} />)}
      </DocumentationOwnerContext.Provider>
      {selection.nextOffset !== undefined ? <Button size="sm" variant="outline" className="mx-2" onClick={store.loadMoreProperties}>Next Property Page</Button> : null}
      {state.selectionOffset > 0 ? <Button size="sm" variant="ghost" className="mx-2" onClick={store.firstProperties}>First Property Page</Button> : null}
    </div></EditorReadOnlyContext.Provider> : state.selected && !state.selectionError ? <p role="status" className="p-2 text-xs">Loading Selection…</p> : null}
  </PanelFrame>;
}
