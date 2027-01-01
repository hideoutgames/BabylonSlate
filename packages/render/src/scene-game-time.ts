import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { Scene } from "@babylonjs/core/scene";

/** Game time in milliseconds, in the PrecisionDate domain: `base` at `since`, running at `rate` unless paused. */
interface SceneGameClock {
  base: number;
  since: number;
  rate: number;
  paused: boolean;
}
const clocks = new WeakMap<Scene, SceneGameClock>();

/** The Scene's clock with `base` brought to now, made when the Scene first leaves real time. */
function clockAt(scene: Scene, now: number): SceneGameClock {
  let clock = clocks.get(scene);
  if (!clock) clocks.set(scene, clock = { base: now, since: now, rate: 1, paused: false });
  if (!clock.paused) clock.base += (now - clock.since) * clock.rate;
  clock.since = now;
  return clock;
}

/** No observer or clock allocation until an owner actually pauses this Scene. */
export function setSceneGameTimePaused(scene: Scene, paused: boolean): void {
  if (paused === (clocks.get(scene)?.paused ?? false)) return;
  const now = PrecisionDate.Now;
  clockAt(scene, now).paused = paused;
  // Babylon 9.40 Animatable uses wall time independently of Engine delta.
  // Reset its existing clock so resuming never consumes the paused interval.
  if (!paused && scene._animationTimeLast) scene._animationTimeLast = now;
}

/** How fast the Scene's game time runs (`setSimulationTimeScale`): 1 is real time, 0 holds it as the game's own pause does. */
export function setSceneGameTimeRate(scene: Scene, rate: number): void {
  const next = Number.isFinite(rate) ? Math.max(0, rate) : 1;
  if (next !== (clocks.get(scene)?.rate ?? 1)) clockAt(scene, PrecisionDate.Now).rate = next;
}

export function isSceneGameTimePaused(scene: Scene): boolean {
  return clocks.get(scene)?.paused === true;
}

/**
 * PrecisionDate domain, with paused intervals removed and slowed ones shortened; compatible with Engine.startTime. `now` defaults to the time
 * this runs at; a frame's draw passes the frame's own time (`frameClockMs`, same timeline) so time-driven materials
 * advance by the display's refresh, not by when the callback happened to run.
 */
export function sceneGameTimeNow(scene: Scene, now: number = PrecisionDate.Now): number {
  const clock = clocks.get(scene);
  return !clock ? now : clock.paused ? clock.base : clock.base + (now - clock.since) * clock.rate;
}

/** Capability validation runs only for an explicitly requested paused redraw. */
export function pausedSceneRedrawIssue(scene: Scene): string | undefined {
  if (!isSceneGameTimePaused(scene)) return;
  for (const system of scene.particleSystems) {
    if (!system.isStarted()) continue;
    if (!((system instanceof ParticleSystem || system instanceof GPUParticleSystem) && system.paused))
      return `Paused redraw is unavailable for particle system "${system.name}" (${system.getClassName()}).`;
  }
}

/** Internal draw boundary shared by the FrameGraph and direct Scene.render callers. */
export function renderSceneWithGameTime(scene: Scene, updateCameras = true): void {
  const issue = pausedSceneRedrawIssue(scene);
  if (issue) throw new Error(issue);
  const paused = isSceneGameTimePaused(scene);
  scene.render(updateCameras, paused, paused);
}
