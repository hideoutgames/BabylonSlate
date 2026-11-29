import { PrecisionDate } from "@babylonjs/core/Misc/precisionDate";
import { GPUParticleSystem } from "@babylonjs/core/Particles/gpuParticleSystem";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { Scene } from "@babylonjs/core/scene";

interface SceneGameClock {
  pausedAt: number | null;
  pausedMilliseconds: number;
}
const clocks = new WeakMap<Scene, SceneGameClock>();

/** No observer or clock allocation until an owner actually pauses this Scene. */
export function setSceneGameTimePaused(scene: Scene, paused: boolean): void {
  let clock = clocks.get(scene);
  if (!clock) {
    if (!paused) return;
    clock = { pausedAt: PrecisionDate.Now, pausedMilliseconds: 0 };
    clocks.set(scene, clock);
    return;
  }
  if (paused === (clock.pausedAt !== null)) return;
  const now = PrecisionDate.Now;
  if (paused) clock.pausedAt = now;
  else {
    clock.pausedMilliseconds += Math.max(0, now - clock.pausedAt!);
    clock.pausedAt = null;
    // Babylon 9.29 Animatable uses wall time independently of Engine delta.
    // Reset its existing clock so resuming never consumes the paused interval.
    if (scene._animationTimeLast) scene._animationTimeLast = now;
  }
}

export function isSceneGameTimePaused(scene: Scene): boolean {
  const clock = clocks.get(scene);
  return clock !== undefined && clock.pausedAt !== null;
}

/**
 * PrecisionDate domain, with paused intervals removed; compatible with Engine.startTime. `now` defaults to the time
 * this runs at; a frame's draw passes the frame's own time (`frameClockMs`, same timeline) so time-driven materials
 * advance by the display's refresh, not by when the callback happened to run.
 */
export function sceneGameTimeNow(scene: Scene, now: number = PrecisionDate.Now): number {
  const clock = clocks.get(scene);
  return clock ? (clock.pausedAt ?? now) - clock.pausedMilliseconds : now;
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
