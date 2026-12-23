import { materialNodeDefinition, materialNodeTitle, type MaterialBuildPlan, type MaterialDiagnostic, type MaterialDocument, type MaterialFunctionDocument } from "@haptic/shader-graph";

type Functions = Readonly<Record<string, MaterialFunctionDocument>>;

/**
 * Whether `diagnostics` say the Material does not compile, so the checkerboard draws instead
 * (`MaterialLibrary.fallbackFor`): a failure that follows from the plan itself, so the same plan fails again. Not a
 * cancellation, not a texture that is not ready (its own preparation reports it, and the generation hash carries the
 * texture's identity), and not a stall (a compile that saw no shader finish for its bound says nothing about the program).
 */
export function materialDoesNotCompile(diagnostics: readonly Pick<MaterialDiagnostic, "code">[]): boolean {
  return diagnostics.some((diagnostic) => !NOT_THE_PLAN.has(diagnostic.code));
}
const NOT_THE_PLAN: ReadonlySet<string> = new Set(["material.compile.cancelled", "material.missingTexture", "material.compile.stalled"]);

/** What failed to compile in this page by program, so packaging can warn without compiling anything itself. */
const failedPrograms = new Map<string, readonly MaterialDiagnostic[]>();

/** Each edit of a failing graph is another program: the oldest are dropped, since a fixed graph never asks for them again. */
const FAILED_PROGRAM_ENTRIES = 256;

export function noteMaterialProgramFailure(plan: Pick<MaterialBuildPlan, "programHash">, diagnostics: readonly MaterialDiagnostic[]): void {
  failedPrograms.delete(plan.programHash);
  if (failedPrograms.size >= FAILED_PROGRAM_ENTRIES) failedPrograms.delete(failedPrograms.keys().next().value!);
  failedPrograms.set(plan.programHash, diagnostics);
}

/** The program built after all (a failure that was the device's or the Scene's, not the graph's): it is no longer known to fail. */
export function forgetMaterialProgramFailure(plan: Pick<MaterialBuildPlan, "programHash">): void {
  failedPrograms.delete(plan.programHash);
}

export function materialProgramFailure(plan: Pick<MaterialBuildPlan, "programHash">): readonly MaterialDiagnostic[] | undefined {
  return failedPrograms.get(plan.programHash);
}

/** A diagnostic's node by its title, through the Material Function calls that lead to it: `Blur › Custom GLSL`. */
function nodePath(nodeId: string, document: MaterialDocument, functions: Functions): string {
  const titles: string[] = [];
  let nodes = document.nodes;
  for (const id of nodeId.split("/")) {
    const node = nodes.find((entry) => entry.id === id);
    if (!node) break;
    // A node its definition cannot shape titles itself by its type: use the catalog's title instead.
    const title = materialNodeTitle(node, { functions, graphNodes: nodes });
    titles.push(title === node.type ? materialNodeDefinition(node.type)?.title ?? title : title);
    nodes = functions[String(node.properties.functionGuid)]?.nodes ?? [];
  }
  return titles.join(" › ");
}

/** `Material "Rock", node "Custom GLSL": first error; second error`. Each node is named once per run of its errors. */
export function materialFailureMessage(
  label: string,
  diagnostics: readonly Pick<MaterialDiagnostic, "message" | "nodeId">[],
  document: MaterialDocument | undefined,
  functions: Functions,
): string {
  let text = label;
  let named = "";
  diagnostics.forEach((diagnostic, index) => {
    const node = document && diagnostic.nodeId ? nodePath(diagnostic.nodeId, document, functions) : "";
    const lead = node && node !== named ? `node "${node}": ` : "";
    text += index > 0 ? `; ${lead}` : lead ? `, ${lead}` : ": ";
    text += diagnostic.message;
    named = node;
  });
  return text;
}
