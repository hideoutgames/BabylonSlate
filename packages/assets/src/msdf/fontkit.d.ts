/** The part of fontkit 3's API the MSDF atlas generator reads (the package ships no types). */
declare module "fontkit/core" {
  export type FontkitPathCommand = { command: "moveTo" | "lineTo" | "quadraticCurveTo" | "bezierCurveTo" | "closePath"; args: number[] };
  export interface FontkitGlyph {
    id: number;
    advanceWidth: number;
    path: { commands: FontkitPathCommand[] };
  }
  export interface FontkitFont {
    type: string;
    familyName: string | null;
    unitsPerEm: number;
    ascent: number;
    descent: number;
    lineGap: number;
    characterSet: number[];
    variationAxes: Record<string, { name: string; min: number; default: number; max: number }>;
    directory: { tables: Record<string, unknown> };
    /** The parsed GPOS table, read through runtime checks (`msdf-kerning.ts`). */
    GPOS?: unknown;
    /** The parsed legacy kern table. */
    kern?: unknown;
    hasGlyphForCodePoint(codePoint: number): boolean;
    glyphForCodePoint(codePoint: number): FontkitGlyph;
    getVariation(settings: Record<string, number>): FontkitFont;
    layout(text: string, features?: string[] | Record<string, boolean>): { glyphs: FontkitGlyph[]; positions: Array<{ xAdvance: number; xOffset: number }> };
  }
  export function create(buffer: Uint8Array, postscriptName?: string): FontkitFont;
  export function registerFormat(format: unknown): void;
}

declare module "fontkit/formats/TTFFont" {
  export const TTFFont: unknown;
}

declare module "fontkit/formats/WOFFFont" {
  export const WOFFFont: unknown;
}

declare module "fontkit/formats/WOFF2Font" {
  export const WOFF2Font: unknown;
}
