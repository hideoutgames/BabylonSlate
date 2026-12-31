import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AssetPicker,
  NumericDragField,
  PanelFrame,
  PropertyGrid,
  SelectableText,
  ToolbarStrip,
  assetRowIdentity,
  resolveTypeVisual,
  type PropertyRow,
  useEditorReadOnly,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { Toggle } from "@haptic/ui/components/toggle";
import { Separator } from "@haptic/ui/components/separator";
import { Label } from "@haptic/ui/components/label";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import {
  AUDIO_DEFAULT_SOURCE_CHUNK,
  AUDIO_MAX_CLIPS,
  AUDIO_PITCH_MAX,
  AUDIO_PITCH_MIN,
  allocateAudioClipChunkId,
  fillEmptySourceClipName,
  addedAudioMime,
  normalizeAudioPayload,
  type AudioPayload,
  type AudioWaveformPeak,
} from "@haptic/assets";
import { AudioLinesIcon, PlayIcon, PlusIcon, RepeatIcon, SquareIcon, Trash2Icon } from "lucide-react";
import { BabylonAudioPlaybackBackend } from "@haptic/render";
import { pickImportFiles } from "@haptic/vfs";
import { IconActionButton } from "./icon-action-button";
import { EditButton } from "./edit-button";
import { AudioPreviewWaveform } from "./audio-preview-waveform";
import {
  useDocumentActions,
  useOpenDocument,
  useRegistryState,
} from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { createAudioPreviewSession } from "../lib/audio-preview";
import { decodeAudioWaveformPeaks } from "../lib/audio-waveform-decode";
import { editorQuiet, subscribeEditorQuiet } from "../lib/editor-quiet";
import { asRecord } from "../lib/as-record";

const TOOL_ITEM = "pointer-coarse:min-h-[var(--touch-control)] pointer-coarse:min-w-[var(--touch-control)]";
const AUDIO_VISUAL = resolveTypeVisual({ assetType: "Audio" });

function useAudioDocument() {
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const payload = asRecord(doc?.content);
  const indexed = doc ? assetRegistry?.getByPath(doc.ref.path) : undefined;
  const assetName = indexed?.header.name ?? "";
  const commit = (
    next: AudioPayload | Record<string, unknown>,
    mergeKey?: string,
  ) => {
    void applyAssetDocumentChange(
      documentId,
      next as unknown as Record<string, unknown>,
      mergeKey,
    );
  };
  return {
    path: doc?.ref.path ?? "",
    payload,
    assetName,
    commit,
  };
}

function persistFilledClipName(
  payload: Record<string, unknown>,
  assetName: string,
  onChange?: (next: Record<string, unknown>) => void,
): AudioPayload {
  const filled = fillEmptySourceClipName(payload, assetName);
  const current = normalizeAudioPayload(payload);
  const changed = filled.clips.some(
    (clip, index) => clip.name !== current.clips[index]?.name,
  );
  if (changed) onChange?.(filled);
  return filled;
}

export function AudioPreviewPanel(_props: IDockviewPanelProps) {
  void _props;
  const { path, payload, commit } = useAudioDocument();
  return (
    <PanelFrame data-testid="audio-preview-panel">
      <AudioPreview path={path} payload={payload} onChange={commit} />
    </PanelFrame>
  );
}

export function AudioDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { payload, assetName, commit } = useAudioDocument();
  return (
    <PanelFrame data-testid="audio-details-panel">
      <AudioDetails payload={payload} assetName={assetName} onChange={commit} />
    </PanelFrame>
  );
}

export function AudioClipsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { path, payload, assetName, commit } = useAudioDocument();
  return (
    <PanelFrame data-testid="audio-clips-panel">
      <AudioClips
        path={path}
        payload={payload}
        assetName={assetName}
        onChange={commit}
      />
    </PanelFrame>
  );
}

export function AudioPreview({
  path,
  payload,
  onChange,
}: {
  path: string;
  payload: Record<string, unknown>;
  onChange?: (next: Record<string, unknown>) => void;
}) {
  const readOnly = useEditorReadOnly();
  const { readAssetChunk } = useDocumentActions();
  const audio = normalizeAudioPayload(payload);
  const [playing, setPlaying] = useState(false);
  const [waveformPeaks, setWaveformPeaks] = useState<AudioWaveformPeak[]>([]);
  const [waveformDuration, setWaveformDuration] = useState<number | null>(null);
  const previewSessionRef = useRef<ReturnType<
    typeof createAudioPreviewSession
  > | null>(null);
  /** The latest waveform decode; an older one that finishes later is dropped. */
  const waveformRequestRef = useRef(0);
  /** Each clip's decoded waveform by its cached bytes, so playing it again decodes nothing. */
  const waveformsRef = useRef(new WeakMap<Uint8Array, ReturnType<typeof decodeAudioWaveformPeaks>>());
  const [previewError, setPreviewError] = useState<string | null>(null);
  const clipIds = audio.clips.map((clip) => clip.chunkId).join("|");
  const audioRef = useRef(audio);
  audioRef.current = audio;
  const waveformOf = useCallback((bytes: Uint8Array) => {
    let waveform = waveformsRef.current.get(bytes);
    if (!waveform) {
      waveform = decodeAudioWaveformPeaks(bytes);
      waveformsRef.current.set(bytes, waveform);
      // One that could not be decoded (null) is tried again the next time.
      void waveform.then((peaks) => { if (!peaks) waveformsRef.current.delete(bytes); });
    }
    return waveform;
  }, []);
  useEffect(() => {
    if (typeof AudioContext === "undefined") return;
    let cancelled = false;
    let session: ReturnType<typeof createAudioPreviewSession>;
    try {
      session = createAudioPreviewSession({
        backend: new BabylonAudioPlaybackBackend(),
        readChunk: (chunkId) => readAssetChunk(path, chunkId),
        onError: (error) => {
          setPreviewError(error.message);
          setPlaying(false);
        },
        onEnded: () => setPlaying(false),
      });
    } catch {
      return;
    }
    previewSessionRef.current = session;
    void (async () => {
      // Taken before the prefetch, so a Play started meanwhile keeps its clip's waveform.
      const request = ++waveformRequestRef.current;
      await session.prefetch(audioRef.current);
      if (cancelled) return;
      const clipId = audioRef.current.clips[0]?.chunkId;
      const bytes = clipId ? session.clipBytes(clipId) : undefined;
      if (!bytes) return;
      const waveform = await waveformOf(bytes);
      if (cancelled || request !== waveformRequestRef.current) return;
      if (waveform) {
        setWaveformPeaks(waveform.peaks);
        setWaveformDuration(waveform.durationSeconds);
      } else {
        setWaveformPeaks([]);
        setWaveformDuration(null);
      }
    })().catch((error: unknown) => {
      if (cancelled) return;
      setPreviewError(error instanceof Error ? error.message : "Audio preview could not load. Reopen the Audio to try again.");
      setPlaying(false);
    });
    return () => {
      cancelled = true;
      // Disposing stops the voice without reporting its end.
      session.dispose();
      previewSessionRef.current = null;
      setPlaying(false);
    };
  }, [path, readAssetChunk, clipIds, waveformOf]);

  // The Inspector and the Loop toggle change the sound that plays.
  const { volume, loop, pitchRandom, pitch, pitchMin, pitchMax } = audio;
  useEffect(() => {
    previewSessionRef.current?.update(audioRef.current, waveformDuration);
  }, [volume, loop, pitchRandom, pitch, pitchMin, pitchMax, waveformDuration]);

  const playedSeconds = useCallback(() => previewSessionRef.current?.playedSeconds() ?? null, []);

  const stopPreview = useCallback(() => {
    previewSessionRef.current?.stop();
    setPlaying(false);
  }, []);
  // The game's own sound plays alone, and a stopped preview draws no playhead behind it.
  useEffect(() => subscribeEditorQuiet(() => {
    if (editorQuiet()) stopPreview();
  }), [stopPreview]);

  const playPreview = () => {
    const session = previewSessionRef.current;
    if (!session) {
      setPreviewError("Audio preview is unavailable. Reopen the Audio to try again.");
      setPlaying(false);
      return;
    }
    const result = session.play(audio);
    if (!result.ok) {
      setPreviewError(result.message ?? "Audio preview failed.");
      setPlaying(false);
      return;
    }
    setPreviewError(null);
    setPlaying(true);
    const clipId = result.clipChunkId;
    if (!clipId) return;
    const bytes = session.clipBytes(clipId);
    if (!bytes) return;
    const request = ++waveformRequestRef.current;
    void waveformOf(bytes).then((waveform) => {
      if (!waveform || request !== waveformRequestRef.current || previewSessionRef.current !== session) return;
      setWaveformPeaks(waveform.peaks);
      setWaveformDuration(waveform.durationSeconds);
    });
  };

  const clipName = audio.clips[0]?.name ?? "";
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden" data-testid="audio-preview">
      <ToolbarStrip className="shrink-0 gap-2 py-1" data-testid="audio-preview-toolbar">
        <Button
          type="button"
          size="sm"
          variant={playing ? "secondary" : "default"}
          className={TOOL_ITEM}
          data-testid={playing ? "audio-preview-stop" : "audio-preview-play"}
          onClick={() => {
            if (playing) {
              stopPreview();
              return;
            }
            playPreview();
          }}
        >
          {playing ? <SquareIcon fill="currentColor" /> : <PlayIcon fill="currentColor" />}
          {playing ? "Stop" : "Play"}
        </Button>
        <Toggle
          size="sm"
          variant="outline"
          className={TOOL_ITEM}
          pressed={audio.loop}
          disabled={readOnly}
          aria-label="Loop"
          data-testid="audio-preview-loop"
          onPressedChange={(loop) => onChange?.({ ...audio, loop })}
        >
          <RepeatIcon />
          Loop
        </Toggle>
        <Separator orientation="vertical" className="my-1" />
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <AudioLinesIcon className="icon-sm shrink-0" style={{ color: AUDIO_VISUAL.colorVar }} />
          <span className="truncate text-foreground" data-testid="audio-preview-clip">{clipName}</span>
        </span>
        <span className="ml-auto shrink-0 text-xs tabular-nums text-muted-foreground">
          {audio.clips.length === 1 ? "1 Clip" : `${audio.clips.length} Clips`}
        </span>
      </ToolbarStrip>
      <div className="flex min-h-0 flex-1 flex-col gap-2 p-3">
        {previewError ? (
          <Alert data-testid="audio-preview-error">
            <AlertTitle>Preview Failed</AlertTitle>
            <AlertDescription>{previewError}</AlertDescription>
          </Alert>
        ) : null}
        <AudioPreviewWaveform
          peaks={waveformPeaks}
          durationSeconds={waveformDuration}
          color={AUDIO_VISUAL.colorVar}
          loop={audio.loop}
          playedSeconds={playing ? playedSeconds : null}
        />
      </div>
    </div>
  );
}

export function AudioDetails({
  payload,
  assetName,
  onChange,
}: {
  payload: Record<string, unknown>;
  assetName: string;
  /** `mergeKey` groups one scrub's edits into one undo entry. */
  onChange?: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const { assetRegistry } = useRegistryState();
  const audio = normalizeAudioPayload(payload);
  const [pick, setPick] = useState<"channel" | "atten" | null>(null);
  /** Continuous field edit: one scrub on `field` is one undo step. */
  const edit = (next: AudioPayload, field: string) =>
    onChange?.(next as unknown as Record<string, unknown>, `audio:${field}`);
  useEffect(() => {
    persistFilledClipName(payload, assetName, onChange);
  }, [assetName, onChange, payload]);
  const assets = assetRegistry?.list() ?? [];
  const channel = assets.find(
    (asset) => asset.header.guid === audio.audioChannelGuid,
  );
  const atten = assets.find(
    (asset) => asset.header.guid === audio.soundAttenuationGuid,
  );
  const channelIdentity = channel
    ? assetRowIdentity({
        name: channel.header.name,
        type: channel.header.type,
      })
    : {};
  const attenIdentity = atten
    ? assetRowIdentity({
        name: atten.header.name,
        type: atten.header.type,
      })
    : {};
  const playbackRows: PropertyRow[] = [
    {
      id: "playbackMode",
      kind: "enum",
      label: "Playback Mode",
      description:
        "Streamed reads encoded audio during playback to save memory on music and long ambience.",
      value: audio.playbackMode,
      defaultValue: "decoded",
      options: [
        { value: "decoded", label: "Decoded" },
        { value: "streamed", label: "Streamed" },
      ],
      onChange: (value) =>
        onChange?.({
          ...audio,
          playbackMode: value === "streamed" ? "streamed" : "decoded",
        }),
    },
    {
      id: "volume",
      kind: "number",
      label: "Volume",
      value: audio.volume,
      min: 0,
      max: 1,
      onChange: (volume) => edit({ ...audio, volume }, "volume"),
    },
    {
      id: "loop",
      kind: "boolean",
      label: "Loop",
      value: audio.loop,
      onChange: (loop) => onChange?.({ ...audio, loop }),
    },
    {
      id: "pitchRandom",
      kind: "boolean",
      label: "Randomize Pitch",
      value: audio.pitchRandom,
      onChange: (pitchRandom) => onChange?.({ ...audio, pitchRandom }),
    },
    ...(audio.pitchRandom
      ? [
          {
            id: "pitchMin",
            kind: "number" as const,
            label: "Pitch Min",
            value: audio.pitchMin,
            min: AUDIO_PITCH_MIN,
            max: AUDIO_PITCH_MAX,
            onChange: (pitchMin: number) => edit({ ...audio, pitchMin }, "pitchMin"),
          },
          {
            id: "pitchMax",
            kind: "number" as const,
            label: "Pitch Max",
            value: audio.pitchMax,
            min: AUDIO_PITCH_MIN,
            max: AUDIO_PITCH_MAX,
            onChange: (pitchMax: number) => edit({ ...audio, pitchMax }, "pitchMax"),
          },
        ]
      : [
          {
            id: "pitch",
            kind: "number" as const,
            label: "Pitch",
            value: audio.pitch,
            min: AUDIO_PITCH_MIN,
            max: AUDIO_PITCH_MAX,
            onChange: (pitch: number) => edit({ ...audio, pitch }, "pitch"),
          },
        ]),
  ];
  const routingRows: PropertyRow[] = [
    {
      id: "audioChannelGuid",
      kind: "asset",
      label: "Audio Channel",
      value: audio.audioChannelGuid,
      displayLabel: channelIdentity.displayLabel,
      displayType: channelIdentity.displayType,
      visual: channelIdentity.visual,
      placeholder: "None",
      onPick: () => setPick("channel"),
      onChange: (audioChannelGuid) => onChange?.({ ...audio, audioChannelGuid }),
    },
    {
      id: "soundAttenuationGuid",
      kind: "asset",
      label: "Sound Attenuation",
      value: audio.soundAttenuationGuid,
      displayLabel: attenIdentity.displayLabel,
      displayType: attenIdentity.displayType,
      visual: attenIdentity.visual,
      placeholder: "None",
      onPick: () => setPick("atten"),
      onChange: (soundAttenuationGuid) =>
        onChange?.({ ...audio, soundAttenuationGuid }),
    },
  ];

  return (
    <div className="flex flex-col" data-testid="audio-details">
      <PropertyGrid title="Playback" rows={playbackRows} />
      <PropertyGrid title="Routing" rows={routingRows} />
      <AssetPicker
        open={pick === "channel"}
        onOpenChange={(open) => {
          if (!open) setPick(null);
        }}
        assets={assets
          .filter((asset) => asset.header.type === "AudioChannel")
          .map((asset) => ({
            guid: asset.header.guid,
            name: asset.header.name,
            type: asset.header.type,
            path: asset.path,
          }))}
        allowedTypes={["AudioChannel"]}
        title="Pick Audio Channel"
        allowNone
        onPick={(audioChannelGuid) => {
          onChange?.({ ...audio, audioChannelGuid });
          setPick(null);
        }}
        data-testid="audio-channel-picker"
      />
      <AssetPicker
        open={pick === "atten"}
        onOpenChange={(open) => {
          if (!open) setPick(null);
        }}
        assets={assets
          .filter((asset) => asset.header.type === "SoundAttenuation")
          .map((asset) => ({
            guid: asset.header.guid,
            name: asset.header.name,
            type: asset.header.type,
            path: asset.path,
          }))}
        allowedTypes={["SoundAttenuation"]}
        title="Pick Sound Attenuation"
        allowNone
        onPick={(soundAttenuationGuid) => {
          onChange?.({ ...audio, soundAttenuationGuid });
          setPick(null);
        }}
        data-testid="audio-attenuation-picker"
      />
    </div>
  );
}

export function AudioClips({
  path,
  payload,
  assetName,
  onChange,
}: {
  path: string;
  payload: Record<string, unknown>;
  assetName: string;
  /** A Weight scrub passes one merge key per clip so it is one undo step. */
  onChange?: (next: Record<string, unknown>, mergeKey?: string) => void;
}) {
  const readOnly = useEditorReadOnly();
  const listId = useId();
  const { writeAudioClipChunk, removeAudioClipChunk } = useDocumentActions();
  const audio = fillEmptySourceClipName(payload, assetName);
  // Clip writes await storage; their follow-up commit must start from the
  // document as it is then, not from the render that started the click.
  const audioRef = useRef(audio);
  audioRef.current = audio;
  const [busy, setBusy] = useState(false);
  const pendingRef = useRef(false);
  const [clipError, setClipError] = useState<string | null>(null);
  const run = async (operation: () => Promise<void>) => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setBusy(true);
    setClipError(null);
    try {
      await operation();
    } catch (error) {
      setClipError(error instanceof Error ? error.message : "Audio clip could not be saved.");
    } finally {
      pendingRef.current = false;
      setBusy(false);
    }
  };
  useEffect(() => {
    persistFilledClipName(payload, assetName, onChange);
  }, [assetName, onChange, payload]);

  const totalWeight = audio.clips.reduce((sum, clip) => sum + Math.max(0, clip.weight), 0);
  return (
    <div className="flex flex-col" data-testid="audio-clips">
      {clipError ? (
        <Alert variant="destructive" className="m-2 w-auto">
          <AlertTitle>Audio Clip Failed</AlertTitle>
          <AlertDescription>{clipError}</AlertDescription>
        </Alert>
      ) : null}
      <ul className="flex flex-col">
        {audio.clips.map((clip, index) => {
          const share = totalWeight > 0 ? Math.round((Math.max(0, clip.weight) / totalWeight) * 100) : 0;
          return (
            <li
              key={clip.chunkId}
              className="flex min-h-[var(--chrome-row,28px)] items-center gap-2 border-b border-border px-2 py-1 pointer-coarse:min-h-[var(--touch-control)]"
            >
              <AudioLinesIcon className="icon-sm shrink-0" style={{ color: AUDIO_VISUAL.colorVar }} aria-hidden />
              <span className="min-w-0 flex-1 truncate text-sm" data-testid={`audio-clip-${index}-name`}>
                <SelectableText>{clip.name}</SelectableText>
              </span>
              {audio.clips.length > 1 ? (
                <span className="shrink-0 text-xs tabular-nums text-muted-foreground" data-testid={`audio-clip-${index}-share`}>
                  {share}%
                </span>
              ) : null}
              <Label htmlFor={`${listId}-${index}-weight`} className="shrink-0 text-xs font-normal text-muted-foreground">
                Weight
              </Label>
              <div className="w-20 shrink-0">
                <NumericDragField
                  id={`${listId}-${index}-weight`}
                  disabled={busy || readOnly}
                  value={clip.weight}
                  min={0}
                  data-testid={`audio-clip-${index}-weight`}
                  onChange={(weight) => {
                    const clips = audio.clips.map((entry, clipIndex) =>
                      clipIndex === index ? { ...entry, weight } : entry,
                    );
                    onChange?.({ ...audio, clips }, `audio:clip:${clip.chunkId}:weight`);
                  }}
                />
              </div>
              {clip.chunkId === AUDIO_DEFAULT_SOURCE_CHUNK ? (
                <span aria-hidden className="size-7 shrink-0 pointer-coarse:size-[var(--touch-control)]" />
              ) : (
                <IconActionButton
                  edits
                  label={`Remove ${clip.name}`}
                  className={TOOL_ITEM}
                  data-testid={`audio-clip-${index}-remove`}
                  disabled={busy}
                  onClick={() => void run(async () => {
                    const withoutClip = (current: AudioPayload): AudioPayload => ({
                      ...current,
                      clips: current.clips.filter(
                        (entry) => entry.chunkId !== clip.chunkId,
                      ),
                    });
                    await removeAudioClipChunk(path, clip.chunkId, withoutClip(audioRef.current));
                    onChange?.(withoutClip(audioRef.current));
                  })}
                >
                  <Trash2Icon className="icon-sm" />
                </IconActionButton>
              )}
            </li>
          );
        })}
      </ul>
      <div className="flex flex-wrap items-center gap-2 px-2 py-2">
        <EditButton
          type="button"
          variant="outline"
          size="sm"
          className={TOOL_ITEM}
          data-testid="audio-add-clip"
          disabled={busy || audio.clips.length >= AUDIO_MAX_CLIPS}
          onClick={() => void run(async () => {
            const [file] = await pickImportFiles({ multiple: false, accept: ".wav,.mp3,.ogg" });
            if (!file) return;
            // iOS pickers show every file.
            if (!/\.(wav|mp3|ogg)$/i.test(file.name)) throw new Error(`${file.name} is not a WAV, MP3 or OGG file.`);
            // Refuses bytes that are no audio, as Import does.
            const mime = addedAudioMime(file.bytes);
            const chunkId = allocateAudioClipChunkId(audioRef.current.clips.map((clip) => clip.chunkId));
            if (!chunkId) return;
            const added = { chunkId, name: file.name.replace(/\.[^.]+$/, ""), weight: 1 };
            const withClip = (current: AudioPayload): AudioPayload => ({
              ...current,
              clips: [...current.clips, added],
            });
            await writeAudioClipChunk(path, chunkId, file.bytes, mime, withClip(audioRef.current));
            onChange?.(withClip(audioRef.current));
          })}
        >
          <PlusIcon />
          Add Clip
        </EditButton>
        <span className="text-xs text-muted-foreground">
          Each play picks one clip at random by weight.
        </span>
      </div>
    </div>
  );
}
