// node ed.mjs <scenes> <modes> [ticks] : runs each start Scene in the editor's Play and Preview Build.
import { editorServer, editorContext, openProject, say, sleep, OUT } from "./lib.mjs"; import { closeTabs, debugToggle, setStartup, play } from "./edlib.mjs";
const srv = await editorServer(); const ctx = await editorContext(); const page = ctx.pages()[0]; page.setDefaultTimeout(60_000);
try { await openProject(page, srv.url); await closeTabs(page); say("start in open scene was", await debugToggle(page, "play-from-scene-toggle", false));
  for (const n of process.argv[2].split(",")) { await setStartup(page, n); for (const m of process.argv[3].split(",")) await play(page, n, m, { ticks: +(process.argv[4] ?? 200) }); } await setStartup(page, "main");
} catch (e) { say("ERR", String(e.stack).slice(0, 1500)); await page.screenshot({ path: OUT + "/err.png" }).catch(() => {}); }
await ctx.close(); await srv.close(); process.exit(0);
