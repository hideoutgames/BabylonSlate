import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { SessionReportEntry } from "@haptic/runtime";
import type {
  SessionReportAsset,
  SessionReportLocationSources,
} from "../lib/session-report-locations";
import { reloadForNewBuild } from "../lib/preload-error-reload";
import {
  PreviewSessionReport,
  type PreviewSessionReportProps,
} from "./preview-session-report";

vi.mock("../lib/preload-error-reload", () => ({ reloadForNewBuild: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function entry(overrides: Partial<SessionReportEntry>): SessionReportEntry {
  return {
    code: "runtime.uncaught",
    message: "Boom",
    severity: "error",
    frameId: 1,
    count: 1,
    firstFrameId: 1,
    lastFrameId: 1,
    ...overrides,
  };
}

const HERO: SessionReportAsset = {
  guid: "hero-guid",
  path: "assets/Hero.class.hasset",
  name: "Hero",
  type: "Class",
};
const ENEMY_AI: SessionReportAsset = {
  guid: "enemy-ai-guid",
  path: "assets/EnemyAI.bt.hasset",
  name: "Enemy AI",
  type: "BehaviourTree",
};

function tree(taskClassId: string) {
  return {
    name: "Enemy AI",
    rootId: "root",
    blackboardGuid: null,
    nodes: [
      { id: "root", kind: "selector", classId: "bt.composite.selector", children: ["move"] },
      { id: "move", kind: "task", classId: taskClassId, children: [] },
    ],
  };
}

const HERO_GRAPH = {
  nodes: [
    { id: "print", type: "debug.printString", position: { x: 0, y: 0 }, data: {} },
  ],
  edges: [],
  functionGraphs: {
    jump: {
      nodes: [
        { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      ],
      edges: [],
    },
  },
};

function sources(overrides: Partial<SessionReportLocationSources> = {}): SessionReportLocationSources {
  const assets = [HERO, ENEMY_AI];
  return {
    // Class scripts report their path, behaviour trees their guid.
    findAsset: (ref) => assets.find((asset) => asset.guid === ref || asset.path === ref),
    // Enemy AI is open with an unsaved task change; Hero is closed.
    openContent: (asset) => (asset.guid === ENEMY_AI.guid ? tree("bt.task.moveTo") : undefined),
    readContent: async (asset) =>
      asset.guid === HERO.guid ? HERO_GRAPH : tree("bt.task.wait"),
    ...overrides,
  };
}

function renderReport(
  entries: SessionReportEntry[],
  locationSources?: SessionReportLocationSources,
  onNavigate: PreviewSessionReportProps["onNavigate"] = vi.fn(),
  onOpenChange: PreviewSessionReportProps["onOpenChange"] = () => undefined,
) {
  render(
    <>
      <button type="button" data-testid="editor-behind">Editor</button>
      <PreviewSessionReport
        open
        entries={entries}
        dropped={0}
        onOpenChange={onOpenChange}
        onNavigate={onNavigate}
        locationSources={locationSources}
      />
    </>,
  );
  return onNavigate;
}

function group(name: string): HTMLElement {
  const toggle = screen
    .getAllByTestId("session-report-group-toggle")
    .find((candidate) => candidate.textContent?.includes(name));
  if (!toggle) throw new Error(`No group named ${name}`);
  return toggle.closest('[data-testid="session-report-group"]') as HTMLElement;
}

function expand(name: string): HTMLElement {
  const section = group(name);
  fireEvent.click(within(section).getByTestId("session-report-group-toggle"));
  return section;
}

it("groups entries by asset, collapsed, with per-severity counts", async () => {
  renderReport(
    [
      entry({ assetGuid: HERO.path, nodeId: "print" }),
      entry({ assetGuid: ENEMY_AI.guid, btNodeId: "move", code: "bt.failed" }),
      entry({ assetGuid: HERO.path, nodeId: "begin", severity: "warning", code: "runtime.log" }),
      entry({ assetGuid: HERO.path, nodeId: "print", code: "runtime.log" }),
    ],
    sources(),
  );
  await screen.findByText("Enemy AI");

  expect(screen.getAllByTestId("session-report-group")).toHaveLength(2);
  expect(screen.queryAllByTestId("session-report-row")).toHaveLength(0);
  const hero = group("Hero");
  expect(within(hero).getByTestId("session-report-group-counts").textContent).toBe(
    "2 Errors1 Warning",
  );
  expect(within(group("Enemy AI")).getByTestId("session-report-group-counts").textContent).toBe(
    "1 Error",
  );

  const toggle = within(hero).getByTestId("session-report-group-toggle");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  fireEvent.click(toggle);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(within(hero).getAllByTestId("session-report-row")).toHaveLength(3);
  expect(screen.getAllByTestId("session-report-row")).toHaveLength(3);
  fireEvent.click(toggle);
  expect(screen.queryAllByTestId("session-report-row")).toHaveLength(0);
});

it("names closed assets from their saved document, including function graph nodes", async () => {
  renderReport(
    [
      entry({ assetGuid: HERO.path, nodeId: "print" }),
      entry({ assetGuid: HERO.path, nodeId: "begin", code: "runtime.log" }),
    ],
    sources(),
  );
  await screen.findByText("Hero");
  const rows = within(expand("Hero")).getAllByTestId("session-report-row");
  await waitFor(() => {
    expect(rows[0]!.textContent).toContain("Hero › Print String");
    expect(rows[1]!.textContent).toContain("Hero › Event Begin Play");
  });
});

it("names the nodes of a Scene's own script by their titles", async () => {
  const level = { guid: "level", name: "Level", type: "Scene", path: "assets/Level.scene.hasset" };
  renderReport([entry({ assetGuid: level.path, nodeId: "print" })],
    sources({ findAsset: () => level, readContent: async () => ({ actors: [], script: HERO_GRAPH }) }));
  await screen.findByText("Level");
  const [row] = within(expand("Level")).getAllByTestId("session-report-row");
  await waitFor(() => expect(row!.textContent).toContain("Level › Print String"));
});

it("names open assets from their working content instead of the saved document", async () => {
  renderReport([entry({ assetGuid: ENEMY_AI.guid, btNodeId: "move" })], sources());
  await screen.findByText("Enemy AI");
  const [row] = within(expand("Enemy AI")).getAllByTestId("session-report-row");
  await waitFor(() => expect(row!.textContent).toContain("Enemy AI › Move to"));
  expect(row!.textContent).not.toContain("Wait");
});

it("falls back to raw ids when an asset or its document cannot be resolved", async () => {
  renderReport(
    [
      entry({ assetGuid: "missing-guid", nodeId: "n1" }),
      entry({ assetGuid: HERO.path, nodeId: "print" }),
      entry({ nodeId: "orphan" }),
    ],
    sources({
      readContent: async () => {
        throw new Error("corrupt document");
      },
    }),
  );
  // The indexed name survives a failed read; a node it cannot name leaves the asset alone, never its raw id.
  await screen.findByText("Hero");
  const heroRow = within(expand("Hero")).getByTestId("session-report-row").textContent;
  expect(heroRow).toContain("Hero");
  expect(heroRow).not.toContain("print");
  // An entry with no asset to open says so instead of pointing at a raw id.
  expect(within(expand("missing-guid")).getByTestId("session-report-row").textContent).toContain(
    "No Source",
  );
  expect(within(expand("Unknown Asset")).getByTestId("session-report-row").textContent).toContain(
    "No Source",
  );
});

it("navigates with the clicked entry and exposes its node id", async () => {
  const target = entry({ assetGuid: ENEMY_AI.guid, btNodeId: "move" });
  const onNavigate = renderReport([target], sources());
  await screen.findByText("Enemy AI");
  const row = within(expand("Enemy AI")).getByTestId("session-report-row");
  expect(row.getAttribute("data-node-id")).toBe("move");
  fireEvent.click(row);
  expect(onNavigate).toHaveBeenCalledWith(target);
});

it("stays open, over a usable editor, while rows open their sources", async () => {
  const onOpenChange = vi.fn();
  const onNavigate = vi.fn(async () => ({ opened: true as const }));
  renderReport(
    [
      entry({ assetGuid: ENEMY_AI.guid, btNodeId: "move" }),
      entry({ assetGuid: HERO.path, nodeId: "print", code: "runtime.log" }),
    ],
    sources(),
    onNavigate,
    onOpenChange,
  );
  await screen.findByText("Enemy AI");
  expect(document.querySelector('[data-slot="dialog-overlay"]')).toBeNull();
  expect(screen.getByTestId("preview-session-report").getAttribute("aria-modal")).toBeNull();

  fireEvent.click(within(expand("Enemy AI")).getByTestId("session-report-row"));
  await waitFor(() => expect(onNavigate).toHaveBeenCalledTimes(1));
  // A second row can be chosen straight away: the report is still there to consult.
  fireEvent.click(within(expand("Hero")).getByTestId("session-report-row"));
  await waitFor(() => expect(onNavigate).toHaveBeenCalledTimes(2));

  // Pressing the editor behind the report does not dismiss it.
  const editor = screen.getByTestId("editor-behind");
  fireEvent.pointerDown(editor);
  fireEvent.mouseDown(editor);
  fireEvent.pointerUp(editor);
  fireEvent.mouseUp(editor);
  fireEvent.click(editor);
  act(() => editor.focus());

  expect(onOpenChange).not.toHaveBeenCalled();
  expect(screen.getByTestId("preview-session-report")).toBeTruthy();
});

it("closes through Close, the title-bar close, or Escape pressed inside the report", () => {
  const onOpenChange = vi.fn();
  renderReport([entry({ assetGuid: HERO.path, nodeId: "print" })], sources(), vi.fn(), onOpenChange);

  fireEvent.click(screen.getByTestId("session-report-close"));
  expect(onOpenChange.mock.lastCall?.[0]).toBe(false);
  onOpenChange.mockClear();

  fireEvent.click(document.querySelector('[data-slot="dialog-close"]')!);
  expect(onOpenChange.mock.lastCall?.[0]).toBe(false);
  onOpenChange.mockClear();

  const copy = screen.getByTestId("session-report-copy");
  act(() => copy.focus());
  fireEvent.keyDown(copy, { key: "Escape" });
  expect(onOpenChange.mock.lastCall?.[0]).toBe(false);
});

it("leaves Escape to the editor when the keyboard is outside the report", () => {
  const onOpenChange = vi.fn();
  renderReport([entry({ assetGuid: HERO.path, nodeId: "print" })], sources(), vi.fn(), onOpenChange);
  // The editor's own Escape handling (cancel a wire, clear a selection, close a menu) still runs.
  const reachedEditor = vi.fn();
  window.addEventListener("keydown", reachedEditor);

  const editor = screen.getByTestId("editor-behind");
  act(() => editor.focus());
  const notPrevented = fireEvent.keyDown(editor, { key: "Escape" });

  window.removeEventListener("keydown", reachedEditor);
  expect(onOpenChange).not.toHaveBeenCalled();
  expect(reachedEditor).toHaveBeenCalledTimes(1);
  expect(notPrevented).toBe(true);
  expect(screen.getByTestId("preview-session-report")).toBeTruthy();
});

it("says why a chosen row opened nothing, and clears the note once another row opens", async () => {
  const onNavigate = vi.fn<PreviewSessionReportProps["onNavigate"]>(async (target) =>
    target.assetGuid
      ? { opened: true }
      : { opened: false, message: "This entry names no asset, so there is no source to open." },
  );
  renderReport(
    [entry({ nodeId: "orphan" }), entry({ assetGuid: HERO.path, nodeId: "print", code: "runtime.log" })],
    sources(),
    onNavigate,
  );
  await screen.findByText("Hero");
  expect(screen.queryByTestId("session-report-notice")).toBeNull();

  fireEvent.click(within(expand("Unknown Asset")).getByTestId("session-report-row"));
  expect((await screen.findByTestId("session-report-notice")).textContent).toContain("no source to open");

  fireEvent.click(within(expand("Hero")).getByTestId("session-report-row"));
  await waitFor(() => expect(screen.queryByTestId("session-report-notice")).toBeNull());
});

it("keeps a refused open readable instead of failing silently", async () => {
  renderReport(
    [entry({ assetGuid: HERO.path, nodeId: "print" })],
    sources(),
    async () => {
      throw new Error("Read-only during Simulation Play");
    },
  );
  await screen.findByText("Hero");
  fireEvent.click(within(expand("Hero")).getByTestId("session-report-row"));
  expect((await screen.findByTestId("session-report-notice")).textContent).toContain(
    "Read-only during Simulation Play",
  );
});

it("says Copied when the clipboard takes the report, and Copy Failed instead of failing silently when it refuses", async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  // The fallback copy is refused too.
  Object.defineProperty(document, "execCommand", { configurable: true, value: vi.fn(() => false) });
  try {
    renderReport([entry({ assetGuid: HERO.path, nodeId: "print", message: "Hero exploded" })], sources());
    const copy = screen.getByTestId("session-report-copy");
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Hero exploded"));
    await waitFor(() => expect(copy.textContent).toBe("Copied"));

    writeText.mockRejectedValueOnce(new Error("Clipboard access denied"));
    fireEvent.click(copy);
    await waitFor(() => expect(copy.textContent).toBe("Copy Failed"));
  } finally {
    Reflect.deleteProperty(document, "execCommand");
  }
});

it("copies an entry's stack under it", () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  renderReport([entry({ code: "scene.loading.failed", message: "Scene loading failed: Maximum call stack size exceeded.",
    stack: "RangeError: Maximum call stack size exceeded.\nrealizeActor@worker.js:10:5" })], sources());
  fireEvent.click(screen.getByTestId("session-report-copy"));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining(
    "Maximum call stack size exceeded.\n    RangeError: Maximum call stack size exceeded.\n    realizeActor@worker.js:10:5"));
});

it("wraps a row's message instead of cutting off its cause, and copies its details with location and stack", async () => {
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const message = 'Scene Layer "HUD_Main" could not be created: Class "Hero" does not compile. Hero no longer has the function Trigger Appear.';
  renderReport([entry({ assetGuid: HERO.path, nodeId: "print", message, stack: "Error: boom\n    at begin (hero.js:3:1)" })], sources());
  await screen.findByText("Hero");
  const row = within(expand("Hero")).getByTestId("session-report-row");
  await waitFor(() => expect(row.textContent).toContain("Hero › Print String"));
  // The message is not one truncated line: it wraps, so its end (the cause) stays visible.
  const text = within(row).getByText(message);
  expect(text.className).not.toMatch(/\btruncate\b/);
  expect(text.className).toMatch(/\bline-clamp-3\b/);
  fireEvent.contextMenu(row, { clientX: 20, clientY: 10 });
  fireEvent.click(screen.getByTestId("diagnostic-menu-copy-details"));
  await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(
    `error: runtime.uncaught\n${message}\nHero › Print String\nError: boom\n    at begin (hero.js:3:1)`));
});

it("says the line and column of an error in a Code asset, and the line of one in an Execute Script", async () => {
  const tools: SessionReportAsset = { guid: "tools", path: "assets/WordTools.code.hasset", name: "WordTools", type: "Code" };
  const writeText = vi.fn(async () => undefined);
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
  const base = sources();
  renderReport([
    entry({ assetGuid: tools.path, nodeId: undefined, message: "boom", bodyLine: 12, bodyColumn: 5 }),
    entry({ assetGuid: HERO.path, nodeId: "print", message: "bang", bodyLine: 3 }),
  ], { ...base, findAsset: (ref) => ref === tools.path ? tools : base.findAsset(ref) });
  await screen.findByText("Hero");
  expect(within(expand("WordTools")).getByTestId("session-report-row").textContent).toContain("WordTools › Line 12:5");
  expect(within(expand("Hero")).getByTestId("session-report-row").textContent).toContain("Hero › Print String › Line 3");
  fireEvent.click(screen.getByTestId("session-report-copy"));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("boom @ WordTools › Line 12:5"));
});

it("shows an empty report as such when the last session reported nothing", () => {
  renderReport([], sources());
  expect(screen.getByTestId("session-report-empty").textContent).toContain("No Entries");
  expect(screen.getByTestId("session-report-close")).toBeTruthy();
});

it("offers Reload Editor only when a newer deploy replaced the editor's build, and reloads through the shared reload", () => {
  renderReport([entry({ code: "runtime.worker.failed", message: "The Play worker failed to start" })], sources(), vi.fn(), vi.fn());
  expect(screen.queryByTestId("session-report-reload")).toBeNull();
  cleanup();
  renderReport([entry({ code: "editor.build.replaced", message: "The editor is out of date" })], sources(), vi.fn(), vi.fn());
  fireEvent.click(screen.getByTestId("session-report-reload"));
  expect(screen.getByTestId("session-report-reload").textContent).toBe("Reload Editor");
  expect(reloadForNewBuild).toHaveBeenCalledOnce();
});
