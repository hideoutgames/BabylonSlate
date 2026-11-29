import { analyzeCodeSource, type CodeSourceAnalysis } from "./code-source";
import { loadSucrase } from "./typescript-strip";

/** Reads Code sources once Sucrase and acorn have loaded. */
export interface CodeTools {
  analyze(source: string, expectedParent: string): CodeSourceAnalysis;
  /** Parses stripped JavaScript as a module (acorn), for the node API's scan (`code-api-compile.ts`). */
  parse(code: string): unknown;
}

let tools: Promise<CodeTools> | null = null;
let loaded: CodeTools | null = null;

/**
 * The tools when they have loaded, else null. Synchronous readers (a graph palette reading an open
 * Code tab's members) use it: an open Code tab has loaded them.
 */
export function loadedCodeTools(): CodeTools | null {
  return loaded;
}

/**
 * Sucrase (the type strip) and acorn (the parser), imported once and only when a Code asset is
 * opened, compiled or validated; the editor route and the player never load them for this.
 */
export function loadCodeTools(): Promise<CodeTools> {
  tools ??= Promise.all([loadSucrase(), import("acorn")]).then(([sucrase, acorn]): CodeTools => {
    // Analyses are pure in the source and Parent; an open editor re-reads the same text often.
    const memo = new Map<string, CodeSourceAnalysis>();
    loaded = {
      analyze(source: string, expectedParent: string) {
        const key = `${expectedParent}\0${source}`;
        const cached = memo.get(key);
        if (cached) return cached;
        const analysis = analyzeCodeSource(source, {
          transform: sucrase.transform as unknown as Parameters<typeof analyzeCodeSource>[1]["transform"],
          parse: acorn.parse as unknown as Parameters<typeof analyzeCodeSource>[1]["parse"],
          expectedParent,
        });
        if (memo.size >= 64) memo.delete(memo.keys().next().value!);
        memo.set(key, analysis);
        return analysis;
      },
      parse: (code) => acorn.parse(code, { ecmaVersion: "latest", sourceType: "module", locations: true }),
    };
    return loaded;
  }).catch((error: unknown) => {
    tools = null;
    throw error;
  });
  return tools;
}
