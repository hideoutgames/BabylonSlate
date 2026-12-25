import type { Page } from "@playwright/test";
import { afterEach, expect, it, vi } from "vitest";
import { replayFrames } from "../../../../e2e/gl-frame-replay";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** A context whose GPU takes 1 ms a thousand vertices and 4 ms a draw's pixels, and which only a read-back waits for. */
function fakeGpu() {
  let clock = 0, queued = 0, scissored = false, box = [0, 0, 100, 100];
  class WebGL2RenderingContext {
    readonly SCISSOR_TEST = 1; readonly SCISSOR_BOX = 2; readonly NO_ERROR = 0;
    readonly drawingBufferWidth = 100; readonly drawingBufferHeight = 100;
    enable(cap: number) { if (cap === 1) scissored = true; }
    disable(cap: number) { if (cap === 1) scissored = false; }
    isEnabled() { return scissored; }
    getParameter(name: number) { return name === 2 ? box : null; }
    scissor(...next: number[]) { box = next; }
    drawArrays(_mode: number, _first: number, count: number) { queued += count / 1000 + (scissored && box[2] === 1 ? 0 : 4); }
    readPixels() { clock += queued; queued = 0; }
    getError() { return 0; }
    bindFramebuffer() {} bindRenderbuffer() {} renderbufferStorage() {} framebufferRenderbuffer() {} blitFramebuffer() {}
    createFramebuffer() { return {}; } createRenderbuffer() { return {}; } deleteFramebuffer() {} deleteRenderbuffer() {}
    flush() {}
  }
  vi.stubGlobal("WebGL2RenderingContext", WebGL2RenderingContext);
  vi.spyOn(performance, "now").mockImplementation(() => (clock += 0.001));
  return new WebGL2RenderingContext();
}

it("prices a frame, its vertices and each target by replaying the calls it recorded", async () => {
  const gl = fakeGpu();
  const observable = () => {
    const callbacks = new Set<() => void>();
    return { add: (callback: () => void) => { callbacks.add(callback); return callback; }, remove: (callback: () => void) => callbacks.delete(callback), notify: () => callbacks.forEach((callback) => callback()) };
  };
  const target = (label: string) => ({ width: 8, height: 8, textures: [{ label }] });
  const engine = { _gl: gl, onBeginFrameObservable: observable(), onEndFrameObservable: observable(), _currentRenderTarget: null as ReturnType<typeof target> | null };
  vi.stubGlobal("__hapticPlayTest", { measuredScene: () => ({ getEngine: () => engine }) });
  const frame = () => {
    engine.onBeginFrameObservable.notify();
    engine._currentRenderTarget = target("Shadows");
    gl.drawArrays(4, 0, 3000);
    engine._currentRenderTarget = target("World");
    gl.drawArrays(4, 0, 1000);
    engine.onEndFrameObservable.notify();
  };
  const game = setInterval(frame, 0);
  const page = { evaluate: (run: (options: unknown) => unknown, options: unknown) => run(options) } as unknown as Page;
  const result = await replayFrames(page, { rounds: 3, targets: true }).finally(() => clearInterval(game));

  // 3 + 4 ms into Shadows and 1 + 4 ms into World.
  expect(result.frameMs).toBeCloseTo(12, 1);
  expect(result.verticesMs).toBeCloseTo(4, 1);
  expect(result.passesMs).toBeCloseTo(0, 1);
  expect(result.linearity).toBeCloseTo(1, 2);
  expect(result.failing).toEqual({});
  expect(result.targets.map(({ target: name, drawsMs, pixelsMs }) => [name, Math.round(drawsMs), Math.round(pixelsMs)]))
    .toEqual([["Shadows 8x8", 7, 4], ["World 8x8", 5, 4]]);
  // The context is the game's own again.
  expect(Object.keys(gl)).not.toContain("drawArrays");
});
