import { isClassAssetType } from "@haptic/core";
import { nearestTextureFiltering, type ProjectDocument } from "@haptic/core";
import {
  AssetPickerControl,
  LabelHint,
  NamedListEditor,
  NumberField,
  assetRowIdentity,
  classRowIdentity,
  selectedPickerIdentity,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { Switch } from "@haptic/ui/components/switch";
import type { DocumentActions, RegistryState } from "../context/document-context-types";
import { gameInstanceClassEntries } from "../lib/component-property-rows";
import { classIdFromClassAsset } from "../lib/content-browser-helpers";
import { projectKindDefaults, projectSettingDefaults, settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";

// Label tooltips that also stay their control's screen-reader description.
const PIXELS_PER_UNIT_HINT = "Texture pixels per world unit. Sizes sprites, tilemaps and 2D text.";
const PIXEL_PERFECT_HINT = "Draws the 2D editor view at device pixels; its zoom settles on whole pixels per texel near them. Play and exported games snap an orthographic game camera to the pixel grid.";
const NEAREST_TEXTURES_HINT = "Samples every Material texture with nearest-neighbour filtering, in 3D too.";

interface ProjectGameSettingsProps {
  projectDocument: ProjectDocument;
  updateProjectSettings: DocumentActions["updateProjectSettings"];
  assetRegistry: RegistryState["assetRegistry"];
  setScenePickerOpen: (open: boolean) => void;
  setGameInstancePickerOpen: (open: boolean) => void;
}

/** Project Settings → Game: Startup Scene, Game Instance and 2D. The host renders the pickers. */
export function ProjectGameSettings({
  projectDocument,
  updateProjectSettings,
  assetRegistry,
  setScenePickerOpen,
  setGameInstancePickerOpen,
}: ProjectGameSettingsProps) {
  const twoD = projectDocument.settings.twoD;
  const defaults = projectSettingDefaults();
  return (
    <FieldGroup>
      <SettingsSection id="startup" title="Startup">
        <Field className="settings-field">
          <LabelHint hint="Exported games start here. Play and Preview Build use it when Start in Open Scene is off.">
            <FieldLabel>Startup Scene</FieldLabel>
          </LabelHint>
          <AssetPickerControl
            value={projectDocument.settings.startupSceneGuid}
          >
            <Button
              type="button"
              variant="outline"
              className="min-h-[var(--chrome-row,28px)] h-auto w-full justify-start"
              onClick={() => setScenePickerOpen(true)}
              aria-label="Startup Scene"
              data-testid="settings-startup-scene"
              id="settings-startup-scene"
            >
              {selectedPickerIdentity(
                assetRowIdentity(
                  (() => {
                    const guid = projectDocument.settings.startupSceneGuid;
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
        </Field>
        <SettingsField
          name="Game Instance"
          reset={settingReset(projectDocument.settings.gameInstanceClass, defaults.gameInstanceClass, (gameInstanceClass) => updateProjectSettings({ gameInstanceClass }))}
        >
          <LabelHint hint="GameInstance subclass created for Play, Preview and exported games.">
            <FieldLabel>Game Instance</FieldLabel>
          </LabelHint>
          <AssetPickerControl
            value={
              assetRegistry
                ?.list()
                .find(
                  (asset) =>
                    isClassAssetType(asset.header.type) &&
                    classIdFromClassAsset(asset) ===
                      projectDocument.settings.gameInstanceClass,
                )?.header.guid
            }
          >
          <Button
            type="button"
            variant="outline"
            className="min-h-[var(--chrome-row,28px)] h-auto w-full justify-start"
            onClick={() => setGameInstancePickerOpen(true)}
            aria-label="Game Instance"
            data-testid="settings-game-instance"
            id="settings-game-instance"
          >
            {selectedPickerIdentity(
              classRowIdentity(
                gameInstanceClassEntries(
                  assetRegistry?.list() ?? [],
                ).find(
                  (entry) =>
                    entry.id ===
                    projectDocument.settings.gameInstanceClass,
                ),
                projectDocument.settings.gameInstanceClass,
              ),
            )}
          </Button>
          </AssetPickerControl>
        </SettingsField>
      </SettingsSection>
      <SettingsSection id="twoD" title="2D">
          <SettingsField
            name="Pixels per Unit"
            reset={settingReset(twoD.pixelsPerUnit, defaults.twoD.pixelsPerUnit, (pixelsPerUnit) => updateProjectSettings({ twoD: { ...twoD, pixelsPerUnit } }))}
          >
            <LabelHint hint={PIXELS_PER_UNIT_HINT}>
              <FieldLabel htmlFor="pixels-per-unit">
                Pixels per Unit
              </FieldLabel>
            </LabelHint>
          <NumberField
            id="pixels-per-unit"
            aria-describedby="pixels-per-unit-description"
            min={1}
            step={1}
              className="min-h-[var(--chrome-row,28px)]"
            value={twoD.pixelsPerUnit}
            onChange={(pixelsPerUnit) =>
              updateProjectSettings({
                twoD: {
                  ...twoD,
                  pixelsPerUnit,
                },
              })
            }
            data-testid="settings-pixels-per-unit"
          />
          <FieldDescription id="pixels-per-unit-description" className="sr-only">
            {PIXELS_PER_UNIT_HINT}
          </FieldDescription>
        </SettingsField>
          <SettingsField
            name="Pixel-Perfect Mode"
            orientation="horizontal"
            reset={settingReset(twoD.pixelPerfect, projectKindDefaults(projectDocument.settings).pixelPerfect, (pixelPerfect) => updateProjectSettings({ twoD: { ...twoD, pixelPerfect } }))}
          >
          <LabelHint hint={PIXEL_PERFECT_HINT}>
            <FieldLabel htmlFor="settings-pixel-perfect">
              Pixel-Perfect Mode
            </FieldLabel>
          </LabelHint>
          <Switch
            id="settings-pixel-perfect"
            aria-describedby="settings-pixel-perfect-description"
            checked={twoD.pixelPerfect}
            onCheckedChange={(checked) =>
              updateProjectSettings({
                twoD: { ...twoD, pixelPerfect: checked === true },
              })
            }
            data-testid="settings-pixel-perfect"
          />
          <FieldDescription id="settings-pixel-perfect-description" className="sr-only">
            {PIXEL_PERFECT_HINT}
          </FieldDescription>
        </SettingsField>
          <SettingsField
            name="Nearest Texture Filtering"
            orientation="horizontal"
            dependent
            disabled={!twoD.pixelPerfect}
            reset={settingReset(twoD.nearestTextures, defaults.twoD.nearestTextures, (nearestTextures) => updateProjectSettings({ twoD: { ...twoD, nearestTextures } }))}
          >
          <LabelHint hint={NEAREST_TEXTURES_HINT}>
            <FieldLabel htmlFor="settings-nearest-textures">
              Nearest Texture Filtering
            </FieldLabel>
          </LabelHint>
          <Switch
            id="settings-nearest-textures"
            aria-describedby={twoD.pixelPerfect ? "settings-nearest-textures-description" : "settings-nearest-textures-description settings-nearest-textures-status"}
            disabled={!twoD.pixelPerfect}
            checked={nearestTextureFiltering(twoD)}
            onCheckedChange={(checked) =>
              updateProjectSettings({
                twoD: { ...twoD, nearestTextures: checked === true },
              })
            }
            data-testid="settings-nearest-textures"
          />
          <FieldDescription id="settings-nearest-textures-description" className="sr-only">
            {NEAREST_TEXTURES_HINT}
          </FieldDescription>
          {twoD.pixelPerfect ? null : (
            <FieldDescription id="settings-nearest-textures-status">Needs Pixel-Perfect Mode.</FieldDescription>
          )}
        </SettingsField>
      </SettingsSection>
      <SettingsSection id="sortingLayers" title="Sorting Layers">
        <Field className="settings-row">
          <FieldLabel className="sr-only">Sorting Layers</FieldLabel>
          <NamedListEditor
            values={twoD.sortingLayers}
            onChange={(sortingLayers) => {
              // A name another layer has is ignored: the project keeps one of each, so a layer would go.
              if (new Set(sortingLayers).size < sortingLayers.length) return;
              updateProjectSettings({
                twoD: { ...twoD, sortingLayers },
              });
            }}
            itemLabel="Sorting Layer"
            uniqueNames
            addPlaceholder="New Layer"
            addLabel="Add Layer"
            data-testid="settings-sorting-layers"
          />
        </Field>
      </SettingsSection>
    </FieldGroup>
  );
}
