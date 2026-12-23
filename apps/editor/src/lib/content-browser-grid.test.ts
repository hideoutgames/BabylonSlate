import { describe, expect, it } from "vitest";
import {
  CONTENT_BROWSER_GRID_GAP_PX,
  CONTENT_BROWSER_GRID_PAD_PX,
  CONTENT_BROWSER_TILE_WIDTH_PX,
  contentBrowserColumnCount,
  contentBrowserTileStyle,
} from "./content-browser-grid";

/** A `calc()` of the pane's width, in pixels. */
function pixels(value: string, paneWidth: number): number {
  const expression = value.replaceAll("calc", "").replaceAll("100%", String(paneWidth)).replaceAll("px", "");
  expect(expression).toMatch(/^[-+*/(). \d]+$/);
  return Function(`return ${expression}`)() as number;
}

describe("contentBrowserTileStyle", () => {
  it.each([320, 390, 700, 961])("fills a %ipx pane from edge to edge, no tile narrower than the narrowest", (paneWidth) => {
    const columns = contentBrowserColumnCount(paneWidth);
    const tiles = Array.from({ length: columns }, (_, index) => {
      const style = contentBrowserTileStyle(index, columns);
      return { left: pixels(style.left, paneWidth), width: pixels(style.width, paneWidth) };
    });
    expect(tiles[0]!.left).toBeCloseTo(CONTENT_BROWSER_GRID_PAD_PX);
    for (let index = 1; index < columns; index += 1)
      expect(tiles[index]!.left - tiles[index - 1]!.left - tiles[index - 1]!.width).toBeCloseTo(CONTENT_BROWSER_GRID_GAP_PX);
    expect(tiles.at(-1)!.left + tiles.at(-1)!.width).toBeCloseTo(paneWidth - CONTENT_BROWSER_GRID_PAD_PX);
    expect(tiles[0]!.width).toBeGreaterThanOrEqual(CONTENT_BROWSER_TILE_WIDTH_PX);
  });
});
