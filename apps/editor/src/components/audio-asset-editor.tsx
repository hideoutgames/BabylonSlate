import { useMemo, useRef, useState } from "react";
import type { IDockviewPanelProps } from "dockview-react";
import {
  AssetPicker,
  PanelFrame,
  PropertyGrid,
  assetRowIdentity,
  useAssetCreate,
  useAssetOpen,
} from "@haptic/editor-kit";
import {
  normalizeAudioChannelPayload,
  normalizeSoundAttenuationPayload,
  setAudioChannelEffect,
  SOUND_ATTENUATION_FALLOFF_LABELS,
  type SoundAttenuationPayload,
} from "@haptic/assets";
import { Alert, AlertDescription, AlertTitle } from "@haptic/ui/components/alert";
import { Button } from "@haptic/ui/components/button";
import { useDocumentActions, useOpenDocument, useRegistryState } from "../context/document-context";
import { useDocumentWorkspace } from "../context/document-workspace-context";
import { audioPickerAssets } from "../lib/audio-picker-assets";
import { audioParentChannelChoices } from "../lib/audio-routing-tree";
import { soundAttenuationDetailRows } from "../lib/sound-attenuation-rows";
import { asRecord } from "../lib/as-record";
import { useOpenDocumentsOfKinds } from "../lib/use-open-documents-of-kinds";
import { useSoundAttenuation } from "../lib/use-sound-attenuation";

const AUDIO_CHANNEL_KINDS = ["audio-channel"] as const;

export function AudioChannelDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId } = useDocumentWorkspace();
  const { applyAssetDocumentChange } = useDocumentActions();
  const { assetRegistry } = useRegistryState();
  const doc = useOpenDocument(documentId);
  const channel = normalizeAudioChannelPayload(asRecord(doc?.content));
  const [pickParent, setPickParent] = useState(false);
  const channels = assetRegistry?.list() ?? [];
  const openChannels = useOpenDocumentsOfKinds(AUDIO_CHANNEL_KINDS);
  const editedChannels = useMemo(() => new Map(openChannels.map((open): [string, unknown] => [open.ref.path, open.content])), [openChannels]);
  const parent = channels.find(
    (asset) => asset.header.guid === channel.parentChannelGuid,
  );
  const identity = parent
    ? assetRowIdentity({ name: parent.header.name, type: parent.header.type })
    : {};
  const reverb = channel.effects.find((effect) => effect.kind === "environmentReverb");
  const muffle = channel.effects.find((effect) => effect.kind === "muffleThroughWalls");
  const commit = (next: typeof channel) => {
    void applyAssetDocumentChange(documentId, next as unknown as Record<string, unknown>);
  };

  return (
    <PanelFrame data-testid="audio-channel-details-panel">
      <div className="flex flex-col gap-3 p-2">
        <PropertyGrid
          rows={[
            {
              id: "parentChannelGuid",
              kind: "asset",
              label: "Parent Channel",
              value: channel.parentChannelGuid,
              displayLabel: identity.displayLabel,
              displayType: identity.displayType,
              visual: identity.visual,
              placeholder: "None",
              onPick: () => setPickParent(true),
              onChange: (parentChannelGuid) =>
                commit({ ...channel, parentChannelGuid }),
            },
            {
              id: "environmentReverb",
              kind: "boolean",
              label: "Environment Reverb",
              value: reverb?.enabled === true,
              onChange: (enabled) =>
                commit(setAudioChannelEffect(channel, "environmentReverb", enabled)),
            },
            {
              id: "muffleThroughWalls",
              kind: "boolean",
              label: "Muffle Through Walls",
              value: muffle?.enabled === true,
              onChange: (enabled) =>
                commit(setAudioChannelEffect(channel, "muffleThroughWalls", enabled)),
            },
          ]}
        />
      </div>
      <AssetPicker
        open={pickParent}
        onOpenChange={setPickParent}
        assets={audioPickerAssets(audioParentChannelChoices(channels, doc?.ref.path, editedChannels), ["AudioChannel"])}
        allowedTypes={["AudioChannel"]}
        title="Pick Parent Channel"
        allowNone
        onPick={(parentChannelGuid) => {
          commit({ ...channel, parentChannelGuid });
          setPickParent(false);
        }}
        data-testid="audio-channel-parent-picker"
      />
    </PanelFrame>
  );
}

export function SoundAttenuationDetailsPanel(_props: IDockviewPanelProps) {
  void _props;
  const { documentId, doc, entries, attenuation, curve } = useSoundAttenuation();
  const { applyAssetDocumentChange } = useDocumentActions();
  const [pickCurve, setPickCurve] = useState(false);
  const commit = (next: SoundAttenuationPayload, field?: string) => {
    void applyAssetDocumentChange(
      documentId,
      normalizeSoundAttenuationPayload(next) as unknown as Record<string, unknown>,
      field ? `sound-attenuation:${field}` : undefined,
    );
  };
  const rows = soundAttenuationDetailRows(attenuation, commit, () => setPickCurve(true),
    (guid) => entries.find((asset) => asset.header.guid === guid && asset.header.type === "FloatCurve")?.header.name);
  const createAsset = useAssetCreate();
  const openAsset = useAssetOpen();
  const [deriving, setDeriving] = useState<"busy" | string | null>(null);
  const latest = useRef(attenuation);
  latest.current = attenuation;
  // The built-in falloff as an editable Float Curve beside the attenuation, made its Custom curve and opened.
  const createFalloffCurve = () => {
    if (!createAsset || attenuation.falloff === "custom") return;
    setDeriving("busy");
    void createAsset.createAsset({
      type: "FloatCurve",
      name: `${doc?.ref.label ?? "Sound Attenuation"} Falloff`,
      curve,
      ownerPath: doc?.ref.path,
    }).then((falloffCurveGuid) => {
      setDeriving(null);
      commit({ ...latest.current, falloff: "custom", falloffCurveGuid });
      if (openAsset?.canOpen(falloffCurveGuid)) openAsset.openAsset(falloffCurveGuid);
    }, (failure: unknown) => setDeriving(failure instanceof Error ? failure.message : String(failure)));
  };

  return (
    <PanelFrame data-testid="sound-attenuation-details-panel">
      <div className="flex flex-col gap-3 p-2">
        <PropertyGrid rows={rows} />
        {attenuation.falloff !== "custom" && createAsset?.canCreate("FloatCurve") ? (
          <div>
            <Button
              size="sm"
              variant="outline"
              className="pointer-coarse:min-h-[var(--touch-control)]"
              disabled={deriving === "busy"}
              onClick={createFalloffCurve}
              data-testid="sound-attenuation-create-curve"
            >
              Create Curve From {SOUND_ATTENUATION_FALLOFF_LABELS[attenuation.falloff]}
            </Button>
          </div>
        ) : null}
        {deriving && deriving !== "busy" ? (
          <Alert variant="destructive">
            <AlertTitle>Could Not Create Curve</AlertTitle>
            <AlertDescription>{deriving}</AlertDescription>
          </Alert>
        ) : null}
      </div>
      <AssetPicker
        open={pickCurve}
        onOpenChange={setPickCurve}
        assets={audioPickerAssets(entries, ["FloatCurve"])}
        allowedTypes={["FloatCurve"]}
        title="Pick Float Curve"
        // A curve made here starts as the falloff the plot shows.
        createTypes={["FloatCurve"]}
        createOptions={{ curve }}
        allowNone
        onPick={(falloffCurveGuid) => {
          commit({ ...attenuation, falloffCurveGuid });
          setPickCurve(false);
        }}
        data-testid="sound-attenuation-curve-picker"
      />
    </PanelFrame>
  );
}
