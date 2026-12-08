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

describe("Overflow Policy Ellipsis", () => {
  /** A 10 px glyph layout with Ellipsis in a box `wrapWidth` × `wrapHeight` px, lines breaking at `lineWrap` (0 never). */
  const cut = (text: string, box: { wrapWidth: number; wrapHeight?: number; lineWrap?: number }, extra: { rich?: boolean; alignment?: "left" | "center" | "right"; overflowPolicy?: "overflow" | "clip" | "ellipsis" } = {}): Text2DLayout => layoutText2D({
    text, rich: extra.rich ?? false, size: 20, color: [1, 1, 1], alignment: extra.alignment ?? "left", wrapWidth: box.wrapWidth, wrapHeight: box.wrapHeight,
    lineWrap: box.lineWrap, overflowPolicy: extra.overflowPolicy ?? "ellipsis", bold: false, italic: false, underline: false,
    outline: 0, outlineColor: [0, 0, 0], pixelsPerUnit: 100, metrics,
  });

  it("cuts a line wider than its box at a glyph so the kept part and the ellipsis fit", () => {
    const layout = cut("abcdefgh", { wrapWidth: 45, lineWrap: 0 });
    expect(lines(layout)).toEqual(["abc…"]);
    expect(widths(layout)).toEqual([0.4]);
    // Breaking whitespace before the cut is dropped.
    expect(lines(cut("ab cdef", { wrapWidth: 40, lineWrap: 0 }))).toEqual(["ab…"]);
  });

  it("leaves a line that fits alone, an exact fit included, and never cuts with Overflow or Clip", () => {
    expect(lines(cut("abc", { wrapWidth: 50, lineWrap: 0 }))).toEqual(["abc"]);
    expect(lines(cut("abcde", { wrapWidth: 50, lineWrap: 0 }))).toEqual(["abcde"]);
    // Just short of the line's width, the line is cut, and "abcd…" fits exactly.
    expect(lines(cut("abcdef", { wrapWidth: 50, lineWrap: 0 }))).toEqual(["abcd…"]);
    for (const overflowPolicy of ["overflow", "clip"] as const) {
      expect(lines(cut("abcdefgh", { wrapWidth: 45, lineWrap: 0 }, { overflowPolicy }))).toEqual(["abcdefgh"]);
    }
  });

  it("keeps the lines a short box holds, ending the last with an ellipsis, and drops the rest", () => {
    // Three 10 px lines in a 20 px box: "cd" plus the ellipsis would pass 20 px, so "c…".
    const layout = cut("ab cd ef", { wrapWidth: 20, wrapHeight: 20 });
    expect(lines(layout)).toEqual(["ab", "c…"]);
    expect(layout.height).toBeCloseTo(0.2);
    // A box shorter than one line keeps the first.
    expect(lines(cut("ab cd ef", { wrapWidth: 40, wrapHeight: 5 }))).toEqual(["ab…"]);
    // Every line fitting changes nothing.
    expect(lines(cut("ab cd ef", { wrapWidth: 20, wrapHeight: 30 }))).toEqual(["ab", "cd", "ef"]);
  });

  it("gives the ellipsis the style of the last kept glyph, and drops an image that does not fit", () => {
    const styled = cut("ab[color=#ff0000]cdef[/color]", { wrapWidth: 40, lineWrap: 0 }, { rich: true });
    expect(lines(styled)).toEqual(["abc…"]);
    const ellipsis = styled.items.find((item) => item.ch === "…")!;
    expect(ellipsis.style.color).toEqual([1, 0, 0]);
    expect(cut("[color=#ff0000]ab[/color]cdef", { wrapWidth: 30, lineWrap: 0 }, { rich: true }).items.find((item) => item.ch === "…")!.style.color).toEqual([1, 0, 0]);
    // A 20 px image would leave no room for the ellipsis in 40 px: it goes with what follows it.
    expect(lines(cut("ab[img=icon size=20]cd", { wrapWidth: 40, lineWrap: 0 }, { rich: true }))).toEqual(["ab…"]);
    expect(lines(cut("a[img=icon size=20]cd", { wrapWidth: 40, lineWrap: 0 }, { rich: true }))).toEqual(["a#…"]);
  });

  it("aligns the cut line in the box", () => {
    // "abc…" is 40 px in a 45 px box: right-aligned, the ellipsis ends at the box's right edge.
    const right = cut("abcdefgh", { wrapWidth: 45, lineWrap: 0 }, { alignment: "right" });
    const ellipsis = right.items.find((item) => item.ch === "…")!;
    expect(ellipsis.x + ellipsis.width / 2).toBeCloseTo(0.225);
    const centred = cut("abcdefgh", { wrapWidth: 45, lineWrap: 0 }, { alignment: "center" });
    expect(centred.items[0]!.x - centred.items[0]!.width / 2).toBeCloseTo(-0.2);
  });

  it("never reveals a cut glyph: the ellipsis shares the reveal index of the last kept one", () => {
    const layout = cut("abcdefgh", { wrapWidth: 45, lineWrap: 0 });
    expect(layout.revealCount).toBe(8);
    expect(layout.items.map((item) => item.index)).toEqual([0, 1, 2, 2]);
    // Once "c" has started its line takes its whole width, the ellipsis included; before, the pen after "b".
    expect(text2DRevealedExtent(layout, 3).width).toBeCloseTo(0.4);
    expect(text2DRevealedExtent(layout, 2).width).toBeCloseTo(0.2);
    // Started past the cut changes nothing more.
    expect(text2DRevealedExtent(layout, 8).width).toBeCloseTo(0.4);
  });

  it("breaks lines at their line wrap, not their box, when the two differ", () => {
    expect(lines(cut("abcdefgh", { wrapWidth: 45, lineWrap: 0 }, { overflowPolicy: "overflow" }))).toEqual(["abcdefgh"]);
    expect(lines(cut("ab cd ef", { wrapWidth: 100, lineWrap: 30 }, { overflowPolicy: "overflow" }))).toEqual(["ab", "cd", "ef"]);
  });
});
