// node handoff/accessibility/harness/make-play-probes.mjs   (from the repository root)
// Writes e2e/input-mode-probes.spec.ts from e2e/input-mode.spec.ts. Do not commit what it writes.
// "load probe": at which game tick the Scene's load ends, and the state at the first key press, with the page's CPU slowed.
// "focus probe": every focus and key event from the last pointer press before the key to 1.5 s after it.
import { readFileSync, writeFileSync } from "node:fs";
const spec = readFileSync("e2e/input-mode.spec.ts", "utf8");
const end = spec.indexOf('\ntest("a key pressed while the Scene has no input');
if (end < 0) throw new Error("e2e/input-mode.spec.ts changed: its first test was not found.");
writeFileSync("e2e/input-mode-probes.spec.ts", `${spec.slice(0, end)}
type Probe = { __load: string[]; __focus: string[] } & PlayHost;
async function watch(page: Page, slow: number) {
  await page.addInitScript(() => {
    const w = window as unknown as Probe; w.__load = []; w.__focus = [];
    const tick = () => w.__hapticPlayTest?.tickIndex?.();
    const name = (n: unknown) => n instanceof Element ? n.getAttribute("data-testid") ?? n.tagName.toLowerCase() : n === window ? "window" : String(n);
    let last = "";
    const look = () => {
      const overlay = document.querySelector('[data-testid="play-overlay"]');
      const state = overlay ? \`loading=\${overlay.getAttribute("data-scene-loading")} \${overlay.getAttribute("data-scene-load-phase")}\` : "no overlay";
      if (state !== last) w.__load.push(\`\${Math.round(performance.now())} ms, tick \${tick()}: \${last = state}\`);
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
    for (const type of ["focusin", "focusout", "keydown", "keyup", "pointerdown", "blur"]) window.addEventListener(type, (event) => {
      if (type === "blur" && event.target !== window) return;
      w.__focus.push(\`tick \${tick()} \${type} \${(event as KeyboardEvent).code ?? ""} \${name(event.target)}, focus on \${name(document.activeElement)}\`);
    }, true);
  });
  if (slow > 1) await (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate: slow });
}
for (const slow of [1, 4, 10]) test(\`load probe, CPU x\${slow}\`, async ({ page }) => {
  test.setTimeout(240_000);
  await watch(page, slow);
  await play(page);
  const at = await page.evaluate(() => (window as unknown as Probe).__hapticPlayTest.tickIndex());
  await startLayersOnly(page);
  console.log(\`LOAD x\${slow}: key pressed at tick \${at}\\n  \` + (await page.evaluate(() => (window as unknown as Probe).__load)).join("\\n  "));
});
for (const slow of [1, 6]) test(\`focus probe, CPU x\${slow}\`, async ({ page }) => {
  test.setTimeout(240_000);
  await watch(page, slow);
  await play(page);
  await startLayersOnly(page);
  await page.waitForTimeout(1500);
  const lines = await page.evaluate(() => (window as unknown as Probe).__focus);
  console.log(\`FOCUS x\${slow}\\n  \` + lines.slice(lines.findLastIndex((line) => line.includes("pointerdown"))).join("\\n  "));
});
`);
