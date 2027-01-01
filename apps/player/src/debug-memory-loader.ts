/** The counters of a game with the debugger. A URL made at run time keeps them out of the player that every game ships. */
export async function loadDebugMemory(): Promise<typeof import("./debug-memory")> {
  const url = new URL(import.meta.env.DEV ? "./src/debug-memory.ts" : "./player-debug-memory.js", document.baseURI).href;
  return await import(/* @vite-ignore */ url) as typeof import("./debug-memory");
}
