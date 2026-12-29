import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { devices } from "@playwright/test";
import verifyConfig, { desktopChromeUserAgent, globalTimeoutBefore } from "./playwright.config";
import { gpuAngleBackend } from "./playwright.perf.config";
import webkitConfig from "./playwright.webkit.config";

const repoRoot = path.dirname(fileURLToPath(import.meta.url));
const playwrightCli = createRequire(import.meta.url).resolve(
  "@playwright/test/cli",
);

type ListedTest = {
  project: string;
  file: string;
  title: string;
};

const cachedTests = new Map<string, ListedTest[]>();
function allTests(config = "playwright.config.ts"): ListedTest[] {
  const cached = cachedTests.get(config);
  if (cached) return cached;
  const output = execFileSync(
    process.execPath,
    [playwrightCli, "test", "--config", config, "--list", "--reporter=json"],
    { encoding: "utf8", cwd: repoRoot },
  );
  type Suite = {
    title: string;
    line: number;
    suites?: Suite[];
    specs: Array<{
      file: string;
      title: string;
      tests: Array<{ projectName: string }>;
    }>;
  };
  const tests: ListedTest[] = [];
  function visit(suite: Suite, parents: string[]) {
    const titles = suite.line === 0 ? parents : [...parents, suite.title];
    for (const spec of suite.specs)
      for (const test of spec.tests)
        tests.push({
          project: test.projectName,
          file: spec.file,
          title: [...titles, spec.title].join(" › "),
        });
    for (const child of suite.suites ?? []) visit(child, titles);
  }
  for (const suite of JSON.parse(output).suites) visit(suite, []);
  cachedTests.set(config, tests);
  return tests;
}

function listProject(project: string): ListedTest[] {
  return allTests().filter((test) => test.project === project);
}

function filesOf(tests: ListedTest[]): string[] {
  return [...new Set(tests.map((test) => test.file))].sort();
}

describe("Playwright iPad project filter", () => {
  it("runs touch and landscape tests on iPad and keeps the rest on desktop", () => {
    const listed = allTests()
      .map((test) => `[${test.project}]`)
      .join("\n");
    expect(listed).not.toMatch(/\[ipad-portrait\]/);

    const desktop = listProject("desktop-chrome");
    const landscape = listProject("ipad-landscape");

    expect(filesOf(desktop)).toEqual(
      expect.arrayContaining([
        "p2-accept.spec.ts",
        "p4-play.spec.ts",
        "p16-audio.spec.ts",
        "p5-scripting.spec.ts",
        "p6-scene-editing.spec.ts",
        "p9-content.spec.ts",
        "touch-shell.spec.ts",
      ]),
    );

    // Performance and profiling routes run only through playwright.perf.config.ts.
    for (const file of [
      "editor-edit-profile.spec.ts",
      "feature-test-flythrough-route.spec.ts",
      "feature-test-heap-route.spec.ts",
      "feature-test-load-route.spec.ts",
      "feature-test-memory-route.spec.ts",
      "feature-test-perf-route.spec.ts",
      "visual-fidelity.spec.ts",
      "play-performance-route.spec.ts",
      "play-sustained-route.spec.ts",
      "rendering-baseline.spec.ts",
    ])
      expect(filesOf(desktop), `${file} is perf-only`).not.toContain(file);

    // Only touch-driven journeys are tagged for iPad; every iPad run is also a desktop run.
    expect(filesOf(landscape)).toEqual([
      "add-node-search-focus.spec.ts",
      "compiler-results-open.spec.ts",
      "component-gallery.spec.ts",
      "curve-touch.spec.ts",
      "field-above-keyboard.spec.ts",
      "graph-pan-mode.spec.ts",
      "graph-pinch-zoom.spec.ts",
      "graph-reroute.spec.ts",
      "graph-value-drop.spec.ts",
      "graph-wire-auto-pan.spec.ts",
      "p10-tilemap.spec.ts",
      "p16-audio.spec.ts",
      "p5-scripting.spec.ts",
      "panel-header-touch-sizes.spec.ts",
      "play-touch-trace.spec.ts",
      "project-folder-missing.spec.ts",
      "qa-play-controls.spec.ts",
      "scene-layer-joystick.spec.ts",
      "scene-modes.spec.ts",
      "scene-outliner-folders.spec.ts",
      "slider-touch.spec.ts",
      "touch-shell.spec.ts",
      "touch-target-size.spec.ts",
      "tree-view-touch.spec.ts",
      "viewport-joystick.spec.ts",
      "viewport-tap-pick.spec.ts",
    ]);
    expect(landscape.map((test) => test.title).sort()).toEqual([
      "@ipad SceneLayer joystick touch moves its custom material and resets on cancellation in Play",
      "@ipad the viewport joystick springs back however its touch ends, and answers the next one",
      "Compiler Results › Open brings a covered Event Graph forward and selects the result's node",
      "Duplicate, Delete and Undo act on an actor tapped in the viewport",
      "Outliner › a tap where a row's eye button appears selects the actor without hiding it",
      "P10 tilemaps › 2D project paints tiles, binds a sprite and animation graph, and reports physics",
      "P10 tilemaps › the Select tool moves painted tiles with one finger in one undo step, and a second finger cancels the drag",
      "P16 audio › a sound waiting at the start plays from the first click, tap or key, and nothing over the game says that it waits",
      "P5 visual scripting acceptance › the Compile Errors dialog keeps its buttons in view and scrolls a long list of errors",
      "Panel header touch sizes › Inspector searches, Add Component and the Scale link match the Outliner header and still respond to taps",
      "Scene Outliner folders › opens a row's menu when a finger holds the row",
      "Scene modes › keys a track on a touch screen with 44 pt rows, the Add Track dialog and a long-press menu",
      "Scene modes › sculpts terrain and restores independent mode layouts, Focus, and saved content",
      "Text fields above the on-screen keyboard › a field that is visible already does not move, nor does the page while iOS shows it",
      "Text fields above the on-screen keyboard › a scene's fields, new folders and dialog fields stay above it",
      "Text fields above the on-screen keyboard › new Class members rename above it",
      "Touch Target Size › a list row's name and buttons stay in a narrow Inspector",
      "Touch Target Size › keeps a narrow Outliner's search wide enough to read at every size",
      "Touch Target Size › keeps a phone's rows apart and shows every axis's number",
      "Touch Target Size › leaves no editor's controls over each other or past their window at 2x",
      "Touch Target Size › scales every control and row at 1.5x, whose edges take the tap, and rows stay where they are drawn",
      "Touch Target Size › scales every control and row at 1x, whose edges take the tap, and rows stay where they are drawn",
      "Touch Target Size › scales every control and row at 2x, whose edges take the tap, and rows stay where they are drawn",
      "Touch Target Size › shows a layer's whole name at every size, its buttons under it where both do not fit",
      "Touch Target Size › wraps the New Project dialog's choices and enlarges the Homepage's sections at 2x",
      "Touch shell UX › Play and Preview Build take every touch over the docks",
      "Touch shell UX › a pinch on a toolbar, a panel or a dialog never zooms the page",
      "Touch shell UX › pointer context menus",
      "Touch shell UX › project long-press stays open after release and can edit",
      "TreeView native touch swipes scroll and a short hold reparents without scrolling",
      "With Play Toolbar off, nothing stands over the game, and Esc or a double tap of a finger stops Play",
      "a second finger puts a dragged curve key back and zooms, and the next drag works",
      "a tap on a property field edits it; only a hold opens the row's Copy and Paste menu",
      "a tap on a searchable menu leaves its search unfocused, where the keyboard would cover the rows",
      "a touch swipe on a slider track scrolls the panel; only the thumb drags",
      "a touch traces into the Scene where it lands on the Play view (arm camera)",
      "a touch traces into the Scene where it lands on the Play view (lag camera)",
      "a touch traces into the Scene where it lands on the Play view (plain camera)",
      "a viewport tap selects the actor under it, not the one at the view centre",
      "a wire dragged to the canvas edge › on touch, keeps following the finger after panning its pin out of view and ends on release",
      "graph pinch zoom › a pinch zooms about the fingers wherever they land: nodes, pins, wires or empty canvas",
      "graph pinch zoom › a second finger ends a node drag the first started: the node goes back and the pinch zooms",
      "in Cut Links, a one-finger drag from empty canvas cuts the wire it crosses",
      "in Pan, a one-finger drag that starts on a node or a pin pans the canvas and leaves the graph alone",
      "on a touch screen in Compact Mode the Add Node menu focuses its search",
      "on a touch screen in the touch layout the Add Node menu leaves its search unfocused",
      "on touch, a double-tap on a wire adds a knot and a double-tap on a Custom Event's title renames it",
      "on touch, a held Class variable dragged onto a compatible input drops its Get wired there",
      "tall overlays › dialog and sheet keep Close visible and usable after scrolling",
      "the missing project folder bar wraps at a phone width instead of overflowing, touch layout included @ipad",
    ]);
    const desktopKeys = new Set(desktop.map((test) => `${test.file} › ${test.title}`));
    for (const test of landscape)
      expect(desktopKeys, `${test.title} also runs on desktop`).toContain(`${test.file} › ${test.title}`);
  }, 140_000);
});

describe("Playwright global timeout", () => {
  it("runs to the deadline Verify sets, and without one has no limit", () => {
    const now = Date.parse("2026-12-18T02:00:00Z");
    expect(globalTimeoutBefore(undefined, now)).toBe(0);
    expect(globalTimeoutBefore("", now)).toBe(0);
    // 32 minutes left.
    expect(globalTimeoutBefore(String(now + 1_920_000), now)).toBe(1_920_000);
    // Past or at the deadline: stop at once rather than 0, which Playwright reads as no limit.
    expect(globalTimeoutBefore(String(now), now)).toBe(1_000);
    expect(globalTimeoutBefore(String(now - 60_000), now)).toBe(1_000);
    // Seconds, or anything not epoch milliseconds, must not silently become a limit.
    expect(() => globalTimeoutBefore("17.5e11x", now)).toThrow(/epoch milliseconds/);
    expect(() => globalTimeoutBefore("1766023200.5", now)).toThrow(/epoch milliseconds/);
  });
});

describe("Playwright perf-gpu project", () => {
  it("asks for the GPU backend the host has, since Chromium answers any other with software rendering and no error", () => {
    expect(gpuAngleBackend("darwin")).toBe("metal");
    expect(gpuAngleBackend("win32")).toBe("d3d11");
  });
});

describe("Playwright desktop project platform", () => {
  it("reports the host's platform, so the page, the browser's own keys and ControlOrMeta agree on Command or Control", () => {
    // Chromium on a Mac turns Ctrl+click into a context menu and gives text fields Mac keys whatever the user agent says.
    expect(desktopChromeUserAgent("darwin")).toBe(
      devices["Desktop Chrome"].userAgent.replace("Windows NT 10.0; Win64; x64", "Macintosh; Intel Mac OS X 10_15_7"),
    );
    expect(desktopChromeUserAgent("darwin")).toMatch(/^Mozilla\/5\.0 \(Macintosh; Intel Mac OS X 10_15_7\) .*Chrome\//);
    expect(desktopChromeUserAgent("linux")).toBe(devices["Desktop Chrome"].userAgent);
    expect(desktopChromeUserAgent("win32")).toBe(devices["Desktop Chrome"].userAgent);
    const desktop = verifyConfig.projects?.find((project) => project.name === "desktop-chrome");
    expect(desktop?.use?.userAgent).toBe(desktopChromeUserAgent(process.platform));
  });
});

describe("Playwright WebKit smoke lane", () => {
  it("keeps PR Verify on Chromium and runs a small tagged desktop subset in WebKit", () => {
    // verify.yml installs only Chromium; a WebKit project there would fail every shard.
    for (const project of verifyConfig.projects ?? [])
      expect(
        project.use?.browserName ?? project.use?.defaultBrowserType,
        project.name,
      ).toBe("chromium");
    expect(
      (webkitConfig.projects ?? []).map((project) => [
        project.name,
        project.use?.browserName,
      ]),
    ).toEqual([["ipad-webkit", "webkit"]]);

    const webkit = allTests("playwright.webkit.config.ts");
    expect(webkit.map((test) => `${test.file} › ${test.title}`).sort()).toEqual([
      // WebKit kept the disclosure header in the frame's border, where its touch-layout button took no taps.
      "application-theme.spec.ts › Application Settings opens and closes the theme Style section",
      "editor-smoke.spec.ts › Haptic editor smoke › loads shell, opens project, and shows viewport canvas",
      "p14-export.spec.ts › P14 export smoke › unzip-serve-boot-tick on range and range-blind servers",
      "p4-play.spec.ts › P4 Play overlay and session report › Play opens overlay; fixture throw shows report and focuses node",
      // Safari's module-worker failure reporting, which a silent Play hang on iPad depended on.
      "play-worker-failure.spec.ts › Play ends with its cause when the game worker's module throws while evaluating, instead of waiting at Preparing Scene",
      // Safari runs a worker a second time when one of its chunks imports its entry file.
      "worker-single-start.spec.ts › a worker whose lazy chunk imports the worker's own entry file counts as started twice",
      "worker-single-start.spec.ts › an exported game starts its game worker once",
      "worker-single-start.spec.ts › importing an image and a model, then Play, starts each worker once",
    ]);
    const desktopKeys = new Set(
      listProject("desktop-chrome").map((test) => `${test.file} › ${test.title}`),
    );
    for (const test of webkit)
      expect(desktopKeys, `${test.title} also runs on desktop`).toContain(`${test.file} › ${test.title}`);
  }, 60_000);
});
