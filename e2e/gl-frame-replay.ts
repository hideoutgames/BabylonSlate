import type { Page } from "@playwright/test";

/**
 * What a frame costs the GPU, measured by replaying it (`HAPTIC_PERF_REPLAY`): the WebGL2 calls of a few drawn frames
 * are recorded with copies of what they upload, then issued again back to back, many frames at a time, until a
 * read-back says the GPU finished them. No script, scene or frame pacing runs in between, so the queue stays full and
 * the time per frame is the GPU's (or its process's, for a frame of very little work), whatever the display, the
 * frames-in-flight limit or the main thread allow. Timer queries cannot do this through ANGLE's Metal backend, where a
 * query covers a whole command buffer.
 *
 * Each recorded draw knows the target it drew into, so the same frames also replay with something left out: no draws
 * (`passes`: clears, loads, stores and resolves), every draw under a 1x1 scissor (`vertices`: its vertices without its
 * pixels), and per target its draws left out or scissored. Every round replays each variant once beside the whole
 * frame, and a variant's figure is the median over the rounds of what it saved in its round. GPU work overlaps, so the
 * savings need not add up to the frame.
 */
export interface FrameReplay {
  /** GPU ms of a whole frame: the median round, the fastest and the slowest. */
  frameMs: number; fastestMs: number; slowestMs: number;
  /** ms a frame with no draw, and with every draw under a 1x1 scissor. */
  passesMs: number; verticesMs: number;
  /** Main-thread ms to issue one replayed frame; a `frameMs` near it is not the GPU's. */
  issueMs: number;
  /** ms a frame of a replay twice as long over one of the usual length: 1 when the wait covers all of the GPU's work. */
  linearity: number;
  /** The recorded calls that raise a WebGL error when replayed, with how many do: what they draw is missing from the figures. */
  failing: Record<string, number>;
  frames: number; rounds: number; draws: number;
  /** Per target drawn into, what leaving out its draws saves, and what their pixels alone do (ms a frame). */
  targets: Array<{ target: string; draws: number; kiloVertices: number; drawsMs: number; pixelsMs: number }>;
  /**
   * Per depth resolve (a blit that copies depth, after the last draw into `after`), what leaving out its depth alone
   * saves: the resolve and what waits on it, but not the store of the samples it reads.
   */
  depthResolves: Array<{ after: string; perFrame: number; savedMs: number }>;
}

/** Replays the frames the played world draws now; needs `holdframes off`, whose recorder wraps the same context. */
export function replayFrames(page: Page, options: { rounds: number; targets: boolean }): Promise<FrameReplay> {
  return page.evaluate(async ({ rounds, targets: byTarget }) => {
    type Call = { name: string; args: unknown[]; target: string; vertices: number; depthResolve?: string };
    type Texture = { label?: string; width?: number; height?: number } | null | undefined;
    type Observable = { add(callback: () => void): unknown; remove(observer: unknown): void };
    type Engine = {
      _gl: WebGL2RenderingContext & Record<string, unknown>; onBeginFrameObservable: Observable; onEndFrameObservable: Observable;
      _currentRenderTarget?: { label?: string; width: number; height: number; textures?: Texture[] | null; _depthStencilTexture?: Texture } | null;
    };
    const scene = (globalThis as unknown as { __hapticPlayTest: { measuredScene(): { getEngine(): Engine } | null } }).__hapticPlayTest.measuredScene();
    if (!scene) throw new Error("No measured Scene: run a test build in Play.");
    const engine = scene.getEngine(), gl = engine._gl;
    const vertexCount: Record<string, (a: number[]) => number> = {
      drawElements: (a) => a[1]!, drawArrays: (a) => a[2]!, drawElementsInstanced: (a) => a[1]! * a[4]!, drawArraysInstanced: (a) => a[2]! * a[3]!,
      drawRangeElements: (a) => a[3]!,
    };
    // Questions, fences and queries change no picture, and an object is made, given its storage and deleted once: a replay
    // leaves them out (a draw that needed one deleted since shows in `failing`). Buffers written again upload again.
    const skipped = /^(get|is|check|fence|clientWait|wait|beginQuery|endQuery|create|delete|texStorage|renderbufferStorage|flush|finish|readPixels)/;
    const unrepeatable = /^(link|compile|shaderSource|attachShader)/;
    const copy = (value: unknown): unknown =>
      ArrayBuffer.isView(value) && !(value instanceof DataView) ? (value as Float32Array).slice() : value instanceof ArrayBuffer ? value.slice(0) : value;
    const label = () => {
      const target = engine._currentRenderTarget;
      if (!target) return `canvas ${gl.drawingBufferWidth}x${gl.drawingBufferHeight}`;
      const texture = target.textures?.find((entry) => entry?.label) ?? target._depthStencilTexture;
      return `${(texture?.label || target.label || "unnamed").replace(/[0-9a-f]{8}-[0-9a-f-]{27}/g, "#").slice(0, 70)} ${target.width}x${target.height}`;
    };
    const names: string[] = [];
    for (const name of Object.getOwnPropertyNames(WebGL2RenderingContext.prototype))
      if (name !== "constructor" && typeof Object.getOwnPropertyDescriptor(WebGL2RenderingContext.prototype, name)!.value === "function") names.push(name);

    const frames: Call[][] = [];
    await new Promise<void>((resolve, reject) => {
      let calls: Call[] | null = null, usable = true, tried = 0, undo: Array<() => void> = [];
      let lastDraw = "", resolves = 0;
      const begin = engine.onBeginFrameObservable.add(() => {
        calls = [];
        usable = true;
        lastDraw = "";
        resolves = 0;
        undo = names.map((name) => {
          const own = Object.getOwnPropertyDescriptor(gl, name), original = gl[name] as (...args: unknown[]) => unknown;
          (gl as Record<string, unknown>)[name] = (...args: unknown[]) => {
            if (unrepeatable.test(name)) usable = false;
            else if (calls && !skipped.test(name)) {
              const call: Call = { name, args: args.map(copy), target: vertexCount[name] ? label() : "", vertices: vertexCount[name]?.(args as number[]) ?? 0 };
              if (call.vertices > 0) lastDraw = call.target;
              // Numbered within the frame: two passes may resolve the same target.
              if (name === "blitFramebuffer" && (args[8] as number) & gl.DEPTH_BUFFER_BIT) call.depthResolve = `${lastDraw} (${++resolves})`;
              calls.push(call);
            }
            return original.apply(gl, args);
          };
          return () => { if (own) Object.defineProperty(gl, name, own); else delete (gl as Record<string, unknown>)[name]; };
        });
      });
      const end = engine.onEndFrameObservable.add(() => {
        for (const restore of undo.splice(0)) restore();
        tried += 1;
        // Consecutive frames, so passes that draw on alternate frames count as often as they run.
        if (calls && usable && calls.some((call) => call.vertices > 0)) frames.push(calls); else frames.length = 0;
        calls = null;
        if (frames.length < 4 && tried < 600) return;
        engine.onBeginFrameObservable.remove(begin);
        engine.onEndFrameObservable.remove(end);
        if (frames.length < 4) reject(new Error("No four frames in a row could be replayed.")); else resolve();
      });
    });
    // Out of the frame's end, whose other observers still use the context.
    await new Promise((resolve) => setTimeout(resolve, 0));

    type Mode = { target: string | null; how: "skip" | "scissor" | "whole" | "resolve" };
    const calls = frames.flat();
    const invoke = names.reduce<Record<string, (...args: unknown[]) => unknown>>((all, name) => { all[name] = (gl[name] as (...args: unknown[]) => unknown).bind(gl); return all; }, {});
    const pixel = new Uint8Array(4), probe = gl.createFramebuffer(), probeTexture = gl.createRenderbuffer();
    const bound = { read: gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null, draw: gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null, buffer: gl.getParameter(gl.RENDERBUFFER_BINDING) as WebGLRenderbuffer | null };
    gl.bindRenderbuffer(gl.RENDERBUFFER, probeTexture);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA8, 1, 1);
    gl.bindRenderbuffer(gl.RENDERBUFFER, bound.buffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, probe);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, probeTexture);
    const restoreFramebuffers = () => { gl.bindFramebuffer(gl.READ_FRAMEBUFFER, bound.read); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, bound.draw); };
    restoreFramebuffers();
    /**
     * Waits for the GPU. The pixel read must come from the last frame's own output: ANGLE's Metal backend waits only for
     * the commands that touch the texture it reads, so a target nothing draws into reads back at once.
     */
    const drain = () => {
      const scissored = gl.isEnabled(gl.SCISSOR_TEST);
      if (scissored) gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, probe);
      gl.blitFramebuffer(0, 0, 1, 1, 0, 0, 1, 1, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      if (scissored) gl.enable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, probe);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      restoreFramebuffers();
    };
    /** `repeat` times the recorded frames; ms a frame, and the main thread's share of it. */
    const replay = (repeat: number, mode: Mode) => {
      drain();
      // The scissor as the recorded calls leave it, followed here: asking the context would stall every scissored draw.
      let on = gl.isEnabled(gl.SCISSOR_TEST), box: unknown[] = [...(gl.getParameter(gl.SCISSOR_BOX) as Int32Array)];
      const started = performance.now();
      for (let index = 0; index < repeat; index += 1) {
        for (const call of calls) {
          if (mode.how === "resolve" && call.depthResolve === mode.target) {
            const mask = (call.args[8] as number) & ~gl.DEPTH_BUFFER_BIT;
            if (mask) invoke[call.name]!(...call.args.slice(0, 8), mask, call.args[9]);
            continue;
          }
          if (call.vertices > 0 && mode.how !== "whole" && mode.how !== "resolve" && (mode.target === null || mode.target === call.target)) {
            if (mode.how === "skip") continue;
            if (!on) gl.enable(gl.SCISSOR_TEST);
            gl.scissor(0, 0, 1, 1);
            invoke[call.name]!(...call.args);
            invoke.scissor!(...box);
            if (!on) gl.disable(gl.SCISSOR_TEST);
            continue;
          }
          invoke[call.name]!(...call.args);
          if (call.name === "scissor") box = call.args;
          else if (call.args[0] === gl.SCISSOR_TEST) on = call.name === "enable" ? true : call.name === "disable" ? false : on;
        }
        gl.flush();
      }
      const issued = performance.now() - started;
      drain();
      return { ms: (performance.now() - started) / (repeat * frames.length), issue: issued / (repeat * frames.length) };
    };
    const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted[sorted.length >> 1]!; };
    const drawn = [...new Set(calls.filter((call) => call.vertices > 0).map((call) => call.target))];
    const depthResolves = byTarget ? [...new Set(calls.flatMap((call) => call.depthResolve ?? []))] : [];
    const whole: Mode = { target: null, how: "whole" };
    const modes: Mode[] = [{ target: null, how: "skip" }, { target: null, how: "scissor" },
      ...(byTarget ? drawn.flatMap((target): Mode[] => [{ target, how: "skip" }, { target, how: "scissor" }]) : []),
      ...depthResolves.map((target): Mode => ({ target, how: "resolve" }))];
    // Warm: the GPU raises its clock under load, and programs meet the scissored draws once.
    let repeat = 4;
    const warm = performance.now();
    while (performance.now() - warm < 400) replay(repeat, whole);
    for (const mode of modes) replay(1, mode);
    // About 40 ms a measurement.
    repeat = Math.max(2, Math.round(40 / (Math.max(0.1, replay(repeat, whole).ms) * frames.length)));
    while (gl.getError() !== gl.NO_ERROR) { /* cleared */ }
    const failing: Record<string, number> = {};
    for (const call of calls) {
      invoke[call.name]!(...call.args);
      const error = gl.getError();
      if (error === gl.NO_ERROR) continue;
      const key = `${call.name} ${error}${call.vertices > 0 ? ` of ${call.vertices} vertices` : ""} into ${call.target || "-"}`;
      failing[key] = (failing[key] ?? 0) + 1;
    }
    const once = replay(repeat, whole).ms, linearity = replay(repeat * 2, whole).ms / once;
    const wholeMs: number[] = [], issueMs: number[] = [], savings = modes.map((): number[] => []);
    for (let round = 0; round < rounds; round += 1) {
      // Between rounds the GPU may have dropped its clock.
      for (const until = performance.now() + 100; performance.now() < until;) replay(repeat, whole);
      let before = replay(repeat, whole);
      modes.forEach((mode, index) => {
        const without = replay(repeat, mode);
        // Between two whole frames, so a clock that drifts falls on both sides alike.
        const after = replay(repeat, whole);
        savings[index]!.push((before.ms + after.ms) / 2 - without.ms);
        wholeMs.push(after.ms);
        issueMs.push(after.issue);
        before = after;
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
    gl.deleteFramebuffer(probe);
    gl.deleteRenderbuffer(probeTexture);
    const frameMs = median(wholeMs), saved = (index: number) => median(savings[index]!);
    return {
      frameMs, fastestMs: Math.min(...wholeMs), slowestMs: Math.max(...wholeMs),
      passesMs: frameMs - saved(0), verticesMs: frameMs - saved(1), issueMs: median(issueMs), linearity, failing,
      frames: frames.length, rounds, draws: calls.filter((call) => call.vertices > 0).length / frames.length,
      targets: byTarget ? drawn.map((target, index) => {
        const own = calls.filter((call) => call.vertices > 0 && call.target === target);
        return {
          target, draws: own.length / frames.length, kiloVertices: own.reduce((sum, call) => sum + call.vertices, 0) / 1000 / frames.length,
          drawsMs: saved(2 + index * 2), pixelsMs: saved(3 + index * 2),
        };
      }).sort((a, b) => b.drawsMs - a.drawsMs) : [],
      depthResolves: depthResolves.map((after, index) => ({
        after, perFrame: calls.filter((call) => call.depthResolve === after).length / frames.length, savedMs: saved(2 + drawn.length * 2 + index),
      })),
    };
  }, options);
}
