import type { FontkitFont } from "fontkit/core";

/** A BMFont kerning pair: the pen moves `amount` font units after `first` when `second` follows. */
export type KerningPair = { first: number; second: number; amount: number };

type Lazy<T> = { toArray(): T[] } | T[];
const items = <T>(value: Lazy<T> | undefined | null): T[] => (value ? (Array.isArray(value) ? value : value.toArray()) : []);

type Coverage = { version?: number; glyphs?: number[]; rangeRecords?: Array<{ start: number; end: number }> };
type ClassDef = { version?: number; startGlyph?: number; classValueArray?: number[]; classRangeRecord?: Array<{ start: number; end: number; class: number }> };
type ValueRecord = { xAdvance?: number; xPlacement?: number } | undefined;
type PairPos = {
  version?: number;
  coverage?: Coverage;
  pairSets?: Lazy<Lazy<{ secondGlyph: number; value1?: ValueRecord; value2?: ValueRecord }>>;
  classDef1?: ClassDef;
  classDef2?: ClassDef;
  classRecords?: Lazy<Lazy<{ value1?: ValueRecord; value2?: ValueRecord }>>;
};
type Lookup = { lookupType: number; subTables: Lazy<PairPos & { lookupType?: number; extension?: PairPos }> };
type Gpos = { featureList?: Array<{ tag: string; feature?: { lookupListIndexes?: number[] } }>; lookupList?: Lazy<Lookup> };

function coverageGlyphs(coverage: Coverage | undefined): number[] {
  if (!coverage) return [];
  if (coverage.glyphs) return coverage.glyphs;
  const glyphs: number[] = [];
  for (const range of coverage.rangeRecords ?? []) for (let glyph = range.start; glyph <= range.end; glyph += 1) glyphs.push(glyph);
  return glyphs;
}

function classOf(classDef: ClassDef | undefined, glyph: number): number {
  if (!classDef) return 0;
  if (classDef.classValueArray) {
    const index = glyph - (classDef.startGlyph ?? 0);
    return index >= 0 && index < classDef.classValueArray.length ? classDef.classValueArray[index]! : 0;
  }
  for (const range of classDef.classRangeRecord ?? []) if (glyph >= range.start && glyph <= range.end) return range.class;
  return 0;
}

const moves = (value: ValueRecord): boolean => Boolean(value && (value.xAdvance || value.xPlacement));

/**
 * The glyph pairs a font's kerning may move: every pair a GPOS `kern` feature's pair-adjustment lookups name (format 1
 * pair sets, format 2 class pairs with a non-zero record) and every pair of a legacy `kern` table. Only candidates:
 * the amounts come from the font's own layout.
 */
function kerningCandidates(font: FontkitFont, glyphIds: ReadonlySet<number>): Array<[number, number]> {
  const pairs = new Map<string, [number, number]>();
  const addPair = (first: number, second: number) => {
    if (glyphIds.has(first) && glyphIds.has(second)) pairs.set(`${first},${second}`, [first, second]);
  };
  const gpos = font.GPOS as Gpos | undefined;
  if (gpos) {
    const lookups = items(gpos.lookupList);
    const kernLookups = new Set<number>();
    for (const record of gpos.featureList ?? []) {
      if (record.tag === "kern") for (const index of record.feature?.lookupListIndexes ?? []) kernLookups.add(index);
    }
    for (const index of [...kernLookups].sort((a, b) => a - b)) {
      const lookup = lookups[index];
      if (!lookup) continue;
      for (const raw of items(lookup.subTables)) {
        const table: PairPos | undefined = lookup.lookupType === 9 ? (raw.lookupType === 2 ? raw.extension : undefined) : lookup.lookupType === 2 ? raw : undefined;
        if (!table) continue;
        const firsts = coverageGlyphs(table.coverage);
        if (table.version === 1) {
          const sets = items(table.pairSets);
          firsts.forEach((first, coverageIndex) => {
            for (const record of items(sets[coverageIndex])) if (moves(record.value1) || moves(record.value2)) addPair(first, record.secondGlyph);
          });
        } else if (table.version === 2) {
          const classRecords = items(table.classRecords).map((row) => items(row));
          const secondsByClass = new Map<number, number[]>();
          for (const glyph of glyphIds) {
            const value = classOf(table.classDef2, glyph);
            secondsByClass.set(value, [...(secondsByClass.get(value) ?? []), glyph]);
          }
          for (const first of firsts) {
            if (!glyphIds.has(first)) continue;
            const row = classRecords[classOf(table.classDef1, first)] ?? [];
            row.forEach((record, class2) => {
              if (moves(record.value1) || moves(record.value2)) for (const second of secondsByClass.get(class2) ?? []) addPair(first, second);
            });
          }
        }
      }
    }
  }
  const kern = font.kern as { tables?: Array<{ subtable?: { pairs?: Array<{ left: number; right: number; value: number }> } }> } | undefined;
  for (const table of kern?.tables ?? []) for (const pair of table.subtable?.pairs ?? []) if (pair.value) addPair(pair.left, pair.right);
  return [...pairs.values()];
}

/** Ligatures and contextual alternates off, so a pair lays out as its two glyphs. */
const PAIR_FEATURES = { liga: false, clig: false, calt: false, rlig: false, kern: true };

/**
 * The kerning between the given code points in font units, as the font lays the pair out: candidates from its
 * tables, amounts from fontkit's layout of each pair (lookup order, flags and variations included). Sorted by first,
 * then second code point.
 */
export function fontKerningPairs(font: FontkitFont, codePoints: readonly number[]): KerningPair[] {
  const byGlyph = new Map<number, number[]>();
  for (const codePoint of codePoints) {
    const glyph = font.glyphForCodePoint(codePoint);
    byGlyph.set(glyph.id, [...(byGlyph.get(glyph.id) ?? []), codePoint]);
  }
  const result: KerningPair[] = [];
  for (const [firstGlyph, secondGlyph] of kerningCandidates(font, new Set(byGlyph.keys()))) {
    for (const first of byGlyph.get(firstGlyph) ?? []) {
      for (const second of byGlyph.get(secondGlyph) ?? []) {
        const run = font.layout(String.fromCodePoint(first, second), PAIR_FEATURES);
        if (run.glyphs.length !== 2 || run.glyphs[0]!.id !== firstGlyph || run.glyphs[1]!.id !== secondGlyph) continue;
        const amount = run.positions[0]!.xAdvance - run.glyphs[0]!.advanceWidth;
        if (amount) result.push({ first, second, amount });
      }
    }
  }
  return result.sort((a, b) => a.first - b.first || a.second - b.second);
}
