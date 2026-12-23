import { parseAssetReference } from "./asset-reference";
export type Rgb = [number, number, number];

export type ParseRichTextDefaults = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  color: Rgb;
  size: number;
  outline: number;
  outlineColor: Rgb;
};

export type RichTextStyle = ParseRichTextDefaults;

export type RichTextEffects = {
  shake: number;
  waveSpeed: number;
  waveIntensity: number;
  hover: number;
  rotate: number;
  /** `[fx=ClassName strength=2]`: Rich Text 2D Letter Effect Classes by name, outermost first. Absent when none. */
  custom?: readonly RichTextCustomEffect[];
};

/**
 * One `[fx=ClassName key=value ...]` tag: `strength` is the parsed Strength (1 when absent), `attrs` every
 * `key=value` of the tag as written, keys lower-cased (Strength included when written).
 */
export type RichTextCustomEffect = { name: string; strength: number; attrs: Readonly<Record<string, string>> };

/**
 * `pauseBefore`: seconds of `[pause]` the reveal holds before the span's first reveal character (its first character
 * that is not a line break, or its image). A pause with no reveal character after it ends the spans as an empty text
 * span. Absent when no pause comes before the span.
 */
export type RichTextSpan =
  | {
      kind: "text";
      text: string;
      style: RichTextStyle;
      effects: RichTextEffects;
      pauseBefore?: number;
    }
  | {
      kind: "image";
      guid: string;
      size: number;
      style: RichTextStyle;
      effects: RichTextEffects;
      pauseBefore?: number;
    };

/** The longest one `[pause]` tag holds the reveal, in seconds. */
export const RICH_TEXT_MAX_PAUSE_SECONDS = 60;

/** A new 2D Rich Text's text: formatting tags and letter effects, naming no asset (an `[img]` needs a real Texture). */
export const DEFAULT_RICH_TEXT_EXAMPLE =
  "[color=green]Hello [b]bold[/b] and [i]italic[/i] text with [rotate=45]rotated[/rotate], [shake=1]shaking[/shake] and [wave]waving[/wave] letters[/color] in [color=FFFF]another color[/color]";

const NAMED_COLORS: Record<string, Rgb> = {
  aqua: [0, 1, 1],
  black: [0, 0, 0],
  blue: [0, 0, 1],
  fuchsia: [1, 0, 1],
  gray: [128 / 255, 128 / 255, 128 / 255],
  grey: [128 / 255, 128 / 255, 128 / 255],
  green: [0, 128 / 255, 0],
  lime: [0, 1, 0],
  maroon: [128 / 255, 0, 0],
  navy: [0, 0, 128 / 255],
  olive: [128 / 255, 128 / 255, 0],
  orange: [1, 165 / 255, 0],
  purple: [128 / 255, 0, 128 / 255],
  red: [1, 0, 0],
  silver: [192 / 255, 192 / 255, 192 / 255],
  teal: [0, 128 / 255, 128 / 255],
  white: [1, 1, 1],
  yellow: [1, 1, 0],
};

const WRAPPER_TAGS = new Set([
  "b",
  "i",
  "u",
  "color",
  "size",
  "outline",
  "outline-color",
  "shake",
  "wave",
  "hover",
  "rotate",
  "fx",
]);
const VOID_TAGS = new Set(["img", "pause"]);

/** Every tag name the parser draws itself; a Rich Text Decorator can never take one over. */
export const RICH_TEXT_BUILT_IN_TAGS: ReadonlySet<string> = new Set([...WRAPPER_TAGS, ...VOID_TAGS]);

type Frame = RichTextStyle & RichTextEffects;

type OpenTag = { name: string; frame: Frame };

type ParsedTag = {
  closing: boolean;
  name: string;
  primary: string | null;
  attrs: Record<string, string>;
};

function hexNibble(ch: string): number | null {
  const code = ch.charCodeAt(0);
  if (code >= 48 && code <= 57) return code - 48;
  const upper = ch.toUpperCase().charCodeAt(0);
  if (upper >= 65 && upper <= 70) return upper - 55;
  return null;
}

function parseHexChannel(hex: string, start: number, count: number): number | null {
  if (count === 1) {
    const n = hexNibble(hex[start] ?? "");
    return n === null ? null : n / 15;
  }
  const hi = hexNibble(hex[start] ?? "");
  const lo = hexNibble(hex[start + 1] ?? "");
  if (hi === null || lo === null) return null;
  return (hi * 16 + lo) / 255;
}

export function parseRichTextColor(value: string): Rgb | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const name = trimmed.toLowerCase();
  // An own entry only: players type these, and a throw here (`constructor`) would stop every frame that shows the text.
  if (Object.hasOwn(NAMED_COLORS, name)) return [...NAMED_COLORS[name]!] as Rgb;
  const hex = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (!/^[0-9a-fA-F]+$/.test(hex)) return null;
  if (hex.length === 3 || hex.length === 4) {
    const r = parseHexChannel(hex, 0, 1);
    const g = parseHexChannel(hex, 1, 1);
    const b = parseHexChannel(hex, 2, 1);
    if (r === null || g === null || b === null) return null;
    return [r, g, b];
  }
  if (hex.length === 6 || hex.length === 8) {
    const r = parseHexChannel(hex, 0, 2);
    const g = parseHexChannel(hex, 2, 2);
    const b = parseHexChannel(hex, 4, 2);
    if (r === null || g === null || b === null) return null;
    return [r, g, b];
  }
  return null;
}

function parseTagInner(inner: string): ParsedTag | null {
  const closing = inner.startsWith("/");
  const body = closing ? inner.slice(1) : inner;
  const match = /^([a-zA-Z][a-zA-Z0-9-]*)(.*)$/.exec(body);
  if (!match) return null;
  const name = match[1]!.toLowerCase();
  const rest = match[2]!.trim();
  let primary: string | null = null;
  const attrs: Record<string, string> = {};
  if (rest.startsWith("=")) {
    const after = rest.slice(1);
    // An Asset Reference (`<path>#<guid>`) runs to the end of its guid. Its folders may hold spaces, even one before an
    // `=`; anything else with a `#` ends before the first keyword (`color=#f00`).
    const keywords = after.search(/\s[^\s=]+=/);
    const reference = (/^[^\s/]+\/.*?\.hasset#[^\s#]+/.exec(after) ?? /^.*#[^\s#]+/.exec(keywords < 0 ? after : after.slice(0, keywords)))?.[0];
    const space = reference ? (after.length > reference.length ? reference.length : -1) : after.search(/\s/);
    if (space < 0) {
      primary = after;
    } else {
      primary = after.slice(0, space);
      Object.assign(attrs, parseAttrs(after.slice(space + 1)));
    }
  } else if (rest.length > 0) {
    Object.assign(attrs, parseAttrs(rest));
  }
  return { closing, name, primary: primary || null, attrs };
}

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const parts = source.trim().split(/\s+/);
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq <= 0) continue;
    attrs[part.slice(0, eq).toLowerCase()] = part.slice(eq + 1);
  }
  return attrs;
}

function isKnownTag(name: string): boolean {
  return WRAPPER_TAGS.has(name) || VOID_TAGS.has(name);
}

function emptyEffects(): RichTextEffects {
  return {
    shake: 0,
    waveSpeed: 0,
    waveIntensity: 0,
    hover: 0,
    rotate: 0,
  };
}

function styleOf(frame: Frame): RichTextStyle {
  return {
    bold: frame.bold,
    italic: frame.italic,
    underline: frame.underline,
    color: [...frame.color] as Rgb,
    size: frame.size,
    outline: frame.outline,
    outlineColor: [...frame.outlineColor] as Rgb,
  };
}

function effectsOf(frame: Frame): RichTextEffects {
  return {
    shake: frame.shake,
    waveSpeed: frame.waveSpeed,
    waveIntensity: frame.waveIntensity,
    hover: frame.hover,
    rotate: frame.rotate,
    ...(frame.custom?.length ? { custom: frame.custom } : {}),
  };
}

function sameCustom(a: RichTextEffects["custom"], b: RichTextEffects["custom"]): boolean {
  if ((a?.length ?? 0) !== (b?.length ?? 0)) return false;
  return (a ?? []).every((effect, index) => effect.name === b![index]!.name && sameNumber(effect.strength, b![index]!.strength) &&
    sameAttrs(effect.attrs, b![index]!.attrs));
}

function sameAttrs(a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
}

// Runs used to compare via JSON.stringify, which writes NaN and +-Infinity as
// null, so every non-finite value matched every other one.
function sameNumber(a: number, b: number): boolean {
  return a === b || (!Number.isFinite(a) && !Number.isFinite(b));
}

function sameRgb(a: Rgb, b: Rgb): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (!sameNumber(a[i]!, b[i]!)) return false;
  return true;
}

function sameRun(a: RichTextSpan, b: RichTextSpan): boolean {
  if (a.kind !== "text" || b.kind !== "text") return false;
  const sa = a.style, sb = b.style, ea = a.effects, eb = b.effects;
  return (
    sa.bold === sb.bold &&
    sa.italic === sb.italic &&
    sa.underline === sb.underline &&
    sameRgb(sa.color, sb.color) &&
    sameNumber(sa.size, sb.size) &&
    sameNumber(sa.outline, sb.outline) &&
    sameRgb(sa.outlineColor, sb.outlineColor) &&
    sameNumber(ea.shake, eb.shake) &&
    sameNumber(ea.waveSpeed, eb.waveSpeed) &&
    sameNumber(ea.waveIntensity, eb.waveIntensity) &&
    sameNumber(ea.hover, eb.hover) &&
    sameNumber(ea.rotate, eb.rotate) &&
    sameCustom(ea.custom, eb.custom)
  );
}

function applyTag(frame: Frame, tag: ParsedTag): Frame {
  const next: Frame = {
    ...frame,
    color: [...frame.color] as Rgb,
    outlineColor: [...frame.outlineColor] as Rgb,
  };
  const primary = tag.primary;
  switch (tag.name) {
    case "b":
      next.bold = true;
      break;
    case "i":
      next.italic = true;
      break;
    case "u":
      next.underline = true;
      break;
    case "color": {
      const parsed = primary ? parseRichTextColor(primary) : null;
      if (parsed) next.color = parsed;
      break;
    }
    case "size": {
      const size = Number(primary);
      if (Number.isFinite(size) && size > 0) next.size = size;
      break;
    }
    case "outline": {
      if (primary === null) next.outline = next.outline > 0 ? next.outline : 1;
      else {
        const width = Number(primary);
        if (Number.isFinite(width) && width >= 0) next.outline = width;
      }
      break;
    }
    case "outline-color": {
      const parsed = primary ? parseRichTextColor(primary) : null;
      if (parsed) next.outlineColor = parsed;
      break;
    }
    case "shake": {
      const intensity = Number(primary ?? "1");
      next.shake = Number.isFinite(intensity) ? intensity : 1;
      break;
    }
    case "wave": {
      const speed = Number(primary ?? "1");
      next.waveSpeed = Number.isFinite(speed) ? speed : 1;
      const intensityRaw = tag.attrs.intensity;
      if (intensityRaw !== undefined) {
        const intensity = Number(intensityRaw);
        next.waveIntensity = Number.isFinite(intensity) ? intensity : 1;
      } else {
        next.waveIntensity = 1;
      }
      break;
    }
    case "hover": {
      const intensity = Number(primary ?? "1");
      next.hover = Number.isFinite(intensity) ? intensity : 1;
      break;
    }
    case "rotate": {
      const degrees = Number(primary ?? "0");
      next.rotate = Number.isFinite(degrees) ? degrees : 0;
      break;
    }
    case "fx": {
      // An effect named twice keeps its place and takes the inner tag's values.
      const name = primary?.trim();
      if (!name) break;
      const strength = Number(tag.attrs.strength ?? "1");
      const effect: RichTextCustomEffect = { name, strength: Number.isFinite(strength) ? strength : 1, attrs: { ...tag.attrs } };
      const custom = next.custom ?? [];
      next.custom = custom.some((entry) => entry.name === name)
        ? custom.map((entry) => entry.name === name ? effect : entry)
        : [...custom, effect];
      break;
    }
    default:
      break;
  }
  return next;
}

/** Text after a pause starts a span of its own, so the pause stays before its first character. */
function pushText(spans: RichTextSpan[], text: string, frame: Frame, pauseBefore: number): void {
  if (!text) return;
  const span: RichTextSpan = {
    kind: "text",
    text,
    style: styleOf(frame),
    effects: effectsOf(frame),
    ...(pauseBefore > 0 ? { pauseBefore } : {}),
  };
  const last = spans[spans.length - 1];
  if (pauseBefore === 0 && last && sameRun(last, span) && last.kind === "text") {
    last.text += text;
    return;
  }
  spans.push(span);
}

export function parseRichText(
  source: string,
  defaults: ParseRichTextDefaults,
): RichTextSpan[] {
  const root: Frame = { ...defaults, ...emptyEffects() };
  const stack: OpenTag[] = [{ name: "", frame: root }];
  const spans: RichTextSpan[] = [];
  const current = (): Frame => stack[stack.length - 1]!.frame;
  // Seconds of `[pause]` read since the last span, which the next span carries.
  let pause = 0;
  const text = (value: string) => {
    if (!value) return;
    pushText(spans, value, current(), pause);
    pause = 0;
  };
  let index = 0;
  while (index < source.length) {
    const open = source.indexOf("[", index);
    if (open < 0) {
      text(source.slice(index));
      break;
    }
    if (open > index) text(source.slice(index, open));
    const close = source.indexOf("]", open + 1);
    if (close < 0) {
      text(source.slice(open));
      break;
    }
    const inner = source.slice(open + 1, close);
    const tag = parseTagInner(inner);
    if (!tag || !isKnownTag(tag.name)) {
      text(source.slice(open, close + 1));
      index = close + 1;
      continue;
    }
    if (tag.closing) {
      if (WRAPPER_TAGS.has(tag.name)) {
        for (let i = stack.length - 1; i >= 1; i -= 1) {
          if (stack[i]!.name === tag.name) {
            stack.length = i;
            break;
          }
        }
      }
      index = close + 1;
      continue;
    }
    if (tag.name === "pause") {
      const seconds = Number(tag.primary);
      if (Number.isFinite(seconds) && seconds > 0) pause += Math.min(seconds, RICH_TEXT_MAX_PAUSE_SECONDS);
      index = close + 1;
      continue;
    }
    if (VOID_TAGS.has(tag.name)) {
      // An image names its Texture by guid or by Asset Reference (Copy Asset Reference).
      const guid = tag.name === "img" ? parseAssetReference(tag.primary)?.guid ?? "" : (tag.primary ?? "").trim();
      if (guid) {
        const sizeRaw = tag.attrs.size;
        const sizeNum = sizeRaw !== undefined ? Number(sizeRaw) : current().size;
        spans.push({
          kind: "image",
          guid,
          size: Number.isFinite(sizeNum) && sizeNum > 0 ? sizeNum : current().size,
          style: styleOf(current()),
          effects: effectsOf(current()),
          ...(pause > 0 ? { pauseBefore: pause } : {}),
        });
        pause = 0;
      }
      index = close + 1;
      continue;
    }
    stack.push({ name: tag.name, frame: applyTag(current(), tag) });
    index = close + 1;
  }
  if (pause > 0) {
    spans.push({ kind: "text", text: "", style: styleOf(current()), effects: effectsOf(current()), pauseBefore: pause });
  }
  return spans;
}

/** One custom tag a Rich Text Decorator turns into markup (`expandRichTextTags`). */
export type RichTextTagDecoration = {
  /** The tag name, lower-cased. */
  tag: string;
  /** What follows `=` in the opening tag; empty when nothing does. */
  value: string;
  /** The raw source between the opening tag and its closing tag; empty when it has none. */
  content: string;
  /** Every `key=value` of the opening tag, keys lower-cased. */
  attrs: Readonly<Record<string, string>>;
};

/** Custom tags nest at most this many expansions deep; deeper ones stay as written. */
export const RICH_TEXT_EXPANSION_MAX_DEPTH = 8;
/** Expansion stops, leaving the rest as written, before its output or the markup it scanned passes this many characters. */
export const RICH_TEXT_EXPANSION_MAX_LENGTH = 100_000;

type ExpansionState = {
  tags: ReadonlySet<string>;
  decorate: (decoration: RichTextTagDecoration) => string | null;
  /** Characters of markup the decorators returned so far. */
  scanned: number;
  /** A limit was reached: nothing more expands. */
  stopped: boolean;
};

/** The `[`…`]` token at or after `from` the parser would read, as it reads it; null when there is none. */
function nextTag(source: string, from: number): { open: number; close: number; tag: ParsedTag | null } | null {
  const open = source.indexOf("[", from);
  if (open < 0) return null;
  const close = source.indexOf("]", open + 1);
  if (close < 0) return null;
  return { open, close, tag: parseTagInner(source.slice(open + 1, close)) };
}

/**
 * Where the closing tag of the custom tag `name` opened before `from` is: the first later `[/name]` at the same
 * nesting depth of that name, so nested same-name tags pair inner-first. Null when there is none.
 */
function matchingClose(source: string, name: string, from: number): { start: number; end: number } | null {
  let depth = 1;
  for (let token = nextTag(source, from); token; token = nextTag(source, token.close + 1)) {
    if (token.tag?.name !== name) continue;
    depth += token.tag.closing ? -1 : 1;
    if (depth === 0) return { start: token.open, end: token.close + 1 };
  }
  return null;
}

function expandLevel(source: string, depth: number, limit: number, state: ExpansionState): string {
  let out = "";
  // Source before `copied` is in `out`; while nothing was replaced it stays 0 and the source itself is returned.
  let copied = 0;
  for (let token = nextTag(source, 0); token && !state.stopped;) {
    const { open, close, tag } = token;
    if (!tag || tag.closing || !state.tags.has(tag.name) || depth >= RICH_TEXT_EXPANSION_MAX_DEPTH) {
      token = nextTag(source, close + 1);
      continue;
    }
    const closing = matchingClose(source, tag.name, close + 1);
    const markup = state.decorate({
      tag: tag.name, value: tag.primary ?? "", content: closing ? source.slice(close + 1, closing.start) : "", attrs: tag.attrs,
    });
    // No markup leaves the opening tag as written; its content and closing tag are read on as usual.
    if (markup === null) {
      token = nextTag(source, close + 1);
      continue;
    }
    state.scanned += markup.length;
    const before = out.length + (open - copied);
    const expanded = state.scanned > RICH_TEXT_EXPANSION_MAX_LENGTH ? "" : expandLevel(markup, depth + 1, limit - before, state);
    if (state.scanned > RICH_TEXT_EXPANSION_MAX_LENGTH || state.stopped || before + expanded.length > limit) {
      // This tag would pass a limit: it and everything after it stay as written.
      state.stopped = true;
      break;
    }
    out += source.slice(copied, open) + expanded;
    copied = closing ? closing.end : close + 1;
    token = nextTag(source, copied);
  }
  return copied === 0 ? source : out + source.slice(copied);
}

/**
 * Replaces each custom tag (a tag whose lower-cased name is in `tags`) with the markup `decorate` returns for it. A
 * custom tag spans from its opening tag through its matching closing tag (`matchingClose`), or is the opening tag
 * alone when it has none. The returned markup is expanded on its own, so it may hold other custom tags, including
 * ones from the raw `content` it was given, up to `RICH_TEXT_EXPANSION_MAX_DEPTH` expansions deep; deeper ones stay
 * as written. `decorate` returning null leaves the opening tag as written. Built-in, unknown and stray closing tags
 * pass through. Before the output, or the markup returned in total, would pass `RICH_TEXT_EXPANSION_MAX_LENGTH`
 * characters, the outermost tag being expanded and everything after it stay as written. `source` itself comes back
 * when nothing was replaced, without a scan when `tags` is empty.
 */
export function expandRichTextTags(
  source: string,
  tags: ReadonlySet<string>,
  decorate: (decoration: RichTextTagDecoration) => string | null,
): string {
  if (tags.size === 0) return source;
  return expandLevel(source, 0, RICH_TEXT_EXPANSION_MAX_LENGTH, { tags, decorate, scanned: 0, stopped: false });
}

/** The Class names the text's `[fx=ClassName]` tags apply, in first-use order. */
export function richTextCustomEffectNames(source: string): string[] {
  const spans = parseRichText(source, {
    bold: false, italic: false, underline: false, color: [1, 1, 1], size: 32, outline: 0, outlineColor: [0, 0, 0],
  });
  return [...new Set(spans.flatMap((span) => span.effects.custom?.map((effect) => effect.name) ?? []))];
}

export function richTextImageGuids(source: string): string[] {
  const spans = parseRichText(source, {
    bold: false,
    italic: false,
    underline: false,
    color: [1, 1, 1],
    size: 32,
    outline: 0,
    outlineColor: [0, 0, 0],
  });
  const found: string[] = [];
  const seen = new Set<string>();
  for (const span of spans) {
    if (span.kind !== "image" || seen.has(span.guid)) continue;
    seen.add(span.guid);
    found.push(span.guid);
  }
  return found;
}
