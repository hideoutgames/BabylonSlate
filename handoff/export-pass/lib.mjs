// Harness for the exported game / Preview Build / Play comparison. Env: TREE (repo root), ART (built editor dist dir), OUT (output dir).
import { createRequire } from "node:module";
import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { fileURLToPath, pathToFileURL } from "node:url"; import http from "node:http";
export const TREE = process.env.TREE ?? fileURLToPath(new URL("../../", import.meta.url)), ART = process.env.ART, OUT = process.env.OUT ?? path.join(os.tmpdir(), "haptic-export-pass", "out");
/** HAPTIC_RENDER_NATIVE_GPU=1 draws on the machine's GPU, with the arguments of the perf-gpu project; otherwise software GL. */
export const LAUNCH = process.env.HAPTIC_RENDER_NATIVE_GPU === "1" ? { channel: "chromium", args: [`--use-angle=${{ darwin: "metal", win32: "d3d11" }[process.platform] ?? "gl"}`, "--ignore-gpu-blocklist", "--enable-gpu-rasterization"] } : { args: ["--use-angle=swiftshader"] };
const require = createRequire(path.join(TREE, "package.json"));
export const { chromium, devices } = require("@playwright/test");
fs.mkdirSync(OUT, { recursive: true });
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const T0 = Date.now(); export const say = (...a) => console.log(((Date.now() - T0) / 1000).toFixed(1).padStart(7), ...a.map((x) => typeof x === "string" ? x : JSON.stringify(x)));
export async function editorServer() {
  const { startBrowserServer } = await import(pathToFileURL(TREE + "/scripts/browser-server.mjs").href);
  // A fixed port keeps the origin, and with it the saved project, between runs.
  const port = Number(process.env.PORT ?? 7801);
  const s = await startBrowserServer(ART, { key: "xp" });
  const target = new URL(s.url);
  const proxy = http.createServer((q, r) => { if (process.env.HOLD && q.url.includes(process.env.HOLD)) { say("held", q.url.slice(0, 120)); return; } const p = http.request({ host: target.hostname, port: target.port, path: q.url, method: q.method, headers: q.headers }, (a) => { r.writeHead(a.statusCode, a.headers); a.pipe(r); }); p.on("error", () => r.destroy()); q.pipe(p); });
  await new Promise((d) => proxy.listen(port, "127.0.0.1", d));
  return { url: `http://127.0.0.1:${port}`, close: async () => { proxy.close(); proxy.closeAllConnections(); await s.close(); } };
}
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".json": "application/json", ".wasm": "application/wasm", ".css": "text/css; charset=utf-8" };
/** The packaged folder as the specs' static server serves it; `startup` replaces the start Scene in game.json, `patch` edits it. */
export async function gameServer(dir, { startup, port = 0, patch, headers = true } = {}) {
  const requests = [];
  const delays = Object.fromEntries((process.env.DELAY ?? "").split(",").filter(Boolean).map((x) => x.split(":")));
  const server = http.createServer(async (q, r) => { const wait = Object.entries(delays).find(([k]) => q.url.includes(k)); if (wait) await sleep(+wait[1]);
    const rel = decodeURIComponent((q.url ?? "/").split("?")[0].replace(/^\//, "")) || "index.html";
    const file = path.join(dir, rel); const ok = file.startsWith(dir) && fs.existsSync(file) && fs.statSync(file).isFile();
    let body = ok ? fs.readFileSync(file) : null;
    if (body && rel === "game.json" && (startup || patch)) { const m = JSON.parse(body); if (startup) m.startupSceneGuid = startup; patch?.(m); body = Buffer.from(JSON.stringify(m)); }
    requests.push({ path: rel, status: body ? 200 : 404, at: Math.round(performance.now()) });
    if (headers) { r.setHeader("Cross-Origin-Opener-Policy", "same-origin"); r.setHeader("Cross-Origin-Embedder-Policy", "require-corp"); }
    if (!body) { r.writeHead(404); return r.end("not found"); }
    const type = MIME[path.extname(rel).toLowerCase()] ?? "application/octet-stream";
    const range = /^bytes=(\d+)-(\d+)$/.exec(q.headers.range ?? "");
    if (range) { const a = +range[1], b = Math.min(+range[2], body.length - 1); r.writeHead(206, { "Content-Type": type, "Content-Range": `bytes ${a}-${b}/${body.length}` }); return r.end(body.subarray(a, b + 1)); }
    r.writeHead(200, { "Content-Type": type, "Content-Length": body.length }); r.end(body);
  });
  await new Promise((d) => server.listen(port, "127.0.0.1", d));
  return { url: `http://127.0.0.1:${server.address().port}/`, requests, close: () => new Promise((d) => { server.close(d); server.closeAllConnections(); }) };
}
/** Collects, in every frame, the log, print and diagnostic commands a game worker sends its page. */
export function tap() {
  const seen = (globalThis.__xp ??= { log: [], types: {}, scene: null });
  const visit = (v, d) => {
    if (!v || typeof v !== "object" || d > 5 || ArrayBuffer.isView(v) || v instanceof ArrayBuffer) return;
    if (Array.isArray(v)) { if (v.length < 5000) for (const x of v) visit(x, d + 1); return; }
    if (typeof v.type === "string") {
      seen.types[v.type] = (seen.types[v.type] ?? 0) + 1;
      if (v.type === "log" || v.type === "print" || v.type === "diagnostic" || v.type === "sessionEnded") { if (seen.log.length < 6000) seen.log.push({ t: Math.round(performance.now()), type: v.type, sev: v.severity, cat: v.category, msg: String(v.message ?? v.text ?? JSON.stringify(v.diagnostic ?? v)).slice(0, 600) }); return; }
    }
    if (/error|fail/i.test(v.type ?? "") && seen.log.length < 6000) seen.log.push({ type: "errorish " + v.type, sev: "error", msg: JSON.stringify(v).slice(0, 900) });
    if (v.payload) visit(v.payload, d + 1); if (v.commands) visit(v.commands, d + 1); if (v.messages) visit(v.messages, d + 1); if (v.diagnostics) for (const x of v.diagnostics) seen.log.push({ type: "diagnostic", sev: x.severity, msg: String(x.message).slice(0, 600) });
  };
  const Real = globalThis.Worker; if (!Real || Real.__xp) return;
  globalThis.Worker = class extends Real { constructor(...a) { super(...a); super.addEventListener("message", (e) => { try { visit(e.data, 0); } catch { /* */ } }); } };
  globalThis.Worker.__xp = true;
}
export function watch(page, rec) {
  rec.console = []; rec.failed = [];
  page.on("console", (m) => { if (["error", "warning"].includes(m.type())) rec.console.push(`${m.type()}: ${m.text().slice(0, 500)}`); });
  page.on("pageerror", (e) => rec.console.push("PAGEERROR: " + String(e.stack ?? e).slice(0, 700)));
  page.on("requestfailed", (r) => rec.failed.push(`${r.url().slice(0, 160)} ${r.failure()?.errorText}`));
  page.on("response", (r) => { if (r.status() >= 400) rec.failed.push(`${r.status()} ${r.url().slice(0, 160)}`); });
}
export async function editorContext({ ipad = false, prof = OUT + "/prof" } = {}) {
  const ctx = await chromium.launchPersistentContext(prof, { viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, acceptDownloads: true, ...LAUNCH, ...(ipad ? { ...devices["iPad Pro 11 landscape"], hasTouch: true, defaultBrowserType: undefined } : {}) });
  await ctx.addInitScript(tap); return ctx;
}
export const interactive = async (page, timeout = 300_000) => { await page.getByTestId("editor-chrome-bar").waitFor({ timeout }); await page.waitForFunction(() => !document.querySelector(".haptic-loading"), null, { timeout }); await sleep(1500); };
export async function openProject(page, url, name = "FeatureTest") {
  await page.goto(url + "/?test=1"); const row = page.getByTestId(`open-listed-project-${name}`); await row.waitFor({ timeout: 60_000 });
  await page.waitForFunction(() => !document.querySelector(".haptic-loading"), null, { timeout: 60_000 }); await row.click(); await interactive(page);
}
