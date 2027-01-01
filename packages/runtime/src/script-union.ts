/** The compiled scripts a page has given its running game, for Play in the editor and the player alike. */
import type { ControlMessage, ScriptBundleEntry } from "@haptic/bridge";
import { compiledScriptKey } from "./compiled-script-key";

type LoadScripts = Extract<ControlMessage, { type: "loadScripts" }>;

/** Same module and metadata: the runtime keeps a held script that compares equal. */
function sameScript(held: ScriptBundleEntry | undefined, next: ScriptBundleEntry): boolean {
  return held === next || (held !== undefined && held.source === next.source &&
    JSON.stringify({ ...held, source: "" }) === JSON.stringify({ ...next, source: "" }));
}

/**
 * A replacing `loadScripts` reduced to the scripts the runtime does not hold, retaining the held ones that stay;
 * null when the runtime already holds exactly this union. Anything else is sent as it is.
 */
function scriptDelta(held: ReadonlyMap<string, ScriptBundleEntry> | null,
  control: LoadScripts): LoadScripts | null {
  if (!held || !control.replace || control.retain || control.spawn?.length) return control;
  const union = new Set(control.scripts.map(compiledScriptKey));
  const changed = control.scripts.filter((script) => !sameScript(held.get(compiledScriptKey(script)), script));
  if (!changed.length && [...held.keys()].every((key) => union.has(key))) return null;
  const sent = new Set(changed.map(compiledScriptKey));
  return { ...control, scripts: changed, retain: [...union].filter((key) => held.has(key) && !sent.has(key)) };
}

/** What the runtime holds once `control` is delivered. */
function heldScriptsAfter(held: ReadonlyMap<string, ScriptBundleEntry> | null,
  control: LoadScripts): Map<string, ScriptBundleEntry> | null {
  if (control.replace) {
    if (control.retain && !held) return null;
    const next = new Map(control.retain?.flatMap((key) => held?.has(key) ? [[key, held.get(key)!] as const] : []) ?? []);
    for (const script of control.scripts) next.set(compiledScriptKey(script), script);
    return next;
  }
  if (!held) return null;
  const next = new Map(held);
  for (const script of control.scripts) next.set(compiledScriptKey(script), script);
  return next;
}

/**
 * The scripts the runtime holds, by `compiledScriptKey`: the boot scripts, then each union a `loadScripts` delivered. A
 * load then sends only what changed, with the names of the scripts that stay.
 */
export function createScriptUnion(boot: readonly ScriptBundleEntry[]) {
  /** Null after a failed delivery, so the next one sends its whole union again. */
  let held: Map<string, ScriptBundleEntry> | null = new Map(boot.map((script) => [compiledScriptKey(script), script]));
  /** `held` as a list, made when it is first asked for after a delivery. */
  let listed: readonly object[] | null = null;
  return {
    /** Whether what the runtime holds is known. */
    get known(): boolean { return held !== null; },
    /** The scripts the runtime holds, the same objects while they stay; unlike any other list while that is not known. */
    get scripts(): readonly object[] { return held ? listed ??= [...held.values()] : [{}]; },
    /** What to send for `control`; null when the runtime holds exactly its union. */
    delta: (control: LoadScripts): LoadScripts | null => scriptDelta(held, control),
    /** The runtime took `control`, whole or as its delta. */
    delivered(control: LoadScripts): void { held = heldScriptsAfter(held, control); listed = null; },
    /** A delivery failed. */
    forget(): void { held = listed = null; },
  };
}
