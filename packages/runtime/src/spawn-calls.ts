import type { EngineObject } from "@haptic/object-model";
import { destroyedClassName, type ClassDisplayName } from "./destroyed-access";
import type { ScriptHostServices } from "./script-host-services";

/** The diagnostic code of a function with outputs called on an actor that has not begun play. */
export const SPAWNING_CALL_DIAGNOSTIC_CODE = "runtime.spawningCall";

/** The functions with outputs each host already reported. */
const reported = new WeakMap<ScriptHostServices, Set<string>>();

/**
 * A function called on `object`, whose owner may not run it now. An actor this tick phase spawned runs it right after
 * its Begin Play (`runOnceSpawned`), so the caller goes on with default outputs, which the log says once per function
 * that `answers`. Any other owner does not run it.
 */
export function callOnceSpawned(
  services: ScriptHostServices, displayName: ClassDisplayName, object: EngineObject, member: string, answers: boolean, call: () => void,
): void {
  if (!services.runOnceSpawned?.(object, call) || !answers) return;
  let functions = reported.get(services);
  if (!functions) reported.set(services, functions = new Set());
  const key = `${object.classId}|${member}`;
  if (functions.has(key)) return;
  functions.add(key);
  const message = `"${member}" was called on a ${destroyedClassName(object, displayName)} spawned in the same tick, before its Begin Play. It runs right after Begin Play, so its outputs are empty here. Read them in a later tick, for example after Delay One Tick.`;
  if (services.reportScriptDiagnostic) {
    services.reportScriptDiagnostic({ severity: "warning", code: SPAWNING_CALL_DIAGNOSTIC_CODE, category: "Script", message,
      location: services.locateScriptNode?.() ?? null });
  } else services.log("warning", "Script", message);
}
