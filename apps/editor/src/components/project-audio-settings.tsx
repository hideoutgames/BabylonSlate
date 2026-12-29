import type { ProjectDocument } from "@haptic/core";
import {
  AssetPickerControl,
  LabelHint,
  NumberField,
  assetRowIdentity,
  selectedPickerIdentity,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Slider } from "@haptic/ui/components/slider";
import { Switch } from "@haptic/ui/components/switch";
import type { DocumentActions, RegistryState } from "../context/document-context-types";
import { projectSettingDefaults, settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";

const OCCLUSION_HINT = "Wall muffling for channels with Muffle Through Walls enabled.";

interface ProjectAudioSettingsProps {
  projectDocument: ProjectDocument;
  updateProjectSettings: DocumentActions["updateProjectSettings"];
  assetRegistry: RegistryState["assetRegistry"];
  setMixerPickerOpen: (open: boolean) => void;
}

/** Project Settings → Audio: Audio Mixer, Occlusion and reverb scales. The host renders the picker. */
export function ProjectAudioSettings({
  projectDocument,
  updateProjectSettings,
  assetRegistry,
  setMixerPickerOpen,
}: ProjectAudioSettingsProps) {
  const audio = projectDocument.settings.audio;
  const defaults = projectSettingDefaults().audio;
  const update = (patch: Partial<typeof audio>) => updateProjectSettings({ audio: { ...audio, ...patch } });
  return (
    <FieldGroup>
      <SettingsSection id="mixer" title="Mixer">
        <SettingsField
          name="Audio Mixer"
          reset={settingReset(audio.audioMixerGuid, defaults.audioMixerGuid, (audioMixerGuid) => update({ audioMixerGuid }))}
        >
          <LabelHint hint="None bypasses channel and master volume controls.">
            <FieldLabel>Audio Mixer</FieldLabel>
          </LabelHint>
          <AssetPickerControl
            value={audio.audioMixerGuid}
          >
            <Button
              type="button"
              variant="outline"
                className="min-h-[var(--chrome-row,28px)] h-auto w-full justify-start"
              onClick={() => setMixerPickerOpen(true)}
              aria-label="Audio Mixer"
              data-testid="settings-audio-mixer"
              id="settings-audio-mixer"
            >
              {selectedPickerIdentity(
                assetRowIdentity(
                  (() => {
                    const guid = audio.audioMixerGuid;
                    const asset = guid ? assetRegistry?.getByGuid(guid) : undefined;
                    return asset
                      ? {
                          name: asset.header.name,
                          type: asset.header.type,
                        }
                      : undefined;
                  })(),
                ),
              )}
            </Button>
          </AssetPickerControl>
        </SettingsField>
      </SettingsSection>
      <SettingsSection id="occlusion" title="Occlusion">
          <SettingsField
            name="Occlusion"
            orientation="horizontal"
            reset={settingReset(audio.occlusionEnabled, defaults.occlusionEnabled, (occlusionEnabled) => update({ occlusionEnabled }))}
          >
          <LabelHint hint={OCCLUSION_HINT}>
            <FieldLabel htmlFor="settings-audio-occlusion">
              Occlusion
            </FieldLabel>
          </LabelHint>
          <Switch
            id="settings-audio-occlusion"
            aria-describedby="settings-audio-occlusion-description"
            checked={audio.occlusionEnabled}
            onCheckedChange={(checked) =>
              update({ occlusionEnabled: checked === true })
            }
            data-testid="settings-audio-occlusion"
          />
          <FieldDescription id="settings-audio-occlusion-description" className="sr-only">
            {OCCLUSION_HINT}
          </FieldDescription>
        </SettingsField>
      </SettingsSection>
      <SettingsSection id="reverb" title="Reverb">
        {(
          [
            [
              "settings-audio-reverb-wet-scale",
              "Reverb Wet Scale",
              "reverbWetScale",
              "Scales baked environment reverb. Sounds without a channel stay dry.",
            ],
            [
              "settings-audio-reverb-decay-scale",
              "Reverb Decay Scale",
              "reverbDecayScale",
              undefined,
            ],
            [
              "settings-audio-reverb-damping-scale",
              "Reverb Damping Scale",
              "reverbDampingScale",
              undefined,
            ],
          ] as const
        ).map(([id, label, key, hint]) => (
          <SettingsField key={id} name={label} reset={settingReset(audio[key], defaults[key], (scale) => update({ [key]: scale }))}>
            {hint ? (
              <LabelHint hint={hint}>
                <FieldLabel id={`${id}-label`} htmlFor={id}>{label}</FieldLabel>
              </LabelHint>
            ) : (
              <FieldLabel id={`${id}-label`} htmlFor={id}>{label}</FieldLabel>
            )}
            <div className="flex min-w-0 items-center gap-2">
              <Slider
                aria-labelledby={`${id}-label`}
                className="min-w-0 flex-1"
                min={0}
                max={2}
                step={0.05}
                value={audio[key]}
                onValueChange={(next) => {
                  const scale = Array.isArray(next) ? next[0] : next;
                  if (typeof scale !== "number") return;
                  update({ [key]: scale });
                }}
                data-testid={`${id}-slider`}
              />
              <div className="w-20 shrink-0">
                <NumberField
                  id={id}
                  min={0}
                  max={2}
                  step={0.05}
                    className="min-h-[var(--chrome-row,28px)]"
                  value={audio[key]}
                  onChange={(scale) =>
                    update({ [key]: scale })
                  }
                  data-testid={id}
                />
              </div>
            </div>
          </SettingsField>
        ))}
      </SettingsSection>
    </FieldGroup>
  );
}
