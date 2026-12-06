import type { ExtensionCompiledGraph } from "@haptic/core";
import type { ExtensionGraphDiagnostic, ExtensionGraphDocument } from "./extension-graph";
import type { ExtensionGraphTypeContribution } from "./extension-graph-types";

/** Compiles a graph asset to script; `graph` is null when any diagnostic is an error. */
export function compileExtensionGraph(
  document: ExtensionGraphDocument,
  graphType: ExtensionGraphTypeContribution,
  asset: { guid: string; name: string },
): { graph: ExtensionCompiledGraph | null; diagnostics: ExtensionGraphDiagnostic[] } {
  // WP C implements.
  void document;
  void graphType;
  void asset;
  return { graph: null, diagnostics: [] };
}
