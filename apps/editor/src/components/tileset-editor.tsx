import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  BrushIcon,
  Grid3x3Icon,
  SquareDashedIcon,
  SquareIcon,
} from "lucide-react";
import {
  AssetPicker,
  AtlasTileGrid,
  Collision2DOverlay,
  Collision2DShapeList,
  PanelFrame,
  PropertyGrid,
  PropertySectionTitle,
  ToolbarStrip,
  assetRowIdentity,
  useCollision2DSelection,
  type AtlasTileGridTool,
  type PropertyRow,
  TablerHandStopIcon,
  TablerPointer2Icon,
} from "@haptic/editor-kit";
import { FieldLegend, FieldSet } from "@haptic/ui/components/field";
import { Toggle } from "@haptic/ui/components/toggle";
import { Button } from "@haptic/ui/components/button";
import { Badge } from "@haptic/ui/components/badge";
import { Separator } from "@haptic/ui/components/separator";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@haptic/ui/components/toggle-group";
import {
  ensureTilesetTiles,
  tilesetTerrainById,
  tilesetTileRect,
  tilesetAtlasTileCount,
  DEFAULT_TILE_ANIMATION_FRAME_DURATION_MS,
  normalizeTilesetPayload,
  fullCollision2DBlocks,
  fullCollision2DBox,
  type Collision2D,
  type TilesetPayload,
  type TilesetTile,
} from "@haptic/assets";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { TexturePreviewStatus, useTexturePreview } from "./texture-preview-status";
import { useOptionalTilesetEditing } from "../context/tileset-editing-context";
import { TileSwatch } from "./tileset-autotiles-window";

/** The Autotiles window's dock id, opened from the Inspector. */
const AUTOTILES_WINDOW = "tileset-autotiles";
/** An atlas is cut at whole pixels, so a scrub moves by one of them at a time. */
const WHOLE_PIXELS = { precision: 0, sensitivity: 1 } as const;

const TOOL_ITEM = "pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]";

export function TilesetPreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  return (
    <PanelFrame data-testid="tileset-preview-panel">
      <TilesetPreview
        payload={payload}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

export function TilesetDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = (doc?.content ?? {}) as Record<string, unknown>;
  return (
    <PanelFrame data-testid="tileset-details-panel">
      <TilesetEditor
        payload={payload}
        selectionKey={`${documentId}:tileset`}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

export function TilesetPreview({
  payload,
  onChange,
}: {
  payload: Record<string, unknown>;
  /** A collision paint drag passes one merge key so the stroke is one undo step. */
  onChange?: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const tileset = useMemo(
    () => ensureTilesetTiles(normalizeTilesetPayload(payload)),
    [payload],
  );
  const editing = useOptionalTilesetEditing();
  const [localSelectedIds, setLocalSelectedIds] = useState([
    tileset.tiles[0]?.id ?? 1,
  ]);
  const chosenIds = editing?.selectedTileIds ?? localSelectedIds;
  // The same array while the selection is the same, so the sheet keeps its drawing.
  const selectedIds = useMemo(() => currentTileSelection(tileset, chosenIds), [chosenIds, tileset]);
  const selectedId = selectedIds[0] ?? 1;
  const [localTool, setLocalTool] = useState<AtlasTileGridTool>("move");
  const previewTool = editing?.previewTool ?? localTool;
  const setPreviewTool = editing?.setPreviewTool ?? setLocalTool;
  const [pickerOpen, setPickerOpen] = useState(false);
  const assets = useAssetOptions();
  const preview = useTexturePreview(tileset.textureGuid);
  const { url } = preview;
  const selected =
    tileset.tiles.find((tile) => tile.id === selectedId) ?? tileset.tiles[0];

  const commit = (next: TilesetPayload, mergeKey?: string) => {
    const record = ensureTilesetTiles(next) as unknown as Record<string, unknown>;
    if (mergeKey) onChange?.(record, mergeKey);
    else onChange?.(record);
  };

  const patchTiles = (
    tileIds: number[],
    patch: Partial<TilesetTile>,
    mergeKey?: string,
  ) => {
    const ids = new Set(tileIds);
    commit({
      ...tileset,
      tiles: tileset.tiles.map((tile) =>
        ids.has(tile.id) ? { ...tile, ...patch } : tile,
      ),
    }, mergeKey);
  };

  const collisionValue = collisionEnum(selected?.collision);

  // The sheet keeps one set of handlers, so a render of this panel does not redraw it.
  const onSelectRef = useRef<(id: number) => void>(() => {});
  const onSelectionRef = useRef<(ids: number[]) => void>(() => {});
  const onImageSizeRef = useRef<(width: number, height: number) => void>(() => {});
  useLayoutEffect(() => {
    onSelectRef.current = (id) => {
      if (editing) editing.setSelectedTileId(id);
      else setLocalSelectedIds([id]);
      if (editing?.paintCollision && selected) {
        patchTiles([id], { collision: selected.collision }, "tileset:paintCollision");
      }
    };
    onSelectionRef.current = (ids) => {
      if (editing) editing.setSelectedTileIds(ids);
      else setLocalSelectedIds(ids);
      if (editing?.paintCollision && selected) {
        // The selection grows on every pointer move of a paint drag.
        patchTiles(ids, { collision: selected.collision }, "tileset:paintCollision");
      }
    };
    onImageSizeRef.current = (width, height) => {
      if (
        width <= 0 ||
        height <= 0 ||
        (width === tileset.atlasWidth && height === tileset.atlasHeight)
      ) {
        return;
      }
      commit(
        ensureTilesetTiles({
          ...tileset,
          atlasWidth: width,
          atlasHeight: height,
        }),
      );
    };
  });
  const onSheetSelect = useCallback((id: number) => onSelectRef.current(id), []);
  const onSheetSelection = useCallback((ids: number[]) => onSelectionRef.current(ids), []);
  const onSheetImageSize = useCallback((width: number, height: number) => onImageSizeRef.current(width, height), []);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" onErrorCapture={preview.fail}>
      <ToolbarStrip className="shrink-0 gap-2 py-1" data-testid="tileset-preview-toolbar">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          value={[previewTool]}
          onValueChange={(value) => {
            const next = value[0] as AtlasTileGridTool | undefined;
            if (next) setPreviewTool(next);
          }}
          aria-label="Tileset preview tool"
          data-testid="tileset-preview-tools"
        >
          <ToggleGroupItem value="move" className={TOOL_ITEM} data-testid="tileset-tool-move">
            <TablerHandStopIcon />
            Move
          </ToggleGroupItem>
          <ToggleGroupItem value="select" className={TOOL_ITEM} data-testid="tileset-tool-select">
            <TablerPointer2Icon />
            Select
          </ToggleGroupItem>
        </ToggleGroup>
        <Separator orientation="vertical" className="my-1" />
        <span className="text-xs text-muted-foreground">Collision</span>
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          // A tile with other shapes than these presets presses neither.
          value={collisionValue ? [collisionValue] : []}
          onValueChange={(value) => {
            const next = value[0];
            if (!next || !selected) return;
            patchTiles(selectedIds, { collision: collisionPreset(next) });
          }}
          aria-label="Tile Collision"
          data-testid="tileset-collision-tools"
        >
          <ToggleGroupItem value="none" className={TOOL_ITEM} data-testid="tileset-collision-none">
            <SquareDashedIcon />
            None
          </ToggleGroupItem>
          <ToggleGroupItem value="full" className={TOOL_ITEM} data-testid="tileset-collision-full">
            <SquareIcon />
            Full
          </ToggleGroupItem>
        </ToggleGroup>
        <Toggle
          variant="outline"
          size="sm"
          className={TOOL_ITEM}
          pressed={editing?.paintCollision ?? false}
          onPressedChange={(pressed) => editing?.setPaintCollision(pressed)}
          data-testid="tileset-paint-collision"
        >
          <BrushIcon />
          Paint Collision
        </Toggle>
        {url ? (
          <span className="ml-auto text-xs text-muted-foreground tabular-nums" data-testid="tileset-preview-selection">
            {selectedIds.length > 1 ? `${selectedIds.length} Tiles Selected` : `Tile ${selectedId}`}
          </span>
        ) : null}
      </ToolbarStrip>
      <AtlasTileGrid
        tileset={tileset}
        imageUrl={url}
        selectedId={selectedId}
        selectedIds={selectedIds}
        panZoom
        tool={previewTool}
        emptyLabel={preview.status === "failed" ? "" : preview.status === "missing" ? "Missing Texture" : preview.status === "empty" ? "No Texture" : "Loading Texture…"}
        emptyDescription={preview.status === "empty"
          ? "Choose a Texture to slice it into tiles."
          : preview.status === "missing"
            ? "The assigned Texture is no longer in the project."
            : undefined}
        emptyAction={preview.status === "empty" || preview.status === "missing" ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="tileset-preview-pick-texture"
            onClick={() => setPickerOpen(true)}
          >
            Pick Texture
          </Button>
        ) : undefined}
        data-testid="tileset-preview"
        onSelect={onSheetSelect}
        onSelectionChange={onSheetSelection}
        onImageSize={onSheetImageSize}
      />
      {preview.status === "failed" ? <TexturePreviewStatus preview={preview} /> : null}
      <AssetPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        assets={assets}
        allowedTypes={["Texture"]}
        onPick={(guid) => {
          commit({ ...tileset, textureGuid: guid });
          setPickerOpen(false);
        }}
        data-testid="tileset-preview-texture-picker"
      />
    </div>
  );
}

export function TilesetEditor({
  payload,
  onChange,
  selectionKey = "tileset",
}: {
  payload: Record<string, unknown>;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
  /** Names the selected collision shape; each tile keeps its own. */
  selectionKey?: string;
}) {
  const tileset = useMemo(
    () => ensureTilesetTiles(normalizeTilesetPayload(payload)),
    [payload],
  );
  const [tileSize, setTileSize] = useState({
    width: tileset.tileWidth,
    height: tileset.tileHeight,
  });
  useEffect(() => {
    setTileSize({ width: tileset.tileWidth, height: tileset.tileHeight });
  }, [tileset.tileWidth, tileset.tileHeight]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const editing = useOptionalTilesetEditing();
  const selectedIds = currentTileSelection(
    tileset,
    editing?.selectedTileIds ?? [],
  );
  const selectedId = selectedIds[0] ?? 1;
  const assets = useAssetOptions();
  const textureName = assets.find(
    (asset) => asset.guid === tileset.textureGuid,
  )?.name;
  const selected =
    tileset.tiles.find((tile) => tile.id === selectedId) ?? tileset.tiles[0];
  const [selectedShape, selectShape] = useCollision2DSelection(`${selectionKey}:${selected?.id ?? 1}`);

  /** `field` marks a continuous edit whose scrub is one undo step. */
  const commit = (next: TilesetPayload, field?: string) => {
    const record = ensureTilesetTiles(next) as unknown as Record<string, unknown>;
    if (field) onChange(record, `tileset:${field}`);
    else onChange(record);
  };

  const patchTile = (patch: Partial<TilesetTile>, field?: string) => {
    if (!selected) return;
    const ids = new Set(selectedIds);
    commit({
      ...tileset,
      tiles: tileset.tiles.map((tile) =>
        ids.has(tile.id) ? { ...tile, ...patch } : tile,
      ),
    }, field ? `tiles:${selectedIds.join(",")}:${field}` : undefined);
  };

  /** Every selected tile takes the edited shape list; a drag or scrub passes its own merge key. */
  const patchTileCollision = (collision: Collision2D, mergeKey?: string) => {
    const ids = new Set(selectedIds);
    const record = ensureTilesetTiles({
      ...tileset,
      tiles: tileset.tiles.map((tile) => (ids.has(tile.id) ? { ...tile, collision } : tile)),
    }) as unknown as Record<string, unknown>;
    if (mergeKey) onChange(record, mergeKey);
    else onChange(record);
  };

  const terrains = tileset.terrains ?? [];
  const { activateDockPanel } = useDocumentActions();
  const editAutotiles = () => activateDockPanel(AUTOTILES_WINDOW);

  const tileTerrain = selected?.terrain ? tilesetTerrainById(tileset, selected.terrain.id) : null;

  const preview = useTexturePreview(tileset.textureGuid);
  const tileSizeDirty =
    Math.floor(tileSize.width) !== tileset.tileWidth ||
    Math.floor(tileSize.height) !== tileset.tileHeight;
  const shapeCount = selected?.collision.length ?? 0;
  const atlasRows: PropertyRow[] = [
    {
      id: "texture",
      kind: "asset",
      label: "Texture",
      value: tileset.textureGuid,
      placeholder: "None",
      onPick: () => setPickerOpen(true),
      onChange: (value) => commit({ ...tileset, textureGuid: value }),
      ...assetRowIdentity(
        textureName ? { name: textureName, type: "Texture" } : undefined,
      ),
    },
    {
      id: "atlasWidth",
      kind: "number",
      label: "Atlas Width",
      value: tileset.atlasWidth,
      disabled: true,
      onChange: () => {},
    },
    {
      id: "atlasHeight",
      kind: "number",
      label: "Atlas Height",
      value: tileset.atlasHeight,
      disabled: true,
      onChange: () => {},
    },
  ];
  const tileSizeRows: PropertyRow[] = [
    {
      id: "tileWidth",
      kind: "number",
      label: "Tile Width",
      value: tileSize.width,
      min: 1,
      ...WHOLE_PIXELS,
      onChange: (width) => setTileSize((current) => ({ ...current, width: Math.floor(width) })),
    },
    {
      id: "tileHeight",
      kind: "number",
      label: "Tile Height",
      value: tileSize.height,
      min: 1,
      ...WHOLE_PIXELS,
      onChange: (height) => setTileSize((current) => ({ ...current, height: Math.floor(height) })),
    },
  ];
  const layoutRows: PropertyRow[] = [
    {
      id: "margin",
      kind: "number",
      label: "Margin",
      value: tileset.margin,
      min: 0,
      ...WHOLE_PIXELS,
      // Fewer tiles fit a wider margin or spacing, and those past the last lose what was set on them.
      commitOnEnd: true,
      onChange: (value) => commit({ ...tileset, margin: Math.floor(value) }, "margin"),
    },
    {
      id: "spacing",
      kind: "number",
      label: "Spacing",
      value: tileset.spacing,
      min: 0,
      ...WHOLE_PIXELS,
      commitOnEnd: true,
      onChange: (value) => commit({ ...tileset, spacing: Math.floor(value) }, "spacing"),
    },
  ];
  const missingFrames = [...new Set((selected?.animation ?? []).filter((id) => id > tilesetAtlasTileCount(tileset)))];
  const tileRows: PropertyRow[] = [
    {
      id: "flags",
      kind: "flags",
      label: "Tile Flags",
      value: selected?.flags ?? 0,
      bitCount: 8,
      onChange: (flags) => patchTile({ flags }),
    },
    {
      id: "animation",
      kind: "text",
      label: "Animation Frames",
      value: (selected?.animation ?? []).join(", "),
      error: missingFrames.length === 0 ? undefined
        : missingFrames.length === 1 ? `Tile ${missingFrames[0]} is not in this Tileset.`
          : `Tiles ${missingFrames.join(", ")} are not in this Tileset.`,
      onChange: (value) =>
        patchTile({
          animation: value
            .split(/[,\s]+/)
            .map((entry) => Number(entry))
            .filter((id) => Number.isInteger(id) && id > 0),
        }),
    },
    {
      id: "animationFrameDurationMs",
      kind: "number",
      label: "Frame Duration",
      unit: "ms",
      value: selected?.animationFrameDurationMs ?? DEFAULT_TILE_ANIMATION_FRAME_DURATION_MS,
      min: 1,
      precision: 0,
      sensitivity: 1,
      onChange: (value) =>
        patchTile(
          { animationFrameDurationMs: Math.floor(value) },
          "animationFrameDurationMs",
        ),
    },
  ];
  return (
    <div data-testid="tileset-editor">
      <PropertyGrid title="Atlas" rows={atlasRows} />
      <PropertyGrid title="Grid" rows={tileSizeRows} />
      <div className="flex items-center justify-end gap-2 px-2 pb-1.5">
        {tileSizeDirty ? (
          <span className="mr-auto text-xs text-muted-foreground">Rebuilds the tile grid.</span>
        ) : null}
        <Button
          variant="outline"
          size="sm"
          disabled={!tileSizeDirty}
          onClick={() =>
            commit({
              ...tileset,
              tileWidth: tileSize.width,
              tileHeight: tileSize.height,
            })
          }
          data-testid="tileset-confirm-tile-size"
        >
          Confirm Tile Size
        </Button>
      </div>
      <PropertyGrid rows={layoutRows} />
      <PropertySectionTitle>Autotiles</PropertySectionTitle>
      <div className="flex items-center gap-2 px-2 py-1.5" data-testid="tileset-autotiles-summary">
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground tabular-nums" data-testid="tileset-autotiles-count">
          {terrains.length === 0 ? "No Autotiles" : terrains.length === 1 ? "1 Autotile" : `${terrains.length} Autotiles`}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="pointer-coarse:min-h-[var(--touch-control)]"
          onClick={() => editAutotiles()}
          data-testid="tileset-edit-autotiles"
        >
          <Grid3x3Icon data-icon="inline-start" />
          Edit Autotiles
        </Button>
      </div>
      <PropertySectionTitle>
        {selectedIds.length > 1 ? "Selected Tiles" : "Selected Tile"}
      </PropertySectionTitle>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-2">
        <TileSwatch tileset={tileset} tileId={selected?.id ?? 1} imageUrl={preview.url} />
        <div className="flex min-w-32 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-medium" data-testid="tileset-selected-label">
            {selectedIds.length > 1
              ? `${selectedIds.length} Tiles`
              : `Tile ${selected?.id ?? 1}`}
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {selectedIds.length > 1
              ? "Edits apply to every selected tile."
              : tileGridLabel(tileset, selected?.id ?? 1)}
          </span>
        </div>
        <Badge variant={shapeCount === 0 ? "outline" : "secondary"} className="font-normal" data-testid="tileset-selected-collision">
          {shapeCount === 0 ? "No Collision" : shapeCount === 1 ? "1 Shape" : `${shapeCount} Shapes`}
        </Badge>
        {tileTerrain ? (
          <Badge variant="secondary" className="font-normal" data-testid="tileset-selected-terrain">
            {tileTerrain.name}
          </Badge>
        ) : null}
      </div>
      <FieldSet className="gap-1 p-2" data-testid="tileset-collision-section">
        <FieldLegend variant="label" className="mb-0 text-xs">Collision</FieldLegend>
        {/* The tile drawn large with its shapes, edited as the Sprite Preview edits a Sprite's. */}
        <div
          className="relative w-full max-w-48 self-start"
          style={{ aspectRatio: `${tileset.tileWidth} / ${tileset.tileHeight}` }}
          data-testid="tileset-collision-tile"
        >
          <TileSwatch tileset={tileset} tileId={selected?.id ?? 1} imageUrl={preview.url} className="absolute inset-0 size-full rounded-none" testId="tileset-collision-swatch" />
          <Collision2DOverlay
            key={selected?.id}
            shapes={selected?.collision ?? []}
            selected={selectedShape}
            onSelect={selectShape}
            pixels={{ width: tileset.tileWidth, height: tileset.tileHeight }}
            onChange={(collision) => patchTileCollision(collision)}
            data-testid="tileset-collision"
          />
        </div>
        <Collision2DShapeList
          shapes={selected?.collision ?? []}
          selected={selectedShape}
          onSelect={selectShape}
          pixels={{ width: tileset.tileWidth, height: tileset.tileHeight }}
          mergeKey={`tileset:tiles:${selectedIds.join(",")}:collision`}
          onChange={(collision, mergeKey) => patchTileCollision(collision, mergeKey)}
          data-testid="tileset-collision-shapes"
        />
      </FieldSet>
      <PropertyGrid rows={tileRows} />
      <AssetPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        assets={assets}
        allowedTypes={["Texture"]}
        onPick={(guid) => {
          commit({ ...tileset, textureGuid: guid });
          setPickerOpen(false);
        }}
        data-testid="tileset-texture-picker"
      />
    </div>
  );
}

function currentTileSelection(
  tileset: TilesetPayload,
  ids: number[],
): number[] {
  const available = new Set(tileset.tiles.map((tile) => tile.id));
  const selected = ids.filter((id) => available.has(id));
  return selected.length ? selected : [tileset.tiles[0]?.id ?? 1];
}

/** The toolbar preset a tile's shapes match: none, or one full Physics and Light box. */
function collisionEnum(value: Collision2D | undefined): "none" | "full" | null {
  if (!value || value.length === 0) return "none";
  return fullCollision2DBlocks(value) === "physicsAndLight" ? "full" : null;
}

function collisionPreset(value: string): Collision2D {
  return value === "full" ? [fullCollision2DBox()] : [];
}

/** Picker rows for every indexed asset, rebuilt when the registry changes rather than per render. */
function useAssetOptions() {
  const { assetRegistry, registryEpoch } = useRegistryState();
  return useMemo(() => {
    void registryEpoch;
    return (assetRegistry?.list() ?? []).map((asset) => ({
      guid: asset.header.guid,
      name: asset.header.name,
      type: asset.header.type,
      path: asset.path,
    }));
  }, [assetRegistry, registryEpoch]);
}

function tileGridLabel(tileset: TilesetPayload, tileId: number): string {
  const rect = tilesetTileRect(tileset, tileId);
  if (!rect) return "Outside the atlas";
  const column = Math.round((rect.x - tileset.margin) / (tileset.tileWidth + tileset.spacing)) + 1;
  const row = Math.round((rect.y - tileset.margin) / (tileset.tileHeight + tileset.spacing)) + 1;
  return `Column ${column}, Row ${row}`;
}
