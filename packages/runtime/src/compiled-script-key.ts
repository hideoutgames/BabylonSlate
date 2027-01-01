import type { CompiledScript } from "./script-context-types";

/** An AnimationGraph asset may own several independently compiled Class modules. Its own module: a game's page reads it, and holds no script host. */
export function compiledScriptKey(script: Pick<CompiledScript, "assetGuid" | "classId">): string {
  return JSON.stringify([script.assetGuid, script.classId]);
}
