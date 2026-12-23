import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DocumentWorkspaceProvider } from "../context/document-workspace-context";
import { ValidationProvider } from "../context/validation-context";
import { CodeAssetEditor } from "./code-asset-editor";

const harness = vi.hoisted(() => ({
  compiles: 0,
  documents: [] as unknown[],
  registry: { list: () => [] as unknown[] },
  epoch: 0,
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
  LazyCodeBodyEditor: ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
    <textarea aria-label="Code" value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));
vi.mock("../context/document-context", async () =>
  (await import("../testing/document-context-mock")).documentContextMock(() => ({
    openDocuments: harness.documents,
    assetRegistry: harness.registry,
    registryEpoch: harness.epoch,
  })),
);

const tab = () => (
  <DocumentWorkspaceProvider documentId="code:H">
    <ValidationProvider scopeKey="code:H">
      <CodeAssetEditor active />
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

afterEach(cleanup);

it("compiles once for each change to the source, also when its problems change", async () => {
  const source = "export default class Hero extends Actor {\n}\n";
  await openTab(source);
  await type(`${source}// x\n`);
  expect(harness.compiles).toBe(1);
  await type(source.replace("Actor", "Nope"));
  expect(harness.compiles).toBe(2);
  expect(screen.getByTestId("code-problems").textContent).toContain("Nope");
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
