import { useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { normalizeRenderTargetPayload, normalizeRenderTargetTexturePayload, RENDER_TARGET_MODES, RENDER_TARGET_MODE_LABELS } from "@haptic/core";
import { AssetPicker, PanelFrame, PropertyGrid, assetRowIdentity, type PropertyRow } from "@haptic/editor-kit";
import { Empty, EmptyDescription, EmptyTitle } from "@haptic/ui/components/empty";
import {
  useDocumentActions,
  useRegistryState,
  useOpenDocument,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";

const RENDER_TARGET_KINDS = ["render-target"] as const;

/** A Render Target's shape: its frame at its own proportions, as large as the window allows, with its size and pass. */
function RenderTargetFrame({ target }: { target: ReturnType<typeof normalizeRenderTargetPayload> }) {
  const { width, height } = target;
  const lines = [0.25, 0.5, 0.75];
  return (
    <div className="relative h-full min-h-40 p-6">
      <svg viewBox={`0 0 ${width} ${height}`} className="size-full overflow-visible" role="img" aria-label={`Frame of ${width} by ${height} pixels`} data-testid="render-target-frame">
        <rect width={width} height={height} className="fill-card stroke-border" vectorEffect="non-scaling-stroke" />
        <g className="stroke-border" strokeOpacity={0.6} strokeDasharray="3 3">
          {lines.map((at) => <line key={`x${at}`} x1={width * at} x2={width * at} y1={0} y2={height} vectorEffect="non-scaling-stroke" />)}
          {lines.map((at) => <line key={`y${at}`} x1={0} x2={width} y1={height * at} y2={height * at} vectorEffect="non-scaling-stroke" />)}
        </g>
      </svg>
      <div className="pointer-events-none absolute inset-0 grid place-content-center justify-items-center gap-1 text-center">
        <span className="rounded-md bg-card px-2 text-sm font-semibold tabular-nums">{`${width} × ${height} px`}</span>
        <span className="rounded-md bg-card px-2 text-xs text-muted-foreground">{RENDER_TARGET_MODE_LABELS[target.mode]}</span>
      </div>
    </div>
  );
}

/** Render Target **Preview** window. */
export function RenderTargetPreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const target = normalizeRenderTargetPayload(useOpenDocument(documentId)?.content);
  return <PanelFrame data-testid="render-target-preview-panel"><RenderTargetFrame target={target} /></PanelFrame>;
}

/** Render Target Texture **Preview** window: the frame of the Render Target it samples, as its open tab has it. */
export function RenderTargetTexturePreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { assetRegistry } = useRegistryState();
  const drafts = useOpenDocumentsOfKinds(RENDER_TARGET_KINDS);
  const { renderTargetGuid } = normalizeRenderTargetTexturePayload(useOpenDocument(documentId)?.content);
  const picked = renderTargetGuid
    ? assetRegistry?.list().find((entry) => entry.header.guid === renderTargetGuid && entry.header.type === "RenderTarget")
    : undefined;
  return (
    <PanelFrame data-testid="render-target-texture-preview-panel">
      {picked ? (
        <RenderTargetFrame target={normalizeRenderTargetPayload(drafts.find((doc) => doc.ref.path === picked.path)?.content ?? picked.header.payload)} />
      ) : (
        <Empty className="h-full">
          <EmptyTitle>No Render Target</EmptyTitle>
          <EmptyDescription>Pick the one this texture shows in the Inspector.</EmptyDescription>
        </Empty>
      )}
    </PanelFrame>
  );
}

export function RenderTargetDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const target = normalizeRenderTargetPayload(useOpenDocument(documentId)?.content);
  /** `field` marks a continuous edit whose scrub is one undo step. */
  const commit = (patch: Record<string, unknown>, field?: string) => {
    const next = { ...normalizeRenderTargetPayload({ ...target, ...patch }) };
    void (field
      ? applyAssetDocumentChange(documentId, next, `render-target:${field}`)
      : applyAssetDocumentChange(documentId, next));
  };
  const rows: PropertyRow[] = [
    {
      id: "render-target-mode", kind: "enum", label: "Render Mode", value: target.mode,
      options: RENDER_TARGET_MODES.map((mode) => ({ value: mode, label: RENDER_TARGET_MODE_LABELS[mode] })),
      description: "Captures only the selected pass. Depth Pass and World Normal skip scene lighting and post processing.",
      onChange: (mode) => commit({ mode }),
    },
    ...(["width", "height"] as const).map((key): PropertyRow => ({
      id: `render-target-${key}`, kind: "number", label: key === "width" ? "Width" : "Height", value: target[key],
      min: 1, max: 4096, precision: 0, sensitivity: 1, defaultValue: 512, unit: "px", onChange: (value) => commit({ [key]: value }, key),
    })),
  ];
  return <PanelFrame data-testid="render-target-details-panel"><div className="min-h-0 flex-1 overflow-auto p-2"><PropertyGrid rows={rows} /></div></PanelFrame>;
}

export function RenderTargetTextureDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const [picking, setPicking] = useState(false);
  const texture = normalizeRenderTargetTexturePayload(useOpenDocument(documentId)?.content);
  const assets = (assetRegistry?.list() ?? []).filter((entry) => entry.header.type === "RenderTarget");
  const selected = assets.find((entry) => entry.header.guid === texture.renderTargetGuid);
  const commit = (renderTargetGuid: string | null) => {
    void applyAssetDocumentChange(documentId, { ...texture, renderTargetGuid });
  };
  return <PanelFrame data-testid="render-target-texture-details-panel">
    <div className="min-h-0 flex-1 overflow-auto p-2"><PropertyGrid rows={[{
      id: "render-target-texture-target", kind: "asset", label: "Render Target", value: texture.renderTargetGuid,
      description: "Sample this asset in a Material Texture Sample or Texture Parameter. A Render Target Capture actor produces its contents.",
      ...(selected ? assetRowIdentity({ name: selected.header.name, type: selected.header.type }) : {}),
      onPick: () => setPicking(true), onChange: commit,
    }]} /></div>
    <AssetPicker open={picking} onOpenChange={setPicking} allowedTypes={["RenderTarget"]} title="Pick Render Target" allowNone
      assets={assets.map((entry) => ({ guid: entry.header.guid, name: entry.header.name, type: entry.header.type, path: entry.path }))}
      onPick={(guid) => { commit(guid); setPicking(false); }} />
  </PanelFrame>;
}
