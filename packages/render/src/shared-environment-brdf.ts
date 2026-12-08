import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { BaseTexture } from "@babylonjs/core/Materials/Textures/baseTexture";
import { FloatingOriginCurrentScene } from "@babylonjs/core/Materials/floatingOriginMatrixOverrides";
import { GetEnvironmentBRDFTexture } from "@babylonjs/core/Misc/brdfTextureTools";
import type { Observer } from "@babylonjs/core/Misc/observable";
import { Scene } from "@babylonjs/core/scene";
import { registerEngineSharedTextures } from "./engine-shared-textures";

/**
 * One environment BRDF table per Engine instead of one per Scene. Babylon builds the table on first request for each
 * Scene (`GetEnvironmentBRDFTexture`): a PNG decode, an upload and an RGBD expansion pass per Scene, so a Play with a
 * world and eight Scene Layers decoded and uploaded it nine times. Here it is built once, in a virtual Scene the Engine
 * never renders and no Scene disposes, and every Scene the Engine adds is handed it before anything asks (Babylon
 * returns a Scene's `environmentBRDFTexture` when one is set). After a context loss, Babylon re-expands the table from
 * its Scene's `onBeforeRenderObservable`, which a virtual Scene never raises: the Engine's frames raise it instead.
 *
 * Every lit Material on the Engine waits for the table, so a table whose load or RGBD expansion fails is built again,
 * at the next Engine frame (`BRDF_BUILD_ATTEMPTS` in all), and the Scenes drawing the failed one are handed the new
 * one; each failure is logged with its causes (the expansion reports an `AggregateError` whose message alone names none).
 */
interface SharedBrdf {
  host: Scene;
  texture: BaseTexture;
  frames: Observer<AbstractEngine> | null;
  restored: Observer<AbstractEngine>;
}

/** Builds of the table one Engine tries before it gives up: a failure that repeats is not a passing state. */
const BRDF_BUILD_ATTEMPTS = 3;

const shared = new WeakMap<AbstractEngine, SharedBrdf>();
const installed = new WeakSet<AbstractEngine>();
const failures = new WeakMap<AbstractEngine, number>();

/** An error and, for an `AggregateError`, each of its causes with its stack. */
function describeFailure(error: unknown): string {
  const describe = (value: unknown) => value instanceof Error ? value.stack ?? `${value.name}: ${value.message}` : String(value);
  if (error instanceof AggregateError) return [describe(error), ...error.errors.map((inner, index) => `cause ${index + 1}: ${describe(inner)}`)].join("\n");
  return describe(error);
}

function build(engine: AbstractEngine): SharedBrdf {
  // A Scene constructed on a large-world Engine takes over Babylon's current floating-origin Scene, which only the next
  // rendered Scene sets back: keep the current one.
  const floatingOrigin = FloatingOriginCurrentScene.getScene;
  const host = new Scene(engine, { virtual: true });
  FloatingOriginCurrentScene.getScene = floatingOrigin;
  host.detachControl();
  const texture = GetEnvironmentBRDFTexture(host);
  const entry: SharedBrdf = { host, texture, frames: null, restored: null! };
  // Babylon's own restore handler waits for the host Scene to render; raise its frames on the Engine's until then.
  entry.restored = engine.onContextRestoredObservable.add(() => {
    if (entry.frames) return;
    entry.frames = engine.onBeginFrameObservable.add(() => {
      if (host.isDisposed) return;
      host.onBeforeRenderObservable.notifyObservers(host);
      if (!texture.isReady() || !host.onBeforeRenderObservable.hasObservers()) return;
      engine.onBeginFrameObservable.remove(entry.frames);
      entry.frames = null;
    });
  });
  texture.getInternalTexture()?.onErrorObservable.add((failure) => {
    if (shared.get(engine) !== entry) return;
    const attempt = (failures.get(engine) ?? 0) + 1;
    failures.set(engine, attempt);
    const causes = describeFailure(failure.exception ?? failure.message);
    if (attempt >= BRDF_BUILD_ATTEMPTS) {
      console.error(`[render] The environment BRDF table failed to build ${attempt} times; lit Materials on this Engine cannot draw. ${causes}`);
      return;
    }
    console.warn(`[render] The environment BRDF table failed to build (attempt ${attempt} of ${BRDF_BUILD_ATTEMPTS}); building it again. ${causes}`);
    // Not from inside the failing decode: the next Engine frame replaces it.
    engine.onBeginFrameObservable.addOnce(() => {
      if (shared.get(engine) === entry && !engine.isDisposed) replace(engine, entry);
    });
  });
  return entry;
}

function release(engine: AbstractEngine, entry: SharedBrdf): void {
  engine.onContextRestoredObservable.remove(entry.restored);
  if (entry.frames) engine.onBeginFrameObservable.remove(entry.frames);
  entry.frames = null;
  entry.host.dispose();
}

/** Builds the table again and hands it to every Scene that drew `failed`. */
function replace(engine: AbstractEngine, failed: SharedBrdf): void {
  const next = build(engine);
  shared.set(engine, next);
  for (const scene of engine.scenes) {
    if (scene.environmentBRDFTexture !== failed.texture) continue;
    scene.environmentBRDFTexture = next.texture;
    scene.markAllMaterialsAsDirty(1);
  }
  release(engine, failed);
}

function brdfFor(engine: AbstractEngine): BaseTexture {
  const existing = shared.get(engine);
  if (existing) return existing.texture;
  const entry = build(engine);
  shared.set(engine, entry);
  registerEngineSharedTextures(engine, () => [shared.get(engine)?.texture]);
  return entry.texture;
}

/**
 * Hand every Scene `engine` adds from now on the Engine's one environment BRDF table. Idempotent. The table and its
 * virtual Scene live as long as the Engine.
 */
export function shareEnvironmentBrdf(engine: AbstractEngine): void {
  if (installed.has(engine)) return;
  installed.add(engine);
  engine.onNewSceneAddedObservable.add((scene) => {
    if (!scene.environmentBRDFTexture) scene.environmentBRDFTexture = brdfFor(engine);
  });
  engine.onDisposeObservable.addOnce(() => {
    const entry = shared.get(engine);
    shared.delete(engine);
    if (entry) release(engine, entry);
  });
}

/** Test seam: the Engine's shared table, if built. */
export function sharedEnvironmentBrdf(engine: AbstractEngine): BaseTexture | undefined {
  return shared.get(engine)?.texture;
}
