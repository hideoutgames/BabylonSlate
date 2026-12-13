import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import type { Particle } from "@babylonjs/core/Particles/particle";
import { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import type { Scene } from "@babylonjs/core/scene";
import { afterEach, describe, expect, it } from "vitest";
import { installParticleGraphEffectScale, PARTICLE_VERTEX_SIZE_OFFSET } from "./particle-effect-scale";
import { PARTICLE_BILLBOARD_MODES } from "./particle-render-modes";
import { createTestEngine } from "./test-support/test-engine";

const cleanups: Array<() => void> = [];
afterEach(() => { while (cleanups.length) cleanups.pop()?.(); });

type Internals = {
  _useInstancing: boolean;
  _vertexData: Float32Array;
  _vertexBufferSize: number;
  _createVertexBuffers: () => void;
  _appendParticleVertices: (offset: number, particle: Particle) => void;
};

function scene(): Scene {
  const handle = createTestEngine();
  cleanups.push(() => { handle.scene.dispose(); handle.engine.dispose(); });
  return handle.scene;
}

/** A CPU system emitting 6 particles a frame of size 0.5 × Scale (1.5, 2.5), stepped as pre-warm frames. */
function emitting(host: Scene, configure: (system: ParticleSystem) => void = () => {}): ParticleSystem {
  const system = new ParticleSystem("scaled", 64, host);
  system.emitter = Vector3.Zero();
  system.emitRate = 600;
  system.minSize = system.maxSize = 0.5;
  system.minScaleX = system.maxScaleX = 1.5;
  system.minScaleY = system.maxScaleY = 2.5;
  system.minLifeTime = system.maxLifeTime = 10;
  configure(system);
  system.start(0);
  return system;
}

const step = (system: ParticleSystem, frames = 6) => { for (let i = 0; i < frames; i += 1) system.animate(true); };

/** Size X and Y of every vertex copy `_appendParticleVertices` writes for `particle`. */
function drawnSizes(system: ParticleSystem, particle: Particle): number[][] {
  const internals = system as unknown as Internals;
  internals._appendParticleVertices(0, particle);
  const copies = internals._useInstancing ? 1 : 4;
  return Array.from({ length: copies }, (_, copy) => {
    const offset = copy * internals._vertexBufferSize + PARTICLE_VERTEX_SIZE_OFFSET;
    return [internals._vertexData[offset]!, internals._vertexData[offset + 1]!];
  });
}

describe("installParticleGraphEffectScale", () => {
  it.each([
    { name: "Camera Facing", billboard: PARTICLE_BILLBOARD_MODES.all, sheet: false },
    { name: "Stretched with a Sprite Sheet and ramp data", billboard: PARTICLE_BILLBOARD_MODES.stretched, sheet: true },
  ].flatMap((config) => [true, false].map((instancing) => ({ ...config, instancing }))))(
    "scales each written vertex copy exactly once ($name, instancing $instancing)", (config) => {
      const system = emitting(scene(), (configured) => {
        configured.billboardMode = config.billboard;
        if (config.sheet) {
          configured.isAnimationSheetEnabled = true;
          configured.useRampGradients = true;
        }
        const internals = configured as unknown as Internals;
        internals._useInstancing = config.instancing;
        internals._createVertexBuffers();
      });
      installParticleGraphEffectScale(system, 2);
      step(system);
      const particle = system.particles[0]!;
      expect(drawnSizes(system, particle)).toEqual(Array.from({ length: config.instancing ? 1 : 4 }, () => [1.5, 2.5]));
      // The particle keeps its authored size and scale: only the drawn copy is scaled.
      expect([particle.size, particle.scale.x, particle.scale.y]).toEqual([0.5, 1.5, 2.5]);
    });

  it("keeps stamping when Babylon replaces the size creation step (adding a size gradient)", () => {
    const system = emitting(scene());
    installParticleGraphEffectScale(system, 2);
    system.addSizeGradient(0, 0.5);
    step(system);
    expect(system.particles.length).toBeGreaterThan(0);
    for (const particle of system.particles) {
      expect(drawnSizes(system, particle)[0]).toEqual([particle.scale.x * particle.size * 2, particle.scale.y * particle.size * 2]);
    }
  });

  it("moves the stamp with the particle Babylon copies into a dead one's slot, and restamps recycled particles", () => {
    const system = emitting(scene());
    const holder = installParticleGraphEffectScale(system, 2);
    step(system, 3);
    holder.scale = 3;
    step(system, 3);
    const particles = system.particles;
    const first = particles[0]!;
    const last = particles[particles.length - 1]!;
    expect(drawnSizes(system, first)[0]).toEqual([1.5, 2.5]);
    expect(drawnSizes(system, last)[0]).toEqual([2.25, 3.75]);
    // Killing the first particle moves the last one's state (born at 3) into the first one's object.
    system.recycleParticle(first);
    expect(system.particles[0]).toBe(first);
    expect(drawnSizes(system, first)[0]).toEqual([2.25, 3.75]);
    // The dead object returns to the stock and is born again at the current scale.
    holder.scale = 4;
    const count = system.particles.length;
    step(system, 2);
    expect(system.particles.length).toBeGreaterThan(count);
    expect(system.particles.includes(last)).toBe(true);
    expect(drawnSizes(system, last)[0]).toEqual([3, 5]);
  });
});
