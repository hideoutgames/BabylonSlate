import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { RenderTargetWrapper } from "@babylonjs/core/Engines/renderTargetWrapper";
import type { FrameGraphTextureHandle } from "@babylonjs/core/FrameGraph/frameGraphTypes";

/**
 * After a frame's last write to a multisampled target is resolved, its samples are discarded (`invalidateFramebuffer`),
 * so a tile-based GPU never stores them: at 16-bit float colour and 32-bit depth, 12 bytes per sample and pixel. On by
 * default; the debug command `discardsamples off` keeps the samples, to compare.
 *
 * A frame graph render pass resolves its multisampled targets as it unbinds them: after "Forward objects" (which clears
 * them as it starts), or in a frame that water or decals split, after the later passes that draw into them again (which
 * reload the samples), and the colour only where something reads it before the next (`resolveMSAAColors`). A pass
 * discards what it wrote only where no later pass of this frame draws into it again (`sampleWriters`): a frame decides
 * whether water and decals split it before its objects pass, so the split's later tasks are enabled or disabled by then,
 * and a disabled one counts as a writer unless its disabled passes are known to draw nothing. A colour the pass does not
 * resolve (`resolveMSAAColors` off) is discarded only by `MultisamplePresentTask`, after the blit that reads the samples.
 * A capture's single-sample scene depth that no pass reads is discarded the same way, as its last pass ends.
 * A target left for another in the middle of its pass resolves too and is then drawn into again, so only the resolve of
 * an unbind discards. Only world views multisample, and they clear their targets as a frame starts, so no frame reads the last one's.
 */

/** Engines whose `discardsamples` is off. */
const keeping = new WeakSet<AbstractEngine>();
/** Engines whose multisampled resolve also discards (`installSampleDiscard`). */
const hooked = new WeakSet<AbstractEngine>();

/** The later tasks that draw into one attachment's texture, by whether they do while enabled and while disabled. */
type LaterWriter = { readonly task: SampleWriterTask; enabled: boolean; disabled: boolean };

/** An attachment of a render pass that no later pass of its own task draws into. */
export interface SampleAttachment {
  /** The colour attachment's index; null for the depth. */
  readonly color: number | null;
  /** A capture's single-sample depth, which has no resolve: it is discarded as its framebuffer is left. */
  readonly single: boolean;
  readonly later: readonly LaterWriter[];
}

/** Per render target of a frame graph pass that writes multisampled textures: what it may discard. */
const discards = new WeakMap<RenderTargetWrapper, readonly SampleAttachment[]>();

/** Switches `discardsamples` for `engine`; true when that changed it. */
export function setDiscardSamples(engine: AbstractEngine, on: boolean): boolean {
  if (keeping.has(engine) !== on) return false;
  if (on) keeping.delete(engine); else keeping.add(engine);
  return true;
}

/** Whether `engine` discards samples after their last resolve (`RenderDiagnostics.settings`' `msaa.discard`). */
export function discardsSamples(engine: AbstractEngine): boolean {
  return !keeping.has(engine);
}

/** A frame graph pass as `sampleWriters` reads it: a render pass has `setRenderTarget`. */
export interface SampleWriterPass {
  setRenderTarget?: unknown;
  readonly renderTarget?: FrameGraphTextureHandle | FrameGraphTextureHandle[];
  readonly renderTargetDepth?: FrameGraphTextureHandle;
  readonly frameGraphRenderTarget?: { readonly renderTargetWrapper?: RenderTargetWrapper };
}

/** A frame graph task as `sampleWriters` reads it: it runs its `passesDisabled`, where it has any, while disabled. */
export interface SampleWriterTask {
  readonly disabled: boolean;
  readonly passes: readonly unknown[];
  readonly passesDisabled: readonly unknown[];
}

const renderPasses = (passes: readonly unknown[]): SampleWriterPass[] =>
  (passes as readonly SampleWriterPass[]).filter((pass) => pass.setRenderTarget !== undefined);

/**
 * For each render pass of the tasks (in execution order) that draws into multisampled textures, the attachments no later
 * pass of its own task's run draws into, each with the later tasks that do. Passes name a texture by different handles
 * (a task's output is a handle resolved to its target's), so `texture` gives the multisampled texture a handle stands
 * for (or a single-sample depth nothing reads), and null for any other. `idleWhenDisabled`: whether a task's disabled passes draw nothing.
 */
export function sampleWriters(
  tasks: readonly SampleWriterTask[], texture: (handle: FrameGraphTextureHandle) => object | null,
  idleWhenDisabled: (task: SampleWriterTask) => boolean,
): Map<SampleWriterPass, SampleAttachment[]> {
  const writers = new Map<SampleWriterPass, SampleAttachment[]>();
  const laterOf = new Map<object, LaterWriter[]>();
  // From the last task to the first, so each finds the ones after it.
  for (let index = tasks.length - 1; index >= 0; index -= 1) {
    const task = tasks[index]!;
    const drawn = new Map<object, LaterWriter>();
    const run = (passes: readonly unknown[], disabled: boolean) => {
      const written = new Set<object>();
      for (const pass of renderPasses(passes).reverse()) {
        const attachments: SampleAttachment[] = [];
        const write = (handle: FrameGraphTextureHandle | undefined, color: number | null) => {
          const target = handle === undefined ? null : texture(handle);
          if (!target || written.has(target)) return;
          written.add(target);
          attachments.push({ color, single: (target as { samples?: number }).samples === 1, later: laterOf.get(target) ?? [] });
          const writer = drawn.get(target) ?? { task, enabled: false, disabled: false };
          if (disabled) writer.disabled = true; else writer.enabled = true;
          drawn.set(target, writer);
        };
        const colors = pass.renderTarget === undefined ? [] : Array.isArray(pass.renderTarget) ? pass.renderTarget : [pass.renderTarget];
        colors.forEach((handle, color) => write(handle, color));
        write(pass.renderTargetDepth, null);
        if (attachments.length) writers.set(pass, attachments);
      }
    };
    run(task.passes, false);
    // Without disabled passes a disabled task runs its others.
    if (!task.passesDisabled.length) run(task.passes, true);
    else if (!idleWhenDisabled(task)) run(task.passesDisabled, true);
    for (const [target, writer] of drawn) laterOf.set(target, [...laterOf.get(target) ?? [], writer]);
  }
  return writers;
}

/** Records what the render targets of a graph's passes may discard (`sampleWriters`) after each build. */
export function markSampleWriters(
  tasks: readonly SampleWriterTask[], texture: (handle: FrameGraphTextureHandle) => object | null,
  idleWhenDisabled: (task: SampleWriterTask) => boolean,
): void {
  for (const task of tasks) for (const pass of renderPasses([...task.passes, ...task.passesDisabled])) {
    const target = pass.frameGraphRenderTarget?.renderTargetWrapper;
    if (target) discards.delete(target);
  }
  for (const [pass, attachments] of sampleWriters(tasks, texture, idleWhenDisabled)) {
    const target = pass.frameGraphRenderTarget?.renderTargetWrapper;
    if (target) discards.set(target, attachments);
  }
}

type DiscardTarget = RenderTargetWrapper & {
  _MSAAFramebuffer?: WebGLFramebuffer | null;
  _generateStencilBuffer?: boolean;
  resolveMSAAColors?: boolean;
};
type ResolvingEngine = AbstractEngine & {
  _gl?: WebGL2RenderingContext;
  _currentRenderTarget?: RenderTargetWrapper | null;
  resolveMultiFramebuffer?: (texture: RenderTargetWrapper) => void;
};

/**
 * Has `engine`'s multisampled resolve (`resolveMultiFramebuffer`, which every frame graph target takes) discard what a
 * recorded render target leaves unread, unless `discardsamples` is off. Once per Engine.
 */
export function installSampleDiscard(engine: AbstractEngine): void {
  if (hooked.has(engine)) return;
  hooked.add(engine);
  const target = engine as ResolvingEngine;
  const resolve = target.resolveMultiFramebuffer;
  if (typeof resolve !== "function") return;
  target.resolveMultiFramebuffer = function resolveAndDiscard(this: ResolvingEngine, texture: RenderTargetWrapper) {
    resolve.call(this, texture);
    // Still the current target: another one is bound over it in the middle of its pass, which then draws on.
    if (!keeping.has(engine) && target._currentRenderTarget !== texture) discardResolved(target, texture as DiscardTarget);
  };
}

const attachments: number[] = [];

/** After a resolve, which leaves the framebuffer drawn into bound: invalidates the attachments nothing reads again. */
function discardResolved(engine: ResolvingEngine, texture: DiscardTarget): void {
  const written = discards.get(texture);
  const gl = engine._gl;
  if (!written || !gl || typeof gl.invalidateFramebuffer !== "function") return;
  attachments.length = 0;
  for (const { color, single, later } of written) {
    // Without multisampled storage the texture itself is attached.
    if (single === !!texture._MSAAFramebuffer) continue;
    // An unresolved colour is still read (the multisampled present blit).
    if (color !== null && texture.resolveMSAAColors === false) continue;
    let drawnAgain = false;
    for (const writer of later) if (writer.task.disabled ? writer.disabled : writer.enabled) { drawnAgain = true; break; }
    if (drawnAgain) continue;
    if (color !== null) attachments.push(gl.COLOR_ATTACHMENT0 + color);
    else {
      attachments.push(gl.DEPTH_ATTACHMENT);
      if (texture._generateStencilBuffer) attachments.push(gl.STENCIL_ATTACHMENT);
    }
  }
  if (attachments.length) gl.invalidateFramebuffer(gl.FRAMEBUFFER, attachments);
}

/** After `MultisamplePresentTask`'s blit, with its read framebuffer still bound: discards the colour samples it read. */
export function discardPresentedSamples(engine: AbstractEngine, gl: WebGL2RenderingContext): void {
  if (!keeping.has(engine) && typeof gl.invalidateFramebuffer === "function") gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
}
