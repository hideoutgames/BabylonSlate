import { LabelHint, NumberField } from "@haptic/editor-kit";
import type { EngineSettings } from "@haptic/vfs";
import { MAX_TRACES_KEPT } from "@haptic/core";
import { engineSettingDefaults, engineSettingReset, settingReset, withoutField } from "../lib/setting-reset";
import { Switch } from "@haptic/ui/components/switch";
import { FieldLabel } from "@haptic/ui/components/field";
import { SettingsField } from "./settings-field";
import { SettingsSection } from "./settings-section";

export function DebuggerSettingsFields({ settings, onChange }: {
  settings: EngineSettings;
  onChange: (patch: Partial<EngineSettings>) => void | Promise<void>;
}) {
  const defaults = settings.debuggerDefaults;
  const update = (patch: Partial<typeof defaults>) => void onChange({ debuggerDefaults: { ...defaults, ...patch } });
  const reset = engineSettingReset(settings, onChange);
  const debuggerReset = (key: keyof typeof defaults) =>
    settingReset(defaults[key], engineSettingDefaults().debuggerDefaults[key], () => void onChange({ debuggerDefaults: withoutField(defaults, key) }));
  return <>
    <SettingsSection id="simulation" title="Simulation">
      <SettingsField name="Keep Simulation Changes" orientation="horizontal" reset={debuggerReset("keepSimulationChanges")}>
        <LabelHint hint="On keeps the final scene of the next Simulation as one Undo step; off discards gameplay and live edits. Changes are never applied partially.">
          <FieldLabel htmlFor="setting-keep-simulation-changes">Keep Simulation Changes</FieldLabel>
        </LabelHint>
        <Switch id="setting-keep-simulation-changes" checked={defaults.keepSimulationChanges}
          onCheckedChange={(keepSimulationChanges) => update({ keepSimulationChanges })} />
      </SettingsField>
    </SettingsSection>
    <SettingsSection id="session" title="Session">
      <SettingsField name="Pause on Errors" orientation="horizontal" reset={debuggerReset("pauseSimulationOnErrors")}>
        <LabelHint hint="The first time a node throws, logs an Error or fails an Assert, the game pauses and the editor opens the graph at that node. Applies to the next Play or Simulation session.">
          <FieldLabel htmlFor="setting-pause-simulation-on-errors">Pause on Errors</FieldLabel>
        </LabelHint>
        <Switch id="setting-pause-simulation-on-errors" checked={defaults.pauseSimulationOnErrors}
          onCheckedChange={(pauseSimulationOnErrors) => update({ pauseSimulationOnErrors })} />
      </SettingsField>
      <SettingsField name="Pause on Play" orientation="horizontal" reset={debuggerReset("pauseOnPlay")}>
        <LabelHint hint="Starts Play and Simulation paused; the Debug menu shares this preference.">
          <FieldLabel htmlFor="setting-pause-on-play">Pause on Play</FieldLabel>
        </LabelHint>
        <Switch id="setting-pause-on-play" checked={defaults.pauseOnPlay} onCheckedChange={(pauseOnPlay) => update({ pauseOnPlay })} />
      </SettingsField>
      <SettingsField name="Play Toolbar" orientation="horizontal" reset={debuggerReset("playToolbar")}>
        <LabelHint hint="Off hides the toolbar over the game during Play: stop with Esc, or on a touch device with a double tap on the game.">
          <FieldLabel htmlFor="setting-play-toolbar">Play Toolbar</FieldLabel>
        </LabelHint>
        <Switch id="setting-play-toolbar" checked={defaults.playToolbar} onCheckedChange={(playToolbar) => update({ playToolbar })} />
      </SettingsField>
    </SettingsSection>
    <SettingsSection id="profiler" title="Profiler">
      <SettingsField name="Recording Duration (Seconds)" reset={debuggerReset("profileDurationSeconds")}>
        <LabelHint hint="Length of the next Performance recording you start in Play or Preview Build.">
          <FieldLabel htmlFor="setting-profile-duration">Recording Duration (Seconds)</FieldLabel>
        </LabelHint>
        <NumberField id="setting-profile-duration" min={1} max={60} step={1} value={defaults.profileDurationSeconds}
          onChange={(value) => update({ profileDurationSeconds: Math.round(value) })} />
      </SettingsField>
      <SettingsField name="GPU Timing" orientation="horizontal" reset={debuggerReset("profileGpuTiming")}>
        <LabelHint hint="Requests GPU timing during Performance recording where the device supports it.">
          <FieldLabel htmlFor="setting-profile-gpu">GPU Timing</FieldLabel>
        </LabelHint>
        <Switch id="setting-profile-gpu" checked={defaults.profileGpuTiming} onCheckedChange={(profileGpuTiming) => update({ profileGpuTiming })} />
      </SettingsField>
      <SettingsField name="Profile Retained Data Budget (MiB)" reset={debuggerReset("profileByteBudget")}>
        <LabelHint hint="Bounds retained Performance timing buffers, separately from Trace. Nothing is reserved until recording starts.">
          <FieldLabel htmlFor="setting-profile-budget-mib">Profile Retained Data Budget (MiB)</FieldLabel>
        </LabelHint>
        <NumberField id="setting-profile-budget-mib" min={4} max={64} step={1} value={Math.round(defaults.profileByteBudget / (1024 * 1024))}
          onChange={(value) => update({ profileByteBudget: Math.round(value) * 1024 * 1024 })} />
      </SettingsField>
    </SettingsSection>
    <SettingsSection id="trace" title="Trace">
      <SettingsField name="Trace Memory Budget (MiB)" reset={reset("traceByteBudget")}>
        <LabelHint hint="Bounds serialized trace data for the next Play or Preview Build session. When it is full, the oldest complete frames are discarded.">
          <FieldLabel htmlFor="setting-trace-budget-mib">Trace Memory Budget (MiB)</FieldLabel>
        </LabelHint>
        <NumberField id="setting-trace-budget-mib" min={1} max={256} step={1}
          className="min-h-[var(--chrome-row,28px)]" data-testid="setting-trace-budget-mib"
          value={Math.round(settings.traceByteBudget / (1024 * 1024))}
          onChange={(mebibytes) => void onChange({ traceByteBudget: Math.round(mebibytes) * 1024 * 1024 })} />
      </SettingsField>
      <SettingsField name="Traces Kept" reset={reset("tracesKept")}>
        <LabelHint hint="Per project on this device; Debug > Recent Traces lists them. Recording another deletes the oldest, except traces open in a tab.">
          <FieldLabel htmlFor="setting-traces-kept">Traces Kept</FieldLabel>
        </LabelHint>
        <NumberField id="setting-traces-kept" min={1} max={MAX_TRACES_KEPT} step={1}
          className="min-h-[var(--chrome-row,28px)]" data-testid="setting-traces-kept"
          value={settings.tracesKept}
          onChange={(tracesKept) => void onChange({ tracesKept: Math.round(tracesKept) })} />
      </SettingsField>
    </SettingsSection>
    <SettingsSection id="diagnostics" title="Diagnostics">
      <SettingsField name="Debug Mode" orientation="horizontal" reset={reset("debugMode")}>
        <LabelHint hint="Shows developer diagnostics, such as the Feature Test starter and Copy Error when a scene fails to load. Copied reports include device and GPU details but no project files.">
          <FieldLabel htmlFor="setting-debug-mode">Debug Mode</FieldLabel>
        </LabelHint>
        <Switch id="setting-debug-mode" data-testid="setting-debug-mode" checked={settings.debugMode}
          onCheckedChange={(debugMode) => void onChange({ debugMode })} />
      </SettingsField>
      <SettingsField
        name="Trace Graphics Errors"
        orientation="horizontal"
        dependent
        disabled={!settings.debugMode}
        reset={reset("traceGraphicsErrors")}
      >
        <LabelHint hint="Checks every WebGL call so Copy Error names the one that failed; rendering is much slower while it is on. Requires Debug Mode.">
          <FieldLabel htmlFor="setting-trace-graphics-errors">Trace Graphics Errors</FieldLabel>
        </LabelHint>
        <Switch id="setting-trace-graphics-errors" data-testid="setting-trace-graphics-errors" disabled={!settings.debugMode}
          checked={settings.debugMode && settings.traceGraphicsErrors}
          onCheckedChange={(traceGraphicsErrors) => void onChange({ traceGraphicsErrors })} />
      </SettingsField>
    </SettingsSection>
  </>;
}
