import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { areaEmissionPreparation, areaEmissionPreparationsRevision, subscribeAreaEmissionPreparations } from "../lib/area-emission-preparation";
import type { IDockviewPanelProps } from "dockview-react";
import { BoxIcon, ImageIcon, Maximize2Icon, ScanIcon } from "lucide-react";
import {
  LabelHint,
  PanelFrame,
  PropertyGrid,
  PropertySectionTitle,
  ToolbarStrip,
  type PropertyRow,
  usePanZoomSurface,
} from "@haptic/editor-kit";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Badge } from "@haptic/ui/components/badge";
import { Button } from "@haptic/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@haptic/ui/components/empty";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@haptic/ui/components/toggle-group";
import { cn } from "@haptic/ui/lib/utils";
import {
  DEFAULT_TEXTURE_ENCODE_SETTINGS,
  currentAreaEmissionChunk,
  HDR_ENVIRONMENT_FACE_SIZES,
  HDR_SOURCE_CHUNK_ID,
  isEnvironmentTexturePayload,
  normalizeHdrEnvironmentFaceSize,
  shouldCompressTexture,
  type AreaEmissionProgress,
  TEXTURE_MIPMAP_LABELS,
  TEXTURE_WRAP_LABELS,
  textureSampler,
} from "@haptic/assets";
import { documentId } from "@haptic/core";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
  useSourceControl,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import {
  applyTextureCompressionQualityChange,
  applyTextureDownsampleChange,
  patchTextureFlipGreenChannel,
  patchTextureSampler,
  patchTextureSmoothFiltering,
  applyTextureUsageChange,
  textureDownsampleSelectValue,
  textureOffersSampler,
  textureOffersSmoothFiltering,
  TEXTURE_DOWNSAMPLE_LABELS,
  TEXTURE_USAGE_OPTIONS,
} from "../lib/asset-settings";
import { shownCompressionState } from "../lib/texture-encode-state";
import { ImportProgressDialog, type ImportProgress } from "./import-progress-dialog";
import { asRecord } from "../lib/as-record";
import { withSavedTextureEncodeState } from "../services/project-document-meta";
import { ViewportZoomControls } from "./viewport-zoom-controls";
import { usePanZoomDrive } from "../lib/use-pan-zoom-drive";

const HDR_FACE_SIZE_OPTIONS = HDR_ENVIRONMENT_FACE_SIZES.map((size) => ({ value: String(size), label: `${size} × ${size}` }));

const TOOL_ITEM = "pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]";
const CHECKERBOARD =
  "conic-gradient(var(--muted) 0.25turn, var(--background) 0.25turn 0.5turn, var(--muted) 0.5turn 0.75turn, var(--background) 0.75turn)";

type TextureZoom = "fit" | "actual";

const FIT_INSET = 16;

/**
 * Whether the Texture's committed encode is stale for the alignment policy
 * while nothing re-encodes it (with source control on the pass leaves older
 * Textures to the user), so Details offers Retry Encoding. Checked with the
 * tab's Usage, and again whenever the registry changes.
 */
function useTextureAlignmentStale(
  guid: string | undefined,
  payload: Record<string, unknown>,
  check: (guid: string, usage?: string) => Promise<boolean>,
  registryEpoch: number,
): boolean {
  const usage = typeof payload.usage === "string" ? payload.usage : "albedo";
  const key = guid && !isEnvironmentTexturePayload(payload) && shouldCompressTexture(usage) ? `${guid}\n${usage}` : null;
  const [result, setResult] = useState<{ key: string; stale: boolean } | null>(null);
  useEffect(() => {
    if (!key || !guid) return;
    let current = true;
    check(guid, usage).then(
      (stale) => { if (current) setResult({ key, stale }); },
      () => { if (current) setResult({ key, stale: false }); },
    );
    return () => { current = false; };
  }, [check, guid, key, usage, registryEpoch]);
  return key !== null && result?.key === key && result.stale;
}

function useTextureDocument() {
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const path = doc?.ref.path ?? "";
  const indexed = assetRegistry?.getByPath(path);
  const header = indexed?.header;
  // An encode, or a Face Size change of an environment cube, writes the file and not the
  // document, so the fields they own are read from the index.
  const payload = useMemo(() => {
    const content = asRecord(doc?.content);
    if (!header) return content;
    return isEnvironmentTexturePayload(header.payload) ? { ...content, ...header.payload } : withSavedTextureEncodeState(content, header.payload);
  }, [doc?.content, header]);
  return {
    path,
    payload,
    guid: indexed?.header.guid,
    dependencies: indexed?.header.dependencies ?? [],
    commit: (next: Record<string, unknown>, mergeKey?: string) => {
      void applyAssetDocumentChange(documentId, next, mergeKey);
    },
  };
}

export function TexturePreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { path, payload } = useTextureDocument();
  return (
    <PanelFrame data-testid="texture-preview-panel">
      <TexturePreview path={path} payload={payload} />
    </PanelFrame>
  );
}

export function TextureDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { payload, guid, dependencies, commit } = useTextureDocument();
  return (
    <PanelFrame data-testid="texture-details-panel">
      <TextureDetails
        guid={guid}
        dependencies={dependencies}
        payload={payload}
        onChange={commit}
      />
    </PanelFrame>
  );
}

function usageLabel(value: string): string {
  if (value === "pixelArt") return "Pixel Art";
  if (value === "colorGrading") return "Color Grading LUT";
  if (value === "ui") return "UI";
  if (value === "orm") return "Mask";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Memoized because it reads only the stable document actions and its panel
 * passes the document's own content object, so an edit to another document
 * re-renders the subscribing panel but skips this preview.
 */
export const TexturePreview = memo(function TexturePreview({
  path,
  payload,
}: {
  path: string;
  payload: Record<string, unknown>;
}) {
  const { readAssetChunk } = useDocumentActions();
  const environment = isEnvironmentTexturePayload(payload);
  const [url, setUrl] = useState<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [readError, setReadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [zoom, setZoom] = useState<TextureZoom>("fit");

  useEffect(() => {
    if (environment) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    setStatus("loading");
    setReadError(null);
    setUrl(null);
    void (async () => {
      try {
        const bytes = await readAssetChunk(path, "pixels");
        if (cancelled) return;
        if (!bytes || bytes.byteLength === 0) {
          setStatus("missing");
          return;
        }
        objectUrl = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: "image/png" }));
        setUrl(objectUrl);
        setStatus("ready");
      } catch (error) {
        if (cancelled) return;
        setReadError(error instanceof Error ? error.message : "The Texture pixels could not be read.");
        setStatus("failed");
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attempt, environment, path, readAssetChunk]);

  const payloadWidth = typeof payload.width === "number" ? payload.width : null;
  const payloadHeight = typeof payload.height === "number" ? payload.height : null;
  const width = naturalSize?.width ?? payloadWidth;
  const height = naturalSize?.height ?? payloadHeight;
  const usage = typeof payload.usage === "string" ? payload.usage : "albedo";
  const panZoom = usePanZoomSurface({
    content: width && height ? { width, height } : null,
    base: zoom,
    inset: FIT_INSET,
    enabled: !environment && url !== null,
  });
  const view = panZoom.view;
  const scale = view?.scale ?? 1;
  const zoomDrive = usePanZoomDrive(panZoom);

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="texture-preview">
      <ToolbarStrip className="shrink-0 gap-2 py-1" data-testid="texture-preview-toolbar">
        <ToggleGroup
          variant="outline"
          size="sm"
          spacing={0}
          // After a pan or zoom neither is pressed; either one returns to its view.
          value={panZoom.adjusted ? [] : [zoom]}
          disabled={environment}
          onValueChange={(value) => {
            const next = value[0] as TextureZoom | undefined;
            if (!next) return;
            setZoom(next);
            panZoom.reset();
          }}
          aria-label="Preview Zoom"
        >
          <ToggleGroupItem value="fit" className={TOOL_ITEM} data-testid="texture-zoom-fit">
            <Maximize2Icon />
            Fit
          </ToggleGroupItem>
          <ToggleGroupItem value="actual" className={TOOL_ITEM} data-testid="texture-zoom-actual">
            <ScanIcon />
            Actual Size
          </ToggleGroupItem>
        </ToggleGroup>
        <span className="ml-auto flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          {environment ? (
            <span className="truncate">Cube, {String(payload.width)} × {String(payload.height)}</span>
          ) : (
            <>
              <Badge variant="outline" className="font-normal">{usageLabel(usage)}</Badge>
              <span className="truncate tabular-nums" data-testid="texture-preview-size">
                {width && height ? `${width} × ${height}` : "Size Unknown"}
              </span>
              {url && width && height ? (
                <span className="tabular-nums" data-testid="texture-preview-zoom">{Math.round(scale * 100)}%</span>
              ) : null}
            </>
          )}
        </span>
      </ToolbarStrip>
      <div
        ref={panZoom.surfaceRef}
        {...(url ? panZoom.surfaceProps : {})}
        data-testid="texture-preview-surface"
        className={cn(
          "relative flex min-h-0 flex-1 overflow-hidden bg-sidebar",
          url && "cursor-grab touch-none active:cursor-grabbing",
        )}
      >
        {environment ? (
          <TexturePreviewEmpty
            icon={<BoxIcon />}
            title="Environment Cube"
            description="Cube faces are not previewed here. To see it, pick it as a scene's Environment Texture."
          />
        ) : status === "missing" ? (
          <TexturePreviewEmpty
            icon={<ImageIcon />}
            title="No Image Data"
            description="This Texture has no decoded pixels yet. Reimport the source image."
          />
        ) : status === "failed" ? (
          <TexturePreviewEmpty
            icon={<ImageIcon />}
            title="Texture Preview Failed"
            description={readError ?? undefined}
            action={
              <Button type="button" variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
                Retry
              </Button>
            }
          />
        ) : url ? (
          <img
            src={url}
            alt=""
            data-testid="texture-preview-image"
            draggable={false}
            className={cn(
              "absolute max-w-none ring-1 ring-border select-none",
              !view && "invisible",
              (usage === "pixelArt" || scale >= 2) && "[image-rendering:pixelated]",
            )}
            style={{
              backgroundImage: CHECKERBOARD,
              backgroundSize: "16px 16px",
              ...(view && width && height
                ? { left: view.x, top: view.y, width: width * scale, height: height * scale }
                : {}),
            }}
            onLoad={(event) =>
              setNaturalSize({
                width: event.currentTarget.naturalWidth,
                height: event.currentTarget.naturalHeight,
              })
            }
          />
        ) : (
          <TexturePreviewEmpty icon={<ImageIcon />} title="Loading Preview…" />
        )}
        {url && view ? (
          <div className="pointer-events-none absolute bottom-3 right-3 z-40">
            <ViewportZoomControls drive={zoomDrive} testId="texture-preview-zoom-controls" />
          </div>
        ) : null}
      </div>
    </div>
  );
});

function TexturePreviewEmpty({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description?: string;
  action?: ReactNode;
}) {
  return (
    <Empty className="m-auto border-0" data-testid="texture-preview-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        {description ? <EmptyDescription>{description}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? <EmptyContent>{action}</EmptyContent> : null}
    </Empty>
  );
}

const COMPRESSION_LABELS: Record<string, string> = {
  none: "Not Compressed",
  pending: "Queued",
  encoding: "Encoding",
  compressed: "Compressed",
  encode_failed: "Failed",
};

function compressionBadge(state: string) {
  const label = COMPRESSION_LABELS[state] ?? usageLabel(state);
  const variant = state === "encode_failed" ? "destructive" : state === "compressed" ? "secondary" : "outline";
  return (
    <Badge variant={variant} className="font-normal" data-testid="texture-compression-state">
      {label}
    </Badge>
  );
}

export function TextureDetails({
  guid,
  dependencies,
  payload,
  onChange,
}: {
  guid?: string;
  dependencies: string[];
  payload: Record<string, unknown>;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const {
    retryTextureEncoding,
    textureAlignmentStale,
    textureUsageBlockedReason,
    prepareAreaEmission,
    reconvertHdrEnvironment,
  } = useDocumentActions();
  const { assetRegistry, registryEpoch, encodingTextures } = useRegistryState();
  // `textureUsageBlockedReason` reads source control locks and whether this
  // Texture's tab is open, so re-render when either changes.
  useSourceControl();
  const texturePath = guid ? assetRegistry?.getByGuid(guid)?.path : undefined;
  useOpenDocument(texturePath ? documentId({ kind: "texture", path: texturePath }) : null);
  const alignmentStale = useTextureAlignmentStale(guid, payload, textureAlignmentStale, registryEpoch);
  // A re-encode or emission preparation rewrites the file: not while it is
  // read-only, such as under another user's lock (the tab's banner offers
  // Edit Anyway).
  const encodeBlocked = guid ? textureUsageBlockedReason(guid) !== null : true;
  const emissionJob = useRef<AbortController | null>(null);
  const [emissionProgress, setEmissionProgress] = useState<AreaEmissionProgress | null>(null);
  const [emissionError, setEmissionError] = useState("");
  const [requeueError, setRequeueError] = useState("");
  // A re-encode can be refused (authoring writes locked, a lock not granted);
  // say so instead of leaving the rejection unhandled.
  const requeueEncoding = (textureGuid: string, next: Record<string, unknown>) => {
    setRequeueError("");
    retryTextureEncoding(textureGuid, { force: true, payload: next }).catch((error: unknown) => {
      setRequeueError(error instanceof Error ? error.message : String(error));
    });
  };
  useEffect(() => () => { emissionJob.current?.abort(); }, [guid]);
  const hdrJob = useRef<AbortController | null>(null);
  const [hdrProgress, setHdrProgress] = useState<ImportProgress | null>(null);
  const [hdrError, setHdrError] = useState("");
  useEffect(() => () => { hdrJob.current?.abort(); }, [guid]);
  const changeHdrFaceSize = async (faceSize: number) => {
    if (!guid || hdrJob.current) return;
    const job = new AbortController();
    hdrJob.current = job;
    setHdrError("");
    setHdrProgress({ title: "Converting", phase: `${faceSize} × ${faceSize} Faces`, completed: 0, total: 1, fraction: 0, canceling: false });
    try {
      await reconvertHdrEnvironment(guid, faceSize, {
        signal: job.signal,
        onProgress: (fraction) => setHdrProgress((current) => current && { ...current, fraction }),
      });
    } catch (error) {
      if (!job.signal.aborted) setHdrError(error instanceof Error ? error.message : String(error));
    } finally {
      if (hdrJob.current === job) {
        hdrJob.current = null;
        setHdrProgress(null);
      }
    }
  };
  const cancelHdrConversion = () => {
    hdrJob.current?.abort();
    setHdrProgress((current) => current && { ...current, canceling: true });
  };
  const emissionHeader = guid ? assetRegistry?.getByGuid(guid)?.header : undefined;
  const emissionReady = emissionHeader && currentAreaEmissionChunk(emissionHeader);
  useSyncExternalStore(subscribeAreaEmissionPreparations, areaEmissionPreparationsRevision);
  // Assigning the Texture to a rectangular light prepares it without this editor.
  const automaticEmission = guid ? areaEmissionPreparation(assetRegistry?.getByGuid(guid)) : undefined;
  const prepareEmission = async () => {
    if (!guid || emissionJob.current) return;
    const job = new AbortController();
    emissionJob.current = job;
    setEmissionError("");
    try { await prepareAreaEmission(guid, { signal: job.signal, onProgress: setEmissionProgress }); }
    catch (error) { if (!job.signal.aborted) setEmissionError(error instanceof Error ? error.message : String(error)); }
    finally { if (emissionJob.current === job) { emissionJob.current = null; setEmissionProgress(null); } }
  };

  if (isEnvironmentTexturePayload(payload)) {
    const sizeLabel = `${payload.width} × ${payload.height}`;
    const readOnlyRow = (id: string, label: string, value: string): PropertyRow =>
      ({ id, label, kind: "text", value, disabled: true, onChange: () => undefined });
    // Only a Texture imported from `.hdr` with its panorama kept can convert again.
    const hdrSource = emissionHeader?.chunks.some((chunk) => chunk.id === HDR_SOURCE_CHUNK_ID) ?? false;
    const faceSize = normalizeHdrEnvironmentFaceSize(payload.hdrFaceSize);
    const faceSizeRow: PropertyRow = hdrSource
      ? {
          id: "faceSize",
          kind: "enum",
          label: "Face Size",
          value: String(faceSize),
          options: HDR_FACE_SIZE_OPTIONS,
          disabled: encodeBlocked || hdrProgress !== null,
          status: Number(payload.width) < faceSize
            ? `Converted at ${sizeLabel}: faces are at most about a quarter of the panorama's width.`
            : undefined,
          onChange: (value) => {
            if (Number(value) !== faceSize) void changeHdrFaceSize(Number(value));
          },
        }
      : readOnlyRow("size", "Face Size", sizeLabel);
    const rows: PropertyRow[] = [
      readOnlyRow("dimension", "Dimension", "Cube"),
      readOnlyRow("container", "Container", String(payload.container).toUpperCase()),
      readOnlyRow("encoding", "Encoding", payload.encoding === "rgbd" ? "RGBD" : payload.encoding === "linearFloat16" ? "Linear RGBA16F" : "Linear RGBA32F"),
      faceSizeRow,
      readOnlyRow("mips", "Roughness Mip Levels", String(payload.mipLevels)),
    ];
    return (
      <div className="flex flex-col" data-testid="texture-details">
        <Alert className="m-2 w-auto">
          <AlertTitle>Environment Cube</AlertTitle>
          <AlertDescription>To use it, set the scene's Environment Source to Texture and pick it in Environment Texture. ENV and DDS files keep their authored roughness mips, so they must be prefiltered. HDR panoramas are converted to a prefiltered DDS cube; change Face Size to convert one again.</AlertDescription>
        </Alert>
        <PropertyGrid title="Cube" rows={rows} />
        {hdrError ? (
          <Alert variant="destructive" className="m-2 w-auto" data-testid="texture-hdr-error">
            <AlertTitle>Conversion Failed</AlertTitle>
            <AlertDescription>{hdrError}</AlertDescription>
          </Alert>
        ) : null}
        <ImportProgressDialog progress={hdrProgress} onCancel={cancelHdrConversion} />
      </div>
    );
  }

  const usage = typeof payload.usage === "string" ? payload.usage : "albedo";
  // A running encode is known only to memory; the earlier failure it replaces is stale.
  const compressed = shouldCompressTexture(usage);
  // An encode kept from another Usage is not what this one draws.
  const compression = (compressed && shownCompressionState(payload.compressionState, guid !== undefined && encodingTextures.has(guid))) || "none";
  const encodeError = compression !== "encoding" && typeof payload.encodeError === "string" ? payload.encodeError : "";
  const importRows: PropertyRow[] = [
    {
      id: "usage",
      kind: "enum",
      label: "Usage",
      value: usage,
      options: TEXTURE_USAGE_OPTIONS.map((value) => ({ value, label: usageLabel(value) })),
      onChange: (value) => {
        const { payload: next, shouldRequeue } = applyTextureUsageChange(payload, value);
        onChange(next);
        if (guid && shouldRequeue && !encodeBlocked) requeueEncoding(guid, next);
      },
    },
    {
      id: "downsample",
      kind: "enum",
      label: "Downsample",
      value: textureDownsampleSelectValue(payload),
      options: Object.entries(TEXTURE_DOWNSAMPLE_LABELS).map(([value, label]) => ({ value, label })),
      onChange: (value) => {
        const { payload: next, shouldRequeue } = applyTextureDownsampleChange(payload, value);
        onChange(next);
        if (guid && shouldRequeue && !encodeBlocked) requeueEncoding(guid, next);
      },
    },
  ];
  const sampler = textureSampler(payload) ?? {};
  if (textureOffersSampler(usage)) {
    const choice = (id: "wrapU" | "wrapV" | "mipmaps", label: string, value: string, labels: Readonly<Record<string, string>>, description?: string): PropertyRow => ({
      id, kind: "enum", label, value, description,
      options: Object.entries(labels).map(([option, name]) => ({ value: option, label: name })),
      onChange: (next) => onChange(patchTextureSampler(payload, id, next)),
    });
    importRows.push(
      choice("wrapU", "Wrap U", sampler.wrapU ?? "repeat", TEXTURE_WRAP_LABELS, "What Materials draw beyond the image's left and right edges."),
      choice("wrapV", "Wrap V", sampler.wrapV ?? "repeat", TEXTURE_WRAP_LABELS, "What Materials draw beyond the image's top and bottom edges."),
      choice("mipmaps", "Mipmaps", sampler.mipmaps ?? "auto", TEXTURE_MIPMAP_LABELS, "Materials draw smaller versions of the image at a distance. Automatic does so unless their Filter is Nearest."),
    );
  }
  if (textureOffersSmoothFiltering(usage)) {
    importRows.push({
      id: "smoothFiltering",
      kind: "boolean",
      label: "Smooth Filtering",
      description: "Materials blend this Texture's pixels, even where their Filter or Nearest Texture Filtering keeps them sharp.",
      value: sampler.smoothFiltering === true,
      onChange: (on) => onChange(patchTextureSmoothFiltering(payload, on)),
    });
  }
  if (usage === "normal") {
    importRows.push({
      id: "flipGreenChannel",
      kind: "boolean",
      label: "Flip Green Channel",
      description: "For a normal map made for DirectX, whose bumps look upside down without it.",
      value: sampler.flipGreenChannel === true,
      onChange: (on) => onChange(patchTextureFlipGreenChannel(payload, on)),
    });
  }
  if (compressed) {
    importRows.push({
      id: "compressionQuality",
      kind: "number",
      label: "Compression Quality",
      value: typeof payload.compressionQuality === "number" ? payload.compressionQuality : DEFAULT_TEXTURE_ENCODE_SETTINGS.quality,
      min: 0,
      max: 3,
      precision: 0,
      onChange: (value) => {
        const { payload: next, shouldRequeue } = applyTextureCompressionQualityChange(payload, value);
        onChange(next, "texture:compressionQuality");
        if (guid && shouldRequeue && !encodeBlocked) requeueEncoding(guid, next);
      },
    });
  }
  if (dependencies.length > 0) {
    importRows.push({
      id: "dependencies",
      kind: "text",
      label: "Dependencies",
      value: String(dependencies.length),
      disabled: true,
      onChange: () => undefined,
    });
  }
  const emissionStatus = emissionProgress
    ? `${emissionProgress.phase === "queued" ? "Queued" : emissionProgress.phase === "decoding" ? "Decoding" : emissionProgress.phase === "filtering" ? "Filtering" : "Saving"} ${Math.round(emissionProgress.progress * 100)}%`
    : emissionReady ? "Ready" : automaticEmission?.state === "preparing" ? "Preparing" : "Not Prepared";

  return (
    <div className="flex flex-col" data-testid="texture-details">
      <PropertyGrid title="Import" rows={importRows} />
      <PropertySectionTitle aside={compressionBadge(compression)}>
        <LabelHint
          underline={false}
          hint={!compressed
            ? `${usageLabel(usage)} Textures stay uncompressed to keep exact pixels.`
            : usage === "particle"
              ? "Encodes in the background at a size rounded up to a multiple of 4."
              : "Encodes in the background at a size rounded up to a multiple of 4, except for a Tileset, Sprite or Sprite Animation."}
        >
          <span>Compression</span>
        </LabelHint>
      </PropertySectionTitle>
      <div className="flex flex-col gap-2 px-2 py-2 empty:hidden">
        {encodeError ? (
          <Alert variant="destructive" data-testid="texture-encode-error">
            <AlertTitle>Encoding Failed</AlertTitle>
            <AlertDescription>{encodeError}</AlertDescription>
          </Alert>
        ) : null}
        {requeueError ? (
          <Alert variant="destructive" data-testid="texture-requeue-error">
            <AlertTitle>Encoding Not Started</AlertTitle>
            <AlertDescription>{requeueError}</AlertDescription>
          </Alert>
        ) : null}
        {guid && compressed && (compression === "encode_failed" || alignmentStale) ? (
          <Button
            size="sm"
            variant="outline"
            className="w-fit"
            data-testid="texture-retry-encode"
            disabled={encodeBlocked}
            onClick={() => requeueEncoding(guid, payload)}
          >
            Retry Encoding
          </Button>
        ) : null}
      </div>
      {guid ? (
        <>
          <PropertySectionTitle
            aside={
              <Badge variant={emissionReady && !emissionProgress ? "secondary" : "outline"} className="font-normal" role="status">
                {emissionStatus}
              </Badge>
            }
          >
            <LabelHint hint="Assigning this Texture to a Rectangular Area Light prepares it automatically." underline={false}>
              <span>Area Light Emission</span>
            </LabelHint>
          </PropertySectionTitle>
          <div className="flex flex-col gap-2 px-2 py-2">
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" disabled={emissionProgress !== null || encodeBlocked} onClick={() => void prepareEmission()}>
                {emissionReady ? "Check Emission Data" : "Prepare Emission"}
              </Button>
              {emissionProgress ? (
                <Button size="sm" variant="ghost" onClick={() => emissionJob.current?.abort()}>
                  Cancel
                </Button>
              ) : null}
            </div>
            {emissionError ? (
              <Alert variant="destructive">
                <AlertTitle>Emission Failed</AlertTitle>
                <AlertDescription>{emissionError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
