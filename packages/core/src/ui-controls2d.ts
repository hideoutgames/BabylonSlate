import { parseOverlayVisualStyle, type OverlayVisualStyle } from "./overlay-visual-style";
import { overlayLayoutUnits } from "./overlay-units";

export { UI_CONTROL_2D_CLASS_IDS, isUIControl2DClass, isInteractiveUIControl2DClass, type UIControl2DClassId } from "./ui-controls2d-classes";

export const UI_CONTROL_2D_VISUAL_PARTS = ["background", "track", "fill", "thumb", "indicator"] as const;
type UIControl2DVisualPart = (typeof UI_CONTROL_2D_VISUAL_PARTS)[number];
type VisualAssets = Record<`${UIControl2DVisualPart}${"Material" | "Texture"}Guid`, string | null>;

/** What a 2D Text Input accepts: the on-screen keyboard it asks for, the characters it keeps and how it shows them. */
export const UI_TEXT_INPUT_TYPES = ["text", "number", "integer", "email", "password", "url", "phone"] as const;
export type UITextInputType = (typeof UI_TEXT_INPUT_TYPES)[number];
export const UI_TEXT_INPUT_TYPE_LABELS: Record<UITextInputType, string> = {
  text: "Text", number: "Number", integer: "Integer", email: "Email", password: "Password", url: "URL", phone: "Phone",
};

export function parseUITextInputType(value: unknown): UITextInputType {
  return UI_TEXT_INPUT_TYPES.includes(value as UITextInputType) ? value as UITextInputType : "text";
}

/** Shared serialized control state. Dimensions and font size use SceneLayer units. */
export interface UIControl2DProperties extends OverlayVisualStyle, VisualAssets {
  enabled: boolean;
  width: number;
  height: number;
  min: number;
  max: number;
  step: number;
  value: number;
  lowerValue: number;
  upperValue: number;
  orientation: "horizontal" | "vertical";
  checked: boolean;
  group: string;
  text: string;
  placeholder: string;
  /** Zero leaves text length unrestricted; counts Unicode code points. */
  maxLength: number;
  /** 2D Text Input only: the characters `text` keeps (`normalizeUIControl2DText`) and how it is typed and shown. */
  inputType: UITextInputType;
  readOnly: boolean;
  options: string[];
  selectedIndex: number;
  fontSize: number;
  textColor: string;
}

const finite = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;
const positive = (value: unknown, fallback: number): number => {
  const number = finite(value, fallback);
  return number > 0 ? number : fallback;
};

/** Clamp before and after snapping so a partial last step still reaches the endpoint. */
export function clampUIControl2DValue(value: number, properties: Pick<UIControl2DProperties, "min" | "max" | "step">): number {
  const { min, max, step } = properties;
  const clamped = Math.max(min, Math.min(max, finite(value, min)));
  if (clamped === min || clamped === max || step <= 0) return clamped;
  const count = Math.floor((clamped - min) / step);
  // Extreme finite inputs may overflow the ratio. The bounded input is still valid.
  if (!Number.isFinite(count)) return clamped;
  const lower = Number((min + count * step).toPrecision(15));
  // The step past `lower` ends at `max` when the range leaves a partial last step.
  const upper = Math.min(max, Number((min + (count + 1) * step).toPrecision(15)));
  return Math.max(min, Math.min(max, clamped - lower < upper - clamped ? lower : upper));
}

export function uiControl2DFraction(value: number, properties: Pick<UIControl2DProperties, "min" | "max">): number {
  if (properties.max <= properties.min) return 0;
  // Scaling the range first avoids overflow when min and max have opposite signs.
  const scale = Math.max(1, Math.abs(properties.min), Math.abs(properties.max));
  return Math.max(0, Math.min(1, (finite(value, properties.min) / scale - properties.min / scale)
    / (properties.max / scale - properties.min / scale)));
}

/** Pointer coordinates are centered on the control, with positive Y pointing up. */
export function uiControl2DValueAt(x: number, y: number, properties: UIControl2DProperties): number {
  const fraction = Math.max(0, Math.min(1, properties.orientation === "vertical"
    ? finite(y, 0) / properties.height + 0.5 : finite(x, 0) / properties.width + 0.5));
  return clampUIControl2DValue(properties.min * (1 - fraction) + properties.max * fraction, properties);
}

/** A sign only in front, then digits, with one decimal point when `decimal`; a comma counts as the point. */
function numericText(text: string, decimal: boolean): string {
  let result = "", point = false;
  for (const ch of text) {
    if (ch >= "0" && ch <= "9") result += ch;
    else if (ch === "-" && result === "") result = "-";
    else if (decimal && !point && (ch === "." || ch === ",")) { result += "."; point = true; }
  }
  return result;
}

/** The characters an Input Type keeps: it filters what is typed, pasted or set, and validates nothing else. */
function filterUITextInput(text: string, inputType: UITextInputType): string {
  switch (inputType) {
    case "number": return numericText(text, true);
    case "integer": return numericText(text, false);
    case "email": case "url": return text.replace(/\s+/g, "");
    case "phone": return text.replace(/[^\d+\-() ]+/g, "");
    default: return text;
  }
}

export function normalizeUIControl2DText(text: string, properties: Pick<UIControl2DProperties, "maxLength"> & { inputType?: UITextInputType }): string {
  const kept = filterUITextInput(text.replace(/[\r\n]+/g, " "), properties.inputType ?? "text");
  return properties.maxLength > 0 ? Array.from(kept).slice(0, properties.maxLength).join("") : kept;
}

/** What a 2D Text Input draws for `text`: a Password shows one bullet per character, so carets and selections line up. */
export function uiControl2DDisplayText(text: string, inputType: UITextInputType): string {
  return inputType === "password" ? "\u2022".repeat(Array.from(text).length) : text;
}

/**
 * A control's Width, Height and Font Size, stored in pixels, in layer units at the layer's Pixels Per Unit: the units its
 * surfaces are drawn and picked in.
 */
export function uiControl2DLayerProperties(properties: UIControl2DProperties, pixelsPerUnit: number | undefined): UIControl2DProperties {
  return { ...properties, width: overlayLayoutUnits(properties.width, pixelsPerUnit), height: overlayLayoutUnits(properties.height, pixelsPerUnit),
    fontSize: overlayLayoutUnits(properties.fontSize, pixelsPerUnit) };
}

export function parseUIControl2DProperties(classId: string, source: Partial<UIControl2DProperties> | Record<string, unknown> = {}): UIControl2DProperties {
  const authoredMin = finite(source.min, 0);
  const authoredMax = finite(source.max, classId === "2DNumericInputComponent" ? 100 : 1);
  const min = Math.min(authoredMin, authoredMax);
  const max = Math.max(authoredMin, authoredMax);
  const step = Math.max(0, finite(source.step, classId === "2DNumericInputComponent" ? 1 : classId === "2DProgressBarComponent" ? 0 : 0.01));
  const range = { min, max, step };
  const lower = clampUIControl2DValue(finite(source.lowerValue, min), range);
  const upper = clampUIControl2DValue(finite(source.upperValue, max), range);
  const options = Array.isArray(source.options) ? source.options.filter((option): option is string => typeof option === "string") : [];
  const maxLength = Math.max(0, Math.floor(finite(source.maxLength, 0)));
  const inputType = parseUITextInputType(source.inputType);
  const compact = classId === "2DCheckboxComponent" || classId === "2DRadioButtonComponent";
  const assets = Object.fromEntries(UI_CONTROL_2D_VISUAL_PARTS.flatMap((part) => ["Material", "Texture"].map((kind) => {
    const key = `${part}${kind}Guid` as keyof VisualAssets;
    const value = source[key];
    return [key, typeof value === "string" && value.trim() ? value.trim() : null];
  }))) as VisualAssets;
  return {
    ...parseOverlayVisualStyle(source), ...assets,
    enabled: source.enabled !== false,
    width: positive(source.width, compact ? 60 : classId === "2DToggleComponent" ? 120 : 400),
    height: positive(source.height, 60),
    ...range,
    value: clampUIControl2DValue(finite(source.value, min), range),
    lowerValue: Math.min(lower, upper), upperValue: Math.max(lower, upper),
    orientation: source.orientation === "vertical" ? "vertical" : "horizontal",
    checked: source.checked === true,
    group: typeof source.group === "string" ? source.group : "",
    text: normalizeUIControl2DText(typeof source.text === "string" ? source.text : "", { maxLength, inputType }),
    placeholder: typeof source.placeholder === "string" ? source.placeholder : "",
    maxLength,
    inputType,
    readOnly: source.readOnly === true,
    options,
    selectedIndex: Math.max(-1, Math.min(options.length - 1, Math.floor(finite(source.selectedIndex, options.length ? 0 : -1)))),
    fontSize: positive(source.fontSize, 32),
    textColor: typeof source.textColor === "string" && /^#[\da-f]{6}$/i.test(source.textColor) ? source.textColor : "#ffffff",
  };
}
