import { parseOverlayVisualStyle, type OverlayVisualStyle } from "./overlay-visual-style";
import { text2DCharacters } from "./text2d-appear";
import { numberInRange, type ValueRange } from "./value-range";

export { UI_CONTROL_2D_CLASS_IDS, isUIControl2DClass, isInteractiveUIControl2DClass, type UIControl2DClassId } from "./ui-controls2d-classes";

export const UI_CONTROL_2D_VISUAL_PARTS = ["background", "track", "fill", "thumb", "indicator"] as const;
type UIControl2DVisualPart = (typeof UI_CONTROL_2D_VISUAL_PARTS)[number];
/** The parts a control draws with a Material or a Texture of its own. */
export function uiControl2DVisualParts(classId: string): readonly UIControl2DVisualPart[] {
  switch (classId) {
    case "2DSliderComponent": case "2DRangeSliderComponent": case "2DToggleComponent": return ["background", "track", "fill", "thumb"];
    case "2DProgressBarComponent": return ["background", "track", "fill"];
    default: return ["background", "indicator"];
  }
}
type VisualAssets = Record<`${UIControl2DVisualPart}${"Material" | "Texture"}Guid`, string | null>;
/** The Material a control draws its background with while it is off (`uiControl2DPartAssets`). */
export const UI_CONTROL_2D_DISABLED_MATERIAL_KEY = "disabledMaterialGuid";
/** Every property of a control that names a Material. */
export const UI_CONTROL_2D_MATERIAL_KEYS = [...UI_CONTROL_2D_VISUAL_PARTS.map((part) => `${part}MaterialGuid` as const), UI_CONTROL_2D_DISABLED_MATERIAL_KEY] as const;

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
  disabledMaterialGuid: string | null;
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

/**
 * `value` moved by `steps` of `unit` (the Step, or what a control without one moves by). A value past the last whole
 * step, at the end of a range the Step does not divide, first moves to the whole step in its direction.
 */
export function stepUIControl2DValue(value: number, steps: number, properties: Pick<UIControl2DProperties, "min" | "max" | "step">, unit: number): number {
  const { min, max, step } = properties;
  let from = value;
  if (step > 0 && steps !== 0) {
    const at = (value - min) / step, whole = Math.round(at);
    if (Number.isFinite(at) && Math.abs(at - whole) > 1e-6) from = min + (steps > 0 ? Math.floor(at) : Math.ceil(at)) * step;
  }
  const by = steps * unit;
  // Without a Step nothing snaps the sum: 0.05 + 0.01 would read 0.060000000000000005.
  const moved = step > 0 ? from + by : withoutRoundingDust(from + by, Math.max(Math.abs(from), Math.abs(by)));
  return clampUIControl2DValue(Math.max(min, Math.min(max, moved)), properties);
}

/** A sum of numbers no larger than `largest` without the digits below what they could hold: 15 significant ones of the largest. */
function withoutRoundingDust(sum: number, largest: number): number {
  return Number(sum.toFixed(Math.max(0, Math.min(100, 14 - Math.floor(Math.log10(largest))))));
}

export function uiControl2DFraction(value: number, properties: Pick<UIControl2DProperties, "min" | "max">): number {
  if (properties.max <= properties.min) return 0;
  // Scaling the range first avoids overflow when min and max have opposite signs.
  const scale = Math.max(1, Math.abs(properties.min), Math.abs(properties.max));
  return Math.max(0, Math.min(1, (finite(value, properties.min) / scale - properties.min / scale)
    / (properties.max / scale - properties.min / scale)));
}

/** A Slider's or Range Slider's thumb: its length along the track, and how far its center travels, inside the track at both ends. */
export function uiControl2DThumb({ orientation, width, height }: Pick<UIControl2DProperties, "orientation" | "width" | "height">): { size: number; travel: number } {
  const vertical = orientation === "vertical", length = vertical ? height : width, cross = vertical ? width : height;
  const size = Math.min(cross * 0.8, length * 0.1);
  return { size, travel: length - size };
}

/** The value whose thumb center is at the pointer: centered on the control, with positive Y pointing up. */
export function uiControl2DValueAt(x: number, y: number, properties: UIControl2DProperties): number {
  const along = finite(properties.orientation === "vertical" ? y : x, 0);
  const fraction = Math.max(0, Math.min(1, along / uiControl2DThumb(properties).travel + 0.5));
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
  return inputType === "password" ? "\u2022".repeat(text2DCharacters(text).length) : text;
}

/** What a 2D control's numbers are held to by the Inspector and by a write while the game runs; Value and Selected Index also stay within the control's Min and Max or options. */
export const UI_CONTROL_2D_RANGES = {
  width: { min: 0.1 }, height: { min: 0.1 }, fontSize: { min: 0.1 },
  step: { min: 0 },
  maxLength: { min: 0, whole: true },
  selectedIndex: { min: -1, whole: true },
} as const satisfies Record<string, ValueRange>;

/** Min and Max as they were set, Min perhaps above Max: what the Inspector shows and graphs read. A control works in the range between the two (`parseUIControl2DProperties`). */
export function authoredUIControl2DRange(classId: string, source: { readonly min?: unknown; readonly max?: unknown }): { min: number; max: number } {
  return { min: finite(source.min, 0), max: finite(source.max, classId === "2DNumericInputComponent" ? 100 : 1) };
}

const PART_ASSET_KEYS = Object.fromEntries(UI_CONTROL_2D_VISUAL_PARTS.map((part) => [part, { material: `${part}MaterialGuid`, texture: `${part}TextureGuid` }])) as {
  readonly [Part in UIControl2DVisualPart]: { readonly material: `${Part}MaterialGuid`; readonly texture: `${Part}TextureGuid` };
};

/**
 * What a control draws `part` with: its own Material or Texture, or for the background of one that is off its Disabled
 * Material, where it has one. A disabled 2D Button that holds it turns it off too (`enabled`). Written to `into`, for one
 * who asks at each new value.
 */
export function uiControl2DPartAssets(
  properties: UIControl2DProperties, part: UIControl2DVisualPart, enabled = properties.enabled, into: UIControl2DPartAssets = { materialGuid: null, textureGuid: null },
): UIControl2DPartAssets {
  const keys = PART_ASSET_KEYS[part], disabled = part === "background" && !enabled && properties.disabledMaterialGuid;
  into.materialGuid = disabled || properties[keys.material];
  into.textureGuid = disabled ? null : properties[keys.texture];
  return into;
}

export type UIControl2DPartAssets = { materialGuid: string | null; textureGuid: string | null };

const assetGuid = (value: unknown): string | null => (typeof value === "string" && value.trim()) || null;

export function parseUIControl2DProperties(classId: string, source: Partial<UIControl2DProperties> | Record<string, unknown> = {}): UIControl2DProperties {
  const authored = authoredUIControl2DRange(classId, source);
  const min = Math.min(authored.min, authored.max);
  const max = Math.max(authored.min, authored.max);
  const step = numberInRange(source.step, classId === "2DNumericInputComponent" ? 1 : classId === "2DProgressBarComponent" ? 0 : 0.01, UI_CONTROL_2D_RANGES.step);
  const range = { min, max, step };
  const lower = clampUIControl2DValue(finite(source.lowerValue, min), range);
  const upper = clampUIControl2DValue(finite(source.upperValue, max), range);
  const options = Array.isArray(source.options) && source.options.length > 0 ? source.options.filter((option): option is string => typeof option === "string") : [];
  const maxLength = numberInRange(source.maxLength, 0, UI_CONTROL_2D_RANGES.maxLength);
  const inputType = parseUITextInputType(source.inputType);
  const compact = classId === "2DCheckboxComponent" || classId === "2DRadioButtonComponent";
  const { opacity, tint } = parseOverlayVisualStyle(source);
  // Each by name and none spread in: a control is read anew at every value a game gives it, and names put together and an
  // object that grows would be made each time.
  return {
    opacity, tint,
    backgroundMaterialGuid: assetGuid(source.backgroundMaterialGuid), backgroundTextureGuid: assetGuid(source.backgroundTextureGuid),
    trackMaterialGuid: assetGuid(source.trackMaterialGuid), trackTextureGuid: assetGuid(source.trackTextureGuid),
    fillMaterialGuid: assetGuid(source.fillMaterialGuid), fillTextureGuid: assetGuid(source.fillTextureGuid),
    thumbMaterialGuid: assetGuid(source.thumbMaterialGuid), thumbTextureGuid: assetGuid(source.thumbTextureGuid),
    indicatorMaterialGuid: assetGuid(source.indicatorMaterialGuid), indicatorTextureGuid: assetGuid(source.indicatorTextureGuid),
    enabled: source.enabled !== false,
    disabledMaterialGuid: assetGuid(source.disabledMaterialGuid),
    width: positive(source.width, compact ? 60 : classId === "2DToggleComponent" ? 120 : 400),
    height: positive(source.height, 60),
    min, max, step,
    value: clampUIControl2DValue(finite(source.value, min), range),
    lowerValue: Math.min(lower, upper), upperValue: Math.max(lower, upper),
    orientation: source.orientation === "vertical" ? "vertical" : "horizontal",
    checked: source.checked === true,
    group: typeof source.group === "string" ? source.group : "",
    text: typeof source.text === "string" && source.text ? normalizeUIControl2DText(source.text, { maxLength, inputType }) : "",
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
