// node exp.mjs <scene name> [wait ticks] : boots the packaged game with that start Scene and records it.
import { LAUNCH, gameServer, chromium, tap, watch, say, sleep, OUT } from "./lib.mjs"; import fs from "node:fs";
export async function runExport(name, { ticks = 300, limit = 900_000, dir = OUT + "/" + (process.env.DIR ?? "export"), after, ctxOptions = {} } = {}) {
  const m = JSON.parse(fs.readFileSync(dir + "/game.json")); const guid = m.assets.find((a) => a.type === "Scene" && a.name === name).guid;
  const srv = await gameServer(dir, { startup: guid }); const b = await chromium.launch(LAUNCH); const ctx = await b.newContext({ viewport: { width: 1280, height: 720 }, ...ctxOptions }); await ctx.addInitScript(tap);
  const page = await ctx.newPage(); const rec = { scene: name, mode: process.env.MODE ?? "export" }; watch(page, rec); page.setDefaultTimeout(120_000); const t0 = Date.now(); await page.goto(srv.url);
  await settle(page, page.mainFrame(), rec, t0, ticks, limit, async () => page.evaluate(() => { const d = document.getElementById("player-root").dataset; return { ticks: +(d.ticks ?? 0), loading: d.sceneLoading, booted: d.booted, error: d.error, phase: d.sceneLoadPhase }; }));
  await page.screenshot({ path: `${OUT}/pic-${name}-${rec.mode}.png`, timeout: 180_000 }); if (after) await after({ page, rec, ctx, srv });
  rec.arrivals = srv.requests.filter((r) => /data-/.test(r.path)); rec.notFound = srv.requests.filter((r) => r.status === 404).map((r) => r.path); save(rec); await b.close().catch(() => {}); await srv.close(); return rec;
}
/** Waits until the scene reports ready, then until `ticks` have run after that. */
export async function settle(page, frame, rec, t0, ticks, limit, read) {
  let s, ready = null, at = 0, seenLoading = false; const phases = [];
  for (;;) {
    s = await Promise.race([read().catch((e) => ({ dead: String(e).slice(0, 200) })), sleep(120_000).then(() => ({ dead: "no answer in 120 s" }))]);
    if (s?.phase && phases.at(-1) !== s.phase) phases.push(s.phase); if (s?.loading === "true") seenLoading = true;
    if (ready === null && s?.ticks > 0 && s.loading !== "true" && (s.booted ?? "true") === "true") { ready = Date.now() - t0; at = s.ticks; say(rec.scene, rec.mode, "ready", ready, "ms at tick", at); }
    if (s?.error || s?.closed) { say("STOP", s); break; }
    if (ready !== null && s.ticks - at >= ticks) break; if (Date.now() - t0 > limit) { say("LIMIT", s); break; } await sleep(500);
  }
  if (process.env.EXACT && ready !== null && !s.error && !s.closed) { // Hold the game at one tick, the same in every mode.
    const T = +process.env.EXACT, run = (l) => frame.evaluate((x) => (globalThis.__hapticPlayerTest ?? globalThis.__hapticPlayTest).executeConsoleCommand(x), l);
    while ((s = await read()).ticks < T - 40) await sleep(200); rec.pause = await run("pause"); await sleep(1500); let n = (await read()).ticks, stuck = 0;
    while (n < T && stuck < 40) { await run("step"); let m = n; for (let i = 0; i < 60 && m === n; i++) { await sleep(100); m = (await read()).ticks; } if (m === n) stuck++; n = m; }
    await sleep(4000); s = await read(); say("held at", s.ticks);
  }
  Object.assign(rec, { readyMs: ready, readyTick: at, last: s, phases, wallMs: Date.now() - t0 });
  rec.log = []; for (const f of page.frames()) rec.log.push(...await f.evaluate(() => globalThis.__xp?.log ?? []).catch(() => []));
  rec.state = await frame.evaluate(() => { const h = globalThis.__hapticPlayerTest ?? globalThis.__hapticPlayTest; if (!h) return null; const r = h.rendering() ?? {}; return { visuals: h.visuals().length, visible: h.visuals().filter((v) => v.visible).length, tasks: h.renderTasks?.(), scal: h.scalability?.(), texts: h.text2dLayouts?.().length, stats: Object.fromEntries(Object.entries(r).filter(([, v]) => typeof v === "number")) }; }).catch((e) => String(e).slice(0, 200));
}
export function save(rec) { fs.writeFileSync(`${OUT}/rec-${rec.scene}-${rec.mode}.json`, JSON.stringify(rec, null, 1)); const sev = (l) => l.sev === "error" || l.sev === "warning"; say(rec.scene, rec.mode, "ready", rec.readyMs, "wall", rec.wallMs, "last", rec.last, "log", rec.log.length, "problems", [...new Set(rec.log.filter(sev).map((l) => l.sev + ": " + l.msg))].slice(0, 12), "console", [...new Set(rec.console)].slice(0, 12), "failed", rec.failed.slice(0, 8), "404", rec.notFound ?? []); }
if (process.argv[1].endsWith("exp.mjs")) { for (const n of process.argv[2].split(",")) await runExport(n, { ticks: +(process.argv[3] ?? 300) }); process.exit(0); }
