import { act, render } from "@testing-library/react";
import { useEffect } from "react";
import { describe, expect, it, vi } from "vitest";
import type { Diagnostic } from "@haptic/scripting";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { useAssetGraphDiagnostics, usePublishDocumentDiagnostics } from "./document-diagnostics";
import { PROJECT_FILES_GRAPH_ID } from "./project-path-diagnostics";

const workspace = vi.hoisted(() => ({ activeDocumentId: "", activateDockPanel: vi.fn() }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => workspace));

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
  usePublishDocumentDiagnostics({ active: codeActive, documentId: CODE_DOCUMENT, path: CODE_PATH, diagnostics: codeRows });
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
      usePublishDocumentDiagnostics({ active: true, documentId: CODE_DOCUMENT, path: CODE_PATH, diagnostics: problems });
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

describe("the rows of an editor with its own Compiler Results", () => {
  const TREE_PATH = "assets/Patrol.behaviourtree.hasset";
  const TREE = `behaviour-tree:${TREE_PATH}`;

  function TreeEditor({ rows, focusNode }: { rows: { severity: "error" | "warning"; code: string; message: string; nodeId?: string }[]; focusNode: (nodeId: string) => void }) {
    useAssetGraphDiagnostics({ documentId: TREE, kind: "behaviour-tree", path: TREE_PATH, rows, focusNode });
    return null;
  }

  it("shows a Material Instance's as they are found, also after Play replaced the list: it has no graph to compile", () => {
    const PATH = "assets/Rock.matinst.hasset", INSTANCE = `material-instance:${PATH}`;
    const skipped = [{ severity: "warning" as const, code: "material.override", message: "The parent has no such parameter." }];
    let rows: string[] = [], validation!: ReturnType<typeof useValidation>;
    const focusNode = vi.fn();
    function InstanceEditor() {
      validation = useValidation();
      rows = useAssetGraphDiagnostics({ documentId: INSTANCE, kind: "material-instance", path: PATH, rows: skipped, live: false, focusNode }).map((row) => row.code);
      return null;
    }
    workspace.activeDocumentId = INSTANCE;
    render(<ValidationProvider scopeKey={INSTANCE}><InstanceEditor /></ValidationProvider>);
    expect([rows, validation.diagnostics.map((row) => row.code)]).toEqual([["material.override"], ["material.override"]]);
    act(() => validation.setDiagnostics([]));
    expect(rows).toEqual(["material.override"]);
  });

  it("count for the open documents, and an error opened from another tab focuses its node", () => {
    let shown!: ReturnType<typeof useValidation>;
    function Probe() { shown = useValidation(); return null; }
    const focusNode = vi.fn();
    const missingKey = { severity: "error" as const, code: "bt.missing_key", message: "Blackboard key is missing.", nodeId: "wait" };
    const view = (scopeKey: string, rows = [missingKey]) => {
      workspace.activeDocumentId = scopeKey;
      return <ValidationProvider scopeKey={scopeKey} retainScopeKeys={["scene:Main", TREE]}><Probe /><TreeEditor rows={rows} focusNode={focusNode} /></ValidationProvider>;
    };
    const { rerender } = render(view(TREE));
    // Found while editing, it waits for a compile.
    expect(shown.openErrors).toEqual([]);
    act(() => shown.revealDiagnostics([{ documentId: TREE, path: TREE_PATH, content: {}, rows: [{ ...missingKey, assetGuid: TREE_PATH, graphId: TREE }] }]));
    expect(shown.openErrors.map(({ diagnostic }) => diagnostic)).toEqual([expect.objectContaining({ ...missingKey, assetGuid: TREE_PATH, graphId: TREE })]);
    // Play from the Scene reports the same row there.
    rerender(view("scene:Main"));
    const played = shown.openErrors[0]!.diagnostic;
    act(() => shown.setDiagnostics([played]));
    expect(shown.openErrors).toHaveLength(1);
    expect(focusNode).not.toHaveBeenCalled();
    act(() => shown.setFocusDiagnostic(played, TREE));
    rerender(view(TREE));
    expect(focusNode).toHaveBeenCalledExactlyOnceWith("wait");
    expect(workspace.activateDockPanel).toHaveBeenCalledWith("behaviour-tree-graph");
    // Fixed in the tree, it leaves the Scene's results too.
    rerender(view(TREE, []));
    expect(shown.openErrors).toEqual([]);
  });
});
