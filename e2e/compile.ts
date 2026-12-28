import { expect, type Page } from "@playwright/test";

/**
 * Presses Compile for the focused graph and waits until it has checked it: a graph's problems show on its nodes and in
 * Compiler Results only once a compile has found them. Compile is enabled while the graph has edits no compile has
 * seen, so a test calls this after an edit or on a graph it has just opened.
 */
export async function compileGraph(page: Page): Promise<void> {
  const compile = page.getByTestId("compile-graph").filter({ visible: true });
  await expect(compile).toBeEnabled({ timeout: 15_000 });
  await compile.click();
  await expect(compile).toBeDisabled({ timeout: 30_000 });
  await expect(compile).toHaveAttribute("aria-busy", "false", { timeout: 30_000 });
}
