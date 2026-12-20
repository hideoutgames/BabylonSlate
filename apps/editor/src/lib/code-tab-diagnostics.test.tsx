import { act, render } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it } from "vitest";
import type { Diagnostic } from "@haptic/scripting";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { usePublishCodeTabDiagnostics } from "./code-tab-diagnostics";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

const CODE_PATH = "assets/Knocker.code.hasset";
const CODE_DOCUMENT = `code:${CODE_PATH}`;
const CLASS_PATH = "assets/Knocked.class.hasset";
const CLASS_DOCUMENT = `graph:${CLASS_PATH}`;

const row = (code: string, assetGuid: string, graphId: string): Diagnostic =>
  ({ severity: "error", code, message: code, assetGuid, graphId });

/** A graph Class publishing its rows as the graph panel does, beside a Code tab, and the list Compiler Results shows. */
function Workspace({ codeActive, codeRows, seen }: { codeActive: boolean; codeRows: Diagnostic[]; seen: (rows: readonly Diagnostic[]) => void }) {
  const { diagnostics, setDiagnostics } = useValidation();
  useEffect(() => {
    if (codeActive) return;
    setDiagnostics([row("member.override_sealed", CLASS_PATH, "fn-knock")], {
      replaces: (entry) => entry.assetGuid === CLASS_PATH || entry.graphId === CLASS_DOCUMENT,
    });
  }, [codeActive, setDiagnostics]);
  usePublishCodeTabDiagnostics({ active: codeActive, documentId: CODE_DOCUMENT, path: CODE_PATH, diagnostics: codeRows });
  seen(diagnostics);
  return null;
}

describe("a Code tab's rows in Compiler Results", () => {
  it("keeps the Project Files row about its own file, and that row's refresh keeps the Code tab's", () => {
    let shown: readonly Diagnostic[] = [];
    const projectFile = row("path.case_conflict", CODE_PATH, PROJECT_FILES_GRAPH_ID);
    /** The Compiler Results panel's Project Files rows, published as it does, beside the active Code tab. */
    function ProjectFiles({ rows: files }: { rows: Diagnostic[] }) {
      const { diagnostics, setDiagnostics } = useValidation();
      useEffect(() => {
        setDiagnostics(files, { replaces: (entry) => entry.graphId === PROJECT_FILES_GRAPH_ID });
      }, [files, setDiagnostics]);
      shown = diagnostics;
      return null;
    }
    function CodeTab({ rows: problems }: { rows: Diagnostic[] }) {
      usePublishCodeTabDiagnostics({ active: true, documentId: CODE_DOCUMENT, path: CODE_PATH, diagnostics: problems });
      return null;
    }
    const view = (files: Diagnostic[], problems: Diagnostic[]) => (
      <ValidationProvider scopeKey={CODE_DOCUMENT}>
        <ProjectFiles rows={files} />
        <CodeTab rows={problems} />
      </ValidationProvider>
    );
    const syntax = row("code.syntax", CODE_PATH, CODE_DOCUMENT);
    const { rerender } = render(view([projectFile], [syntax]));
    expect(shown.map((entry) => entry.code).sort()).toEqual(["code.syntax", "path.case_conflict"]);
    // The Code tab's problems change: the Project Files row about the same file stays.
    act(() => rerender(view([projectFile], [])));
    expect(shown.map((entry) => entry.code)).toEqual(["path.case_conflict"]);
    act(() => rerender(view([projectFile], [syntax])));
    // The Project Files rows refresh (the file was renamed): the Code tab's row stays.
    act(() => rerender(view([], [syntax])));
    expect(shown.map((entry) => entry.code)).toEqual(["code.syntax"]);
  });

  it("leaves the active Class's rows alone while the Code tab is behind it, and shows its own when it is active", () => {
    let shown: readonly Diagnostic[] = [];
    const seen = (rows: readonly Diagnostic[]) => { shown = rows; };
    const view = (codeActive: boolean, codeRows: Diagnostic[]) => (
      <ValidationProvider scopeKey={codeActive ? CODE_DOCUMENT : CLASS_DOCUMENT}>
        <Workspace codeActive={codeActive} codeRows={codeRows} seen={seen} />
      </ValidationProvider>
    );
    const { rerender } = render(view(false, []));
    expect(shown.map((entry) => entry.code)).toEqual(["member.override_sealed"]);
    // The hidden Code tab's problems change (its text was edited and committed): the Class's row stays.
    act(() => rerender(view(false, [row("code.syntax", CODE_PATH, CODE_DOCUMENT)])));
    expect(shown.map((entry) => entry.code)).toEqual(["member.override_sealed"]);
    // Active, the Code tab lists its own problems, and replaces only them as they change.
    act(() => rerender(view(true, [row("code.syntax", CODE_PATH, CODE_DOCUMENT)])));
    expect(shown.map((entry) => entry.code)).toEqual(["code.syntax"]);
    act(() => rerender(view(true, [])));
    expect(shown).toEqual([]);
  });
});
