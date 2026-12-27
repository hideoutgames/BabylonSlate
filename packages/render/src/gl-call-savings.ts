import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import type { GpuDebugPart } from "@haptic/core";
import { filterGlState, glStateFilter } from "./gl-state-filter";

/**
 * What a frame no longer asks of WebGL because the context holds it already (`gl-state-filter.ts`).
 * Every project Engine is built with it. It is the page's, not a Scene's: a Play view that switched it off for a
 * comparison puts it back when it ends.
 */
export function saveGlCalls(engine: AbstractEngine): void {
  filterGlState(engine);
}

/** `gpudebug glstate on|off`; any other part is not its. */
export function setGlCallSaving(engine: AbstractEngine, part: GpuDebugPart, enabled: boolean): void {
  if (part === "glstate") glStateFilter(engine)?.setEnabled(enabled);
}

export function restoreGlCallSavings(engine: AbstractEngine): void {
  for (const part of ["glstate"] as const) setGlCallSaving(engine, part, true);
}
