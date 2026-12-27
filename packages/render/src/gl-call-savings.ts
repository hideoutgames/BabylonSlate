import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { GpuDebugPart } from "@haptic/core";
import { filterGlState, glStateFilter } from "./gl-state-filter";
import { keepUniformValues, setKeptUniformValues } from "./kept-uniform-values";

/**
 * What a frame no longer asks of WebGL because the context or the program holds it already
 * (`gl-state-filter.ts`, `kept-uniform-values.ts`). Every project Engine is built with
 * both. They are the page's, not a Scene's: a Play view that switched one off for a comparison puts it back when it ends.
 */
export function saveGlCalls(engine: AbstractEngine): void {
  filterGlState(engine);
  keepUniformValues();
}

/** `gpudebug glstate|uniformvalues on|off`; any other part is not one of these. */
export function setGlCallSaving(engine: AbstractEngine, part: GpuDebugPart, enabled: boolean): void {
  if (part === "glstate") glStateFilter(engine)?.setEnabled(enabled);
  else if (part === "uniformvalues") setKeptUniformValues(enabled);
}

export function restoreGlCallSavings(engine: AbstractEngine): void {
  for (const part of ["glstate", "uniformvalues"] as const) setGlCallSaving(engine, part, true);
}
