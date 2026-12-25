import { describe, expect, it } from "vitest";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";
import {
  discardPresentedSamples, discardsSamples, installSampleDiscard, markSampleWriters, setDiscardSamples,
  type SampleWriterPass, type SampleWriterTask,
} from "./sample-discard";

const GL = { FRAMEBUFFER: 0x8d40, READ_FRAMEBUFFER: 0x8ca8, COLOR_ATTACHMENT0: 0x8ce0, DEPTH_ATTACHMENT: 0x8d00, STENCIL_ATTACHMENT: 0x8d20 };

// The scene colour and depth, each named by its own handle and by the handles later tasks' outputs resolve to.
const COLOR = 1 as FrameGraphTextureHandle, DEPTH = 2 as FrameGraphTextureHandle, SINGLE = 3 as FrameGraphTextureHandle;
const CLEARED_COLOR = 4 as FrameGraphTextureHandle, CLEARED_DEPTH = 5 as FrameGraphTextureHandle, DRAWN_COLOR = 6 as FrameGraphTextureHandle;
const sceneColor = { samples: 4 }, sceneDepth = { samples: 4 };
const TEXTURES = new Map<FrameGraphTextureHandle, object>([
  [COLOR, sceneColor], [CLEARED_COLOR, sceneColor], [DRAWN_COLOR, sceneColor], [DEPTH, sceneDepth], [CLEARED_DEPTH, sceneDepth],
]);
const multisampled = (handle: FrameGraphTextureHandle) => TEXTURES.get(handle) ?? null;

/** A render pass drawing into `colors` and `depth`, with its own render target. */
function pass(name: string, colors: FrameGraphTextureHandle[], depth?: FrameGraphTextureHandle) {
  const target = { name, _MSAAFramebuffer: { name } as unknown as WebGLFramebuffer, resolveMSAAColors: true } as unknown as RenderTargetWrapper & { resolveMSAAColors: boolean };
  return {
    setRenderTarget: () => {}, renderTarget: colors.length === 1 ? colors[0] : colors, renderTargetDepth: depth,
    frameGraphRenderTarget: { renderTargetWrapper: target },
  } satisfies SampleWriterPass;
}
const task = (passes: SampleWriterPass[], passesDisabled: SampleWriterPass[] = [], disabled = false) => ({ passes, passesDisabled, disabled });
const idle = () => true;

/** An Engine whose multisampled resolve is recorded, with a context that records invalidations. */
function engine() {
  const calls: string[] = [];
  const gl = {
    ...GL,
    invalidateFramebuffer: (target: number, attachments: number[]) => calls.push(`invalidate ${target} ${attachments.join(",")}`),
  };
  const handle = {
    _gl: gl,
    _currentRenderTarget: null as unknown,
    resolveMultiFramebuffer(texture: { name: string }) { calls.push(`resolve ${texture.name}`); },
  };
  const resolve = (pass: SampleWriterPass, current: SampleWriterPass | null = null) => {
    handle._currentRenderTarget = current?.frameGraphRenderTarget!.renderTargetWrapper ?? null;
    handle.resolveMultiFramebuffer(pass.frameGraphRenderTarget!.renderTargetWrapper as unknown as { name: string });
    return calls.splice(0);
  };
  return { engine: handle as unknown as AbstractEngine, resolve, gl: gl as unknown as WebGL2RenderingContext, calls };
}

const COLOR0 = `invalidate ${GL.FRAMEBUFFER} ${GL.COLOR_ATTACHMENT0}`;
const DEPTH_ONLY = `invalidate ${GL.FRAMEBUFFER} ${GL.DEPTH_ATTACHMENT}`;
const BOTH = `invalidate ${GL.FRAMEBUFFER} ${GL.COLOR_ATTACHMENT0},${GL.DEPTH_ATTACHMENT}`;

describe("Discarding multisampled samples after their last resolve", () => {
  /** The scene's frame as Babylon records it: each objects task has a disabled pass over the same targets. */
  function frame() {
    const objects = pass("objects", [COLOR], DEPTH), decals = pass("decals", [COLOR]);
    const transparent = pass("transparent", [DRAWN_COLOR], CLEARED_DEPTH), copy = pass("copy", [SINGLE]);
    const split = [task([decals], [pass("decals off", [COLOR])]), task([transparent], [pass("transparent off", [DRAWN_COLOR], CLEARED_DEPTH)])];
    const tasks: SampleWriterTask[] = [task([objects], [pass("objects off", [COLOR], DEPTH)]), ...split, task([copy], [pass("copy off", [SINGLE])])];
    return { objects, decals, transparent, copy, split, tasks };
  }

  it("discards, by default, colour and depth after the last pass that draws into them in this frame, split or not", () => {
    const { engine: host, resolve } = engine();
    const { objects, decals, transparent, copy, split, tasks } = frame();
    installSampleDiscard(host);
    installSampleDiscard(host);
    markSampleWriters(tasks, multisampled, idle);
    expect(discardsSamples(host)).toBe(true);
    // Water or decals split the frame: the transparent pass loads the samples again, colour and depth.
    expect(resolve(objects)).toEqual(["resolve objects"]);
    expect(resolve(decals)).toEqual(["resolve decals"]);
    expect(resolve(transparent)).toEqual(["resolve transparent", BOTH]);
    expect(resolve(copy)).toEqual(["resolve copy"]);
    // Neither in view: the same graph's objects pass is the last.
    for (const later of split) later.disabled = true;
    expect(resolve(objects)).toEqual(["resolve objects", BOTH]);
    // Decals without a depth of their own leave the depth to the objects pass.
    split[0]!.disabled = false;
    expect(resolve(objects)).toEqual(["resolve objects", DEPTH_ONLY]);
    expect(resolve(decals)).toEqual(["resolve decals", COLOR0]);
  });

  it("keeps samples that a disabled task's own passes may draw into, and those of all but a task's last pass", () => {
    const { engine: host, resolve } = engine();
    const first = pass("first", [COLOR], DEPTH), second = pass("second", [COLOR]);
    const fallback = task([pass("on", [SINGLE])], [pass("fallback", [SINGLE], DEPTH)]);
    installSampleDiscard(host);
    markSampleWriters([task([first, second]), fallback], multisampled, () => false);
    expect(resolve(second)).toEqual(["resolve second", COLOR0]);
    expect(resolve(first)).toEqual(["resolve first", DEPTH_ONLY]);
    fallback.disabled = true;
    expect(resolve(first)).toEqual(["resolve first"]);
    // A task without disabled passes runs its others while disabled.
    const always = task([pass("always", [COLOR], DEPTH)], [], true);
    markSampleWriters([task([first]), always], multisampled, idle);
    expect(resolve(first)).toEqual(["resolve first"]);
  });

  it("discards a single-sample depth that nothing reads as its pass ends, and never one that was meant to be multisampled", () => {
    const { engine: host, resolve } = engine();
    const depth = { samples: 1 }, capture = pass("capture", [SINGLE], DEPTH), later = pass("later", [SINGLE], DEPTH), blended = task([later], [], false);
    installSampleDiscard(host);
    const only = (handle: FrameGraphTextureHandle) => handle === DEPTH ? depth : null;
    (capture.frameGraphRenderTarget.renderTargetWrapper as unknown as { _MSAAFramebuffer: null })._MSAAFramebuffer = null;
    markSampleWriters([task([capture])], only, idle);
    expect(resolve(capture)).toEqual(["resolve capture", DEPTH_ONLY]);
    // A blended pass of the same capture tests that depth.
    markSampleWriters([task([capture]), blended], only, idle);
    expect(resolve(capture)).toEqual(["resolve capture"]);
    // A driver that gave no samples draws into the texture later passes read.
    markSampleWriters([task([capture])], multisampled, idle);
    expect(resolve(capture)).toEqual(["resolve capture"]);
  });

  it("keeps the samples of a target that another is bound over in the middle of its pass", () => {
    const { engine: host, resolve } = engine();
    const { objects } = frame();
    installSampleDiscard(host);
    markSampleWriters([task([objects])], multisampled, idle);
    expect(resolve(objects, objects)).toEqual(["resolve objects"]);
    expect(resolve(objects)).toEqual(["resolve objects", BOTH]);
  });

  it("keeps an unresolved colour until the multisampled present blit has read it, and everything once off", () => {
    const { engine: host, gl, calls, resolve } = engine();
    const { objects } = frame();
    installSampleDiscard(host);
    markSampleWriters([task([objects])], multisampled, idle);
    (objects.frameGraphRenderTarget.renderTargetWrapper as unknown as { resolveMSAAColors: boolean }).resolveMSAAColors = false;
    expect(resolve(objects)).toEqual(["resolve objects", DEPTH_ONLY]);
    discardPresentedSamples(host, gl);
    expect(calls.splice(0)).toEqual([`invalidate ${GL.READ_FRAMEBUFFER} ${GL.COLOR_ATTACHMENT0}`]);
    expect([setDiscardSamples(host, false), setDiscardSamples(host, false)]).toEqual([true, false]);
    expect(discardsSamples(host)).toBe(false);
    expect(resolve(objects)).toEqual(["resolve objects"]);
    discardPresentedSamples(host, gl);
    expect(calls).toEqual([]);
    expect(setDiscardSamples(host, true)).toBe(true);
    expect(resolve(objects)).toEqual(["resolve objects", DEPTH_ONLY]);
  });
});
