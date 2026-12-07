import { describe, expect, it } from "vitest";
import { layoutText2D, text2DRevealedExtent, type GlyphMetricsProvider, type Text2DLayout } from "./text2d-layout";

/** Every glyph 0.1 units wide and high (10 px at 100 Pixels Per Unit, size 20); an image is as wide as its size. */
const metrics: GlyphMetricsProvider = {
  measureGlyph: (_ch, style) => ({ width: style.size / 200, height: style.size / 200, bearingX: 0, bearingY: 0, advance: style.size / 200, source: "bitmap" }),
  measureImage: (_guid, size) => ({ width: size / 100, height: size / 100 }),
};
const lay = (text: string, wrapWidth: number, rich = false, extra: { underline?: boolean; separateUnderlines?: boolean } = {}): Text2DLayout => layoutText2D({
  text, rich, size: 20, color: [1, 1, 1], alignment: "left", wrapWidth, bold: false, italic: false, underline: extra.underline ?? false,
  outline: 0, outlineColor: [0, 0, 0], pixelsPerUnit: 100, metrics, separateUnderlines: extra.separateUnderlines,
});
/** Each line's characters (an image as `#`), top first. */
const lines = (layout: Text2DLayout) => layout.lines.map((_, line) =>
  layout.items.filter((item) => item.line === line && item.kind !== "underline").map((item) => item.kind === "image" ? "#" : item.ch).join(""));
const widths = (layout: Text2DLayout) => layout.lines.map((line) => Math.round(line.width * 1000) / 1000);

describe("word wrap", () => {
  it("moves a word that would pass the wrap width whole to the next line", () => {
    // 70 px holds "Start A" (7 glyphs); "New" would pass it.
    const layout = lay("Start A New Game", 70);
    expect(lines(layout)).toEqual(["Start A", "New", "Game"]);
    expect(lines(lay("Start A New Game", 80))).toEqual(["Start A", "New Game"]);
  });

  it("consumes the whitespace at a wrap break: it ends neither line nor counts in its width", () => {
    const layout = lay("ab   cd", 30);
    expect(lines(layout)).toEqual(["ab", "cd"]);
    expect(widths(layout)).toEqual([0.2, 0.2]);
    // A space that is itself past the edge ends the line too.
    expect(lines(lay("abc def", 30))).toEqual(["abc", "def"]);
    expect(widths(lay("abc def", 30))).toEqual([0.3, 0.3]);
  });

  it("breaks a word wider than the wrap width glyph by glyph", () => {
    expect(lines(lay("abcdefgh", 30))).toEqual(["abc", "def", "gh"]);
    expect(lines(lay("ab abcdefgh", 50))).toEqual(["ab", "abcde", "fgh"]);
  });

  it("keeps explicit line breaks, with the spaces around them, and never breaks at its own width", () => {
    expect(lines(lay(" ab \n cd", 0))).toEqual([" ab ", " cd"]);
    expect(widths(lay(" ab \n cd", 0))).toEqual([0.4, 0.3]);
    expect(lines(lay("ab cd\nef gh", 50))).toEqual(["ab cd", "ef gh"]);
    // A width equal to the text's own lines (a Fill cell around natural text) breaks nothing.
    const natural = lay("Start A New Game", 0).width * 100;
    expect(lines(lay("Start A New Game", natural))).toEqual(["Start A New Game"]);
  });

  it("finds no break inside a word for a style change or span, and breaks on either side of an inline image", () => {
    expect(lines(lay("ab [b]c[/b][color=red]de[/color] fg", 50, true))).toEqual(["ab", "cde", "fg"]);
    // A 20 px image is its own unit: the line breaks before it, then after it.
    expect(lines(lay("abc[img=icon size=20]def", 40, true))).toEqual(["abc", "#", "def"]);
    expect(lines(lay("ab[img=icon size=20]cdef", 50, true))).toEqual(["ab#", "cdef"]);
  });

  it("keeps underlines on each line's words, the consumed space under neither", () => {
    const layout = lay("ab cd", 30, false, { underline: true });
    const underlines = layout.items.filter((item) => item.kind === "underline");
    expect(underlines.map((item) => [item.line, Math.round(item.width * 1000) / 1000])).toEqual([[0, 0.2], [1, 0.2]]);
    const separate = lay("ab cd", 30, false, { underline: true, separateUnderlines: true });
    expect(separate.items.filter((item) => item.kind === "underline").map((item) => item.line)).toEqual([0, 0, 1, 1]);
  });

  it("reveals into the whole text's lines: a word that is still typing out already sits on its own line", () => {
    const layout = lay("ab cdef", 50);
    expect(lines(layout)).toEqual(["ab", "cdef"]);
    // "ab c" started: the second line has begun, one glyph of it.
    expect(text2DRevealedExtent(layout, 4)).toEqual({ width: 0.2, height: 0.2 });
    // Every line's glyphs keep their line and pen however few have started.
    const cdef = layout.items.filter((item) => item.line === 1);
    expect(cdef.map((item) => Math.round(item.advanceEnd * 1000) / 1000)).toEqual([0.1, 0.2, 0.3, 0.4]);
  });
});
