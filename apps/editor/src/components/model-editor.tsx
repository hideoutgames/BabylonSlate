import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AssetPicker,
  NestedMenu,
  PanelFrame,
  PropertyGrid,
  TreeView,
  assetRowIdentity,
  type NestedMenuItem,
  type PropertyRow,
  type TreeViewNode,
} from "@haptic/editor-kit";
import {
  DEFAULT_MODEL_IMPORT_SCALE,
  IMPORTED_COLLISION_CHUNK_ID,
  SIMPLE_COLLIDER_KIND_LABELS,
  cookGeneratedCollisionFromGltf,
  createDefaultSimpleCollider,
  importedModelCollision,
  normalizeModelPayload,
  uniqueSimpleColliderName,
  withModelImportScale,
  type ModelPayload,
  type ModelSimpleCollider,
  type ModelSimpleColliderKind,
} from "@haptic/assets";
import { isGltfModelBytes } from "@haptic/render";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { EditButton } from "./edit-button";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useModelColliderSession } from "../context/model-collider-session";
import { usePlayDiagnosticsActions } from "../context/play-context";
import { useModelSourceBytes } from "../lib/use-model-source-bytes";
import { usePreviewLoopActive } from "../lib/preview-loop";
import { scaleLinkKey, useLinkedScale, type ScaleLink } from "../lib/linked-scale";
import { rotationField } from "../lib/rotation-angles";
import { ModelPreviewCanvas } from "./model-preview-canvas";
import { asRecord } from "../lib/as-record";
import {
  materialDomainsFromAssets,
  materialSlotPickerAssets,
  materialSlotRowState,
  materialSlotTakes,
} from "../lib/material-asset-filters";
import { MATERIAL_DOCUMENT_KINDS, useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { WORLD_LENGTH_ROW } from "../lib/component-property-row-helpers";

/** Shown in place of a mesh preview when the Model source could not be read. */
export function ModelSourceReadError({ error }: { error: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>Failed to Read Mesh</EmptyTitle>
        <EmptyDescription>{error}</EmptyDescription>
      </EmptyHeader>
    </Empty>
  );
}

export function ModelPreviewPanel(props: IDockviewPanelProps) {
  const active = usePreviewLoopActive(props.api);
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const source = useModelSourceBytes(doc?.ref.path);
  return (
    <PanelFrame data-testid="model-preview-panel">
      <ModelPreview
        payload={asRecord(doc?.content)}
        sourceBytes={source.bytes}
        sourceError={source.error}
        onChange={(next) => {
          void applyAssetDocumentChange(documentId, next);
        }}
        active={active}
      />
    </PanelFrame>
  );
}

export function ModelCollidersPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange, readAssetChunk } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const path = doc?.ref.path;
  const { bytes: sourceBytes } = useModelSourceBytes(path);
  const { appendLog } = usePlayDiagnosticsActions();
  return (
    <PanelFrame data-testid="model-colliders-panel">
      <ModelColliders
        payload={asRecord(doc?.content)}
        sourceBytes={sourceBytes}
        // Read as it is asked for: a Model that follows its file may hold a newer one by then.
        readChunk={async (id) => path ? readAssetChunk(path, id) : null}
        onNotice={(message) => appendLog(`${doc?.ref.label}: ${message}`)}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

export function ModelDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  return (
    <PanelFrame data-testid="model-details-panel">
      <ModelEditor
        payload={asRecord(doc?.content)}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

export function ModelPreview({
  payload,
  sourceBytes = null,
  sourceError = null,
  onChange,
  active = true,
}: {
  payload: Record<string, unknown>;
  sourceBytes?: Uint8Array | null;
  /** Why the Model source could not be read, shown instead of a mesh. */
  sourceError?: string | null;
  onChange?: (next: Record<string, unknown>) => void;
  /** Whether the preview is on screen; its canvas requests no frames otherwise. */
  active?: boolean;
}) {
  if (sourceError) {
    return (
      <div className="flex h-full flex-col p-3" data-testid="model-preview">
        <ModelSourceReadError error={sourceError} />
      </div>
    );
  }
  if (!sourceBytes || !isGltfModelBytes(sourceBytes)) {
    return (
      <div className="flex h-full flex-col p-3" data-testid="model-preview">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{sourceBytes?.byteLength ? "Preview Unavailable" : "No Mesh"}</EmptyTitle>
            <EmptyDescription>
              {sourceBytes?.byteLength
                ? "Preview supports glTF and GLB models. Import a model in one of those formats to preview it here."
                : "Import a model to see its mesh in Preview."}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      </div>
    );
  }
  return (
    <div className="h-full min-h-0" data-testid="model-preview">
      <ModelPreviewCanvas
        payload={payload}
        sourceBytes={sourceBytes}
        onChange={onChange}
        active={active}
      />
    </div>
  );
}

export function ModelEditor({
  payload,
  onChange,
}: {
  payload: Record<string, unknown>;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const model = normalizeModelPayload(payload);
  const [pickIndex, setPickIndex] = useState<number | null>(null);
  const { assetRegistry } = useRegistryState();
  const materialDocuments = useOpenDocumentsOfKinds(MATERIAL_DOCUMENT_KINDS);
  const indexed = assetRegistry?.list() ?? [];
  const assets = indexed.map((asset) => ({
    guid: asset.header.guid,
    name: asset.header.name,
    type: asset.header.type,
    path: asset.path,
  }));
  // A Model's slots draw Surface Materials.
  const domains = materialDomainsFromAssets(indexed, materialDocuments);
  const domainOf = (guid: string) => domains[guid];

  const commit = (next: ModelPayload) => {
    onChange(next as unknown as Record<string, unknown>);
  };

  const setSlotGuid = (index: number, materialGuid: string | null) => {
    commit({
      ...model,
      materialSlots: model.materialSlots.map((slot) =>
        slot.index === index ? { ...slot, materialGuid } : slot,
      ),
    });
  };

  const slotRows: PropertyRow[] = model.materialSlots.map((slot) => {
    const material = assets.find((asset) => asset.guid === slot.materialGuid);
    return {
      id: `slot-${slot.index}`,
      kind: "asset",
      label: slot.name,
      value: slot.materialGuid,
      placeholder: "None",
      assetTypes: ["Material", "MaterialInstance"],
      ...materialSlotRowState("surface", slot.materialGuid, domainOf),
      onPick: () => setPickIndex(slot.index),
      onChange: (value) => setSlotGuid(slot.index, value),
      ...assetRowIdentity(
        material ? { name: material.name, type: material.type } : undefined,
      ),
    };
  });

  const lodRows: PropertyRow[] = [{
    id: "auto-lod",
    kind: "boolean",
    label: "Auto LOD",
    value: model.autoLod,
    description: "Generate simplified meshes for distant views when the model loads.",
    onChange: (autoLod) => commit({ ...model, autoLod: Boolean(autoLod) }),
  }];

  const importRows: PropertyRow[] = [{
    id: "importScale",
    kind: "number",
    label: "Import Scale",
    value: model.importScale,
    defaultValue: DEFAULT_MODEL_IMPORT_SCALE,
    min: 0.0001,
    description: "How many centimetres one unit of the file becomes: 100 for a file in metres.",
    onChange: (importScale) => onChange(withModelImportScale(model, importScale) as unknown as Record<string, unknown>, "model-import-scale"),
  }];

  return (
    <div data-testid="model-editor">
      <PropertyGrid rows={slotRows} />
      <PropertyGrid title="Import" rows={importRows} />
      <PropertyGrid title="Level of Detail" rows={lodRows} />
      <AssetPicker
        open={pickIndex !== null}
        onOpenChange={(open) => {
          if (!open) setPickIndex(null);
        }}
        assets={materialSlotPickerAssets("surface", assets, domainOf)}
        allowedTypes={["Material", "MaterialInstance"]}
        onPick={(guid) => {
          if (pickIndex !== null && materialSlotTakes("surface", guid, domainOf)) setSlotGuid(pickIndex, guid);
          setPickIndex(null);
        }}
        data-testid="model-material-picker"
      />
    </div>
  );
}

const ADD_COLLIDER_KINDS: ModelSimpleColliderKind[] = [
  "box",
  "sphere",
  "capsule",
  "cylinder",
  "cone",
  "generated",
];

function patchCollider(
  model: ModelPayload,
  id: string,
  patch: Partial<ModelSimpleCollider>,
): ModelPayload {
  return {
    ...model,
    simpleColliders: model.simpleColliders.map((collider) =>
      collider.id === id ? { ...collider, ...patch } : collider,
    ),
  };
}

function colliderPropertyRows(
  collider: ModelSimpleCollider,
  /** `field` names the scrubbed property so one drag is one undo step. */
  commit: (next: ModelSimpleCollider, field?: string) => void,
  scaleLink: ScaleLink,
): PropertyRow[] {
  const rotation = rotationField(scaleLinkKey.collider(collider.id));
  const rows: PropertyRow[] = [
    {
      id: "name",
      kind: "text",
      label: "Name",
      value: collider.name,
      onChange: (value) => commit({ ...collider, name: value }),
    },
    {
      id: "position",
      kind: "vector3",
      label: "Position",
      ...WORLD_LENGTH_ROW,
      value: collider.position,
      onChange: (value) =>
        commit({ ...collider, position: [value[0], value[1], value[2]] }, "position"),
    },
    {
      id: "rotation",
      kind: "vector3",
      label: "Rotation",
      unit: "deg",
      value: rotation.angles(collider.rotation),
      onChange: (value) =>
        commit({
          ...collider,
          rotation: rotation.rotation([value[0], value[1], value[2]]),
        }, "rotation"),
    },
    {
      id: "scale",
      kind: "vector3",
      label: "Scale",
      value: collider.scale,
      ...scaleLink,
      onChange: (value) =>
        commit({ ...collider, scale: [value[0], value[1], value[2]] }, "scale"),
    },
  ];
  if (collider.kind === "box") {
    const extents = collider.halfExtents ?? { x: 0.5, y: 0.5, z: 0.5 };
    rows.push({
      id: "halfExtents",
      kind: "vector3",
      label: "Half Extents",
      ...WORLD_LENGTH_ROW,
      value: [extents.x, extents.y, extents.z],
      onChange: (value) =>
        commit({
          ...collider,
          halfExtents: { x: value[0], y: value[1], z: value[2] },
        }, "halfExtents"),
    });
  }
  if (
    collider.kind === "sphere" ||
    collider.kind === "capsule" ||
    collider.kind === "cylinder" ||
    collider.kind === "cone"
  ) {
    rows.push({
      id: "radius",
      kind: "number",
      label: "Radius",
      ...WORLD_LENGTH_ROW,
      value: collider.radius ?? 0.5,
      onChange: (value) => commit({ ...collider, radius: value }, "radius"),
    });
  }
  if (collider.kind === "capsule") {
    rows.push({
      id: "halfHeight",
      kind: "number",
      label: "Half Height",
      ...WORLD_LENGTH_ROW,
      value: collider.halfHeight ?? 0.5,
      onChange: (value) => commit({ ...collider, halfHeight: value }, "halfHeight"),
    });
  }
  if (collider.kind === "cylinder" || collider.kind === "cone") {
    rows.push({
      id: "height",
      kind: "number",
      label: "Height",
      ...WORLD_LENGTH_ROW,
      value: collider.height ?? 1,
      onChange: (value) => commit({ ...collider, height: value }, "height"),
    });
  }
  return rows;
}

export function ModelColliders({
  payload,
  sourceBytes = null,
  readChunk,
  onNotice,
  onChange,
}: {
  payload: Record<string, unknown>;
  sourceBytes?: Uint8Array | null;
  /** Reads a chunk of the Model's file; without it nothing can be regenerated. */
  readChunk?: (id: string) => Promise<Uint8Array | null>;
  /** Told what Regenerate could not bring back. */
  onNotice?: (message: string) => void;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const model = normalizeModelPayload(payload);
  const { selectedColliderId, setSelectedColliderId, setShowCollision } = useModelColliderSession();
  const linkedScale = useLinkedScale();
  const selected =
    model.simpleColliders.find((entry) => entry.id === selectedColliderId) ??
    null;

  const commit = (next: ModelPayload, mergeKey?: string) => {
    const record = next as unknown as Record<string, unknown>;
    if (mergeKey) onChange(record, mergeKey);
    else onChange(record);
  };

  const addKind = (kind: ModelSimpleColliderKind) => {
    if (kind === "generated" && !sourceBytes) return;
    const name = uniqueSimpleColliderName(
      model.simpleColliders,
      SIMPLE_COLLIDER_KIND_LABELS[kind],
    );
    const created =
      kind === "generated" && sourceBytes
        ? cookGeneratedCollisionFromGltf(sourceBytes, {
            importScale: model.importScale,
            name,
          })
        : createDefaultSimpleCollider(kind, { name });
    commit({
      ...model,
      simpleColliders: [...model.simpleColliders, created],
    });
    setSelectedColliderId(created.id);
    setShowCollision(true);
  };

  const latest = useRef({ model, mounted: true });
  useLayoutEffect(() => { latest.current.model = model; });
  useEffect(() => {
    const held = latest.current;
    held.mounted = true;
    return () => { held.mounted = false; };
  }, []);
  const [regenerateError, setRegenerateError] = useState<string | null>(null);
  const regenerate = async () => {
    setRegenerateError(null);
    try {
      const [source, chunk] = await Promise.all([readChunk!("source"), readChunk!(IMPORTED_COLLISION_CHUNK_ID)]);
      if (!source) throw new Error("The Model source could not be read.");
      if (!latest.current.mounted) return;
      const { fileCollision, ...current } = latest.current.model;
      commit({ ...current, ...importedModelCollision(current, source, chunk) });
      if (fileCollision && !chunk) {
        onNotice?.(`The Model was imported without a copy of its file's collision meshes, so Regenerate ${current.skeletonGuid ? "removed its colliders" : "made its collision from the mesh"}. Import the file again to have them.`);
      }
      setSelectedColliderId(null);
      setShowCollision(true);
    } catch (error) {
      if (latest.current.mounted) setRegenerateError(error instanceof Error ? error.message : "The Model source could not be read.");
    }
  };

  const addItems: NestedMenuItem[] = ADD_COLLIDER_KINDS.map((kind) => ({
    id: kind,
    label: SIMPLE_COLLIDER_KIND_LABELS[kind],
    testId: `model-add-collider-${kind}`,
    disabled: kind === "generated" && !sourceBytes,
    onSelect: () => addKind(kind),
  }));

  const nodes: TreeViewNode[] = model.simpleColliders.map((collider) => ({
    id: collider.id,
    label: collider.name,
    depth: 0,
    hasChildren: false,
    expanded: false,
  }));

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="model-colliders"
    >
      <div className="flex items-center gap-1 border-b border-border p-2">
        <NestedMenu
          items={addItems}
          contentTestId="model-add-collider-menu"
          trigger={
            <EditButton
              type="button"
              size="sm"
              variant="outline"
              data-testid="model-add-collider"
            />
          }
        >
          Add
        </NestedMenu>
        <EditButton
          size="sm"
          variant="outline"
          data-testid="model-delete-collider"
          disabled={!selected}
          onClick={() => {
            if (!selected) return;
            commit({
              ...model,
              simpleColliders: model.simpleColliders.filter(
                (entry) => entry.id !== selected.id,
              ),
            });
            setSelectedColliderId(null);
          }}
        >
          Delete
        </EditButton>
        <EditButton
          size="sm"
          variant="outline"
          data-testid="model-regenerate-colliders"
          title="Replaces every collider with those that an import of the Model's file makes."
          disabled={!readChunk || !sourceBytes}
          onClick={() => void regenerate()}
        >
          Regenerate
        </EditButton>
      </div>
      {regenerateError ? <p role="alert" className="border-b border-border p-2 text-xs text-destructive">{regenerateError}</p> : null}
      <div className="min-h-0 flex-1 p-2">
        <TreeView
          aria-label="Colliders"
          nodes={nodes}
          selectedId={selectedColliderId}
          onSelect={(id) => setSelectedColliderId(id)}
          emptyLabel="No Colliders"
          data-testid="model-collider-tree"
        />
      </div>
      {selected ? (
        <PropertyGrid
          rows={colliderPropertyRows(selected, (next, field) =>
            commit(
              patchCollider(model, next.id, next),
              field ? `model-collider:${next.id}:${field}` : undefined,
            ),
            linkedScale.link(scaleLinkKey.collider(selected.id)),
          )}
        />
      ) : null}
    </div>
  );
}

