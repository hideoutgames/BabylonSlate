// OUT=<dir with a prof copy> ART=<editor> node labrun.mjs : puts the lab files in FeatureTest, packages it with Startup Scene LAB (Bundle Debugger on) and runs LAB in Play, Preview Build and the export.
import fs from "node:fs"; import { execFileSync } from "node:child_process";
import { editorServer, editorContext, openProject, say, sleep, OUT } from "./lib.mjs"; import { closeTabs, debugToggle, setStartup, play, T, projectSettings, closeSettings } from "./edlib.mjs"; import { runExport } from "./exp.mjs";
const files = JSON.parse(fs.readFileSync(process.env.FILES)), START = process.env.START ?? "LAB", modes = (process.env.MODES ?? "play,preview,export").split(",");
const srv = await editorServer(), ctx = await editorContext(), page = ctx.pages()[0]; page.setDefaultTimeout(60_000);
try {
  await page.goto(srv.url + "/__test_identity");
  say("wrote", await page.evaluate(async (files) => {
    const meta = JSON.parse(localStorage.getItem("haptic:opfs-meta")), id = meta.projects.find((p) => p.name === "FeatureTest").id;
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(id)));
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle("project-v2-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""));
    for (const [p, b] of Object.entries(files)) { let d = root; const parts = p.split("/"); for (const x of parts.slice(0, -1)) d = await d.getDirectoryHandle(x, { create: true }); const w = await (await d.getFileHandle(parts.at(-1), { create: true })).createWritable(); await w.write(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))); await w.close(); }
    return Object.keys(files).length;
  }, files));
  await openProject(page, srv.url); await closeTabs(page); await debugToggle(page, "play-from-scene-toggle", false); const banner = page.getByTestId("project-trust-accept"); if (await banner.count()) await banner.click();
  await setStartup(page, START); await page.screenshot({ path: OUT + "/lab-editor.png" });
  for (const m of modes.filter((m) => m !== "export")) { await play(page, START, m, { ticks: +(process.env.TICKS ?? 300) }).catch(async (e) => { say("ERR", m, String(e).slice(0, 400)); await page.screenshot({ path: `${OUT}/err-${m}.png` }); const f = page.getByTestId("play-failed-dialog"); if (await f.count()) { say("FAILED", await f.innerText()); await f.getByRole("button", { name: "Close" }).first().click(); } }); }
  if (modes.includes("export")) {
    await T(page)("settings-menu").click(); await page.getByRole("menuitem", { name: /Packaging/ }).click(); await T(page)("packaging-dialog").waitFor(); await sleep(500);
    const dl = page.waitForEvent("download", { timeout: 600_000 }); dl.catch(() => {}); await T(page)("packaging-package").click();
    const got = await Promise.race([dl, (async () => { for (;;) { await sleep(3000); const e = await page.locator('[data-testid="packaging-dialog"] [role=alert]').allInnerTexts().catch(() => []); if (e.some((x) => /fail/i.test(x))) throw new Error(e.join("\n").slice(0, 2000)); } })()]);
    await got.saveAs(OUT + "/lab.zip"); say("dialog", (await T(page)("packaging-dialog").innerText()).slice(0, 900)); fs.rmSync(OUT + "/lab", { recursive: true, force: true }); execFileSync("unzip", ["-q", OUT + "/lab.zip", "-d", OUT + "/lab"]);
  }
} catch (e) { say("ERR", String(e.stack).slice(0, 1200)); await page.screenshot({ path: OUT + "/err.png" }).catch(() => {}); }
await ctx.close(); await srv.close();
if (modes.includes("export") && fs.existsSync(OUT + "/lab/game.json")) await runExport(START, { ticks: +(process.env.TICKS ?? 300), dir: OUT + "/lab" });
for (const m of modes) { try { const r = JSON.parse(fs.readFileSync(`${OUT}/rec-${START}-${m}.json`)); say(m, r.log.filter((l) => l.msg.startsWith("LAB") || l.sev === "error").map((l) => l.msg)); } catch { say(m, "no record"); } }
process.exit(0);
