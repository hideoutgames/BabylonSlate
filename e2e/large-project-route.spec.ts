import { execFile } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { deflateSync, crc32 } from "node:zlib";
import { expect, test, type Browser, type CDPSession, type Page } from "@playwright/test";
import { seedEngineSettings, waitForThumbnails } from "./feature-test-project";
import { closeSettings, openAssetFromBrowser, openContentBrowser, selectContentBrowserAssetsFolder } from "./open-test-project";
import { clickPlayAndWaitForOverlay, waitForPlayLoaded, waitForPreviewBuildBoot } from "./play";
import { acceptUnsavedPlayPrompts } from "./unsaved-play";

/**
 * What a user waits for in a project of realistic size. Opt-in: HAPTIC_PERF_PROJECT=<absolute project folder>, through
 * playwright.perf.config.ts only. The folder is one `project-scale.bench.test.ts` generated and kept
 * (HAPTIC_SCALE_DIR); it is written into the browser's storage and opened from the Homepage.
 *
 * Each step reports its time from the click to its result, what the storage worker was asked for meanwhile (calls by
 * operation, the time any was running, the most at once) and the main thread's long tasks. Calls do not depend on the
 * machine; times compare only on one machine and build. Never asserts timings.
 *
 * Env: HAPTIC_RENDER_NATIVE_GPU=1 (keep the project's launch arguments: perf-gpu), HAPTIC_PERF_SCENE (the Scene opened
 *      and played, default assets/main.scene.hasset), HAPTIC_PERF_STEPS (comma list, default every step),
 *      HAPTIC_PERF_LABEL, HAPTIC_PERF_OUT (extra report path), HAPTIC_PERF_PROFILE=1 (with HAPTIC_PERF_OUT: a CPU
 *      profile of each step's main thread, `<HAPTIC_PERF_OUT>.<step>.cpuprofile`), HAPTIC_PERF_MEMORY=1 (each step's
 *      peak memory of the page's process, its workers included, and what held it; slows the page a little, so compare
 *      times only with other runs that have it).
 */
const FOLDER = process.env.HAPTIC_PERF_PROJECT;
const SCENE = process.env.HAPTIC_PERF_SCENE ?? "assets/main.scene.hasset";
const STEPS = process.env.HAPTIC_PERF_STEPS?.split(",").map((step) => step.trim());
const OUT = process.env.HAPTIC_PERF_OUT;
const PROFILE = process.env.HAPTIC_PERF_PROFILE === "1" && !!OUT;
const MEMORY = process.env.HAPTIC_PERF_MEMORY === "1";
const PROJECT_ID = "opfs:LargeProject";
/** The steps that need no open Scene: a run of these alone leaves its memory out of theirs. */
const WITHOUT_SCENE = new Set(["import-4k-folder", "import-textured-model", "open-encodes"]);
const LONG_MS = 300_000;

if (process.env.HAPTIC_RENDER_NATIVE_GPU !== "1")
  test.use({ launchOptions: { args: ["--enable-precise-memory-info"] } });

interface StorageCall { at: number; op: string; path: string; end: number | null }
type RouteHost = { __storageCalls: StorageCall[]; __openMarks: Record<string, number>; __longTasks: Array<[number, number]>; __programLinks: Array<[number, string, string]>; __hapticTest?: Record<string, (...args: unknown[]) => unknown> };

/** Page-level hooks installed before the editor boots: every request to the storage worker, and long tasks. */
async function installHooks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const host = globalThis as unknown as RouteHost;
    const calls: StorageCall[] = (host.__storageCalls = []);
    const tasks: Array<[number, number]> = (host.__longTasks = []);
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) tasks.push([entry.startTime, entry.duration]);
    }).observe({ type: "longtask", buffered: true });
    // When each stage of an open first showed: the project card, the editor's route, the card's fade.
    const marks: Record<string, number> = (host.__openMarks = {});
    const watch = () => {
      const note = (name: string, on: boolean) => { if (on) marks[name] ??= performance.now(); };
      new MutationObserver(() => {
        const card = document.querySelector(".haptic-loading:not(#haptic-intro)");
        note("card", card !== null);
        note("editorMounted", document.querySelector('[data-testid="editor-chrome-bar"]') !== null);
        note("fading", card?.getAttribute("data-leaving") === "true");
      }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-leaving"] });
    };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watch, { once: true });
    else watch();
    // Every program link, with its shader's name and what asked for it.
    const links: Array<[number, string, string]> = (host.__programLinks = []);
    const link = WebGL2RenderingContext.prototype.linkProgram;
    WebGL2RenderingContext.prototype.linkProgram = function (this: WebGL2RenderingContext, program: WebGLProgram) {
      const names = (this.getAttachedShaders(program) ?? []).map((shader) => /SHADER_NAME\s+(?:vertex|fragment):(\S+)/.exec(this.getShaderSource(shader) ?? "")?.[1] ?? "?");
      const stack = (new Error().stack ?? "").split("\n").slice(2, 40).map((line) => /at (?:async )?(?:new )?([^\s(]+)/.exec(line)?.[1] ?? "").filter((name) => name.length > 6 && !name.startsWith("http"));
      links.push([performance.now(), names.join("+"), stack.join("<")]);
      return link.call(this, program);
    };
    const pending = new WeakMap<Worker, Map<number, StorageCall>>();
    const post = Worker.prototype.postMessage as (this: Worker, ...args: unknown[]) => void;
    Worker.prototype.postMessage = function (this: Worker, ...args: unknown[]) {
      const message = args[0] as { id?: unknown; op?: unknown; args?: unknown[] } | null;
      if (message && typeof message.id === "number" && typeof message.op === "string" && Array.isArray(message.args)) {
        let open = pending.get(this);
        if (!open) {
          const own = new Map<number, StorageCall>();
          pending.set(this, open = own);
          this.addEventListener("message", (event) => {
            const call = own.get((event.data as { id?: number }).id ?? -1);
            if (!call) return;
            call.end = performance.now();
            own.delete((event.data as { id: number }).id);
          });
        }
        const call: StorageCall = { at: performance.now(), op: message.op, path: String(message.args[1] ?? ""), end: null };
        open.set(message.id, call);
        calls.push(call);
      }
      return post.apply(this, args);
    } as typeof Worker.prototype.postMessage;
  });
}

/** The project's files as one download: a list of names and sizes, then every file's bytes in that order. */
async function seedProject(page: Page, folder: string): Promise<{ files: number; megabytes: number }> {
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(folder, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"));
  const list = files.map((file) => [file, statSync(path.join(folder, file)).size] as const);
  const total = list.reduce((sum, [, size]) => sum + size, 0);
  // In parts: one response body has to fit in one message to the browser.
  const parts: Array<typeof list> = [[]];
  let held = 0;
  for (const entry of list) {
    if (held > 0 && held + entry[1] > 16 * 1024 ** 2) { parts.push([]); held = 0; }
    parts.at(-1)!.push(entry);
    held += entry[1];
  }
  await page.route("**/__large_project/*", (route) => {
    const part = parts[Number(route.request().url().split("/").at(-1))]!;
    return route.fulfill({ body: Buffer.concat(part.map(([file]) => readFileSync(path.join(folder, file)))), contentType: "application/octet-stream" });
  });
  await page.evaluate(async ({ id, parts }) => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(id)));
    const name = `project-v2-${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    const root = await (await navigator.storage.getDirectory()).getDirectoryHandle(name, { create: true });
    const folders = new Map<string, Promise<FileSystemDirectoryHandle>>([["", Promise.resolve(root)]]);
    const folderAt = (at: string): Promise<FileSystemDirectoryHandle> => {
      let handle = folders.get(at);
      if (!handle) {
        const slash = at.lastIndexOf("/");
        handle = folderAt(slash < 0 ? "" : at.slice(0, slash)).then((parent) => parent.getDirectoryHandle(at.slice(slash + 1), { create: true }));
        folders.set(at, handle);
      }
      return handle;
    };
    for (const [index, part] of parts.entries()) {
      const bytes = await (await fetch(`/__large_project/${index}`)).arrayBuffer();
      let offset = 0;
      const writes = part.map(([file, size]) => { const at = offset; offset += size; return { file, at, size }; });
      const next = async (): Promise<void> => {
        for (let write = writes.pop(); write; write = writes.pop()) {
          const slash = write.file.lastIndexOf("/");
          const handle = await (await folderAt(slash < 0 ? "" : write.file.slice(0, slash))).getFileHandle(write.file.slice(slash + 1), { create: true });
          const writer = await handle.createWritable();
          await writer.write(new Uint8Array(bytes, write.at, write.size));
          await writer.close();
        }
      };
      await Promise.all(Array.from({ length: 16 }, next));
    }
    localStorage.setItem("haptic:opfs-meta", JSON.stringify({ currentId: null, projects: [{ id, name: "LargeProject" }] }));
  }, { id: PROJECT_ID, parts });
  return { files: files.length, megabytes: Math.round(total / 1024 ** 2) };
}

interface MemoryDump { pid: number; at: number; megabytes: Record<string, number> }
interface StepMemory { from: number; to: number; peakMegabytes: number; startMegabytes: number; peakAt: number; heldMegabytes: Record<string, number> }

/** What Chromium's memory dumps name that an import can fill; what the process holds beyond them is WebAssembly memory and decoded images. */
const HELD = { arrayBuffers: "partition_alloc/partitions/array_buffer", scripts: "v8", malloc: "malloc", blinkBuffers: "partition_alloc/partitions/buffer" };

/**
 * Samples the resident memory of the browser's renderer processes ten times a second (a page's workers live in its
 * process), and takes Chromium's own memory dumps four times a second to say what filled it.
 */
async function watchMemory(browser: Browser) {
  const session = await browser.newBrowserCDPSession();
  const samples: Array<{ at: number; pid: number; megabytes: number }> = [];
  const dumps: MemoryDump[] = [];
  let origin = 0;
  session.on("Tracing.dataCollected", ({ value }) => {
    for (const event of value as unknown as Array<{ ph: string; pid: number; ts: number; args?: { dumps?: { allocators?: Record<string, { attrs?: { size?: { value: string } } }> } } }>) {
      const allocators = event.ph === "v" ? event.args?.dumps?.allocators : undefined;
      if (!allocators) continue;
      dumps.push({ pid: event.pid, at: event.ts / 1000, megabytes: Object.fromEntries(Object.entries(HELD).map(([name, key]) => [name, Math.round(Number.parseInt(allocators[key]?.attrs?.size?.value ?? "0", 16) / 1024 ** 2)])) });
    }
  });
  // The dumps' clock is monotonic; `mark` ties it to the samples'.
  const run = promisify(execFile);
  let watching = true;
  const sample = async () => {
    while (watching) {
      const { processInfo } = await session.send("SystemInfo.getProcessInfo");
      const pids = processInfo.filter(({ type }) => type === "renderer").map(({ id }) => id);
      for (let turn = 0; turn < 10 && watching; turn++) {
        const { stdout } = await run("ps", ["-o", "pid=,rss=", "-p", pids.join(",")]).catch(() => ({ stdout: "" }));
        const at = Date.now();
        for (const line of stdout.trim().split("\n").filter(Boolean)) {
          const [pid, kilobytes] = line.trim().split(/\s+/).map(Number);
          samples.push({ at, pid: pid!, megabytes: Math.round(kilobytes! / 1024) });
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }
  };
  const sampling = sample().catch(() => undefined);
  const startTrace = () => session.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: {
      recordMode: "recordAsMuchAsPossible", includedCategories: ["disabled-by-default-memory-infra"], excludedCategories: ["*"],
      // Typed as text by the protocol, which passes the object on.
      memoryDumpConfig: { triggers: [{ mode: "light", periodic_interval_ms: 250 }] } as unknown as Record<string, string>,
    },
  });
  return {
    /** Starts a step's dumps. */
    start: async () => { dumps.length = 0; await startTrace(); origin = Date.now(); },
    /** Ends them: the step's peak, and what the page's process held in the dump nearest it. */
    stop: async (): Promise<StepMemory> => {
      const to = Date.now();
      const complete = new Promise<void>((resolve) => session.once("Tracing.tracingComplete", () => resolve()));
      await session.send("Tracing.end");
      await complete;
      const during = samples.filter(({ at }) => at >= origin && at <= to);
      const peak = during.reduce((most, next) => (next.megabytes > most.megabytes ? next : most), { at: origin, pid: 0, megabytes: 0 });
      const first = Math.min(...dumps.map(({ at }) => at));
      const nearest = dumps.filter(({ pid }) => pid === peak.pid).reduce<MemoryDump | null>((best, next) =>
        !best || Math.abs(next.at - first + origin - peak.at) < Math.abs(best.at - first + origin - peak.at) ? next : best, null);
      return { from: origin, to, startMegabytes: during.find(({ pid }) => pid === peak.pid)?.megabytes ?? 0, peakMegabytes: peak.megabytes, peakAt: peak.at - origin, heldMegabytes: nearest?.megabytes ?? {} };
    },
    end: async () => { watching = false; await sampling; },
  };
}

/** Numeric test data, no picture: RGB values that a texture encoder cannot collapse, in a real PNG. */
function noisePng(size: number, seed: number): Buffer {
  const rows = Buffer.alloc((size * 3 + 1) * size);
  let state = seed;
  for (let index = 0; index < rows.length; index++) {
    if (index % (size * 3 + 1) === 0) continue;
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    rows[index] = ((index >> 10) & 0xe0) | (state >>> 28);
  }
  const chunk = (type: string, body: Buffer) => {
    const named = Buffer.concat([Buffer.from(type, "latin1"), body]);
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0);
    named.copy(out, 4);
    out.writeUInt32BE(crc32(named), body.length + 8);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(rows, { level: 1 })), chunk("IEND", Buffer.alloc(0))]);
}

/** One mesh of `side` x `side` quads (two triangles each) as a GLB: positions, normals, UVs, indices and a Material for each embedded image. */
function gridGlb(side: number, images: readonly Buffer[] = []): Buffer {
  const across = side + 1;
  const vertices = across * across;
  const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3), uvs = new Float32Array(vertices * 2);
  const indices = new Uint32Array(side * side * 6);
  for (let index = 0; index < vertices; index++) {
    const x = index % across, z = Math.floor(index / across);
    positions.set([x / 10, Math.sin(x / 9) * Math.cos(z / 7), z / 10], index * 3);
    normals.set([0, 1, 0], index * 3);
    uvs.set([x / side, z / side], index * 2);
  }
  for (let quad = 0; quad < side * side; quad++) {
    const corner = Math.floor(quad / side) * across + (quad % side);
    indices.set([corner, corner + across, corner + 1, corner + 1, corner + across, corner + across + 1], quad * 6);
  }
  const views = [
    ...[positions, normals, uvs, indices].map((view) => Buffer.from(view.buffer)),
    ...images.map((image) => Buffer.concat([image, Buffer.alloc((4 - (image.length % 4)) % 4)])),
  ];
  let offset = 0;
  const bufferViews = views.map((view, index) => {
    const at = offset;
    offset += view.length;
    if (index > 3) return { buffer: 0, byteOffset: at, byteLength: images[index - 4]!.length };
    return { buffer: 0, byteOffset: at, byteLength: view.length, target: index === 3 ? 34963 : 34962 };
  });
  const json = Buffer.from(JSON.stringify({
    asset: { version: "2.0" }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0, name: "Grid" }],
    meshes: [{ name: "Grid", primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, ...(images.length > 0 ? { material: 0 } : {}) }] }],
    ...(images.length > 0 ? {
      images: images.map((_, index) => ({ bufferView: index + 4, mimeType: "image/png", name: `Image${index}` })),
      textures: images.map((_, index) => ({ source: index })),
      materials: images.map((_, index) => ({ name: `Surface${index}`, pbrMetallicRoughness: { baseColorTexture: { index } } })),
    } : {}),
    accessors: [
      { bufferView: 0, componentType: 5126, count: vertices, type: "VEC3", min: [0, -1, 0], max: [side / 10, 1, side / 10] },
      { bufferView: 1, componentType: 5126, count: vertices, type: "VEC3" }, { bufferView: 2, componentType: 5126, count: vertices, type: "VEC2" },
      { bufferView: 3, componentType: 5125, count: indices.length, type: "SCALAR" },
    ],
    bufferViews, buffers: [{ byteLength: offset }],
  }));
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)]);
  const chunkHeader = (length: number, type: number) => { const out = Buffer.alloc(8); out.writeUInt32LE(length, 0); out.writeUInt32LE(type, 4); return out; };
  const file = Buffer.alloc(12);
  file.write("glTF", 0, "latin1");
  file.writeUInt32LE(2, 4);
  file.writeUInt32LE(28 + padded.length + offset, 8);
  return Buffer.concat([file, chunkHeader(padded.length, 0x4e4f534a), padded, chunkHeader(offset, 0x004e4942), ...views]);
}

test.skip(!FOLDER, "Large project route; set HAPTIC_PERF_PROJECT to a generated project's folder to run it.");

test("large project route", async ({ page }, testInfo) => {
  test.setTimeout(60 * 60_000);
  // A control that never comes fails the step, not the hour.
  page.setDefaultTimeout(60_000);
  const pageErrors: string[] = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await installHooks(page);
  await seedEngineSettings(page, (settings) => {
    settings.viewportIdleHalfRate = false;
    // Its own Code runs in Preview Build, as in a project made here.
    settings.trustedProjects = [JSON.stringify([PROJECT_ID, (JSON.parse(readFileSync(path.join(FOLDER!, "project.json"), "utf8")) as { guid: string }).guid])];
    settings.recents = [{ id: PROJECT_ID, name: "LargeProject", tier: "opfs", lastOpenedAt: "2026-01-01T00:00:00.000Z" }];
  });
  const size = await seedProject(page, FOLDER!);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  const memory = MEMORY ? await watchMemory(page.context().browser()!) : null;

  const steps: Record<string, unknown> = {};
  const write = () => {
    const body = JSON.stringify({
      qualification: "Times compare only on the same machine and build; storage calls are hardware-independent. No timing assertion.",
      label: process.env.HAPTIC_PERF_LABEL ?? null, folder: path.basename(FOLDER!), size, scene: SCENE, steps, pageErrors,
    }, null, 1);
    writeFileSync(testInfo.outputPath("large-project.json"), body);
    if (OUT) { mkdirSync(path.dirname(OUT), { recursive: true }); writeFileSync(OUT, body); }
    return body;
  };
  /** Runs one step and reports it; `since` 0 counts from the page's navigation. */
  const step = async (name: string, run: () => Promise<Record<string, unknown> | void>, fromNavigation = false): Promise<void> => {
    if (PROFILE) await cdp.send("Profiler.start");
    await memory?.start();
    const since = fromNavigation ? 0 : await page.evaluate(() => performance.now());
    const extra = await run();
    const measured = await page.evaluate((from) => {
      const host = globalThis as unknown as RouteHost;
      const now = performance.now();
      const calls = host.__storageCalls.filter((call) => call.at >= from);
      const byOp: Record<string, number> = {};
      for (const { op } of calls) byOp[op] = (byOp[op] ?? 0) + 1;
      const edges = calls.flatMap(({ at, end }) => [[at, 1], [end ?? now, -1]] as Array<[number, number]>).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
      let running = 0, most = 0, busy = 0, last = from;
      for (const [at, change] of edges) {
        if (running > 0) busy += at - last;
        last = at;
        running += change;
        most = Math.max(most, running);
      }
      const tasks = host.__longTasks.filter(([start]) => start >= from);
      return {
        ms: Math.round(now - from),
        storage: { calls: calls.length, busyMs: Math.round(busy), most, byOp },
        longTasks: { count: tasks.length, totalMs: Math.round(tasks.reduce((sum, [, ms]) => sum + ms, 0)), longestMs: Math.round(Math.max(0, ...tasks.map(([, ms]) => ms))) },
      };
    }, since);
    if (PROFILE) writeFileSync(`${OUT}.${name}.cpuprofile`, JSON.stringify((await cdp.send("Profiler.stop")).profile));
    steps[name] = { ...measured, ...(memory ? { memory: await memory.stop() } : {}), ...extra };
    console.log(`[large-project] ${name} ${JSON.stringify(steps[name])}`);
    write();
  };
  const wanted = (name: string) => !STEPS || STEPS.includes(name);
  const settle = async () => {
    await waitForThumbnails(page, LONG_MS);
    await page.waitForTimeout(1_000);
  };
  const interactive = () => page.waitForFunction(
    () => document.querySelector('[data-testid="editor-chrome-bar"]') !== null && document.querySelector(".haptic-loading") === null,
    undefined, { timeout: LONG_MS });
  /** Opens the project; its stages, and the scripts it loaded, in ms from the click. */
  const open = async () => {
    const from = await page.evaluate(() => performance.now());
    await page.getByTestId("open-listed-project-LargeProject").click();
    await interactive();
    return page.evaluate((since) => {
      const at = (ms: number) => Math.round(ms - since);
      const scripts = (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter((entry) => entry.startTime >= since && /\.(?:js|css)$/.test(new URL(entry.name).pathname));
      return {
        stages: Object.fromEntries(Object.entries((globalThis as unknown as RouteHost).__openMarks).map(([name, ms]) => [name, at(ms)])),
        code: { files: scripts.length, kilobytes: Math.round(scripts.reduce((sum, { decodedBodySize }) => sum + decodedBodySize, 0) / 1024), firstMs: at(Math.min(...scripts.map(({ startTime }) => startTime))), lastMs: at(Math.max(...scripts.map(({ responseEnd }) => responseEnd))) },
        lastStorageMs: at(Math.max(...(globalThis as unknown as RouteHost).__storageCalls.map(({ end }) => end ?? 0))),
      };
    }, from);
  };

  /** The Homepage lists the project, then its boot intro ends, which holds clicks for at least 2.6 s from the start. */
  const homepage = async () => {
    await page.waitForFunction(() => window.crossOriginIsolated, undefined, { timeout: 15_000 });
    await page.waitForFunction(() => document.querySelector('[data-testid="open-listed-project-LargeProject"]') !== null, undefined, { timeout: 60_000 });
    const listedMs = await page.evaluate(() => Math.round(performance.now()));
    await page.waitForFunction(() => document.querySelector(".haptic-loading") === null, undefined, { timeout: 60_000 });
    return { listedMs };
  };
  await step("homepage", async () => {
    await page.goto("/?test=1");
    return homepage();
  }, true);
  await acceptUnsavedPlayPrompts(page);
  await step("open", open);
  // What goes on behind the editor once it takes input: thumbnails, scans.
  await step("after-open", () => settle());
  if (wanted("rescan")) await step("rescan", () => page.evaluate(() => (globalThis as unknown as RouteHost).__hapticTest!.runForegroundRescan!() as Promise<void>));
  if (wanted("search")) {
    await step("search", async () => {
      await page.getByTestId("global-search").click();
      await expect(page.getByTestId("global-search-dialog")).toBeVisible();
      await page.waitForFunction(() => document.querySelector('[data-testid="global-search-pending"]') === null, undefined, { timeout: LONG_MS });
    });
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("global-search-dialog")).toHaveCount(0);
  }
  if (!STEPS?.every((name) => WITHOUT_SCENE.has(name))) await step("open-scene", async () => {
    await openAssetFromBrowser(page, SCENE);
    await page.waitForFunction(() => {
      const panel = document.querySelector('[data-testid="viewport-panel"]');
      return panel?.getAttribute("data-scene-ready") === "true" && panel.getAttribute("aria-busy") === "false";
    }, undefined, { timeout: LONG_MS });
    return { timings: await page.evaluate(() => (globalThis as unknown as { __hapticEditorLoadTimings?: unknown }).__hapticEditorLoadTimings ?? null) };
  });
  await settle();
  if (wanted("save")) {
    expect(await page.evaluate(() => (globalThis as unknown as RouteHost).__hapticTest!.nudgeActiveSceneActor!())).toBe(true);
    await expect(page.getByTestId("save-all-project")).toBeEnabled();
    await step("save", async () => {
      await page.getByTestId("save-all-project").click();
      await page.waitForFunction(() => ((globalThis as unknown as RouteHost).__hapticTest!.dirtyDocuments!() as unknown[]).length === 0 &&
        document.querySelector('[data-testid="save-all-project"]')?.getAttribute("aria-busy") === "false", undefined, { timeout: LONG_MS });
    });
  }
  for (const name of ["play", "play-again"]) {
    if (!wanted(name)) continue;
    await settle();
    await step(name, async () => {
      await clickPlayAndWaitForOverlay(page);
      await waitForPlayLoaded(page, LONG_MS);
      return { bootTimings: await page.evaluate(() => (globalThis as unknown as { __hapticPlayTest?: { bootTimings?: () => unknown } }).__hapticPlayTest?.bootTimings?.() ?? null) };
    });
    // A program linked now holds up a frame of the running game: nothing warmed it while the Scene loaded.
    const loadedAt = await page.evaluate(() => performance.now());
    await page.waitForTimeout(5_000);
    const late = await page.evaluate((from) => (globalThis as unknown as RouteHost).__programLinks.filter(([at]) => at >= from).map(([at, shader, stack]) => ({ afterMs: Math.round(at - from), shader, stack })), loadedAt);
    Object.assign(steps[name] as object, { programsLinkedInPlay: late });
    await step(`${name}-stop`, async () => {
      await page.getByTestId("play-overlay-close").click();
      await expect(page.getByTestId("play-overlay")).toHaveCount(0, { timeout: 60_000 });
    });
  }
  if (wanted("preview-build")) {
    await settle();
    await page.getByTestId("debug-menu").click();
    await page.getByTestId("preview-build-toggle").click();
    await page.keyboard.press("Escape");
    await step("preview-build", async () => {
      await page.getByTestId("play-preview").click();
      await waitForPreviewBuildBoot(page);
    });
    await page.getByTestId("preview-build-close").click();
    await expect(page.getByTestId("preview-build-overlay")).toHaveCount(0, { timeout: 60_000 });
  }
  /** Imports files into the Content folder: until the assets are there, then until their textures are encoded. */
  const imports = async (name: string, files: Array<{ name: string; mimeType: string; buffer: Buffer }>, encodes = true) => {
    if (encodes && !wanted(name)) return;
    await openContentBrowser(page);
    await selectContentBrowserAssetsFolder(page);
    const folder = path.join(testInfo.outputPath(name));
    mkdirSync(folder, { recursive: true });
    const paths = files.map((file) => { const at = path.join(folder, file.name); writeFileSync(at, file.buffer); return at; });
    const assets = files.map((file) => `assets/${file.name.replace(/\.[a-z]+$/, "")}`);
    await step(name, async () => {
      await page.getByTestId("content-browser-import-input").setInputFiles(paths);
      await page.waitForFunction((expected) => {
        const test = (globalThis as unknown as RouteHost).__hapticTest!;
        return expected.every((asset) => [".hasset", ".model.hasset", ".texture.hasset"].some((suffix) => test.guidForPath!(`${asset}${suffix}`) !== null)) &&
          document.querySelector('[data-testid="importing-overlay"]') === null;
      }, assets, { timeout: LONG_MS });
    });
    if (encodes) await step(`${name}-encodes`, async () => {
      await page.waitForFunction(() => ((globalThis as unknown as RouteHost).__hapticTest!.pendingTextureEncodes!() as string[]).length === 0, undefined, { timeout: LONG_MS });
    });
  };
  await imports("import-textures", [
    ...Array.from({ length: 16 }, (_, index) => ({ name: `Noise2K${index}.png`, mimeType: "image/png", buffer: noisePng(2048, index + 1) })),
    ...Array.from({ length: 2 }, (_, index) => ({ name: `Noise4K${index}.png`, mimeType: "image/png", buffer: noisePng(4096, index + 101) })),
  ]);
  // Asked for by name: what a folder of 4K textures and a large model that carries its own hold in memory.
  const asked = (name: string) => STEPS?.includes(name) === true;
  const noise4K = (count: number, name: string, seed: number) => Array.from({ length: count }, (_, index) => ({ name: `${name}${index}.png`, mimeType: "image/png", buffer: noisePng(4096, index + seed) }));
  if (asked("import-4k-folder")) await imports("import-4k-folder", noise4K(24, "Folder4K", 201));
  if (asked("import-textured-model")) await imports("import-textured-model", [{ name: "TexturedModel.glb", mimeType: "model/gltf-binary", buffer: gridGlb(707, noise4K(4, "Embedded", 301).map(({ buffer }) => buffer)) }]);
  // A project opened with textures still to encode, all asked for at once: the reload leaves these pending.
  if (asked("open-encodes")) {
    await imports("pending-textures", noise4K(12, "Pending4K", 401), false);
    await page.reload();
    await homepage();
    await step("open-encodes", async () => {
      const stages = await open();
      await page.getByTestId("settings-menu").click();
      await page.getByTestId("project-settings").click();
      await page.getByTestId("settings-modal-category-textures").click();
      await page.getByTestId("retry-texture-encoding").click();
      await closeSettings(page);
      await page.waitForFunction(() => ((globalThis as unknown as RouteHost).__hapticTest!.pendingTextureEncodes!() as string[]).length === 0, undefined, { timeout: LONG_MS });
      return stages;
    });
  }
  await imports("import-model", [{ name: "GridModel.glb", mimeType: "model/gltf-binary", buffer: gridGlb(700) }]);
  const tile = async (assetPath: string) => {
    await openContentBrowser(page);
    await page.getByTestId("content-browser-search").fill("");
    await selectContentBrowserAssetsFolder(page);
    const segments = assetPath.split("/");
    for (let index = 1; index < segments.length - 1; index += 1)
      await page.getByTestId(`content-folder-${segments.slice(0, index + 1).join("/")}`).dblclick();
    await page.getByTestId("content-browser-search").fill(segments.at(-1)!.split(".")[0]!);
    return page.locator(`[data-asset-path="${assetPath}"]`);
  };
  if (wanted("rename")) {
    await (await tile("assets/FeatureTest/Scripting/FT_ScriptSpinner.class.hasset")).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename" }).click();
    const field = page.locator('[data-testid^="content-item-rename-"]');
    await field.fill("FT_ScriptRenamed");
    await step("rename", async () => {
      await field.press("Enter");
      await page.waitForFunction(() => (globalThis as unknown as RouteHost).__hapticTest!.guidForPath!("assets/FeatureTest/Scripting/FT_ScriptRenamed.class.hasset") !== null &&
        document.querySelector('[role="dialog"]') === null, undefined, { timeout: LONG_MS });
    });
  }
  if (wanted("delete")) {
    await (await tile("assets/FeatureTest/Scripting/FT_ScriptEaseSquare.class.hasset")).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await step("delete", async () => {
      await page.getByTestId("content-browser-delete-confirm").click();
      // A Class something still names asks what replaces it: None, as offered.
      const references = page.getByTestId("content-browser-delete-references-confirm");
      const gone = page.waitForFunction(() => (globalThis as unknown as RouteHost).__hapticTest!.guidForPath!("assets/FeatureTest/Scripting/FT_ScriptEaseSquare.class.hasset") === null, undefined, { timeout: LONG_MS });
      if (await Promise.race([references.waitFor().then(() => true, () => false), gone.then(() => false)])) await references.click();
      await page.waitForFunction(() => (globalThis as unknown as RouteHost).__hapticTest!.guidForPath!("assets/FeatureTest/Scripting/FT_ScriptEaseSquare.class.hasset") === null &&
        document.querySelector('[role="dialog"], [role="alertdialog"]') === null, undefined, { timeout: LONG_MS });
    });
  }
  if (wanted("reopen")) {
    await page.reload();
    await homepage();
    await step("reopen", open);
  }
  await memory?.end();
  await testInfo.attach("large-project", { body: write(), contentType: "application/json" });
  expect(pageErrors).toEqual([]);
});
