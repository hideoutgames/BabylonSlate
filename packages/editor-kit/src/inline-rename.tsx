import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { FieldError } from "@haptic/ui/components/field";
import { Input } from "@haptic/ui/components/input";
import { cn } from "@haptic/ui/lib/utils";
import { stopPlainKeyPropagation } from "./field-keys";
import { doubleTapWindowMs } from "./gesture-timing";
import { useDraftFlush } from "./text-draft";

/** How a rename ended; `save` is Save All (or a close) committing a name still being typed. */
export type InlineRenameEnd = "enter" | "escape" | "blur" | "save";

/** Closing menus and dialogs restore focus to their trigger just after the input mounts; such a blur without a user gesture is undone. */
const FOCUS_SETTLE_MS = 400;

/** Whether a modal dialog `element` is not part of is open, such as the closing one that opened it: a press is the dialog's. */
export function behindModalDialog(element: Element): boolean {
  return Array.from(document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="alertdialog"]')).some((dialog) => !dialog.contains(element));
}

export interface InlineRenameInputProps {
  value: string;
  /** `name` is the trimmed text, or null when cancelled, empty, or unchanged. */
  onDone: (name: string | null, reason: InlineRenameEnd) => void;
  /**
   * Why a name (trimmed; empty included) is refused, or null to accept it. A refused name is not
   * committed: the field stays open with its text and shows the reason until it is fixed or Escape cancels.
   */
  validate?: (name: string) => string | null;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

/**
 * Text input that opens focused with its text selected; Enter or click-away commits, Escape cancels. Save All
 * commits a changed name still being typed and ends the rename (`save`); a refused, empty or unchanged one stays open.
 * A press elsewhere ends it as a click away does, also one that moves no focus (a finger that draws a wire).
 */
export function InlineRenameInput({ value, onDone, validate, className, "aria-label": label, "data-testid": testId }: InlineRenameInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const finished = useRef(false);
  const mountedAt = useRef(0);
  const userMoved = useRef(false);
  const focusAndSelect = () => {
    const input = ref.current;
    if (!input || finished.current) return;
    input.focus({ preventScroll: true });
    input.select();
  };
  useLayoutEffect(() => {
    mountedAt.current = performance.now();
    focusAndSelect();
  }, []);
  useEffect(() => {
    const onPointerDown = (event: globalThis.PointerEvent) => {
      if (event.target !== ref.current) userMoved.current = true;
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);
  const finish = (commit: boolean, reason: InlineRenameEnd) => {
    if (finished.current) return;
    finished.current = true;
    const next = ref.current?.value.trim() ?? "";
    if (commit && next !== value && validate) {
      const refused = validate(next);
      if (refused) {
        finished.current = false;
        setError(refused);
        return;
      }
    }
    onDone(commit && next && next !== value ? next : null, reason);
  };
  useDraftFlush((cause) => {
    const next = ref.current?.value.trim() ?? "";
    if (finished.current) return false;
    if (!next || next === value) {
      // Not a press that belongs to what opened the field: the second of a double-click, or one on its closing dialog.
      const settled = performance.now() - mountedAt.current >= FOCUS_SETTLE_MS;
      if (cause === "press" && settled && ref.current && !behindModalDialog(ref.current)) finish(true, "blur");
      return false;
    }
    // A press elsewhere is the click away, whose focus stays with what was pressed.
    finish(true, cause === "press" ? "blur" : "save");
    return finished.current;
  });
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  const input = <Input
    ref={ref}
    defaultValue={value}
    aria-label={label}
    data-testid={testId}
    spellCheck={false}
    autoComplete="off"
    autoCorrect="off"
    enterKeyHint="done"
    className={cn("h-6 min-h-6 min-w-0 flex-1 rounded-sm px-1 py-0 text-[13px] md:text-[13px] pointer-coarse:h-[calc(var(--touch-control)-4px)]", className)}
    aria-invalid={error ? true : undefined}
    aria-describedby={error ? errorId : undefined}
    onChange={error ? () => setError(null) : undefined}
    onPointerDown={stop}
    onClick={stop}
    onDoubleClick={stop}
    onBlur={() => {
      if (!userMoved.current && performance.now() - mountedAt.current < FOCUS_SETTLE_MS) {
        setTimeout(focusAndSelect, 0);
        return;
      }
      finish(true, "blur");
    }}
    onKeyDown={(event: KeyboardEvent<HTMLInputElement>) => {
      // Plain keys stay out of the tree or canvas around the field; Ctrl/Cmd chords reach Save All.
      stopPlainKeyPropagation(event);
      if (event.nativeEvent.isComposing) return;
      if (event.key === "Tab") userMoved.current = true;
      if (event.key === "Enter") { event.preventDefault(); finish(true, "enter"); }
      else if (event.key === "Escape") { event.preventDefault(); finish(false, "escape"); }
    }}
  />;
  if (!validate) return input;
  // The reason floats under the field so the row keeps its height.
  return <div className="relative flex min-w-0 flex-1">
    {input}
    {error ? <FieldError id={errorId} className="absolute top-full left-0 z-10 mt-0.5 w-max max-w-64 rounded-sm border bg-popover px-1.5 py-0.5 text-xs shadow-sm">{error}</FieldError> : null}
  </div>;
}

/** Calls `onDoubleTap` for a second touch/pen tap within the double-tap window; mouse uses native dblclick. */
export function useDoubleTap(onDoubleTap: () => void) {
  const last = useRef(-Infinity);
  return (event: PointerEvent) => {
    if (event.pointerType === "mouse") return;
    const now = event.timeStamp;
    // Taps within the Double-Tap Time count as a double-tap rename gesture.
    if (now - last.current <= doubleTapWindowMs()) {
      last.current = -Infinity;
      onDoubleTap();
    } else last.current = now;
  };
}

export interface EditableNameProps {
  value: string;
  onRename: (name: string) => void;
  /** Refuses a name with a visible reason and keeps editing (`InlineRenameInput.validate`). */
  validate?: (name: string) => string | null;
  /** Controlled editing state; omit to let double-click / double-tap / F2 own it. */
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  disabled?: boolean;
  className?: string;
  "aria-label"?: string;
  "data-testid"?: string;
}

/** Plain text name that becomes an `InlineRenameInput` on double-click, double-tap, or F2. */
export function EditableName({ value, onRename, validate, editing: controlled, onEditingChange, disabled = false, className, "aria-label": label, "data-testid": testId }: EditableNameProps) {
  const [local, setLocal] = useState(false);
  const editing = !disabled && (controlled ?? local);
  const setEditing = (next: boolean) => {
    if (controlled === undefined) setLocal(next);
    onEditingChange?.(next);
  };
  const textRef = useRef<HTMLSpanElement>(null);
  const onTap = useDoubleTap(() => { if (!disabled) setEditing(true); });
  if (editing) {
    return <InlineRenameInput value={value} aria-label={label} data-testid={testId} className={className} validate={validate} onDone={(name, reason) => {
      if (name !== null) onRename(name);
      setEditing(false);
      if (reason !== "blur") requestAnimationFrame(() => textRef.current?.focus({ preventScroll: true }));
    }} />;
  }
  return <><span
    ref={textRef}
    tabIndex={disabled ? undefined : 0}
    title={disabled ? value : `${value || "Unnamed"} (double-click to rename)`}
    aria-label={label ? `${label}: ${value}` : undefined}
    data-testid={testId}
    data-editable-name=""
    className={cn("min-w-0 cursor-default truncate rounded-sm px-1 text-[13px] leading-6 outline-none select-none focus-visible:bg-background/60 focus-visible:ring-1 focus-visible:ring-ring/60", !value && "text-muted-foreground", className)}
    onDoubleClick={(event) => { if (disabled) return; event.stopPropagation(); setEditing(true); }}
    onPointerUp={onTap}
    onKeyDown={(event) => {
      if (disabled || event.nativeEvent.isComposing) return;
      if (event.key === "F2" || event.key === "Enter") { event.preventDefault(); event.stopPropagation(); setEditing(true); }
    }}
  >{value || "Unnamed"}</span><span className="min-w-0 flex-1" aria-hidden /></>;
}
