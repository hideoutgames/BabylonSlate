import { fnv1a } from "./fnv1a";

/**
 * The one rule for the file name of an asset the editor names (New Asset, Rename, Duplicate, Copy,
 * Import, picker Create New, templates and scaffolds). The name a person types is the asset's display
 * name, kept in its header; the file gets a safe ASCII stem derived from it, which is also a Class's
 * or Code asset's class id.
 */

/** Longest file stem the editor writes, in characters, before the byte limit below. */
export const MAX_ASSET_FILE_STEM_LENGTH = 64;

/** The longest file or folder name every host's disk keeps (APFS, NTFS, ext4: 255), in UTF-8 bytes. */
export const MAX_PROJECT_NAME_BYTES = 255;

/** Bytes kept free for a collision number (`_1234567`). */
const NUMBER_RESERVE_BYTES = 8;

/** Stem for a name with nothing left to keep (`🤖`, `!!!`, empty). */
export const FALLBACK_ASSET_FILE_STEM = "Asset";

/** Name for a folder with nothing left to keep. */
export const FALLBACK_FOLDER_NAME = "Folder";

/** Letters Unicode decomposition does not reduce to ASCII. */
const TRANSLITERATIONS: Readonly<Record<string, string>> = {
  ß: "ss", ẞ: "SS", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", ø: "o", Ø: "O", đ: "d", Đ: "D", ð: "d", Ð: "D",
  þ: "th", Þ: "TH", ł: "l", Ł: "L", ı: "i", ħ: "h", Ħ: "H", ŋ: "ng", Ŋ: "NG",
  // Greek
  α: "a", β: "v", γ: "g", δ: "d", ε: "e", ζ: "z", η: "i", θ: "th", ι: "i", κ: "k", λ: "l", μ: "m", ν: "n",
  ξ: "x", ο: "o", π: "p", ρ: "r", σ: "s", ς: "s", τ: "t", υ: "y", φ: "f", χ: "ch", ψ: "ps", ω: "o",
  Α: "A", Β: "V", Γ: "G", Δ: "D", Ε: "E", Ζ: "Z", Η: "I", Θ: "Th", Ι: "I", Κ: "K", Λ: "L", Μ: "M", Ν: "N",
  Ξ: "X", Ο: "O", Π: "P", Ρ: "R", Σ: "S", Τ: "T", Υ: "Y", Φ: "F", Χ: "Ch", Ψ: "Ps", Ω: "O",
  // Cyrillic
  а: "a", б: "b", в: "v", г: "g", д: "d", е: "e", ё: "yo", ж: "zh", з: "z", и: "i", й: "y", к: "k", л: "l",
  м: "m", н: "n", о: "o", п: "p", р: "r", с: "s", т: "t", у: "u", ф: "f", х: "kh", ц: "ts", ч: "ch", ш: "sh",
  щ: "shch", ъ: "", ы: "y", ь: "", э: "e", ю: "yu", я: "ya", є: "ye", і: "i", ї: "yi", ґ: "g",
  А: "A", Б: "B", В: "V", Г: "G", Д: "D", Е: "E", Ё: "Yo", Ж: "Zh", З: "Z", И: "I", Й: "Y", К: "K", Л: "L",
  М: "M", Н: "N", О: "O", П: "P", Р: "R", С: "S", Т: "T", У: "U", Ф: "F", Х: "Kh", Ц: "Ts", Ч: "Ch", Ш: "Sh",
  Щ: "Shch", Ъ: "", Ы: "Y", Ь: "", Э: "E", Ю: "Yu", Я: "Ya", Є: "Ye", І: "I", Ї: "Yi", Ґ: "G",
};

/** Names Windows reserves for devices, with or without an extension. */
const RESERVED_STEM = /^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)$/i;

const utf8 = new TextEncoder();
const byteLength = (text: string) => utf8.encode(text).byteLength;

const isAscii = (character: string) => (character.codePointAt(0) ?? 0) < 0x80;

/** A letter, digit or mark of a script the table does not cover: kept as typed. */
const KEPT_LETTER = /^[\p{L}\p{N}\p{M}]$/u;

/**
 * Each character of `name` (NFC): through the table, else accent-stripped when that leaves ASCII
 * (`é` → `e`, `ή` → `η` → `i`), else kept when it is a letter, digit or mark (`日`, `ガ`, `ि`),
 * else a separator (emoji, symbols, punctuation, spaces, control characters).
 */
function transliterate(name: string): string {
  let out = "";
  for (const character of name.normalize("NFC")) {
    const mapped = TRANSLITERATIONS[character];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    let base = "";
    for (const part of character.normalize("NFKD").replace(/\p{M}+/gu, "")) base += TRANSLITERATIONS[part] ?? part;
    if (/^[A-Za-z0-9_]*$/.test(base) && base !== "") out += base;
    else if (/^[A-Za-z0-9_]$/.test(character) || (!isAscii(character) && KEPT_LETTER.test(character))) out += character;
    else out += " ";
  }
  return out;
}

/** Whether a stem keeps `character`: ASCII letters, digits and `_`, and the letters, digits and marks `transliterate` kept. */
const isStemCharacter = (character: string) => /^[A-Za-z0-9_]$/.test(character) || !isAscii(character);

/** The longest prefix of `stem`, whole code points, within `maxChars` characters and `maxBytes` UTF-8 bytes. */
function capStem(stem: string, maxChars: number, maxBytes: number): string {
  let out = "";
  let count = 0;
  for (const character of stem) {
    if (count >= maxChars || byteLength(out + character) > maxBytes) break;
    out += character;
    count += 1;
  }
  return out;
}

export interface SafeFileNameOptions {
  /** The file's suffix (`.class.hasset`), counted against the byte limit. */
  suffix?: string;
  /** What a name with nothing left becomes. */
  fallback?: string;
}

/** UTF-8 bytes a stem may use beside `suffix`, with room for a collision number. */
function stemByteLimit(suffix = ""): number {
  return MAX_PROJECT_NAME_BYTES - byteLength(suffix) - NUMBER_RESERVE_BYTES;
}

/**
 * The safe file stem for `name`. Latin with accents, Greek and Cyrillic are transliterated to ASCII
 * (`Café` → `Cafe`, `Москва` → `Moskva`); letters of other scripts stay as typed, in NFC (`日本`);
 * emoji, symbols, punctuation, spaces and control characters become one `_` per run and are dropped at
 * either end (`日本 Level` → `日本_Level`, `Hero 🤖` → `Hero`). At most `MAX_ASSET_FILE_STEM_LENGTH`
 * characters and as many UTF-8 bytes as fit `MAX_PROJECT_NAME_BYTES` with `suffix` and a collision
 * number; a reserved device name gets `_` (`CON_`); nothing left gives `fallback` (`Asset`).
 */
export function safeAssetFileStem(name: string, options: SafeFileNameOptions = {}): string {
  const characters = Array.from(transliterate(name.trim()), (character) => (isStemCharacter(character) ? character : " ")).join("");
  const joined = characters.trim().replace(/ +/g, "_");
  const capped = capStem(joined, MAX_ASSET_FILE_STEM_LENGTH, stemByteLimit(options.suffix));
  // A cut that ends on a separator drops it, as at the end of any name.
  const stem = capped.length < joined.length ? capped.replace(/_+$/, "") : capped;
  if (!stem) return options.fallback ?? FALLBACK_ASSET_FILE_STEM;
  return RESERVED_STEM.test(stem) ? `${stem}_` : stem;
}

/** A folder's name by the same rule (folders have no separate display name); nothing left gives `Folder`. */
export function safeFolderName(name: string): string {
  return safeAssetFileStem(name, { fallback: FALLBACK_FOLDER_NAME });
}

/**
 * The key two names compare by when letter case must not count (macOS, Windows and iOS disks): NFC,
 * then lower case in every script that has case (`Ամառ` and `ամառ`, `Hero` and `hero`).
 */
export function foldNameCase(name: string): string {
  return name.normalize("NFC").toLowerCase();
}

/**
 * `safeAssetFileStem(name)`, or with `_2`, `_3`, … when `taken` says a stem is used (callers compare
 * with `foldNameCase`, since macOS, Windows and iOS disks ignore case), still within the limits.
 */
export function uniqueAssetFileStem(name: string, taken: (stem: string) => boolean, options: SafeFileNameOptions = {}): string {
  const base = safeAssetFileStem(name, options);
  if (!taken(base)) return base;
  for (let index = 2; ; index += 1) {
    const number = `_${index}`;
    const candidate = `${capStem(base, MAX_ASSET_FILE_STEM_LENGTH - number.length, stemByteLimit(options.suffix) + NUMBER_RESERVE_BYTES - number.length)}${number}`;
    if (!taken(candidate)) return candidate;
  }
}

/**
 * The class id of a Class or Code asset whose file stem is `stem`: the stem by the rule above when it is
 * ASCII (`Hero_Ship`); else, since class ids are keys and names in generated code, its ASCII part (or
 * `Class`) and the first six hex digits of the stem's FNV-1a hash (`日本_Level` → `Level_c477a4`,
 * `名前` → `Class_ae08bf`), stable for the file and distinct for distinct stems.
 */
export function classIdForFileStem(stem: string): string {
  const safe = safeAssetFileStem(stem);
  if (/^[A-Za-z0-9_]+$/.test(safe)) return safe;
  const ascii = safe.replace(/[^A-Za-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  return `${ascii || "Class"}_${fnv1a(safe).slice(0, 6)}`;
}

/**
 * The display name of a copy: the source's name when `taken` (case-insensitive) leaves it free, else
 * `Name 2`, `Name 3`, … counting on from a trailing number (`Hero 2` → `Hero 3`).
 */
export function nextAssetCopyName(name: string, taken: (name: string) => boolean): string {
  const trimmed = name.trim();
  if (!taken(trimmed)) return trimmed;
  const match = /^(.*?)\s+(\d+)$/.exec(trimmed);
  const base = match && match[1] ? match[1] : trimmed;
  for (let index = match && match[1] ? Number(match[2]) + 1 : 2; ; index += 1) {
    const candidate = `${base} ${index}`;
    if (!taken(candidate)) return candidate;
  }
}
