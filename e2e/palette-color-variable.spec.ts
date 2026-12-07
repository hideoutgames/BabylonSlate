import { expect, test, type Locator, type Page } from "@playwright/test";
import { MAIN_CLASS_FILE, PROJECT_FILE, type ColorPalette, type ProjectDocument, type SerializedGraph } from "../packages/core/src/index";
import { minimalProjectFiles } from "../packages/assets/src/test-support/minimal-project";
import { openMinimalTestProject } from "./minimal-project";
import { enableTapToConnect, openAssetFromBrowser, openMainScene } from "./open-test-project";
import { clickPlayAndWaitForOverlay } from "./play";

type TestHost = {
  __hapticTest: {
    openDocumentContent: (path: string) => unknown;
    setMainGraphContent: (graph: SerializedGraph) => Promise<boolean>;
    updateProjectSettings: (settings: Partial<ProjectDocument["settings"]>) => void;
  };
};

const PALETTES: ColorPalette[] = [
  { id: "brand", name: "Brand", swatches: [
    { id: "brand-primary", name: "Primary", color: [1, 0, 0, 1] },
    { id: "brand-accent", name: "Accent", color: [0, 0, 1, 1] },
  ] },
  { id: "ui", name: "UI", swatches: [{ id: "ui-danger", name: "Danger", color: [1, 1, 0, 1] }] },
];

/** The minimal project with two palettes in its Project Settings. */
async function paletteProject(): Promise<Map<string, Uint8Array>> {
  const files = await minimalProjectFiles();
  const project = JSON.parse(new TextDecoder().decode(files.get(PROJECT_FILE)!)) as ProjectDocument;
  project.settings.colorPalettes = PALETTES;
  files.set(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(project)));
  return files;
}

/** Taps an output pin, then an input pin (tap to connect). */
async function connect(source: Locator, sourcePin: string, target: Locator, targetPin: string): Promise<void> {
  await source.locator(`[data-handleid="${sourcePin}"][data-handlepos="right"]`).click({ force: true });
  await target.locator(`[data-handleid="${targetPin}"][data-handlepos="left"]`).click({ force: true });
}

async function playAndReadPrint(page: Page, expected: string): Promise<void> {
  await clickPlayAndWaitForOverlay(page);
  await expect(page.getByTestId("print-overlay")).toContainText(expected, { timeout: 30_000 });
  await page.getByTestId("play-overlay-close").click();
  await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 30_000 });
}

test("a Palette Color variable resolves to its swatch in Play and follows a swatch edited in Project Settings", async ({ page }) => {
  test.setTimeout(240_000);
  await enableTapToConnect(page);
  await openMinimalTestProject(page, await paletteProject());
  await openMainScene(page);
  await openAssetFromBrowser(page, MAIN_CLASS_FILE);
  const graphPanel = page.getByTestId("document-workspace-graph").getByTestId("graph-panel");
  await expect(graphPanel).toBeVisible({ timeout: 15_000 });

  // Add Variable offers Palette Color; the new variable is named Tint.
  await page.getByTestId("class-add-variables").click();
  await page.getByTestId("class-add-variables-menu").getByTestId("search-item-paletteColor").click();
  const rename = page.getByTestId("my-class-panel").getByRole("textbox", { name: "Rename NewVariable", exact: true });
  await expect(rename).toBeFocused();
  await rename.fill("Tint");
  await rename.press("Enter");

  // Default: pick the palette first; then only its colors are offered.
  const inspector = page.getByTestId("inspector-member-variable").filter({ visible: true });
  await expect(inspector).toContainText("Tint");
  const color = inspector.getByTestId("property-default-color");
  await expect(color).toBeDisabled();
  await inspector.getByRole("combobox", { name: "Default Palette" }).click();
  await page.getByRole("option", { name: "Brand", exact: true }).click();
  await color.click();
  const swatches = page.getByTestId("property-default-swatches");
  await expect(swatches.getByTestId("search-item-brand-accent")).toBeVisible();
  await expect(swatches.getByTestId("search-item-ui-danger")).toHaveCount(0);
  await swatches.getByTestId("search-item-brand-primary").click();
  await expect(color).toContainText("Primary");

  // Begin Play prints Tint's red, green and blue through Break Color.
  const content = await page.evaluate((path) => (globalThis as unknown as TestHost).__hapticTest.openDocumentContent(path), MAIN_CLASS_FILE) as SerializedGraph;
  const tint = content.members?.find((member) => member.name === "Tint");
  expect(tint?.defaultValue).toEqual({ paletteId: "brand", swatchId: "brand-primary" });
  expect(await page.evaluate((graph) => (globalThis as unknown as TestHost).__hapticTest.setMainGraphContent(graph), {
    ...content,
    nodes: [
      { id: "begin", type: "flow.event.beginPlay", position: { x: 0, y: 0 }, data: {} },
      { id: "tint", type: "variables.get", position: { x: 0, y: 220 }, data: {
        variableName: "Tint", variableId: tint!.id, scope: "member", implicitSelf: true, typeId: "paletteColor",
      } },
      { id: "break", type: "struct.breakColor", position: { x: 420, y: 220 }, data: {} },
      { id: "text", type: "string.format", position: { x: 680, y: 220 }, data: { "default:format": "Tint {r} {g} {b}" } },
      { id: "print", type: "debug.print", position: { x: 960, y: 0 }, data: { "default:key": "palette", "default:duration": 60 } },
    ],
    edges: [
      { id: "exec", source: "begin", sourceHandle: "execOut", target: "print", targetHandle: "execIn" },
      ...["r", "g", "b"].map((channel) => ({ id: channel, source: "break", sourceHandle: channel, target: "text", targetHandle: `arg:${channel}` })),
      { id: "text", source: "text", sourceHandle: "out", target: "print", targetHandle: "value" },
    ],
  } as SerializedGraph)).toBe(true);
  await expect(graphPanel.locator('.react-flow__node[data-id="tint"]')).toBeVisible({ timeout: 15_000 });

  // A Palette Color wired into a Color input gets a Get Palette Color node between them.
  await connect(graphPanel.locator('.react-flow__node[data-id="tint"]'), "value", graphPanel.locator('.react-flow__node[data-id="break"]'), "in");
  await expect(graphPanel.locator(".react-flow__node").filter({ hasText: "Get Palette Color" })).toHaveCount(1);
  await expect(graphPanel.locator(".react-flow__edge")).toHaveCount(7);

  await playAndReadPrint(page, "Tint 1 0 0");

  // Editing the swatch in Project Settings changes every value that references it.
  await page.evaluate((palettes) => (globalThis as unknown as TestHost).__hapticTest.updateProjectSettings({ colorPalettes: palettes }), [
    { ...PALETTES[0]!, swatches: [{ ...PALETTES[0]!.swatches[0]!, color: [0, 1, 0, 1] }, PALETTES[0]!.swatches[1]!] },
    PALETTES[1]!,
  ] as ColorPalette[]);
  await expect(color).toContainText("Primary");
  await playAndReadPrint(page, "Tint 0 1 0");

  // Deleting the swatch leaves a Missing Color warning and the white fallback.
  await page.evaluate((palettes) => (globalThis as unknown as TestHost).__hapticTest.updateProjectSettings({ colorPalettes: palettes }), [
    { ...PALETTES[0]!, swatches: [PALETTES[0]!.swatches[1]!] },
    PALETTES[1]!,
  ] as ColorPalette[]);
  await expect(color).toContainText("Missing Color");
  await playAndReadPrint(page, "Tint 1 1 1");
});
