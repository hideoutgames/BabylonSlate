/** The asset load states a page tells its running game, for Play in the editor and the player alike. */
import type { ControlMessage } from "@haptic/bridge";
import type { RuntimeAssetLoadState } from "@haptic/core";
import type { RuntimeDriver } from "./driver";

export interface AssetStatePublisherOptions {
  worker(): { postControl(control: ControlMessage): void } | null;
  runtime?(): Pick<RuntimeDriver, "setAssetLoadStates"> | null;
  /** Every asset a game that has heard nothing yet is told about, whatever changed; without it, only what changed. */
  catalog?: Iterable<string>;
}

/**
 * The game merges the states it is told and changes none itself, so each publish sends only those that changed since its
 * receiver, the worker or the runtime in the page, last took one.
 */
export function createAssetStatePublisher({ worker, runtime, catalog }: AssetStatePublisherOptions) {
  let posted = new Map<string, RuntimeAssetLoadState>();
  let postedTo: object | null = null;
  return {
    /** What the game was last told of `guid`. */
    told: (guid: string): RuntimeAssetLoadState | undefined => posted.get(guid),
    publish(guids: Iterable<string>, stateOf: (guid: string) => RuntimeAssetLoadState): void {
      const thread = worker();
      const target = thread ?? runtime?.();
      if (!target) return;
      if (target !== postedTo) { postedTo = target; posted = new Map(); guids = catalog ?? guids; }
      const states: Array<{ guid: string; state: RuntimeAssetLoadState }> = [];
      for (const guid of guids) {
        const state = stateOf(guid);
        if (posted.get(guid) !== state) states.push({ guid, state });
      }
      if (!states.length) return;
      if (thread) thread.postControl({ type: "assetLoadStates", states });
      else runtime?.()?.setAssetLoadStates(states);
      for (const { guid, state } of states) posted.set(guid, state);
    },
  };
}
