import { Vector3 } from "@babylonjs/core/Maths/math.vector";
import {
  NodeParticleBlockConnectionPointTypes,
} from "@babylonjs/core/Particles/Node/Enums/nodeParticleBlockConnectionPointTypes";
import { NodeParticleBlock } from "@babylonjs/core/Particles/Node/nodeParticleBlock";
import type { NodeParticleConnectionPoint } from "@babylonjs/core/Particles/Node/nodeParticleBlockConnectionPoint";
import type { NodeParticleBuildState } from "@babylonjs/core/Particles/Node/nodeParticleBuildState";
import type { Particle } from "@babylonjs/core/Particles/particle";
import type { ParticleSystem } from "@babylonjs/core/Particles/particleSystem";
import { givesNewbornLook } from "./particle-newborn-look";

/**
 * Where a Spawn Emitter's requests go: the world position and velocity of the particle that
 * fired, and the seconds the firing system has simulated, its drain included. The owner applies Limit and Min Interval;
 * the vectors are reused, so it copies what it keeps.
 */
export interface ParticleSpawnSink {
  fire(position: Vector3, velocity: Vector3, now: number): void;
}

type QueueItem = { process: (particle: Particle) => void; previousItem: QueueItem | null; nextItem: QueueItem | null };
/** Babylon 9.40 internals: the update queue, and each simulated step (never one of a paused system) with its seconds. */
type SpawnSystem = { _updateQueueStart: QueueItem | null; _update(newParticles: number): void; _scaledUpdateSpeed: number; isLocal: boolean };

/**
 * Spawn Emitter: an update-queue step, as Babylon's `ParticleTriggerBlock`, that fires while
 * Condition is not 0. Babylon's block clones a system with no Material binding or readiness
 * texture and spaces calls in wall-clock milliseconds; this one hands the particle's world
 * position and velocity, with the seconds simulated so far, to a `ParticleSpawnSink` instead.
 */
export class HapticSpawnBlock extends NodeParticleBlock {
  sink: ParticleSpawnSink | null = null;

  constructor(name: string) {
    super(name);
    this.registerInput("particle", NodeParticleBlockConnectionPointTypes.Particle);
    this.registerInput("condition", NodeParticleBlockConnectionPointTypes.Float, true, 0);
    this.registerOutput("output", NodeParticleBlockConnectionPointTypes.Particle);
  }

  override getClassName(): string {
    return "HapticSpawnBlock";
  }

  get particle(): NodeParticleConnectionPoint {
    return this._inputs[0]!;
  }

  get condition(): NodeParticleConnectionPoint {
    return this._inputs[1]!;
  }

  get output(): NodeParticleConnectionPoint {
    return this._outputs[0]!;
  }

  override _build(state: NodeParticleBuildState): void {
    const built = this.particle.getConnectedValue(state) as ParticleSystem;
    const system = built as unknown as SpawnSystem;
    const sink = this.sink;
    const position = new Vector3();
    const velocity = new Vector3();
    if (sink) {
      // Babylon's own clock (`_actualFrame`) stands still once the system stops, while its last particles still fire.
      let now = 0;
      const update = system._update;
      system._update = function updateOnClock(newParticles) {
        now += system._scaledUpdateSpeed;
        update.call(this, newParticles);
      };
      const item: QueueItem = {
        process: (particle) => {
          // On Spawn's condition holds at birth too: it fires in the particle's first step, once.
          if (givesNewbornLook(built)) return;
          state.particleContext = particle;
          state.systemContext = built;
          if (Number(this.condition.getConnectedValue(state)) === 0) return;
          // A live particle's position is in world space in both Spaces; in Local Space its direction is the emitter's.
          position.copyFrom(particle.position);
          if (system.isLocal && state.emitterWorldMatrix) Vector3.TransformNormalToRef(particle.direction, state.emitterWorldMatrix, velocity);
          else velocity.copyFrom(particle.direction);
          sink.fire(position, velocity, now);
        },
        previousItem: null,
        nextItem: null,
      };
      if (!system._updateQueueStart) system._updateQueueStart = item;
      else {
        let last = system._updateQueueStart;
        while (last.nextItem) last = last.nextItem;
        item.previousItem = last;
        last.nextItem = item;
      }
    }
    this.output._storedValue = built;
  }
}
