import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { describe, expect, it } from "vitest";
import { flipReadPixelsRgba, readDrawnTarget } from "./flip-read-pixels";

describe("flipReadPixelsRgba", () => {
  it("copies only the readback view's byte range without changing the allocation", () => {
    const allocation = new Uint8Array([
      99, 99, 99, 99,
      10, 20, 30, 255,
      40, 50, 60, 255,
      88, 88, 88, 88,
    ]);
    const view = new DataView(allocation.buffer, 4, 8);
    const pixels = flipReadPixelsRgba(view, 1, 2);
    expect([...pixels]).toEqual([40, 50, 60, 255, 10, 20, 30, 255]);
    pixels[0] = 0;
    expect(allocation[8]).toBe(40);
  });

  it("puts the WebGL bottom row at the 2D canvas top", () => {
    const width = 2;
    const height = 3;
    const gpu = new Uint8Array(width * height * 4);
    // Bottom-left origin: row 0 is the GPU bottom (red), row 2 is the GPU top (blue).
    gpu.set([255, 0, 0, 255, 255, 0, 0, 255], 0);
    gpu.set([0, 255, 0, 255, 0, 255, 0, 255], 8);
    gpu.set([0, 0, 255, 255, 0, 0, 255, 255], 16);

    const flipped = flipReadPixelsRgba(gpu, width, height);

    expect([...flipped.subarray(0, 8)]).toEqual([0, 0, 255, 255, 0, 0, 255, 255]);
    expect([...flipped.subarray(8, 16)]).toEqual([0, 255, 0, 255, 0, 255, 0, 255]);
    expect([...flipped.subarray(16, 24)]).toEqual([255, 0, 0, 255, 255, 0, 0, 255]);
  });

  it("flips into a supplied array of the frame size and blanks it for a short readback", () => {
    const out = new Uint8ClampedArray(8).fill(9);
    const gpu = Uint8Array.of(1, 2, 3, 4, 5, 6, 7, 8, 99, 99, 99, 99);
    expect(flipReadPixelsRgba(gpu, 1, 2, out)).toBe(out);
    expect([...out]).toEqual([5, 6, 7, 8, 1, 2, 3, 4]);
    expect(flipReadPixelsRgba(new Uint8Array(0), 1, 2, out)).toBe(out);
    expect([...out]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe("readDrawnTarget", () => {
  /** A target on an Engine whose GPU has not reached the read yet; only the calls the read makes are modelled. */
  function drawn(webGLVersion: number) {
    const calls: string[] = [];
    let finish: ((pixels: Uint8Array) => void) | undefined;
    const engine = {
      webGLVersion,
      _gl: { RGBA: 6408, UNSIGNED_BYTE: 5121, fenceSync: () => ({}) },
      bindFramebuffer: () => calls.push("bind"),
      unBindFramebuffer: () => calls.push("unbind"),
      _readPixelsAsync: (...args: unknown[]) => {
        calls.push(`copy ${args.slice(0, 6).join(" ")}`);
        return new Promise<Uint8Array>((resolve) => { finish = resolve; });
      },
    };
    const target = {
      renderTarget: {}, getScene: () => ({ getEngine: () => engine }), getSize: () => ({ width: 4, height: 2 }),
      readPixels: () => { calls.push("blocking read"); return Promise.resolve(new Uint8Array(32)); },
    } as unknown as RenderTargetTexture;
    return { calls, target, finish: (pixels: Uint8Array) => finish?.(pixels) };
  }

  it("copies behind a fence and frees the framebuffer at once, so a thumbnail never holds the editor for the GPU", async () => {
    const { calls, target, finish } = drawn(2);
    const read = readDrawnTarget(target);
    expect(calls).toEqual(["bind", "copy 0 0 4 2 6408 5121", "unbind"]);
    const pixels = Uint8Array.of(1, 2, 3, 4);
    finish(pixels);
    expect(await read).toBe(pixels);
  });

  it("reads directly on an engine without fences", async () => {
    const { calls, target } = drawn(1);
    expect((await readDrawnTarget(target))!.byteLength).toBe(32);
    expect(calls).toEqual(["blocking read"]);
  });
});
