import { useState, type ReactNode } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { createActor, LANDSCAPE_DEFAULT_SIZE, DEFAULT_FOLIAGE_CULL_DISTANCE, DEFAULT_FOLIAGE_FADE_RANGE, DEFAULT_FOLIAGE_SHADOW_DISTANCE, MAX_FOLIAGE_DISTANCE, MAX_FOLIAGE_FADE_RANGE, applyFoliageModelEdit, foliageInstanceCount, identitySerializedTransform, normalizeSerializedLandscapeProperties, parseFoliageProperties, parseLandscapeProperties, resizeLandscape, serializeLandscapeProperties, type SerializedScene, type FoliageGroup, type SerializedComponent } from "@haptic/core";
import { nextCopyName } from "@haptic/assets";
import { AssetPicker, PanelFrame, PropertyGrid, PropertySectionTitle, ToolbarStrip, TreeView, TypeVisualIcon, resolveTypeVisual } from "@haptic/editor-kit";
import { usePhoneTouchSizing } from "../shell/use-platform-layout";
import { Alert, AlertDescription } from "@haptic/ui/components/alert";
import { Badge } from "@haptic/ui/components/badge";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@haptic/ui/components/empty";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@haptic/ui/components/select";
import { CopyPlusIcon, MountainIcon, PlusIcon, ScanIcon, Trash2Icon, TreesIcon } from "lucide-react";
import { IconActionButton } from "../components/icon-action-button";
import { EditButton } from "../components/edit-button";
import { withoutSceneActors } from "../lib/place-actors";
import { foliageBrushRows, foliagePlacementRows, landscapeBrushRows } from "../lib/scene-brush-rows";
import { LANDSCAPE_TOOL_LABELS, FOLIAGE_TOOL_LABELS } from "../lib/scene-brush-tools";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import {
  MATERIAL_DOCUMENT_KINDS,
  useOpenDocumentsOfKinds,
} from "../lib/use-open-documents-of-kinds";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useSceneEditing } from "../context/scene-editing-context";
import { useSceneTools } from "../context/scene-tools-context";
import { isMaterialAssetType, materialDomainsFromAssets } from "../lib/content-browser-helpers";
import { materialDomainMatches, materialSlotRowState } from "../lib/material-asset-filters";
import { landscapeCellSizeDescription, landscapeSize } from "../lib/landscape-property-rows";
import { WORLD_LENGTH_ROW } from "../lib/component-property-row-helpers";

const NEW_LANDSCAPE_CELLS = 64;
const MODEL_VISUAL = resolveTypeVisual({ assetType: "Model" });

function useEnvironmentScene() {
  const { documentId } = useDocumentWorkspace();
  const { applySceneChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const scene = doc?.ref.kind === "scene" ? doc.content as SerializedScene : null;
  return { scene, documentId, assetRegistry, commit: (next: SerializedScene) => applySceneChange(documentId, next) };
}

function environmentEntries(scene: SerializedScene | null, classId: string) {
  return scene?.actors.flatMap((actor) => actor.components.filter((c) => c.classId === classId).map((component) => ({ actor, component, id: `${actor.id}/${component.id}` }))) ?? [];
}

function foliageInstances(component: SerializedComponent) {
  return foliageInstanceCount(parseFoliageProperties(component.properties));
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

function EnvironmentEmpty({ icon, title, children, testId }: { icon: ReactNode; title: string; children: ReactNode; testId?: string }) {
  return <Empty className="flex-1 gap-3 p-4" data-testid={testId}>
    <EmptyHeader>
      <EmptyMedia variant="icon">{icon}</EmptyMedia>
      <EmptyTitle>{title}</EmptyTitle>
      <EmptyDescription>{children}</EmptyDescription>
    </EmptyHeader>
  </Empty>;
}

function ToolBadge({ label, testId }: { label: string; testId: string }) {
  return <Badge variant="secondary" className="font-normal" data-testid={testId}>{label}</Badge>;
}

export function LandscapeOutlinerPanel(_props: IDockviewPanelProps) { void _props; return <EnvironmentOutliner classId="LandscapeComponent" />; }
export function FoliageOutlinerPanel(_props: IDockviewPanelProps) { void _props; return <EnvironmentOutliner classId="FoliageComponent" />; }

function EnvironmentOutliner({ classId }: { classId: string }) {
  const touchRows = usePhoneTouchSizing();
  const { scene, commit } = useEnvironmentScene();
  const { selectedActorIds, selectActor, frameActor } = useSceneEditing();
  const { landscapeSelection, setLandscapeSelection } = useSceneTools();
  const entries = environmentEntries(scene, classId);
  const landscape = classId === "LandscapeComponent";
  const selection = entries.find((entry) => landscape ? entry.id === landscapeSelection : selectedActorIds.includes(entry.actor.id));
  const Icon = landscape ? MountainIcon : TreesIcon;
  const summary = (component: SerializedComponent) => {
    if (landscape) {
      const data = parseLandscapeProperties(component.properties);
      return `${data.width} × ${data.depth}`;
    }
    return String(foliageInstances(component));
  };
  const createLandscape = () => {
    if (!scene) return;
    const actor = createActor(crypto.randomUUID(), `Landscape ${entries.length + 1}`, { components: [{ id: crypto.randomUUID(), classId: "LandscapeComponent", transform: identitySerializedTransform(), properties: { ...normalizeSerializedLandscapeProperties({ width: LANDSCAPE_DEFAULT_SIZE, depth: LANDSCAPE_DEFAULT_SIZE, subdivisions: NEW_LANDSCAPE_CELLS }) } }] });
    void commit({ ...scene, actors: [...scene.actors, actor] }).then((ok) => { if (ok) { selectActor(actor.id); setLandscapeSelection(`${actor.id}/${actor.components[0]!.id}`); } });
  };
  const deleteSelection = () => {
    if (!scene || !selection) return;
    const { actor: owner, component } = selection;
    void commit(owner.components.length === 1 && !scene.actors.some((child) => child.parentId === owner.id)
      ? withoutSceneActors(scene, new Set([owner.id]))
      : { ...scene, actors: scene.actors.map((actor) => actor.id !== owner.id ? actor : { ...actor, components: actor.components.filter((c) => c.id !== component.id) }) });
  };
  return <PanelFrame className="scene-environment-panel">
    <div className="flex h-full min-h-0 flex-col">
      <ToolbarStrip data-testid={landscape ? "landscape-outliner-toolbar" : "foliage-outliner-toolbar"}>
        {landscape
          ? <EditButton size="sm" variant="ghost" disabled={!scene} onClick={createLandscape}><PlusIcon data-icon="inline-start" />Create Landscape</EditButton>
          : <span className="min-w-0 flex-1 truncate px-1 text-xs text-muted-foreground" data-testid="foliage-outliner-count">{plural(entries.length, "Stroke")}{entries.length ? `, ${plural(entries.reduce((sum, entry) => sum + foliageInstances(entry.component), 0), "Instance")}` : ""}</span>}
        {landscape && <span className="flex-1" />}
        <IconActionButton label="Frame" variant="ghost" disabled={!selection} onClick={() => { if (selection) frameActor(selection.actor.id); }}><ScanIcon /></IconActionButton>
        <IconActionButton edits label="Delete Component" variant="ghost" disabled={!selection || selection.actor.locked} onClick={deleteSelection}><Trash2Icon /></IconActionButton>
      </ToolbarStrip>
      {entries.length ? <div className="min-h-0 flex-1 py-1">
        <TreeView aria-label={landscape ? "Landscape Components" : "Foliage Components"}
          touchRows={touchRows}
          nodes={entries.map(({ actor, component, id }) => {
            // An actor with several of them tells each apart by its id.
            const detail = actor.components.filter((c) => c.classId === classId).length > 1 ? `(${component.id})` : undefined;
            return {
              id, depth: 0, hasChildren: false, expanded: false, muted: actor.locked || !actor.visible, icon: <Icon />,
              label: detail ? `${actor.name} ${detail}` : actor.name,
              ...(detail ? { labelParts: [{ text: actor.name }, { text: detail, muted: true }] } : {}),
              preview: <span className="text-xs text-muted-foreground tabular-nums">{summary(component)}</span>,
            };
          })}
          selectedId={selection?.id}
          onSelect={(id) => { const entry = entries.find((e) => e.id === id); if (!entry) return; selectActor(entry.actor.id); if (landscape) setLandscapeSelection(id); }}
          onActivate={(id) => { const entry = entries.find((e) => e.id === id); if (entry) frameActor(entry.actor.id); }}
        />
      </div> : <EnvironmentEmpty icon={<Icon />} title={landscape ? "No Landscapes" : "No Foliage"} testId={landscape ? "landscape-outliner-empty" : "foliage-outliner-empty"}>
        {landscape ? "Create a landscape, then choose a sculpt tool in the viewport." : "Choose a Foliage Group, then paint in the viewport."}
      </EnvironmentEmpty>}
    </div>
  </PanelFrame>;
}

export function LandscapeSettingsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { scene, commit, assetRegistry } = useEnvironmentScene();
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const tools = useSceneTools();
  const [materialPicker, setMaterialPicker] = useState(false);
  const selected = environmentEntries(scene, "LandscapeComponent").find((entry) => entry.id === tools.landscapeSelection);
  const data = selected ? parseLandscapeProperties(selected.component.properties) : null;
  const update = (component: SerializedComponent) => {
    if (!scene || !selected || selected.actor.locked) return;
    void commit({ ...scene, actors: scene.actors.map((actor) => actor.id === selected.actor.id ? { ...actor, components: actor.components.map((entry) => entry.id === component.id ? component : entry) } : actor) });
  };
  const setData = (next: typeof data) => { if (selected && next) update({ ...selected.component, properties: { ...serializeLandscapeProperties(next) } }); };
  const brush = tools.landscapeBrush;
  const tool = tools.landscapeTool;
  const brushRows = landscapeBrushRows(brush, tools.setLandscapeBrush);
  if (tool === "flatten") brushRows.push({ id: "height", label: "Flatten Height", ...WORLD_LENGTH_ROW, kind: "number", value: brush.height, onChange: (height) => tools.setLandscapeBrush({ ...brush, height }) });
  if (tool === "paint") brushRows.push({ id: "layer", label: "Paint Layer", kind: "enum", value: String(brush.layer), options: [0, 1, 2, 3].map((i) => ({ value: String(i), label: `Layer ${i + 1}` })), status: selected && data && !data.materialGuid ? "Needs a Landscape Material to show." : undefined, onChange: (layer) => tools.setLandscapeBrush({ ...brush, layer: Number(layer) }) });
  const domains = materialDomainsFromAssets(assetRegistry?.list() ?? [], materialDocuments);
  const materials = (assetRegistry?.list() ?? []).filter((entry) => isMaterialAssetType(entry.header.type)).filter((entry) => domains[entry.header.guid] === "landscape").map((entry) => ({ guid: entry.header.guid, name: entry.header.name, path: entry.path, type: entry.header.type }));
  return <PanelFrame className="scene-environment-panel"><div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="landscape-settings">
    <PropertySectionTitle aside={<ToolBadge label={LANDSCAPE_TOOL_LABELS[tool]} testId="landscape-settings-tool" />}>Brush</PropertySectionTitle>
    <PropertyGrid rows={brushRows} />
    {data && selected ? <PropertyGrid title="Landscape" readOnly={selected.actor.locked} rows={[
      { id: "name", label: "Name", kind: "text", value: selected.actor.name, onChange: (name) => { if (scene) void commit({ ...scene, actors: scene.actors.map((a) => a.id === selected.actor.id ? { ...a, name } : a) }); } },
      { id: "size", label: "Size", kind: "vector3", ...WORLD_LENGTH_ROW, axes: ["W", "D"], value: [data.width, data.depth, 0], onChange: ([width, depth]) => setData({ ...data, width: landscapeSize(width), depth: landscapeSize(depth) }) },
      { id: "cells", label: "Cells", kind: "number", value: data.subdivisions, min: 4, max: 256, sensitivity: 1, description: landscapeCellSizeDescription(data), commitOnEnd: true, onChange: (value) => setData(resizeLandscape(data, value)) },
      { id: "landscape-collisions", label: "Landscape Collisions", kind: "boolean", value: data.collisionsEnabled, onChange: (collisionsEnabled) => setData({ ...data, collisionsEnabled }) },
      { id: "material", label: "Landscape Material", kind: "asset", value: data.materialGuid, displayLabel: materials.find((m) => m.guid === data.materialGuid)?.name, displayType: "Material", visual: { assetType: "Material" }, placeholder: "Default", assetTypes: ["Material", "MaterialInstance"], ...materialSlotRowState("landscape", data.materialGuid, (guid) => domains[guid]), onPick: () => setMaterialPicker(true), onChange: (materialGuid) => setData({ ...data, materialGuid }) },
    ]} /> : <>
      <PropertySectionTitle>Landscape</PropertySectionTitle>
      <p className="px-2 py-3 text-xs text-muted-foreground" data-testid="landscape-settings-empty">Select a landscape in Landscape Outliner to edit its size, cells, and Material.</p>
    </>}
    <AssetPicker open={materialPicker} onOpenChange={setMaterialPicker} assets={materials} allowedTypes={["Material", "MaterialInstance"]} createTypes={["Material"]} createOptions={{ materialDomain: "landscape" }} allowNone title="Landscape Material" onPick={(materialGuid) => { if (data) setData({ ...data, materialGuid }); setMaterialPicker(false); }} />
  </div></PanelFrame>;
}

export function FoliageGroupsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { scene, commit, assetRegistry } = useEnvironmentScene();
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const tools = useSceneTools();
  const [picker, setPicker] = useState<"model" | number | null>(null);
  const groups = scene?.settings.foliageGroups ?? [];
  const group = groups.find((entry) => entry.id === tools.groupId);
  const setGroups = (foliageGroups: FoliageGroup[]) => { if (scene) void commit({ ...scene, settings: { ...scene.settings, foliageGroups } }); };
  const update = (next: FoliageGroup) => setGroups(groups.map((entry) => entry.id === next.id ? next : entry));
  const assets = (assetRegistry?.list() ?? []).map((entry) => ({ guid: entry.header.guid, name: entry.header.name, path: entry.path, type: entry.header.type }));
  const domains = materialDomainsFromAssets(assetRegistry?.list() ?? [], materialDocuments);
  const domainOf = (guid: string) => domains[guid];
  const surfaceMaterials = new Set((assetRegistry?.list() ?? []).filter((entry) => isMaterialAssetType(entry.header.type) && materialDomainMatches(domains[entry.header.guid], "surface")).map((entry) => entry.header.guid));
  const pickerAssets = assets.filter((asset) => picker === "model" ? asset.type === "Model" : surfaceMaterials.has(asset.guid));
  const totalWeight = group?.models.reduce((sum, model) => sum + Math.max(0, model.weight), 0) ?? 0;
  const createGroup = () => {
    const next = { id: crypto.randomUUID(), name: `Foliage Group ${groups.length + 1}`, models: [] };
    setGroups([...groups, next]); tools.setGroupId(next.id);
  };
  // The copy takes the group's Models and settings; strokes already painted stay with the original group.
  const duplicateGroup = () => {
    const index = groups.findIndex((entry) => entry.id === group?.id);
    const original = groups[index];
    if (!original) return;
    const next: FoliageGroup = { ...structuredClone(original), id: crypto.randomUUID(), name: nextCopyName(original.name, groups.map((entry) => entry.name)) };
    const nextGroups = [...groups];
    nextGroups.splice(index + 1, 0, next);
    setGroups(nextGroups); tools.setGroupId(next.id);
  };
  const updateModel = (index: number, patch: Partial<FoliageGroup["models"][number]>) => {
    if (!group || !scene) return;
    const previous = group.models[index];
    const nextModel = previous ? { ...previous, ...patch } : null;
    const nextGroup: FoliageGroup = { ...group, models: group.models.map((m, i) => i === index ? { ...m, ...patch } : m) };
    const nextGroups = groups.map((entry) => entry.id === nextGroup.id ? nextGroup : entry);
    // The Material and distances reach the strokes already painted with this Model, in the same command.
    const reachesStrokes = patch.materialGuid !== undefined || patch.cullDistance !== undefined || patch.fadeRange !== undefined || patch.shadowDistance !== undefined;
    if (!reachesStrokes || !previous || !nextModel) {
      setGroups(nextGroups);
      return;
    }
    const actors = applyFoliageModelEdit(scene.actors, group.id, previous, nextModel);
    void commit({ ...scene, actors, settings: { ...scene.settings, foliageGroups: nextGroups } });
  };
  return <PanelFrame className="scene-environment-panel"><div className="flex min-h-0 flex-1 flex-col">
    <ToolbarStrip data-testid="foliage-groups-toolbar">
      {groups.length ? <Select value={tools.groupId ?? ""} items={groups.map((entry) => ({ value: entry.id, label: entry.name }))} onValueChange={(value) => { if (value) tools.setGroupId(value); }}>
        <SelectTrigger size="sm" aria-label="Foliage Group" className="w-0 min-w-0 flex-1" data-testid="foliage-group-select"><SelectValue placeholder="Select Group" /></SelectTrigger>
        <SelectContent><SelectGroup>{groups.map((entry) => <SelectItem key={entry.id} value={entry.id}>{entry.name}</SelectItem>)}</SelectGroup></SelectContent>
      </Select> : null}
      {groups.length
        ? <IconActionButton edits label="New Group" variant="ghost" disabled={!scene} onClick={createGroup}><PlusIcon /></IconActionButton>
        : <EditButton size="sm" variant="ghost" disabled={!scene} onClick={createGroup}><PlusIcon data-icon="inline-start" />New Group</EditButton>}
      {!groups.length && <span className="flex-1" />}
      <IconActionButton edits label="Duplicate Group" variant="ghost" disabled={!scene || !group} onClick={duplicateGroup}><CopyPlusIcon /></IconActionButton>
      <IconActionButton edits label="Delete Group" variant="ghost" disabled={!group} onClick={() => { setGroups(groups.filter((entry) => entry.id !== group?.id)); tools.setGroupId(null); }}><Trash2Icon /></IconActionButton>
    </ToolbarStrip>
    {group ? <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <PropertyGrid title="Group" rows={[{ id: "name", label: "Name", kind: "text", value: group.name, onChange: (name) => update({ ...group, name }) }]} />
      <PropertySectionTitle aside={<EditButton size="xs" variant="ghost" onClick={() => setPicker("model")}><PlusIcon data-icon="inline-start" />Add Model</EditButton>}>
        Models <span className="font-normal text-muted-foreground" data-testid="foliage-group-model-count">{group.models.length}</span>
      </PropertySectionTitle>
      {group.models.length ? <ul className="flex flex-col" data-testid="foliage-group-models">
        {group.models.map((model, index) => {
          const name = assets.find((asset) => asset.guid === model.modelGuid)?.name;
          const share = totalWeight > 0 ? Math.round(Math.max(0, model.weight) / totalWeight * 100) : Math.round(100 / group.models.length);
          return <li key={`${model.modelGuid}:${index}`} className="flex flex-col border-b border-border" data-testid={`foliage-model-${index}`}>
            <div className="flex min-w-0 items-center gap-2 px-2 pt-1.5">
              <TypeVisualIcon visual={MODEL_VISUAL} />
              <span className={name ? "min-w-0 flex-1 truncate text-sm" : "min-w-0 flex-1 truncate text-sm text-destructive"} data-testid={`foliage-model-${index}-name`}>{name ?? "Missing Model"}</span>
              {group.models.length > 1 && <span className="text-xs text-muted-foreground tabular-nums" title="Share of placed instances">{share}%</span>}
              <IconActionButton edits label="Remove Model" variant="ghost" onClick={() => update({ ...group, models: group.models.filter((_, i) => i !== index) })}><Trash2Icon /></IconActionButton>
            </div>
            <PropertyGrid rows={[
              { id: "weight", label: "Weight", kind: "number", value: model.weight, min: 0, max: 100, onChange: (weight) => updateModel(index, { weight }) },
              { id: "scale", label: "Scale Range", kind: "vector3", axes: ["Min", "Max"], value: [model.minScale, model.maxScale, 0], onChange: ([min, max]) => {
                const minScale = Math.min(100, Math.max(0.01, min)); const maxScale = Math.min(100, Math.max(0.01, max));
                updateModel(index, min !== model.minScale ? { minScale, maxScale: Math.max(minScale, maxScale) } : { maxScale, minScale: Math.min(minScale, maxScale) });
              } },
              { id: "material", label: "Material", kind: "asset", value: model.materialGuid, defaultValue: null, inherits: true, displayLabel: assets.find((asset) => asset.guid === model.materialGuid)?.name, displayType: "Material", visual: { assetType: "Material" }, placeholder: "Model Materials", assetTypes: ["Material", "MaterialInstance"], ...materialSlotRowState("surface", model.materialGuid, domainOf), onPick: () => setPicker(index), onChange: (materialGuid) => updateModel(index, { materialGuid }) },
              { id: "cullDistance", label: "Cull Distance", description: "0 never culls.", ...WORLD_LENGTH_ROW, kind: "number", value: model.cullDistance, min: 0, max: MAX_FOLIAGE_DISTANCE, onChange: (cullDistance) => updateModel(index, { cullDistance }) },
              { id: "fadeRange", label: "Fade Range", ...WORLD_LENGTH_ROW, kind: "number", value: model.fadeRange, min: 0, max: MAX_FOLIAGE_FADE_RANGE, onChange: (fadeRange) => updateModel(index, { fadeRange }) },
              { id: "shadowDistance", label: "Shadow Distance", description: "0 follows Cull Distance.", ...WORLD_LENGTH_ROW, kind: "number", value: model.shadowDistance, min: 0, max: MAX_FOLIAGE_DISTANCE, onChange: (shadowDistance) => updateModel(index, { shadowDistance }) },
            ]} />
          </li>;
        })}
      </ul> : <p className="px-2 py-3 text-xs text-muted-foreground" data-testid="foliage-group-models-empty">Add Models to scatter with this group. Each instance picks one Model by weight.</p>}
    </div> : <EnvironmentEmpty icon={<TreesIcon />} title={groups.length ? "No Group Selected" : "No Foliage Groups"} testId="foliage-groups-empty">
      {groups.length ? "Choose a group to edit its Models." : "A group lists the Models a foliage stroke scatters."}
    </EnvironmentEmpty>}
    <AssetPicker open={picker !== null} onOpenChange={(open) => { if (!open) setPicker(null); }} title={picker === "model" ? "Add Foliage Model" : "Foliage Material"} assets={pickerAssets} allowedTypes={picker === "model" ? ["Model"] : ["Material", "MaterialInstance"]} allowNone={picker !== "model"} onPick={(guid) => {
      if (!group) return;
      if (picker === "model" && guid && assets.some((asset) => asset.guid === guid && asset.type === "Model")) update({ ...group, models: [...group.models, { modelGuid: guid, materialGuid: null, weight: 1, minScale: 0.8, maxScale: 1.2, cullDistance: DEFAULT_FOLIAGE_CULL_DISTANCE, fadeRange: DEFAULT_FOLIAGE_FADE_RANGE, shadowDistance: DEFAULT_FOLIAGE_SHADOW_DISTANCE }] });
      else if (typeof picker === "number" && (!guid || surfaceMaterials.has(guid))) updateModel(picker, { materialGuid: guid });
      setPicker(null);
    }} />
  </div></PanelFrame>;
}

export function FoliageSettingsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { scene } = useEnvironmentScene();
  const { foliageBrush: brush, setFoliageBrush, foliageTool, groupId } = useSceneTools();
  const group = scene?.settings.foliageGroups?.find((entry) => entry.id === groupId);
  const blocked = foliageTool === "paint" && !group?.models.length;
  return <PanelFrame className="scene-environment-panel"><div className="flex min-h-0 flex-1 flex-col overflow-y-auto" data-testid="foliage-settings">
    {blocked && <Alert className="m-2 w-auto" data-testid="foliage-settings-blocked">
      <TreesIcon />
      <AlertDescription>{group ? "Add Models to this Foliage Group to paint." : "Choose a Foliage Group with Models to paint."}</AlertDescription>
    </Alert>}
    <PropertySectionTitle aside={<ToolBadge label={FOLIAGE_TOOL_LABELS[foliageTool]} testId="foliage-settings-tool" />}>Brush</PropertySectionTitle>
    <PropertyGrid rows={foliageBrushRows(brush, setFoliageBrush)} />
    <PropertyGrid title="Placement" rows={foliagePlacementRows(brush, setFoliageBrush)} />
  </div></PanelFrame>;
}
