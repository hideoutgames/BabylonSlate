import {
  type CSSProperties,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import { ClipboardPasteIcon, CopyIcon, Link2Icon, Link2OffIcon } from "lucide-react";
import { endFieldEdit, escapeIsDialogs } from "./keyboard-focus";
import { EditorReadOnlyContext, useEditorReadOnly } from "./editor-read-only";
import type { CollisionResponse, CustomEasingCurveRef, PaletteColorValue, Tag, TagContainer } from "@haptic/core";
import { TagPicker } from "./tag-picker";
import { PaletteColorField } from "./palette-color-field";
import { Button } from "@haptic/ui/components/button";
import { Checkbox } from "@haptic/ui/components/checkbox";
import { Toggle } from "@haptic/ui/components/toggle";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@haptic/ui/components/tooltip";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@haptic/ui/components/field";
import { SelectAllInput } from "./select-all-input";
import { useDraftFlush } from "./text-draft";
import { SelectableText } from "./selectable-text";
import { Textarea } from "@haptic/ui/components/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haptic/ui/components/select";
import { Slider } from "@haptic/ui/components/slider";
import { cn } from "@haptic/ui/lib/utils";
import { NumericDragField } from "./numeric-drag-field";
import { isInlineNumberUnit } from "./number-units";
import { humanizePropertyLabel } from "./humanize-property-label";
import { ColorField } from "./color-field";
import type { ColorValue } from "./color-hex";
import { FlagsField } from "./flags-field";
import { CollisionResponsesField, type CollisionResponsesValue } from "./collision-responses-field";
import { PickerIdentity, unresolvedPickerLabel } from "./picker-identity";
import { type TypeVisualQuery } from "./type-visuals";
import { AssetPickerControl } from "./asset-picker-control";
import { CurveField, type CurveKey } from "./curve-field";
import { RangeField } from "./range-field";
import { CurveValueField } from "./curve-value-field";
import type { CurveEditorKind, CurveEditorValue } from "./curve-editor-model";
import type { RangeFieldKind, RangeFieldValue } from "./range-values";
import { GradientField, type GradientStop } from "./gradient-field";
import { AlignmentControl, AnchorGridControl, type AlignmentAxis, type AlignmentOption, type AnchorGridOption } from "./alignment-control";
import { MarginField } from "./margin-field";
import type { MarginValue } from "./margin-values";
import { editVectorAxis } from "./linked-axes";
import { ContextMenuOverlay } from "./context-menu-overlay";
import {
  DocumentationOwnerContext,
  documentationMenuItems,
  useDocumentation,
  useDocumentationGesture,
  type DocumentationTarget,
} from "./documentation";
import { claimContextMenuEvent, useContextMenu, type ContextMenuItem } from "./use-context-menu";
import { canCopyPropertyRow, canPastePropertyRow, copyPropertyRow, pastePropertyRow } from "./property-clipboard";
import { LabelHint } from "./label-hint";
import { ResetButton } from "./reset-button";
import { MIXED_VALUES_LABEL } from "./numeric-expression";
import "./styles/property-grid.css";

export type Vector3Value =
  [number, number, number] | [number, number, number, number];

export type RangeValue = [number, number];
export type Color4Value = [number, number, number, number];

interface PropertyRowBase {
  id: string;
  label: string;
  /** Show `label` exactly as given (a name another page writes in full, `Screen-Space Shadows`), not humanized. */
  verbatimLabel?: boolean;
  disabled?: boolean;
  /** Selection values differ; reset remains available even if the primary is at default. */
  mixed?: boolean;
  /**
   * The row follows a value set elsewhere, its `defaultValue` (a Class's, a parent Material's, the project's), until it
   * overrides it. While it follows, its field is slightly greyed; overridden, it has its full colour and Reset. No text
   * says so.
   */
  inherits?: boolean;
  /**
   * Whether an `inherits` row overrides, where the host stores an override even when it equals what it overrides (a
   * Scene's settings). Without it, a value that differs from `defaultValue` does.
   */
  overridden?: boolean;
  /**
   * Reset's action where writing `defaultValue` would keep the override (see `overridden`). Such a row offers Reset
   * while `disabled` too: an override without effect now can still be dropped.
   */
  onReset?: () => void;
  /**
   * An explanation the label shows as a tooltip (`LabelHint`), never as visible text. Only for
   * what the label and control cannot say; most rows need none.
   */
  description?: string;
  /**
   * Visible text under the control for live state the user must see without asking: a missing
   * requirement, why the control is disabled or what it currently resolves to. Never an explanation.
   */
  status?: string;
  /** A visible error under the control, such as a rejected name. */
  error?: string;
  /** Overrides the Field `data-testid` (`property-row-${id}` by default). */
  testId?: string;
  /**
   * The value's unit, e.g. "s", "ms", "px", "%", "deg". Number, vector and
   * slider fields show a short unit after the value (`45°`); longer phrases
   * and other rows show it after the label. Never humanized.
   */
  unit?: string;
  /**
   * Compact control on the label line before Reset (e.g. ValueModeField).
   * Vertical orientation only; no horizontal caller passes one.
   */
  labelAccessory?: ReactNode;
}

export type PropertyRow =
  | (PropertyRowBase & {
      kind: "tag";
      value: Tag;
      defaultValue?: Tag;
      onChange: (value: Tag) => void;
    })
  | (PropertyRowBase & {
      kind: "tag-container";
      value: TagContainer;
      defaultValue?: TagContainer;
      onChange: (value: TagContainer) => void;
    })
  | (PropertyRowBase & {
      /** A swatch of a project color palette (`PaletteColorField`), by reference. */
      kind: "palette-color";
      value: PaletteColorValue;
      defaultValue?: PaletteColorValue;
      onChange: (value: PaletteColorValue) => void;
    })
  | (PropertyRowBase & {
      kind: "number";
      value: number;
      /**
       * Whether the row has no value and nothing stands in for one: its field is blank (`value` is what is read
       * meanwhile). Set, true or false, only on a row that can be blank; its `onReset` blanks it.
       */
      empty?: boolean;
      defaultValue?: number;
      min?: number;
      max?: number;
      validate?: (value: number) => string | undefined;
      sensitivity?: number;
      precision?: number;
      /** One `onChange` when a typed edit or scrub ends, for a value whose change the next one cannot take back (`NumericDragField`). */
      commitOnEnd?: boolean;
      onChange: (value: number) => void;
      /** The end of a typed edit or a scrub (`source`); never Escape. A scrub that moved nothing ends too. */
      onCommit?: (value: number, source?: "drag" | "typed") => void;
      /**
       * A multi-selection's own values, `value`'s first. While `mixed`, typing
       * and scrubbing change each from its own value (`Mixed Values+4`) and
       * report them here instead of `onChange` / `onCommit`.
       */
      itemValues?: number[];
      onItemValuesChange?: (values: number[]) => void;
      onItemValuesCommit?: (values: number[]) => void;
      /** Which items are blank (`empty`), and putting each back as a cancelled edit began: `empty` ones blank again. */
      emptyItems?: boolean[];
      onItemValuesRestore?: (values: number[], empty: readonly boolean[]) => void;
    })
  | (PropertyRowBase & {
      kind: "vector3";
      value: Vector3Value;
      /** As a number row's, for every axis. */
      empty?: boolean;
      defaultValue?: Vector3Value;
      /** Axis labels; 2D mode hides the Z axis by passing two entries. */
      axes?: string[];
      mixedAxes?: boolean[];
      /** Axes shown but not editable (something else sets them); `status` says why. */
      disabledAxes?: boolean[];
      sensitivity?: number;
      /** As a number row's: one `onChange` when an axis's typed edit or scrub ends. */
      commitOnEnd?: boolean;
      onChange: (value: Vector3Value) => void;
      /** Optional per-axis edit; `onChange` still handles whole-row reset. */
      onAxisChange?: (axis: number, value: number) => void;
      /** As a number row's: the end of one axis's typed edit or scrub. */
      onCommit?: (value: Vector3Value, source?: "drag" | "typed") => void;
      /**
       * While linked, an axis edit scales the other shown axes by the same
       * factor, measured from the values where the edit began. Vertical grids
       * only; `onLinkedChange` adds the link toggle after the label.
       */
      linked?: boolean;
      onLinkedChange?: (linked: boolean) => void;
      /**
       * A multi-selection's per-item values in `axes` order, `value`'s item
       * first. With any item linked, an edit sets the axis on every item, scales
       * each linked item by its own factor and reports them here, not `onChange`.
       */
      itemValues?: Vector3Value[];
      /** Per-item link state; `linked` (pressed only when all are) otherwise. */
      itemLinked?: boolean[];
      onItemValuesChange?: (values: Vector3Value[]) => void;
      /** As a number row's. */
      emptyItems?: boolean[];
      onItemValuesRestore?: (values: Vector3Value[], empty: readonly boolean[]) => void;
      /** The end of a per-item edit (a mixed axis, or linked items). */
      onItemValuesCommit?: (values: Vector3Value[]) => void;
    })
  | (PropertyRowBase & {
      kind: "boolean";
      value: boolean;
      defaultValue?: boolean;
      onChange: (value: boolean) => void;
    })
  | (PropertyRowBase & {
      /** A read-only fact shown as selectable text rather than a field (a key count, a time range). */
      kind: "info";
      value: string;
      /** Facts have no default to reset to. */
      defaultValue?: never;
    })
  | (PropertyRowBase & {
      kind: "text";
      /** Keep text focusable and selectable for native copy without allowing edits. */
      readOnly?: boolean;
      /** A three-line text area: Enter adds a line, leaving the field commits, Escape restores. */
      multiline?: boolean;
      /** Never blank, such as an actor's name: a field left blank takes back the text it had, as an inline rename does. */
      required?: boolean;
      /** One `onChange` when the edit ends, as a number row's, for a value the host may refuse. */
      commitOnEnd?: boolean;
      value: string;
      defaultValue?: string;
      onChange: (value: string) => void;
      onCommit?: (value: string) => void;
    })
  | (PropertyRowBase & {
      kind: "enum";
      value: string;
      defaultValue?: string;
      options: Array<{ value: string; label: string; disabled?: boolean }>;
      /** Show option labels exactly as given (names such as bones), not humanized. */
      verbatim?: boolean;
      /** The asset an Open Asset control beside the list opens: the picked Class's, for a row choosing a Class. */
      openGuid?: string | null;
      onChange: (value: string) => void;
    })
  | (PropertyRowBase & {
      /** Icon toggles for an alignment along one axis (`AlignmentControl`). */
      kind: "alignment";
      axis: AlignmentAxis;
      /** `text` aligns lines of text; `layout` (default) places an element. */
      variant?: "layout" | "text";
      options: readonly AlignmentOption[];
      /** `null` is unset: it follows `inheritedValue`, shown dimmed. */
      value: string | null;
      inheritedValue?: string;
      defaultValue?: string | null;
      /** A picked option; Reset and Paste may send `null` to unset it. */
      onChange: (value: string | null) => void;
    })
  | (PropertyRowBase & {
      /** A nine-point anchor or pivot as a 3 × 3 grid, or Canvas anchor presets as a 4 × 4 (`AnchorGridControl`). */
      kind: "anchor-grid";
      /** The cells, row by row from the top-left. */
      options: readonly AnchorGridOption[];
      /** 4 for the sixteen Canvas anchor presets; 3 (nine points) by default. */
      columns?: 3 | 4;
      value: string;
      defaultValue?: string;
      onChange: (value: string) => void;
    })
  | (PropertyRowBase & {
      /** Four sides in one field (`MarginField`), Left, Top, Right, Bottom. */
      kind: "margin";
      value: MarginValue;
      defaultValue?: MarginValue;
      /** Per side: a multi-selection's values differ there. */
      mixedSides?: boolean[];
      min?: number;
      max?: number;
      sensitivity?: number;
      precision?: number;
      onChange: (value: MarginValue) => void;
      onCommit?: (value: MarginValue) => void;
      /** A multi-selection's own values, `value`'s first: a side edit sets that side on each and keeps its others. */
      itemValues?: MarginValue[];
      onItemValuesChange?: (values: MarginValue[]) => void;
      onItemValuesCommit?: (values: MarginValue[]) => void;
    })
  | (PropertyRowBase & {
      kind: "color";
      value: ColorValue | null;
      defaultValue?: ColorValue | null;
      onChange: (value: ColorValue) => void;
    })
  | (PropertyRowBase & {
      kind: "slider";
      value: number;
      defaultValue?: number;
      min: number;
      /** The track's end, and the field's limit unless `fieldMax` is set. */
      max: number;
      /** A limit above `max` for typed and scrubbed values; past `max` the thumb rests at the track's end. */
      fieldMax?: number;
      step?: number;
      onChange: (value: number) => void;
      onCommit?: (value: number) => void;
      /** As on number rows: a mixed multi-selection's own values. */
      itemValues?: number[];
      onItemValuesChange?: (values: number[]) => void;
      onItemValuesCommit?: (values: number[]) => void;
    })
  | (PropertyRowBase & {
      kind: "flags";
      value: number;
      defaultValue?: number;
      bitCount?: number;
      labels?: readonly string[];
      onChange: (value: number) => void;
      /** A multi-selection's edit: sets and clears only these bits on each item. */
      onBitsChange?: (set: number, clear: number) => void;
    })
  | (PropertyRowBase & {
      /** Ignore / Overlap / Block per collision layer; full width. */
      kind: "collision-responses";
      value: CollisionResponsesValue;
      defaultValue?: CollisionResponsesValue;
      labels: readonly string[];
      onChange: (value: CollisionResponsesValue) => void;
      /** A multi-selection's edit: sets only `layers` (by index) on each item. */
      onLayersChange?: (layers: readonly number[], response: CollisionResponse) => void;
      /** Layers whose response differs between a multi-selection's items. */
      mixedLayers?: readonly boolean[];
    })
  | (PropertyRowBase & {
      kind: "asset";
      value: string | null;
      defaultValue?: string | null;
      placeholder?: string;
      /** Human name shown on the picker button; `value` stays the guid. */
      displayLabel?: string;
      /** Secondary type line on the picker button (Texture, Class, …). */
      displayType?: string;
      /** The picker button's tooltip: what its name does not say, such as a Class's id. */
      displayTooltip?: string;
      /** Type glyph on the picker button when a value is selected. */
      visual?: TypeVisualQuery;
      /** Asset types the row accepts, so Paste can offer a copied asset; without it only the current type pastes. */
      assetTypes?: readonly string[];
      /** Whether the row takes this asset of an accepted type (a Material of the slot's domain); Paste refuses the rest. */
      acceptsAsset?: (guid: string) => boolean;
      /** The asset the Open Asset control opens when `value` is no asset guid (a Class row's Class id); `value` otherwise. */
      openGuid?: string | null;
      onPick: () => void;
      onChange: (value: string | null) => void;
    })
  | (PropertyRowBase & {
      kind: "range";
      /** `[min, max]`; editing one past the other moves both. */
      value: RangeValue;
      defaultValue?: RangeValue;
      min?: number;
      max?: number;
      sensitivity?: number;
      onChange: (value: RangeValue) => void;
      onCommit?: (value: RangeValue) => void;
      /** A multi-selection's own ranges, `value`'s first: while `mixed`, an edit changes that end of each. */
      itemValues?: RangeValue[];
      onItemValuesChange?: (values: RangeValue[]) => void;
      onItemValuesCommit?: (values: RangeValue[]) => void;
    })
  | (PropertyRowBase & {
      /** A built-in range Structure value (`{ Min, Max }`); vector and rotator kinds expand per axis. */
      kind: "value-range";
      rangeKind: RangeFieldKind;
      value: RangeFieldValue;
      defaultValue?: RangeFieldValue;
      onChange: (value: RangeFieldValue) => void;
      onCommit?: (value: RangeFieldValue) => void;
      /** As on a `range` row. */
      itemValues?: RangeFieldValue[];
      onItemValuesChange?: (values: RangeFieldValue[]) => void;
      onItemValuesCommit?: (values: RangeFieldValue[]) => void;
    })
  | (PropertyRowBase & {
      /** A built-in curve Structure value (`{ Keys, Before, After }`); expands to the curve editor. */
      kind: "value-curve";
      curveKind: CurveEditorKind;
      value: CurveEditorValue;
      defaultValue?: CurveEditorValue;
      /** The project's custom easing curves, offered as key interpolations. */
      customEasingCurves?: readonly CustomEasingCurveRef[];
      onChange: (value: CurveEditorValue) => void;
    })
  | (PropertyRowBase & {
      kind: "curve";
      value: CurveKey[];
      defaultValue?: CurveKey[];
      valueMin?: number;
      valueMax?: number;
      axisLabels?: { start: string; end: string };
      minKeys?: number;
      maxKeys?: number;
      defaultExpanded?: boolean;
      onChange: (value: CurveKey[]) => void;
    })
  | (PropertyRowBase & {
      kind: "gradient";
      value: GradientStop[];
      defaultValue?: GradientStop[];
      minStops?: number;
      maxStops?: number;
      defaultExpanded?: boolean;
      onChange: (value: GradientStop[]) => void;
    })
  | (PropertyRowBase & {
      kind: "color4";
      /** RGBA, each 0–1; color and alpha edits emit one value. */
      value: Color4Value;
      defaultValue?: Color4Value;
      onChange: (value: Color4Value) => void;
      /** A multi-selection's own values, `value`'s first: while `mixed`, an alpha edit keeps each one's color. */
      itemValues?: Color4Value[];
      onItemValuesChange?: (values: Color4Value[]) => void;
    })
  | (PropertyRowBase & {
      /** A host-rendered control (an extension's property editor). Never copied or pasted. */
      kind: "custom";
      value: unknown;
      defaultValue?: unknown;
      /** The control takes the row's whole width, under the label, as a vector does: a list. */
      fullWidth?: boolean;
      /** Reset only; the rendered control writes its own changes. */
      onChange?: (value: unknown) => void;
      render: (control: { id: string; name: string; disabled: boolean }) => ReactNode;
    });

export interface PropertyGridProps {
  rows: PropertyRow[];
  /** Section heading rendered above the rows. */
  title?: string;
  /** Vertical stacks the label above the control (Details). Horizontal is name left, value right. */
  orientation?: "vertical" | "horizontal";
  /** Live inspection: disable edits without dimming the displayed values. */
  readOnly?: boolean;
  /** Screen-reader-only Field labels so the control can fill a list row. */
  hideLabels?: boolean;
  /** Nested list rows: no Field padding or divider. */
  density?: "default" | "compact";
  "data-testid"?: string;
}

function hasDefault(row: PropertyRow): boolean {
  return "defaultValue" in row && row.defaultValue !== undefined;
}

function propertyValuesEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left === "number" && typeof right === "number") {
    // Match JSON.stringify equality: -0 === 0 and non-finite numbers serialize as null.
    return left === right || (!Number.isFinite(left) && !Number.isFinite(right));
  }
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left)) {
    if (!Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++) {
      if (!propertyValuesEqual(left[index], right[index])) return false;
    }
    return true;
  }
  if (Array.isArray(right)) return false;
  const a = left as Record<string, unknown>;
  const b = right as Record<string, unknown>;
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  let aCount = 0;
  for (let index = 0; index < aKeys.length; index++) {
    const key = aKeys[index]!;
    const aVal = a[key];
    if (aVal === undefined) continue;
    aCount += 1;
    const bVal = b[key];
    if (bVal === undefined || !propertyValuesEqual(aVal, bVal)) return false;
  }
  let bCount = 0;
  for (let index = 0; index < bKeys.length; index++) {
    if (b[bKeys[index]!] !== undefined) bCount += 1;
  }
  return aCount === bCount;
}

function isAtDefault(row: PropertyRow): boolean {
  if (row.mixed) return false;
  if (!hasDefault(row)) return true;
  const defaultValue = (row as { defaultValue: unknown }).defaultValue;
  return propertyValuesEqual(row.value, defaultValue);
}

/** The label as the row shows it. */
const rowName = (row: PropertyRow) => row.verbatimLabel ? row.label : humanizePropertyLabel(row.label);

/** A numeric row's short unit, which its fields show after the value instead of the label. */
function inlineUnit(row: PropertyRow): string | undefined {
  const numeric = row.kind === "number" || row.kind === "vector3" || row.kind === "slider" || row.kind === "margin";
  return numeric && isInlineNumberUnit(row.unit) ? row.unit : undefined;
}

/**
 * The unit a row's label names after it (`Padding (px)`): a long one its field cannot show, and a four-sided (margin)
 * row's, whose combined field has no room for it beside four values (its side fields still show it).
 */
function labelUnit(row: PropertyRow): string | undefined {
  return row.unit && (!inlineUnit(row) || row.kind === "margin") ? row.unit : undefined;
}

/** Whether a row shows a value of its own: one that differs from its default, or that its host stores as an override. */
export function hasOwnValue(row: PropertyRow): boolean {
  return row.overridden ?? !isAtDefault(row);
}

/** Whether a row can have a Reset: not without a default, nor while disabled unless it holds an override to drop (`onReset`). */
export function offersReset(row: PropertyRow): boolean {
  if (row.disabled) return row.overridden === true && row.onReset !== undefined;
  return hasDefault(row) || row.onReset !== undefined;
}

/** What the row's Reset does: back to its default, or no override any more. */
export function resetRow(row: PropertyRow): void {
  if (row.onReset) return row.onReset();
  if (!hasDefault(row)) return;
  switch (row.kind) {
    case "number":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "vector3":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "tag":
      row.onChange(row.defaultValue!);
      break;
    case "tag-container":
      row.onChange(row.defaultValue!);
      break;
    case "palette-color":
      row.onChange(row.defaultValue!);
      break;
    case "boolean":
      row.onChange(row.defaultValue!);
      break;
    case "text":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "enum":
      row.onChange(row.defaultValue!);
      break;
    case "alignment":
      row.onChange(row.defaultValue ?? null);
      break;
    case "anchor-grid":
      row.onChange(row.defaultValue!);
      break;
    case "margin":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "color":
      row.onChange(row.defaultValue!);
      break;
    case "slider":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "flags":
      row.onChange(row.defaultValue!);
      break;
    case "asset":
      row.onChange(row.defaultValue ?? null);
      break;
    case "range":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "value-range":
      row.onChange(row.defaultValue!);
      row.onCommit?.(row.defaultValue!);
      break;
    case "value-curve":
      row.onChange(row.defaultValue!);
      break;
    case "curve":
      row.onChange(row.defaultValue!);
      break;
    case "gradient":
      row.onChange(row.defaultValue!);
      break;
    case "color4":
      row.onChange(row.defaultValue!);
      break;
    case "custom":
      row.onChange?.(structuredClone(row.defaultValue));
      break;
  }
}

/** Labels point only at a single real control; compound rows name their parts. */
function rowHasLabelTarget(row: PropertyRow): boolean {
  switch (row.kind) {
    case "info":
    case "vector3":
    case "alignment":
    case "anchor-grid":
    case "flags":
    case "collision-responses":
    case "range":
    case "value-range":
    case "value-curve":
    case "curve":
    case "gradient":
      return false;
    default:
      return true;
  }
}

/**
 * A number row's field. An edit of a row that follows and comes back to where it began, as Escape and a scrub the
 * platform takes do, leaves it following instead of holding the followed value as its own.
 */
function NumberRowControl({ row, controlId }: { row: Extract<PropertyRow, { kind: "number" }>; controlId: string }) {
  const followedRef = useRef<number | null>(null);
  return (
    <NumericDragField
      id={controlId}
      value={row.value}
      mixed={row.mixed}
      empty={row.empty}
      onEmpty={row.empty === undefined ? undefined : row.onReset}
      itemValues={row.itemValues}
      onItemsChange={row.onItemValuesChange}
      onItemsEnd={row.onItemValuesCommit}
      emptyItems={row.emptyItems}
      onItemsRestore={row.onItemValuesRestore}
      min={row.min}
      max={row.max}
      validate={row.validate}
      sensitivity={row.sensitivity}
      precision={row.precision}
      unit={inlineUnit(row)}
      disabled={row.disabled}
      commitOnEnd={row.commitOnEnd}
      onChange={(next) => {
        if (row.inherits && row.onReset && !hasOwnValue(row)) followedRef.current = row.value;
        if (row.onReset && next === followedRef.current) {
          followedRef.current = null;
          row.onReset();
        } else row.onChange(next);
      }}
      onDragEnd={(value, source) => {
        followedRef.current = null;
        row.onCommit?.(value, source);
      }}
      data-testid={`property-${row.id}`}
    />
  );
}

function TextRowControl({ row, controlId }: { row: Extract<PropertyRow, { kind: "text" }>; controlId: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const baselineRef = useRef(row.value);
  // A mixed multi-selection has no one value to restore, nor has a value its host may refuse: the edit applies
  // only when it finishes, so Escape leaves every item's own text.
  const deferredRef = useRef(false);
  const cancelledRef = useRef(false);
  const refused = (text: string) => row.required === true && !text.trim();
  /** Ends the edit as leaving the field does: commits text typed since focus (focus alone is not an edit, nor is a refused blank). */
  const finish = () => {
    const typed = !row.readOnly && !cancelledRef.current && draft !== null;
    const committing = typed && !refused(draft);
    if (typed && !committing) {
      if (!deferredRef.current && row.value !== baselineRef.current) row.onChange(baselineRef.current);
    } else if (committing) {
      if (deferredRef.current) row.onChange(draft);
      row.onCommit?.(draft);
    }
    deferredRef.current = false;
    setDraft(null);
    return committing;
  };
  // Save All commits text still being typed, as leaving the field would.
  useDraftFlush(finish);
  const handlers = {
    onChange: (event: { target: { value: string } }) => {
      if (row.readOnly) return;
      if (draft === null) {
        baselineRef.current = row.value;
        deferredRef.current = row.mixed === true || row.commitOnEnd === true;
      }
      setDraft(event.target.value);
      if (!deferredRef.current && !refused(event.target.value)) row.onChange(event.target.value);
    },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (row.readOnly || event.nativeEvent.isComposing || event.keyCode === 229 || escapeIsDialogs(event, draft !== null)) return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        cancelledRef.current = true;
        if (draft !== null && !deferredRef.current) row.onChange(baselineRef.current);
        setDraft(null);
        endFieldEdit(event.currentTarget);
      } else if (event.key === "Enter" && !row.multiline) {
        event.preventDefault();
        endFieldEdit(event.currentTarget);
      }
    },
    onBlur: () => {
      finish();
      cancelledRef.current = false;
    },
  };
  if (row.multiline) {
    return <Textarea
      id={controlId}
      rows={3}
      className="min-h-16 resize-y px-2 py-1.5"
      value={draft ?? (row.mixed ? "" : row.value)}
      placeholder={row.mixed ? MIXED_VALUES_LABEL : undefined}
      disabled={row.disabled}
      readOnly={row.readOnly}
      {...handlers}
      data-testid={`property-${row.id}`}
    />;
  }
  return <SelectAllInput
    id={controlId}
    className="h-[var(--chrome-row,28px)] px-2 md:text-xs"
    value={draft ?? (row.mixed ? "" : row.value)}
    placeholder={row.mixed ? MIXED_VALUES_LABEL : undefined}
    disabled={row.disabled}
    readOnly={row.readOnly}
    {...handlers}
    data-testid={`property-${row.id}`}
  />;
}

type Vector3Row = Extract<PropertyRow, { kind: "vector3" }>;

function enumLabel(row: Extract<PropertyRow, { kind: "enum" }>, label: string): string {
  return row.verbatim ? label : humanizePropertyLabel(label);
}

function Vector3RowControl({ row, name, linkable }: { row: Vector3Row; name: string; linkable: boolean }) {
  const axes = row.axes ?? ["X", "Y", "Z"];
  const items = row.itemValues && row.onItemValuesChange ? row.itemValues : undefined;
  const itemLinked = items?.map((_, index) => row.itemLinked?.[index] ?? row.linked === true);
  const primaryLinked = itemLinked?.[0] ?? row.linked === true;
  const linked = linkable && (itemLinked ? itemLinked.some(Boolean) : primaryLinked);
  // Scaling from where the edit began keeps proportions through typed
  // prefixes ("0" of "0.5") and scrubs that cross zero.
  const linkedEditRef = useRef<{
    value: Vector3Value;
    items?: Vector3Value[];
    latest: Vector3Value;
  } | null>(null);
  /** The values as a linked edit began, which a cancel puts back; every edit clears it when it ends. */
  const linkedStartRef = useRef<{ value: Vector3Value; items?: Vector3Value[] } | null>(null);
  // A value changed elsewhere (gizmo, undo) starts the next edit from it.
  useEffect(() => {
    const edit = linkedEditRef.current;
    if (edit && row.value.some((value, index) => !Object.is(value, edit.latest[index])))
      linkedEditRef.current = null;
  });
  const editLinked = (index: number, next: number) => {
    const edit = (linkedEditRef.current ??= {
      value: [...row.value],
      items: items?.map((item) => [...item] as Vector3Value),
      latest: row.value,
    });
    linkedStartRef.current ??= { value: row.value, items };
    edit.latest = editVectorAxis(edit.value, index, next, axes.length, primaryLinked);
    if (edit.items && row.onItemValuesChange) {
      row.onItemValuesChange(
        edit.items.map((item, itemIndex) =>
          editVectorAxis(item, index, next, axes.length, itemLinked?.[itemIndex] === true),
        ),
      );
    } else {
      row.onChange(edit.latest);
    }
  };
  // Scaling back from the edited axis alone would give every item the first one's value there.
  const cancelLinked = (source: "drag" | "typed") => {
    const start = linkedStartRef.current;
    linkedStartRef.current = null;
    linkedEditRef.current = null;
    if (start?.items && row.onItemValuesChange) {
      row.onItemValuesChange(start.items);
      if (source === "drag") row.onItemValuesCommit?.(start.items);
      return;
    }
    if (start) row.onChange(start.value);
    if (source === "drag") row.onCommit?.(start?.value ?? row.value, source);
  };
  return (
    <div
      // On a phone, whose axis letters are whole press areas, axes wrap once their numbers would no longer show.
      className="flex min-w-0 flex-nowrap gap-1 max-md:pointer-coarse:flex-wrap"
      data-testid={`property-vector3-${row.id}`}
    >
      {axes.map((axis, index) => (
        <div key={axis} className="min-w-0 flex-1 max-md:pointer-coarse:basis-[5.5rem]">
          <NumericDragField
            label={axis}
            aria-label={`${name} ${axis}`}
            value={row.value[index] ?? 0}
            mixed={row.mixedAxes?.[index] ?? row.mixed}
            empty={row.empty}
            onEmpty={row.empty === undefined ? undefined : row.onReset}
            // An unlinked mixed axis moves each item's axis from its own value.
            itemValues={!linked && items ? items.map((item) => item[index] ?? 0) : undefined}
            onItemsChange={!linked && items && row.onItemValuesChange ? (values) => {
              row.onItemValuesChange!(items.map((item, itemIndex) => {
                const next = [...item] as Vector3Value;
                next[index] = values[itemIndex] ?? next[index]!;
                return next;
              }));
            } : undefined}
            onItemsEnd={!linked && items ? (values) => {
              row.onItemValuesCommit?.(items.map((item, itemIndex) => {
                const next = [...item] as Vector3Value;
                next[index] = values[itemIndex] ?? next[index]!;
                return next;
              }));
            } : undefined}
            emptyItems={row.emptyItems}
            onItemsRestore={!linked && items && row.onItemValuesRestore ? (values, empty) => {
              row.onItemValuesRestore!(items.map((item, itemIndex) => {
                const next = [...item] as Vector3Value;
                next[index] = values[itemIndex] ?? next[index]!;
                return next;
              }), empty);
            } : undefined}
            accent={axis.toLowerCase() as "x" | "y" | "z"}
            sensitivity={row.sensitivity}
            unit={inlineUnit(row)}
            disabled={row.disabled || row.disabledAxes?.[index] === true}
            commitOnEnd={row.commitOnEnd}
            onChange={(next) => {
              if (linked) {
                editLinked(index, next);
                return;
              }
              if (row.onAxisChange) {
                row.onAxisChange(index, next);
                return;
              }
              const value = [...row.value];
              value[index] = next;
              row.onChange(value as typeof row.value);
            }}
            onDragEnd={(next, source) => {
              if (linked) {
                const base = linkedEditRef.current?.value ?? row.value;
                linkedEditRef.current = null;
                linkedStartRef.current = null;
                row.onCommit?.(editVectorAxis(base, index, next, axes.length, primaryLinked), source);
                return;
              }
              // The finished axis value may not have re-rendered into row.value yet.
              const value = [...row.value];
              value[index] = next;
              row.onCommit?.(value as typeof row.value, source);
            }}
            onCancel={linked ? cancelLinked : undefined}
            data-testid={`property-${row.id}-${axis.toLowerCase()}`}
          />
        </div>
      ))}
    </div>
  );
}

function LinkAxesToggle({
  row,
  name: rowName,
  onLinkedChange,
}: {
  row: Vector3Row;
  name: string;
  onLinkedChange: (linked: boolean) => void;
}) {
  const name = `Link ${rowName} Axes`;
  const linked = row.linked === true;
  const Icon = linked ? Link2Icon : Link2OffIcon;
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toggle
            size="sm"
            // 24px on desktop; the tablet touch layout matches the panel header
            // actions (28px button, 16px icon) and reaches 4px left, 8px right
            // and 4px up into free row space, 2px down to the axis fields.
            // Phone layouts grow it to the touch target (globals.css).
            className="relative mr-auto size-6 min-w-6 px-0 text-muted-foreground pointer-coarse:size-7 pointer-coarse:min-w-7 pointer-coarse:after:absolute pointer-coarse:after:-top-1 pointer-coarse:after:-right-2 pointer-coarse:after:-bottom-0.5 pointer-coarse:after:-left-1 pointer-coarse:after:content-[''] pointer-coarse:[&_svg:not([class*='size-'])]:size-4"
            data-link-axes=""
            pressed={linked}
            disabled={row.disabled}
            aria-label={name}
            onPressedChange={(pressed) => onLinkedChange(pressed)}
            data-testid={`property-${row.id}-link`}
          />
        }
      >
        <Icon aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent>{name}</TooltipContent>
    </Tooltip>
  );
}

/** Whether a press on a slider row takes its thumb, not its track. */
function pressesSliderThumb(event: ReactPointerEvent<HTMLElement>): boolean {
  return (event.target as Element).closest('[data-slot="slider-thumb"]') !== null;
}

/**
 * Focuses a pressed slider row's thumb now, not a frame later as Base UI does, so a text field that loses focus
 * commits what was typed before the press changes the value. The commit is rendered at once, because the slider's
 * change is written from the rendered rows.
 */
function focusPressedSlider(event: ReactPointerEvent<HTMLElement>): void {
  if (event.button !== 0) return;
  const input = event.currentTarget.querySelector<HTMLInputElement>('input[type="range"]');
  flushSync(() => input?.focus({ preventScroll: true, focusVisible: false }));
}

function RowControl({ row, controlId, name, linkable = false }: { row: PropertyRow; controlId: string; name: string; linkable?: boolean }) {
  switch (row.kind) {
    case "tag":
      return <TagPicker mode="single" id={controlId} value={row.value} onChange={row.onChange}
        disabled={row.disabled} mixed={row.mixed} aria-label={name} data-testid={`property-${row.id}`} />;
    case "tag-container":
      return <TagPicker mode="multiple" id={controlId} value={row.value} onChange={row.onChange}
        disabled={row.disabled} mixed={row.mixed} aria-label={name} data-testid={`property-${row.id}`} />;
    case "palette-color":
      return <PaletteColorField id={controlId} value={row.value} onChange={row.onChange}
        disabled={row.disabled} mixed={row.mixed} aria-label={name} data-testid={`property-${row.id}`} />;
    case "number":
      return <NumberRowControl row={row} controlId={controlId} />;
    case "vector3":
      return <Vector3RowControl row={row} name={name} linkable={linkable} />;
    case "boolean":
      return (
        <FieldLabel
          htmlFor={controlId}
          className="flex min-h-[var(--property-control-height,var(--chrome-row,28px))] w-full items-center gap-2 has-data-checked:bg-transparent dark:has-data-checked:bg-transparent"
        >
          <Checkbox
            id={controlId}
            aria-labelledby={`${controlId}-caption`}
            checked={row.mixed ? false : row.value}
            indeterminate={row.mixed}
            disabled={row.disabled}
            onCheckedChange={(checked) => row.onChange(checked === true)}
            data-testid={`property-${row.id}`}
          />
          <span aria-hidden="true" className="text-xs text-muted-foreground">
            {row.mixed ? MIXED_VALUES_LABEL : row.value ? "On" : "Off"}
          </span>
        </FieldLabel>
      );
    case "info":
      return (
        <span id={controlId} className="flex min-h-[var(--property-control-height,var(--chrome-row,28px))] min-w-0 items-center px-2 text-sm text-muted-foreground tabular-nums" data-testid={`property-${row.id}`}>
          <SelectableText className="min-w-0 truncate">{row.value}</SelectableText>
        </span>
      );
    case "text":
      return <TextRowControl row={row} controlId={controlId} />;
    case "enum": {
      const select = (
        <Select
          value={row.value}
          disabled={row.disabled}
          onValueChange={(value) => row.onChange(String(value))}
        >
          <SelectTrigger
            id={controlId}
            size="sm"
            className="min-h-[var(--property-control-height,var(--chrome-row,28px))] w-full px-2 text-xs"
            disabled={row.disabled}
            data-testid={`property-${row.id}`}
          >
            {/* Base UI renders the raw value unless the label is formatted. A label wider than the trigger ends in an ellipsis. */}
            <SelectValue className="min-w-0">
              {(value: unknown) => (
                <span className="truncate">
                  {row.mixed
                    ? MIXED_VALUES_LABEL
                    : enumLabel(
                      row,
                      row.options.find((option) => option.value === value)?.label ??
                        String(value ?? ""),
                    )}
                </span>
              )}
            </SelectValue>
          </SelectTrigger>
          {/* Start-aligned, so a list wider than a narrow trigger (an inline pin) never spills left of it. */}
          <SelectContent align="start">
            {row.options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                disabled={option.disabled}
              >
                {enumLabel(row, option.label)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      );
      return row.openGuid !== undefined ? <AssetPickerControl value={row.openGuid}>{select}</AssetPickerControl> : select;
    }
    case "alignment":
      return (
        <AlignmentControl
          id={controlId}
          axis={row.axis}
          variant={row.variant}
          options={row.options}
          value={row.value}
          inheritedValue={row.inheritedValue}
          mixed={row.mixed}
          disabled={row.disabled}
          onChange={row.onChange}
          aria-label={name}
          data-testid={`property-${row.id}`}
        />
      );
    case "anchor-grid":
      return (
        <AnchorGridControl
          id={controlId}
          options={row.options}
          columns={row.columns}
          value={row.value}
          mixed={row.mixed}
          disabled={row.disabled}
          onChange={row.onChange}
          aria-label={name}
          data-testid={`property-${row.id}`}
        />
      );
    case "margin":
      return (
        <MarginField
          id={controlId}
          aria-label={name}
          value={row.value}
          mixedSides={row.mixedSides ?? (row.mixed ? [true, true, true, true] : undefined)}
          itemValues={row.itemValues}
          onItemValuesChange={row.onItemValuesChange}
          onItemValuesCommit={row.onItemValuesCommit}
          min={row.min}
          max={row.max}
          sensitivity={row.sensitivity}
          precision={row.precision}
          unit={inlineUnit(row)}
          disabled={row.disabled}
          onChange={row.onChange}
          onCommit={row.onCommit}
          expansionKey={row.id}
          data-testid={`property-${row.id}`}
        />
      );
    case "color":
      return (
        <ColorField
          id={controlId}
          aria-label={name}
          value={row.value}
          mixed={row.mixed}
          disabled={row.disabled}
          onChange={row.onChange}
          data-testid={`property-${row.id}`}
        />
      );
    case "slider": {
      // Room for the largest whole number the field takes, beside its padding and grip.
      const digits = String(Math.trunc(row.fieldMax ?? row.max)).length;
      return (
        <div
          className="grid min-w-0 grid-cols-[minmax(0,1fr)_max(4rem,var(--slider-field))] items-center gap-x-2 gap-y-1"
          style={{ "--slider-field": `${2.125 + digits * 0.4625}rem` } as CSSProperties}
        >
          <Slider
            aria-label={name}
            className="min-w-0"
            value={Math.min(row.value, row.max)}
            min={row.min}
            max={row.max}
            step={row.step ?? (row.max - row.min <= 1 ? 0.01 : 1)}
            disabled={row.disabled}
            // A mouse press on the track changes the value at once, so focus moves first (a touch there scrolls the panel).
            onPointerDownCapture={(event) => {
              if (event.pointerType === "mouse" && !pressesSliderThumb(event)) focusPressedSlider(event);
            }}
            // On the thumb the slider first measures where it was grabbed: what the field commits may move the thumb.
            onPointerDown={(event) => {
              if (pressesSliderThumb(event)) focusPressedSlider(event);
            }}
            onValueChange={(next) => {
              const value = Array.isArray(next) ? next[0] : next;
              if (typeof value === "number") row.onChange(value);
            }}
            onValueCommitted={(next) => {
              const value = Array.isArray(next) ? next[0] : next;
              if (typeof value === "number") row.onCommit?.(value);
            }}
            data-testid={`property-${row.id}-slider`}
          />
          {/* The field joins the grid, so its message (Adjusted to 100…) runs under the slider and the field. */}
          <div className="contents [&>div]:contents [&>div>:nth-child(n+2)]:col-span-2">
            <NumericDragField
              id={controlId}
              value={row.value}
              mixed={row.mixed}
              itemValues={row.itemValues}
              onItemsChange={row.onItemValuesChange}
              onItemsEnd={row.onItemValuesCommit}
              min={row.min}
              max={row.fieldMax ?? row.max}
              unit={inlineUnit(row)}
              disabled={row.disabled}
              onChange={row.onChange}
              onDragEnd={row.onCommit}
              data-testid={`property-${row.id}`}
            />
          </div>
        </div>
      );
    }
    case "collision-responses":
      return (
        <CollisionResponsesField
          layers={row.labels}
          value={row.value}
          disabled={row.disabled}
          onChange={row.onChange}
          onLayersChange={row.onLayersChange}
          mixedLayers={row.mixedLayers}
          data-testid={`property-${row.id}`}
        />
      );
    case "flags":
      return (
        <FlagsField
          id={controlId}
          value={row.value}
          bitCount={row.bitCount}
          labels={row.labels}
          disabled={row.disabled}
          onChange={row.onBitsChange ? (next) => row.onBitsChange!(next & ~row.value, row.value & ~next) : row.onChange}
          data-testid={`property-${row.id}`}
        />
      );
    case "asset": {
      const selected = Boolean(row.displayLabel ?? row.value);
      const label = row.displayLabel ?? (typeof row.value === "string" ? unresolvedPickerLabel(row.value) : row.value) ?? row.placeholder ?? "None";
      return (
        <AssetPickerControl value={row.openGuid !== undefined ? row.openGuid : row.value}>
          <Button
            id={controlId}
            variant="outline"
            size="sm"
            className="h-auto min-h-[var(--property-control-height,var(--chrome-row,28px))] w-full justify-start px-2 text-xs font-normal"
            disabled={row.disabled}
            onClick={row.onPick}
            data-testid={`property-${row.id}`}
          >
            {row.mixed ? (
              <span className="truncate">{MIXED_VALUES_LABEL}</span>
            ) : selected && (row.visual || row.displayType) ? (
              <PickerIdentity
                label={label}
                description={row.displayType}
                tooltip={row.displayTooltip}
                visual={row.visual}
              />
            ) : (
              // None chosen over an inherited value is a choice, not an empty field.
              <span className={cn("truncate", !selected && !(row.inherits && hasOwnValue(row)) && "text-muted-foreground")}>{label}</span>
            )}
          </Button>
        </AssetPickerControl>
      );
    }
    case "range": {
      const range = ([Min, Max]: RangeValue): RangeFieldValue => ({ Min, Max });
      const tuple = (next: RangeFieldValue): RangeValue => [Number(next.Min), Number(next.Max)];
      return (
        <RangeField
          kind="float"
          aria-label={name}
          value={range(row.value)}
          mixed={row.mixed}
          min={row.min}
          max={row.max}
          sensitivity={row.sensitivity}
          disabled={row.disabled}
          onChange={(next) => row.onChange(tuple(next))}
          onCommit={(next) => row.onCommit?.(tuple(next))}
          itemValues={row.itemValues?.map(range)}
          onItemValuesChange={row.onItemValuesChange && ((next) => row.onItemValuesChange!(next.map(tuple)))}
          onItemValuesCommit={(next) => row.onItemValuesCommit?.(next.map(tuple))}
          data-testid={`property-${row.id}`}
        />
      );
    }
    case "value-range":
      return (
        <RangeField
          kind={row.rangeKind}
          aria-label={name}
          value={row.value}
          unit={row.unit}
          mixed={row.mixed}
          disabled={row.disabled}
          onChange={row.onChange}
          onCommit={row.onCommit}
          itemValues={row.itemValues}
          onItemValuesChange={row.onItemValuesChange}
          onItemValuesCommit={row.onItemValuesCommit}
          data-testid={`property-${row.id}`}
        />
      );
    case "value-curve":
      return (
        <CurveValueField
          kind={row.curveKind}
          aria-label={name}
          value={row.value}
          disabled={row.disabled}
          customEasingCurves={row.customEasingCurves}
          onChange={row.onChange}
          data-testid={`property-${row.id}`}
        />
      );
    case "curve":
      return (
        <CurveField
          id={controlId}
          aria-label={name}
          value={row.value}
          valueMin={row.valueMin}
          valueMax={row.valueMax}
          axisLabels={row.axisLabels}
          minKeys={row.minKeys}
          maxKeys={row.maxKeys}
          defaultExpanded={row.defaultExpanded}
          disabled={row.disabled}
          onChange={row.onChange}
          data-testid={`property-${row.id}`}
        />
      );
    case "gradient":
      return (
        <GradientField
          id={controlId}
          aria-label={name}
          value={row.value}
          minStops={row.minStops}
          maxStops={row.maxStops}
          defaultExpanded={row.defaultExpanded}
          disabled={row.disabled}
          onChange={row.onChange}
          data-testid={`property-${row.id}`}
        />
      );
    case "color4": {
      const [r, g, b, a] = row.value;
      const items = row.onItemValuesChange ? row.itemValues : undefined;
      return (
        <ColorField
          id={controlId}
          aria-label={name}
          value={[r, g, b]}
          alpha={a}
          mixed={row.mixed}
          alphaMixed={row.mixed}
          alphaItemValues={items?.map((item) => item[3])}
          onAlphaItemsChange={items && ((alphas) =>
            row.onItemValuesChange!(items.map((item, index) => [item[0], item[1], item[2], alphas[index] ?? item[3]])))}
          disabled={row.disabled}
          onChange={([nextR, nextG, nextB]) => row.onChange([nextR, nextG, nextB, a])}
          onAlphaChange={(alpha) => row.onChange([r, g, b, alpha])}
          onRgbaChange={row.onChange}
          data-testid={`property-${row.id}`}
        />
      );
    }
    case "custom":
      return row.render({ id: controlId, name, disabled: Boolean(row.disabled) });
  }
}

function rowResetButton(row: PropertyRow, name: string) {
  if (!offersReset(row) || (row.kind === "text" && row.readOnly) || (row.kind === "custom" && !row.onChange)) return null;
  return (
    <ResetButton
      name={name}
      data-row-reset=""
      disabled={!hasOwnValue(row)}
      onClick={() => resetRow(row)}
      data-testid={`property-${row.id}-reset`}
    />
  );
}

function readOnlyPropertyRow(row: PropertyRow): PropertyRow {
  const next = { ...row, disabled: true, onChange: () => {}, onReset: undefined };
  if ("onCommit" in next) next.onCommit = undefined;
  if ("onAxisChange" in next) next.onAxisChange = undefined;
  if ("onLayersChange" in next) next.onLayersChange = undefined;
  if ("onBitsChange" in next) next.onBitsChange = undefined;
  if ("onItemValuesChange" in next) next.onItemValuesChange = undefined;
  if ("onPick" in next) next.onPick = () => {};
  return next;
}

/** A text field being typed in keeps the browser's own Cut / Copy / Paste menu. */
function isEditingText(target: Element): boolean {
  const field = target.closest("input, textarea, [contenteditable='true']");
  if (!field || field !== document.activeElement) return false;
  return !(field instanceof HTMLInputElement) || ["text", "search", "number", "email", "url", "tel", "password"].includes(field.type);
}

/**
 * Right-click or long-press on a row or its title opens Copy and Paste for that
 * row's value. One menu serves the grid; nested grids keep their own rows.
 */
function usePropertyRowMenu(rows: PropertyRow[], readOnly: boolean) {
  const gridRef = useRef<HTMLDivElement>(null);
  const docs = useDocumentation();
  const owner = useContext(DocumentationOwnerContext);
  const latestRef = useRef({ rows, readOnly, docs, owner });
  useLayoutEffect(() => {
    latestRef.current = { rows, readOnly, docs, owner };
  });
  /** The documentation of this grid's row `id`: its owner's page at the row's label. */
  const rowDocumentation = (id: string | null): DocumentationTarget | null => {
    const { rows: current, owner: rowOwner } = latestRef.current;
    const row = current.find((entry) => entry.id === id);
    return row && rowOwner ? { kind: "property", owner: rowOwner, label: rowName(row) } : null;
  };
  const rowIdRef = useRef<string | null>(null);
  // A right press focuses a field before contextmenu fires, so whether the
  // user was typing is read at the press.
  const pressRef = useRef<{ target: EventTarget | null; editing: boolean; released: boolean } | null>(null);
  const { menu, closeMenu, bind } = useContextMenu({
    items: (): ContextMenuItem[] => {
      const { rows: current, readOnly: locked, docs: host } = latestRef.current;
      const source = current.find((row) => row.id === rowIdRef.current);
      if (!source) return [];
      const row = locked ? readOnlyPropertyRow(source) : source;
      const documentation = documentationMenuItems(host, rowDocumentation(source.id));
      return [
        {
          id: "property-copy",
          label: "Copy",
          icon: <CopyIcon />,
          disabled: !canCopyPropertyRow(row),
          onSelect: () => copyPropertyRow(row),
        },
        {
          id: "property-paste",
          label: "Paste",
          icon: <ClipboardPasteIcon />,
          disabled: !canPastePropertyRow(row),
          onSelect: () => pastePropertyRow(row),
        },
        ...documentation,
      ];
    },
  });
  useDocumentationGesture(
    gridRef,
    (element) => rowDocumentation(rowIdFor({ target: element }, false)),
    Boolean(owner),
  );
  /** The row of this grid under the event, unless it belongs to a nested grid or the user is typing. */
  const rowIdFor = (event: { target: EventTarget | null }, editing: boolean): string | null => {
    const target = event.target;
    if (!(target instanceof Element) || editing) return null;
    const rowElement = target.closest("[data-property-row-id]");
    if (!rowElement || rowElement.closest('[data-slot="property-grid"]') !== gridRef.current) return null;
    return rowElement.getAttribute("data-property-row-id");
  };
  const onPointerDown = (event: ReactPointerEvent) => {
    const editing = event.target instanceof Element && isEditingText(event.target);
    pressRef.current = { target: event.target, editing, released: false };
    const id = rowIdFor(event, editing);
    if (!id) return;
    rowIdRef.current = id;
    bind.onPointerDown(event);
    claimContextMenuEvent(event);
  };
  const onPointerUp = (event: ReactPointerEvent) => {
    if (pressRef.current) pressRef.current.released = true;
    bind.onPointerUp(event);
  };
  const onContextMenu = (event: ReactMouseEvent) => {
    const press = pressRef.current;
    // Chromium follows a tap that selects a field's text with a contextmenu: that tap edits, only a hold opens the menu.
    if (press?.released && (event.nativeEvent as PointerEvent).pointerType === "touch") {
      claimContextMenuEvent(event);
      return;
    }
    const editing = press && press.target === event.target
      ? press.editing
      : event.target instanceof Element && isEditingText(event.target);
    const id = rowIdFor(event, editing);
    if (!id) return;
    rowIdRef.current = id;
    bind.onContextMenu(event);
    claimContextMenuEvent(event);
    event.stopPropagation();
  };
  return {
    gridRef,
    menu,
    closeMenu,
    handlers: {
      onPointerDown,
      onContextMenu,
      onPointerMove: bind.onPointerMove,
      onPointerUp,
      onPointerCancel: bind.onPointerCancel,
    },
  };
}

/** PropertyGrid section heading, for Details sections that mix property rows with lists or summaries. */
export function PropertySectionTitle({
  children,
  aside,
}: {
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    // An aside that leaves the title no room goes under it.
    <h3 className="flex min-w-0 flex-wrap items-center gap-x-2 px-2 pt-3 pb-1.5 text-sm font-semibold text-foreground">
      <span className="min-w-0 flex-auto truncate">{children}</span>
      {aside}
    </h3>
  );
}

/** Typed property rows with per-property reset-to-default (engineplan §7.4). */
export function PropertyGrid({
  rows,
  title,
  orientation = "vertical",
  readOnly: readOnlyProp = false,
  hideLabels = false,
  density = "default",
  "data-testid": testId,
}: PropertyGridProps) {
  // Every open tab keeps its Inspector mounted, so a row's id alone would point a label at another tab's control.
  const gridId = useId();
  const inheritedReadOnly = useEditorReadOnly();
  const readOnly = readOnlyProp || inheritedReadOnly;
  const compact = density === "compact";
  const rowMenu = usePropertyRowMenu(rows, readOnly);
  return (
    <div
      ref={rowMenu.gridRef}
      {...rowMenu.handlers}
      className="flex min-w-0 flex-col gap-0"
      data-slot="property-grid"
      data-readonly={readOnly || undefined}
      data-hide-labels={hideLabels || undefined}
      data-density={density}
      data-testid={testId}
    >
      {title ? <PropertySectionTitle>{title}</PropertySectionTitle> : null}
      <FieldGroup className="gap-0">
        {rows.map((source) => {
          const row = readOnly ? readOnlyPropertyRow(source) : source;
          const name = rowName(row);
          // A row id may hold a name with spaces, and a space splits an ARIA reference in two.
          const controlId = `${gridId}-property-${row.id.replace(/\s/g, (space) => `%${space.charCodeAt(0).toString(16)}`)}`;
          const onLinkedChange =
            orientation === "vertical" && row.kind === "vector3" ? row.onLinkedChange : undefined;
          const label = (
            <FieldLabel
              id={`${controlId}-caption`}
              htmlFor={rowHasLabelTarget(row) ? controlId : undefined}
              className={
                hideLabels
                  ? "sr-only"
                  : cn(
                      "w-auto min-w-0 truncate",
                      !onLinkedChange && "flex-1",
                      labelUnit(row) && "gap-1",
                    )
              }
            >
              {name}
              {/* The space is its own text node: a name read from an element trims that element's edge spaces. */}
              {labelUnit(row) ? (
                <>
                  {" "}
                  <span className="font-normal text-muted-foreground">{`(${labelUnit(row)})`}</span>
                </>
              ) : null}
            </FieldLabel>
          );
          const hinted = row.description && !hideLabels ? <LabelHint hint={row.description}>{label}</LabelHint> : label;
          // Screen readers keep the explanation as the control's description.
          const description = (
            <>
              {row.description ? <FieldDescription className="sr-only">{row.description}</FieldDescription> : null}
              {row.status ? <FieldDescription data-row-status="">{row.status}</FieldDescription> : null}
              {row.error ? <FieldError>{row.error}</FieldError> : null}
            </>
          );
          const linkable = orientation === "vertical";
          // A curve's keys can still be selected and read: its editor takes read-only from the context, not from the row.
          const control = readOnly && (row.kind === "value-curve" || row.kind === "curve" || row.kind === "gradient") ? (
            <EditorReadOnlyContext.Provider value>
              <RowControl row={{ ...row, disabled: source.disabled }} controlId={controlId} name={name} linkable={linkable} />
            </EditorReadOnlyContext.Provider>
          ) : <RowControl row={row} controlId={controlId} name={name} linkable={linkable} />;
          return (
            <Field
              key={row.id}
              orientation={orientation}
              data-property-row-id={row.id}
              data-testid={row.testId ?? `property-row-${row.id}`}
              data-disabled={row.disabled || undefined}
              data-invalid={row.error ? true : undefined}
              data-inherited={(row.inherits && !hasOwnValue(row)) || undefined}
              data-kind={row.kind}
              data-full-width={(row.kind === "custom" && row.fullWidth) || undefined}
              className={
                compact
                  ? "gap-0.5 px-0 py-0"
                  : "gap-0.5 px-2 py-[3px]"
              }
            >
              {orientation === "horizontal" ? (
                <>
                  {hinted}
                  <FieldContent className="min-w-0">
                    {control}
                    {description}
                  </FieldContent>
                </>
              ) : (
                <>
                  <div className="flex min-w-0 items-center gap-1">
                    {hinted}
                    {onLinkedChange && row.kind === "vector3" ? (
                      <LinkAxesToggle row={row} name={name} onLinkedChange={onLinkedChange} />
                    ) : null}
                    {row.labelAccessory}
                    {rowResetButton(row, name)}
                  </div>
                  <div className="min-w-0">
                    {control}
                    {description}
                  </div>
                </>
              )}
            </Field>
          );
        })}
      </FieldGroup>
      {rowMenu.menu ? (
        <ContextMenuOverlay menu={rowMenu.menu} onClose={rowMenu.closeMenu} contentTestId="property-context-menu" />
      ) : null}
    </div>
  );
}
