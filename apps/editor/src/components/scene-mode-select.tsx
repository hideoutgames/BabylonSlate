import { ShortcutKeys, ariaKeyShortcuts, useToolbarOverflowEntry } from "@haptic/editor-kit";
import {
  Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue,
} from "@haptic/ui/components/select";
import { useActiveDocumentState, useDocumentActions } from "../context/document-context";
import { useKeybindCommand, useKeybindings } from "../context/keybind-context";
import type { EditorCommandId } from "../lib/editor-keybinds";
import { SCENE_MODE_LABELS, normalizeSceneMode, sceneModesForKind, type SceneMode } from "../shell/scene-document-layout";
import { TOOLBAR_OVERFLOW_PRIORITY } from "../lib/toolbar-overflow-priority";

const SCENE_MODE_COMMANDS: Record<SceneMode, EditorCommandId> = {
  design: "scene.modeDesign",
  landscape: "scene.modeLandscape",
  foliage: "scene.modeFoliage",
  script: "scene.modeScript",
  timeline: "scene.modeTimeline",
};

/**
 * Scene: Design / Landscape / Foliage / Script / Timeline. Scene Layer: Design / Script / Timeline. `only` lists the
 * modes a running session can show: its view, and the script it debugs.
 */
export function SceneModeSelect({ kind = "scene", disabled = false, only }: { kind?: "scene" | "scene-layer"; disabled?: boolean; only?: readonly SceneMode[] }) {
  const { setSceneMode } = useDocumentActions();
  const { sceneMode, activeDocumentId } = useActiveDocumentState();
  const bindings = useKeybindings();
  const modes = sceneModesForKind(kind).filter((mode) => !only || only.includes(mode));
  const chooseMode = (value: string | null) => {
    if (activeDocumentId && value) setSceneMode(activeDocumentId, normalizeSceneMode(value, kind));
  };
  // A mode the document does not offer (Landscape on a Scene Layer) keeps its shortcut unbound.
  const modeKeys = (mode: SceneMode) => ({ enabled: !disabled && Boolean(activeDocumentId) && modes.includes(mode) });
  useKeybindCommand(SCENE_MODE_COMMANDS.design, () => chooseMode("design"), modeKeys("design"));
  useKeybindCommand(SCENE_MODE_COMMANDS.landscape, () => chooseMode("landscape"), modeKeys("landscape"));
  useKeybindCommand(SCENE_MODE_COMMANDS.foliage, () => chooseMode("foliage"), modeKeys("foliage"));
  useKeybindCommand(SCENE_MODE_COMMANDS.script, () => chooseMode("script"), modeKeys("script"));
  useKeybindCommand(SCENE_MODE_COMMANDS.timeline, () => chooseMode("timeline"), modeKeys("timeline"));
  const chordFor = (mode: SceneMode) => bindings.get(SCENE_MODE_COMMANDS[mode])?.[0];
  // Collapsed into the toolbar's More Actions menu when the bar is too narrow.
  useToolbarOverflowEntry("scene-mode", TOOLBAR_OVERFLOW_PRIORITY.sceneMode, [{
    type: "submenu",
    id: "scene-mode",
    label: "Scene Mode",
    disabled,
    items: [{
      type: "radio-group",
      id: "scene-mode-options",
      value: sceneMode,
      closeOnClick: true,
      onValueChange: chooseMode,
      items: modes.map((mode) => ({ id: `scene-mode-${mode}`, value: mode, label: SCENE_MODE_LABELS[mode], shortcut: chordFor(mode) })),
    }],
  }]);
  return (
    <Select
      value={sceneMode}
      items={modes.map((value) => ({ value, label: SCENE_MODE_LABELS[value] }))}
      disabled={disabled}
      onValueChange={chooseMode}
    >
      <SelectTrigger size="sm" aria-label="Scene Mode" data-testid="scene-mode-select" className="chrome-action-button aria-expanded:bg-accent aria-expanded:text-accent-foreground">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {modes.map((mode) => {
            const chord = chordFor(mode);
            return (
              <SelectItem key={mode} value={mode} aria-keyshortcuts={chord ? ariaKeyShortcuts(chord) : undefined}>
                {SCENE_MODE_LABELS[mode]}
                {chord ? <ShortcutKeys chord={chord} decorative className="ml-auto pl-4 text-muted-foreground pointer-coarse:hidden" /> : null}
              </SelectItem>
            );
          })}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}
