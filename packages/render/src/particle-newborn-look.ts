import type { Particle } from "@babylonjs/core/Particles/particle";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";

type QueueItem = { process: (particle: Particle, system: ParticleSystem) => void; previousItem: QueueItem | null; nextItem: QueueItem | null };
/** Babylon 9.40 internals: the queues, and what a step's seconds and life ratio are read from. */
type Internals = {
  _createQueueStart: QueueItem | null;
  _updateQueueStart: QueueItem | null;
  _scaledUpdateSpeed: number;
  _tempScaledUpdateSpeed: number;
  _ratio: number;
  _update(newParticles: number): void;
};

/** Systems whose update steps run now for a particle's look at birth, not for a step of its life. */
const looking = new WeakSet<object>();

/** Whether `system`'s update steps run for a newborn's look: an effect on anything but the particle waits for its first step. */
export function givesNewbornLook(system: object): boolean {
  return looking.has(system);
}

/**
 * A graph's particles are updated from the frame after their birth, and Babylon draws them in between as Create
 * Particle and the Shape made them: unturned under Align Angle, uncoloured under Update Color. This runs the update
 * steps once at birth over no time, for that first picture alone. Before the first real step each particle takes back
 * what it was born with, so no step counts twice: neither one over time nor one that changes a value by itself.
 * Where no time makes a value invalid (a division by Delta Time), the first picture is the particle as it was born.
 * Only values a particle keeps for its life (a Per Particle Random, a Local Variable) stay from this first read.
 */
export function installNewbornLook(system: ParticleSystem): void {
  const internals = system as unknown as Internals;
  if (!internals._updateQueueStart || !internals._createQueueStart) return;
  const newborns: { particle: Particle; id: number; born: Particle }[] = [];
  const spare: Particle[] = [];
  const item: QueueItem = {
    process: (particle) => {
      const born = spare.pop() ?? (Object.create(null) as Particle);
      keep(particle, born);
      newborns.push({ particle, id: particle.id, born });
      const { _scaledUpdateSpeed: step, _tempScaledUpdateSpeed: own, _ratio: ratio } = internals;
      internals._scaledUpdateSpeed = internals._tempScaledUpdateSpeed = internals._ratio = 0;
      particle._properties.directionScale = 0;
      looking.add(system);
      try {
        for (let update = internals._updateQueueStart; update; update = update.nextItem) update.process(particle, system);
      } finally {
        looking.delete(system);
        internals._scaledUpdateSpeed = step;
        internals._tempScaledUpdateSpeed = own;
        internals._ratio = ratio;
      }
      if (!drawable(particle)) keep(born, particle);
    },
    previousItem: null,
    nextItem: null,
  };
  let last = internals._createQueueStart;
  while (last.nextItem) last = last.nextItem;
  item.previousItem = last;
  last.nextItem = item;
  const update = internals._update;
  internals._update = function updateFromBirth(newParticles) {
    for (const { particle, id, born } of newborns.splice(0)) {
      // A system reset meanwhile gave the object to nobody, or to another life.
      if (particle.id === id) keep(born, particle);
      spare.push(born);
    }
    update.call(this, newParticles);
  };
}

/** Whether everything a particle is drawn by is a finite number. */
function drawable({ position, direction, color, scale, size, angle }: Particle): boolean {
  // An infinite or invalid part makes the sum so too.
  return Number.isFinite(position.x + position.y + position.z + direction.x + direction.y + direction.z
    + color.r + color.g + color.b + color.a + scale.x + scale.y + size + angle);
}

/** Copies what the update steps can change of a particle. */
function keep(from: Particle, to: Particle): void {
  for (const key of ["position", "direction", "color", "scale"] as const) {
    if (to[key]) (to[key] as { copyFrom(value: unknown): unknown }).copyFrom(from[key]);
    else (to as unknown as Record<string, unknown>)[key] = from[key].clone();
  }
  to.size = from.size;
  to.angle = from.angle;
  to.cellIndex = from.cellIndex;
}
