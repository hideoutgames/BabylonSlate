/**
 * The one rule for the file name of an asset the editor names (New Asset, Rename, Duplicate, Copy,
 * Import, picker Create New, templates and scaffolds). The name a person types is the asset's display
 * name, kept in its header; the file gets a safe ASCII stem derived from it, which is also a Class's
 * or Code asset's class id.
 */

/** Longest file stem the editor writes, in characters (all ASCII): far below a disk's 255-byte name limit with any suffix. */
export const MAX_ASSET_FILE_STEM_LENGTH = 64;

/** Stem for a name with nothing left to keep (`名前`, `!!!`, empty). */
export const FALLBACK_ASSET_FILE_STEM = "Asset";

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

function transliterate(name: string): string {
  let out = "";
  // Composed first, so the table sees `й` and `ё` whole; then decomposed accents are dropped (`é` → `e`).
  for (const character of name.normalize("NFC")) {
    const mapped = TRANSLITERATIONS[character];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    // `ή` → `η` → `i`: the accentless letter goes through the table too.
    for (const base of character.normalize("NFKD").replace(/\p{M}+/gu, "")) out += TRANSLITERATIONS[base] ?? base;
  }
  return out;
}

/**
 * The safe file stem for `name`: letters transliterated to ASCII where possible (`Café` → `Cafe`,
 * `Москва` → `Moskva`), every other run of characters outside `[A-Za-z0-9_]` one `_` (`Hero Ship` →
 * `Hero_Ship`) and dropped at either end, at most `MAX_ASSET_FILE_STEM_LENGTH` characters, a reserved
 * device name followed by `_` (`CON_`), and `Asset` when nothing is left (`名前`).
 */
export function safeAssetFileStem(name: string): string {
  const stem = transliterate(name.trim())
    .replace(/^[^A-Za-z0-9_]+|[^A-Za-z0-9_]+$/g, "")
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .slice(0, MAX_ASSET_FILE_STEM_LENGTH);
  if (!stem) return FALLBACK_ASSET_FILE_STEM;
  return RESERVED_STEM.test(stem) ? `${stem}_` : stem;
}

/**
 * `safeAssetFileStem(name)`, or with `_2`, `_3`, … when `taken` says a stem is used (callers compare
 * case-insensitively, since macOS, Windows and iOS disks do), still within the length limit.
 */
export function uniqueAssetFileStem(name: string, taken: (stem: string) => boolean): string {
  const base = safeAssetFileStem(name);
  if (!taken(base)) return base;
  for (let index = 2; ; index += 1) {
    const suffix = `_${index}`;
    const candidate = `${base.slice(0, MAX_ASSET_FILE_STEM_LENGTH - suffix.length)}${suffix}`;
    if (!taken(candidate)) return candidate;
  }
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
