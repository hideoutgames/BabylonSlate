import { useId, useState, type ReactNode } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { AssetPicker, PanelFrame, PropertyGrid, assetRowIdentity, type PropertyRow, useEditorReadOnly } from "@haptic/editor-kit";
import { clampAudioGain, normalizeAudioMixerPayload, validateAudioMixer, type AudioMixerPayload } from "@haptic/assets";
import { Slider } from "@haptic/ui/components/slider";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { AUDIO_MIXER_EMPTY_CHANNELS_COPY, applyMixerChannelPick, type MixerChannelPickTarget } from "../lib/audio-mixer-edit";
import { audioPickerAssets } from "../lib/audio-picker-assets";
import { asRecord } from "../lib/as-record";
import { IconActionButton } from "./icon-action-button";
import { EditButton } from "./edit-button";

const VOLUME_MARKS = [1, 0.75, 0.5, 0.25, 0];

/** A volume as a mixer strip: what it belongs to, a fader as tall as the window, and the number. */
function MixerStrip({ name, volume, onVolumeChange, volumeRowId, action, children, testId }: {
  name: string;
  volume: number;
  onVolumeChange: (volume: number) => void;
  volumeRowId: string;
  action?: ReactNode;
  /** The strip's heading. */
  children: ReactNode;
  testId: string;
}) {
  const readOnly = useEditorReadOnly();
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex min-h-72 min-w-[max(9rem,calc(var(--touch-control)*2+1.5rem))] max-w-64 flex-1 flex-col gap-3 rounded-lg bg-card p-2"
      data-testid={testId}
    >
      <h3 id={headingId} className="sr-only">{name}</h3>
      <div className="flex h-[var(--chrome-row,28px)] shrink-0 items-center max-md:pointer-coarse:h-[var(--touch-control)]">{children}</div>
      <div className="flex min-h-0 flex-1 justify-center gap-3">
        {/* The marks span the fader cap's travel, half a cap short of the track at each end. */}
        <div className="relative my-3.5 w-7 shrink-0" aria-hidden="true">
          {VOLUME_MARKS.map((mark) => (
            <span
              key={mark}
              className="absolute right-0 -translate-y-1/2 text-[11px] text-muted-foreground tabular-nums"
              style={{ top: `${(1 - mark) * 100}%` }}
            >
              {mark}
            </span>
          ))}
        </div>
        <Slider
          orientation="vertical"
          disabled={readOnly}
          aria-label={`${name} Fader`}
          className="w-10 [&_[data-slot=slider-thumb]]:h-7 [&_[data-slot=slider-thumb]]:w-10 [&_[data-slot=slider-thumb]]:rounded-md"
          value={volume}
          min={0}
          max={1}
          step={0.01}
          onValueChange={(next) => {
            const value = Array.isArray(next) ? next[0] : next;
            if (typeof value === "number") onVolumeChange(clampAudioGain(value));
          }}
          data-testid={`${testId}-fader`}
        />
        <div className="w-7 shrink-0" aria-hidden="true" />
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <div className="min-w-0 flex-1">
          <PropertyGrid
            density="compact"
            hideLabels
            rows={[{
              id: volumeRowId, kind: "number", label: `${name} Volume`, value: volume, min: 0, max: 1,
              onChange: (value) => onVolumeChange(clampAudioGain(value)),
            }]}
          />
        </div>
        {action}
      </div>
    </section>
  );
}

/** Audio Mixer **Mixer** window: Global Volume and one strip per channel, side by side. */
export function AudioMixerPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const mixer = normalizeAudioMixerPayload(asRecord(doc?.content));
  const [pickTarget, setPickTarget] = useState<MixerChannelPickTarget | null>(null);
  const assets = assetRegistry?.list() ?? [];
  /** `mergeKey` groups one volume scrub or fader drag into one undo entry. */
  const commit = (next: AudioMixerPayload, mergeKey?: string) => {
    void applyAssetDocumentChange(documentId, next as unknown as Record<string, unknown>, mergeKey);
  };
  const channelRow = (index: number, channelGuid: string): PropertyRow => {
    const asset = assets.find((item) => item.header.guid === channelGuid);
    return {
      id: `channel-${index}`, kind: "asset", label: `Channel ${index + 1}`, value: channelGuid, placeholder: "None",
      ...(asset ? assetRowIdentity({ name: asset.header.name, type: asset.header.type }) : {}),
      onPick: () => setPickTarget(index),
      onChange: (next) => commit(applyMixerChannelPick(mixer, index, next)),
    };
  };
  return (
    <PanelFrame data-testid="audio-mixer-panel">
      <div className="flex h-full min-h-0 flex-col gap-2 p-2">
        {!validateAudioMixer(mixer).ok ? (
          <p className="text-sm text-destructive" data-testid="audio-mixer-duplicate">
            Duplicate Audio Channel entries are invalid.
          </p>
        ) : null}
        <div className="flex min-h-0 flex-1 gap-2 overflow-x-auto overscroll-x-contain">
          <MixerStrip
            name="Global Volume"
            volume={mixer.globalVolume}
            volumeRowId="globalVolume"
            onVolumeChange={(globalVolume) => commit({ ...mixer, globalVolume }, "audio-mixer:globalVolume")}
            testId="audio-mixer-global"
          >
            <span className="truncate px-1 text-sm font-semibold">Global Volume</span>
          </MixerStrip>
          {mixer.channels.map((entry, index) => {
            const name = assets.find((item) => item.header.guid === entry.channelGuid)?.header.name ?? `Channel ${index + 1}`;
            return (
              <MixerStrip
                key={`${index}:${entry.channelGuid}`}
                name={name}
                volume={entry.volume}
                volumeRowId={`channel-volume-${index}`}
                onVolumeChange={(volume) => commit(
                  { ...mixer, channels: mixer.channels.map((row, at) => (at === index ? { ...row, volume } : row)) },
                  `audio-mixer:channel:${index}:volume`,
                )}
                testId={`audio-mixer-channel-${index}`}
                action={(
                  <IconActionButton
                    edits
                    label={`Remove ${name}`}
                    size="icon-sm"
                    variant="ghost"
                    onClick={() => commit(applyMixerChannelPick(mixer, index, null))}
                    data-testid={`audio-mixer-remove-${index}`}
                  >
                    <Trash2Icon />
                  </IconActionButton>
                )}
              >
                <div className="min-w-0 flex-1">
                  <PropertyGrid density="compact" hideLabels rows={[channelRow(index, entry.channelGuid)]} />
                </div>
              </MixerStrip>
            );
          })}
          <EditButton
            type="button"
            variant="outline"
            className="h-auto min-h-72 min-w-36 flex-1 flex-col gap-2 rounded-lg border-dashed bg-transparent whitespace-normal text-muted-foreground"
            data-testid="audio-mixer-add-channel"
            onClick={() => setPickTarget("new")}
          >
            <PlusIcon />
            Add Channel
            {mixer.channels.length === 0 ? (
              <span className="max-w-64 text-xs font-normal" data-testid="audio-mixer-empty-channels">
                {AUDIO_MIXER_EMPTY_CHANNELS_COPY}
              </span>
            ) : null}
          </EditButton>
        </div>
      </div>
      <AssetPicker
        open={pickTarget !== null}
        onOpenChange={(open) => {
          if (!open) setPickTarget(null);
        }}
        // Each channel has one strip, so one that another strip has is not offered.
        assets={audioPickerAssets(assets.filter((asset) =>
          !mixer.channels.some((entry, index) => index !== pickTarget && entry.channelGuid === asset.header.guid)), ["AudioChannel"])}
        allowedTypes={["AudioChannel"]}
        title="Pick Audio Channel"
        allowNone={pickTarget !== "new"}
        onPick={(guid) => {
          if (pickTarget === null) return;
          commit(applyMixerChannelPick(mixer, pickTarget, guid));
          setPickTarget(null);
        }}
        data-testid="audio-mixer-channel-picker"
      />
    </PanelFrame>
  );
}
