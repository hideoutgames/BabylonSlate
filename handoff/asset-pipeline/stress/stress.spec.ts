// Random overlapping operations on a project in browser storage, all invariants after each step. Needs editor-hook.patch.
import { expect, test, type Page } from "@playwright/test";
import { appendFileSync } from "node:fs";
import { openMinimalTestProject } from "../../../e2e/minimal-project";
import { openContentBrowser, waitForEditorInteractive } from "../../../e2e/open-test-project";
import { answerIdentity, outputFolder } from "../out";
import { STRESS } from "./stress-page";
const OUT = outputFolder("stress"), SEEDS = (process.env.ST_SEEDS ?? "1").split(",").map(Number), STEPS = Number(process.env.ST_STEPS ?? 20), KILLS = Number(process.env.ST_KILLS ?? 0);
const line = (text: string) => appendFileSync(`${OUT}/stress.log`, `${text}\n`);
const install = async (page: Page) => { if (process.env.ST_PLAY) await page.evaluate(() => { (globalThis as any).__stressPlay = true; }); await page.evaluate(STRESS); };
for (const seed of SEEDS) test(`seed ${seed}.`, async ({ page }) => {
  test.setTimeout(1_500_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(`pageerror ${error.stack ?? error.message}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console ${message.text().slice(0, 300)}`); });
  await answerIdentity(page);
  await openMinimalTestProject(page); await openContentBrowser(page);
  await install(page);
  let state: unknown = await page.evaluate((s) => (globalThis as any).__run.start(s), seed);
  for (let step = 1; step <= STEPS; step++) {
    const kill = KILLS > 0 && step % KILLS === 0;
    if (kill) {
      const before = await page.evaluate(() => (globalThis as any).__run.save());
      const names = await page.evaluate(() => (globalThis as any).__run.launch());
      await page.waitForTimeout((seed * 37 + step * 91) % 900);
      await page.reload(); 
      await page.waitForTimeout(500);
      const row = page.getByTestId("open-listed-project-TestProject");
      await expect(row.or(page.getByTestId("editor-chrome-bar"))).toBeVisible({ timeout: 60_000 });
      if (await row.isVisible()) await row.click();
      await waitForEditorInteractive(page); await install(page);
      const found = await page.evaluate((saved) => (globalThis as any).__run.resume(saved), before);
      line(`seed ${seed} step ${step} RELOAD during ${JSON.stringify(names)}: ${JSON.stringify(found)}`);
      continue;
    }
    const result = await page.evaluate(() => (globalThis as any).__run.step()) as { ops: string[]; failed: string[]; broken: string[]; ms: number };
    line(`seed ${seed} step ${step} ${result.ms} ms ${JSON.stringify(result.ops)}${result.failed.length ? ` REFUSED ${JSON.stringify(result.failed)}` : ""}${result.broken.length ? ` BROKEN ${JSON.stringify(result.broken)}` : ""}`);
    if (result.broken.length) break;
  }
  const end = await page.evaluate(() => (globalThis as any).__run.end());
  line(`seed ${seed} END ${JSON.stringify(end)} errors ${JSON.stringify(errors.slice(0, 12))}`);
  void state;
});
