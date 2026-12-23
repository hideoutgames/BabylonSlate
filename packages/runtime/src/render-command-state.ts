import type { CommandMessage, PlayLightProperties } from "@haptic/bridge";
import type { Actor, ActorComponent } from "@haptic/object-model";
import type { RuntimeSubsystem } from "./runtime-subsystems";

/** One cell of a `setTilemapCells`. */
export type TilemapCellWrite = Extract<CommandMessage, { type: "setTilemapCells" }>["writes"][number];

/**
 * What `RenderCommandEmitter` last sent for each render slot's component
 * commands, so a later sync can send only a change or the clearing command. A
 * released slot forgets it: the renderer drops its view with the despawn.
 */
export class RenderCommandState implements RuntimeSubsystem {
  /** Slots whose last `setAreaLights` sent lights. */
  readonly areaLightSlots = new Set<number>();
  /** Slots whose last `setLights2D` sent lights. */
  readonly light2DSlots = new Set<number>();
  /** Slots whose last `setOccluders2D` sent shapes. */
  readonly occluder2DSlots = new Set<number>();
  /** The last 2D shadow casters sent per slot, so an unchanged frame or republish sends nothing. */
  readonly occluder2DSignatures = new Map<number, string>();
  /** Slots whose last `setActorOutlines` sent outlines. */
  readonly outlineSlots = new Set<number>();
  /** Last `setActorDeformers` payload per slot, serialized. */
  readonly deformerSnapshots = new Map<number, string>();
  /** Actors whose deformers changed mid-tick; flushed after the tick. */
  readonly dirtyDeformerActors = new Set<Actor>();
  /** Lights written mid-tick; flushed after the tick. */
  readonly dirtyLights = new Set<ActorComponent>();
  /** What each light was last sent with, by an assignment or `setLight`. */
  readonly lights = new WeakMap<ActorComponent, PlayLightProperties>();
  /** Actors whose component transforms changed mid-tick; flushed after the tick. */
  readonly dirtyComponentTransformActors = new Set<Actor>();
  /** The posed binding classes (lights, fog, decals, probes, captures) a moved component carries, sent with the actor's transforms. */
  readonly dirtyPosedBindings = new Map<Actor, Set<string>>();
  /** Cells Set Tile wrote mid-tick, in order, by Tilemap component and map; flushed after the tick. */
  readonly tilemapCellWrites = new Map<ActorComponent, Map<string, TilemapCellWrite[]>>();
  /** Slots with a configured render target capture. */
  readonly captureSlots = new Set<number>();
  /** Slots whose last `setFogVolumes` sent volumes. */
  readonly fogVolumeSlots = new Set<number>();
  /** Slots whose last `setDecals` sent decals. */
  readonly decalSlots = new Set<number>();
  /** Slots whose last `setReflectionProbes` sent probes. */
  readonly reflectionProbeSlots = new Set<number>();
  /** Slots whose last `assignMesh` sent a visual, so losing it sends the empty one. */
  readonly meshSlots = new Set<number>();
  /** What the last mesh assignment of each Scene Layer slot said of its 2D Buttons (`refreshOverlayButtons`). */
  readonly overlayButtons = new Map<number, string>();

  releaseSlot(slotId: number, owner: Actor | undefined): void {
    this.areaLightSlots.delete(slotId);
    this.light2DSlots.delete(slotId);
    this.occluder2DSlots.delete(slotId);
    this.occluder2DSignatures.delete(slotId);
    this.outlineSlots.delete(slotId);
    this.deformerSnapshots.delete(slotId);
    if (owner) {
      this.dirtyDeformerActors.delete(owner);
      this.dirtyComponentTransformActors.delete(owner);
      this.dirtyPosedBindings.delete(owner);
    }
    this.captureSlots.delete(slotId);
    this.fogVolumeSlots.delete(slotId);
    this.decalSlots.delete(slotId);
    this.reflectionProbeSlots.delete(slotId);
    this.meshSlots.delete(slotId);
    this.overlayButtons.delete(slotId);
  }
}
