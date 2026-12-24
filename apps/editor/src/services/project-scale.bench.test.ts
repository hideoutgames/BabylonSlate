import { cp, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { writeFileSync } from "node:fs";
import { Session, type Profiler } from "node:inspector/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultExportPreset, documentKindForAssetType, isStorageNotFound, PROJECT_FILE, SourceRevisionChangedError, type AssetDocumentKind, type ProjectDocument } from "@haptic/core";
import { readProjectTree } from "@haptic/assets";
import { engineContentStorage } from "@haptic/assets/test-support/engine-content-node";
import { createNodePngEncodeFn } from "@haptic/assets/test-support/node-basis-encode";
import { ElectronStorageAdapter, MemoryStorageAdapter, type ElectronProjectBridge } from "@haptic/vfs";
import { NodeStorageAdapter } from "@haptic/vfs/node";
import { largeProjectCopies } from "../testing/large-project";
import { ProjectService } from "./project-service";

/*
 * Opt-in: what opening, rescanning, searching, saving, renaming in and exporting a project cost as it grows, over a
 * real folder and the desktop host's storage path (the renderer's adapter over a bridge to the main process's one),
 * without a window.
 *
 *   HAPTIC_SCALE_BENCH=1 pnpm test apps/editor/src/services/project-scale.bench.test.ts
 *
 * Env: HAPTIC_SCALE_COPIES (comma list of the copies of the Feature Test's assets each project holds, default 0,10),
 *      HAPTIC_SCALE_IPC_MS (milliseconds every bridge call waits before main serves it, default 0: what Electron's own
 *      transport costs is not measured here), HAPTIC_SCALE_SAVES (documents saved in the save step, default 20),
 *      HAPTIC_SCALE_OUT (absolute path of a JSON report), HAPTIC_SCALE_PROFILE=1 (with the report: a CPU profile of each
 *      step beside it), HAPTIC_SCALE_DIR (absolute folder that keeps each generated project as `copies-<n>`, for the
 *      browser route; default a temporary folder, removed at the end).
 *
 * Every step reports its time and its storage calls. Calls are the figure to compare: they do not depend on the
 * machine. It never asserts a time.
 */
const ENABLED = process.env.HAPTIC_SCALE_BENCH === "1";
const COPIES = (process.env.HAPTIC_SCALE_COPIES ?? "0,10").split(",").map(Number);
const IPC_MS = Number(process.env.HAPTIC_SCALE_IPC_MS ?? 0);
const SAVES = Number(process.env.HAPTIC_SCALE_SAVES ?? 20);
const OUT = process.env.HAPTIC_SCALE_OUT;
const PROFILE = process.env.HAPTIC_SCALE_PROFILE === "1" && !!OUT;
const KEEP = process.env.HAPTIC_SCALE_DIR;

const round = (value: number) => Math.round(value * 10) / 10;

interface Calls { calls: Record<string, number>; total: number; megabytes: number; most: number }

/** The desktop bridge in one process: every call is counted, crosses a task and copies its bytes, as Electron's does. */
function countingBridge(main: NodeStorageAdapter) {
  let calls: Record<string, number> = {};
  let bytes = 0;
  let running = 0;
  let most = 0;
  const hop = () => new Promise<void>((resolve) => { if (IPC_MS > 0) setTimeout(resolve, IPC_MS); else setImmediate(resolve); });
  const counted = (name: string, work: (...args: never[]) => Promise<unknown>) => async (...args: never[]) => {
    calls[name] = (calls[name] ?? 0) + 1;
    most = Math.max(most, ++running);
    try {
      await hop();
      const result = structuredClone(await work(...args));
      const size = result instanceof ArrayBuffer ? result.byteLength : (result as { bytes?: ArrayBuffer } | undefined)?.bytes?.byteLength ?? 0;
      bytes += size;
      return result;
    } finally {
      running -= 1;
    }
  };
  const exact = (data: Uint8Array) => data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  const operations: Record<string, (...args: never[]) => Promise<unknown>> = {
    openKnownFolder: (handle: { id: string; name: string }) => main.openAbsoluteFolder(handle.id, handle.name),
    releaseFolder: () => main.releaseFolder(),
    readBinary: async (path: string) => exact(await main.readBinary(path)),
    readBinaryRange: async (path: string, offset: number, length: number, revision?: string) => {
      try {
        const result = await main.readBinaryRange(path, offset, length, revision);
        return { ...result, bytes: exact(result.bytes) };
      } catch (error) {
        return { bytes: new ArrayBuffer(0), totalSize: 0, revision: "", error: String((error as Error).message),
          ...(error instanceof SourceRevisionChangedError || isStorageNotFound(error) ? { errorCode: error.code } : {}) };
      }
    },
    writeBinary: (path: string, data: ArrayBuffer, expectedRevision: string | null | undefined) =>
      main.writeBinary(path, new Uint8Array(data), expectedRevision === undefined ? {} : { expectedRevision }),
    exists: (path: string) => main.exists(path),
    readdir: (path: string) => main.readdir(path),
    listStagedWrites: (path: string) => main.listStagedWrites(path),
    mkdir: (path: string, recursive?: boolean) => main.mkdir(path, recursive),
    remove: (path: string) => main.remove(path),
    stat: (path: string) => main.stat(path),
  };
  return {
    bridge: Object.fromEntries(Object.entries(operations).map(([name, work]) => [name, counted(name, work)])) as unknown as ElectronProjectBridge,
    take: (): Calls => {
      const taken = { calls, total: Object.values(calls).reduce((sum, count) => sum + count, 0), megabytes: round(bytes / 1024 ** 2), most };
      calls = {};
      bytes = 0;
      most = running;
      return taken;
    },
  };
}

describe.skipIf(!ENABLED)("project cost by size", () => {
  const starter = new MemoryStorageAdapter("documents");
  let engine: Awaited<ReturnType<typeof engineContentStorage>>;
  let folder: string;

  beforeAll(async () => {
    engine = await engineContentStorage();
    // Really encoded, so the browser route can open and play what is generated here.
    const project = new ProjectService(starter, { encode: createNodePngEncodeFn() });
    project.setEnginePluginStorage(engine);
    await project.createEmptyProject("FeatureTest", { kind: "feature-test" });
    await project.textureEncodesIdle();
    project.dispose();
    folder = KEEP ?? await mkdtemp(join(tmpdir(), "haptic-scale-"));
  }, 600_000);

  afterAll(async () => {
    if (!KEEP) await rm(folder, { recursive: true, force: true });
  });

  /** The generated project on disk, made once per size; a copy of it is opened, so a kept one stays as generated. */
  async function generate(copies: number): Promise<string> {
    const root = join(folder, `copies-${copies}`);
    if ((await readdir(root).catch((): string[] => [])).includes("project.json")) return root;
    const write = async (path: string, bytes: Uint8Array) => {
      await mkdir(dirname(join(root, path)), { recursive: true });
      await writeFile(join(root, path), bytes);
    };
    for await (const file of largeProjectCopies(starter, copies)) await write(file.path, file.bytes);
    for (const file of await readProjectTree(starter)) await write(file.path, file.data);
    // Every copy's Scenes ship, so the export's file budget grows with them.
    const manifest = JSON.parse(await starter.readText(PROJECT_FILE)) as ProjectDocument;
    const presets = manifest.settings.exportPresets.length > 0 ? manifest.settings.exportPresets : [defaultExportPreset()];
    manifest.settings.exportPresets = presets.map((preset) => ({ ...preset, fileCountWarn: 100_000, fileCountFail: 100_000 }));
    await write(PROJECT_FILE, new TextEncoder().encode(JSON.stringify(manifest, null, 2)));
    return root;
  }

  it("reports each size", async () => {
    const report: Record<string, unknown> = {};
    for (const copies of COPIES) {
      const work = await mkdtemp(join(tmpdir(), "haptic-scale-open-"));
      await cp(await generate(copies), work, { recursive: true, preserveTimestamps: true });
      const { bridge, take } = countingBridge(new NodeStorageAdapter(tmpdir()));
      const project = new ProjectService(new ElectronStorageAdapter(bridge), { encode: async () => ({ ktx2: new Uint8Array(), wallMs: 0 }) });
      project.setEnginePluginStorage(engine);
      const steps: Record<string, { ms: number } & Calls> = {};
      const session = new Session();
      session.connect();
      const step = async <T>(name: string, run: () => Promise<T>): Promise<T> => {
        take();
        if (PROFILE) { await session.post("Profiler.enable"); await session.post("Profiler.start"); }
        const started = performance.now();
        const result = await run();
        const ms = round(performance.now() - started);
        if (PROFILE) {
          const { profile } = await session.post("Profiler.stop") as { profile: Profiler.Profile };
          writeFileSync(`${OUT}.${copies}.${name}.cpuprofile`, JSON.stringify(profile));
        }
        steps[name] = { ms, ...take() };
        console.log(`[scale-bench] ${copies} ${name} ${JSON.stringify(steps[name])}`);
        return result;
      };
      const handle = { id: work, name: "FeatureTest", tier: "external" as const };
      try {
        await step("open", () => project.openListedProject(handle));
        await project.closeProject();
        await step("reopen", () => project.openListedProject(handle));
        const registry = project.registry!;
        const assets = registry.list().filter((asset) => asset.rootId === "project");
        await step("rescan", () => project.remountRegistry());
        await step("search", () => project.searchIndex!.rebuild(project.registry!));
        const classes = assets.filter((asset) => asset.header.type === "Class").slice(-SAVES);
        const documents: Array<{ kind: AssetDocumentKind; path: string; content: Record<string, unknown> }> = [];
        for (const asset of classes) {
          const kind = documentKindForAssetType(asset.header.type)!;
          const content = await project.loadDocument(kind, asset.path) as Record<string, unknown>;
          documents.push({ kind, path: asset.path, content: { ...content, benchmark: true } });
        }
        await step("save", () => project.withBaselineSave(async (writer) => {
          for (const { kind, path, content } of documents) await writer.saveDocument(kind, path, content);
        }));
        const renamed = project.registry!.getByPath(classes[0]!.path)!;
        await step("rename-class", () => project.renameAsset(renamed.header.guid, "Renamed Benchmark"));
        const doomed = assets.find((asset) => asset.header.type === "Material")!;
        await step("delete-repair", async () => {
          await project.registry!.deleteAsset(doomed.header.guid);
          return project.clearDeletedAssetReferences(new Set([doomed.header.guid]));
        });
        await step("export-zip", () => project.exportZip());
        report[copies] = { assets: assets.length, byType: Object.fromEntries([...assets.reduce((counts, { header }) => counts.set(header.type, (counts.get(header.type) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1])), folders: new Set(assets.map(({ path }) => path.slice(0, path.lastIndexOf("/")))).size, steps };
      } finally {
        session.disconnect();
        await project.closeProject();
        project.dispose();
        await rm(work, { recursive: true, force: true });
      }
    }
    if (OUT) writeFileSync(OUT, JSON.stringify({ ipcMs: IPC_MS, sizes: report }, null, 2));
    expect(Object.keys(report)).toHaveLength(COPIES.length);
  }, 3_600_000);
});
