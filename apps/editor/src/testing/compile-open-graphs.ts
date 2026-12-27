import { act } from "@testing-library/react";
import type { useValidation } from "../context/validation-context";
import type { OpenDocument } from "../services/document-service";
import { openGraphDiagnostics } from "../services/open-graph-diagnostics";
import type { ProjectService } from "../services/project-service";

/**
 * What a compile does to the open graph documents, for a test that mounts an editor without the toolbar, a save or
 * Play: the real check of each one's content, shown in its Compiler Results list. `project` holds only what the check
 * of those documents reads.
 */
export async function compileOpenGraphs(
  validation: ReturnType<typeof useValidation>,
  documents: readonly { id: string; ref: { kind: string; path: string; label?: string }; content: unknown }[],
  project: { registry?: unknown; extensions?: unknown; loadDocument?: (kind: string, path: string) => Promise<unknown> } = {},
): Promise<void> {
  const open = documents as unknown as OpenDocument[];
  const checks = await openGraphDiagnostics(open, {
    open, project: { loadDocument: async () => { throw new Error("Not in this test's project."); }, ...project } as unknown as ProjectService, projectDocument: null,
  });
  act(() => validation.revealDiagnostics(checks));
}
