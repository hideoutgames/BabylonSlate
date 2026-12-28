import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { docsRoot } from "./sidebar";

const repoRoot = path.resolve(docsRoot, "..");

/**
 * Every source whose diagnostics reach Compiler Results: the graph validators (and the rules they register), the
 * Code asset checks, the stored-value checks, Play's compile step, extension graphs, the Material and Particle Graph
 * builders, the post-process passes and the GLSL converter. A new validator file belongs here.
 */
const VALIDATOR_SOURCES = [
  "packages/scripting/src/validate.ts",
  "packages/scripting/src/flow-switch-pins.ts",
  "packages/scripting/src/data-values.ts",
  "packages/scripting/src/math-expression/parse.ts",
  "packages/scripting-nodes/src/actor.ts",
  "packages/scripting-nodes/src/animation.ts",
  "packages/scripting-nodes/src/behaviour-tree.ts",
  "packages/scripting-nodes/src/material-pin-domains.ts",
  "packages/scripting-nodes/src/math-expression.ts",
  "packages/scripting-nodes/src/numeric-operators.ts",
  "packages/scripting-nodes/src/physics.ts",
  "packages/scripting-nodes/src/scene-layer.ts",
  "packages/debugger/src/validation.ts",
  "apps/editor/src/services/graph-validation.ts",
  "apps/editor/src/lib/owned-actor-gets.ts",
  "apps/editor/src/lib/anim-graph-events.ts",
  "apps/editor/src/lib/timeline-clip-diagnostics.ts",
  "apps/editor/src/lib/timeline-script-catalog.ts",
  "apps/editor/src/lib/actor-transform-diagnostics.ts",
  "apps/editor/src/lib/physics-pairing-diagnostics.ts",
  "apps/editor/src/lib/single-component-diagnostics.ts",
  "apps/editor/src/lib/class-variable-value-diagnostics.ts",
  "apps/editor/src/lib/type-value-diagnostics.ts",
  "apps/editor/src/lib/material-instance-rows.ts",
  "apps/editor/src/services/play-content-service.ts",
  "packages/assets/src/extension-graph.ts",
  "packages/physics/src/pairing.ts",
  "apps/editor/src/lib/code-source.ts",
  "apps/editor/src/lib/project-path-diagnostics.ts",
  "apps/editor/src/lib/code-validation.ts",
  "apps/editor/src/lib/code-compile.ts",
  "apps/editor/src/lib/code-api-compile.ts",
  "apps/editor/src/lib/code-async-calls.ts",
  "apps/editor/src/lib/code-interfaces.ts",
  "apps/editor/src/lib/code-class-values.ts",
  "apps/editor/src/services/code-compiler.ts",
  "packages/behaviour-tree/src/validate.ts",
  "packages/anim-graph/src/graph.ts",
  "packages/shader-graph/src/validate.ts",
  "packages/shader-graph/src/parameters.ts",
  "packages/shader-graph/src/named-reroute.ts",
  "packages/shader-graph/src/material-instance.ts",
  "packages/shader-graph/src/global-parameter.ts",
  "packages/shader-graph/src/lower.ts",
  "packages/particle-graph/src/validate.ts",
  "packages/render/src/material-compiler.ts",
  "packages/render/src/material-glsl-diagnostics.ts",
  "packages/render/src/particle-graph-realize.ts",
  "packages/render/src/framegraph-post-process.ts",
  "packages/render/src/post-process-material.ts",
  "packages/render/src/scene-post-process-plan.ts",
  "packages/shader-graph/src/glsl-to-material.ts",
];

const CODE = String.raw`[a-z][A-Za-z_]*(?:\.[A-Za-z0-9_-]+)+`;
const literals = (text: string) => [...text.matchAll(new RegExp(`"(${CODE})"`, "g"))].map((match) => match[1]!);

/** The codes the sources name as constants, which one source may import from another. */
const CONSTANTS = new Map(VALIDATOR_SOURCES.flatMap((file) =>
  [...readFileSync(path.join(repoRoot, file), "utf8").matchAll(new RegExp(`const ([A-Z][A-Z0-9_]*) = "(${CODE})"`, "g"))]
    .map((match) => [match[1]!, match[2]!] as const)));

/**
 * The diagnostic codes a source emits, read from its text (this test reads source as its contract): string literals
 * in a `code:` property (ternaries and named constants included), the first string argument of a reporting helper
 * (`report`, `missing`, `warn`, `push…`, `diag…`), a `…Code = …;` choice, and Data value issues, which the editor
 * reports as `data.<issue>`.
 */
function emittedCodes(file: string): string[] {
  const text = readFileSync(path.join(repoRoot, file), "utf8");
  const codes: string[] = [];
  for (const match of text.matchAll(/\bcode:\s*/g)) {
    const expression = text.slice(match.index + match[0].length, match.index + match[0].length + 300)
      .split(/\bmessage\b|\bseverity\b|\bnodeId\b|\bassetGuid\b|\bpath\b|\bline\b|\}/)[0]!;
    codes.push(...literals(expression));
    for (const [name, value] of CONSTANTS) if (new RegExp(`\\b${name}\\b`).test(expression)) codes.push(value);
  }
  for (const match of text.matchAll(new RegExp(String.raw`\b(?:report|missing|warn|push\w*|diag\w*)\(\s*(?:\w+,\s*)?"(${CODE})"`, "g"))) {
    codes.push(match[1]!);
  }
  for (const match of text.matchAll(/\w*[cC]ode\s*=\s*([^;]{0,200});/g)) codes.push(...literals(match[1]!));
  if (file.endsWith("data-values.ts")) {
    for (const match of text.matchAll(/issue\(issues,\s*"([a-z-]+)"/g)) codes.push(`data.${match[1]!}`);
  }
  return codes;
}

/** The codes `docs/scripting/diagnostics.md` lists: the first cell of each table row. */
function documentedCodes(): string[] {
  const page = readFileSync(path.join(docsRoot, "scripting/diagnostics.md"), "utf8");
  return [...page.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]!);
}

describe("the Diagnostics page", () => {
  it("lists each code the validators emit once, and no code they no longer emit", () => {
    const emitted = [...new Set(VALIDATOR_SOURCES.flatMap(emittedCodes))].sort();
    const documented = documentedCodes();
    // The extraction still finds the codes it is meant to: one from each kind of source.
    expect(emitted).toEqual(expect.arrayContaining([
      "pin.missing_input", "member.missing_function", "type.unbound_enum", "data.out-of-range", "mathExpression.parse",
      "subsystem.not_subsystem", "code.input_dynamic", "material.compile.stalled", "particle.compile.typeMismatch",
    ]));
    expect(documented.filter((code, index) => documented.indexOf(code) !== index)).toEqual([]);
    expect([...documented].sort()).toEqual(emitted);
  });
});
