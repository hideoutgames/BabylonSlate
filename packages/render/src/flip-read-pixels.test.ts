import type { RenderTargetTexture } from "@babylonjs/core/Materials/Textures/renderTargetTexture";
import { Observable } from "@babylonjs/core/Misc/observable";
import { describe, expect, it } from "vitest";
import { createRttCanvasBlitter, flipReadPixelsRgba, readDrawnTarget, transparentImageRgba } from "./flip-read-pixels";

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

/** A 4 by 2 target on an Engine whose GPU reaches a read only once `finish` runs; the GL calls the read makes are modelled. */
function drawnTarget(webGLVersion: number) {
  const calls: string[] = [];
  let passed = false, lost = false;
  const drawn = Uint8Array.from({ length: 32 }, (_, index) => index);
  const gl = {
    RGBA: 6408, UNSIGNED_BYTE: 5121, PIXEL_PACK_BUFFER: 35051, STREAM_READ: 35041, SYNC_GPU_COMMANDS_COMPLETE: 37143,
    TIMEOUT_EXPIRED: 37147, CONDITION_SATISFIED: 37148, WAIT_FAILED: 37149,
    createBuffer: () => ({}), bindBuffer: () => {}, bufferData: () => {}, flush: () => {}, fenceSync: () => ({}),
    readPixels: () => calls.push("copy"),
    clientWaitSync: () => (lost ? gl.WAIT_FAILED : passed ? gl.CONDITION_SATISFIED : gl.TIMEOUT_EXPIRED),
    getBufferSubData: (_target: number, _offset: number, out: Uint8Array) => { if (!lost) out.set(drawn); },
    isContextLost: () => lost,
    deleteSync: () => calls.push("free fence"), deleteBuffer: () => calls.push("free buffer"),
  };
  const engine = {
    webGLVersion, _gl: gl, onContextLostObservable: new Observable(), bindFramebuffer: () => calls.push("bind"), unBindFramebuffer: () => calls.push("unbind"),
  };
  const target = {
    renderTarget: {}, getScene: () => ({ getEngine: () => engine }), getSize: () => ({ width: 4, height: 2 }),
    readPixels: (_face: number, _level: number, out: Uint8Array | null) => { calls.push("blocking read"); return Promise.resolve(out ?? new Uint8Array(32)); },
  } as unknown as RenderTargetTexture;
  return { calls, target, drawn, finish: () => { passed = true; }, lose: () => { lost = true; } };
}

describe("readDrawnTarget", () => {
  it("copies behind a fence and frees the framebuffer at once, so a read never holds the editor for the GPU", async () => {
    const { calls, target, drawn, finish } = drawnTarget(2);
    let pixels: ArrayBuffer | ArrayBufferView | null | undefined;
    const read = readDrawnTarget(target).then((value) => { pixels = value; });
    expect(calls).toEqual(["bind", "copy", "unbind"]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(pixels).toBeUndefined();
    finish();
    await read;
    expect(pixels).toEqual(drawn);
    expect(calls.slice(3)).toEqual(["free fence", "free buffer"]);
  });

  it("answers a lost context's read with no pixels, never a blank image", async () => {
    const { target, lose } = drawnTarget(2);
    const read = readDrawnTarget(target);
    lose();
    expect(await read).toBeNull();
  });

  it("reads directly on an engine without fences", async () => {
    const { calls, target } = drawnTarget(1);
    expect((await readDrawnTarget(target))!.byteLength).toBe(32);
    expect(calls).toEqual(["blocking read"]);
  });
});

describe("createRttCanvasBlitter", () => {
  it("reads every frame of a live preview behind a fence into one reused buffer", async () => {
    const { calls, target, drawn, finish } = drawnTarget(2);
    finish();
    const blitter = createRttCanvasBlitter();
    const first = await blitter.read(target) as Uint8Array;
    const second = await blitter.read(target) as Uint8Array;
    expect(calls).not.toContain("blocking read");
    expect(second).toEqual(drawn);
    expect(second.buffer).toBe(first.buffer);
  });
});

describe("transparentImageRgba", () => {
  it("shows over any background what the frame drew, for translucent, glowing and opaque pixels", () => {
    // What blending over a transparent clear leaves: colour already times its alpha; a glow adds colour and no alpha.
    const drawn = [
      [32, 64, 96, 128],
      [40, 200, 80, 100],
      [90, 30, 0, 0],
      [10, 20, 30, 255],
      [0, 0, 0, 0],
    ];
    const image = transparentImageRgba(new Uint8Array(drawn.flat()), drawn.length, 1);
    const over = (index: number, under: number) => [0, 1, 2].map((channel) =>
      Math.round((image[index * 4 + channel]! * image[index * 4 + 3]! + under * (255 - image[index * 4 + 3]!)) / 255));
    drawn.forEach((pixel, index) => {
      expect(over(index, 0).map((value, channel) => Math.abs(value - pixel[channel]!) <= 1)).toEqual([true, true, true]);
    });
    expect(image[3]).toBe(128);
    expect(over(4, 77)).toEqual([77, 77, 77]);
  });

  it("puts the bottom row last", () => {
    expect([...transparentImageRgba(new Uint8Array([1, 2, 3, 255, 4, 5, 6, 255]), 1, 2)]).toEqual([4, 5, 6, 255, 1, 2, 3, 255]);
  });
});
