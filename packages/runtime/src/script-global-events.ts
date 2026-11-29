import type { EngineObject } from "@haptic/object-model";
import type { ScriptExtras } from "./script-context-types";

/**
 * How deep one Global Event's Call may nest inside its own receivers. Deeper Calls are skipped
 * with an error, so receivers that call each other back cannot overflow the worker's stack.
 */
export const GLOBAL_EVENT_MAX_DEPTH = 64;

/** What a receiver runs as when a Global Event it handles is called. */
export interface GlobalEventReceiverSpec {
  /**
   * The registration's identity: one registration per key. An object's key is the object, released with it; a host
   * that runs a class as another object keys each instance with a token of its own.
   */
  readonly key: object;
  /** The class whose compiled scripts answer. */
  readonly classId: string;
  /** `self` of the runs; the key itself for an object, the actor for an Animation Object or a Behaviour Tree Task. */
  readonly self: EngineObject | null;
  /**
   * Scripts keyed by exactly `classId` answer, never its ancestors (an Animation Graph's Animation Object, a Behaviour
   * Tree Task class): those hosts run only their own class's events. Otherwise the nearest class in the lineage that
   * has the event runs, as for every lifecycle event.
   */
  readonly exact?: boolean;
  /** Script extras of each run (an Animation Object's variable store, a Task's Finish Execute and Blackboard). */
  readonly extras?: () => ScriptExtras | undefined;
  /** False once the registration has ended without its key being released (a Task finished, a graph replaced). */
  readonly alive?: () => boolean;
  /**
   * A Code binding (`Engine.GlobalEvents.bind`): it handles exactly `event`, and runs `run` with the Call's arguments
   * and a context for `self`, instead of a compiled event entry.
   */
  readonly handler?: { readonly event: string; run(args: Record<string, unknown>, ctx: unknown): unknown };
}

type Receiver = GlobalEventReceiverSpec & {
  removed: boolean;
  /** The events whose built lists hold this receiver. */
  readonly events: Set<string>;
};

/**
 * Global Event receivers of one script session. A receiver registers once, when its script becomes active (an
 * object's Begin Play or On Init, a Task's activation, an Animation Object's initialization), and goes when its key
 * is released. Delivery order is registration order. Each event's receiver list is built from that order on its first
 * Call (`handles`, which reads the loaded scripts), kept current by later registrations and releases, and rebuilt
 * after a script reload (`invalidate`). Never saved; dropped with the host when Play stops.
 */
export class GlobalEventReceivers {
  /** Every registration, in registration order (Map insertion order). */
  private readonly receivers = new Map<object, Receiver>();
  /** Built lists by event; copy-on-write while that event is dispatching, so a Call iterates a snapshot. */
  private readonly byEvent = new Map<string, Receiver[]>();
  /** Nesting depth of each event's Calls. */
  private readonly depth = new Map<string, number>();
  private readonly handles: (receiver: GlobalEventReceiverSpec, event: string) => boolean;

  constructor(handles: (receiver: GlobalEventReceiverSpec, event: string) => boolean) {
    this.handles = handles;
  }

  /** Registers `spec`, unless its key already is; a registration made during a Call joins the next one. */
  register(spec: GlobalEventReceiverSpec): void {
    if (this.receivers.has(spec.key)) return;
    const receiver: Receiver = { ...spec, removed: false, events: new Set() };
    this.receivers.set(spec.key, receiver);
    for (const [event, list] of this.byEvent) {
      if (!this.handles(receiver, event)) continue;
      receiver.events.add(event);
      if ((this.depth.get(event) ?? 0) > 0) this.byEvent.set(event, [...list, receiver]);
      else list.push(receiver);
    }
  }

  /** Drops `key`'s registration (its object was destroyed or released, or its Task ended). */
  forget(key: object): void {
    const receiver = this.receivers.get(key);
    if (!receiver) return;
    receiver.removed = true;
    this.receivers.delete(key);
    for (const event of receiver.events) {
      const list = this.byEvent.get(event);
      if (list) this.byEvent.set(event, list.filter((entry) => entry !== receiver));
    }
  }

  /** After a script reload the loaded events changed: each list is rebuilt from registration order on its next Call. */
  invalidate(): void {
    for (const receiver of this.receivers.values()) receiver.events.clear();
    this.byEvent.clear();
  }

  /** Live registrations, in registration order (for tests and the inspector). */
  registered(): GlobalEventReceiverSpec[] {
    return [...this.receivers.values()];
  }

  /**
   * Runs `invoke` for every receiver of `event`, in registration order, over the list as it was when the Call began:
   * a receiver registered meanwhile waits for the next Call, and one released or ended meanwhile is skipped.
   */
  dispatch(
    event: string,
    isLive: (receiver: GlobalEventReceiverSpec) => boolean,
    invoke: (receiver: GlobalEventReceiverSpec) => void,
    tooDeep: () => void,
  ): void {
    let list = this.byEvent.get(event);
    if (!list) {
      list = [];
      for (const receiver of this.receivers.values()) {
        if (!this.handles(receiver, event)) continue;
        receiver.events.add(event);
        list.push(receiver);
      }
      this.byEvent.set(event, list);
    }
    if (list.length === 0) return;
    const depth = this.depth.get(event) ?? 0;
    if (depth >= GLOBAL_EVENT_MAX_DEPTH) {
      tooDeep();
      return;
    }
    const snapshot = list;
    this.depth.set(event, depth + 1);
    try {
      for (let index = 0; index < snapshot.length; index++) {
        const receiver = snapshot[index]!;
        if (receiver.removed) continue;
        if (!isLive(receiver)) {
          this.forget(receiver.key);
          continue;
        }
        invoke(receiver);
      }
    } finally {
      this.depth.set(event, depth);
    }
  }
}
