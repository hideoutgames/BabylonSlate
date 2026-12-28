import { compileGraph } from "./compile";
import { expect, test } from "@playwright/test";
import {
  openAssetFromBrowser,
  openMainScene,
  openTestProject,
} from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";
import { guidForPath } from "./material-graph";
import { IPAD_TEST_TAG } from "./ipad-tag";
import { saveAllIfEnabled } from "./save-all";

async function injectGamepad(
  page: {
    evaluate: (fn: (next: unknown) => void, arg: unknown) => Promise<unknown>;
  },
  pad: { axes: number[]; buttons?: number[] } | null,
): Promise<void> {
  await page.evaluate((next) => {
    (
      globalThis as unknown as {
        __hapticTest: {
          injectTestGamepad: (
            pad: {
              index?: number;
              axes?: number[];
              buttons?: number[];
            } | null,
          ) => void;
        };
      }
    ).__hapticTest.injectTestGamepad(
      next
        ? {
            index: 0,
            axes: (next as { axes: number[] }).axes,
            buttons: (next as { buttons?: number[] }).buttons ?? [0, 0, 0, 0],
          }
        : null,
    );
  }, pad);
}

/**
 * Event Tick → Print("P5 script running"), keyed so repeated ticks replace the
 * on-screen entry instead of appending.
 */
const SCRIPTED_GRAPH = {
  nodes: [
    {
      id: "tick",
      type: "flow.event.tick",
      position: { x: 40, y: 80 },
      data: {},
    },
    {
      id: "print",
      type: "debug.print",
      position: { x: 320, y: 80 },
      data: {
        "default:value": "P5 script running",
        "default:key": "p5",
        "default:duration": 30,
        "default:color": { x: 0.4, y: 1, z: 0.6, w: 1 },
      },
    },
  ],
  edges: [
    {
      id: "e1",
      source: "tick",
      target: "print",
      sourceHandle: "execOut",
      targetHandle: "execIn",
    },
  ],
};

async function classGraphNodeCount(page: import("@playwright/test").Page) {
  return page.getByTestId("graph-panel").locator(".react-flow__node").count();
}

test.describe("P5 visual scripting acceptance", () => {

  test("a scripted actor compiles and runs in Preview", async ({ page }) => {
    await openTestProject(page);

    const installed = await page.evaluate(async (graph) => {
      const host = globalThis as unknown as {
        __hapticTest?: {
          setMainGraphContent: (g: unknown) => Promise<boolean>;
        };
      };
      if (!host.__hapticTest) return false;
      return host.__hapticTest.setMainGraphContent(graph);
    }, SCRIPTED_GRAPH);
    expect(installed).toBe(true);

    await openMainScene(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    await compileGraph(page);
    await expect(page.getByTestId("compilation-error")).toHaveCount(0);

    await clickPlayAndWaitForOverlay(page);

    // The Print node only reaches the overlay if the graph compiled, loaded as
    // a module, and its Event Tick entry point ran against a live actor.
    await expect(page.getByTestId("print-overlay")).toContainText(
      "P5 script running",
      { timeout: 15_000 },
    );

    await page.getByTestId("play-overlay-close").click();
    await expect(page.getByTestId("play-overlay")).toHaveCount(0);
  });

  test("Input Axis Move from a compiled graph prints the stick in Play", async ({
    page,
  }) => {
    await openTestProject(page);
    const moveAsset = await guidForPath(
      page,
      "assets/Input/Move.inputaxis.hasset",
    );

    const installed = await page.evaluate(
      async (graph) => {
        const host = globalThis as unknown as {
          __hapticTest?: {
            setMainGraphContent: (g: unknown) => Promise<boolean>;
          };
        };
        if (!host.__hapticTest) return false;
        return host.__hapticTest.setMainGraphContent(graph);
      },
      {
        nodes: [
          {
            id: "axis",
            type: "input.axisEvent",
            position: { x: 40, y: 200 },
            data: {
              "default:binding": { Input: { Name: "Move", Asset: moveAsset } },
              valueType: "2d",
            },
          },
          {
            id: "print",
            type: "debug.print",
            position: { x: 320, y: 80 },
            data: {
              "default:key": "axis",
              "default:duration": 30,
              "default:color": { x: 0.4, y: 1, z: 0.6, w: 1 },
            },
          },
        ],
        edges: [
          ...["started", "held", "released"].map((sourceHandle) => ({
            id: sourceHandle,
            source: "axis",
            target: "print",
            sourceHandle,
            targetHandle: "execIn",
          })),
          {
            id: "e2",
            source: "axis",
            target: "print",
            sourceHandle: "value",
            targetHandle: "value",
          },
        ],
      },
    );
    expect(installed).toBe(true);

    await injectGamepad(page, { axes: [0.85, 0, 0, 0] });
    await openMainScene(page);
    await clickPlayAndWaitForOverlay(page);
    await expect(page.getByTestId("print-overlay")).toContainText("0.8", {
      timeout: 15_000,
    });
    await page.getByTestId("play-overlay-close").click();
    await injectGamepad(page, null);
  });

  test("a type mismatch blocks Preview and tap-to-navigate focuses the node", async ({
    page,
  }) => {
    await openTestProject(page);

    await page.evaluate(async () => {
      const host = globalThis as unknown as {
        __hapticTest?: {
          setMainGraphContent: (g: unknown) => Promise<boolean>;
        };
      };
      await host.__hapticTest?.setMainGraphContent({
        nodes: [
          {
            id: "tick",
            type: "flow.event.tick",
            position: { x: 40, y: 80 },
            data: {},
          },
          {
            id: "branch",
            type: "flow.branch",
            position: { x: 320, y: 80 },
            data: {},
          },
        ],
        edges: [
          {
            id: "e1",
            source: "tick",
            target: "branch",
            sourceHandle: "execOut",
            targetHandle: "execIn",
          },
          {
            id: "e2",
            source: "tick",
            target: "branch",
            sourceHandle: "deltaSeconds",
            targetHandle: "condition",
          },
        ],
      });
    });

    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    // Opening it reports nothing: its broken wire shows once it is compiled.
    await expect(page.locator('.react-flow__node[data-id="branch"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("play-error-badge")).toHaveCount(0);
    await compileGraph(page);
    await expect(page.getByTestId("compiler-results")).toBeVisible();
    await expect(page.getByTestId("compiler-result-row").first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByTestId("play-error-badge")).toBeVisible();
    await expect(page.getByTestId("compilation-error")).toBeVisible();
    await expect(page.getByTestId("compilation-error")).toHaveText(
      "Compilation Error",
    );

    // The Scene has no error of its own: Play and the status bar still count the open Class's, name it, and lead back.
    await openMainScene(page);
    await expect(page.getByTestId("compilation-error")).toHaveCount(0);
    await expect(page.getByTestId("play-error-badge")).toHaveText("1");
    await expect(page.getByTestId("play-preview")).toHaveAccessibleDescription("1 error in Mannequin");
    await page.getByTestId("editor-status-errors").click();
    await expect(page.locator('.react-flow__node.selected[data-id="branch"]')).toBeVisible({ timeout: 10_000 });

    await openMainScene(page);
    await page.getByTestId("play-preview").click();
    await expect(page.getByTestId("play-blocked-dialog")).toBeVisible({
      timeout: 15_000,
    });
    await page.getByTestId("play-blocked-row").first().click();
    await expect(
      page.locator('.react-flow__node.selected[data-id="branch"]'),
    ).toBeVisible({ timeout: 10_000 });
  });

  test("a broken rule in a closed Animation Graph gives the Play Anyway dialog, and Play Anyway starts", async ({ page }) => {
    await openTestProject(page);
    const path = "assets/Mannequin/Mannequin.anim3d.hasset";
    await openAssetFromBrowser(page, path);
    await expect(page.getByTestId("anim-graph-add-variable")).toBeVisible();
    // A second state whose rule wires a number into Enter State's Bool.
    const broken = await page.evaluate(async (path) => {
      const host = (globalThis as unknown as { __hapticTest: {
        openDocumentContent: (path: string) => { variables: unknown[]; stateMachine: { states: { id: string }[]; transitions: unknown[] } };
        setOpenAssetDocument: (path: string, content: unknown) => Promise<boolean>;
        saveAllProgress: () => unknown;
      } }).__hapticTest;
      const graph = host.openDocumentContent(path);
      const from = graph.stateMachine.states[0]!, at = { x: 0, y: 0 };
      const next = { ...structuredClone(from), id: "e2e-next", name: "Next" };
      return host.setOpenAssetDocument(path, { ...graph,
        variables: [...graph.variables, { id: "e2e-speed", name: "E2E Speed", typeId: "float", defaultValue: 0 }],
        stateMachine: { ...graph.stateMachine, states: [...graph.stateMachine.states, next], transitions: [...graph.stateMachine.transitions, {
          id: "e2e-go", fromStateId: from.id, toStateId: next.id, blendSeconds: 0, priority: 0, ruleGraph: {
            nodes: [
              { id: "enter", type: "anim.rule.enterState", position: at, data: {} },
              { id: "exit", type: "anim.rule.exitState", position: at, data: {} },
              { id: "speed", type: "variables.get", position: at, data: { variableId: "e2e-speed", variableName: "E2E Speed", implicitSelf: true, typeId: "float" } },
            ],
            edges: [{ id: "wire", source: "speed", sourceHandle: "value", target: "enter", targetHandle: "value" }],
          },
        }] },
      });
    }, path);
    expect(broken).toBe(true);
    await saveAllIfEnabled(page);
    await page.locator('[data-testid="document-tab"][data-document-kind="anim-graph-3d"]').getByTestId("document-tab-close").click();

    await openMainScene(page);
    await page.getByTestId("play-preview").click();
    const dialog = page.getByTestId("play-blocked-dialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByRole("heading", { name: "Compile Errors" })).toBeVisible();
    await expect(dialog.getByTestId("play-blocked-row")).toHaveCount(1);
    await expect(dialog.getByTestId("play-blocked-row")).toContainText("Mannequin › Enter State");
    await dialog.getByTestId("play-anyway").click();
    await expect(page.getByTestId("play-overlay")).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("play-overlay-close").click();

    // Its row opens the graph with the rule showing, at the node.
    await page.getByTestId("play-preview").click();
    await dialog.getByTestId("play-blocked-row").click();
    const opened = page.locator('.react-flow__node.selected[data-id="enter"]');
    await expect(opened).toBeVisible({ timeout: 15_000 });
    // Opened after Play found it, the node shows its problem without another compile.
    await expect(opened.getByRole("button", { name: "1 Error" })).toBeVisible();
  });

  test("a Timeline content error blocks Preview under Content Errors with the check's own message", async ({ page }) => {
    await openTestProject(page);
    await openMainScene(page);
    // The open Scene gains a clip whose Custom Event Track takes a built-in event's name: no script fails to compile.
    const applied = await page.evaluate(async () => {
      const host = globalThis as unknown as { __hapticTest?: {
        activeSceneContent: () => Record<string, unknown> | null;
        setActiveSceneContent: (scene: unknown) => Promise<boolean>;
      } };
      const scene = host.__hapticTest?.activeSceneContent();
      if (!scene) return false;
      return host.__hapticTest!.setActiveSceneContent({ ...scene, timelineClips: [{
        id: "intro", name: "Intro", length: 2, frameRate: 30, playRate: 1, loopMode: "once", autoPlay: false, whenFinished: "keep",
        objects: [], eventTracks: [{ id: "finished", name: "On Finished", inputs: [], keys: [] }],
      }] });
    });
    expect(applied).toBe(true);
    await page.getByTestId("play-preview").click();
    const dialog = page.getByTestId("play-blocked-dialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    await expect(dialog.getByRole("heading", { name: "Content Errors" })).toBeVisible();
    await expect(dialog.getByTestId("play-blocked-row").first())
      .toContainText('Intro: "On Finished" is the name of a built-in Timeline Clip event.');
  });

  test("the Compile Errors dialog keeps its buttons in view and scrolls a long list of errors", { tag: IPAD_TEST_TAG }, async ({ page }) => {
    await openTestProject(page);
    // 25 Branches that each read a Float as their Condition: 25 errors, more than the dialog can show at once.
    const branches = Array.from({ length: 25 }, (_, index) => `branch${index}`);
    await page.evaluate(async (ids) => {
      const host = globalThis as unknown as { __hapticTest: { setMainGraphContent: (g: unknown) => Promise<boolean> } };
      await host.__hapticTest.setMainGraphContent({
        nodes: [
          { id: "tick", type: "flow.event.tick", position: { x: 40, y: 80 }, data: {} },
          ...ids.map((id, index) => ({ id, type: "flow.branch", position: { x: 320, y: 80 + index * 160 }, data: {} })),
        ],
        edges: ids.map((id) => ({ id: `condition-${id}`, source: "tick", target: id, sourceHandle: "deltaSeconds", targetHandle: "condition" })),
      });
    }, branches);
    await openMainScene(page);
    await page.getByTestId("play-preview").click();
    const dialog = page.getByTestId("play-blocked-dialog");
    await expect(dialog).toBeVisible({ timeout: 15_000 });
    const rows = dialog.getByTestId("play-blocked-row");
    await expect(rows).toHaveCount(25);
    const viewport = page.viewportSize()!;
    for (const button of [dialog.getByRole("button", { name: "Cancel" }), dialog.getByTestId("play-anyway")]) {
      await expect(button).toBeInViewport({ ratio: 1 });
      const box = (await button.boundingBox())!;
      expect(box.y + box.height).toBeLessThanOrEqual(viewport.height);
    }
    // The list, not the dialog, scrolls: the last error comes into view while the buttons stay where they are.
    await expect(rows.last()).not.toBeInViewport();
    await rows.last().scrollIntoViewIfNeeded();
    await expect(rows.last()).toBeInViewport({ ratio: 1 });
    await expect(dialog.getByTestId("play-anyway")).toBeInViewport({ ratio: 1 });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  });

  test("chrome undo and redo restore a node added on the Class graph", async ({
    page,
  }) => {
    await openTestProject(page);
    await openAssetFromBrowser(page, "assets/Mannequin.class.hasset");
    const graph = page.getByTestId("graph-panel");
    await expect(graph).toBeVisible();
    const nodes = graph.locator(".react-flow__node");
    const baseline = await classGraphNodeCount(page);
    expect(baseline).toBeGreaterThan(0);

    const pane = graph.locator(".react-flow__pane");
    await pane.dblclick({ position: { x: 120, y: 24 } });
    await expect(page.getByTestId("node-palette")).toBeVisible();
    await page.getByTestId("node-palette-search").fill("Log");
    await page.getByTestId("node-palette-item-debug.log").click();
    await expect(nodes).toHaveCount(baseline + 1);

    await expect(page.getByTestId("undo-document")).toBeEnabled();
    await page.getByTestId("undo-document").click();
    await expect(nodes).toHaveCount(baseline);

    await expect(page.getByTestId("redo-document")).toBeEnabled();
    await page.getByTestId("redo-document").click();
    await expect(nodes).toHaveCount(baseline + 1);
  });
});
