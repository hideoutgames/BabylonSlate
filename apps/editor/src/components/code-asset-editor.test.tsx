import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { ValidationProvider, useValidation } from "../context/validation-context";
import { CodeAssetEditor } from "./code-asset-editor";
import { EditorReadOnlyContext } from "@haptic/editor-kit";

const harness = vi.hoisted(() => ({
  compiles: 0,
  documents: [] as unknown[],
  registry: { list: () => [] as unknown[] },
  epoch: 0,
  lock: { readOnly: false, reason: null as string | null, revision: 0 },
  restored: [] as string[],
}));

vi.mock("../services/code-compiler", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../services/code-compiler")>();
  return {
    ...actual,
    compileCodeDocumentsWith: (...args: Parameters<typeof actual.compileCodeDocumentsWith>) => {
      harness.compiles += 1;
      return actual.compileCodeDocumentsWith(...args);
    },
  };
});
// CodeMirror needs a laid-out page; the tab only reads its text.
vi.mock("./lazy-code-editors", () => ({
  LazyCodeBodyEditor: ({ value, onChange, marks, bodyLine }: { value: string; onChange: (value: string) => void; marks: unknown; bodyLine?: number }) => (
    <textarea aria-label="Code" value={value} data-marks={JSON.stringify(marks)} data-line={bodyLine} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    openDocuments: harness.documents,
    assetRegistry: harness.registry,
    registryEpoch: harness.epoch,
    getAuthoringLock: () => harness.lock,
    restoreCodeSource: async (_documentId: string, source: string) => { harness.restored.push(source); },
  })),
);

const search = vi.hoisted(() => ({ current: null as null | { pendingTarget: unknown; clearPendingTarget: () => void } }));
vi.mock("../context/project-search-context", () => ({ useOptionalProjectSearch: () => search.current }));

const validation = { current: null as ReturnType<typeof useValidation> | null };
function Validation() {
  validation.current = useValidation();
  return null;
}
const tab = () => (
  <DocumentWorkspaceProvider documentId="code:H">
    <ValidationProvider scopeKey="code:H">
      <CodeAssetEditor active />
      <Validation />
    </ValidationProvider>
  </DocumentWorkspaceProvider>
);
const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });

async function openTab(source: string) {
  harness.epoch = 0;
  harness.registry = { list: () => [] };
  harness.compiles = 0;
  harness.documents = [{ id: "code:H", ref: { kind: "code", path: "assets/Hero.code.hasset", label: "Hero" }, content: { source } }];
  const view = render(tab());
  await waitFor(() => expect(harness.compiles).toBeGreaterThan(0), { timeout: 10_000 });
  await settle();
  harness.compiles = 0;
  return view;
}
const type = async (value: string) => {
  fireEvent.change(screen.getByLabelText("Code"), { target: { value } });
  await settle();
};

afterEach(() => {
  cleanup();
  search.current = null;
  harness.restored = [];
  harness.lock = { readOnly: false, reason: null, revision: 0 };
});

it("says why it cannot be edited while documents are read-only, and nothing otherwise", async () => {
  await openTab("export default class Hero extends Actor {\n}\n");
  expect(screen.queryByTestId("code-read-only")).toBeNull();
  cleanup();
  harness.lock = { readOnly: true, reason: "Read-only during Simulation Play", revision: 1 };
  await openTab("export default class Hero extends Actor {\n}\n");
  expect(screen.getByTestId("code-read-only").textContent).toBe("Read-only during Simulation Play");
});

it("compiles once for each change to the source, also when its problems change", async () => {
  const source = "export default class Hero extends Actor {\n}\n";
  await openTab(source);
  await type(`${source}// x\n`);
  expect(harness.compiles).toBe(1);
  await type(source.replace("Actor", "Nope"));
  expect(harness.compiles).toBe(2);
  expect(screen.getByTestId("code-problems").textContent).toContain("Nope");
});

it("leaves Play's results about it alone while its checks load or its source does not parse, and clears them once they are fixed", async () => {
  await openTab("export default class Hero extends Nope {\n}\n");
  const played = [...validation.current!.diagnostics];
  expect(played.map((row) => row.severity)).toContain("error");
  cleanup();
  const view = (scopeKey: string, open: boolean) => (
    <DocumentWorkspaceProvider documentId="code:H">
      <ValidationProvider scopeKey={scopeKey} retainScopeKeys={["scene", "code:H"]}>
        {open ? <CodeAssetEditor active={scopeKey === "code:H"} /> : null}
        <Validation />
      </ValidationProvider>
    </DocumentWorkspaceProvider>
  );
  const { rerender } = render(view("scene", false));
  act(() => validation.current!.setDiagnostics(played));
  const sceneRows = async (open = true) => {
    rerender(view("scene", open));
    const rows = validation.current!.diagnostics.map((row) => row.code);
    rerender(view("code:H", open));
    await settle();
    return rows;
  };
  // Opened, looked at and left: nothing is fixed.
  rerender(view("code:H", true));
  await settle();
  expect(await sceneRows()).toEqual(played.map((row) => row.code));
  await type("export default class Hero extends Nope {\n  over(\n}\n");
  expect(validation.current!.diagnostics.map((row) => row.code)).toEqual(["code.syntax"]);
  expect(await sceneRows()).toEqual(played.map((row) => row.code));
  await type("export default class Hero extends Actor {\n}\n");
  expect(await sceneRows()).toEqual([]);
});

it("writes a missing source with class names its file and its Parent declare, though both file names start with a digit", async () => {
  // Never edited since New Asset made them: `2D Gate` is a child of `2D Door`.
  harness.registry = { list: () => [
    { path: "assets/2D_Door.code.hasset", header: { type: "Code", name: "2D Door", guid: "door", parentClass: "Actor", payload: { codeClassName: "_2D_Door" } } },
    { path: "assets/2D_Gate.code.hasset", header: { type: "Code", name: "2D Gate", guid: "gate", parentClass: "2D_Door", payload: { codeClassName: "_2D_Gate" } } },
  ] };
  harness.documents = [{ id: "code:H", ref: { kind: "code", path: "assets/2D_Gate.code.hasset", label: "2D Gate" }, content: { source: "", sourceMissing: true } }];
  render(tab());
  fireEvent.click(screen.getByRole("button", { name: "Create From Template" }));
  expect(harness.restored).toEqual([expect.stringMatching(/^export default class _2D_Gate extends _2D_Door \{/)]);
  cleanup();
  // With its `extends` gone, the problem shows the line to write.
  harness.documents = [{ id: "code:H", ref: { kind: "code", path: "assets/2D_Gate.code.hasset", label: "2D Gate" }, content: { source: "export default class _2D_Gate {\n}\n" } }];
  render(tab());
  await waitFor(() => expect(screen.getByTestId("code-problems").textContent).toContain("class _2D_Gate extends _2D_Door"), { timeout: 10_000 });
});

it("compiles again when the class it extends joins the project", async () => {
  const view = await openTab("export default class Hero extends Base {\n}\n");
  expect(screen.getByTestId("code-problems").textContent).toContain("Base");
  harness.registry = { list: () => [{ path: "assets/Base.code.hasset", header: { type: "Code", name: "Base", guid: "base", parentClass: "Actor", payload: { codeClassName: "Base" } } }] };
  harness.epoch += 1;
  view.rerender(tab());
  await settle();
  expect(screen.queryByTestId("code-problems")).toBeNull();
});

it.each([
  ["Global Event", 'Engine.GlobalEvents.call("Scored#00000000-0000-4000-8000-000000000001", { score: 1 });', "is not a Global Event of this project",
    { type: "GlobalEvent", payload: { name: "Scored", fields: [{ id: "points", name: "score", typeId: "int" }] } }],
  ["asset", 'void Engine.Assets.loadAsset<Texture>("Rock#00000000-0000-4000-8000-000000000001");', "No asset has the reference", { type: "Texture", payload: {} }],
])("reports a reference to a %s the project does not have, as Play does, until it does", async (_kind, line, problem, header) => {
  const view = await openTab(`export default class Hero extends Actor {\n  override beginPlay(): void {\n    ${line}\n  }\n}\n`);
  expect(screen.getByTestId("code-problems").textContent).toContain(problem);
  harness.registry = { list: () => [{ path: "assets/Named.hasset", header: { name: "Named", guid: "00000000-0000-4000-8000-000000000001", ...header } }] };
  harness.epoch += 1;
  view.rerender(tab());
  await settle();
  expect(screen.queryByTestId("code-problems")).toBeNull();
});

it("marks the line of an error the game threw there, until the source changes", async () => {
  const source = "export default class Hero extends Actor {\n  override beginPlay(): void {\n    this.boom();  \n  }\n}\n";
  await openTab(source);
  const marks = () => JSON.parse(screen.getByLabelText("Code").dataset.marks!) as unknown[];
  const focus = (severity: "error" | "info") => act(() => validation.current!.setFocusDiagnostic({
    severity, code: "runtime.uncaught", message: "this.boom is not a function",
    assetGuid: "assets/Hero.code.hasset", graphId: "code:assets/Hero.code.hasset", nodeId: "source", bodyLine: 3, bodyColumn: 10,
  }));
  const compiled = marks();
  focus("error");
  expect(marks()).toEqual([...compiled, { line: 3, column: 5, length: "this.boom();".length, severity: "error" }]);
  // Show Source clears the focus and sets it again, which must move the caret back: the editor follows a changed line.
  const line = () => screen.getByLabelText("Code").dataset.line;
  expect(line()).toBe("3");
  act(() => validation.current!.setFocusDiagnostic(null));
  expect(line()).toBeUndefined();
  focus("error");
  expect(line()).toBe("3");
  await type(`// Hero\n${source}`);
  expect(marks().filter((mark) => (mark as { length: number }).length === "this.boom();".length)).toEqual([]);
});

it("moves to the method chosen in Search Project, and again when it is chosen again", async () => {
  const view = await openTab("export default class Hero extends Actor {\n  speed = 1;\n\n  healPlayer(): void {}\n}\n");
  const line = () => screen.getByLabelText("Code").dataset.line;
  const choose = (path: string) => {
    const clearPendingTarget = vi.fn(() => { search.current = null; });
    search.current = { pendingTarget: { kind: "code-method", path, method: "healPlayer" }, clearPendingTarget };
    // Search Project ends an earlier result's focus as it opens the asset.
    act(() => validation.current!.setFocusDiagnostic(null));
    view.rerender(tab());
    return clearPendingTarget;
  };
  expect(choose("assets/Other.code.hasset")).not.toHaveBeenCalled();
  expect(line()).toBeUndefined();
  for (let time = 0; time < 2; time += 1) {
    expect(choose("assets/Hero.code.hasset")).toHaveBeenCalledOnce();
    expect(line()).toBe("4");
  }
});

it("offers neither Add Override nor Create From Template where the source is read-only", async () => {
  harness.registry = { list: () => [] };
  const shown = async (content: Record<string, unknown>) => {
    harness.documents = [{ id: "code:H", ref: { kind: "code", path: "assets/Hero.code.hasset", label: "Hero" }, content }];
    render(<EditorReadOnlyContext.Provider value>{tab()}</EditorReadOnlyContext.Provider>);
    await settle();
  };
  await shown({ source: "", sourceMissing: true });
  expect(screen.getByRole<HTMLButtonElement>("button", { name: "Create From Template" }).disabled).toBe(true);
  cleanup();
  await shown({ source: "export default class Hero extends Actor {\n  beginPlay() {\n    super.beginPlay();\n  }\n}\n" });
  expect((await screen.findByRole<HTMLButtonElement>("button", { name: "Add Override" }, { timeout: 10_000 })).disabled).toBe(true);
});
