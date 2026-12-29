import type { Locator } from "@playwright/test";

/** A rectangle of a canvas as fractions of its width and height, from its top-left corner. */
export interface CanvasRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** How far each channel may be from the ink colour: one value for all three, or one per channel. */
export type InkTolerance = number | readonly [number, number, number];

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

/** The point (`x`, `y`) of a Scene Layer's Custom canvas (origin at the centre, y up) as fractions of a canvas the layer fills. */
export function layerPoint(x: number, y: number, layerWidth = 3200, layerHeight = 1800): { x: number; y: number } {
  return { x: (x + layerWidth / 2) / layerWidth, y: (layerHeight / 2 - y) / layerHeight };
}

/** The RGB (0–255) of one pixel of the canvas's last presented frame, at fractions of its width and height. */
export function colourAt(canvas: Locator, point: { x: number; y: number }): Promise<[number, number, number]> {
  return canvas.evaluate((node: HTMLCanvasElement, point) => {
    const copy = document.createElement("canvas");
    copy.width = node.width;
    copy.height = node.height;
    const context = copy.getContext("2d", { willReadFrequently: true })!;
    context.drawImage(node, 0, 0);
    const pixel = context.getImageData(Math.floor(point.x * copy.width), Math.floor(point.y * copy.height), 1, 1).data;
    return [pixel[0]!, pixel[1]!, pixel[2]!] as [number, number, number];
  }, point);
}

/** Whether `rgb` is plainly one primary: `channel` above 200, the other two below 60. */
export function isColour(rgb: readonly number[], channel: 0 | 1 | 2): boolean {
  return rgb[channel]! > 200 && rgb.every((value, index) => index === channel || value < 60);
}

/**
 * Counts the pixels of `rect` that show `ink` (RGB 0–255, each channel within `tolerance`), read from a copy of the
 * canvas's last presented frame. A layout rectangle says nothing about what was drawn; this reads what was.
 */
export function canvasInk(canvas: Locator, rect: CanvasRect, ink: readonly [number, number, number], tolerance: InkTolerance = 60): Promise<CanvasInk> {
  return inkRows(canvas, rect, ink, tolerance).then((rows) => ({ pixels: rows.pixels, ink: rows.counts.reduce((sum, count) => sum + count, 0) }));
}

/**
 * The separate bands of rows in `rect` that hold at least `minPerRow` pixels of `ink`: one per line of text, so a
 * column of labels counts its labels from what was drawn.
 */
export async function inkBands(canvas: Locator, rect: CanvasRect, ink: readonly [number, number, number], tolerance: InkTolerance, minPerRow = 2): Promise<number> {
  const { counts } = await inkRows(canvas, rect, ink, tolerance);
  let bands = 0, inBand = false;
  for (const count of counts) {
    const row = count >= minPerRow;
    if (row && !inBand) bands++;
    inBand = row;
  }
  return bands;
}

/** Each row's count of `ink` pixels in `rect`, top to bottom, and the rectangle's pixel count. */
function inkRows(canvas: Locator, rect: CanvasRect, ink: readonly [number, number, number], tolerance: InkTolerance): Promise<{ pixels: number; counts: number[] }> {
  const limits = typeof tolerance === "number" ? [tolerance, tolerance, tolerance] as const : tolerance;
  return canvas.evaluate((node: HTMLCanvasElement, [rect, ink, limits]) => {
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
    if (right <= left || bottom <= top) return { pixels: 0, counts: [] };
    const width = right - left;
    const data = context.getImageData(left, top, width, bottom - top).data;
    const counts: number[] = [];
    for (let row = 0; row < bottom - top; row++) {
      let count = 0;
      for (let at = row * width * 4; at < (row + 1) * width * 4; at += 4) {
        if (Math.abs(data[at]! - ink[0]) <= limits[0] && Math.abs(data[at + 1]! - ink[1]) <= limits[1] && Math.abs(data[at + 2]! - ink[2]) <= limits[2]) count++;
      }
      counts.push(count);
    }
    return { pixels: data.length / 4, counts };
  }, [rect, ink, limits] as const);
}

/**
 * Whether `rect` shows text drawn in `ink` over a background of another colour: some of its pixels are the text's
 * colour, as glyphs cover part of their box, but far from all of them, as a box filled with the colour would.
 */
export async function textDrawn(canvas: Locator, rect: CanvasRect, ink: readonly [number, number, number], tolerance: InkTolerance = 60): Promise<boolean> {
  const { pixels, ink: inked } = await canvasInk(canvas, rect, ink, tolerance);
  return pixels > 0 && inked >= Math.max(12, pixels * 0.01) && inked <= pixels * 0.8;
}

/** What the browser shows of a canvas, without the page's controls over it, and the engine's counters when it was taken. */
export interface CanvasPicture {
  png: Buffer;
  counters: Record<string, unknown>;
}

/** Takes the canvas's picture. `counters` reads what the test knows of the engine just before, for the message of `expectSamePicture`. */
export async function takePicture(canvas: Locator, counters: () => Promise<Record<string, unknown>>): Promise<CanvasPicture> {
  return { counters: await counters(), png: await canvasShot(canvas) };
}

/**
 * The canvas as the browser shows it, with everything the page draws over it hidden: every element that neither is nor
 * holds a canvas. A toolbar over a game is no part of its picture, and a browser may draw the same button one level
 * lighter the next time.
 */
export function canvasShot(canvas: Locator): Promise<Buffer> {
  return canvas.screenshot({ style: "*:not(canvas):not(:has(canvas)) { visibility: hidden !important; transition: none !important; }" });
}

/**
 * Fails unless both pictures of the canvas are equal byte for byte. The message says what a log alone can show of the
 * difference: how many pixels, where and by how much, what the page has over them (in neither picture), the counters of
 * both, and whether a picture taken after the failure still differs. That last one is for the message only: it never
 * makes the check pass.
 */
export async function expectSamePicture(canvas: Locator, before: CanvasPicture, after: CanvasPicture): Promise<void> {
  if (after.png.equals(before.png)) return;
  const found = await canvas.evaluate(async (node, sources) => {
    const [one, two] = await Promise.all(sources.map(async (source) => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(source), (char) => char.charCodeAt(0))], { type: "image/png" }));
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      return context.getImageData(0, 0, bitmap.width, bitmap.height);
    }));
    const { width, height } = one!;
    if (two!.width !== width || two!.height !== height) return { sizes: `${width}x${height} and ${two!.width}x${two!.height}` };
    const rgb = (image: ImageData, at: number) => [...image.data.subarray(at * 4, at * 4 + 3)];
    const differing: number[] = [], largest = [0, 0, 0];
    let left = width, top = height, right = -1, bottom = -1;
    for (let at = 0; at < width * height; at++) {
      const first = rgb(one!, at), second = rgb(two!, at);
      if (first.every((value, channel) => value === second[channel])) continue;
      differing.push(at);
      first.forEach((value, channel) => { largest[channel] = Math.max(largest[channel]!, Math.abs(value - second[channel]!)); });
      const x = at % width, y = Math.floor(at / width);
      left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    if (!differing.length) return { differing: 0, pixels: width * height };
    const samples = [0, Math.floor(differing.length / 2), differing.length - 1].map((index) => {
      const at = differing[index]!;
      return `(${at % width}, ${Math.floor(at / width)}) ${rgb(one!, at)} became ${rgb(two!, at)}`;
    });
    // Elements that take no pointer events, such as tooltips, show in the picture too.
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = "* { pointer-events: auto !important; }";
    const box = node.getBoundingClientRect();
    const over = (x: number, y: number) => {
      const stack = document.elementsFromPoint(box.left + ((x + 0.5) * box.width) / width, box.top + ((y + 0.5) * box.height) / height);
      const above = stack.slice(0, stack.includes(node) ? stack.indexOf(node) : undefined).map((element) => {
        const testId = element.getAttribute("data-testid"), role = element.getAttribute("role"), text = [...element.childNodes].filter((child) => child.nodeType === Node.TEXT_NODE).map((child) => child.textContent).join("").trim().slice(0, 60);
        return `${element.tagName.toLowerCase()}${testId ? ` #${testId}` : ""}${role ? ` role=${role}` : ""}${text ? ` "${text}"` : ""}`;
      });
      return above.join(" in ") || "the canvas alone";
    };
    const points = { centre: [(left + right) / 2, (top + bottom) / 2], "top left": [left, top], "top right": [right, top], "bottom left": [left, bottom], "bottom right": [right, bottom] };
    const page = Object.entries(points).map(([name, [x, y]]) => `${name}: ${over(x!, y!)}`);
    style.remove();
    return { differing: differing.length, pixels: width * height, box: `x ${left} to ${right}, y ${top} to ${bottom}`, largest, samples, page };
  }, [before.png.toString("base64"), after.png.toString("base64")]);
  const next = await canvasShot(canvas);
  throw new Error([
    `The canvas's two pictures differ${"sizes" in found ? ` in size: ${found.sizes}` : ` in ${found.differing} of ${found.pixels} pixels`}.`,
    ...("box" in found ? [
      `Where: ${found.box}. Largest difference in red, green and blue: ${found.largest!.join(", ")}.`,
      `Samples: ${found.samples!.join("; ")}.`,
      ...found.page!.map((line) => `Over the ${line}`),
    ] : []),
    `Counters before: ${JSON.stringify(before.counters)}`,
    `Counters after: ${JSON.stringify(after.counters)}`,
    `A picture taken now equals ${next.equals(before.png) ? "the first" : next.equals(after.png) ? "the second" : "neither"}.`,
  ].join("\n"));
}
