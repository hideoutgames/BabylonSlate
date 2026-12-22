import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  NumberField,
  POPUP_PICKER_ATTRIBUTE,
  popupMenuFrame,
  stopPlainKeyPropagation,
  usePopupOutsideDismiss,
} from "@haptic/editor-kit";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@haptic/ui/components/dialog";

export interface SnapValues {
  gridSize: number;
  snapTranslate: number;
  snapRotateDeg: number;
  snapScale: number;
}

interface NumberRow<K extends string> {
  key: K;
  label: string;
  testId: string;
  unit?: string;
}

const MIN_VALUE = 0.0001;

const GRID_ROWS: ReadonlyArray<NumberRow<keyof SnapValues>> = [
  { key: "gridSize", label: "Grid Size", testId: "number-prompt-input" },
  { key: "snapTranslate", label: "Grid Snap", testId: "grid-snap-input" },
  { key: "snapRotateDeg", label: "Rotation Snap", testId: "rotation-snap-input", unit: "deg" },
  { key: "snapScale", label: "Scale Snap", testId: "scale-snap-input" },
];

const CAMERA_SPEED_ROWS: ReadonlyArray<NumberRow<"flySpeed">> = [
  { key: "flySpeed", label: "Camera Speed", testId: "camera-speed-input" },
];

/**
 * Compact menu-style label/number rows with no buttons. Edits apply together
 * when the rows close (a press outside, Escape or the menu closing) and on
 * Enter; an invalid draft is never saved.
 */
function NumberSettingsRows<K extends string>({
  rows,
  value,
  onSubmit,
}: {
  rows: ReadonlyArray<NumberRow<K>>;
  value: Record<K, number>;
  onSubmit: (value: Record<K, number>) => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(value);
  const finishRefs = useRef<Partial<Record<K, (() => number | undefined) | null>>>({});

  /** Finishes every draft like Enter; undefined when any draft is invalid. */
  const finished = () => {
    const next = { ...draft };
    for (const { key } of rows) {
      const result = finishRefs.current[key]?.() ?? draft[key];
      if (!Number.isFinite(result) || result < MIN_VALUE) return undefined;
      next[key] = result;
    }
    return next;
  };
  const commitRef = useRef(() => {});
  commitRef.current = () => {
    const next = finished();
    if (next && rows.some(({ key }) => next[key] !== value[key])) onSubmit(next);
  };
  // Closing the popup or menu unmounts the rows; that is when edits apply.
  useEffect(() => () => commitRef.current(), []);

  return (
    <div
      className="grid grid-cols-[1fr_5.5rem] items-center gap-x-3 gap-y-1"
      // Typing in a field must not drive the surrounding menu's typeahead or arrows.
      onKeyDown={(event) => {
        if (event.key !== "Escape" && event.key !== "Tab") stopPlainKeyPropagation(event);
      }}
    >
      {rows.map((row) => (
        <label key={row.key} className="contents" htmlFor={`${id}-${row.key}`}>
          <span className="whitespace-nowrap text-xs text-foreground">{row.label}</span>
          <NumberField
            id={`${id}-${row.key}`}
            className="h-6 px-1.5 text-xs pointer-coarse:h-[calc(var(--touch-control)-4px)]"
            data-testid={row.testId}
            min={MIN_VALUE}
            unit={row.unit}
            value={draft[row.key]}
            onChange={(next) => setDraft((current) => ({ ...current, [row.key]: next }))}
            onEnter={() => commitRef.current()}
            finishRef={(finish) => {
              finishRefs.current[row.key] = finish;
            }}
          />
        </label>
      ))}
    </div>
  );
}

/** Grid Size, Grid Snap, Rotation Snap and Scale Snap rows; edits apply on Enter and on close. */
export function GridSettingsFields({
  value,
  onSubmit,
}: {
  value: SnapValues;
  onSubmit: (value: SnapValues) => void;
}) {
  return <NumberSettingsRows rows={GRID_ROWS} value={value} onSubmit={onSubmit} />;
}

/** The editor camera's fly speed as one row; an edit applies on Enter and on close. */
export function CameraSpeedFields({
  value,
  onSubmit,
}: {
  value: number;
  onSubmit: (value: number) => void;
}) {
  return (
    <NumberSettingsRows
      rows={CAMERA_SPEED_ROWS}
      value={{ flySpeed: value }}
      onSubmit={(next) => onSubmit(next.flySpeed)}
    />
  );
}

// Height is the clamp budget; the popup itself is as tall as its rows.
const POPUP_SIZE = { width: 220, height: 150 };

/**
 * A Viewport Settings panel (Grid Settings, Camera Speed) in a context popup
 * anchored under the control that opened it, like Add Node: no dimming, no
 * buttons, and a press outside closes it. The rows mount only while open, so
 * closing applies their edits.
 */
export function ViewportSettingsPopup({
  open,
  onOpenChange,
  anchor,
  title,
  description,
  children,
  "data-testid": testId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Top-left of the popup, usually just below the opening control. */
  anchor?: { x: number; y: number } | null;
  title: string;
  /** Screen-reader description of the rows. */
  description: string;
  children: ReactNode;
  "data-testid"?: string;
}) {
  // The outside-press hook and the Dialog can both report one dismissal.
  const closedRef = useRef(false);
  useEffect(() => {
    if (open) closedRef.current = false;
  }, [open]);
  const dismiss = () => {
    if (closedRef.current) return;
    closedRef.current = true;
    onOpenChange(false);
  };
  usePopupOutsideDismiss(open, dismiss);

  const placed = open ? popupMenuFrame(anchor, POPUP_SIZE) : undefined;
  const frame = placed ? { left: placed.left, top: placed.top, width: placed.width } : undefined;
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : dismiss())}>
      <DialogContent
        data-testid={testId}
        {...{ [POPUP_PICKER_ATTRIBUTE]: "" }}
        showCloseButton={false}
        overlayClassName="catalog-menu-overlay bg-transparent"
        className="catalog-menu-popup max-w-none translate-x-0 translate-y-0 rounded-lg sm:max-w-none"
        bodyClassName="flex flex-col gap-1.5 px-2.5 py-2"
        style={frame}
      >
        <DialogTitle className="text-[11px] font-medium text-muted-foreground">{title}</DialogTitle>
        <DialogDescription className="sr-only">{description}</DialogDescription>
        {open ? children : null}
      </DialogContent>
    </Dialog>
  );
}
