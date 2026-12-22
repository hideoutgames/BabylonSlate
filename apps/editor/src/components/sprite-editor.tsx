import { useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { Maximize2Icon, RotateCcwIcon, ScanIcon, SquareDashedIcon } from "lucide-react";
import {
  AssetPicker,
  Collision2DOverlay,
  Collision2DShapeList,
  PanelFrame,
  PropertyGrid,
  ToolbarStrip,
  assetRowIdentity,
  useCollision2DSelection,
  usePanZoomSurface,
  type PanZoomBase,
  type PropertyRow,
} from "@haptic/editor-kit";
import {
  defaultSpriteCollision2D,
  fullCollision2DBlocks,
  parseSpritePayload,
  parseSpritePivot,
  type Collision2D,
  type SpritePayload,
} from "@haptic/assets";
import { FieldLegend, FieldSet } from "@haptic/ui/components/field";
import { Button } from "@haptic/ui/components/button";
import { Separator } from "@haptic/ui/components/separator";
import { Toggle } from "@haptic/ui/components/toggle";
import { ToggleGroup, ToggleGroupItem } from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { TexturePreviewStatus, useImageNaturalSize, useTexturePreview } from "./texture-preview-status";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import { usePanZoomDrive } from "../lib/use-pan-zoom-drive";

export function SpritePreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  return (
    <PanelFrame data-testid="sprite-preview-panel">
      <SpritePreview
        payload={payload}
        selectionKey={`${documentId}:sprite`}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

export function SpriteDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  return (
    <PanelFrame data-testid="sprite-details-panel">
      <SpriteEditor
        payload={payload}
        selectionKey={`${documentId}:sprite`}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

const TOOL_ITEM = "pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]";
const CHECKERBOARD =
  "conic-gradient(var(--muted) 0.25turn, var(--background) 0.25turn 0.5turn, var(--muted) 0.5turn 0.75turn, var(--background) 0.75turn)";
/** Surface pixels kept clear around a fitted frame. */
const FIT_INSET = 24;

/** Whether a collision list is the default one full-image Physics and Light box. */
const isDefaultCollision = (shapes: Collision2D) => fullCollision2DBlocks(shapes) === "physicsAndLight";

export function SpritePreview({
  payload,
  onChange,
  selectionKey = "sprite",
}: {
  payload: Record<string, unknown>;
  /** A collision drag passes one merge key so the whole drag is one undo step. */
  onChange?: (next: Record<string, unknown>, mergeKey?: string) => void;
  /** Names the shared shape selection with the Inspector's shape list. */
  selectionKey?: string;
}) {
  const sprite = parseSpritePayload(payload);
  const preview = useTexturePreview(sprite.textureGuid);
  const { url } = preview;
  const [zoom, setZoom] = useState<PanZoomBase>("fit");
  const [showCollision, setShowCollision] = useState(true);
  const [textureSize, setTextureSize] = useState<{ width: number; height: number } | null>(null);

  const { pivot, collision } = sprite;
  // The image's own pixel size keeps its aspect ratio and lets collision snap to pixels.
  const framePixels = url && textureSize
    ? { width: Math.max(1, textureSize.width), height: Math.max(1, textureSize.height) }
    : null;
  const panZoom = usePanZoomSurface({ content: framePixels, base: zoom, inset: FIT_INSET, enabled: url !== null });
  const view = panZoom.view;
  const zoomDrive = usePanZoomDrive(panZoom);
  const scale = view?.scale ?? 1;

  const [selectedShape, selectShape] = useCollision2DSelection(selectionKey);
  const writeCollision = (next: Collision2D, mergeKey?: string) => {
    if (!onChange) return;
    onChange({ ...sprite, collision: next }, mergeKey);
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="sprite-preview">
      <ToolbarStrip className="shrink-0 gap-2 py-1" data-testid="sprite-preview-toolbar">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          // After a pan or zoom neither is pressed; either one returns to its view.
          value={panZoom.adjusted ? [] : [zoom]}
          onValueChange={(value) => {
            const next = value[0] as PanZoomBase | undefined;
            if (!next) return;
            setZoom(next);
            panZoom.reset();
          }}
          aria-label="Preview Zoom"
        >
          <ToggleGroupItem value="fit" className={TOOL_ITEM} data-testid="sprite-zoom-fit">
            <Maximize2Icon />
            Fit
          </ToggleGroupItem>
          <ToggleGroupItem value="actual" className={TOOL_ITEM} data-testid="sprite-zoom-actual">
            <ScanIcon />
            Actual Size
          </ToggleGroupItem>
        </ToggleGroup>
        <Separator orientation="vertical" className="my-1" />
        <Toggle
          size="sm"
          variant="outline"
          className={TOOL_ITEM}
          pressed={showCollision}
          onPressedChange={setShowCollision}
          aria-label="Edit Collision"
          data-testid="sprite-collision-toggle"
        >
          <SquareDashedIcon />
          Collision
        </Toggle>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className={TOOL_ITEM}
          disabled={!onChange || isDefaultCollision(collision)}
          onClick={() => { writeCollision(defaultSpriteCollision2D()); selectShape(null); }}
          data-testid="sprite-collision-reset"
        >
          <RotateCcwIcon />
          Reset Collision
        </Button>
        <span className="ml-auto flex min-w-0 items-center gap-2 text-xs tabular-nums text-muted-foreground">
          {framePixels ? (
            <>
              <span className="truncate" data-testid="sprite-preview-size">{framePixels.width} × {framePixels.height}</span>
              <span data-testid="sprite-preview-zoom">{Math.round(scale * 100)}%</span>
            </>
          ) : null}
        </span>
      </ToolbarStrip>
      <div
        ref={panZoom.surfaceRef}
        {...(url ? panZoom.surfaceProps : {})}
        data-testid="sprite-preview-surface"
        className={cn("relative min-h-0 flex-1 overflow-hidden bg-sidebar", url && "cursor-grab touch-none active:cursor-grabbing")}
      >
        {url ? (
          <div
            data-testid="sprite-preview-frame"
            className={cn("absolute ring-1 ring-border", !view && "invisible")}
            style={{
              backgroundImage: CHECKERBOARD,
              backgroundSize: "16px 16px",
              ...(view && framePixels
                ? { left: view.x, top: view.y, width: framePixels.width * scale, height: framePixels.height * scale }
                : {}),
            }}
          >
            <div className="absolute inset-0 overflow-hidden">
              <img
                src={url}
                onError={preview.fail}
                onLoad={(event) => setTextureSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })}
                alt=""
                draggable={false}
                className={cn("absolute inset-0 size-full max-w-none select-none", scale >= 2 && "[image-rendering:pixelated]")}
              />
            </div>
            <SpritePivotMarker x={pivot.x} y={pivot.y} />
            {showCollision ? (
              <Collision2DOverlay
                shapes={collision}
                selected={selectedShape}
                onSelect={selectShape}
                pixels={framePixels}
                mergeKey="sprite:collision"
                onChange={onChange ? writeCollision : undefined}
                data-testid="sprite-collision"
              />
            ) : null}
          </div>
        ) : (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-background/90">
            <TexturePreviewStatus preview={preview} />
          </div>
        )}
        {url && view ? (
          <div className="pointer-events-none absolute bottom-3 right-3 z-40">
            <ViewportZoomControls drive={zoomDrive} testId="sprite-preview-zoom-controls" />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function SpritePivotMarker({ x, y }: { x: number; y: number }) {
  return (
    <div
      data-testid="sprite-pivot-marker"
      className="pointer-events-none absolute z-30"
      style={{ left: `${x * 100}%`, top: `${y * 100}%`, transform: "translate(-50%, -50%)" }}
    >
      <div className="relative size-4">
        <span className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-primary" />
        <span className="absolute left-0 top-1/2 h-px w-full -translate-y-1/2 bg-primary" />
      </div>
    </div>
  );
}

export function SpriteEditor({
  payload,
  onChange,
  selectionKey = "sprite",
}: {
  payload: Record<string, unknown>;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
  /** Names the shared shape selection with the Preview's collision overlay. */
  selectionKey?: string;
}) {
  const sprite = parseSpritePayload(payload);
  const [selectedShape, selectShape] = useCollision2DSelection(selectionKey);
  const imageSize = useImageNaturalSize(useTexturePreview(sprite.textureGuid).url);
  const [pickerOpen, setPickerOpen] = useState(false);
  /** Continuous field edit: one scrub on `field` is one undo step. */
  const edit = (next: SpritePayload, field: string) =>
    onChange(next as unknown as Record<string, unknown>, `sprite:${field}`);
  const { assetRegistry } = useRegistryState();
  const assets = (assetRegistry?.list() ?? []).map((asset) => ({
    guid: asset.header.guid,
    name: asset.header.name,
    type: asset.header.type,
    path: asset.path,
  }));
  const textureName = assets.find((asset) => asset.guid === sprite.textureGuid)
    ?.name;
  const rows: PropertyRow[] = [
    {
      id: "texture",
      kind: "asset",
      label: "Texture",
      value: sprite.textureGuid,
      placeholder: "None",
      onPick: () => setPickerOpen(true),
      onChange: (value) => onChange({ ...sprite, textureGuid: value }),
      ...assetRowIdentity(
        textureName ? { name: textureName, type: "Texture" } : undefined,
      ),
    },
    {
      id: "ppu",
      kind: "number",
      label: "Pixels per Unit",
      value: sprite.pixelsPerUnit,
      onChange: (value) => edit({ ...sprite, pixelsPerUnit: value }, "pixelsPerUnit"),
    },
    {
      id: "pivot",
      kind: "vector3",
      label: "Pivot",
      value: [sprite.pivot.x, sprite.pivot.y, 0],
      axes: ["X", "Y"],
      onChange: ([x, y]) => edit({ ...sprite, pivot: parseSpritePivot({ x, y }) }, "pivot"),
    },
  ];
  return (
    <div data-testid="sprite-editor">
      <PropertyGrid rows={rows} />
      <FieldSet className="gap-1 px-3 py-2" data-testid="sprite-collision-section">
        <FieldLegend variant="label" className="mb-0 text-xs">Collision</FieldLegend>
        <Collision2DShapeList
          shapes={sprite.collision}
          selected={selectedShape}
          onSelect={selectShape}
          pixels={imageSize}
          mergeKey="sprite:collision"
          onChange={(collision, mergeKey) => onChange({ ...sprite, collision } as unknown as Record<string, unknown>, mergeKey)}
          data-testid="sprite-collision-shapes"
        />
      </FieldSet>
      <AssetPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        assets={assets}
        allowedTypes={["Texture"]}
        onPick={(guid) => {
          onChange({ ...sprite, textureGuid: guid });
          setPickerOpen(false);
        }}
        data-testid="sprite-texture-picker"
      />
    </div>
  );
}
