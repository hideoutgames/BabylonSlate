import {
  parseRichText,
  type ParseRichTextDefaults,
  type RichTextEffects,
  type RichTextStyle,
} from "./rich-text";
import {
  CLASS_REF_PREFIX, EASING_CURVES, EASING_CURVE_LABELS, isCustomEasingCurveRef, sampleEasingCurve,
  type ClassRef, type CustomEasingCurveRef,
} from "./easing";
import type { ValueRange } from "./value-range";

export const ENGINE_TEXT2D_APPEAR_MODE_ENUM_ID = "engine:Text2DAppearMode";
export const ENGINE_TEXT2D_APPEAR_TRANSITION_ENUM_ID = "engine:Text2DAppearTransition";
export const ENGINE_TEXT2D_APPEAR_START_ENUM_ID = "engine:Text2DAppearStart";
export const ENGINE_TEXT2D_APPEAR_SOUND_PLAY_ENUM_ID = "engine:Text2DAppearSoundPlay";

export const TEXT2D_APPEAR_MODES = ["fade", "scale", "slide", "instant"] as const;
export type Text2DAppearMode = (typeof TEXT2D_APPEAR_MODES)[number];
export const TEXT2D_APPEAR_MODE_LABELS: Record<Text2DAppearMode, string> = {
  fade: "Fade", scale: "Scale", slide: "Slide", instant: "Instant",
};

/** A Rich Text 2D Appear Mode Class in the Appear Modes list, by Class id (`CLASS_REF_PREFIX`). */
export type Text2DCustomAppearMode = ClassRef;
export type Text2DAppearModeEntry = Text2DAppearMode | Text2DCustomAppearMode;

export function text2DCustomAppearMode(classId: string): Text2DCustomAppearMode {
  return `${CLASS_REF_PREFIX}${classId}`;
}

/** The Class id of a custom Appear Modes entry, or null for a built-in mode. */
export function text2DCustomAppearModeClassId(entry: unknown): string | null {
  if (typeof entry !== "string" || !entry.startsWith(CLASS_REF_PREFIX)) return null;
  return entry.slice(CLASS_REF_PREFIX.length).trim() || null;
}

export const TEXT2D_APPEAR_TRANSITIONS = [
  "instant", ...EASING_CURVES,
] as const;
/** A member of the Appear Transition enum. */
export type Text2DAppearTransitionMember = (typeof TEXT2D_APPEAR_TRANSITIONS)[number];
/** An Appear Transition member or a custom easing curve. */
export type Text2DAppearTransition = Text2DAppearTransitionMember | CustomEasingCurveRef;
export const TEXT2D_APPEAR_TRANSITION_LABELS: Record<Text2DAppearTransitionMember, string> = {
  instant: "Instant", ...EASING_CURVE_LABELS,
};

export const TEXT2D_APPEAR_STARTS = ["revealed", "hidden", "play"] as const;
export type Text2DAppearStart = (typeof TEXT2D_APPEAR_STARTS)[number];
export const TEXT2D_APPEAR_START_LABELS: Record<Text2DAppearStart, string> = {
  revealed: "Fully Revealed", hidden: "Hidden", play: "Play on Start",
};

export const TEXT2D_APPEAR_SOUND_PLAYS = [
  "everyLetter", "everyOtherLetter", "everyThirdLetter", "everyFourthLetter", "once", "loop",
] as const;
export type Text2DAppearSoundPlay = (typeof TEXT2D_APPEAR_SOUND_PLAYS)[number];
export const TEXT2D_APPEAR_SOUND_PLAY_LABELS: Record<Text2DAppearSoundPlay, string> = {
  everyLetter: "Every Letter", everyOtherLetter: "Every Other Letter", everyThirdLetter: "Every Third Letter",
  everyFourthLetter: "Every Fourth Letter", once: "Once", loop: "Loop Until Finished",
};
const APPEAR_SOUND_LETTER_STEPS: Partial<Record<Text2DAppearSoundPlay, number>> = {
  everyLetter: 1, everyOtherLetter: 2, everyThirdLetter: 3, everyFourthLetter: 4,
};

const DEFAULT_TEXT2D_APPEAR_INTERVAL = 0.1;
const DEFAULT_TEXT2D_APPEAR_DURATION = 0.3;

export type Text2DAppearProperties = {
  appearModes: Text2DAppearModeEntry[];
  appearTransition: Text2DAppearTransition;
  appearInterval: number;
  appearDuration: number;
  appearStart: Text2DAppearStart;
  /** Lays each line out from the letters that have started appearing, as if typed, instead of from the whole text. */
  appearSizeToRevealed: boolean;
  /** Plays `appearSoundAssetGuid` while the text reveals forwards. */
  appearSound: boolean;
  appearSoundAssetGuid: string | null;
  appearSoundPlay: Text2DAppearSoundPlay;
  /** Seconds after a letter starts appearing (or the reveal starts) that its sound plays. */
  appearSoundOffset: number;
  /** Live normalized timeline position, independent of transition overshoot. */
  appearProgress?: number;
  /** Live scripted letter poses, `TEXT2D_LETTER_POSE_STRIDE` numbers per reveal character; absent when none. */
  letterPoses?: Float32Array | number[];
};

/** Offset X and Y in pixels (Y up), Scale X and Y, Rotation in degrees, Opacity, then Tint red, green and blue (0 to 1). */
export const TEXT2D_LETTER_POSE_STRIDE = 9;
export type Text2DLetterPose = {
  offsetX: number; offsetY: number; scaleX: number; scaleY: number; rotation: number; opacity: number;
  tintR: number; tintG: number; tintB: number;
};
const NO_LETTER_POSES: readonly number[] = [];

/** Whole poses of finite numbers, or none: a malformed list poses nothing. */
export function parseText2DLetterPoses(value: unknown): ArrayLike<number> {
  if (value instanceof Float32Array) {
    if (value.length === 0 || value.length % TEXT2D_LETTER_POSE_STRIDE !== 0) return NO_LETTER_POSES;
    for (let i = 0; i < value.length; i++) if (!Number.isFinite(value[i])) return NO_LETTER_POSES;
    return value;
  }
  if (!Array.isArray(value) || value.length === 0 || value.length % TEXT2D_LETTER_POSE_STRIDE !== 0) return NO_LETTER_POSES;
  return value.every((entry) => typeof entry === "number" && Number.isFinite(entry)) ? value as number[] : NO_LETTER_POSES;
}

const letterPoseScratch: Text2DLetterPose = {
  offsetX: 0, offsetY: 0, scaleX: 1, scaleY: 1, rotation: 0, opacity: 1, tintR: 1, tintG: 1, tintB: 1,
};

const clampUnit = (value: number): number => Math.min(1, Math.max(0, value));

/** The pose of one reveal character, at rest when the list does not reach it. Returns a shared object: read it at once. */
export function text2DLetterPoseAt(poses: ArrayLike<number>, index: number): Text2DLetterPose {
  const at = index * TEXT2D_LETTER_POSE_STRIDE;
  const posed = index >= 0 && at + TEXT2D_LETTER_POSE_STRIDE <= poses.length;
  letterPoseScratch.offsetX = posed ? poses[at]! : 0;
  letterPoseScratch.offsetY = posed ? poses[at + 1]! : 0;
  letterPoseScratch.scaleX = posed ? poses[at + 2]! : 1;
  letterPoseScratch.scaleY = posed ? poses[at + 3]! : 1;
  letterPoseScratch.rotation = posed ? poses[at + 4]! : 0;
  letterPoseScratch.opacity = posed ? clampUnit(poses[at + 5]!) : 1;
  letterPoseScratch.tintR = posed ? clampUnit(poses[at + 6]!) : 1;
  letterPoseScratch.tintG = posed ? clampUnit(poses[at + 7]!) : 1;
  letterPoseScratch.tintB = posed ? clampUnit(poses[at + 8]!) : 1;
  return letterPoseScratch;
}

function parseText2DAppearModes(value: unknown): Text2DAppearModeEntry[] {
  if (!Array.isArray(value)) return [];
  if (value.includes("instant")) return ["instant"];
  return [...new Set(value.flatMap((mode): Text2DAppearModeEntry[] => {
    if (TEXT2D_APPEAR_MODES.includes(mode as Text2DAppearMode)) return [mode as Text2DAppearMode];
    const classId = text2DCustomAppearModeClassId(mode);
    return classId ? [text2DCustomAppearMode(classId)] : [];
  }))];
}

/** A member, or a well-formed custom easing curve kept whether or not it is baked; anything else is Cubic Out. */
function parseText2DAppearTransition(value: unknown): Text2DAppearTransition {
  if (TEXT2D_APPEAR_TRANSITIONS.includes(value as Text2DAppearTransitionMember)) return value as Text2DAppearTransitionMember;
  return isCustomEasingCurveRef(value) ? value : "cubicOut";
}

function nonnegative(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : fallback;
}

function normalized(value: number): number {
  return Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0;
}

/** What a 2D Rich Text's reveal times, in seconds, are held to by the Inspector and by a write while the game runs. */
export const TEXT_2D_APPEAR_RANGES = { appearInterval: { min: 0 }, appearDuration: { min: 0 }, appearSoundOffset: { min: 0 } } as const satisfies Record<string, ValueRange>;

export function parseText2DAppearProperties(value: unknown): Text2DAppearProperties {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    appearModes: parseText2DAppearModes(source.appearModes),
    appearTransition: parseText2DAppearTransition(source.appearTransition),
    appearInterval: nonnegative(source.appearInterval, DEFAULT_TEXT2D_APPEAR_INTERVAL),
    appearDuration: nonnegative(source.appearDuration, DEFAULT_TEXT2D_APPEAR_DURATION),
    appearStart: TEXT2D_APPEAR_STARTS.includes(source.appearStart as Text2DAppearStart)
      ? source.appearStart as Text2DAppearStart : "revealed",
    appearSizeToRevealed: source.appearSizeToRevealed === true,
    appearSound: source.appearSound === true,
    appearSoundAssetGuid: typeof source.appearSoundAssetGuid === "string" && source.appearSoundAssetGuid.trim()
      ? source.appearSoundAssetGuid.trim() : null,
    appearSoundPlay: TEXT2D_APPEAR_SOUND_PLAYS.includes(source.appearSoundPlay as Text2DAppearSoundPlay)
      ? source.appearSoundPlay as Text2DAppearSoundPlay : "everyLetter",
    appearSoundOffset: nonnegative(source.appearSoundOffset, 0),
    ...(typeof source.appearProgress === "number" && Number.isFinite(source.appearProgress)
      ? { appearProgress: normalized(source.appearProgress) } : {}),
    ...(parseText2DLetterPoses(source.letterPoses).length ? { letterPoses: source.letterPoses as Float32Array | number[] } : {}),
  };
}

/** Named or custom easing on a normalized input; Back and Elastic preserve their overshoot. */
export function sampleText2DAppearTransition(transition: Text2DAppearTransition, value: number): number {
  const t = normalized(value);
  return transition === "instant" ? (t === 0 ? 0 : 1) : sampleEasingCurve(transition, t);
}

type AppearTiming = Pick<Text2DAppearProperties, "appearModes" | "appearTransition" | "appearInterval" | "appearDuration">;

function characterDuration(properties: Partial<AppearTiming>): number {
  return properties.appearModes?.includes("instant") || properties.appearTransition === "instant"
    ? 0 : nonnegative(properties.appearDuration, DEFAULT_TEXT2D_APPEAR_DURATION);
}

/**
 * When each reveal character starts appearing. Characters start `appearInterval` apart, and the seconds of every
 * `[pause]` before a character delay it and every later one; a pause after the last character lengthens the timeline.
 * Play Reverse runs the same timeline backwards.
 */
export type Text2DRevealTimeline = {
  /** Reveal characters: post-format characters (`text2DCharacters`) and inline images, line breaks excluded. */
  count: number;
  /** Timeline seconds at which each reveal character starts appearing, by reveal index; empty when nothing reveals over time. */
  starts: Float64Array;
  /** Seconds each character takes to appear. */
  characterDuration: number;
  /** The last character's start and transition, then any trailing pause, in seconds; 0 with Appear Modes Off or no character. */
  duration: number;
};

const NO_STARTS = new Float64Array(0);

/**
 * The timeline of `count` reveal characters. `pauses` holds, by reveal index, the seconds held before that character,
 * then the seconds after the last one (`count + 1` entries; `text2DFormattedText`), or is null without pauses.
 */
export function text2DRevealTimelineFrom(
  count: number,
  pauses: ArrayLike<number> | null,
  properties: Partial<AppearTiming>,
): Text2DRevealTimeline {
  const characters = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  const duration = characterDuration(properties);
  if (characters === 0 || !properties.appearModes?.length) {
    return { count: characters, starts: NO_STARTS, characterDuration: duration, duration: 0 };
  }
  const interval = nonnegative(properties.appearInterval, DEFAULT_TEXT2D_APPEAR_INTERVAL);
  const starts = new Float64Array(characters);
  let held = 0;
  for (let index = 0; index < characters; index++) {
    held += pauses?.[index] ?? 0;
    starts[index] = index * interval + held;
  }
  return {
    count: characters, starts, characterDuration: duration,
    duration: starts[characters - 1]! + duration + (pauses?.[characters] ?? 0),
  };
}

/** The reveal timeline of a text as drawn. */
export function text2DRevealTimeline(
  properties: { text: string; rich?: boolean } & Partial<AppearTiming>,
): Text2DRevealTimeline {
  const { count, pauses } = text2DFormattedText(properties.text, countDefaults, properties);
  return text2DRevealTimelineFrom(count, pauses, properties);
}

/** Whether reveal character `characterIndex` has started appearing at normalized `progress`: fully revealed counts every one. */
export function text2DCharacterStarted(progress: number, characterIndex: number, timeline: Text2DRevealTimeline): boolean {
  const position = normalized(progress);
  if (position === 1) return true;
  if (position === 0 || timeline.duration === 0) return false;
  const elapsed = position * timeline.duration;
  const start = timeline.starts[Math.max(0, characterIndex)] ?? Number.POSITIVE_INFINITY;
  return timeline.characterDuration === 0 ? elapsed >= start : elapsed > start;
}

/** The same timeline works forwards and backwards without changing the character order. */
export function text2DCharacterReveal(
  progress: number,
  characterIndex: number,
  timeline: Text2DRevealTimeline,
  transition: Text2DAppearTransition = "cubicOut",
): number {
  const position = normalized(progress);
  if (position === 0 || position === 1) return position;
  if (timeline.duration === 0) return 0;
  const elapsed = position * timeline.duration;
  const start = timeline.starts[Math.max(0, characterIndex)] ?? Number.POSITIVE_INFINITY;
  const duration = timeline.characterDuration;
  if (duration === 0) return elapsed >= start ? 1 : 0;
  // A letter that has not started is hidden and one that has finished is shown, whatever a custom curve's ends are.
  const local = (elapsed - start) / duration;
  if (!(local > 0)) return 0;
  if (local >= 1) return 1;
  return sampleText2DAppearTransition(transition, local);
}

const UNDRAWN_CHARACTER = /^\p{Default_Ignorable_Code_Point}$/u;
const VARIATION_SELECTOR = /^\p{Variation_Selector}$/u;

/**
 * The characters a 2D text draws `text` with, a line break included, and where each starts in it. A code point Unicode
 * says to leave undrawn (a zero-width space or joiner, a soft hyphen, a direction mark) is none of them: no font paints
 * one, so it takes no glyph, room or reveal time. A variation selector picks the look of the symbol before it (as an
 * emoji or as text), so it stays with that symbol.
 */
export function text2DCharacters(text: string): Array<{ ch: string; start: number }> {
  const characters: Array<{ ch: string; start: number }> = [];
  /** Whether a variation selector here would belong to the last character. */
  let selects = false;
  let start = 0;
  for (let at = 0; at < text.length;) {
    const code = text.codePointAt(at)!, ch = code > 0xffff ? text.slice(at, at + 2) : text[at]!;
    at += ch.length;
    // Every undrawn code point is a soft hyphen (U+00AD) or comes after it.
    if (ch >= "\u00ad" && UNDRAWN_CHARACTER.test(ch)) {
      if (selects && VARIATION_SELECTOR.test(ch)) characters.at(-1)!.ch += ch;
      selects = false;
    } else {
      characters.push({ ch, start });
      selects = ch.trim() !== "";
    }
    start += ch.length;
  }
  return characters;
}

type FormattedStyle = { style: RichTextStyle; effects: RichTextEffects };
export type Text2DFormattedUnit = FormattedStyle & (
  | { kind: "glyph"; ch: string; index: number }
  | { kind: "image"; guid: string; size: number; index: number }
  | { kind: "lineBreak" }
);

export type Text2DFormattedText = {
  units: Text2DFormattedUnit[];
  /** Reveal characters: the glyph and image units. */
  count: number;
  /** Seconds of `[pause]` before each reveal character by index, then after the last one (`count + 1` entries); null without pauses. */
  pauses: Float64Array | null;
};

const countDefaults: ParseRichTextDefaults = {
  bold: false, italic: false, underline: false, color: [1, 1, 1],
  size: 32, outline: 0, outlineColor: [0, 0, 0],
};

/** Post-format characters (`text2DCharacters`) share an index with rendering; images occupy one slot. A pause belongs to the next one. */
export function text2DFormattedText(
  text: string,
  defaults: ParseRichTextDefaults = countDefaults,
  options: { rich?: boolean } = {},
): Text2DFormattedText {
  const spans = options.rich === false ? [{
    kind: "text" as const, text, style: defaults,
    effects: { shake: 0, waveSpeed: 0, waveIntensity: 0, hover: 0, rotate: 0 },
    pauseBefore: 0,
  }] : parseRichText(text, defaults);
  const units: Text2DFormattedUnit[] = [];
  // Reveal index and seconds of each pause, by the character it comes before.
  const held: number[] = [];
  let pending = 0;
  let index = 0;
  const hold = () => {
    if (pending > 0) held.push(index, pending);
    pending = 0;
  };
  for (const span of spans) {
    pending += span.pauseBefore ?? 0;
    const { style, effects } = span;
    if (span.kind === "image") {
      hold();
      units.push({ style, effects, kind: "image", guid: span.guid, size: span.size, index: index++ });
      continue;
    }
    const characters = text2DCharacters(span.text);
    for (let at = 0; at < characters.length; at += 1) {
      const { ch } = characters[at]!;
      if (ch === "\n") {
        units.push({ style, effects, kind: "lineBreak" });
        continue;
      }
      hold();
      units.push({ style, effects, kind: "glyph", ch, index: index++ });
    }
  }
  hold();
  let pauses: Float64Array | null = null;
  if (held.length) {
    pauses = new Float64Array(index + 1);
    for (let at = 0; at < held.length; at += 2) pauses[held[at]!] = held[at + 1]!;
  }
  return { units, count: index, pauses };
}

/** `text2DFormattedText`'s units. */
export function text2DFormattedUnits(
  text: string,
  defaults: ParseRichTextDefaults = countDefaults,
  options: { rich?: boolean } = {},
): Text2DFormattedUnit[] {
  return text2DFormattedText(text, defaults, options).units;
}

export type Text2DAppearSoundPlan = {
  assetGuid: string;
  /** Timeline seconds at which a one-shot plays, ascending and distinct. */
  times: number[];
  /** Loop Until Finished: the looping voice's start and stop in timeline seconds. */
  loop: { start: number; stop: number } | null;
};

/**
 * When the appear sound plays along a forward reveal (`text2DRevealTimeline`). Letters count visible characters only
 * (inline images included, whitespace skipped); characters that start together share one sound. A pause plays no
 * one-shot, having no letter, while a loop keeps playing through it until the timeline ends.
 */
export function text2DAppearSoundPlan(
  properties: { text: string; rich?: boolean } & Partial<Text2DAppearProperties>,
): Text2DAppearSoundPlan | null {
  const assetGuid = properties.appearSoundAssetGuid;
  if (properties.appearSound !== true || !assetGuid || !properties.appearModes?.length) return null;
  const { units, count, pauses } = text2DFormattedText(properties.text, countDefaults, properties);
  if (count === 0) return null;
  const timeline = text2DRevealTimelineFrom(count, pauses, properties);
  const offset = nonnegative(properties.appearSoundOffset, 0);
  const play = properties.appearSoundPlay ?? "everyLetter";
  if (play === "loop") {
    const stop = timeline.duration;
    return stop > offset ? { assetGuid, times: [], loop: { start: offset, stop } } : null;
  }
  if (play === "once") return { assetGuid, times: [offset], loop: null };
  const step = APPEAR_SOUND_LETTER_STEPS[play] ?? 1;
  const times = new Set<number>();
  let letter = 0;
  for (const unit of units) {
    if (unit.kind === "lineBreak" || (unit.kind === "glyph" && !unit.ch.trim())) continue;
    if (letter++ % step === 0) times.add(timeline.starts[unit.index]! + offset);
  }
  return times.size ? { assetGuid, times: [...times], loop: null } : null;
}

/** `start`: the timeline seconds at which the letter starts appearing. */
export type Text2DShownLetter = { index: number; character: string; start: number };

/**
 * The letters a forward reveal shows, in text order: reveal characters that are not whitespace (an inline image
 * is a letter with no character), each with its start on `text2DRevealTimeline`. None when Appear Modes is Off.
 */
export function text2DShownLetters(
  properties: { text: string; rich?: boolean } & Partial<Text2DAppearProperties>,
): Text2DShownLetter[] {
  if (!properties.appearModes?.length) return [];
  const { units, count, pauses } = text2DFormattedText(properties.text, countDefaults, properties);
  const { starts } = text2DRevealTimelineFrom(count, pauses, properties);
  const letters: Text2DShownLetter[] = [];
  for (const unit of units) {
    if (unit.kind === "image") letters.push({ index: unit.index, character: "", start: starts[unit.index]! });
    else if (unit.kind === "glyph" && unit.ch.trim()) letters.push({ index: unit.index, character: unit.ch, start: starts[unit.index]! });
  }
  return letters;
}
