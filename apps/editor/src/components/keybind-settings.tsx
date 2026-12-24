import { useEffect, useMemo, useState } from "react";
import { RotateCcwIcon, TriangleAlertIcon, XIcon } from "lucide-react";
import {
  chordFromClick,
  chordFromEvent,
  isApplePlatform,
  ShortcutKeys,
  type KeyChord,
} from "@haptic/editor-kit";
import type { EngineSettings } from "@haptic/vfs";
import { Button } from "@haptic/ui/components/button";
import {
  Field,
  FieldDescription,
  FieldLabel,
} from "@haptic/ui/components/field";
import { keybindSectionId } from "../lib/settings-search";
import { SettingsSection } from "./settings-section";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import {
  EDITOR_COMMAND_CATEGORIES,
  EDITOR_COMMANDS,
  editorCommand,
  KEY_SEQUENCE_TIMEOUT_MS,
  keybindConflicts,
  resolveKeybinds,
  withKeybindOverride,
  type EditorCommandId,
} from "../lib/editor-keybinds";

/** The click that ends a recorded press belongs to the recording, not to what was under the pointer. */
function swallowNextClick(): void {
  const swallow = (event: MouseEvent) => {
    event.preventDefault();
    event.stopImmediatePropagation();
    window.removeEventListener("click", swallow, true);
  };
  window.addEventListener("click", swallow, true);
  setTimeout(() => window.removeEventListener("click", swallow, true), 1000);
}

/** Keys the viewport already uses for WASD fly while nothing is focused. */
const VIEWPORT_FLY_CHORDS = new Set<KeyChord>(["W", "A", "S", "D"]);

function conflictMessage(
  bindings: ReturnType<typeof resolveKeybinds>,
  commandId: EditorCommandId,
): string | null {
  const chords = bindings.get(commandId) ?? [];
  const others = new Set<string>();
  for (const chord of chords) {
    for (const id of keybindConflicts(bindings, commandId, chord)) {
      others.add(editorCommand(id)?.label ?? id);
    }
    if (editorCommand(commandId)?.category === "Viewport" && VIEWPORT_FLY_CHORDS.has(chord)) {
      others.add("Viewport Fly");
    }
  }
  return others.size ? `Also used by ${[...others].join(", ")}.` : null;
}

export function KeybindSettings({
  settings,
  onChange,
}: {
  settings: EngineSettings;
  onChange: (patch: Partial<EngineSettings>) => void | Promise<void>;
}) {
  const overrides = settings.keybinds;
  const bindings = useMemo(() => resolveKeybinds(overrides), [overrides]);
  const [recording, setRecording] = useState<EditorCommandId | null>(null);
  // The recorded first step, saved already, while a second step may follow.
  const [firstStep, setFirstStep] = useState<KeyChord | null>(null);
  const record = (commandId: EditorCommandId | null) => {
    setRecording(commandId);
    setFirstStep(null);
  };

  const assign = (commandId: EditorCommandId, chords: KeyChord[] | null) =>
    void onChange({ keybinds: withKeybindOverride(overrides, commandId, chords) });

  useEffect(() => {
    if (!recording) return;
    const apple = isApplePlatform();
    const stop = () => {
      setRecording(null);
      setFirstStep(null);
    };
    // Capture before the dialog so Escape cancels recording instead of closing it.
    const capture = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key === "Tab" && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) {
        stop();
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (event.key === "Escape") {
        stop();
        return;
      }
      if (event.repeat) return;
      const chord = chordFromEvent(event, apple);
      if (!chord) return;
      void onChange({
        keybinds: withKeybindOverride(overrides, recording, [firstStep ? `${firstStep} ${chord}` : chord]),
      });
      if (firstStep) stop();
      else setFirstStep(chord);
    };
    // A first step with no second one in time stays a one-step shortcut.
    const timer = firstStep ? setTimeout(stop, KEY_SEQUENCE_TIMEOUT_MS) : undefined;
    // A click gesture records the modifiers of the next click that has some; a plain click acts as usual (clicking
    // the shortcut again stops recording).
    const pointer = editorCommand(recording)?.pointer === true;
    const captureClick = (event: PointerEvent) => {
      const chord = chordFromClick(event, apple);
      if (!chord || chord === "Click") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      swallowNextClick();
      void onChange({ keybinds: withKeybindOverride(overrides, recording, [chord]) });
      stop();
    };
    const captureKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" || (event.key === "Tab" && !event.shiftKey)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        stop();
      }
    };
    window.addEventListener("keydown", pointer ? captureKey : capture, true);
    if (pointer) window.addEventListener("pointerdown", captureClick, true);
    window.addEventListener("blur", stop);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", pointer ? captureKey : capture, true);
      window.removeEventListener("pointerdown", captureClick, true);
      window.removeEventListener("blur", stop);
    };
  }, [recording, firstStep, overrides, onChange]);

  const customized = Object.keys(overrides).length > 0;

  return (
    <>
      <Field orientation="horizontal" className="justify-between">
        <FieldDescription>
          Select a shortcut, then press the new keys. Press more keys straight after for a two-step shortcut. For a click
          shortcut, hold the modifiers and click. Escape cancels.
        </FieldDescription>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!customized}
          data-testid="keybinds-reset-all"
          onClick={() => void onChange({ keybinds: undefined })}
        >
          <RotateCcwIcon data-icon="inline-start" />
          Reset All
        </Button>
      </Field>
      {EDITOR_COMMAND_CATEGORIES.map((category) => (
        <SettingsSection key={category} id={keybindSectionId(category)} title={category}>
          {EDITOR_COMMANDS.filter((command) => command.category === category).map(
            (command) => {
              const chords = bindings.get(command.id) ?? [];
              const listening = recording === command.id;
              const overridden = command.id in overrides;
              const conflict = conflictMessage(bindings, command.id);
              const labelId = `keybind-${command.id}`;
              return (
                <Field
                  key={command.id}
                  className="settings-field"
                  data-testid={`keybind-row-${command.id}`}
                >
                  <FieldLabel id={labelId}>{command.label}</FieldLabel>
                  <div className="flex min-w-0 items-center justify-end gap-1">
                    <Button
                      type="button"
                      variant={listening ? "secondary" : "outline"}
                      size="sm"
                      id={`${labelId}-record`}
                      aria-labelledby={`${labelId} ${labelId}-value`}
                      aria-pressed={listening}
                      data-testid={`keybind-record-${command.id}`}
                      className="min-w-32 justify-end"
                      onClick={() => record(listening ? null : command.id)}
                    >
                      <span id={`${labelId}-value`} className="flex items-center gap-1.5">
                        {listening ? (
                          firstStep ? (
                            <span aria-live="polite" className="flex items-center gap-1.5">
                              <ShortcutKeys chord={firstStep} />
                              then…
                            </span>
                          ) : (
                            <span aria-live="polite">{command.pointer ? "Hold Keys and Click…" : "Press Keys…"}</span>
                          )
                        ) : chords.length ? (
                          chords.map((chord, index) => (
                            <span key={chord} className="flex items-center gap-1.5">
                              {index > 0 ? (
                                <span className="text-xs text-muted-foreground">or</span>
                              ) : null}
                              <ShortcutKeys chord={chord} />
                            </span>
                          ))
                        ) : (
                          <span className="text-muted-foreground">Unassigned</span>
                        )}
                      </span>
                    </Button>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="pointer-coarse:size-[var(--touch-control)]"
                            aria-label={`Unassign ${command.label}`}
                            disabled={chords.length === 0}
                            data-testid={`keybind-clear-${command.id}`}
                            onClick={() => assign(command.id, [])}
                          />
                        }
                      >
                        <XIcon />
                      </TooltipTrigger>
                      <TooltipContent>Unassign</TooltipContent>
                    </Tooltip>
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Reset ${command.label}`}
                            disabled={!overridden}
                            // Keeps its room, so the shortcuts stay in line.
                            className="disabled:invisible pointer-coarse:size-[var(--touch-control)]"
                            data-testid={`keybind-reset-${command.id}`}
                            onClick={() => assign(command.id, null)}
                          />
                        }
                      >
                        <RotateCcwIcon />
                      </TooltipTrigger>
                      <TooltipContent>Reset to Default</TooltipContent>
                    </Tooltip>
                  </div>
                  {conflict ? (
                    <FieldDescription
                      className="flex items-center gap-1.5 text-destructive"
                      data-testid={`keybind-conflict-${command.id}`}
                    >
                      <TriangleAlertIcon className="size-3.5 shrink-0" aria-hidden="true" />
                      {conflict}
                    </FieldDescription>
                  ) : null}
                </Field>
              );
            },
          )}
        </SettingsSection>
      ))}
    </>
  );
}
