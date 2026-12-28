import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Diagnostic } from "@haptic/scripting";
import { useValidation, ValidationProvider } from "../context/validation-context";
import { useReportedDiagnostics } from "./use-reported-diagnostics";

const SCENE = "scene:assets/Arena.scene.hasset", LOCO = "anim-graph-3d:assets/Loco.anim3d.hasset", HERO = "graph:assets/Hero.class.hasset";
const state = vi.hoisted(() => ({ active: "", open: [] as string[] }));
vi.mock("../context/document-context", async () => (await import("../testing/document-context-mock")).documentContextMock(() => ({
  activeDocumentId: state.active,
  openDocuments: state.open.map((id) => ({ id, ref: { kind: id.slice(0, id.indexOf(":")), path: id.slice(id.indexOf(":") + 1), label: id }, content: {}, layout: null, dirty: false })),
})));

let validation!: ReturnType<typeof useValidation>;
function Probe() {
  useReportedDiagnostics();
  validation = useValidation();
  return null;
}
const tree = () => <ValidationProvider scopeKey={state.active} retainScopeKeys={state.open}><Probe /></ValidationProvider>;
const row = (over: Partial<Diagnostic>): Diagnostic => ({ severity: "error", code: "type.mismatch", message: "A wire does not fit.", assetGuid: "assets/Loco.anim3d.hasset", graphId: `${LOCO}:go`, nodeId: "enter", ...over });

afterEach(cleanup);

/** Play from the Scene lists `rows`; then `opened` opens in a tab of its own. */
function openAfterPlay(rows: Diagnostic[], opened: string) {
  state.active = SCENE;
  state.open = [SCENE];
  const view = render(tree());
  act(() => validation.setDiagnostics(rows));
  state.active = opened;
  state.open = [SCENE, opened];
  view.rerender(tree());
  return view;
}

it("gives a graph opened after Play its own rows, each once, and the live check clears a fixed one everywhere", () => {
  const rule = row({}), stale = row({ severity: "warning", code: "enum.missing_member", graphId: `${LOCO}:anim`, nodeId: "stance" });
  const failed = row({ code: "compile.codegen_failed", graphId: LOCO, nodeId: undefined, source: "play" });
  const hero = row({ assetGuid: "assets/Hero.class.hasset", graphId: HERO });
  openAfterPlay([rule, stale, failed, hero], LOCO);
  expect(validation.diagnosticsOf(LOCO)).toEqual([rule, stale, failed]);
  expect(validation.openErrors).toHaveLength(3);
  // The rule is fixed: its row leaves both lists and does not come back.
  act(() => validation.setDiagnostics([stale], { replaces: (entry) => entry.graphId.startsWith(`${LOCO}:`), settles: true, live: true }));
  expect(validation.diagnosticsOf(LOCO)).toEqual([stale, failed]);
  expect(validation.diagnosticsOf(SCENE)).toEqual([stale, failed, hero]);
});

it("gives a Class opened after Play its rows too, and leaves a graph a compile covered to that compile", () => {
  const hero = row({ assetGuid: "assets/Hero.class.hasset", graphId: HERO });
  const view = openAfterPlay([hero], HERO);
  expect(validation.diagnosticsOf(HERO)).toEqual([hero]);
  view.unmount();

  state.active = SCENE;
  state.open = [SCENE, LOCO];
  const second = render(tree());
  act(() => validation.setDiagnostics([row({})]));
  act(() => validation.revealDiagnostics([{ documentId: LOCO, path: "assets/Loco.anim3d.hasset", content: {}, rows: [] }]));
  state.active = LOCO;
  second.rerender(tree());
  expect(validation.diagnosticsOf(LOCO)).toEqual([]);
});
