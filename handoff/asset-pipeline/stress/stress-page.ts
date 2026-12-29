// Runs in the page: random overlapping project operations, and the checks after each step.
/* eslint-disable */
export function STRESS() {
  const g = globalThis as any, S = () => g.__stress, reg = () => S().projectService.registry, act = () => S().actions;
  let seed = 1, serial = 0;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const pick = <T,>(list: T[]): T | undefined => list[Math.floor(rnd() * list.length)];
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** guid -> what the last save that succeeded left. */
  let notes: Record<string, string> = {}, pending: Record<string, string[]> = {};
  /** Assets another program deleted: an own write that was running may write such a file again. */
  const lately: string[] = [];
  const gone = new Set<string>(), failed: string[] = [], outside = new Set<string>();
  const png = async (size: number) => {
    const canvas = new OffscreenCanvas(size, size), ctx = canvas.getContext("2d")!;
    const cell = Math.max(4, size / 64);
    for (let y = 0; y < size; y += cell) for (let x = 0; x < size; x += cell) { ctx.fillStyle = `rgb(${rnd() * 255 | 0},${rnd() * 255 | 0},${rnd() * 255 | 0})`; ctx.fillRect(x, y, cell, cell); }
    // Noise in a part of it, so the file is large and the encode is real work.
    const data = ctx.getImageData(0, 0, size, size / 2); let n = seed; for (let i = 0; i < data.data.length; i += 4) { n = (n * 1664525 + 1013904223) >>> 0; data.data[i] = n >>> 24; data.data[i + 1] = n >>> 16; data.data[i + 2] = n >>> 8; } ctx.putImageData(data, 0, 0);
    return new Uint8Array(await (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer());
  };
  const textures = () => reg().list({ type: "Texture", rootId: "project" }) as any[];
  const folders = () => { const out: string[] = []; const walk = (n: any) => { for (const c of n.children) { if (c.name === "Input" || c.name === ".blobs") continue; out.push(c.path.replace(/^assets\//, "")); walk(c); } }; walk(reg().folderTree("project")); return out; };
  const inFolder = (path: string, folder: string) => path.startsWith(`assets/${folder}/`);
  const repath = (guid: string, before: string) => { const now = reg()?.getByGuid(guid)?.path; if (now && now !== before) act().repathDocument("texture", before, now); };
  const refresh = () => act().refreshAssetRegistry();
  const rel = (folder: string | undefined) => folder ?? "";
  const root = async () => { const id = "opfs:TestProject"; const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify(id))); const name = `project-v2-${Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("")}`; return (await navigator.storage.getDirectory()).getDirectoryHandle(name); };
  const dirOf = async (path: string) => { let dir = await root(); for (const part of path.split("/").slice(0, -1)) dir = await dir.getDirectoryHandle(part); return dir; };
  const rawWrite = async (path: string, bytes: Uint8Array) => { const h = await (await dirOf(path)).getFileHandle(path.split("/").at(-1)!, { create: true }); const w = await h.createWritable(); await w.write(bytes as any); await w.close(); };
  const rawRead = async (path: string) => new Uint8Array(await (await (await (await dirOf(path)).getFileHandle(path.split("/").at(-1)!)).getFile()).arrayBuffer());

  const OPS: Record<string, [number, () => Promise<string>]> = {
    import: [5, async () => { const size = [64, 256, 1024, 2048][Math.floor(rnd() * 4)]!, folder = rnd() < 0.5 ? undefined : pick(folders()); const bytes = await png(size); const made = await reg().importFile("project", rel(folder), `Tex${++serial}.png`, bytes, { ownsBytes: true }); await refresh(); return `${size} px into ${rel(folder) || "assets"} as ${made[0].header.guid.slice(0, 4)}`; }],
    save: [8, async () => {
      const chosen = Array.from({ length: 1 + Math.floor(rnd() * 2) }, () => pick(textures())).filter(Boolean) as any[], edited: Record<string, string> = {};
      for (const asset of new Set(chosen)) {
        const { guid } = asset.header, path = reg().getByGuid(guid)?.path; if (!path) continue;
        const id = await act().ensureAssetDocument({ kind: "texture", path, label: asset.header.name });
        const open = S().documentService.getOpenDocumentsOrdered().find((d: any) => d.id === id) ?? act().getOpenDocuments().find((d: any) => d.id === id);
        if (!open?.content) continue;
        const note = `edit ${++serial}`; if (await act().applyAssetDocumentChange(id, { ...open.content, note })) { edited[guid] = note; (pending[guid] ??= []).push(note); }
      }
      const outcome = await act().saveAll();
      for (const [guid, note] of Object.entries(edited)) { const dirty = S().documentService.getDirtyDocuments().some((d: any) => reg()?.getByPath(d.ref.path)?.header.guid === guid); if (outcome === "saved" && !dirty && reg()?.getByGuid(guid)) notes[guid] = note; }
      return `${Object.keys(edited).map((x) => x.slice(0, 4))} ${outcome}`; }],
    rename: [4, async () => { const a = pick(textures()); if (!a) return "none"; const before = a.path; await act().renameAsset(a.header.guid, `Name${++serial}`); repath(a.header.guid, before); await refresh(); return `${a.header.guid.slice(0, 4)}`; }],
    move: [4, async () => { const a = pick(textures()), folder = rnd() < 0.3 ? "" : pick(folders()) ?? ""; if (!a) return "none"; const before = a.path; await reg().moveAsset(a.header.guid, "project", { folder }); repath(a.header.guid, before); await refresh(); return `${a.header.guid.slice(0, 4)} to ${folder || "assets"}`; }],
    delete: [2, async () => { const a = pick(textures()); if (!a) return "none"; act().closeDocumentsForPaths([a.path]); await reg().deleteAsset(a.header.guid); gone.add(a.header.guid); delete notes[a.header.guid]; await refresh(); return a.header.guid.slice(0, 4); }],
    duplicate: [3, async () => { const a = pick(textures()); if (!a) return "none"; const copy = await reg().duplicateAsset(a.header.guid, "project", rel(pick(folders()))); await refresh(); return `${a.header.guid.slice(0, 4)} as ${copy.header.guid.slice(0, 4)}`; }],
    folder: [2, async () => { const name = `F${++serial}`; const parent = rnd() < 0.7 ? "" : `${pick(folders()) ?? ""}/`.replace(/^\//, ""); await reg().createFolder("project", `${parent}${name}`); await refresh(); return `${parent}${name}`; }],
    moveFolder: [2, async () => { const f = pick(folders()); if (!f) return "none"; const to = `M${++serial}`; const parent = f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ""; const target = parent ? `${parent}/${to}` : to; const inside = (reg().list({ rootId: "project" }) as any[]).filter((a) => inFolder(a.path, f)).map((a) => [a.header.guid, a.path]); await reg().moveFolder("project", f, parent, to); act().repathProjectFolder(`assets/${f}`, `assets/${target}`); for (const [guid, path] of inside) repath(guid, path); await refresh(); return `${f} to ${target}`; }],
    copyFolder: [1, async () => { const f = pick(folders()); if (!f) return "none"; const to = await reg().duplicateFolder("project", f); await refresh(); return `${f} to ${to}`; }],
    deleteFolder: [1, async () => { const f = pick(folders()); if (!f) return "none"; const inside = (reg().list({ rootId: "project" }) as any[]).filter((a) => inFolder(a.path, f)); act().closeDocumentsForPaths(inside.map((a) => a.path)); await reg().deleteFolder("project", f); for (const a of inside) if (!reg()?.getByGuid(a.header.guid)) { gone.add(a.header.guid); delete notes[a.header.guid]; } await refresh(); return f; }],
    encode: [4, async () => { const a = pick(textures()); if (!a) return "none"; return `${a.header.guid.slice(0, 4)} ${await act().retryTextureEncoding(a.header.guid, { force: true })}`; }],
    read: [5, async () => { const a = pick(textures()); if (!a) return "none"; const path = reg().getByGuid(a.header.guid)?.path; if (!path) return "gone"; const bytes = await act().readAssetChunk(path, "pixels"); if (!bytes && !gone.has(a.header.guid) && reg()?.getByGuid(a.header.guid) && !lately.includes(a.header.guid)) throw new Error(`READ GAVE NOTHING for ${path}`); return `${a.header.guid.slice(0, 4)} ${bytes?.length ?? null}`; }],
    outsideAdd: [1, async () => { const a = pick(textures()); if (!a) return "none"; const bytes = await rawRead(a.path); const guid = crypto.randomUUID(); const h = S().assets, decoded = await h.decodeHasset(bytes, async (sha: string) => rawRead(`assets/.blobs/${sha}`)); const { chunks, ...header } = decoded.header; const out = await h.encodeHasset({ header: { ...header, guid }, chunks: chunks.map((c: any) => ({ id: c.id, kind: c.kind, mime: c.mime, data: decoded.chunks.get(c.id) })), writeBlob: async () => {} }); await rawWrite(`assets/Out${++serial}.hasset`, out); outside.add(guid); await g.__hapticTest.runForegroundRescan(); if (!reg().getByGuid(guid)) throw new Error("RESCAN MISSED the new file"); return guid.slice(0, 4); }],
    outsideDelete: [1, async () => { const a = pick(textures().filter((t) => !S().documentService.getOpenDocumentsOrdered().some((d: any) => d.ref.path === t.path))); if (!a) return "none"; const path = reg().getByGuid(a.header.guid)?.path; if (!path) return "gone"; await (await dirOf(path)).removeEntry(path.split("/").at(-1)!); delete notes[a.header.guid]; delete pending[a.header.guid]; lately.push(a.header.guid); await g.__hapticTest.runForegroundRescan(); return a.header.guid.slice(0, 4); }],
    rescan: [3, async () => { await g.__hapticTest.runForegroundRescan(); return ""; }],
    reload: [1, async () => String(await act().confirmExternalChangeReloadProject())],
    closeTab: [2, async () => { const doc = pick(act().getOpenDocuments().filter((d: any) => d.ref.kind === "texture")) as any; if (!doc) return "none"; const live = act().getOpenDocuments().find((d: any) => d.id === doc.id); if (!live || live.dirty) return "asked"; act().closeDocument(doc.id); return "closed"; }],
    undo: [1, async () => { act().undoActiveDocument(); return ""; }],
    closeOpen: [1, async () => { const closed = await act().forceCloseProject(); if (!closed) return "refused"; const handle = (await S().projectService.listProjects?.() ?? await S().projectService.storagePort.listProjects()).find((p: any) => p.name === "TestProject"); await act().openListedProject(handle); await sleep(300); await act().dismissRecovery().catch(() => {}); return "reopened"; }],
  };
  if ((globalThis as any).__stressPlay) Object.assign(OPS, {
    play: [5, async () => {
      const $ = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`);
      if ($("play-overlay")) return "running";
      const start = $("play-preview") as HTMLButtonElement | null; if (!start || start.disabled) return "no Play button"; start.click();
      for (let i = 0; i < 600; i++) { await sleep(100); if ($("play-overlay")?.dataset.sceneLoading === "false") break; const dialog = document.querySelector('[role="alertdialog"]')?.textContent ?? ""; if (/could not/i.test(dialog)) throw new Error(`PLAY ${dialog.slice(0, 300)}`); if (i === 599) throw new Error(`PLAY never started: ${dialog.slice(0, 200)} ${reg() ? "" : "no project"}`); }
      await sleep(300); act();
      window.dispatchEvent(new CustomEvent("x")); $("play-overlay-close")?.click();
      for (let i = 0; i < 300 && $("play-overlay"); i++) await sleep(100);
      return $("play-overlay") ? "STILL OPEN" : "played";
    }],
    export: [3, async () => { const result = await act().exportProject(); return `${result.length} bytes`; }],
  } as typeof OPS);
  const names = Object.keys(OPS).flatMap((name) => new Array<string>(OPS[name]![0]).fill(name));
  /** What an operation may be told when another one was there first. */
  const FINE = /no longer in the project|closed or deleted before|deleted while it was copied|already exists|already there|Cannot (move|copy) a folder into itself|project was closed|project folder is no longer open|No project folder|Open a project|Asset is unavailable|cancelled|canceled|abort|project changed|Cannot read properties of null|File not found|modifications are not allowed|requested file or directory could not be found|its file is gone/i;

  const begin = () => {
    const count = 2 + Math.floor(rnd() * 4), chosen: string[] = [];
    let closes = false;
    while (chosen.length < count) { const n = pick(names)!; if (n === "closeOpen" || n === "reload") { if (closes) continue; closes = true; } chosen.push(n); }
    const delays = chosen.map(() => Math.floor(rnd() * rnd() * 500));
    const running = chosen.map(async (name, i) => {
      await sleep(delays[i]!);
      try { return `${name} +${delays[i]}: ${await OPS[name]![1]()}`; }
      catch (error) { const text = String((error as Error)?.message ?? error); failed.push(`${name}: ${text.slice(0, 200)}${FINE.test(text) ? "" : " UNEXPECTED"}`); return `${name} +${delays[i]}: failed`; }
    });
    return { chosen, running };
  };

  const check = async (): Promise<string[]> => {
    const broken: string[] = [], h = S().assets, service = S().projectService;
    for (let i = 0; i < 400 && !reg(); i++) await sleep(50);
    // Uncaught rejections, and what the session told the user.
    await service.withExclusiveWrites("Stress check", async () => {
      const registry = reg(), files = new Map<string, Uint8Array>(), blobs = new Set<string>(), dirs = new Set<string>();
      const walk = async (dir: FileSystemDirectoryHandle, at: string) => {
        for await (const [name, handle] of (dir as any).entries()) {
          const path = `${at}/${name}`;
          if (handle.kind === "directory") { if (name !== ".blobs") dirs.add(path); await walk(handle, path); }
          else if (at === "assets/.blobs") blobs.add(name);
          else if (name.endsWith(".hasset")) files.set(path, new Uint8Array(await (await handle.getFile()).arrayBuffer()));
          else if (!name.endsWith(".haptic-folder") && name !== ".haptic-folder") broken.push(`STRAY ${path}`);
        }
      };
      await walk(await (await root()).getDirectoryHandle("assets"), "assets");
      const byGuid = new Map<string, string>(), listed = new Map((registry.list({ rootId: "project" }) as any[]).map((a) => [a.path, a]));
      for (const [path, bytes] of files) {
        let decoded;
        try { decoded = await h.decodeHasset(bytes, async (sha: string) => rawRead(`assets/.blobs/${sha}`)); } catch (error) { broken.push(`UNREADABLE ${path} (${bytes.length} bytes): ${error}`); continue; }
        const { guid, payload } = decoded.header;
        if (byGuid.has(guid)) broken.push(`TWICE ${guid.slice(0, 4)} ${path} and ${byGuid.get(guid)}`);
        byGuid.set(guid, path);
        const entry = listed.get(path) as any;
        if (!entry) { broken.push(`UNLISTED ${path}`); continue; }
        if (entry.header.guid !== guid) broken.push(`CATALOG GUID ${path}`);
        else if (JSON.stringify(entry.header) !== JSON.stringify(decoded.header)) broken.push(`CATALOG STALE ${path}`);
        if (gone.has(guid)) broken.push(`CAME BACK ${path}`);
        if (pending[guid]?.includes(payload.note)) notes[guid] = payload.note;
        if (notes[guid] !== undefined && payload.note !== notes[guid]) broken.push(`LOST EDIT ${path}: ${payload.note} for ${notes[guid]}`);
        if (decoded.header.type === "Texture" && !decoded.header.chunks.some((c: any) => c.id === "pixels")) broken.push(`NO PIXELS ${path}`);
        if (payload.compressionState === "compressed" && !decoded.header.chunks.some((c: any) => c.id === payload.ktx2ChunkId)) broken.push(`NO KTX2 ${path}`);
        if (payload.compressionState === "encode_failed") broken.push(`ENCODE FAILED ${path}: ${payload.encodeError}`);
      }
      for (const path of listed.keys()) if (!files.has(path as string)) broken.push(`NO FILE ${path}`);
      for (const guid of Object.keys(notes)) if (!byGuid.has(guid)) broken.push(`ASSET LOST ${guid.slice(0, 4)}`);
      const shown = new Set<string>(); const collect = (n: any) => { shown.add(n.path); n.children.forEach(collect); }; collect(registry.folderTree("project"));
      for (const dir of dirs) if (!shown.has(dir)) broken.push(`FOLDER UNLISTED ${dir}`);
      for (const dir of shown) if (dir !== "assets" && !dirs.has(dir)) broken.push(`FOLDER GONE ${dir}`);
      for (const c of registry.listGuidConflicts()) broken.push(`CONFLICT ${c.path}`);
      for (const u of registry.listUnreadableAssets()) broken.push(`HIDDEN ${u.path} ${u.reason}`);
    }, undefined, { queueWrites: true });
    for (const line of S().projectService.sessionDiagnostics.split?.("\n") ?? S().projectService.sessionDiagnostics) if (/could not|3 read attempts|failed|hidden/i.test(line) && !lately.some((guid) => line.includes(guid))) broken.push(`TOLD ${line.slice(0, 200)}`);
    broken.push(...S().model.rejections.splice(0).map((r: string) => `REJECTION ${r.slice(0, 400)}`));
    return broken;
  };

  g.__run = {
    start: async (s: number) => { seed = s * 7919; for (const f of ["Box", "Crate"]) await reg().createFolder("project", f); for (const size of [2048, 1024, 64]) await reg().importFile("project", size === 64 ? "Box" : "", `Start${size}.png`, await png(size), { ownsBytes: true }); await refresh(); return check(); },
    step: async () => { const at = performance.now(), { running } = begin(); const ops = await Promise.race([Promise.all(running), sleep(120_000).then(() => ["TIMEOUT"])]); const broken = ops[0] === "TIMEOUT" ? ["TIMEOUT"] : await check(); broken.push(...failed.filter((f) => f.endsWith("UNEXPECTED"))); return { ops, failed: failed.splice(0), broken, ms: Math.round(performance.now() - at) }; },
    save: () => ({ seed, serial, notes, pending, gone: [...gone] }),
    launch: () => { const { chosen } = begin(); return chosen; },
    resume: async (saved: any) => { ({ seed, serial, notes, pending } = saved); for (const x of saved.gone) gone.add(x); failed.length = 0; await sleep(300); await act().dismissRecovery().catch(() => {});
      const broken = await check();
      // An operation that was cut short may have deleted an asset or not, and saved an edit or not: what is there now counts.
      for (const a of textures()) notes[a.header.guid] = a.header.payload.note; for (const guid of Object.keys(notes)) if (!reg().getByGuid(guid)) { gone.add(guid); delete notes[guid]; } for (const guid of [...gone]) if (reg().getByGuid(guid)) gone.delete(guid);
      return broken; },
    end: async () => { const queue = S().projectService; await act().dismissRecovery().catch(() => {}); await sleep(6_000); if (await Promise.race([queue.textureEncodesIdle().then(() => false), sleep(180_000).then(() => true)])) return { broken: ["ENCODES NEVER IDLE"] }; const broken = await check(); const pending = textures().filter((t) => t.header.payload.compressionState !== "compressed").map((t) => `${t.path} ${t.header.payload.compressionState}`); const swept = await act().reclaimUnusedProjectStorage().catch((e: unknown) => String(e)); return { broken, pending, assets: textures().length, folders: folders().length, swept }; },
  };
}
