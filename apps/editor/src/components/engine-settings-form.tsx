import { lazy, Suspense } from "react";
import { TemplateLibrarySettings } from "./template-library-settings";
import { EnginePluginsSettings } from "./engine-plugins-settings";
import { EngineExtensionsSettings } from "./engine-extensions-settings";
import { KeybindSettings } from "./keybind-settings";
import { DebuggerSettingsFields } from "./debugger-settings-fields";
import { CompactModeField } from "./compact-mode-field";
import { AddNodeHistoryFields } from "./add-node-history-fields";
import { AccessibilitySettingsFields } from "./accessibility-settings-fields";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";
import { MacSigningSettings } from "./mac-signing-settings";
import { AndroidPackagingSettings } from "./android-packaging-settings";
import { IosSigningSettings } from "./ios-signing-settings";
import { EngineScalabilitySettings } from "./engine-scalability-settings";
import type { AntiAliasingMethod } from "@haptic/core";
import { LabelHint, NumberField, ResetButton, SelectableText } from "@haptic/editor-kit";
import { getBuildIdentity } from "../lib/build-identity";
import { jsonEqual } from "../lib/component-overrides";
import { engineSettingDefaults, engineSettingReset, settingReset, withoutField } from "../lib/setting-reset";
import {
  AUTO_SAVE_INTERVAL_MINUTES,
  getHostPlatform,
  MAX_CAMERA_PREVIEW_FRAME_RATE,
  MAX_UNDO_BYTE_BUDGET,
  MAX_EDITOR_RESOLUTION_SCALE,
  MAX_UNDO_HISTORY_LENGTH,
  MAX_VIEWPORT_FRAME_CAP,
  MIN_CAMERA_PREVIEW_FRAME_RATE,
  MIN_EDITOR_RESOLUTION_SCALE,
  MIN_EDITOR_TEXTURE_BYTE_BUDGET,
  MIN_UNDO_BYTE_BUDGET,
  MIN_VIEWPORT_FRAME_CAP,
  resolveCompactMode,
  type EngineSettings,
  type GraphCutToolMode,
  type StackNewActors2D,
} from "@haptic/vfs";
import { Button } from "@haptic/ui/components/button";
import { Slider } from "@haptic/ui/components/slider";
import { Switch } from "@haptic/ui/components/switch";
import {
  FieldDescription,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@haptic/ui/components/dropdown-menu";
import { PlusIcon, XIcon } from "lucide-react";

const STACK_NEW_ACTORS_2D_ITEMS: ReadonlyArray<{ value: StackNewActors2D; label: string }> = [
  { value: "disabled", label: "Disabled" },
  { value: "scenes", label: "Scenes Only" },
  { value: "sceneLayers", label: "Scene Layers Only" },
  { value: "both", label: "Both" },
];

const GRAPH_CUT_TOOL_ITEMS: ReadonlyArray<{ value: GraphCutToolMode; label: string }> = [
  { value: "toggle", label: "Stays On" },
  { value: "oneShot", label: "One Use" },
];

const HDR_FACE_SIZE_ITEMS = ([128, 256, 512] as const).map((size) => ({
  size,
  value: String(size),
  label: `${size} × ${size}`,
}));
import {
  focusKeepCandidates,
  type FocusDocumentKind,
} from "../shell/layout-ops";
import type { DockWindowOptions } from "../shell/window-catalog";

type FocusKeepSettingKey = keyof EngineSettings["focusKeepPanels"];

const FOCUS_KEEP_SETTING_ROWS: Array<{
  kind: FocusDocumentKind;
  keepKey: FocusKeepSettingKey;
  label: string;
  options?: DockWindowOptions;
}> = [
  { kind: "scene", keepKey: "scene", label: "Scene — Design" },
  { kind: "scene", keepKey: "sceneLandscape", label: "Scene — Landscape", options: { sceneMode: "landscape" } },
  { kind: "scene", keepKey: "sceneFoliage", label: "Scene — Foliage", options: { sceneMode: "foliage" } },
  { kind: "scene", keepKey: "sceneScript", label: "Scene — Script", options: { sceneMode: "script" } },
  { kind: "scene", keepKey: "sceneTimeline", label: "Scene — Timeline", options: { sceneMode: "timeline" } },
  { kind: "scene-layer", keepKey: "scene-layer", label: "Scene Layer — Design" },
  { kind: "scene-layer", keepKey: "sceneLayerScript", label: "Scene Layer — Script", options: { sceneMode: "script" } },
  { kind: "scene-layer", keepKey: "sceneLayerTimeline", label: "Scene Layer — Timeline", options: { sceneMode: "timeline" } },
  { kind: "graph", keepKey: "graph", label: "Class" },
  { kind: "prefab", keepKey: "prefab", label: "Prefab" },
  { kind: "enum", keepKey: "enum", label: "Enum" },
  { kind: "structure", keepKey: "structure", label: "Structure" },
  { kind: "data-definition", keepKey: "data-definition", label: "Data Definition" },
  { kind: "data-tree", keepKey: "data-tree", label: "Data Tree" },
  { kind: "float-curve", keepKey: "float-curve", label: "Float Curve" },
  { kind: "timeline", keepKey: "timeline", label: "Timeline" },
  { kind: "timeline-clip-2d", keepKey: "timeline-clip-2d", label: "2D Timeline Clip" },
  { kind: "timeline-clip-3d", keepKey: "timeline-clip-3d", label: "3D Timeline Clip" },
  { kind: "vector-curve", keepKey: "vector-curve", label: "Vector Curve" },
  { kind: "color-curve", keepKey: "color-curve", label: "Color Curve" },
  { kind: "global-parameter-collection", keepKey: "global-parameter-collection", label: "Global Parameter Collection" },
  {
    kind: "script-interface",
    keepKey: "script-interface",
    label: "Script Interface",
  },
  { kind: "global-event", keepKey: "global-event", label: "Global Event" },
  { kind: "sprite", keepKey: "sprite", label: "Sprite" },
  {
    kind: "sprite-animation",
    keepKey: "sprite-animation",
    label: "Sprite Animation",
  },
  { kind: "tileset", keepKey: "tileset", label: "Tileset" },
  { kind: "tilemap", keepKey: "tilemap", label: "Tilemap" },
  { kind: "material", keepKey: "material", label: "Material" },
  {
    kind: "material-function",
    keepKey: "material-function",
    label: "Material Function",
  },
  { kind: "material-instance", keepKey: "material-instance", label: "Material Instance" },
  { kind: "plugin-settings", keepKey: "plugin-settings", label: "Plugin Settings" },
  {
    kind: "anim-graph-3d",
    keepKey: "anim-graph",
    label: "Animation Graph",
  },
  {
    kind: "behaviour-tree",
    keepKey: "behaviour-tree",
    label: "Behaviour Tree",
  },
  {
    kind: "audio",
    keepKey: "audio",
    label: "Audio",
  },
  { kind: "save-game", keepKey: "save-game", label: "Save Game" },
  { kind: "input-action", keepKey: "input-action", label: "Input Action" },
  { kind: "input-axis", keepKey: "input-axis", label: "Input Axis" },
  {
    kind: "audio-mixer",
    keepKey: "audio-mixer",
    label: "Audio Mixer",
  },
  {
    kind: "audio-channel",
    keepKey: "audio-channel",
    label: "Audio Channel",
  },
  {
    kind: "sound-attenuation",
    keepKey: "sound-attenuation",
    label: "Sound Attenuation",
  },
  {
    kind: "camera-shake",
    keepKey: "camera-shake",
    label: "Camera Shake",
  },
  {
    kind: "particle-emitter",
    keepKey: "particle-emitter",
    label: "Particle Emitter",
  },
  {
    kind: "particle-graph",
    keepKey: "particle-graph",
    label: "Particle Graph",
  },
  {
    kind: "particle-system",
    keepKey: "particle-system",
    label: "Particle System",
  },
  { kind: "water", keepKey: "water", label: "Water" },
  { kind: "render-target", keepKey: "render-target", label: "Render Target" },
  {
    kind: "render-target-texture",
    keepKey: "render-target-texture",
    label: "Render Target Texture",
  },
  { kind: "model", keepKey: "model", label: "Model" },
  { kind: "skeleton", keepKey: "skeleton", label: "Skeleton" },
  { kind: "animation", keepKey: "animation", label: "Animation" },
  {
    kind: "skybox-creator",
    keepKey: "skybox-creator",
    label: "Skybox Creator",
  },
  { kind: "trace", keepKey: "trace", label: "Trace" },
  { kind: "texture", keepKey: "texture", label: "Texture" },
  { kind: "extension-asset", keepKey: "extension-asset", label: "Extension Asset" },
  { kind: "extension-graph", keepKey: "extension-graph", label: "Extension Graph" },
];

/** Engine Settings → Focus sub-categories, by the Focus rows they hold. */
const FOCUS_KEEP_SECTIONS: Array<{ id: string; title: string; keys: FocusKeepSettingKey[] }> = [
  { id: "scenes", title: "Scenes", keys: ["scene", "sceneLandscape", "sceneFoliage", "sceneScript", "sceneTimeline", "scene-layer", "sceneLayerScript", "sceneLayerTimeline"] },
  { id: "scriptingData", title: "Scripting and Data", keys: ["graph", "prefab", "enum", "structure", "data-definition", "data-tree", "script-interface", "global-event", "save-game", "input-action", "input-axis", "plugin-settings", "global-parameter-collection", "extension-asset", "extension-graph"] },
  { id: "curvesTimelines", title: "Curves and Timelines", keys: ["float-curve", "vector-curve", "color-curve", "timeline", "timeline-clip-2d", "timeline-clip-3d"] },
  { id: "twoD", title: "2D", keys: ["sprite", "sprite-animation", "tileset", "tilemap"] },
  { id: "materialsRendering", title: "Materials and Rendering", keys: ["material", "material-function", "material-instance", "water", "render-target", "render-target-texture", "skybox-creator", "texture"] },
  { id: "animationAi", title: "Animation and AI", keys: ["anim-graph", "behaviour-tree", "model", "skeleton", "animation", "camera-shake"] },
  { id: "audio", title: "Audio", keys: ["audio", "audio-mixer", "audio-channel", "sound-attenuation"] },
  { id: "particles", title: "Particles", keys: ["particle-emitter", "particle-graph", "particle-system"] },
  { id: "diagnostics", title: "Diagnostics", keys: ["trace"] },
];

/** The Focus sub-categories with their rows; a row no section names falls into Other. */
function focusKeepSections() {
  const rows = new Map(FOCUS_KEEP_SETTING_ROWS.map((row) => [row.keepKey, row]));
  const sections = FOCUS_KEEP_SECTIONS.map((section) => ({
    ...section,
    rows: section.keys.flatMap((key) => rows.get(key) ?? []),
  }));
  const listed = new Set(FOCUS_KEEP_SECTIONS.flatMap((section) => section.keys));
  const other = FOCUS_KEEP_SETTING_ROWS.filter((row) => !listed.has(row.keepKey));
  return other.length ? [...sections, { id: "other", title: "Other", keys: [], rows: other }] : sections;
}

export type EngineSettingsCategoryId =
  | "about"
  | "accessibility"
  | "interface"
  | "undo"
  | "debugger"
  | "viewport"
  | "scalability"
  | "assets"
  | "thumbnails"
  | "templates"
  | "plugins"
  | "extensions"
  | "focus"
  | "keybinds"
  | "graph"
  | "packaging"
  | "sourceControl";

// Device sign-in and the credential store load with the page, not with Engine Settings.
const EngineSourceControlSettings = lazy(() => import("./engine-source-control-settings"));

const MEBIBYTE = 1024 ** 2;

export function EngineSettingsForm({
  settings,
  onChange,
  categoryId,
  projectPixelated = false,
  projectPixelArt = false,
  projectAntiAliasingMethod,
}: {
  settings: EngineSettings;
  onChange: (patch: Partial<EngineSettings>) => void | Promise<void>;
  categoryId: EngineSettingsCategoryId;
  /** The open project's Upscaling is Pixelated, which the Scalability page notes. */
  projectPixelated?: boolean;
  /** The open project draws Pixel Art, which the Scalability page notes. */
  projectPixelArt?: boolean;
  /** The open project's Anti-Aliasing Method, which the Scalability page notes when quality has no effect. */
  projectAntiAliasingMethod?: AntiAliasingMethod;
}) {
  const identity = getBuildIdentity();
  const reset = engineSettingReset(settings, onChange);
  // Rendering Overrides: each follows this device's Scalability until it has a value.
  const override = (key: "editorResolutionScale" | "editorPostProcessing" | "editorTextureByteBudget") => ({ ...reset(key), follows: true });
  const { resolution, textures } = settings.scalability.quality;
  return (
    <FieldGroup data-testid="engine-settings-sheet">
      {categoryId === "about" ? (
        <>
        <SettingsSection id="build" title="Build">
          <div className="settings-row flex flex-col gap-1" data-testid="build-identity">
          {identity ? (
            <>
              <FieldDescription>
                <SelectableText>
                  Version {identity.applicationVersion} ({identity.channel === "test" ? "Test" : "Release"})
                </SelectableText>
              </FieldDescription>
              <FieldDescription>
                <SelectableText>
                  Package {identity.packageVersion}, Apple Build{" "}
                  {identity.appleBuildNumber}, Android {identity.androidVersionCode}
                </SelectableText>
              </FieldDescription>
              <FieldDescription>
                <SelectableText>
                  Run {identity.runNumber}, Attempt {identity.runAttempt}
                </SelectableText>
              </FieldDescription>
              <FieldDescription>
                <SelectableText>{identity.sourceSha}</SelectableText>
              </FieldDescription>
            </>
          ) : (
            <FieldDescription>Development Build</FieldDescription>
          )}
          </div>
        </SettingsSection>
          {getHostPlatform() === "electron" && (
            <SettingsSection id="updates" title="Updates">
            <SettingsField name="Automatic Updates" orientation="horizontal" reset={reset("automaticUpdatesEnabled")}>
              <LabelHint hint="Downloads new releases from GitHub and installs them when you exit Haptic. Desktop release builds only.">
                <FieldLabel htmlFor="setting-automatic-updates">Automatic Updates</FieldLabel>
              </LabelHint>
              <Switch id="setting-automatic-updates" checked={settings.automaticUpdatesEnabled} onCheckedChange={automaticUpdatesEnabled => void onChange({ automaticUpdatesEnabled })} />
            </SettingsField>
            </SettingsSection>
          )}
        </>
      ) : null}

      {categoryId === "packaging" ? (
        <>
          <MacSigningSettings settings={settings.macSigning} onChange={(macSigning) => void onChange({ macSigning })} />
          <IosSigningSettings settings={settings.iosSigning} onChange={(iosSigning) => void onChange({ iosSigning })} />
          <AndroidPackagingSettings />
        </>
      ) : null}

      {categoryId === "interface" ? (
        <SettingsSection id="density" title="Density">
          <CompactModeField
            id="setting-compact-mode"
            checked={resolveCompactMode(settings)}
            onCheckedChange={compactMode => void onChange({ compactMode })}
            reset={settingReset(resolveCompactMode(settings), resolveCompactMode({ ...settings, compactMode: undefined }), () => void onChange({ compactMode: undefined }))}
          />
        </SettingsSection>
      ) : null}

      {categoryId === "accessibility" ? (
        <AccessibilitySettingsFields settings={settings} onChange={onChange} />
      ) : null}

      {categoryId === "undo" ? (
        <>
        <SettingsSection id="history" title="History">
          <SettingsField name="Undo History Length" reset={reset("undoHistoryLength")}>
            <FieldLabel htmlFor="setting-undo-length">
              Undo History Length
            </FieldLabel>
            <NumberField
              id="setting-undo-length"
              min={1}
              max={MAX_UNDO_HISTORY_LENGTH}
              step={1}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-undo-length"
              // A lower limit drops the oldest steps of every open document at once.
              commitOnEnd
              value={settings.undoHistoryLength}
              onChange={(undoHistoryLength) =>
                void onChange({ undoHistoryLength: Math.round(undoHistoryLength) })
              }
            />
          </SettingsField>
          <SettingsField name="Undo Memory Limit (MiB)" reset={reset("undoByteBudget")}>
            <LabelHint hint="Per document. An edit larger than this still applies but can't be undone.">
              <FieldLabel htmlFor="setting-undo-memory-mb">
                Undo Memory Limit (MiB)
              </FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-undo-memory-mb"
              min={MIN_UNDO_BYTE_BUDGET / (1024 * 1024)}
              max={MAX_UNDO_BYTE_BUDGET / (1024 * 1024)}
              step={1}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-undo-memory-mb"
              commitOnEnd
              value={Math.round(settings.undoByteBudget / (1024 * 1024))}
              onChange={(megabytes) =>
                void onChange({ undoByteBudget: Math.round(megabytes) * 1024 * 1024 })
              }
            />
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="saving" title="Saving">
          <SettingsField name="Auto-Save" orientation="horizontal" reset={reset("autoSave")}>
            <LabelHint hint="Runs Save All on its own in every project on this device.">
              <FieldLabel htmlFor="setting-autosave">Auto-Save</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-autosave"
              data-testid="setting-autosave"
              checked={settings.autoSave}
              onCheckedChange={(checked) => void onChange({ autoSave: checked === true })}
            />
          </SettingsField>
          <SettingsField name="Auto-Save Interval" dependent disabled={!settings.autoSave} reset={reset("autoSaveIntervalMinutes")}>
            <LabelHint hint="The wait after your first unsaved change, in every project on this device.">
              <FieldLabel htmlFor="setting-autosave-interval">Auto-Save Interval</FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-autosave-interval"
              data-testid="setting-autosave-interval"
              min={AUTO_SAVE_INTERVAL_MINUTES.min}
              max={AUTO_SAVE_INTERVAL_MINUTES.max}
              integer
              unit="min"
              disabled={!settings.autoSave}
              className="min-h-[var(--chrome-row,28px)]"
              value={settings.autoSaveIntervalMinutes}
              onChange={(minutes) => void onChange({ autoSaveIntervalMinutes: Math.round(minutes) })}
            />
          </SettingsField>
        </SettingsSection>
        </>
      ) : null}

      {categoryId === "debugger" ? (
        <DebuggerSettingsFields settings={settings} onChange={onChange} />
      ) : null}

      {categoryId === "scalability" ? (
        <EngineScalabilitySettings scalability={settings.scalability} pixelated={projectPixelated} pixelArt={projectPixelArt} antiAliasingMethod={projectAntiAliasingMethod}
          onChange={(scalability) => void onChange({ scalability })} />
      ) : null}

      {categoryId === "viewport" ? (
        <>
        <SettingsSection id="renderingOverrides" title="Rendering Overrides">
          <SettingsField name="Resolution Scale" reset={override("editorResolutionScale")}>
            <LabelHint hint={projectPixelArt
              ? "Limits the Pixel Art Samples the editor's views and Play draw. Follows Scalability until changed."
              : "Fraction of the width and height the editor's views and Play draw. Follows Scalability until changed."}>
              <FieldLabel htmlFor="setting-editor-resolution-scale">Resolution Scale</FieldLabel>
            </LabelHint>
            <NumberField
              // An edit taken back with Escape leaves the row following.
              commitOnEnd
              id="setting-editor-resolution-scale"
              data-testid="setting-editor-resolution-scale"
              min={MIN_EDITOR_RESOLUTION_SCALE}
              max={MAX_EDITOR_RESOLUTION_SCALE}
              step={0.05}
              className="min-h-[var(--chrome-row,28px)]"
              value={settings.editorResolutionScale ?? resolution.scale}
              onChange={(editorResolutionScale) => void onChange({ editorResolutionScale })}
            />
            {projectPixelArt ? (
              <FieldDescription data-testid="setting-editor-resolution-scale-pixel-art">
                This project draws Pixel Art: the picture has its own size, so
                Resolution Scale only limits Pixel Art Samples.
              </FieldDescription>
            ) : null}
          </SettingsField>
          <SettingsField name="Post-Processing" orientation="horizontal" reset={override("editorPostProcessing")}>
            <LabelHint hint="Off draws the editor's views and Play without post-processing. Packages keep theirs.">
              <FieldLabel htmlFor="setting-post-processing">Post-Processing</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-post-processing"
              data-testid="setting-post-processing"
              checked={settings.editorPostProcessing ?? true}
              onCheckedChange={(editorPostProcessing) => void onChange({ editorPostProcessing })}
            />
          </SettingsField>
          <SettingsField name="Texture Budget (MiB)" reset={override("editorTextureByteBudget")}>
            <LabelHint hint="The editor and Play release unused textures above this budget. Follows Scalability until changed.">
              <FieldLabel htmlFor="setting-texture-budget-mb">Texture Budget (MiB)</FieldLabel>
            </LabelHint>
            <NumberField
              commitOnEnd
              id="setting-texture-budget-mb"
              data-testid="setting-texture-budget-mb"
              min={MIN_EDITOR_TEXTURE_BYTE_BUDGET / MEBIBYTE}
              step={64}
              className="min-h-[var(--chrome-row,28px)]"
              value={Math.round((settings.editorTextureByteBudget ?? textures.byteBudget) / MEBIBYTE)}
              onChange={(mebibytes) => void onChange({ editorTextureByteBudget: Math.round(mebibytes) * MEBIBYTE })}
            />
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="culling" title="Culling">
          <SettingsField name="Occlusion Culling" orientation="horizontal" reset={reset("viewportOcclusionCulling")}>
            <LabelHint hint="Skips objects hidden behind solid shapes in Scene viewports; Play and packaged games follow the project's Occlusion Culling.">
              <FieldLabel htmlFor="setting-viewport-occlusion-culling">
                Occlusion Culling
              </FieldLabel>
            </LabelHint>
            <Switch
              id="setting-viewport-occlusion-culling"
              data-testid="setting-viewport-occlusion-culling"
              checked={settings.viewportOcclusionCulling}
              onCheckedChange={(checked) =>
                void onChange({ viewportOcclusionCulling: checked === true })
              }
            />
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="frameRate" title="Frame Rate">
          <SettingsField name="Viewport Frame Cap (FPS)" reset={reset("viewportFrameCap")}>
            <FieldLabel htmlFor="setting-frame-cap">
              Viewport Frame Cap (FPS)
            </FieldLabel>
            <NumberField
              id="setting-frame-cap"
              min={MIN_VIEWPORT_FRAME_CAP}
              max={MAX_VIEWPORT_FRAME_CAP}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-frame-cap"
              value={settings.viewportFrameCap}
              onChange={(viewportFrameCap) =>
                void onChange({ viewportFrameCap })
              }
            />
          </SettingsField>
          <SettingsField name="Half Rate When Idle" orientation="horizontal" reset={reset("viewportIdleHalfRate")}>
            <LabelHint hint="After a second without input, camera motion or edits, editor viewports draw at half the Viewport Frame Cap and asset previews slow down too; Play is unchanged.">
              <FieldLabel htmlFor="setting-viewport-idle-half-rate">
                Half Rate When Idle
              </FieldLabel>
            </LabelHint>
            <Switch
              id="setting-viewport-idle-half-rate"
              data-testid="setting-viewport-idle-half-rate"
              checked={settings.viewportIdleHalfRate}
              onCheckedChange={(checked) =>
                void onChange({ viewportIdleHalfRate: checked === true })
              }
            />
          </SettingsField>
          <SettingsField name="Camera Preview Frame Rate (FPS)" reset={reset("cameraPreviewFrameRate")}>
            <LabelHint hint="How often the preview of a selected Camera or Render Target Capture redraws.">
              <FieldLabel htmlFor="setting-camera-preview-frame-rate">
                Camera Preview Frame Rate (FPS)
              </FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-camera-preview-frame-rate"
              min={MIN_CAMERA_PREVIEW_FRAME_RATE}
              max={MAX_CAMERA_PREVIEW_FRAME_RATE}
              step={1}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-camera-preview-frame-rate"
              value={settings.cameraPreviewFrameRate}
              onChange={(cameraPreviewFrameRate) =>
                void onChange({ cameraPreviewFrameRate: Math.round(cameraPreviewFrameRate) })
              }
            />
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="selection" title="Selection">
          <SettingsField name="Uncapped Selection Warm-Up" orientation="horizontal" reset={reset("selectionWarmUpUncapped")}>
            <LabelHint hint="Idle editor viewports prepare their first selection, whatever graphics memory that holds.">
              <FieldLabel htmlFor="setting-selection-warm-up-uncapped">
                Uncapped Selection Warm-Up
              </FieldLabel>
            </LabelHint>
            <Switch
              id="setting-selection-warm-up-uncapped"
              data-testid="setting-selection-warm-up-uncapped"
              checked={settings.selectionWarmUpUncapped}
              onCheckedChange={(checked) => void onChange({ selectionWarmUpUncapped: checked === true })}
            />
          </SettingsField>
          <SettingsField name="Selection Warm-Up Limit (MB)" dependent disabled={settings.selectionWarmUpUncapped} reset={reset("selectionWarmUpLimitMb")}>
            <LabelHint hint="A viewport that would hold more prepares nothing, so its first selection takes longer.">
              <FieldLabel htmlFor="setting-selection-warm-up-limit">
                Selection Warm-Up Limit (MB)
              </FieldLabel>
            </LabelHint>
            <NumberField
              commitOnEnd
              id="setting-selection-warm-up-limit"
              data-testid="setting-selection-warm-up-limit"
              min={0}
              step={1}
              disabled={settings.selectionWarmUpUncapped}
              className="min-h-[var(--chrome-row,28px)]"
              value={settings.selectionWarmUpLimitMb}
              onChange={(selectionWarmUpLimitMb) => void onChange({ selectionWarmUpLimitMb })}
            />
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="editorWorld" title="Editor World">
          <SettingsField name="Drop Editor World During Simulation and Play" orientation="horizontal" reset={reset("dropEditorWorldDuringPlay")}>
            <LabelHint hint="Frees the Scene viewports while Play or a Simulation runs, which uses less memory but rebuilds them when it stops.">
              <FieldLabel htmlFor="setting-drop-editor-world">
                Drop Editor World During Simulation and Play
              </FieldLabel>
            </LabelHint>
            <Switch
              id="setting-drop-editor-world"
              data-testid="setting-drop-editor-world"
              checked={settings.dropEditorWorldDuringPlay}
              onCheckedChange={(checked) =>
                void onChange({ dropEditorWorldDuringPlay: checked === true })
              }
            />
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="cameraPlacement" title="Camera and Placement">
          <SettingsField name="Camera Speed" reset={reset("viewportFlySpeed")}>
            <LabelHint hint="World units per second.">
              <FieldLabel htmlFor="setting-fly-speed">Camera Speed</FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-fly-speed"
              min={0.0001}
              step={0.5}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-fly-speed"
              value={settings.viewportFlySpeed}
              onChange={(viewportFlySpeed) =>
                void onChange({ viewportFlySpeed })
              }
            />
          </SettingsField>
          <SettingsField name="Joystick" orientation="horizontal" reset={reset("viewportJoystickEnabled")}>
            <LabelHint hint="An on-screen stick in every editor viewport that flies the camera. Each viewport's Viewport Settings menu turns it on and off too.">
              <FieldLabel htmlFor="setting-viewport-joystick">Joystick</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-viewport-joystick"
              data-testid="setting-viewport-joystick"
              checked={settings.viewportJoystickEnabled}
              onCheckedChange={(viewportJoystickEnabled) => void onChange({ viewportJoystickEnabled })}
            />
          </SettingsField>
          <SettingsField
            name="Disable Joystick in 2D Views"
            orientation="horizontal"
            dependent
            disabled={!settings.viewportJoystickEnabled}
            reset={reset("viewportDisableJoystickIn2D")}
          >
            <LabelHint hint="Hides the Joystick while a viewport shows 2D, including Scene Layers, and shows it again in 3D.">
              <FieldLabel htmlFor="setting-disable-joystick-2d">Disable Joystick in 2D Views</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-disable-joystick-2d"
              data-testid="setting-disable-joystick-2d"
              disabled={!settings.viewportJoystickEnabled}
              checked={settings.viewportDisableJoystickIn2D}
              onCheckedChange={(viewportDisableJoystickIn2D) => void onChange({ viewportDisableJoystickIn2D })}
            />
          </SettingsField>
          <SettingsField name="Drop Distance" reset={reset("viewportDropDistance")}>
            <LabelHint hint="Placed objects drop onto surfaces within this many world units.">
              <FieldLabel htmlFor="setting-drop-distance">Drop Distance</FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-drop-distance"
              min={0.0001}
              step={1}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-drop-distance"
              value={settings.viewportDropDistance}
              onChange={(viewportDropDistance) => void onChange({ viewportDropDistance })}
            />
          </SettingsField>
          <SettingsField name="Place on Surfaces" orientation="horizontal" reset={reset("viewportPlaceOnSurfaces")}>
            <LabelHint hint="New actors placed or dragged into a 3D viewport land on the surface in front of the camera, or on the grid where there is none.">
              <FieldLabel htmlFor="setting-place-on-surfaces">Place on Surfaces</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-place-on-surfaces"
              data-testid="setting-place-on-surfaces"
              checked={settings.viewportPlaceOnSurfaces}
              onCheckedChange={(viewportPlaceOnSurfaces) => void onChange({ viewportPlaceOnSurfaces })}
            />
          </SettingsField>
          <SettingsField
            name="Placement Trace Distance"
            dependent
            disabled={!settings.viewportPlaceOnSurfaces}
            reset={reset("viewportPlacementDistance")}
          >
            <LabelHint hint="How far from the camera, in world units, to look for a surface, or else the grid. With neither in reach the actor is placed at this distance.">
              <FieldLabel htmlFor="setting-placement-distance">Placement Trace Distance</FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-placement-distance"
              min={0.0001}
              step={1}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-placement-distance"
              disabled={!settings.viewportPlaceOnSurfaces}
              value={settings.viewportPlacementDistance}
              onChange={(viewportPlacementDistance) => void onChange({ viewportPlacementDistance })}
            />
          </SettingsField>
          <SettingsField name="Stack New 2D Actors" reset={reset("viewportStackNewActors2D")}>
            <LabelHint hint="Where each actor you place, drag in, paste or duplicate in 2D goes one Z-Order above the highest actor that draws.">
              <FieldLabel htmlFor="setting-stack-new-actors-2d">Stack New 2D Actors</FieldLabel>
            </LabelHint>
            <Select
              items={STACK_NEW_ACTORS_2D_ITEMS}
              value={settings.viewportStackNewActors2D}
              onValueChange={(value) => {
                const item = STACK_NEW_ACTORS_2D_ITEMS.find((entry) => entry.value === value);
                if (item) void onChange({ viewportStackNewActors2D: item.value });
              }}
            >
              <SelectTrigger
                id="setting-stack-new-actors-2d"
                size="sm"
                className="w-full"
                data-testid="setting-stack-new-actors-2d"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {STACK_NEW_ACTORS_2D_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </SettingsField>
        </SettingsSection>
        </>
      ) : null}

      {categoryId === "assets" ? (
        <>
        <SettingsSection id="import" title="Import">
          <SettingsField name="Model Import Default Scale" reset={reset("modelImportDefaultScale")}>
            <LabelHint hint="Applies to new imports only.">
              <FieldLabel htmlFor="setting-model-import-scale">
                Model Import Default Scale
              </FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-model-import-scale"
              min={0.0001}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-model-import-scale"
              value={settings.modelImportDefaultScale}
              onChange={(modelImportDefaultScale) =>
                void onChange({ modelImportDefaultScale })
              }
            />
          </SettingsField>
          <SettingsField name="Generate MSDF Atlas for Fonts" orientation="horizontal" reset={reset("fontImportGenerateMsdf")}>
            <LabelHint hint="New font imports get an MSDF atlas made with the default options, unless the import brings its own. Change it in the Font editor.">
              <FieldLabel htmlFor="setting-font-import-msdf">Generate MSDF Atlas for Fonts</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-font-import-msdf"
              data-testid="setting-font-import-msdf"
              checked={settings.fontImportGenerateMsdf}
              onCheckedChange={(checked) => void onChange({ fontImportGenerateMsdf: checked === true })}
            />
          </SettingsField>
          <SettingsField name="HDR Import Face Size" reset={reset("hdrImportFaceSize")}>
            <LabelHint hint="Largest cube face for new .hdr imports. Change an imported Texture in its Inspector.">
              <FieldLabel htmlFor="setting-hdr-import-face-size">
                HDR Import Face Size
              </FieldLabel>
            </LabelHint>
            <Select
              items={HDR_FACE_SIZE_ITEMS}
              value={String(settings.hdrImportFaceSize)}
              onValueChange={(value) => {
                const hdrImportFaceSize = HDR_FACE_SIZE_ITEMS.find((item) => item.value === value)?.size;
                if (hdrImportFaceSize) void onChange({ hdrImportFaceSize });
              }}
            >
              <SelectTrigger
                id="setting-hdr-import-face-size"
                size="sm"
                className="w-full"
                data-testid="setting-hdr-import-face-size"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {HDR_FACE_SIZE_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="editorTextures" title="Editor Textures">
          <SettingsField name="Editor Texture LOD" orientation="horizontal" reset={reset("editorTextureLodEnabled")}>
            <LabelHint hint="Reduces texture resolution in the editor and Play preview. Export quality is unchanged.">
              <FieldLabel htmlFor="setting-editor-texture-lod">
                Editor Texture LOD
              </FieldLabel>
            </LabelHint>
            <Switch
              id="setting-editor-texture-lod"
              data-testid="setting-editor-texture-lod"
              checked={settings.editorTextureLodEnabled}
              onCheckedChange={(checked) =>
                void onChange({ editorTextureLodEnabled: checked === true })
              }
            />
          </SettingsField>
          <SettingsField
            name="Editor Texture Quality"
            dependent
            disabled={!settings.editorTextureLodEnabled}
            reset={reset("editorTextureLodQuality")}
          >
            <LabelHint hint="Percentage of the source texture size.">
              <FieldLabel id="setting-editor-texture-lod-quality-label" htmlFor="setting-editor-texture-lod-quality">
                Editor Texture Quality
              </FieldLabel>
            </LabelHint>
            <div className="flex min-w-0 items-center gap-3">
              <Slider
                id="setting-editor-texture-lod-quality"
                aria-labelledby="setting-editor-texture-lod-quality-label"
                className="min-w-0 flex-1"
                data-testid="setting-editor-texture-lod-quality"
                min={25}
                max={100}
                step={5}
                value={[Math.round(settings.editorTextureLodQuality * 100)]}
                disabled={!settings.editorTextureLodEnabled}
                onValueChange={(value) => {
                  const percent = Array.isArray(value) ? value[0] : value;
                  if (typeof percent !== "number") return;
                  void onChange({ editorTextureLodQuality: percent / 100 });
                }}
              />
              <NumberField
                aria-label="Editor Texture Quality (%)"
                className="w-20 shrink-0"
                min={25}
              max={100}
              step={5}
                value={Math.round(settings.editorTextureLodQuality * 100)}
                disabled={!settings.editorTextureLodEnabled}
                onChange={percent => void onChange({ editorTextureLodQuality: percent / 100 })}
              />
            </div>
          </SettingsField>
        </SettingsSection>
        <SettingsSection id="audio" title="Audio">
          <SettingsField name="Audio Memory Budget" orientation="horizontal" reset={reset("audioBudgetEnabled")}>
            <LabelHint hint="Releases unused audio clips when memory use reaches the budget.">
              <FieldLabel htmlFor="setting-audio-budget">
                Audio Memory Budget
              </FieldLabel>
            </LabelHint>
            <Switch
              id="setting-audio-budget"
              data-testid="setting-audio-budget"
              checked={settings.audioBudgetEnabled}
              onCheckedChange={(checked) =>
                void onChange({ audioBudgetEnabled: checked === true })
              }
            />
          </SettingsField>
          <SettingsField name="Audio Budget (MiB)" dependent disabled={!settings.audioBudgetEnabled} reset={reset("audioByteCeiling")}>
            <FieldLabel htmlFor="setting-audio-budget-mb">
              Audio Budget (MiB)
            </FieldLabel>
            <NumberField
              id="setting-audio-budget-mb"
              min={32}
              max={2048}
              step={16}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-audio-budget-mb"
              value={Math.round(settings.audioByteCeiling / (1024 * 1024))}
              disabled={!settings.audioBudgetEnabled}
              onChange={(megabytes) =>
                void onChange({
                  audioByteCeiling: Math.round(megabytes) * 1024 * 1024,
                })
              }
            />
          </SettingsField>
          <SettingsField name="Max Concurrent Voices" reset={reset("audioMaxVoices")}>
            <LabelHint hint="At the limit the least audible sound stops; 3D sounds go before music and UI.">
              <FieldLabel htmlFor="setting-audio-max-voices">
                Max Concurrent Voices
              </FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-audio-max-voices"
              min={8}
              max={128}
              step={1}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-audio-max-voices"
              value={settings.audioMaxVoices}
              onChange={(audioMaxVoices) => void onChange({ audioMaxVoices })}
            />
          </SettingsField>
        </SettingsSection>
        </>
      ) : null}

      {categoryId === "thumbnails" ? (
        <SettingsSection id="generation" title="Generation">
          <SettingsField name="Generate Thumbnails" orientation="horizontal" reset={reset("thumbnailsEnabled")}>
            <FieldLabel htmlFor="setting-thumbnails">
              Generate Thumbnails
            </FieldLabel>
            <Switch
              id="setting-thumbnails"
              data-testid="setting-thumbnails"
              checked={settings.thumbnailsEnabled}
              onCheckedChange={(checked) =>
                void onChange({ thumbnailsEnabled: checked === true })
              }
            />
          </SettingsField>
        </SettingsSection>
      ) : null}

      {categoryId === "graph" ? (
        <>
        <SettingsSection id="addNode" title="Add Node">
          <AddNodeHistoryFields
            enabled={settings.graphAddNodeHistoryEnabled}
            onEnabledChange={(graphAddNodeHistoryEnabled) => void onChange({ graphAddNodeHistoryEnabled })}
            reset={reset("graphAddNodeHistoryEnabled")}
          />
        </SettingsSection>
        <SettingsSection id="canvas" title="Canvas">
          <SettingsField name="Graph Default Zoom" reset={reset("graphDefaultZoom")}>
            <LabelHint hint="Initial zoom, and the maximum zoom when fitting a graph.">
              <FieldLabel htmlFor="setting-graph-default-zoom">
                Graph Default Zoom
              </FieldLabel>
            </LabelHint>
            <NumberField
              id="setting-graph-default-zoom"
              min={0.1}
              max={1.5}
              step={0.05}
              className="min-h-[var(--chrome-row,28px)]"
              data-testid="setting-graph-default-zoom"
              value={settings.graphDefaultZoom}
              onChange={(graphDefaultZoom) =>
                void onChange({ graphDefaultZoom })
              }
            />
          </SettingsField>
          <SettingsField name="Read-Only Pin Defaults" orientation="horizontal" reset={reset("readOnlyPinDefaults")}>
            <LabelHint hint="Locks inline node values on this device. Defaults remain editable in the Inspector.">
              <FieldLabel htmlFor="setting-read-only-pin-defaults">Read-Only Pin Defaults</FieldLabel>
            </LabelHint>
            <Switch
              id="setting-read-only-pin-defaults"
              checked={settings.readOnlyPinDefaults}
              onCheckedChange={(checked) => void onChange({ readOnlyPinDefaults: checked === true })}
            />
          </SettingsField>
          <SettingsField name="Cut Links Tool" reset={reset("graphCutToolMode")}>
            <LabelHint hint="Whether Cut Links stays chosen until you pick another tool or returns to the previous tool after one cut.">
              <FieldLabel htmlFor="setting-graph-cut-tool-mode">Cut Links Tool</FieldLabel>
            </LabelHint>
            <Select
              items={GRAPH_CUT_TOOL_ITEMS}
              value={settings.graphCutToolMode}
              onValueChange={(value) => {
                const item = GRAPH_CUT_TOOL_ITEMS.find((entry) => entry.value === value);
                if (item) void onChange({ graphCutToolMode: item.value });
              }}
            >
              <SelectTrigger
                id="setting-graph-cut-tool-mode"
                size="sm"
                className="w-full"
                data-testid="setting-graph-cut-tool-mode"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  {GRAPH_CUT_TOOL_ITEMS.map((item) => (
                    <SelectItem key={item.value} value={item.value}>
                      {item.label}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
          </SettingsField>
        </SettingsSection>
        </>
      ) : null}

      {categoryId === "focus" ? (
        <>
          <FieldDescription>Windows that stay visible in Focus.</FieldDescription>
          {focusKeepSections().map((section) => (
            <SettingsSection key={section.id} id={section.id} title={section.title}>
              {section.rows.map((row) => (
                <FocusKeepPanelList
                  key={row.keepKey}
                  kind={row.kind}
                  keepKey={row.keepKey}
                  label={row.label}
                  options={row.options}
                  ids={settings.focusKeepPanels[row.keepKey]}
                  defaultIds={engineSettingDefaults().focusKeepPanels[row.keepKey]}
                  onChange={(ids) =>
                    void onChange({
                      focusKeepPanels: {
                        ...settings.focusKeepPanels,
                        [row.keepKey]: ids,
                      },
                    })
                  }
                  onReset={() => void onChange({ focusKeepPanels: withoutField(settings.focusKeepPanels, row.keepKey) })}
                />
              ))}
            </SettingsSection>
          ))}
        </>
      ) : null}

      {categoryId === "keybinds" ? (
        <KeybindSettings settings={settings} onChange={onChange} />
      ) : null}
      {categoryId === "templates" ? <TemplateLibrarySettings /> : null}
      {categoryId === "plugins" ? <EnginePluginsSettings /> : null}
      {categoryId === "extensions" ? <EngineExtensionsSettings /> : null}
      {categoryId === "sourceControl" ? (
        <Suspense fallback={null}>
          <EngineSourceControlSettings />
        </Suspense>
      ) : null}
    </FieldGroup>
  );
}

function focusKeepTitle(
  kind: FocusDocumentKind,
  id: string,
  options?: DockWindowOptions,
): string {
  return (
    focusKeepCandidates(kind, options).find((candidate) => candidate.id === id)
      ?.title ?? id
  );
}

function FocusKeepPanelList({
  kind,
  keepKey,
  label,
  ids,
  defaultIds,
  onChange,
  onReset,
  options,
}: {
  kind: FocusDocumentKind;
  keepKey: string;
  label: string;
  ids: string[];
  defaultIds: string[];
  onChange: (ids: string[]) => void;
  onReset: () => void;
  options?: DockWindowOptions;
}) {
  const remaining = focusKeepCandidates(kind, options).filter(
    (candidate) => !ids.includes(candidate.id),
  );
  return (
    <div
      role="group"
      aria-label={label}
      className="grid grid-cols-[minmax(8rem,15rem)_minmax(0,1fr)] items-start gap-3 border-b py-2 max-[480px]:grid-cols-1 max-[480px]:gap-1.5"
    >
      <span className="text-sm font-medium leading-7">{label}</span>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        {ids.map((id) => {
          const title = focusKeepTitle(kind, id, options);
          return (
            <span
              key={id}
              className="inline-flex h-7 items-center gap-0.5 rounded-md border bg-muted/40 pr-0.5 pl-2 text-sm pointer-coarse:h-auto"
              data-testid={`focus-keep-${keepKey}-${id}`}
            >
              {title}
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                className="text-muted-foreground"
                aria-label={`Remove ${title}`}
                data-testid={`focus-keep-${keepKey}-remove-${id}`}
                onClick={() => onChange(ids.filter((entry) => entry !== id))}
              >
                <XIcon />
              </Button>
            </span>
          );
        })}
        {remaining.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-muted-foreground"
                  data-testid={`focus-keep-${keepKey}-add`}
                />
              }
            >
              <PlusIcon data-icon="inline-start" />
              Add Window
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-44">
              <DropdownMenuGroup>
                {remaining.map((candidate) => (
                  <DropdownMenuItem
                    key={candidate.id}
                    data-testid={`focus-keep-${keepKey}-add-${candidate.id}`}
                    onClick={() => onChange([...ids, candidate.id])}
                  >
                    {candidate.title}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        {jsonEqual(ids, defaultIds) ? null : (
          <ResetButton name={label} className="ml-auto" onClick={onReset} />
        )}
      </div>
    </div>
  );
}
