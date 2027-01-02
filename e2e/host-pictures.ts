import { expect, type Page, type TestInfo } from "@playwright/test";
import { HOSTS, type GameHost, type HostName } from "./four-hosts";

/**
 * For a script (`onEvent`): `await stage("name")` says that a picture of that name stands, and waits for the test to have
 * it; `await frozenAt(seconds)` stops game time there, and with it waves and everything that moves by it, at the same
 * moment in every host: it goes slower the nearer it is, so that no frame, however long, goes past it; `await
 * quality(request)` changes the rendering and waits until the view draws with it.
 */
export const STAGES = `
const stage = async (name) => { say("stage", name); while (!ctx.isKeyDown("KeyN")) await ctx.delayOneTick(); say("stage", name + " taken"); while (ctx.isKeyDown("KeyN")) await ctx.delayOneTick(); };
const frozenAt = async (seconds) => { for (let left; (left = seconds - ctx.getGameTimeSeconds()) > 1e-9; await ctx.delayOneTick()) ctx.setTimeDilation(Math.min(1, left / 0.1)); ctx.setTimeDilation(0); };
const quality = async (request) => { const { status, message, revision } = ctx.requestScalability(request); if (status === "failed" || status === "unsupported") say("refused", message); do await ctx.delayOneTick(); while (!(ctx.getScalability().appliedRevision >= revision)); };
const named = (name) => ctx.getAllActorsOfClass("Actor").find((actor) => actor.getVariable("name") === name);
`;

/** The game's picture with nothing of the page over it. A Preview Build's is in a frame, which stays. */
const shot = ({ canvas }: GameHost) => canvas.screenshot({ style: "*:not(canvas):not(iframe):not(:has(canvas, iframe)) { visibility: hidden !important; transition: none !important; }" });

/** Counts the frames in which a page or a frame in it draws, for `frames` of `showStages`. Before the page is opened. */
export const countFrames = (page: Page) => page.addInitScript(() => {
  const counted = window as typeof window & { __drawnFrames?: number }, context = WebGL2RenderingContext.prototype;
  let drew = false;
  for (const name of ["drawElements", "drawElementsInstanced", "drawArrays"] as const) {
    const draw = context[name] as (...args: unknown[]) => void;
    Object.assign(context, { [name]: function (this: WebGL2RenderingContext, ...args: unknown[]) { drew = true; draw.apply(this, args); } });
  }
  counted.__drawnFrames = 0;
  const next = () => { if (drew) counted.__drawnFrames! += 1; drew = false; requestAnimationFrame(next); };
  requestAnimationFrame(next);
});

/** The picture once it holds still: two in a row that are the same, after `frames` more were drawn. */
export async function settledPicture(host: GameHost, frames = 0): Promise<Buffer> {
  if (frames) {
    const drawn = () => host.canvas.evaluate(() => (window as typeof window & { __drawnFrames?: number }).__drawnFrames!), from = await drawn();
    await expect.poll(drawn, { timeout: 60_000 }).toBeGreaterThanOrEqual(from + frames);
  }
  let last: Buffer = Buffer.alloc(0);
  await expect.poll(async () => { const now = await shot(host), same = now.equals(last); last = now; return same; }, { timeout: 60_000, intervals: [250] }).toBe(true);
  return last;
}

/** Lets the script go on from stage `name`. The key is down until the game has seen it: a frame can take longer than a short press. */
export async function nextStage(host: GameHost, name: string): Promise<void> {
  await host.canvas.focus();
  await host.page.keyboard.down("n");
  await expect(host.said("stage")).toHaveText(`stage: ${name} taken`, { timeout: 60_000 });
  await host.page.keyboard.up("n");
}

/** What one host showed: a picture for each stage, and the lines that the game and the engine printed. */
export interface Shown { pictures: Record<string, Buffer>; lines: string[] }

/** Takes a picture of each of `stages`, at each of `sizes` of the window (only `resized` of them, where given: the others at the first), and then the lines under `keys`. `frames`: how many a stage draws before it shows what it will. A heavy game is drawn in a small one: in software each pixel costs. */
export async function showStages(host: GameHost, stages: readonly string[], { keys = [], sizes = [[1280, 720]], resized = stages, frames = {} }: { keys?: readonly string[]; sizes?: readonly (readonly [number, number])[]; resized?: readonly string[]; frames?: Readonly<Record<string, number>> } = {}): Promise<Shown> {
  const { page } = host, pictures: Shown["pictures"] = {}, warnings = new Set<string>();
  const hear = (message: { type(): string; text(): string }) => { if (["warning", "error"].includes(message.type())) warnings.add(message.text().split("\n")[0]!.slice(0, 300)); };
  page.on("console", hear);
  try {
    for (const name of stages) {
      await expect(host.said("stage")).toHaveText(`stage: ${name}`, { timeout: 90_000 });
      for (const [width, height] of resized.includes(name) ? sizes : sizes.slice(0, 1)) {
        await page.setViewportSize({ width, height });
        pictures[sizes.length > 1 ? `${name} ${width}x${height}` : name] = await settledPicture(host, frames[name]);
      }
      await nextStage(host, name);
    }
    await expect(host.said("stage")).toHaveText("stage: done", { timeout: 90_000 });
    const lines: string[] = [];
    for (const key of keys) lines.push(...await host.said(key).allInnerTexts());
    return { pictures, lines: [...lines, ...[...warnings].filter((line) => /\[render\]|\[haptic|shader|GL_INVALID|WebGL/i.test(line)).sort()] };
  } finally {
    page.off("console", hear);
    await page.setViewportSize({ width: 1280, height: 720 });
  }
}

/** Counts the pixels in which two pictures differ, by how much at most, and where. */
const apart = (page: Page, one: Buffer, other: Buffer) => page.evaluate(async (pictures) => {
  const [a, b] = await Promise.all(pictures.map(async (picture) => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(picture), (char) => char.charCodeAt(0))], { type: "image/png" }));
    const context = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  }));
  if (a!.width !== b!.width || a!.height !== b!.height) return `${a!.width}x${a!.height} against ${b!.width}x${b!.height}`;
  let count = 0, most = 0, left = a!.width, top = a!.height, right = 0, bottom = 0;
  for (let at = 0; at < a!.data.length; at += 4) {
    const off = Math.max(...[0, 1, 2].map((channel) => Math.abs(a!.data[at + channel]! - b!.data[at + channel]!)));
    if (!off) continue;
    const x = (at / 4) % a!.width, y = Math.floor(at / 4 / a!.width);
    count += 1; most = Math.max(most, off); left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  return count ? `${count} pixels, by ${most} at most, within ${left},${top} to ${right},${bottom}` : "";
}, [one.toString("base64"), other.toString("base64")]);

/** Every host shows the pictures that Play shows, to the pixel, and prints the same lines. The pictures are kept with the test's results. */
export async function expectSameShown(page: Page, info: TestInfo, found: Record<HostName, Shown>): Promise<void> {
  await page.goto("about:blank");
  const { writeFile } = await import("node:fs/promises"), differences: Record<string, string> = {};
  for (const host of HOSTS) for (const [stage, picture] of Object.entries(found[host].pictures)) {
    await writeFile(info.outputPath(`${stage.replace(/\W+/g, "-")} in ${host}.png`), picture);
    const off = await apart(page, found.Play.pictures[stage]!, picture);
    if (off) differences[`${stage}, Play against ${host}`] = off;
  }
  expect({ differences, lines: Object.fromEntries(HOSTS.map((host) => [host, found[host].lines])) })
    .toEqual({ differences: {}, lines: Object.fromEntries(HOSTS.map((host) => [host, found.Play.lines])) });
}
