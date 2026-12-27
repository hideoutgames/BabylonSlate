import {
  ANTI_ALIASING_METHODS,
  DEFAULT_ANTI_ALIASING_METHOD,
  isAntiAliasingMethod,
  MAX_RENDER_SIZE,
  normalizeRenderEffectsSettings,
  pixelatedUpscaling,
  PLAY_FRAME_CAP_AUTOMATIC,
  PLAY_FRAME_CAP_DISPLAY,
  resolvePlayFrameCap,
  type AntiAliasingMethod,
  type RenderProjectSettings,
} from "@haptic/core";
import {
  AssetPickerControl,
  LabelHint,
  NumberField,
  assetRowIdentity,
  selectedPickerIdentity,
} from "@haptic/editor-kit";
import { Button } from "@haptic/ui/components/button";
import { FieldDescription, FieldGroup, FieldLabel } from "@haptic/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { Switch } from "@haptic/ui/components/switch";
import type { RenderingProjectContext } from "./rendering-settings-sections";
import { projectSettingDefaults, settingReset } from "../lib/setting-reset";
import { SettingsField } from "./settings-field";

/** Project-only Rendering controls that `RENDERING_SETTINGS_SECTIONS` places. */

/** Resets for render settings, each by the settings its row edits. */
function renderReset({ render, setRender }: RenderingProjectContext) {
  const defaults = projectSettingDefaults().render;
  return (...keys: (keyof RenderProjectSettings)[]) => {
    const pick = (source: RenderProjectSettings) => Object.fromEntries(keys.map((key) => [key, source[key]]));
    return settingReset(pick(render), pick(defaults), (values) => setRender({ ...render, ...values }));
  };
}

// Label tooltips that also stay their control's screen-reader description.
const CUSTOM_RESOLUTION_HINT = "Sets the design size for Play and exported games. Overrides Follow System.";
const BLACK_BARS_HINT = "Adds bars to preserve the design size. Off fills the window without stretching.";
const LARGE_WORLD_HINT = "Keeps worlds that reach kilometres from the origin steady, at a small cost every frame; changing it restarts rendering.";
const NATIVE_LAYERS_HINT = "With Pixelated Upscaling, Scene Layers draw at the screen's full resolution so text and menus stay sharp, while the world keeps its game pixels.";
const UPSCALING_HINT = "Smooth draws the world no larger than the screen shows it. Pixelated enlarges the design size by the largest whole multiple that fits, with sharp square pixels, at full resolution. Without Black Bars the view extends to fill the window.";

const PLAY_FRAME_CAP_HINT = "Automatic runs the game at 30 frames per second on phones and tablets, which keeps them cooler, and at the display's refresh rate on computers.";
/** The cap a switch to Frames per Second starts at. */
const DEFAULT_CUSTOM_FRAME_CAP = 60;

/** Automatic, with what it is on the device the editor runs on: why Play runs at 30 on an iPad. */
function automaticFrameCapLabel(): string {
  const { frameCap } = resolvePlayFrameCap(PLAY_FRAME_CAP_AUTOMATIC);
  return `Automatic (${frameCap > 0 ? `${frameCap} FPS` : "Display Refresh Rate"})`;
}

/** Play Frame Cap: Automatic, Display Refresh Rate (0), or a cap in frames per second on a dependent row. */
export function PlayFrameCapField({ projectDocument, updateProjectSettings }: Pick<RenderingProjectContext, "projectDocument" | "updateProjectSettings">) {
  const cap = projectDocument.settings.playFrameCap;
  const capped = cap !== PLAY_FRAME_CAP_AUTOMATIC && cap > 0;
  const mode = capped ? "cap" : cap === PLAY_FRAME_CAP_AUTOMATIC ? "automatic" : "display";
  const labels = { automatic: automaticFrameCapLabel(), display: "Display Refresh Rate", cap: "Frames per Second" };
  return (
    <>
      <SettingsField
        name="Play Frame Cap"
        reset={settingReset(cap, projectSettingDefaults().playFrameCap, (playFrameCap) => updateProjectSettings({ playFrameCap }))}
      >
        <LabelHint hint={PLAY_FRAME_CAP_HINT}>
          <FieldLabel htmlFor="setting-play-frame-cap">Play Frame Cap</FieldLabel>
        </LabelHint>
        <Select value={mode}
          onValueChange={(next) => {
            if (next === "automatic") updateProjectSettings({ playFrameCap: PLAY_FRAME_CAP_AUTOMATIC });
            else if (next === "display") updateProjectSettings({ playFrameCap: PLAY_FRAME_CAP_DISPLAY });
            else if (next === "cap" && !capped) updateProjectSettings({ playFrameCap: DEFAULT_CUSTOM_FRAME_CAP });
          }}>
          <SelectTrigger id="setting-play-frame-cap" data-testid="setting-play-frame-cap" aria-describedby="setting-play-frame-cap-description">
            <SelectValue>{labels[mode]}</SelectValue>
          </SelectTrigger>
          <SelectContent><SelectGroup>
            <SelectItem value="automatic">{labels.automatic}</SelectItem>
            <SelectItem value="display">{labels.display}</SelectItem>
            <SelectItem value="cap">{labels.cap}</SelectItem>
          </SelectGroup></SelectContent>
        </Select>
        <FieldDescription id="setting-play-frame-cap-description" className="sr-only">{PLAY_FRAME_CAP_HINT}</FieldDescription>
      </SettingsField>
      {capped ? (
        <SettingsField
          name="Frames per Second"
          dependent
          reset={settingReset(cap, DEFAULT_CUSTOM_FRAME_CAP, (playFrameCap) => updateProjectSettings({ playFrameCap }))}
        >
          <FieldLabel htmlFor="setting-play-frame-cap-fps">Frames per Second</FieldLabel>
          <NumberField
            id="setting-play-frame-cap-fps"
            min={1}
            rejectOutOfRange
            className="min-h-[var(--chrome-row,28px)]"
            data-testid="setting-play-frame-cap-fps"
            value={cap}
            onChange={(playFrameCap) => updateProjectSettings({ playFrameCap })}
          />
        </SettingsField>
      ) : null}
    </>
  );
}

export function RenderModeField(context: RenderingProjectContext) {
  const { render, setRender } = context;
  const reset = renderReset(context);
  return (
    <SettingsField name="Render Mode" reset={reset("mode")}>
      <LabelHint hint="CEL uses banded lighting. Scenes can override its style.">
        <FieldLabel htmlFor="setting-render-mode">Render Mode</FieldLabel>
      </LabelHint>
      <Select value={render.mode ?? "pbr"}
        onValueChange={(mode) => {
          if (mode === "pbr" || mode === "cel") setRender({ ...render, mode });
        }}>
        <SelectTrigger id="setting-render-mode" data-testid="setting-render-mode">
          <SelectValue>{render.mode === "cel" ? "CEL" : "PBR"}</SelectValue>
        </SelectTrigger>
        <SelectContent><SelectGroup>
          <SelectItem value="pbr">PBR</SelectItem>
          <SelectItem value="cel">CEL</SelectItem>
        </SelectGroup></SelectContent>
      </Select>
    </SettingsField>
  );
}

export function LargeWorldRenderingField(context: RenderingProjectContext) {
  const { render, setRender } = context;
  const reset = renderReset(context);
  return (
    <SettingsField name="Large World Rendering" orientation="horizontal" reset={reset("largeWorldRendering")}>
      <LabelHint hint={LARGE_WORLD_HINT}>
        <FieldLabel htmlFor="setting-render-large-world">Large World Rendering</FieldLabel>
      </LabelHint>
      <Switch
        id="setting-render-large-world"
        aria-describedby="setting-render-large-world-description"
        checked={render.largeWorldRendering === true}
        onCheckedChange={(checked) => setRender({ ...render, largeWorldRendering: checked === true })}
        data-testid="setting-render-large-world"
      />
      <FieldDescription id="setting-render-large-world-description" className="sr-only">{LARGE_WORLD_HINT}</FieldDescription>
    </SettingsField>
  );
}

const ANTI_ALIASING_METHOD_HINT = "Smooths the world's edges. Each device's Scalability sets the cost: with MSAA, Low draws FXAA, Medium 2 samples and High 4.";
const OCCLUSION_CULLING_HINT = "In Play and packaged games, objects wholly hidden behind boxes, spheres, cylinders and two-sided planes are not drawn.";
const antiAliasingMethodLabels: Record<AntiAliasingMethod, string> = { msaa: "MSAA", fxaa: "FXAA", off: "Off" };

/** Anti-Aliasing Method: the technique; each device's Anti-Aliasing Quality (Scalability) decides its cost. */
export function AntiAliasingMethodField(context: RenderingProjectContext) {
  const { render, setRender } = context;
  const reset = renderReset(context);
  const method = render.antiAliasing?.method ?? DEFAULT_ANTI_ALIASING_METHOD;
  return (
    <SettingsField name="Anti-Aliasing Method" reset={reset("antiAliasing")}>
      <LabelHint hint={ANTI_ALIASING_METHOD_HINT}>
        <FieldLabel htmlFor="setting-anti-aliasing-method">Anti-Aliasing Method</FieldLabel>
      </LabelHint>
      <Select value={method}
        onValueChange={(next) => {
          if (isAntiAliasingMethod(next)) setRender({ ...render, antiAliasing: { method: next } });
        }}>
        <SelectTrigger id="setting-anti-aliasing-method" data-testid="setting-anti-aliasing-method"
          aria-describedby="setting-anti-aliasing-method-description">
          <SelectValue>{antiAliasingMethodLabels[method]}</SelectValue>
        </SelectTrigger>
        <SelectContent><SelectGroup>
          {ANTI_ALIASING_METHODS.map((entry) => <SelectItem key={entry} value={entry}>{antiAliasingMethodLabels[entry]}</SelectItem>)}
        </SelectGroup></SelectContent>
      </Select>
      <FieldDescription id="setting-anti-aliasing-method-description" className="sr-only">{ANTI_ALIASING_METHOD_HINT}</FieldDescription>
      {render.pixelArt?.enabled && method !== "off" ? (
        <FieldDescription data-testid="setting-anti-aliasing-pixel-art">
          Pixel Art is on: the world draws without anti-aliasing.
        </FieldDescription>
      ) : pixelatedUpscaling(render) && method !== "off" ? (
        <FieldDescription data-testid="setting-anti-aliasing-pixelated">
          Upscaling is Pixelated: the world draws without anti-aliasing.
        </FieldDescription>
      ) : null}
    </SettingsField>
  );
}

export function OcclusionCullingField(context: RenderingProjectContext) {
  const { render, setRender } = context;
  const reset = renderReset(context);
  return (
    <SettingsField name="Occlusion Culling" orientation="horizontal" reset={reset("occlusionCulling")}>
      <LabelHint hint={OCCLUSION_CULLING_HINT}>
        <FieldLabel htmlFor="setting-occlusion-culling">Occlusion Culling</FieldLabel>
      </LabelHint>
      <Switch
        id="setting-occlusion-culling"
        aria-describedby="setting-occlusion-culling-description"
        checked={render.occlusionCulling !== false}
        onCheckedChange={(checked) => setRender({ ...render, occlusionCulling: checked === true })}
        data-testid="setting-occlusion-culling"
      />
      <FieldDescription id="setting-occlusion-culling-description" className="sr-only">{OCCLUSION_CULLING_HINT}</FieldDescription>
    </SettingsField>
  );
}

export function ResolutionFields(context: RenderingProjectContext) {
  const { render, setRender } = context;
  const reset = renderReset(context);
  return (
    <FieldGroup className="gap-2">
      <SettingsField name="Custom Resolution" orientation="horizontal" reset={reset("customResolution")}>
        <LabelHint hint={CUSTOM_RESOLUTION_HINT}>
          <FieldLabel htmlFor="setting-render-custom">Custom Resolution</FieldLabel>
        </LabelHint>
        <Switch
          id="setting-render-custom"
          aria-describedby="setting-render-custom-description"
          checked={render.customResolution}
          onCheckedChange={(checked) => setRender({ ...render, customResolution: checked === true })}
          data-testid="setting-render-custom"
        />
        <FieldDescription id="setting-render-custom-description" className="sr-only">{CUSTOM_RESOLUTION_HINT}</FieldDescription>
      </SettingsField>
      <SettingsField name="Render Size" dependent disabled={!render.customResolution} reset={reset("width", "height")}>
        <FieldLabel htmlFor="setting-render-width">Render Size</FieldLabel>
        <div className="flex items-center gap-2">
          <NumberField
            id="setting-render-width"
            min={1}
            max={MAX_RENDER_SIZE}
            step={1}
            disabled={!render.customResolution}
            className="min-h-[var(--chrome-row,28px)]"
            value={render.width}
            onChange={(width) => setRender({ ...render, width })}
            data-testid="setting-render-width"
            aria-label="Render Width"
          />
          <span aria-hidden="true">×</span>
          <NumberField
            id="setting-render-height"
            min={1}
            max={MAX_RENDER_SIZE}
            step={1}
            disabled={!render.customResolution}
            className="min-h-[var(--chrome-row,28px)]"
            value={render.height}
            onChange={(height) => setRender({ ...render, height })}
            data-testid="setting-render-height"
            aria-label="Render Height"
          />
        </div>
      </SettingsField>
      <SettingsField name="Black Bars" orientation="horizontal" dependent disabled={!render.customResolution} reset={reset("blackBars")}>
        <LabelHint hint={BLACK_BARS_HINT}>
          <FieldLabel htmlFor="setting-render-black-bars">Black Bars</FieldLabel>
        </LabelHint>
        <Switch
          id="setting-render-black-bars"
          aria-describedby="setting-render-black-bars-description"
          checked={render.blackBars}
          disabled={!render.customResolution}
          onCheckedChange={(checked) => setRender({ ...render, blackBars: checked === true })}
          data-testid="setting-render-black-bars"
        />
        <FieldDescription id="setting-render-black-bars-description" className="sr-only">{BLACK_BARS_HINT}</FieldDescription>
      </SettingsField>
      {render.customResolution ? (
        <SettingsField name="Upscaling" dependent reset={reset("upscaling")}>
          <LabelHint hint={UPSCALING_HINT}>
            <FieldLabel htmlFor="setting-render-upscaling">Upscaling</FieldLabel>
          </LabelHint>
          <Select value={render.upscaling}
            onValueChange={(upscaling) => {
              if (upscaling === "smooth" || upscaling === "pixelated") setRender({ ...render, upscaling });
            }}>
            <SelectTrigger id="setting-render-upscaling" data-testid="setting-render-upscaling"
              aria-describedby="setting-render-upscaling-description">
              <SelectValue>{render.upscaling === "pixelated" ? "Pixelated" : "Smooth"}</SelectValue>
            </SelectTrigger>
            <SelectContent><SelectGroup>
              <SelectItem value="smooth">Smooth</SelectItem>
              <SelectItem value="pixelated">Pixelated</SelectItem>
            </SelectGroup></SelectContent>
          </Select>
          <FieldDescription id="setting-render-upscaling-description" className="sr-only">{UPSCALING_HINT}</FieldDescription>
          {render.pixelArt?.enabled && render.blackBars && !pixelatedUpscaling(render) ? (
            <FieldDescription data-testid="setting-render-upscaling-pixel-art">
              Pixel Art is on: the picture is fitted with hard pixels.
            </FieldDescription>
          ) : null}
        </SettingsField>
      ) : null}
      {render.customResolution ? (
        <SettingsField
          name="Native Resolution Scene Layers"
          orientation="horizontal"
          dependent
          disabled={!pixelatedUpscaling(render)}
          reset={reset("nativeResolutionSceneLayers")}
        >
          <LabelHint hint={NATIVE_LAYERS_HINT}>
            <FieldLabel htmlFor="setting-render-native-layers">Native Resolution Scene Layers</FieldLabel>
          </LabelHint>
          <Switch
            id="setting-render-native-layers"
            aria-describedby="setting-render-native-layers-description"
            checked={render.nativeResolutionSceneLayers === true}
            disabled={!pixelatedUpscaling(render)}
            onCheckedChange={(checked) => setRender({ ...render, nativeResolutionSceneLayers: checked === true })}
            data-testid="setting-render-native-layers"
          />
          <FieldDescription id="setting-render-native-layers-description" className="sr-only">{NATIVE_LAYERS_HINT}</FieldDescription>
        </SettingsField>
      ) : null}
    </FieldGroup>
  );
}

export function ProjectLutControl({ context: { render, assetRegistry, setLutPickerOpen }, control }: {
  context: RenderingProjectContext;
  control: { id: string; disabled: boolean };
}) {
  const guid = normalizeRenderEffectsSettings(render.effects).colorGrading.lutTextureGuid;
  const asset = guid ? assetRegistry?.getByGuid(guid) : undefined;
  return (
    <AssetPickerControl value={guid}>
      <Button
        type="button"
        variant="outline"
        className="min-h-[var(--chrome-row,28px)] h-auto w-full justify-start"
        onClick={() => setLutPickerOpen(true)}
        data-testid={control.id}
        id={control.id}
        disabled={control.disabled}
      >
        {selectedPickerIdentity(assetRowIdentity(asset ? { name: asset.header.name, type: asset.header.type } : undefined))}
      </Button>
    </AssetPickerControl>
  );
}
