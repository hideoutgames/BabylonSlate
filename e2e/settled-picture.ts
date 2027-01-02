import { createHash } from "node:crypto";
import { expect, type Locator } from "@playwright/test";

export interface SettledPicture {
  hash: string;
  /** Pixels of pure red, and how far from the left, top, right and bottom edge of the picture the outermost ones are. */
  red: number;
  gaps: [number, number, number, number];
  /** How many different colors the picture has. */
  colors: number;
}

/** The game's picture with nothing of the page over it. A Preview Build's is in a frame, which stays. */
const shot = (canvas: Locator) => canvas.screenshot({ style: "*:not(canvas):not(iframe):not(:has(canvas, iframe)) { visibility: hidden !important; transition: none !important; }" });

/**
 * The game's picture in a window of this size, once it has settled there. `ownResolution`: the game draws at a
 * resolution of its own, so its canvas does not take the shape of the window.
 */
export async function settledPicture(canvas: Locator, width: number, height: number, { ownResolution = false } = {}): Promise<SettledPicture> {
  await canvas.page().setViewportSize({ width, height });
  // The game has drawn in its new size: frames passed in its own page since, and the canvas has the shape of its place.
  await canvas.evaluate(() => new Promise<void>((resolve) => { const next = (left: number) => { if (left === 0) resolve(); else requestAnimationFrame(() => next(left - 1)); }; next(5); }));
  if (!ownResolution) await expect.poll(() => canvas.evaluate((node: HTMLCanvasElement) => Math.abs(node.width / node.height - node.clientWidth / node.clientHeight) < 0.01), { timeout: 30_000 }).toBe(true);
  let last = "", picture: Buffer = Buffer.alloc(0);
  // Two pictures in a row that are the same.
  await expect.poll(async () => {
    picture = await shot(canvas);
    const now = createHash("sha1").update(picture).digest("hex"), same = now === last;
    last = now;
    return same;
  }, { timeout: 30_000 }).toBe(true);
  const counted = await canvas.evaluate(async (_node, source) => {
    const image = await createImageBitmap(await (await fetch(source)).blob()), copy = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    copy.drawImage(image, 0, 0);
    const { data } = copy.getImageData(0, 0, image.width, image.height), colors = new Set<number>();
    let red = 0, left = image.width, top = image.height, right = -1, bottom = -1;
    for (let at = 0; at < data.length; at += 4) {
      colors.add((data[at]! << 16) | (data[at + 1]! << 8) | data[at + 2]!);
      if (!(data[at]! > 200 && data[at + 1]! < 40 && data[at + 2]! < 40)) continue;
      const x = (at / 4) % image.width, y = Math.floor(at / 4 / image.width);
      red++; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
    }
    return { red, gaps: [left, top, image.width - 1 - right, image.height - 1 - bottom] as [number, number, number, number], colors: colors.size };
  }, `data:image/png;base64,${picture.toString("base64")}`);
  return { hash: last, ...counted };
}
