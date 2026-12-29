// Times 200 moved assets without notes, with one each and with one for all, in browser storage. Run from the repository
// root with the development server on port 5199.
const { mkdtempSync } = require("node:fs"), { tmpdir } = require("node:os"), { join, resolve } = require("node:path");
const { chromium } = require("@playwright/test");
(async () => {
  const browser = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "move-times-")), { headless: true });
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.log("PAGEERROR", e.message));
  await page.route("**/__blank", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<html></html>" }));
  await page.goto("http://127.0.0.1:5199/__blank");
  const out = await page.evaluate(async (at) => {
    const { OpfsStorageAdapter } = await import(at + "vfs/src/index.ts");
    const A = await import(at + "assets/src/index.ts");
    const H = await import(at + "assets/src/hasset.ts");
    const storage = new OpfsStorageAdapter(), derived = new OpfsStorageAdapter({ library: true });
    const folder = await storage.openDocumentsProject("Bench"); await derived.openDocumentsProject("Derived");
    const blobs = A.createVfsBlobStore(storage), notes = new A.MoveNotes(derived, "bench-guid", folder.id);
    let on = false;
    const registry = new A.AssetRegistry(storage, { blobs, moveNotes: () => (on ? notes : null) });
    const random = (n) => { const b = new Uint8Array(n); for (let i = 0; i < n; i += 65536) crypto.getRandomValues(b.subarray(i, Math.min(n, i + 65536))); return b; };
    const MB = 1024 * 1024, big = random(50 * MB);
    const header = (guid, name, mode) => ({ dependencyMetadataVersion: 1, requiredDependencies: [], guid, type: "Material", name, engineVersion: "0.0.0", version: 1, mode, dependencies: [], parentClass: null, payload: {} });
    const chunk = (data) => [{ id: "source", kind: "source", mime: "application/octet-stream", data }];
    const put = async (path, bytes) => { await storage.mkdir(path.slice(0, path.lastIndexOf("/")), true); await storage.writeBinary(path, bytes); };
    const writeBlob = async (sha, data) => { await storage.mkdir("assets/.blobs", true); await storage.writeBinary("assets/.blobs/" + sha, data); };
    await put("assets/Thin.hasset", await H.encodeHasset({ header: header("thin", "Thin", "thin"), chunks: chunk(big), writeBlob }));
    await put("assets/Fat.hasset", await H.encodeHasset({ header: header("fat", "Fat", "thin"), chunks: chunk(big) }));
    for (let i = 0; i < 200; i++) await put(`assets/many/A${i}.hasset`, await H.encodeHasset({ header: header("m" + i, "A" + i, "thin"), chunks: chunk(random(20000)), writeBlob }));
    await registry.mountRoot(A.projectContentRoot());
    const lines = [];
    const size = async (p) => (await storage.stat(p)).size;
    lines.push(`file sizes: thin ${await size("assets/Thin.hasset")} B, fat ${await size("assets/Fat.hasset")} B`);
    const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
    const time = async (f) => { const t = performance.now(); await f(); return performance.now() - t; };
    const dig = []; for (let i = 0; i < 9; i++) dig.push(await time(() => crypto.subtle.digest("SHA-256", big))); lines.push(`SHA-256 of 50 MB: ${med(dig).toFixed(1)} ms`);
    const small = random(21000), ds = []; for (let i = 0; i < 101; i++) ds.push(await time(() => crypto.subtle.digest("SHA-256", small))); lines.push(`SHA-256 of 21 KB: ${med(ds).toFixed(2)} ms`);
    const compare = async (label, n, run) => {
      const t = { off: [], on: [] };
      for (let i = 0; i < n * 2; i++) { on = i % 2 === 1; t[on ? "on" : "off"].push(await time(() => run(i))); }
      const a = med(t.off), b = med(t.on); lines.push(`${label}: without notes ${a.toFixed(1)} ms, with ${b.toFixed(1)} ms (+${(b - a).toFixed(1)} ms, ${((b / a - 1) * 100).toFixed(0)}%)`);
    };
    await storage.mkdir("assets/other", true);
    const guids = Array.from({ length: 200 }, (_, k) => "m" + k), t = { none: [], each: [], one: [] };
    const all = async (to) => { for (const guid of guids) await registry.moveAsset(guid, "project", { folder: to }); };
    let to = "other";
    for (let i = 0; i < 7; i++) for (const how of i % 2 ? ["one", "each", "none"] : ["none", "each", "one"]) {
      on = how !== "none"; const folder = to; to = to === "other" ? "many" : "other";
      t[how].push(await time(() => how === "one" ? registry.notingSelection(guids.map((guid) => ({ guid })), "project", folder, () => all(folder)) : all(folder)));
    }
    for (const [how, a] of Object.entries(t)) lines.push(`200 small assets, ${how === "none" ? "no notes" : how === "each" ? "a note each" : "one note"}: ${med(a).toFixed(0)} ms (${a.map((x) => x.toFixed(0)).join(", ")})`);
    on = true; lines.push(`planning the note of 200: ${(await time(() => registry.notingSelection(guids.map((guid) => ({ guid })), "project", to, async () => {}))).toFixed(1)} ms with its write and removal`);
    await compare("move, 50 MB inside the .hasset", 9, (i) => registry.moveAsset("fat", "project", { folder: i % 2 ? "" : "other" }));
    return lines;
  }, `/@fs${resolve("packages").replace(/\\/g, "/")}/`);
  console.log(out.join("\n")); await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
