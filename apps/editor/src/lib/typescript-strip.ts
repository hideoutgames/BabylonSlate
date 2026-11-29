import { findExecuteTypeScriptNodes, type ScriptBodyTransform } from "@haptic/core";

type Sucrase = typeof import("sucrase");

let sucrase: Promise<Sucrase> | null = null;

/**
 * Sucrase, imported once and only on demand: by Extension code linking and by compiles whose graphs
 * hold Execute TypeScript. It never loads with the editor route, and the player never has it.
 */
export function loadSucrase(): Promise<Sucrase> {
  sucrase ??= import("sucrase").catch((error: unknown) => {
    sucrase = null;
    throw error;
  });
  return sucrase;
}

// A body is a function body: top-level `return`, `await` and `yield` must parse. The wrapper opens and
// closes on lines of its own, so body line N is wrapped line N + 1. Which of them a body may use is
// checked on the stripped code, as for plain JavaScript.
const WRAP_OPEN = "async function* __executeTypeScriptBody() {";
const WRAP_CLOSE = "}";

/** Strips the types from one Execute TypeScript body with `sucrase`, keeping every line where it was. */
export function stripTypeScriptBody(transform: Sucrase["transform"], source: string): ReturnType<ScriptBodyTransform> {
  let code: string;
  try {
    code = transform(`${WRAP_OPEN}\n${source}\n${WRAP_CLOSE}`, {
      transforms: ["typescript"],
      disableESTransforms: true,
      keepUnusedImports: true,
    }).code;
  } catch (error) {
    const loc = (error as { loc?: { line: number; column: number } }).loc;
    const message = (error instanceof Error ? error.message : String(error)).replace(/ \(\d+:\d+\)$/, "");
    const line = loc ? Math.min(Math.max(1, loc.line - 1), source.split("\n").length) : 1;
    return { error: { message, line, column: loc ? Math.max(1, loc.column) : 1 } };
  }
  const lines = code.split("\n");
  // Sucrase keeps the wrapper's own lines as written; anything else means lines moved.
  if (lines[0] !== WRAP_OPEN || lines.at(-1) !== WRAP_CLOSE || lines.length !== source.split("\n").length + 2) {
    return { error: { message: "The TypeScript could not be converted line for line.", line: 1, column: 1 } };
  }
  return { code: lines.slice(1, -1).join("\n") };
}

let stripper: Promise<ScriptBodyTransform> | null = null;

/** The Execute TypeScript body transform, loading Sucrase on first use. No type checking happens. */
export function loadTypeScriptStripper(): Promise<ScriptBodyTransform> {
  stripper ??= loadSucrase().then(({ transform }) => (source: string) => stripTypeScriptBody(transform, source));
  return stripper;
}

/**
 * The transform a compile or validation of `documents` needs: loaded only when one of them holds an
 * Execute TypeScript node with a body, so a project without one never loads Sucrase.
 */
export async function typeScriptStripperFor(documents: unknown): Promise<ScriptBodyTransform | undefined> {
  return findExecuteTypeScriptNodes(documents).length > 0 ? loadTypeScriptStripper() : undefined;
}
