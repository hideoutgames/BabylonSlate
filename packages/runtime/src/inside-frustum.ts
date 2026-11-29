import type { CommandMessage } from "@haptic/bridge";
import type { Actor, ActorComponent } from "@haptic/object-model";
import type { RuntimeSubsystem } from "./runtime-subsystems";

interface InsideFrustumHost {
  /** The render slot of the actor's visual, if it has one. */
  slot(actor: Actor): number | undefined;
  emit(command: CommandMessage): void;
}

interface Watch {
  readonly id: number;
  readonly serial: number;
  readonly slotId: number;
}

/**
 * Inside Frustum, the MeshComponent's read-only engine variable. The worker has no visual bounds (a Model's are only
 * known once the renderer loads it, with its Material, deformer and pose padding), so the renderer answers: a
 * component's first read sends one `watchInsideFrustum`, and from then on the renderer reports the watched components
 * that meet the frustum of the camera it draws the world through (`insideFrustum`, only when an answer changes).
 * A read is a map lookup and a bit test; components no script reads cost nothing on either side.
 *
 * A watch lasts until its slot is released. Its id is then reused, so a report counts for a watch only once it
 * covers the watch's serial (the renderer had taken it when it measured); until then the watch reads false, as
 * every read does where nothing renders (a headless session).
 */
export class InsideFrustumWatches implements RuntimeSubsystem {
  private readonly host: InsideFrustumHost;
  private readonly watches = new Map<ActorComponent, Watch>();
  private readonly slotWatches = new Map<number, ActorComponent[]>();
  private readonly freeIds: number[] = [];
  private nextId = 0;
  private serial = 0;
  private inside: Uint32Array = new Uint32Array(0);
  private reportedSerial = 0;

  constructor(host: InsideFrustumHost) {
    this.host = host;
  }

  /**
   * Whether the component's visual met the main view's frustum when the renderer last measured. False for a hidden
   * actor or component, a Scene Layer actor and an actor with no visual.
   */
  read(component: ActorComponent): boolean {
    const actor = component.owner;
    if (!actor || actor.destroyed || component.destroyed || actor.sceneLayerId) return false;
    if (actor.getVariable("visible") === false || component.getVariable("visible") === false) return false;
    const slotId = this.host.slot(actor);
    if (slotId === undefined) return false;
    let watch = this.watches.get(component);
    if (!watch || watch.slotId !== slotId) watch = this.watch(component, slotId, watch);
    if (this.reportedSerial < watch.serial) return false;
    const word = watch.id >>> 5;
    return word < this.inside.length && (this.inside[word]! & (1 << (watch.id & 31))) !== 0;
  }

  /** The renderer's `insideFrustum` report; it owns `inside` from now on. */
  apply(inside: Uint32Array, serial: number): void {
    this.inside = inside;
    this.reportedSerial = serial;
  }

  releaseSlot(slotId: number): void {
    const components = this.slotWatches.get(slotId);
    if (!components) return;
    this.slotWatches.delete(slotId);
    for (const component of components) {
      const watch = this.watches.get(component);
      if (!watch || watch.slotId !== slotId) continue;
      this.watches.delete(component);
      this.freeIds.push(watch.id);
    }
  }

  dispose(): void {
    this.watches.clear();
    this.slotWatches.clear();
    this.freeIds.length = 0;
    this.inside = new Uint32Array(0);
  }

  private watch(component: ActorComponent, slotId: number, previous: Watch | undefined): Watch {
    // A component whose actor moved to another slot: the old slot's watch ends with that slot.
    const id = previous ? previous.id : this.freeIds.pop() ?? this.nextId++;
    const watch: Watch = { id, serial: ++this.serial, slotId };
    this.watches.set(component, watch);
    const components = this.slotWatches.get(slotId);
    if (components) components.push(component);
    else this.slotWatches.set(slotId, [component]);
    this.host.emit({ type: "watchInsideFrustum", watchId: id, serial: watch.serial, slotId, componentId: component.guid });
    return watch;
  }
}
