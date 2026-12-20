import type { Locator } from "@playwright/test";

/** A rectangle of a canvas as fractions of its width and height, from its top-left corner. */
export interface CanvasRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** What a canvas draws in a rectangle: its pixels, and how many are within `tolerance` of the ink colour on every channel. */
export interface CanvasInk {
  pixels: number;
  ink: number;
}

/**
 * The rectangle of a Scene Layer element on a Play or viewport canvas the layer fills, from where it sits on the layer's
 * Custom canvas (`layerWidth` × `layerHeight` px, origin at the centre, y up): centred at (`x`, `y`) and `width` ×
 * `height` layer px.
 */
export function layerRect(x: number, y: number, width: number, height: number, layerWidth = 3200, layerHeight = 1800): CanvasRect {
  return {
    left: (x - width / 2 + layerWidth / 2) / layerWidth,
    right: (x + width / 2 + layerWidth / 2) / layerWidth,
    top: (layerHeight / 2 - y - height / 2) / layerHeight,
    bottom: (layerHeight / 2 - y + height / 2) / layerHeight,
  };
}

/**
 * Counts the pixels of `rect` that show `ink` (RGB 0–255, each channel within `tolerance`), read from a copy of the
 * canvas's last presented frame. A layout rectangle says nothing about what was drawn; this reads what was.
 */
export function canvasInk(canvas: Locator, rect: CanvasRect, ink: readonly [number, number, number], tolerance = 60): Promise<CanvasInk> {
  return canvas.evaluate((node: HTMLCanvasElement, [rect, ink, tolerance]) => {
    // Read a copy: reading the view canvas itself would change how the browser backs it.
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(node, 0, 0);
    const left = Math.max(0, Math.floor(rect.left * copy.width));
    const top = Math.max(0, Math.floor(rect.top * copy.height));
    const right = Math.min(copy.width, Math.ceil(rect.right * copy.width));
    const bottom = Math.min(copy.height, Math.ceil(rect.bottom * copy.height));
    if (right <= left || bottom <= top) return { pixels: 0, ink: 0 };
    const data = context.getImageData(left, top, right - left, bottom - top).data;
    let count = 0;
    for (let at = 0; at < data.length; at += 4) {
      if (Math.abs(data[at]! - ink[0]) <= tolerance && Math.abs(data[at + 1]! - ink[1]) <= tolerance && Math.abs(data[at + 2]! - ink[2]) <= tolerance) count++;
    }
    return { pixels: data.length / 4, ink: count };
  }, [rect, ink, tolerance] as const);
}

/**
 * Whether `rect` shows text drawn in `ink` over a background of another colour: some of its pixels are the text's
 * colour, as glyphs cover part of their box, but far from all of them, as a box filled with the colour would.
 */
export async function textDrawn(canvas: Locator, rect: CanvasRect, ink: readonly [number, number, number], tolerance = 60): Promise<boolean> {
  const { pixels, ink: inked } = await canvasInk(canvas, rect, ink, tolerance);
  return pixels > 0 && inked >= Math.max(12, pixels * 0.01) && inked <= pixels * 0.8;
}
