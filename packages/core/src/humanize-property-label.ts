/** Canonical spellings for tokens that Title Case would otherwise mangle. */
const ACRONYMS: Record<string, string> = {
  "1d": "1D",
  "2d": "2D",
  "3d": "3D",
  ui: "UI",
  id: "ID",
  guid: "GUID",
  url: "URL",
  uri: "URI",
  pbr: "PBR",
  ms: "MS",
  xy: "XY",
  xyz: "XYZ",
  uv: "UV",
  rgb: "RGB",
  srgb: "sRGB",
  rgba: "RGBA",
  hdr: "HDR",
  lod: "LOD",
  fov: "FOV",
  fps: "FPS",
  fft: "FFT",
  js: "JS",
  msdf: "MSDF",
  lut: "LUT",
  ios: "iOS",
  macos: "macOS",
};

function titleCaseWord(word: string): string {
  const key = word.toLowerCase();
  if (Object.hasOwn(ACRONYMS, key)) return ACRONYMS[key]!;
  // Capitals an author typed stay: an acronym this table lacks (`HRTF`) and a member named `HP` read as written.
  if (startsWithoutCapital(word)) return word;
  return (word.charAt(0).toUpperCase() + word.slice(1))
    .replace(PREFIXED_NAME, (_, prefix: string, letter: string) => prefix + letter.toUpperCase());
}

/** One letter and an apostrophe start a name of two words (`O'Brien`, `L'Écran`), but for the English contractions of I. */
const PREFIXED_NAME = /^((?!I)\p{L}\p{M}*['’])(\p{Ll})(?=\p{L})/u;

/**
 * Whether a word's first letter stays as typed: one whose capital is two letters (`ß`, the Armenian `և`, a Greek `ᾳ`);
 * and in any alphabet but the Latin, a symbol, which its capital would change (`π` alone, `λ1`, `µs`: a letter that starts no word of its own
 * alphabet), and Georgian, which writes titles without capitals.
 */
function startsWithoutCapital(word: string): boolean {
  if (word.charAt(0).toUpperCase().length > 1) return true;
  if (/^\p{Script=Latin}/u.test(word)) return false;
  return !/^\p{L}\p{M}*\p{L}/u.test(word) || /\p{Script=Latin}|^\p{Script=Georgian}/u.test(word);
}

function titleCaseToken(token: string): string {
  // An apostrophe stays inside its word (`Player's`).
  return token.replace(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}]+)*/gu, titleCaseWord);
}

function splitIdentifier(token: string): string {
  return token
    .replace(/([0-9][Dd])([A-Z])/g, "$1 $2")
    .replace(/(\p{L}\p{M}*)(?=2[Dd]|3[Dd])/gu, "$1 ")
    .replace(/(\p{Ll}\p{M}*)(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, "$1 $2")
    // One word each, whatever their capitals: the color space and the two platforms.
    .replace(/\b(s RGB|i OS|mac OS)\b/g, (name) => name.replace(" ", ""))
    .replace(/[._-]+/g, " ");
}

/** Labels already formatted; the inputs are a small set of keys, so it is bounded but rarely cleared. */
const labelCache = new Map<string, string>();
const LABEL_CACHE_LIMIT = 4096;

/**
 * Title Case a camelCase, snake_case, or already-spaced label.
 * Keeps 2D/3D (and similar) as acronyms instead of "2 d".
 */
export function humanizePropertyLabel(key: string): string {
  const cached = labelCache.get(key);
  if (cached !== undefined) return cached;
  const label = formatPropertyLabel(key);
  if (labelCache.size >= LABEL_CACHE_LIMIT) labelCache.clear();
  labelCache.set(key, label);
  return label;
}

/** Member names already formatted (`formatMemberName`), bounded like `labelCache`. */
const memberNameCache = new Map<string, string>();

/**
 * The name a graph shows for a member a project's Code declares (a method, field, parameter or dispatcher): its words
 * in Title Case, every word capitalized (`openBy` → `Open By`), so the member keeps the name graphs and Play call it
 * by. Engine-authored labels use `humanizePropertyLabel`, which writes short prepositions in lowercase.
 */
export function formatMemberName(key: string): string {
  const cached = memberNameCache.get(key);
  if (cached !== undefined) return cached;
  const name = titleCaseWords(key);
  if (memberNameCache.size >= LABEL_CACHE_LIMIT) memberNameCache.clear();
  memberNameCache.set(key, name);
  return name;
}

function formatPropertyLabel(key: string): string {
  return lowercaseShortPrepositions(titleCaseWords(key)).replace(POST_PROCESS, "Post-Process$1");
}

/** Post-Process (the adjective) and Post-Processing (the noun) keep their hyphen, as every name writes them. */
const POST_PROCESS = /\bPost Process(ing|es)?\b/g;

function titleCaseWords(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return key;
  const joined = trimmed.replace(/\b([23])\s+[Dd]\b/g, "$1D");
  const words = joined.split(/\s+/).flatMap((token) => {
    const startsUpper = /^\p{Lu}/u.test(token);
    const split =
      startsUpper && !/[._-]/.test(token) ? token : splitIdentifier(token);
    return split.split(/\s+/).filter(Boolean);
  });
  if (words.length === 0) return key;
  if (isAllCapitals(trimmed)) return words.join(" ");
  // A name its author wrote in Title Case keeps the short words they wrote in lowercase (`Search in`, `Less or Equal`).
  const authored = /\p{Lu}/u.test(trimmed);
  return words
    .map((word, index) => (authored && index > 0 && AUTHOR_LOWERCASE_WORDS.has(word) ? word : titleCaseToken(word)))
    .join(" ")
    .replace(Z_ORDER, "Z-Order");
}

/** A name typed all in capitals is a style of its own (`GO TO DOOR`): no word of it changes. */
function isAllCapitals(name: string): boolean {
  return /\p{Lu}/u.test(name) && !/\p{Ll}/u.test(name);
}

/** Words an author writes in lowercase inside a Title Case name where they are prepositions, articles or conjunctions. */
const AUTHOR_LOWERCASE_WORDS: ReadonlySet<string> = new Set(["in", "on", "and", "or", "the", "a", "an"]);

/**
 * Short prepositions a Title Case name writes in lowercase unless they begin it (`Convert to Color`, `Cast to`,
 * `Pixels per Unit`). `in` and `on` are left to the author: they are also states and particles (`Fade In`, `Is On`).
 */
export const TITLE_CASE_LOWERCASE_WORDS: readonly string[] = ["to", "by", "of", "at", "for", "per", "via", "as"];

const SHORT_PREPOSITION = new RegExp(`(?<=\\S[ ]+)(${TITLE_CASE_LOWERCASE_WORDS.join("|")})(?=[ ]|$)`, "gi");

/**
 * A Title Case name with its short prepositions (`TITLE_CASE_LOWERCASE_WORDS`) in lowercase, except the first
 * word: `Move To Target` → `Move to Target`, `To String` stays. A name all in capitals keeps them (`GO TO DOOR`).
 */
export function lowercaseShortPrepositions(name: string): string {
  if (isAllCapitals(name)) return name;
  return name.replace(SHORT_PREPOSITION, (word: string) => word.toLowerCase());
}

/** Z-Order keeps its hyphen wherever it is spelled (`zOrder`, `Z-Order`, `z_order`), as node titles and docs write it. */
const Z_ORDER = /\bZ Order\b/g;

function eventBodyName(raw: string): string {
  return humanizePropertyLabel(raw)
    .replace(/^(Event\s+)+/, "")
    .trim();
}

/**
 * Class-member event name without the leading "Event" prefix. A trailing copy
 * index keeps its underscore (`Open Door_2`), the suffix a duplicate name gets.
 *
 * Formatting repeats until the name stays (`Event event to door` → `to Door` → `To Door`), so a name that was formatted
 * once reads the same when it is formatted again, and confirming it unchanged renames nothing. What an event runs under
 * is its stored name (`storedEventName`), which this never touches. No name is known to change more than once more.
 */
export function formatEventMemberName(raw: string): string {
  let name = formatEventNameOnce(raw);
  for (let pass = 0; pass < EVENT_NAME_PASSES; pass++) {
    const next = formatEventNameOnce(name);
    if (next === name) break;
    name = next;
  }
  return name;
}

/** The most times a name is formatted again, so formatting always ends. */
const EVENT_NAME_PASSES = 8;

function formatEventNameOnce(raw: string): string {
  const trimmed = raw.trim();
  const index = /_(\d+)$/.exec(trimmed);
  const body = index ? eventBodyName(trimmed.slice(0, index.index)) : "";
  return index && body ? `${body}_${index[1]}` : eventBodyName(trimmed);
}

/** Graph node title: `Event Begin Play`, `Event On Hit (Collider)`. */
export function formatEventTitle(raw: string, qualifier?: string): string {
  let body = formatEventMemberName(raw);
  const label = qualifier?.trim();
  if (label) {
    body = body.replace(/\s*\([^)]+\)\s*$/, "").trim();
    return body ? `Event ${body} (${label})` : `Event (${label})`;
  }
  return body ? `Event ${body}` : "Event";
}

/** A graph node's canvas title from its type and stored title: `Event Tick`, `Call Custom Event`. */
export function displayNodeTitle(
  nodeType: string,
  title?: string,
  qualifier?: string,
): string {
  // Call Custom Event / Call Parent must stay "Call …", not "Event Call …".
  if (nodeType === "flow.event.call" || nodeType === "flow.event.callParent") {
    if (title && title.trim().length > 0) return title.trim();
    return nodeType === "flow.event.callParent"
      ? "Call Parent Event"
      : "Call Custom Event";
  }
  if (nodeType.startsWith("flow.event.")) {
    return formatEventTitle(
      title?.trim() || nodeType.slice("flow.event.".length),
      qualifier,
    );
  }
  if (title && title.trim().length > 0) return title;
  return humanizePropertyLabel(nodeType.replace(/\./g, " "));
}
