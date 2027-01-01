import { pageFileUrl } from "./build-id";

/** The counters' file of a game with the debugger, beside `index.html`. */
export function debugMemoryUrl(): string {
  return pageFileUrl(import.meta.env.DEV ? "./src/debug-memory.ts" : "./player-debug-memory.js");
}

/** The counters of a game with the debugger. A URL made at run time keeps them out of the player that every game ships. */
export async function loadDebugMemory(): Promise<typeof import("./debug-memory")> {
  return await import(/* @vite-ignore */ debugMemoryUrl()) as typeof import("./debug-memory");
}
