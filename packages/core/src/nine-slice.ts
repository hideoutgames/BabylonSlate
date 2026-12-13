import { OVERLAY_SURFACE_SIZE } from "./overlay-slot";

export type OverlayNineSliceCell = {
  x: number;
  y: number;
  width: number;
  height: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
};

export type OverlayNineSliceOptions = {
  destWidth: number;
  destHeight: number;
  srcWidthPx: number;
  srcHeightPx: number;
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
};

/** An authored margin is a 0–1 fraction of the source texture edge; values above 1 clamp to the whole edge. */
export function overlayPanelMarginToPx(margin: number, srcPx: number): number {
  if (!Number.isFinite(margin) || margin <= 0) return 0;
  return Math.min(margin, 1) * (srcPx > 0 ? srcPx : 0);
}

/**
 * Clamp a pair of opposite margins to `[0, max]` each, then shrink both in
 * proportion when together they exceed `max`.
 */
function fitMarginPair(first: number, second: number, max: number): [number, number] {
  const limit = Math.max(0, max);
  const clamp = (value: number) => (!Number.isFinite(value) || value <= 0 ? 0 : Math.min(value, limit));
  let a = clamp(first);
  let b = clamp(second);
  if (a + b > limit) {
    const scale = limit / (a + b);
    a *= scale;
    b *= scale;
  }
  return [a, b];
}

/**
 * A 2D Panel's destination scale: the scale it draws its `OVERLAY_SURFACE_SIZE` square at (`overlayPanelDestSize`
 * gives the size in layer units).
 */
export function overlayPanelDestFromScale(
  scaleX: number,
  scaleY: number,
): { destWidth: number; destHeight: number } {
  return {
    destWidth: Number.isFinite(scaleX) && Math.abs(scaleX) > 0 ? Math.abs(scaleX) : 1,
    destHeight: Number.isFinite(scaleY) && Math.abs(scaleY) > 0 ? Math.abs(scaleY) : 1,
  };
}

/** The size, in layer units (design pixels), a 2D Panel draws at its destination scale. */
export function overlayPanelDestSize(dest: { destWidth: number; destHeight: number }): { width: number; height: number } {
  return { width: dest.destWidth * OVERLAY_SURFACE_SIZE, height: dest.destHeight * OVERLAY_SURFACE_SIZE };
}

/**
 * A 2D Panel's destination scale: the scale its layout says it draws at (`layoutDestWidth`/`layoutDestHeight`, its
 * laid-out world scale, set for a slotted panel, whose local scale cancels its parent's), else its actor's scale.
 */
export function overlayPanelDest(
  properties: Readonly<Record<string, unknown>>,
  scaleX: number,
  scaleY: number,
): { destWidth: number; destHeight: number } {
  const width = properties.layoutDestWidth, height = properties.layoutDestHeight;
  return overlayPanelDestFromScale(typeof width === "number" ? width : scaleX, typeof height === "number" ? height : scaleY);
}

/**
 * 9 cells in row-major order from the bottom left (positions y up), with the engine's UVs: V = 0 at the top, so the
 * bottom row samples the source's bottom (V near 1) and the Top margin the top of the source.
 */
export function overlayNineSliceCells(
  options: OverlayNineSliceOptions,
): OverlayNineSliceCell[] {
  const destW = options.destWidth > 0 ? options.destWidth : 1;
  const destH = options.destHeight > 0 ? options.destHeight : 1;
  const srcW = options.srcWidthPx > 0 ? options.srcWidthPx : destW;
  const srcH = options.srcHeightPx > 0 ? options.srcHeightPx : destH;
  // Source slices in texture pixels; the texture coordinates come from these.
  const [srcLeft, srcRight] = fitMarginPair(
    overlayPanelMarginToPx(options.marginLeft, srcW),
    overlayPanelMarginToPx(options.marginRight, srcW),
    srcW,
  );
  const [srcBottom, srcTop] = fitMarginPair(
    overlayPanelMarginToPx(options.marginBottom, srcH),
    overlayPanelMarginToPx(options.marginTop, srcH),
    srcH,
  );
  // Corners keep their pixel size (one design pixel per texel) and squeeze, never crop, on a smaller panel.
  const [left, right] = fitMarginPair(srcLeft, srcRight, destW);
  const [bottom, top] = fitMarginPair(srcBottom, srcTop, destH);
  const centerW = destW - left - right;
  const centerH = destH - bottom - top;
  const uLeft = srcLeft / srcW;
  const uRight = srcRight / srcW;
  const vBottom = srcBottom / srcH;
  const vTop = srcTop / srcH;
  const xs = [-destW / 2, -destW / 2 + left, destW / 2 - right];
  const ys = [-destH / 2, -destH / 2 + bottom, destH / 2 - top];
  const widths = [left, centerW, right];
  const heights = [bottom, centerH, top];
  const us = [0, uLeft, 1 - uRight, 1];
  // V at each row edge, bottom to top: 1 at the bottom edge, 0 at the top.
  const vs = [1, 1 - vBottom, vTop, 0];
  const cells: OverlayNineSliceCell[] = [];
  for (let row = 0; row < 3; row += 1) {
    for (let col = 0; col < 3; col += 1) {
      cells.push({
        x: xs[col]!,
        y: ys[row]!,
        width: widths[col]!,
        height: heights[row]!,
        u0: us[col]!,
        v0: vs[row]!,
        u1: us[col + 1]!,
        v1: vs[row + 1]!,
      });
    }
  }
  return cells;
}

export type OverlayNineSliceSourceFractions = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

/** Pixel-margin splits on the source image (CSS Y: top of PNG is 0). */
export function overlayNineSliceSourceFractions(options: {
  srcWidthPx: number;
  srcHeightPx: number;
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
}): OverlayNineSliceSourceFractions {
  const srcW = options.srcWidthPx > 0 ? options.srcWidthPx : 1;
  const srcH = options.srcHeightPx > 0 ? options.srcHeightPx : 1;
  const [left, right] = fitMarginPair(
    overlayPanelMarginToPx(options.marginLeft, srcW),
    overlayPanelMarginToPx(options.marginRight, srcW),
    srcW,
  );
  const [top, bottom] = fitMarginPair(
    overlayPanelMarginToPx(options.marginTop, srcH),
    overlayPanelMarginToPx(options.marginBottom, srcH),
    srcH,
  );
  return {
    left: left / srcW,
    right: 1 - right / srcW,
    top: top / srcH,
    bottom: 1 - bottom / srcH,
  };
}
