import { RuntimeContinuationCancelled } from "../simulation-waits";

/** What a wait rejects with that a later call of its Retriggerable Delay ended: nothing a host tells of. */
export const replacedWait = (): Error => new RuntimeContinuationCancelled("retriggered");
