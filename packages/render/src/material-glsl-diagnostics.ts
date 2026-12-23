import type { Effect } from "@babylonjs/core/Materials/effect";
import type { MaterialDiagnostic, MaterialOperation } from "@haptic/shader-graph";

type GlslSource = Pick<Effect, "vertexSourceCode" | "fragmentSourceCode"> & Partial<Pick<Effect, "defines" | "getPipelineContext" | "getEngine">>;

/** Babylon keeps a failed link as the thrown Error's `stack`: the shader log, then JS frames. Report the log. */
export function shaderLinkLog(errors: string): string {
  const lines = errors.split("\n");
  const frame = lines.findIndex((line, index) => index > 0 && /^\s+at\s/.test(line));
  return (frame < 0 ? lines : lines.slice(0, frame)).join("\n").replace(/^Error:\s*/, "").trim();
}

/** The log split into one entry per shader error, each with its stage; a log without error lines is one entry. */
export function shaderErrorRows(errors: string): string[] {
  const log = shaderLinkLog(errors);
  const stage = /^(?:VERTEX|FRAGMENT) SHADER /.exec(log)?.[0] ?? "";
  const rows = log.split("\n").flatMap((line) => {
    const start = line.search(/ERROR:\s*\d+:\d+/);
    return start < 0 ? [] : [`${stage}${line.slice(start).trim()}`];
  });
  return rows.length ? [...new Set(rows)] : [log];
}

/** `materialGlslDiagnostic` for each error of a compile's log. */
export function materialGlslDiagnostics(errors: string, operations: readonly MaterialOperation[], effect?: GlslSource | null): MaterialDiagnostic[] {
  return shaderErrorRows(errors).map((row) => materialGlslDiagnostic(row, operations, effect));
}

export function customGlslFunctionName(id: string): string {
  return `custom_${Array.from(id, (char) => char.codePointAt(0)!.toString(16)).join("_")}`;
}

export function materialGlslDiagnostic(message: string, operations: readonly MaterialOperation[], effect?: GlslSource | null): MaterialDiagnostic {
  const custom = operations.filter((operation) => operation.nodeType === "custom.glsl");
  const anchor = (operation: MaterialOperation) => [...operation.source.callPath, operation.source.nodeId].join("/");
  const diagnostic: MaterialDiagnostic = { code: "material.compile.glsl", message, severity: "error", ...(custom.length === 1 ? { nodeId: anchor(custom[0]!) } : {}) };
  const shaderLine = Number(/ERROR:\s*\d+:(\d+)/.exec(message)?.[1]);
  if (!shaderLine || !effect) return diagnostic;
  const matches: MaterialDiagnostic[] = [];
  // Exhausted fallbacks release the pipeline. Effect then returns processed
  // source without the version/defines that Babylon prepended for the driver.
  const prefix = effect.getPipelineContext?.() === null
    ? (effect.getEngine?.().shaderPlatformName === "WEBGL2" ? "#version 300 es\n#define WEBGL2 \n" : "") + (effect.defines ? `${effect.defines}\n` : "")
    : "";
  for (const [stage, source] of [["vertex", effect.vertexSourceCode], ["fragment", effect.fragmentSourceCode]] as const) {
    if (/FRAGMENT SHADER/i.test(message) && stage !== "fragment" || /VERTEX SHADER/i.test(message) && stage !== "vertex") continue;
    const lines = (prefix + source).split("\n");
    for (const operation of custom) {
      const marker = lines.findIndex((line) => line.includes(`// CUSTOM_BODY_${customGlslFunctionName(operation.id)}`));
      const line = shaderLine - marker - 1;
      if (marker < 0 || line < 1 || line > String(operation.properties.body ?? "").split("\n").length) continue;
      matches.push({ ...diagnostic, nodeId: anchor(operation), line, stage, message: `${stage === "vertex" ? "Vertex" : "Fragment"} GLSL, line ${line}: ${message.replace(/^.*ERROR:\s*\d+:\d+:\s*/, "")}` });
    }
  }
  // Source processors and drivers vary. Never invent an ambiguous source location.
  return matches.length === 1 ? matches[0]! : diagnostic;
}
