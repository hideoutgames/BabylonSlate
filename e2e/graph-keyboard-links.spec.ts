import { expect, test, type Page } from "@playwright/test";
import type { SerializedGraph } from "../packages/core/src/index.ts";
import { openAssetFromBrowser, openTestProject } from "./open-test-project";

const GRAPH_PATH = "assets/Mannequin.class.hasset";

/**
 * Begin Play runs Print String, and Delay stands unwired to its right. The nodes are stored right to left, so the
 * order React Flow keeps them in is the reverse of the order a reader meets them in.
 */
const GRAPH: SerializedGraph = {
  nodes: [
    { id: "delay", type: "timers.delay", position: { x: 960, y: 80 }, data: {} },
    { id: "print", type: "debug.printString", position: { x: 480, y: 80 }, data: {} },
    { id: "begin", type: "flow.event.beginPlay", position: { x: 80, y: 80 }, data: {} },
  ],
  edges: [{ id: "run", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" }],
};

/** Opens the Class whose Event Graph is `graph`. */
async function openGraph(page: Page, graph: SerializedGraph): Promise<void> {
  await openTestProject(page);
  const installed = await page.evaluate(
    (next) => (globalThis as unknown as { __hapticTest: { setMainGraphContent: (graph: SerializedGraph) => Promise<boolean> } })
      .__hapticTest.setMainGraphContent(next),
    graph,
  );
  expect(installed).toBe(true);
  await openAssetFromBrowser(page, GRAPH_PATH);
}

/** What has the focus, as a class a test can tell a node from a link by, and its accessible name. */
async function focused(page: Page): Promise<{ kind: "node" | "link" | "other"; name: string }> {
  return page.evaluate(() => {
    const element = document.activeElement;
    const kind = element?.matches(".react-flow__node") ? "node" : element?.closest(".react-flow__edge") ? "link" : "other";
    return { kind, name: element?.getAttribute("aria-label") ?? "" };
  });
}

/** Arrow Down until a menu's item has the focus. */
async function arrowTo(page: Page, name: RegExp): Promise<void> {
  const item = page.getByRole("menuitem", { name });
  await expect(item).toBeVisible();
  for (let presses = 0; presses < 20 && !(await item.evaluate((element) => element === document.activeElement)); presses++)
    await page.keyboard.press("ArrowDown");
  await expect(item).toBeFocused();
}

test("a graph is wired and unwired with the keyboard alone, and Tab walks its nodes without stopping at a link", async ({ page }) => {
  await openGraph(page, GRAPH);
  const editor = page.getByTestId("graph-editor");
  const links = editor.locator(".react-flow__edge");
  const node = (name: string) => editor.getByRole("group", { name, exact: true });
  await expect(node("Delay")).toBeVisible();
  await expect(links).toHaveCount(1);

  await test.step("Tab reaches the first node a reader meets, then the next, and never a link", async () => {
    await page.getByTestId("graph-add-node").focus();
    const stops: Array<{ kind: string; name: string }> = [];
    for (let presses = 0; presses < 30 && stops.at(-1)?.kind !== "node"; presses++) {
      await page.keyboard.press("Tab");
      stops.push(await focused(page));
    }
    expect(stops.at(-1)).toEqual({ kind: "node", name: "Event Begin Play" });
    expect(stops.filter((stop) => stop.kind === "link")).toEqual([]);
    await page.keyboard.press("Tab");
    await expect(node("Print String")).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(node("Event Begin Play")).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(node("Print String")).toBeFocused();
  });

  const menu = page.getByTestId("graph-link-menu");
  const search = page.getByTestId("graph-link-menu-search");
  const notice = page.getByTestId("graph-notice");

  await test.step("Connect to joins Print String's Then to Delay's Exec as one undo step", async () => {
    await page.keyboard.press("Shift+F10");
    await arrowTo(page, /^Connect to…/);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
    await expect(search).toBeFocused();
    // The first pin is highlighted, and it is the one the search field points a screen reader at.
    const then = menu.getByRole("treeitem", { name: /^Then/ });
    await expect(then).toHaveAttribute("aria-selected", "true");
    await expect(then).toContainText("Exec, no links");
    await page.keyboard.press("Enter");

    await expect(page.getByRole("dialog", { name: "Connect to" })).toBeVisible();
    await expect(page.getByTestId("graph-link-menu-subject")).toHaveText("Print String › Then");
    await expect(search).toBeFocused();
    await page.keyboard.type("delay");
    await expect(menu.getByRole("treeitem", { level: 2 })).toHaveCount(1);
    await expect(menu.getByRole("treeitem", { name: /^Exec/, selected: true })).toBeVisible();
    await page.keyboard.press("Enter");

    await expect(menu).toHaveCount(0);
    await expect(links).toHaveCount(2);
    await expect(notice).toHaveText("Connected Print String › Then to Delay › Exec.");
    await expect(notice).toHaveRole("status");
    await expect(node("Print String")).toBeFocused();

    await page.keyboard.press("ControlOrMeta+z");
    await expect(links).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect(links).toHaveCount(2);
    await expect(node("Print String")).toBeFocused();
  });

  await test.step("Escape closes the list and the node keeps the focus", async () => {
    await page.keyboard.press("Alt+k");
    await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
    await expect(search).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(node("Print String")).toBeFocused();
    await expect(links).toHaveCount(2);
  });

  await test.step("Disconnect removes that link again", async () => {
    await page.keyboard.press("Shift+F10");
    await arrowTo(page, /^Disconnect…/);
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog", { name: "Disconnect" })).toBeVisible();
    await expect(search).toBeFocused();
    await expect(menu.getByRole("treeitem", { name: /^Then to Delay › Exec/, selected: true })).toBeVisible();
    await page.keyboard.press("Enter");

    await expect(menu).toHaveCount(0);
    await expect(links).toHaveCount(1);
    await expect(notice).toHaveText("Removed the link Then to Delay › Exec.");
    await expect(node("Print String")).toBeFocused();
    await expect(page.locator("body")).not.toBeFocused();
  });
});

test("Tab and Shift+Tab bring a node far outside the view into it, and keep the focus", async ({ page }) => {
  // Far enough apart that the canvas unmounts the nodes the view is not at.
  await openGraph(page, {
    nodes: [12_000, 6_000, 0].map((x) => ({ id: `delay-${x}`, type: "timers.delay", position: { x, y: 0 }, data: {} })),
    edges: [],
  });
  const editor = page.getByTestId("graph-editor");
  const node = (x: number) => editor.locator(`.react-flow__node[data-id="delay-${x}"]`);
  const field = (x: number) => node(x).getByLabel("Duration").and(node(x).locator("input"));
  await expect(node(0)).toBeVisible();
  await node(0).focus();
  await page.keyboard.press("Shift+0");
  await expect(node(6_000)).toHaveCount(0);

  await page.keyboard.press("Tab");
  await expect(field(0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(node(6_000)).toBeFocused();
  await expect(node(6_000)).toBeInViewport();
  await expect(node(0)).toHaveCount(0);

  await page.keyboard.press("Shift+Tab");
  await expect(field(0)).toBeFocused();
  await expect(field(0)).toBeInViewport();
  await expect(node(6_000)).toHaveCount(0);
  await expect(field(0)).toBeFocused();

  // Forward again, to a node the canvas has already mounted and measured once.
  await page.keyboard.press("Tab");
  await expect(node(6_000)).toBeFocused();
  await expect(node(6_000)).toBeInViewport();
  await expect(node(0)).toHaveCount(0);
  await expect(node(6_000)).toBeFocused();
});

test("Connect to adds a node with the keyboard alone: it is wired, focused and one undo step", async ({ page }) => {
  await openGraph(page, GRAPH);
  const editor = page.getByTestId("graph-editor");
  const nodes = editor.locator(".react-flow__node");
  const links = editor.locator(".react-flow__edge");
  await expect(nodes).toHaveCount(3);
  const delay = editor.getByRole("group", { name: "Delay", exact: true });
  await delay.focus();
  await page.keyboard.press("Alt+k");
  const search = page.getByTestId("graph-link-menu-search");
  const subject = page.getByTestId("graph-link-menu-subject");
  await expect(page.getByRole("dialog", { name: "Pin to Connect" })).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(subject).toHaveText("Delay › Then");
  // Typing what no pin is called leaves the one row Enter takes.
  await page.keyboard.type("branch");
  await expect(page.getByTestId("graph-link-menu").getByRole("treeitem")).toHaveText(["Add Node…"]);
  await page.keyboard.press("Enter");
  const addNode = page.getByTestId("node-palette-search");
  await expect(addNode).toBeFocused();

  // Escape goes back to the list, and from there forward again.
  await page.keyboard.press("Escape");
  await expect(subject).toHaveText("Delay › Then");
  await expect(search).toBeFocused();
  await page.keyboard.type("branch");
  await page.keyboard.press("Enter");
  await expect(addNode).toBeFocused();
  await page.keyboard.type("Branch");
  await expect(page.getByRole("treeitem", { name: /^Branch/, selected: true })).toBeVisible();
  await page.keyboard.press("Enter");

  await expect(nodes).toHaveCount(4);
  await expect(links).toHaveCount(2);
  const branch = editor.getByRole("group", { name: "Branch", exact: true });
  await expect(branch).toBeFocused();
  await expect(branch).toBeInViewport();
  await expect(page.getByTestId("graph-notice")).toHaveText("Added Branch. Connected Delay › Then to Branch › Exec.");
  // The focus stays there once both menus are gone.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(branch).toBeFocused();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(nodes).toHaveCount(3);
  await expect(links).toHaveCount(1);
});
