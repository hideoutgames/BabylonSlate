import { expect, test } from "@playwright/test";
import type { runSpriteOrderProof, SpriteOrderLook, SpriteOrderRequest } from "../apps/editor/src/testing/sprite-order-proof";
import type { runWorldSpriteBatchingProof } from "../apps/editor/src/testing/world-sprite-batching-proof";
import { encodeRgbaPng } from "../packages/render/src/png-encode";
import { SOFTWARE_GL_ARGS } from "./software-gl";

test.use({ launchOptions: { args: SOFTWARE_GL_ARGS } });

type Proof = typeof runWorldSpriteBatchingProof;

/** Pixels with a channel that differs by more than `by`, and the first few of them. */
function differences(a: number[], b: number[], width: number, by = 0) {
  const first: string[] = [];
  let count = 0;
  for (let pixel = 0; pixel < a.length / 4; pixel += 1) {
    let same = true;
    for (let channel = 0; channel < 4; channel += 1) if (Math.abs(a[pixel * 4 + channel]! - b[pixel * 4 + channel]!) > by) same = false;
    if (same) continue;
    count += 1;
    if (first.length < 8) first.push(`(${pixel % width}, ${Math.floor(pixel / width)}): ${a.slice(pixel * 4, pixel * 4 + 4)} vs ${b.slice(pixel * 4, pixel * 4 + 4)}`);
  }
  return { count, first };
}

test("batched Play world sprites draw the same image as each sprite drawn alone, in fewer draws", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type()) &&
      /shader|VALIDATE_STATUS|GL_INVALID|ERROR: 0:|context lost|fatal error/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&worldSpriteBatchingProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __worldSpriteBatchingProof?: unknown }).__worldSpriteBatchingProof === "function");
  const run = (batching: boolean) => page.evaluate((batching) =>
    (window as unknown as { __worldSpriteBatchingProof: Proof }).__worldSpriteBatchingProof(batching), batching);
  const batched = await run(true);
  const unbatched = await run(false);
  const report = (["still", "moved"] as const).map((name) => ({
    name,
    draws: { batched: batched[name].draws, unbatched: unbatched[name].draws },
    batches: { batches: batched[name].batches, sprites: batched[name].batched, unbatched: unbatched[name].batches },
    differences: differences(unbatched[name].pixels, batched[name].pixels, batched.width),
  }));
  await testInfo.attach("world-sprite-batching", { body: JSON.stringify({ renderer: batched.renderer, report }, null, 2), contentType: "application/json" });
  for (const name of ["still", "moved"] as const) {
    for (const [label, result] of [["batched", batched], ["unbatched", unbatched]] as const) {
      await testInfo.attach(`${name}-${label}.png`, {
        body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result[name].pixels))), contentType: "image/png",
      });
    }
  }
  expect(errors).toEqual([]);
  for (const entry of report) {
    // Exactly the same image, every channel of every pixel.
    expect(entry.differences, entry.name).toEqual({ count: 0, first: [] });
    // Batching drew: sprites through batches (the caster on its own), in fewer draws; off, none.
    expect(entry.batches.sprites, entry.name).toBeGreaterThan(5);
    expect(entry.batches.unbatched, entry.name).toBe(0);
    expect(entry.draws.batched, entry.name).toBeLessThan(entry.draws.unbatched);
  }
  // The sprites drew: the frame is not the clear colour alone.
  const clear = batched.still.pixels.slice(0, 4);
  expect(batched.still.pixels.filter((_, index) => index % 4 === 0 && Math.abs(batched.still.pixels[index]! - clear[0]!) > 20).length)
    .toBeGreaterThan(batched.width * batched.height / 50);
});

test("a see-through sprite right under an opaque one of its Z-Order does not show", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&worldSpriteBatchingProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __worldSpriteBatchingProof?: unknown }).__worldSpriteBatchingProof === "function");
  const draws: Record<string, number> = {};
  for (const batching of [true, false]) {
    const run = (hidden: boolean) => page.evaluate(([batching, hidden]) =>
      (window as unknown as { __worldSpriteBatchingProof: Proof }).__worldSpriteBatchingProof(batching!, false, hidden), [batching, hidden]);
    const without = await run(false), hidden = await run(true);
    for (const name of ["still", "moved"] as const) {
      draws[`${name}, ${batching ? "batched" : "unbatched"}, without`] = without[name].draws;
      draws[`${name}, ${batching ? "batched" : "unbatched"}, hidden`] = hidden[name].draws;
      expect(differences(without[name].pixels, hidden[name].pixels, without.width), `${name}, batching ${batching}`).toEqual({ count: 0, first: [] });
    }
  }
  await testInfo.attach("draws", { body: JSON.stringify(draws, null, 2), contentType: "application/json" });
  expect(errors).toEqual([]);
});

for (const look of ["unlit", "lights2d", "shadows", "pixelArt"] as SpriteOrderLook[]) {
  test(`see-through sprites and tilemaps show among opaque ones of their Z-Order as if each had its own: ${look}`, async ({ page }, testInfo) => {
    test.setTimeout(240_000);
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto("/?test=1&spriteOrderProof=1");
    await page.waitForFunction(() => typeof (window as unknown as { __spriteOrderProof?: unknown }).__spriteOrderProof === "function");
    const run = (request: SpriteOrderRequest) => page.evaluate((request) => (window as unknown as { __spriteOrderProof: typeof runSpriteOrderProof }).__spriteOrderProof(request), request);
    for (const [batching, roll, shake] of [[true, 0, false], [false, 0, false], ...(look === "unlit" ? [[true, 0.2, false], [false, 0.2, false], [true, 0, true], [false, 0, true]] as const : [])] as Array<[boolean, number, boolean]>) {
      const apart = await run({ batching, planes: true, look, roll, shake }), together = await run({ batching, planes: false, look, roll, shake });
      for (const [name, result] of [["apart", apart], ["together", together]] as const) await testInfo.attach(`${look}-${batching ? "batched" : "unbatched"}-${name}-${roll}-roll${shake ? "-shaken" : ""}-${result.draws}-draws.png`, {
        body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result.pixels))), contentType: "image/png",
      });
      // Each pile shows: its colours are in the picture.
      expect(new Set(together.pixels.filter((_, index) => index % 4 === 0)).size).toBeGreaterThan(20);
      // The sun's shadow asks for each Z-Order's own depth, which is a rounding apart.
      expect(differences(apart.pixels, together.pixels, apart.width, look === "shadows" ? 1 : 0), `batching ${batching}, roll ${roll}, shake ${shake}`).toEqual({ count: 0, first: [] });
      // The first frame in which they are covered is the picture already.
      if (!roll && !shake) expect(differences((await run({ batching, planes: false, look, first: true })).pixels, together.pixels, apart.width), `batching ${batching}, the first frame`).toEqual({ count: 0, first: [] });
    }
    expect(errors).toEqual([]);
  });
}

test("what covers a see-through sprite in a room with a Reflection Probe is lit as its batch is", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/?test=1&spriteOrderProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __spriteOrderProof?: unknown }).__spriteOrderProof === "function");
  const run = (request: Partial<SpriteOrderRequest>) => page.evaluate((request) => (window as unknown as { __spriteOrderProof: typeof runSpriteOrderProof }).__spriteOrderProof(request), { batching: true, planes: false, look: "probes", ...request } as SpriteOrderRequest);
  const once = await run({ behind: true }), again = await run({}), first = await run({ first: true });
  for (const [name, result] of [["once", once], ["again", again], ["first", first]] as const) await testInfo.attach(`${name}-${result.draws}-draws.png`, {
    body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result.pixels))), contentType: "image/png",
  });
  // The covers draw once more, and each room has its own light: the two are not one image in other colours.
  expect(again.draws).toBeGreaterThan(once.draws);
  expect(differences(once.pixels, again.pixels, once.width)).toEqual({ count: 0, first: [] });
  expect(differences(once.pixels, first.pixels, once.width), "the first frame").toEqual({ count: 0, first: [] });
  expect(errors).toEqual([]);
});

test("a see-through sprite of a Scene Layer shows over an opaque one of the world, whatever their orders say", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto("/?test=1&spriteOrderProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __spriteOrderProof?: unknown }).__spriteOrderProof === "function");
  const middle = (alpha: number) => page.evaluate(async (alpha) => {
    const { pixels, width, height } = await (window as unknown as { __spriteOrderProof: typeof runSpriteOrderProof }).__spriteOrderProof({ batching: true, planes: false, look: "unlit", layer: { alpha } });
    // In both sprites, clear of the hole in their image.
    const at = ((height / 2 + 12) * width + width / 2 + 4) * 4;
    return pixels.slice(at, at + 3);
  }, alpha);
  const world = await middle(0), solid = await middle(1), half = await middle(0.5);
  expect(Math.max(...world.map((value, channel) => Math.abs(value - solid[channel]!)))).toBeGreaterThan(80);
  half.forEach((value, channel) => expect(Math.abs(value - (world[channel]! + solid[channel]!) / 2)).toBeLessThanOrEqual(2));
});

test("a restored graphics context draws the batched sprites and the lit wall as before", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    // A buffer of the lost context bound again, and the draw that then has no uniform buffer.
    if (["error", "warning"].includes(message.type()) && /bindBufferBase|uniform buffer|ERROR: 0:|fatal error/i.test(message.text()))
      errors.push(message.text());
  });
  await page.goto("/?test=1&worldSpriteBatchingProof=1");
  await page.waitForFunction(() => typeof (window as unknown as { __worldSpriteBatchingProof?: unknown }).__worldSpriteBatchingProof === "function");
  const result = await page.evaluate(() => (window as unknown as { __worldSpriteBatchingProof: Proof }).__worldSpriteBatchingProof(true, true));
  for (const name of ["moved", "restored"] as const) {
    await testInfo.attach(`${name}.png`, {
      body: Buffer.from(encodeRgbaPng(result.width, result.height, new Uint8Array(result[name]!.pixels))), contentType: "image/png",
    });
  }
  expect(errors).toEqual([]);
  // Nothing moved over the restore: the wall's Material and lighting and every sprite draw exactly as they did.
  expect(differences(result.moved.pixels, result.restored!.pixels, result.width)).toEqual({ count: 0, first: [] });
  expect(result.restored!.batched).toBe(result.moved.batched);
});
