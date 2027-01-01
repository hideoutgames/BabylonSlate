import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { watchPointerRelease } from "@haptic/core/pointer-release";
import {
  chordFromEvent,
  chordHasCommandModifier,
  chordStartsWith,
  isApplePlatform,
  keepsNativeEditing,
  useEditorReadOnly,
  type KeyChord,
} from "@haptic/editor-kit";
import { forgetLastUsedGraph, GraphKeybindsContext, type GraphKeybinds } from "@haptic/graph-ui";
import {
  editorCommand,
  KEY_SEQUENCE_TIMEOUT_MS,
  resolveKeybinds,
  type EditorCommandDefinition,
  type EditorCommandId,
  type ResolvedKeybinds,
} from "../lib/editor-keybinds";
import { modalPopupOpen } from "../lib/modal-popup";
import { useAppSettings } from "./app-settings-context";

interface Registration {
  run: () => void;
  enabled?: () => boolean;
  /** Runs while a modal is open: the modal is this command's own surface, or the command keeps the press for later. */
  allowInModal?: boolean;
}

interface KeybindContextValue {
  bindings: ResolvedKeybinds;
  register: (commandId: EditorCommandId, registration: RefObject<Registration>) => () => void;
}

const EMPTY_BINDINGS = resolveKeybinds();

const KeybindContext = createContext<KeybindContextValue | null>(null);

/**
 * Menus, pickers, and selects keep their own arrow/letter navigation. Their
 * navigation never uses Ctrl/Cmd, so command-modifier chords (Save All,
 * Engine Settings, Search Project) still run from them.
 */
function blockedTarget(target: EventTarget | null, chord: KeyChord): boolean {
  return (
    !chordHasCommandModifier(chord) &&
    target instanceof Element &&
    target.closest('select, [role="menu"], [role="listbox"], [role="combobox"]') !== null
  );
}

/**
 * Controls that a plain Space or Enter activates (buttons, links, checkboxes,
 * switches, tabs): those keys stay theirs, so a shortcut bound to them never
 * steals a focused control's activation.
 */
const ACTIVATES_ON_KEY =
  'button, a[href], input, summary, [role="button"], [role="link"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="menuitem"], [role="option"], [role="slider"], [role="spinbutton"], [role="treeitem"]';

function activatedByKey(target: EventTarget | null, chord: KeyChord): boolean {
  return (chord === "Space" || chord === "Enter") && target instanceof Element && target.closest(ACTIVATES_ON_KEY) !== null;
}

export function KeybindProvider({
  children,
  suspended = false,
}: {
  children: ReactNode;
  /** Play sessions own the keyboard. */
  suspended?: boolean;
}) {
  const { settings } = useAppSettings();
  const bindings = useMemo(
    () => resolveKeybinds(settings.keybinds),
    [settings.keybinds],
  );
  const registry = useRef(new Map<EditorCommandId, RefObject<Registration>[]>());
  const state = useRef({ bindings, suspended });
  state.current = { bindings, suspended };
  // Play covers the graph it was started from, which stays mounted and listens for its own keys.
  useEffect(() => {
    if (suspended) forgetLastUsedGraph();
  }, [suspended]);

  useEffect(() => {
    const apple = isApplePlatform();
    /** The fingers and buttons down now, each with what stops watching for its release, also one the page never hears. */
    const pointers = new Map<number, () => void>();
    // Earlier steps of a multi-step shortcut waiting for the next one.
    let pending: KeyChord | null = null;
    let pendingTimer: ReturnType<typeof setTimeout> | undefined;
    const clearPending = () => {
      pending = null;
      clearTimeout(pendingTimer);
    };
    const releasePointer = (pointerId: number) => {
      pointers.get(pointerId)?.();
      pointers.delete(pointerId);
    };
    const onPointerDown = (event: PointerEvent) => {
      releasePointer(event.pointerId);
      pointers.set(event.pointerId, watchPointerRelease(event, () => releasePointer(event.pointerId)));
    };
    /** The newest registration that may run now, if any. */
    const runnable = (commandId: EditorCommandId) => {
      const modal = modalPopupOpen();
      const handlers = registry.current.get(commandId) ?? [];
      for (let index = handlers.length - 1; index >= 0; index -= 1) {
        const registration = handlers[index]!.current;
        if (modal && !registration.allowInModal) continue;
        if (registration.enabled && !registration.enabled()) continue;
        return registration;
      }
      return undefined;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      const pressed = chordFromEvent(event, apple);
      if (!pressed) return;
      // A held step neither advances nor abandons its shortcut.
      if (pending && event.repeat) {
        event.preventDefault();
        return;
      }
      const prefix = pending;
      clearPending();
      // A step that continues no shortcut is handled as a fresh press.
      const candidates = prefix ? [`${prefix} ${pressed}`, pressed] : [pressed];
      const typing = keepsNativeEditing(event.target);
      // Nothing to save, to undo or to select, a modal, or Play must not fall through to the browser. Its own Undo, Redo
      // and Select All stay with the text field being typed in; anywhere else they would act on fields without focus.
      for (const [commandId, chords] of state.current.bindings) {
        if (!candidates.some((chord) => chords.includes(chord))) continue;
        const command = editorCommand(commandId);
        if (command?.blocksBrowserDefault || (command?.blocksBrowserEditing && !typing)) event.preventDefault();
      }
      if (state.current.suspended) return;
      // A three-finger viewport pan must not fire keyboard history.
      if (pointers.size >= 3) return;
      const allowed = (command: EditorCommandDefinition, chord: KeyChord) => {
        if (event.repeat && !command.repeat) return false;
        if (typing) return Boolean(command.allowInTextInput) && chordHasCommandModifier(chord);
        return !blockedTarget(event.target, chord) && !activatedByKey(event.target, chord);
      };
      for (const chord of candidates) {
        for (const [commandId, chords] of state.current.bindings) {
          const command = editorCommand(commandId);
          if (!command || !chords.some((bound) => chordStartsWith(bound, chord) && allowed(command, bound))) continue;
          if (!runnable(commandId)) continue;
          event.preventDefault();
          pending = chord;
          pendingTimer = setTimeout(clearPending, KEY_SEQUENCE_TIMEOUT_MS);
          return;
        }
        for (const [commandId, chords] of state.current.bindings) {
          if (!chords.includes(chord)) continue;
          const command = editorCommand(commandId);
          if (!command || !allowed(command, chord)) continue;
          const registration = runnable(commandId);
          if (!registration) continue;
          event.preventDefault();
          registration.run();
          return;
        }
      }
    };
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", clearPending);
    return () => {
      clearPending();
      window.removeEventListener("pointerdown", onPointerDown);
      for (const pointerId of [...pointers.keys()]) releasePointer(pointerId);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", clearPending);
    };
  }, []);

  const register = useCallback<KeybindContextValue["register"]>(
    (commandId, registration) => {
      const list = registry.current.get(commandId) ?? [];
      registry.current.set(commandId, [...list, registration]);
      return () => {
        const current = registry.current.get(commandId) ?? [];
        registry.current.set(
          commandId,
          current.filter((entry) => entry !== registration),
        );
      };
    },
    [],
  );
  const value = useMemo(() => ({ bindings, register }), [bindings, register]);
  // Graph canvases own their node-menu keys, so Copy, Paste, Duplicate and Delete
  // read the same bindings the Outliner and Content Browser register. The
  // breakpoint keys are the canvas's own, so they work while a Simulation runs.
  const graphKeybinds = useMemo(
    (): GraphKeybinds => ({
      copy: bindings.get("edit.copy") ?? [],
      paste: bindings.get("edit.paste") ?? [],
      duplicate: bindings.get("edit.duplicate") ?? [],
      delete: bindings.get("edit.delete") ?? [],
      selectAll: bindings.get("edit.selectAll") ?? [],
      breakLinks: bindings.get("graph.breakLinks") ?? [],
      connectTo: bindings.get("graph.connectTo") ?? [],
      refreshNodes: bindings.get("graph.refreshNode") ?? [],
      toggleCutLinks: bindings.get("graph.cutLinks") ?? [],
      toggleBreakpoint: bindings.get("graph.toggleBreakpoint") ?? [],
      toggleBreakpointEnabled: bindings.get("graph.toggleBreakpointEnabled") ?? [],
      editBreakpoint: bindings.get("graph.editBreakpoint") ?? [],
      format: bindings.get("graph.format") ?? [],
      resetZoom: bindings.get("graph.resetZoom") ?? [],
    }),
    [bindings],
  );

  return (
    <KeybindContext.Provider value={value}>
      <GraphKeybindsContext.Provider value={graphKeybinds}>
        {children}
      </GraphKeybindsContext.Provider>
    </KeybindContext.Provider>
  );
}

/** The primary chord shown in tooltips and menus, if the command is bound. */
export function useKeybindChord(
  commandId: EditorCommandId | undefined,
): KeyChord | undefined {
  const bindings = useContext(KeybindContext)?.bindings ?? EMPTY_BINDINGS;
  return commandId ? bindings.get(commandId)?.[0] : undefined;
}

export function useKeybindings(): ResolvedKeybinds {
  return useContext(KeybindContext)?.bindings ?? EMPTY_BINDINGS;
}

function visible(element: Element | null | undefined): boolean {
  if (!element?.isConnected) return false;
  const check = (element as Element & { checkVisibility?: () => boolean }).checkVisibility;
  return check ? check.call(element) : true;
}

/**
 * Run `run` when the command's chord is pressed. The newest enabled
 * registration wins; `scopeRef` limits a handler to a visible surface so
 * hidden documents do not react, and `focusWithinRef` additionally requires
 * keyboard focus inside that surface (used by selection-destructive edits).
 * An open modal suspends every command unless its registration sets
 * `allowInModal` (a toggle that closes its own modal, or Save All kept until a
 * loading dialog closes). One that `edits` the document does not run where the
 * editor is read-only (`useEditorReadOnly`), as its button is off there.
 */
export function useKeybindCommand(
  commandId: EditorCommandId | undefined,
  run: () => void,
  options: {
    enabled?: boolean | (() => boolean);
    scopeRef?: RefObject<Element | null>;
    focusWithinRef?: RefObject<Element | null>;
    allowInModal?: boolean;
    edits?: boolean;
  } = {},
): void {
  const readOnly = useEditorReadOnly();
  const context = useContext(KeybindContext);
  const { enabled = true, scopeRef, focusWithinRef, allowInModal, edits = false } = options;
  const registration = useRef<Registration>({ run });
  registration.current = {
    run,
    allowInModal,
    enabled: () =>
      !(edits && readOnly) &&
      (typeof enabled === "function" ? enabled() : enabled) &&
      (!scopeRef || visible(scopeRef.current)) &&
      (!focusWithinRef ||
        (visible(focusWithinRef.current) &&
          focusWithinRef.current!.contains(document.activeElement))),
  };
  const register = context?.register;
  useEffect(
    () => (commandId ? register?.(commandId, registration) : undefined),
    [register, commandId],
  );
}
