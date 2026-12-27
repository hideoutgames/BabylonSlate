import { afterEach, describe, expect, it } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import type { Diagnostic } from "@haptic/scripting";
import { ValidationProvider, useValidation } from "./validation-context";

afterEach(() => {
  cleanup();
});

function pairingWarning(message: string): Diagnostic {
  return {
    severity: "warning",
    code: "physics.body_without_collider",
    message,
    assetGuid: "assets/Main.scene.hasset",
    graphId: "scene:assets/Main.scene.hasset",
    actorId: "hero",
    componentId: "rb",
  };
}

function renderValidation() {
  let current: ReturnType<typeof useValidation> | null = null;
  function Probe() {
    current = useValidation();
    return null;
  }
  render(
    <ValidationProvider>
      <Probe />
    </ValidationProvider>,
  );
  return () => current!;
}

describe("ValidationProvider", () => {
  it("keeps each document's list while another is active, and ignores publishers from an earlier visit", () => {
    let current!: ReturnType<typeof useValidation>;
    function Probe() { current = useValidation(); return null; }
    const view = render(<ValidationProvider scopeKey="class-a"><Probe /></ValidationProvider>);
    const error = { ...pairingWarning("Invalid graph"), severity: "error" as const };
    const late = { ...error, message: "Reported after the switch" };
    act(() => { current.setDiagnostics([error]); current.setFocusDiagnostic(error); });
    expect(current.errorCount).toBe(1);
    const firstVisit = current;
    view.rerender(<ValidationProvider scopeKey="material-b"><Probe /></ValidationProvider>);
    expect(current.diagnostics).toEqual([]);
    expect(current.focusDiagnostic).toBeNull();
    // A publisher that finishes after the switch, as Play does, still reports into its own document;
    // it cannot move the focus of the one now shown.
    act(() => { firstVisit.setDiagnostics([error, late]); firstVisit.setFocusDiagnostic(error); });
    expect(current.diagnostics).toEqual([]);
    expect(current.focusDiagnostic).toBeNull();
    view.rerender(<ValidationProvider scopeKey="class-a"><Probe /></ValidationProvider>);
    expect(current.diagnostics.map((entry) => entry.message)).toEqual(["Invalid graph", "Reported after the switch"]);
    expect(current.focusDiagnostic).toBeNull();
    act(() => firstVisit.setDiagnostics([]));
    expect(current.errorCount).toBe(2);
    act(() => current.setDiagnostics([error]));
    expect(current.errorCount).toBe(1);
  });

  it("replaces only the rows a live check owns, and the whole list for Play", () => {
    const validation = renderValidation();
    const other = { ...pairingWarning("Another asset"), assetGuid: "assets/Hero.class.hasset", graphId: "graph:assets/Hero.class.hasset" };
    const own = pairingWarning("Old scene check");
    const ownsScene = { replaces: (d: Diagnostic) => d.assetGuid === "assets/Main.scene.hasset" };
    act(() => validation().setDiagnostics([other, own]));
    act(() => validation().setDiagnostics([pairingWarning("New scene check")], ownsScene));
    expect(validation().diagnostics.map((entry) => entry.message)).toEqual(["Another asset", "New scene check"]);
    act(() => validation().setDiagnostics([], ownsScene));
    expect(validation().diagnostics.map((entry) => entry.message)).toEqual(["Another asset"]);
    act(() => validation().setDiagnostics([own]));
    expect(validation().diagnostics.map((entry) => entry.message)).toEqual(["Old scene check"]);
  });

  it("drops a closed document's list, never the active one's", () => {
    let current!: ReturnType<typeof useValidation>;
    function Probe() { current = useValidation(); return null; }
    const view = (scopeKey: string, open: string[]) => (
      <ValidationProvider scopeKey={scopeKey} retainScopeKeys={open}><Probe /></ValidationProvider>
    );
    const { rerender } = render(view("a", ["a", "b"]));
    act(() => current.setDiagnostics([pairingWarning("In a")]));
    rerender(view("b", ["a", "b"]));
    act(() => current.setDiagnostics([pairingWarning("In b")]));
    // a closes; b, still active, keeps its list even when its tab is not listed yet.
    rerender(view("b", []));
    expect(current.diagnostics.map((entry) => entry.message)).toEqual(["In b"]);
    rerender(view("a", ["a"]));
    expect(current.diagnostics).toEqual([]);
  });

  it("lists the errors of every open tab once, the shown tab's first and then in tab order", () => {
    let current!: ReturnType<typeof useValidation>;
    function Probe() { current = useValidation(); return null; }
    const view = (scopeKey: string, open: string[]) => (
      <ValidationProvider scopeKey={scopeKey} retainScopeKeys={open}><Probe /></ValidationProvider>
    );
    const broken = (graph: string, nodeId: string, message = nodeId): Diagnostic => ({
      severity: "error", code: "graph.missing_input", message, assetGuid: `guid-${graph}`, graphId: graph, nodeId,
    });
    const listed = () => current.openErrors.map(({ diagnostic, scopeKey }) => `${scopeKey}: ${diagnostic.message}`);
    const { rerender } = render(view("scene", ["class", "scene", "other"]));
    // Two rows of one code in one list that name no node are two errors.
    const unnamed: Diagnostic = { ...pairingWarning("Play one"), severity: "error", actorId: undefined, componentId: undefined };
    act(() => current.setDiagnostics([pairingWarning("Only a warning"), broken("class", "a", "Seen by Play"), unnamed, { ...unnamed, message: "Play two" }]));
    rerender(view("other", ["class", "scene", "other"]));
    act(() => current.setDiagnostics([broken("other", "z")]));
    rerender(view("class", ["class", "scene", "other"]));
    // Play already reported node a into the Scene's list.
    act(() => current.setDiagnostics([broken("class", "a"), broken("class", "b")]));
    expect(listed()).toEqual(["class: a", "class: b", "scene: Play one", "scene: Play two", "other: z"]);
    expect(current.errorCount).toBe(2);
    rerender(view("other", ["class", "scene", "other"]));
    expect(listed()).toEqual(["other: z", "class: a", "class: b", "scene: Play one", "scene: Play two"]);
    expect(current.errorCount).toBe(1);
    // Closing the Class leaves the row Play still lists for the Scene.
    rerender(view("other", ["scene", "other"]));
    expect(listed()).toEqual(["other: z", "scene: Seen by Play", "scene: Play one", "scene: Play two"]);
  });

  it("takes a fixed problem out of every other list, and shows what is left of it as it is now", () => {
    let current!: ReturnType<typeof useValidation>;
    function Probe() { current = useValidation(); return null; }
    const view = (scopeKey: string) => <ValidationProvider scopeKey={scopeKey} retainScopeKeys={["scene", "class"]}><Probe /></ValidationProvider>;
    const inClass = (graphId: string, over: Partial<Diagnostic>): Diagnostic => ({ severity: "error", code: "ts.parse", message: "Expected ;", assetGuid: "class", graphId, ...over });
    const other = inClass("other", { assetGuid: "other", nodeId: "x" });
    const { rerender } = render(view("scene"));
    act(() => current.setDiagnostics([
      other, inClass("fn-knock", { nodeId: "script", bodyLine: 2 }), inClass("fn-open", { nodeId: "gone" }),
      // Two of one kind that name no place.
      inClass("class", { code: "timeline.name", message: "A" }), inClass("class", { code: "timeline.name", message: "B" }),
    ]));
    rerender(view("class"));
    const live = { replaces: (d: Diagnostic) => d.assetGuid === "class", settles: true };
    // A line added above moved the first, the one in the other function is fixed, and so is B.
    act(() => current.setDiagnostics([inClass("fn-knock", { nodeId: "script", bodyLine: 3 }), inClass("class", { code: "timeline.name", message: "A" })], live));
    expect(current.openErrors.map(({ diagnostic, scopeKey }) => [scopeKey, diagnostic.nodeId ?? diagnostic.message, diagnostic.bodyLine]))
      .toEqual([["class", "script", 3], ["class", "A", undefined], ["scene", "x", undefined]]);
    rerender(view("scene"));
    expect(current.diagnostics.map((row) => [row.nodeId ?? row.message, row.bodyLine])).toEqual([["x", undefined], ["script", 3], ["A", undefined]]);
    // Without `settles` a check leaves the other lists alone: a closed window clears its own rows only.
    rerender(view("class"));
    act(() => current.setDiagnostics([], { replaces: live.replaces }));
    expect(current.openErrors.map(({ diagnostic }) => diagnostic.nodeId ?? diagnostic.message)).toEqual(["x", "script", "A"]);
  });

  it("carries an explicit navigation target and body line into its destination only", () => {
    let current!: ReturnType<typeof useValidation>;
    function Probe() { current = useValidation(); return null; }
    const view = render(<ValidationProvider scopeKey="scene"><Probe /></ValidationProvider>);
    const target: Diagnostic = { ...pairingWarning("Script failure"), graphId: "class-a", nodeId: "script", bodyLine: 12 };
    const stale = current;
    act(() => {
      current.setDiagnostics([pairingWarning("Scene issue")]);
      current.setFocusDiagnostic(target, "class-a");
    });
    // A matching node ID in the source document must not receive this focus.
    expect(current.focusDiagnostic).toBeNull();
    view.rerender(<ValidationProvider scopeKey="class-a"><Probe /></ValidationProvider>);
    expect(current.diagnostics).toEqual([]);
    expect(current.focusDiagnostic).toEqual(target);
    // Completing the previous document's validation cannot erase the navigation.
    act(() => { stale.setDiagnostics([pairingWarning("Old scene issue")]); stale.setFocusDiagnostic(null); });
    expect(current.diagnostics).toEqual([]);
    expect(current.focusDiagnostic?.bodyLine).toBe(12);
    view.rerender(<ValidationProvider scopeKey="material"><Probe /></ValidationProvider>);
    expect(current.focusDiagnostic).toBeNull();
    view.rerender(<ValidationProvider scopeKey="class-a"><Probe /></ValidationProvider>);
    expect(current.focusDiagnostic).toBeNull();
  });

  describe("a graph document's problems", () => {
    const HERO = "graph:assets/Hero.class.hasset", HERO_PATH = "assets/Hero.class.hasset";
    const problem = (nodeId: string, over: Partial<Diagnostic> = {}): Diagnostic =>
      ({ severity: "error", code: "pin.missing_input", message: `${nodeId} needs a wire`, assetGuid: HERO_PATH, graphId: HERO, nodeId, pinId: "in", ...over });
    let current!: ReturnType<typeof useValidation>;
    function Probe() { current = useValidation(); return null; }
    const view = (scopeKey: string, open = ["scene", HERO]) => <ValidationProvider scopeKey={scopeKey} retainScopeKeys={open}><Probe /></ValidationProvider>;
    const live = (rows: Diagnostic[]) => act(() => current.setDiagnostics(rows, { replaces: (row) => row.assetGuid === HERO_PATH, settles: true, live: true }));
    const compile = (rows: Diagnostic[], options?: { asked?: boolean }) =>
      act(() => current.revealDiagnostics([{ documentId: HERO, path: HERO_PATH, content: {}, rows }], options));
    const listed = () => current.diagnosticsOf(HERO).map((row) => row.message);

    it("enter its list by a compile, leave it once fixed, and wait for the next compile when they come back", () => {
      render(view(HERO));
      live([problem("a"), problem("b")]);
      expect(listed()).toEqual([]);
      expect(current.errorCount).toBe(0);
      expect(current.openErrors).toEqual([]);
      compile([problem("a"), problem("b")]);
      expect(listed()).toEqual(["a needs a wire", "b needs a wire"]);
      live([problem("b")]);
      expect(listed()).toEqual(["b needs a wire"]);
      live([problem("a"), problem("b")]);
      expect(listed()).toEqual(["b needs a wire"]);
      compile([problem("a"), problem("b")]);
      expect(listed()).toEqual(["b needs a wire", "a needs a wire"]);
    });

    it("count one by one when a node has two of a kind", () => {
      render(view(HERO));
      const twice = [problem("a", { message: "First" }), problem("a", { message: "Second" })];
      compile(twice);
      expect(current.errorCount).toBe(2);
      live([twice[1]!]);
      expect(listed()).toEqual(["Second"]);
      live(twice);
      expect(current.errorCount).toBe(1);
    });

    it("reach a document behind another tab, and settle the lists of the others", () => {
      const { rerender } = render(view("scene"));
      const elsewhere = problem("x", { assetGuid: "assets/Other.class.hasset", graphId: "graph:assets/Other.class.hasset" });
      act(() => current.setDiagnostics([problem("a"), problem("gone"), elsewhere]));
      compile([problem("a"), problem("b")]);
      // The Scene's list, from Play, loses the row the compile no longer finds and gains none.
      expect(current.diagnostics.map((row) => row.nodeId)).toEqual(["a", "x"]);
      expect(listed()).toEqual(["a needs a wire", "b needs a wire"]);
      rerender(view(HERO));
      expect(current.errorCount).toBe(2);
      live([problem("b")]);
      rerender(view("scene"));
      expect(current.diagnostics.map((row) => row.nodeId)).toEqual(["x"]);
    });

    it("leave with their document, listed or held back", () => {
      const { rerender } = render(view(HERO));
      live([problem("a", { source: "preview" })]);
      compile([problem("b")]);
      rerender(view("scene"));
      rerender(view("scene", ["scene"]));
      expect(current.compileCheckOf(HERO)).toBeNull();
      // Opened again, the next compile shows what it finds and nothing the closed tab had held back.
      rerender(view(HERO));
      compile([]);
      expect(listed()).toEqual([]);
    });

    it("include the preview build's, which only the editor finds, once a compile shows them", () => {
      render(view(HERO));
      const shader = problem("glsl", { code: "material.compile.glsl", source: "preview" });
      live([shader]);
      expect(listed()).toEqual([]);
      expect(current.compileCheckOf(HERO)).toBeNull();
      compile([]);
      expect(listed()).toEqual(["glsl needs a wire"]);
      expect(current.compileCheckOf(HERO)).toEqual({ content: {}, unseen: false });
      live([]);
      expect(listed()).toEqual([]);
      live([problem("late")]);
      expect(current.compileCheckOf(HERO)?.unseen).toBe(true);
    });

    it("leave out what a build of older content found, which a build of the new one has not confirmed", () => {
      render(view(HERO));
      const shader = problem("glsl", { code: "material.compile.glsl", source: "preview" });
      const edited = () => act(() => current.setDiagnostics([], {
        replaces: (row) => row.graphId === HERO && row.source !== "preview", settles: true, live: true,
      }));
      // Held back: a save after the next edit does not show it.
      live([shader]);
      edited();
      compile([]);
      expect(listed()).toEqual([]);
      // Shown: the edit alone keeps it, and the next compile without a build of the edit drops it.
      live([shader]);
      compile([]);
      edited();
      expect(listed()).toEqual(["glsl needs a wire"]);
      compile([]);
      expect(listed()).toEqual([]);
    });

    it("arrive for the drawer when a compile adds some, or was asked for and finds some still there", () => {
      render(view(HERO));
      const arrivals = () => current.problemArrivalsOf(HERO);
      live([problem("a")]);
      expect(arrivals()).toBe(0);
      compile([problem("a")]);
      expect(arrivals()).toBe(1);
      // Compile on Save finds the same one again: nothing new. Pressing Compile shows it.
      compile([problem("a")]);
      expect(arrivals()).toBe(1);
      compile([problem("a")], { asked: true });
      expect(arrivals()).toBe(2);
      compile([], { asked: true });
      expect(arrivals()).toBe(2);
    });

    it("follow a renamed document, in every list", () => {
      const NEXT = "graph:assets/Knight.class.hasset";
      const { rerender } = render(view("scene"));
      act(() => current.setDiagnostics([problem("a")]));
      compile([problem("a"), problem("f", { graphId: "fn-attack" })]);
      act(() => current.moveDocument(HERO, NEXT));
      rerender(view(NEXT, ["scene", NEXT]));
      expect(current.diagnostics.map((row) => [row.assetGuid, row.graphId])).toEqual([
        ["assets/Knight.class.hasset", NEXT], ["assets/Knight.class.hasset", "fn-attack"],
      ]);
      expect(current.openErrors).toHaveLength(2);
    });
  });

  it("keeps the published diagnostics when a panel recomputes an equal list", () => {
    const validation = renderValidation();
    act(() => validation().setDiagnostics([pairingWarning("Needs a collider.")]));
    const selected = validation().diagnostics[0]!;

    act(() => validation().setDiagnostics([pairingWarning("Needs a collider.")]));
    expect(validation().diagnostics).toContain(selected);

    act(() => validation().setDiagnostics([pairingWarning("Needs a box collider.")]));
    expect(validation().diagnostics).not.toContain(selected);
    expect(validation().diagnostics.map((entry) => entry.message)).toEqual([
      "Needs a box collider.",
    ]);
    act(() => validation().setDiagnostics([]));
    expect(validation().diagnostics).toEqual([]);
  });
});
