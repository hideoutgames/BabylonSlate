import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { Effect } from "@babylonjs/core/Materials/effect";
import type { Observer } from "@babylonjs/core/Misc/observable";

export interface OwnedEffectRetirement {
  /** Bounded cleanup result. Rejection does not establish safe resource release. */
  completion: Promise<void>;
  /** Actual CPU/native-reference release, possibly after a reported deadline. */
  released: Promise<void>;
  isReleased(): boolean;
}

/**
 * Whether `effect`'s WebGL program is still linking in parallel, so nothing may delete it yet. The Babylon patch's
 * `DisposeOnceLinked` (`Materials/drawWrapper.js`) asks the same of the wrappers Babylon disposes itself, which a
 * patched module cannot hand to this one; unlike `retireOwnedEffect` it releases after its 15 s timeout, as it has no
 * owner to report to. `babylon-internals-contract.test.ts` checks that hunk is applied.
 */
export function isEffectLinking(effect: Effect | null | undefined): effect is Effect {
  if (!effect || effect.isDisposed) return false;
  const engine = effect.getEngine();
  if (engine.isDisposed) return false;
  const pipeline = effect.getPipelineContext();
  return Boolean(pipeline?.isAsync && (pipeline as { program?: unknown }).program) &&
    !effect.isReady() && !(effect.getCompilationError() && effect.allFallbacksProcessed());
}

/**
 * Disposes an owner of `effects` that may be released right after it was built (a chain of a preparation the Scene
 * invalidated), without deleting a program that still links: the browser goes on asking such a program for its link
 * status, which leaves an error on the context for each. Every Effect still linking is kept until its compile settles.
 */
export function disposeKeepingLinkingEffects(effects: Iterable<Effect | null | undefined>, dispose: () => void): void {
  const linking = [...new Set(effects)].filter(isEffectLinking);
  for (const effect of linking) effect._refCount += 1;
  try {
    dispose();
  } finally {
    // The reference held above is now the last one unless another owner shares the Effect.
    for (const effect of linking) retireOwnedEffect(effect, () => effect.dispose());
  }
}

/**
 * Runs `update`, which has an `EffectWrapper` replace its Effect (`updateEffect`), and returns when the replaced one is
 * released, or null without one. Babylon gives back the wrapper's own reference on it (once it has compiled), so the
 * retirement holds and releases one of ours: releasing the wrapper's again would delete a program that a bridge
 * (`bridgeEngineEffects`) or another pass still draws with.
 */
export function retireReplacedEffect(effect: () => Effect | null | undefined, update: () => void): OwnedEffectRetirement | null {
  const previous = effect();
  if (!previous || previous.isDisposed) {
    update();
    return null;
  }
  previous._refCount += 1;
  try {
    update();
  } catch (error) {
    previous.dispose();
    throw error;
  }
  return retireOwnedEffect(previous, () => previous.dispose(), effect() === previous ? 1 : 2);
}

/**
 * Retain one owned DrawWrapper reference while its last WebGL program compiles.
 * Pinned Babylon 9.40: native parallel compilation polls the same program after
 * EffectWrapper.dispose() normally decrements that reference and deletes it.
 * No native refcount, compiler callback, global prototype or frame is replaced.
 */
export function retireOwnedEffect(
  effect: Effect | null,
  disposeResources: () => void,
  /** References the owner and Babylon hold together: with no more than these, the program goes with the release. */
  ownReferences = 1,
): OwnedEffectRetirement {
  let resolveCompletion!: () => void;
  let rejectCompletion!: (error: unknown) => void;
  let resolveReleased!: () => void;
  const completion = new Promise<void>((resolve, reject) => {
    resolveCompletion = resolve;
    rejectCompletion = reject;
  });
  // The owner can retire a pass before its host asks for whenDisposed().
  void completion.catch(() => {});
  const released = new Promise<void>((resolve) => { resolveReleased = resolve; });
  let releasedResources = false;
  let disposedResources = false;
  let attempted = false;
  let queued = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const engine = effect?.getEngine();
  let compiled: Observer<Effect> | null = null;
  let failed: Observer<Effect> | null = null;
  let destroyed: Observer<AbstractEngine> | null = null;
  let lost: Observer<AbstractEngine> | null = null;
  const detach = () => {
    if (timer !== undefined) clearTimeout(timer);
    if (compiled) effect!.onCompileObservable.remove(compiled);
    if (failed) effect!.onErrorObservable.remove(failed);
    if (destroyed) engine!.onDisposeObservable.remove(destroyed);
    if (lost) engine!.onContextLostObservable.remove(lost);
  };
  const uncertain = (reason: string) => rejectCompletion(new Error(
    `Post-process cleanup is uncertain: ${reason}`,
  ));
  const finish = () => {
    if (attempted) return;
    attempted = true;
    try {
      const references = effect?._refCount;
      disposeResources();
      disposedResources = true;
      // PersistentMode deliberately ignores ordinary effect releases. Preserve
      // that caller policy; it is not evidence that our native reference ended.
      if (effect && !effect.isDisposed && effect._refCount === references) {
        uncertain("the native Effect reference was retained");
        return;
      }
      releasedResources = true;
      detach();
      resolveReleased();
      resolveCompletion();
    } catch (error) {
      rejectCompletion(new Error("Post-process cleanup failed", { cause: error }));
      // Do not retry a partially completed native disposal.
    }
  };
  const afterCompiler = () => {
    if (queued || attempted) return;
    queued = true;
    // onCompile/onError run inside Babylon's pipeline finalizer. Releasing in
    // their callback would delete the program before that native stack returns.
    queueMicrotask(finish);
  };
  const pipeline = effect?.getPipelineContext();
  const pending = effect && !effect.isDisposed && !engine!.isDisposed &&
    effect._refCount <= ownReferences &&
    pipeline?.isAsync && Boolean((pipeline as { program?: unknown }).program) &&
    !effect.isReady() && !(effect.getCompilationError() && effect.allFallbacksProcessed());
  if (engine && !engine.isDisposed) {
    destroyed = engine.onDisposeObservable.addOnce(() => {
      if (!attempted) finish();
      // Engine disposal is the final native owner even if our earlier release
      // failed. Keep the reported failure, while allowing eventual CPU cleanup.
      if (effect?.isDisposed && disposedResources && !releasedResources) {
        releasedResources = true;
        detach();
        resolveReleased();
      }
    });
  }
  if (pending || (effect && Effect.PersistentMode && !effect.isDisposed)) {
    compiled = effect!.onCompileObservable.add(afterCompiler);
    failed = effect!.onErrorObservable.add(() => {
      if (effect!.allFallbacksProcessed()) afterCompiler();
    });
    lost = engine!.onContextLostObservable.add(() => uncertain("the graphics context was lost"));
    timer = setTimeout(() => uncertain("native shader compilation did not settle within 15 seconds"), 15_000);
  } else {
    finish();
  }
  return { completion, released, isReleased: () => releasedResources };
}
