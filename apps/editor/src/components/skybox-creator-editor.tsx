import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AssetPicker,
  PanelFrame,
  PropertyGrid,
  PropertySectionTitle,
  ToolbarStrip,
  assetRowIdentity,
  usePanZoomSurface,
  type PropertyRow,
} from "@haptic/editor-kit";
import {
  decodeSourceToRgba,
  defaultSkyboxCreatorSourcePlacement,
  fitSourceIntoSkyboxNet,
  newAssetGuid,
  scaleSkyboxCreatorSourcePlacement,
  normalizeSkyboxCreatorPayload,
  SKYBOX_CREATOR_COMPASS_FACES,
  SKYBOX_CREATOR_COMPASS_TO_BABYLON,
  SKYBOX_CREATOR_NET_CELLS,
  SKYBOX_CREATOR_NET_COLS,
  SKYBOX_CREATOR_NET_ROWS,
  type SkyboxCreatorCompassFace,
  type SkyboxCreatorPayload,
  type SkyboxCreatorSourcePlacement,
} from "@haptic/assets";
import {
  SKYBOX_FACE_KEYS,
  type SkyboxFaceKey,
} from "@haptic/core";
import { encodePngRgba } from "@haptic/render";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import { BoxIcon, ImageIcon, Maximize2Icon } from "lucide-react";
import { cn } from "@haptic/ui/lib/utils";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
  useSourceControl,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import {
  readTextureImageBytes,
  writeSkyboxCreatorFaceAssets,
} from "../lib/skybox-creator-create";
import {
  SkyboxCreatorPreviewCanvas,
  type SkyboxCreatorPreviewFacePngs,
} from "./skybox-creator-preview-canvas";
import { SkyboxCreatorSourceOverlay } from "./skybox-creator-source-overlay";
import { asRecord } from "../lib/as-record";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import { usePanZoomDrive } from "../lib/use-pan-zoom-drive";

const SOURCE_DECODE_MAX = 16384;
/** Longest side the previews decode, for 1024-pixel faces: each placement change cuts and encodes all six on the main thread. */
const PREVIEW_DECODE_MAX = 4096;
const SKYBOX_CREATOR_SOURCE_MERGE_KEY = "skybox-creator-source";

type DecodedSkyboxSource = {
  rgba: Uint8Array;
  width: number;
  height: number;
};

function texturePathForGuid(
  assets: ReadonlyArray<IndexedAsset>,
  guid: string | null,
): string | null {
  if (!guid) return null;
  return assets.find((asset) => asset.header.guid === guid)?.path ?? null;
}

function useSkyboxCreatorDecodedSource(sourceTextureGuid: string | null) {
  const { readAssetChunk } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const texturePath = texturePathForGuid(
    (assetRegistry?.list() ?? []) as IndexedAsset[],
    sourceTextureGuid,
  );
  const [decoded, setDecoded] = useState<DecodedSkyboxSource | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    setDecoded(null);
    setUrl(null);
    setError(null);
    if (!sourceTextureGuid) return;
    if (!texturePath || !readAssetChunk) {
      setError("The source Texture is missing.");
      return;
    }
    void (async () => {
      try {
        const image = await readTextureImageBytes(readAssetChunk, texturePath);
        if (cancelled) return;
        if (!image) {
          setError("The source Texture has no image data.");
          return;
        }
        objectUrl = URL.createObjectURL(
          new Blob([image.bytes as Uint8Array<ArrayBuffer>], image.mime ? { type: image.mime } : undefined),
        );
        setUrl(objectUrl);
        const result = await decodeSourceToRgba(
          image.bytes,
          PREVIEW_DECODE_MAX,
          image.mime ?? undefined,
        );
        if (!cancelled) {
          setDecoded({
            rgba: result.rgba,
            width: result.width,
            height: result.height,
          });
        }
      } catch (reason) {
        if (cancelled) return;
        const message = reason instanceof Error ? reason.message.trim() : "";
        setError(message || "The source Texture could not be decoded.");
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [readAssetChunk, sourceTextureGuid, texturePath]);

  return { decoded, url, error };
}

const COMPASS_LABEL: Record<SkyboxCreatorCompassFace, string> = {
  up: "Up",
  left: "Left",
  front: "Front",
  right: "Right",
  back: "Back",
  down: "Down",
};

const SKYBOX_FACE_AXIS: Record<SkyboxFaceKey, string> = {
  px: "+X",
  py: "+Y",
  pz: "+Z",
  nx: "−X",
  ny: "−Y",
  nz: "−Z",
};

const COMPASS_FOR_FACE = Object.fromEntries(
  Object.entries(SKYBOX_CREATOR_COMPASS_TO_BABYLON).map(([compass, key]) => [key, compass]),
) as Record<SkyboxFaceKey, SkyboxCreatorCompassFace>;

const TOOL_ITEM = "pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]";

type IndexedAsset = {
  header: { guid: string; name: string; type: string };
  path: string;
  rootId: string;
};

function identityFor(assets: ReadonlyArray<IndexedAsset>, guid: string | null) {
  const asset = guid
    ? assets.find((entry) => entry.header.guid === guid)
    : undefined;
  return asset
    ? assetRowIdentity({ name: asset.header.name, type: asset.header.type })
    : {};
}

function pickerAssets(list: ReadonlyArray<IndexedAsset>) {
  return list
    .filter((asset) => asset.header.type === "Texture")
    .map((asset) => ({
      guid: asset.header.guid,
      name: asset.header.name,
      type: asset.header.type,
      path: asset.path,
    }));
}

function netCellFace(col: number, row: number): SkyboxCreatorCompassFace | null {
  for (const compass of SKYBOX_CREATOR_COMPASS_FACES) {
    const cell = SKYBOX_CREATOR_NET_CELLS[compass];
    if (cell.col === col && cell.row === row) return compass;
  }
  return null;
}

function placementFromKey(key: string): SkyboxCreatorSourcePlacement | null {
  if (!key) return null;
  const parts = key.split(",").map(Number);
  const x = parts[0];
  const y = parts[1];
  const width = parts[2];
  const height = parts[3];
  const rotation = parts[4] ?? 0;
  if (
    x === undefined ||
    y === undefined ||
    width === undefined ||
    height === undefined
  ) {
    return null;
  }
  return { x, y, width, height, ...(rotation ? { rotation } : {}) };
}

/** Why Create Skybox Textures is unavailable, shown beside it while it is. */
const NO_SOURCE_REASON = "Choose a source Texture first.";

function CreateSkyboxButton({
  onClick,
  disabled,
  className,
  variant = "default",
  describedBy,
}: {
  onClick: () => void;
  disabled?: boolean;
  className?: string;
  variant?: "default" | "outline";
  /** The id of the visible text saying why the button is disabled. */
  describedBy?: string;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant={variant}
      disabled={disabled}
      aria-describedby={describedBy}
      className={className ? `${TOOL_ITEM} ${className}` : TOOL_ITEM}
      data-testid="skybox-creator-create"
      onClick={onClick}
    >
      <BoxIcon />
      Create Skybox Textures
    </Button>
  );
}

function createdFaceCount(helper: SkyboxCreatorPayload): number {
  return SKYBOX_FACE_KEYS.filter((key) => helper.generatedFaces[key]).length;
}

function SkyboxCreatorAlert({ message }: { message: string }) {
  return (
    <Alert variant="destructive" data-testid="skybox-creator-alert">
      <AlertTitle>Couldn&apos;t Create Skybox Textures</AlertTitle>
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

function useSkyboxCreatorCreate(
  payload: Record<string, unknown>,
  helperPath: string,
  onChange: (next: Record<string, unknown>) => void,
) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const { readAssetChunk, refreshAssetRegistry } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const { sourceControl } = useSourceControl();
  // Create awaits the image read and the face writes; its commit must start
  // from the document as it is then, not from the render that was clicked.
  const payloadRef = useRef(payload);
  payloadRef.current = payload;

  const create = async () => {
    const helper = normalizeSkyboxCreatorPayload(payload);
    setError(null);
    if (!helper.sourceTextureGuid) {
      setError("Choose a Texture before creating skybox faces.");
      return;
    }
    const assets = (assetRegistry?.list() ?? []) as IndexedAsset[];
    const source = assets.find(
      (asset) => asset.header.guid === helper.sourceTextureGuid,
    );
    if (!source || !readAssetChunk) {
      setError("The source Texture is missing.");
      return;
    }
    if (!assetRegistry?.createAsset || !assetRegistry.deleteAsset) {
      setError("The asset registry is unavailable.");
      return;
    }
    setBusy(true);
    try {
      const image = await readTextureImageBytes(readAssetChunk, source.path);
      if (!image) {
        setError("The source Texture has no image data.");
        return;
      }
      const decoded = await decodeSourceToRgba(
        image.bytes,
        SOURCE_DECODE_MAX,
        image.mime ?? undefined,
      );
      const helperAsset = assets.find((asset) => asset.path === helperPath);
      const rootId = helperAsset?.rootId ?? source.rootId ?? "project";
      const root = assetRegistry.getRoot?.(rootId);
      const pathPrefix = root?.pathPrefix ?? "assets";
      const existingByGuid = new Map(
        assets.map((asset) => [asset.header.guid, { path: asset.path }]),
      );
      const occupiedPaths = new Set(assets.map((asset) => asset.path));
      const generatedFaces = await writeSkyboxCreatorFaceAssets({
        helperPath,
        payload: helper,
        rgba: decoded.rgba,
        width: decoded.width,
        height: decoded.height,
        existingByGuid,
        occupiedPaths,
        rootId,
        pathPrefix,
        encodePng: encodePngRgba,
        newGuid: newAssetGuid,
        createAsset: (id, relativePath, result) =>
          assetRegistry.createAsset(id, relativePath, result),
        deleteAsset: (guid) => assetRegistry.deleteAsset(guid),
        sourceControl,
      });
      onChange({ ...normalizeSkyboxCreatorPayload(payloadRef.current), generatedFaces });
      await refreshAssetRegistry?.();
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : "";
      setError(message || "The source Texture could not be decoded.");
    } finally {
      setBusy(false);
    }
  };

  return { error, busy, create };
}

export function SkyboxCreatorPreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = asRecord(doc?.content);
  const helperPath = doc?.ref.path ?? "";
  const { error, busy, create } = useSkyboxCreatorCreate(
    payload,
    helperPath,
    (next) => {
      void applyAssetDocumentChange(documentId, next);
    },
  );
  return (
    <PanelFrame data-testid="skybox-creator-preview-panel">
      <SkyboxCreatorPreview
        payload={payload}
        onCreate={() => {
          void create();
        }}
        creating={busy}
        error={error}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}

export function SkyboxCreatorCubemapPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const doc = useOpenDocument(documentId);
  const payload = asRecord(doc?.content);
  return (
    <PanelFrame data-testid="skybox-creator-cubemap-panel">
      <SkyboxCreatorCubemap payload={payload} />
    </PanelFrame>
  );
}

export function SkyboxCreatorDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const doc = useOpenDocument(documentId);
  const payload = asRecord(doc?.content);
  const helperPath = doc?.ref.path ?? "";
  return (
    <PanelFrame data-testid="skybox-creator-details-panel">
      <SkyboxCreatorEditor
        payload={payload}
        helperPath={helperPath}
        onChange={(next, mergeKey) => {
          void applyAssetDocumentChange(documentId, next, mergeKey);
        }}
      />
    </PanelFrame>
  );
}


/** The net in artboard units: four by three square cells. */
const NET_ARTBOARD = { width: SKYBOX_CREATOR_NET_COLS * 100, height: SKYBOX_CREATOR_NET_ROWS * 100 };
/** Leaves room for the rotate handle, which sits above a source fitted to the net. */
const NET_INSET = 32;

/** The fitted scale, so the zoom readout says 100% when the net fits. */
function fitNetScale(surface: { width: number; height: number }): number {
  const width = surface.width - NET_INSET * 2;
  const height = surface.height - NET_INSET * 2;
  if (width <= 0 || height <= 0) return 1;
  return Math.min(width / NET_ARTBOARD.width, height / NET_ARTBOARD.height);
}

export function SkyboxCreatorPreview({
  payload,
  onCreate,
  creating,
  error,
  onChange,
}: {
  payload: Record<string, unknown>;
  onCreate: () => void;
  creating?: boolean;
  error?: string | null;
  onChange?: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const helper = normalizeSkyboxCreatorPayload(payload);
  const { decoded, url } = useSkyboxCreatorDecodedSource(helper.sourceTextureGuid);
  const { assetRegistry } = useRegistryState();
  const [pickerOpen, setPickerOpen] = useState(false);
  const created = createdFaceCount(helper);
  const statusId = useId();
  const netRef = useRef<HTMLDivElement>(null);
  // The 4 x 3 net is an artboard: drag empty space to move it, pinch or wheel to zoom.
  const panZoom = usePanZoomSurface({ content: NET_ARTBOARD, base: "fit", inset: NET_INSET });
  const view = panZoom.view;
  const zoomDrive = usePanZoomDrive(panZoom);

  const cells = useMemo(() => {
    const rows: Array<{
      col: number;
      row: number;
      compass: SkyboxCreatorCompassFace | null;
    }> = [];
    for (let row = 0; row < SKYBOX_CREATOR_NET_ROWS; row++) {
      for (let col = 0; col < SKYBOX_CREATOR_NET_COLS; col++) {
        rows.push({ col, row, compass: netCellFace(col, row) });
      }
    }
    return rows;
  }, []);

  const overlayPlacement: SkyboxCreatorSourcePlacement | null =
    helper.sourcePlacement ??
    (decoded
      ? defaultSkyboxCreatorSourcePlacement(decoded.width, decoded.height)
      : null);

  const commitPlacement = (sourcePlacement: SkyboxCreatorSourcePlacement) => {
    onChange?.(
      { ...helper, sourcePlacement },
      SKYBOX_CREATOR_SOURCE_MERGE_KEY,
    );
  };

  return (
    <div
      className="flex h-full min-h-0 flex-col"
      data-testid="skybox-creator-preview"
    >
      <ToolbarStrip className="shrink-0 gap-2 py-1">
        <CreateSkyboxButton
          disabled={creating || !helper.sourceTextureGuid}
          describedBy={creating || !helper.sourceTextureGuid ? statusId : undefined}
          onClick={onCreate}
        />
        <span id={statusId} role="status" className="min-w-0 truncate text-xs text-muted-foreground" data-testid="skybox-creator-status">
          {creating
            ? "Creating Faces…"
            : !helper.sourceTextureGuid
              ? NO_SOURCE_REASON
              : created > 0
              ? `${created} of 6 Faces Created`
              : "No Faces Created"}
        </span>
        <span className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {helper.sourceTextureGuid ? (
            <span className="min-w-0 truncate">Drag the Texture to line up the faces.</span>
          ) : null}
          <span className="tabular-nums" data-testid="skybox-creator-zoom">
            {view ? `${Math.round((view.scale / fitNetScale(panZoom.surfaceSize)) * 100)}%` : null}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={TOOL_ITEM}
            disabled={!panZoom.adjusted}
            onClick={panZoom.reset}
            data-testid="skybox-creator-fit"
          >
            <Maximize2Icon />
            Fit
          </Button>
        </span>
      </ToolbarStrip>
      <div className="flex min-h-0 flex-1 flex-col gap-2 bg-sidebar">
        {error ? <div className="px-3 pt-3"><SkyboxCreatorAlert message={error} /></div> : null}
        <div
          ref={panZoom.surfaceRef}
          {...panZoom.surfaceProps}
          className="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden active:cursor-grabbing"
          data-testid="skybox-creator-net-host"
        >
          <div
            ref={netRef}
            className={cn("absolute rounded-md bg-background ring-1 ring-border", !view && "invisible")}
            style={view ? { left: view.x, top: view.y, width: NET_ARTBOARD.width * view.scale, height: NET_ARTBOARD.height * view.scale } : undefined}
            data-testid="skybox-creator-net"
          >
            {helper.sourceTextureGuid && overlayPlacement && onChange ? (
              <SkyboxCreatorSourceOverlay
                placement={overlayPlacement}
                imageUrl={url}
                onChange={commitPlacement}
                getNetRect={() => netRef.current?.getBoundingClientRect()}
              />
            ) : null}
            <div
              className="pointer-events-none absolute inset-0 z-20 grid"
              style={{
                gridTemplateColumns: `repeat(${SKYBOX_CREATOR_NET_COLS}, 1fr)`,
                gridTemplateRows: `repeat(${SKYBOX_CREATOR_NET_ROWS}, 1fr)`,
              }}
            >
              {cells.map((cell) => (
                <div
                  key={`${cell.col}-${cell.row}`}
                  data-testid={
                    cell.compass
                      ? `skybox-creator-cell-${cell.compass}`
                      : undefined
                  }
                  className={
                    cell.compass
                      ? "relative p-1 shadow-[inset_0_0_0_1px_var(--color-border)]"
                      : "bg-background/70"
                  }
                >
                  {cell.compass ? (
                    <span className="inline-flex items-center gap-1 rounded-sm bg-background/85 px-1 text-[10px] font-medium leading-4 text-foreground shadow-xs">
                      <span>{COMPASS_LABEL[cell.compass]}</span>
                      <span className="text-muted-foreground">
                        {SKYBOX_FACE_AXIS[SKYBOX_CREATOR_COMPASS_TO_BABYLON[cell.compass]]}
                      </span>
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
            {helper.sourceTextureGuid ? null : (
              <Empty
                className="absolute inset-0 z-30 rounded-none border-0 bg-background"
                data-testid="skybox-creator-empty"
              >
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <ImageIcon />
                  </EmptyMedia>
                  <EmptyTitle>No Texture</EmptyTitle>
                  <EmptyDescription>
                    Choose a cross-layout Texture, then line it up on the 4×3 net
                    to create six skybox faces.
                  </EmptyDescription>
                </EmptyHeader>
                {onChange ? (
                  <EmptyContent>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className={TOOL_ITEM}
                      data-testid="skybox-creator-pick-texture"
                      onClick={() => setPickerOpen(true)}
                    >
                      Pick Texture
                    </Button>
                  </EmptyContent>
                ) : null}
              </Empty>
            )}
          </div>
          {view ? (
            <div className="pointer-events-none absolute bottom-3 right-3 z-40">
              <ViewportZoomControls drive={zoomDrive} testId="skybox-creator-net-zoom-controls" />
            </div>
          ) : null}
        </div>
      </div>
      <AssetPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        assets={pickerAssets((assetRegistry?.list() ?? []) as IndexedAsset[])}
        allowedTypes={["Texture"]}
        title="Pick Texture"
        onPick={(sourceTextureGuid) => {
          onChange?.({ ...helper, sourceTextureGuid, sourcePlacement: null });
          setPickerOpen(false);
        }}
        data-testid="skybox-creator-preview-texture-picker"
      />
    </div>
  );
}

/**
 * Size against the contain-fit of an image with this placement's proportions:
 * 100% is as large as the net allows without cropping.
 */
function placementScale(placement: SkyboxCreatorSourcePlacement): number {
  const aspect = (placement.width * SKYBOX_CREATOR_NET_COLS) / (placement.height * SKYBOX_CREATOR_NET_ROWS);
  const fitted = defaultSkyboxCreatorSourcePlacement(aspect * 1000, 1000);
  return fitted.width > 0 ? placement.width / fitted.width : 1;
}

/** Quiet time after a placement change before the Cubemap preview rebuilds. */
const CUBEMAP_PLACEMENT_SETTLE_MS = 150;

export function SkyboxCreatorCubemap({
  payload,
}: {
  payload: Record<string, unknown>;
}) {
  const helper = normalizeSkyboxCreatorPayload(payload);
  const { decoded, error } = useSkyboxCreatorDecodedSource(helper.sourceTextureGuid);
  const [facePngs, setFacePngs] = useState<SkyboxCreatorPreviewFacePngs | null>(
    null,
  );
  const placementKey = helper.sourcePlacement
    ? `${helper.sourcePlacement.x},${helper.sourcePlacement.y},${helper.sourcePlacement.width},${helper.sourcePlacement.height},${helper.sourcePlacement.rotation ?? 0}`
    : "";

  const slicedSourceRef = useRef<typeof decoded>(null);

  useEffect(() => {
    if (!decoded) {
      slicedSourceRef.current = null;
      setFacePngs(null);
      return;
    }
    const slice = () => {
      const sliced = fitSourceIntoSkyboxNet(
        decoded.rgba,
        decoded.width,
        decoded.height,
        placementFromKey(placementKey),
      );
      const pngs = {} as SkyboxCreatorPreviewFacePngs;
      for (const key of SKYBOX_FACE_KEYS) {
        const face = sliced.faces[key];
        pngs[key] = encodePngRgba(face.size, face.size, face.rgba);
      }
      setFacePngs(pngs);
    };
    // A new source shows at once. A placement drag edits on every pointer
    // move, so re-encoding six faces and rebuilding the preview waits for it
    // to settle.
    if (slicedSourceRef.current !== decoded) {
      slicedSourceRef.current = decoded;
      slice();
      return;
    }
    const timer = window.setTimeout(slice, CUBEMAP_PLACEMENT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [decoded, placementKey]);

  return (
    <div
      className="relative flex h-full min-h-0 overflow-hidden bg-sidebar"
      data-testid="skybox-creator-cubemap"
    >
      {facePngs ? (
        <SkyboxCreatorPreviewCanvas facePngs={facePngs} />
      ) : (
        <Empty className="m-auto border-0" data-testid="skybox-creator-cubemap-empty">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <BoxIcon />
            </EmptyMedia>
            <EmptyTitle>No Cubemap</EmptyTitle>
            <EmptyDescription>
              {!helper.sourceTextureGuid
                ? "Choose a Texture to look around the skybox here."
                : (error ?? "Decoding the Texture…")}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
    </div>
  );
}

export function SkyboxCreatorEditor({
  payload,
  helperPath,
  onChange,
}: {
  payload: Record<string, unknown>;
  helperPath: string;
  /** `mergeKey` groups one field scrub into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const helper = normalizeSkyboxCreatorPayload(payload);
  const [pickerOpen, setPickerOpen] = useState(false);
  const { assetRegistry } = useRegistryState();
  const assets = (assetRegistry?.list() ?? []) as IndexedAsset[];
  const { error, busy, create } = useSkyboxCreatorCreate(
    payload,
    helperPath,
    onChange,
  );
  const commit = (next: SkyboxCreatorPayload, mergeKey?: string) => {
    const normalized = normalizeSkyboxCreatorPayload(next) as unknown as Record<string, unknown>;
    if (mergeKey) onChange(normalized, mergeKey);
    else onChange(normalized);
  };
  // Before the image is first moved it sits contain-fitted; the Texture's own size gives that fit.
  const sourceHeader = assets.find((asset) => asset.header.guid === helper.sourceTextureGuid)?.header as
    | { payload?: { sourceWidth?: unknown; sourceHeight?: unknown } }
    | undefined;
  const sourceWidth = Number(sourceHeader?.payload?.sourceWidth);
  const sourceHeight = Number(sourceHeader?.payload?.sourceHeight);
  const placement = helper.sourcePlacement ??
    (sourceWidth > 0 && sourceHeight > 0 ? defaultSkyboxCreatorSourcePlacement(sourceWidth, sourceHeight) : null);
  const place = (next: SkyboxCreatorSourcePlacement, field: string) =>
    commit({ ...helper, sourcePlacement: next }, `skybox-creator-placement:${field}`);
  const placementRows: PropertyRow[] = placement
    ? [
        {
          id: "placement-position",
          kind: "vector3",
          label: "Position",
          unit: "%",
          value: [placement.x * 100, placement.y * 100, 0],
          axes: ["X", "Y"],
          onChange: ([x, y]) => place({ ...placement, x: x / 100, y: y / 100 }, "position"),
        },
        {
          id: "placement-size",
          kind: "vector3",
          label: "Size",
          unit: "%",
          value: [placement.width * 100, placement.height * 100, 0],
          axes: ["W", "H"],
          onChange: ([width, height]) =>
            place({ ...placement, width: Math.max(0.1, width) / 100, height: Math.max(0.1, height) / 100 }, "size"),
        },
        {
          id: "placement-rotation",
          kind: "number",
          label: "Rotation",
          unit: "deg",
          value: placement.rotation ?? 0,
          onChange: (rotation) => place({ ...placement, rotation }, "rotation"),
        },
        {
          id: "placement-scale",
          kind: "number",
          label: "Scale",
          unit: "%",
          value: placementScale(placement) * 100,
          min: 1,
          onChange: (scale) =>
            place(scaleSkyboxCreatorSourcePlacement(placement, Math.max(1, scale) / 100 / placementScale(placement)), "scale"),
        },
      ]
    : [];

  const sourceRows: PropertyRow[] = [
    {
      id: "source",
      kind: "asset",
      label: "Texture",
      value: helper.sourceTextureGuid,
      placeholder: "None",
      onPick: () => setPickerOpen(true),
      onChange: (sourceTextureGuid) =>
        commit({ ...helper, sourceTextureGuid, sourcePlacement: null }),
      ...identityFor(assets, helper.sourceTextureGuid),
    },
  ];
  const faceRows: PropertyRow[] = SKYBOX_FACE_KEYS.map((key) => ({
    id: `face-${key}`,
    kind: "asset" as const,
    label: `${COMPASS_LABEL[COMPASS_FOR_FACE[key]]} (${SKYBOX_FACE_AXIS[key]})`,
    value: helper.generatedFaces[key],
    placeholder: "Not Created",
    disabled: true,
    onPick: () => {},
    onChange: () => {},
    ...identityFor(assets, helper.generatedFaces[key]),
  }));
  const created = createdFaceCount(helper);
  const createBlocker = busy ? "Creating Faces…" : !helper.sourceTextureGuid ? NO_SOURCE_REASON : null;
  const createReasonId = useId();

  return (
    <div className="flex flex-col" data-testid="skybox-creator-editor">
      {error ? (
        <div className="p-2">
          <SkyboxCreatorAlert message={error} />
        </div>
      ) : null}
      <PropertyGrid title="Source" rows={sourceRows} />
      {placementRows.length > 0 ? (
        <>
          <PropertySectionTitle
            aside={
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className={TOOL_ITEM}
                disabled={!helper.sourcePlacement}
                onClick={() => commit({ ...helper, sourcePlacement: null })}
                data-testid="skybox-creator-placement-reset"
              >
                Fit to Net
              </Button>
            }
          >
            Placement
          </PropertySectionTitle>
          <PropertyGrid rows={placementRows} />
        </>
      ) : null}
      <div className="flex flex-col gap-1 px-2 pb-2">
        <CreateSkyboxButton
          className="w-full"
          variant="outline"
          disabled={busy || !helper.sourceTextureGuid}
          describedBy={createBlocker ? createReasonId : undefined}
          onClick={() => void create()}
        />
        {createBlocker ? (
          <p id={createReasonId} role="status" className="text-xs text-muted-foreground">
            {createBlocker}
          </p>
        ) : null}
      </div>
      <PropertySectionTitle
        aside={
          <span className="text-xs font-normal tabular-nums text-muted-foreground" data-testid="skybox-creator-face-count">
            {created} / 6
          </span>
        }
      >
        Generated Faces
      </PropertySectionTitle>
      {created > 0 ? (
        <PropertyGrid rows={faceRows} />
      ) : (
        <p className="px-2 py-2 text-xs text-muted-foreground" data-testid="skybox-creator-faces-empty">
          Create writes six Textures next to this asset and fills them in here.
        </p>
      )}
      <AssetPicker
        open={pickerOpen}
        onOpenChange={setPickerOpen}
        assets={pickerAssets(assets)}
        allowedTypes={["Texture"]}
        title="Pick Texture"
        allowNone
        onPick={(sourceTextureGuid) => {
          commit({ ...helper, sourceTextureGuid, sourcePlacement: null });
          setPickerOpen(false);
        }}
        data-testid="skybox-creator-texture-picker"
      />
    </div>
  );
}
