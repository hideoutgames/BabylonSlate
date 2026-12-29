import fs from "node:fs"; import path from "node:path";
import { minimalProjectFiles } from "@haptic/assets/test-support/minimal-project";
import { readHassetHeader } from "@haptic/assets/hasset";
import { encodeAssetDocument, readGltfPositionBounds, ingestGltfForImport, splitGlbJsonBin, encodeGlbJsonBin } from "@haptic/assets";
import { launchPage, WORK } from "./launch";
import { repeatInstancedNodes } from "@haptic/assets/importers/gltf-instancing";
import { createActor, createDefaultScene, createMeshComponent, lookAtRotation } from "@haptic/core";

import { openMinimalTestProject } from "../../../e2e/minimal-project";
import { openAssetFromBrowser, openContentBrowser, openMainScene, waitForSceneViewportReady } from "../../../e2e/open-test-project";
// run.mjs models <out folder> <model>[@variant][::option=value,...] ...   see README.md for the options
const [outRoot, ...specs] = process.argv.slice(2);
const { browser, page } = await launchPage({ width: 1280, height: 860 });
page.setDefaultTimeout(40000);
let log: string[] = []; const T0 = Date.now(); const step = (n: string) => log.push(((Date.now() - T0) / 1000).toFixed(1) + " STEP " + n);
page.on("pageerror", (e: Error) => log.push("PAGEERROR " + e.message.slice(0, 400)));
page.on("console", (m: any) => { if (["error", "warning"].includes(m.type()) && !/GPU stall|Download the React|willReadFrequently|SharedArray/.test(m.text())) log.push(((Date.now() - T0) / 1000).toFixed(1) + " " + m.type() + " " + m.text().slice(0, 400)); });
const collect = (dir: string, base = ""): string[] => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? collect(path.join(dir, e.name), base + e.name + "/") : [base + e.name]);
async function boot() {
  const files = await minimalProjectFiles();
  await openMinimalTestProject(page, files);
}
async function assets(): Promise<Map<string, any>> {
  const all: [string, string][] = await page.evaluate(async () => {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(JSON.stringify("opfs:TestProject")));
    const root: any = await (await navigator.storage.getDirectory()).getDirectoryHandle("project-v2-" + Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join(""));
    const out: [string, string][] = [];
    const walk = async (dir: any, base: string) => { for await (const [name, h] of dir.entries()) {
      if (h.kind === "directory") { if (name !== ".blobs" && name !== "Input") await walk(h, base + name + "/"); }
      else if (name.endsWith(".hasset")) { const b = new Uint8Array(await (await h.getFile()).arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); out.push([base + name, btoa(s)]); } } };
    await walk(await root.getDirectoryHandle("assets"), "assets/");
    return out;
  });
  const map = new Map<string, any>();
  for (const [p, b] of all) { try { map.set(p, readHassetHeader(new Uint8Array(Buffer.from(b, "base64")))); } catch (e) { map.set(p, { error: String(e) }); } }
  return map;
}
const headerOf = (h: any) => h.header ?? h;
let sinceBoot = 99; const PER_BOOT = 3;
for (const spec of specs) {
  const [id, optText = ""] = spec.split("::");
  const opts = Object.fromEntries(optText.split(",").filter(Boolean).map((o) => o.split("=")));
  const [name, variant = "glTF"] = id!.split("@");
  const dir = name!.includes("/") ? path.resolve(name!) : `${WORK}/models/${name}/${variant}`;
  const out = `${outRoot}/${path.basename(name!)}${variant === "glTF" ? "" : "@" + variant}${opts.tag ? "-" + opts.tag : ""}`.replace(/ /g, "_");
  fs.mkdirSync(out, { recursive: true });
  log = [];
  const result: any = { id };
  const t0 = Date.now(); const stages: any = {}; const mark = (n: string) => { stages[n] = Math.round((Date.now() - t0) / 100) / 10; };
  try {
    if (sinceBoot >= PER_BOOT) { await boot(); sinceBoot = 0; }
    sinceBoot++;
    const before = new Set((await assets()).keys());
    const picks = collect(dir).filter((f) => /\.(gltf|glb|bin|png|jpe?g|webp)$/i.test(f)).map((f) => ({ name: path.basename(f), mimeType: "application/octet-stream", buffer: fs.readFileSync(path.join(dir, f)) }));
    mark("boot"); await openContentBrowser(page);
    await page.getByTestId("content-browser-import-input").setInputFiles(picks);
    await page.waitForTimeout(600);
    await page.getByTestId("importing-overlay").waitFor({ state: "detached", timeout: Number(process.env.IMPORT_MS ?? 120000) });
    await page.waitForTimeout(500);
    const dialog = page.getByRole("alertdialog").or(page.getByRole("dialog"));
    result.messages = await dialog.count() ? (await dialog.first().innerText()).split("\n").filter((l: string) => l && !/^(Import Partially|Close$|\d+ files? imported)/.test(l)) : [];
    if (await page.getByTestId("import-errors-dismiss").count()) { await page.getByTestId("import-errors-dismiss").click(); await page.getByTestId("import-errors-dismiss").waitFor({ state: "detached" }); }
    const made = [...(await assets())].filter(([p]) => !before.has(p));
    result.assets = made.map(([p, h]) => `${headerOf(h).type} ${headerOf(h).name}`);
    fs.writeFileSync(out + "/assets.json", JSON.stringify(made.map(([p, h]) => ({ p, ...headerOf(h) })), (k, v) => k === "occluder" || v instanceof Uint8Array ? undefined : v, 1));
    const model = made.map(([, h]) => headerOf(h)).find((h) => h.type === "Model");
    if (!model) throw new Error("no Model made");
    const anims = made.map(([, h]) => headerOf(h)).filter((h) => h.type === "Animation");
    const main = collect(dir).find((f) => /\.(gltf|glb)$/i.test(f))!;
    const glb = ingestGltfForImport(path.basename(main), new Uint8Array(fs.readFileSync(path.join(dir, main))), new Map(picks.map((p) => [p.name, new Uint8Array(p.buffer)]))).bytes;
    const parts0 = splitGlbJsonBin(glb)!; repeatInstancedNodes(parts0.json, parts0.bin);
    const bounds = readGltfPositionBounds(encodeGlbJsonBin(parts0.json, parts0.bin), 100) ?? { min: [-100, -100, -100], max: [100, 100, 100] };
    result.bounds = bounds;
    const size = bounds.max.map((v, i) => v - bounds.min[i]!), center = bounds.max.map((v, i) => (v + bounds.min[i]!) / 2);
    const scale = Number(opts.zoom ?? 1) * Math.min(900 / Math.max(size[0]!, 1e-6), 620 / Math.max(size[1]!, 1e-6), 700 / Math.max(size[2]!, 1e-6));
    const yaw = (180 + Number(opts.rot ?? 0)) * Math.PI / 180, c = Math.cos(yaw), s = Math.sin(yaw);
    const [cx, cy, cz] = center.map((v) => v * scale) as number[];
    // LH yaw: x' = x c + z s, z' = -x s + z c
    const position = [-(cx! * c + cz! * s), -cy!, -(-cx! * s + cz! * c)];
    const scene: any = createDefaultScene("3d");
    scene.settings.grid.showGrid = false; scene.settings.fogEnabled = false;
    const comp: any = createMeshComponent("m1"); comp.properties.assetGuid = model.guid; comp.properties.meshKind = "box";
    const actor = createActor("model", "Model", { transform: { position: position as any, rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], scale: [scale, scale, scale] }, components: [comp] });
    const el = Number(opts.el ?? 10) * Math.PI / 180;
    const cam = scene.actors.find((a: any) => a.id === scene.settings.defaultCameraActorId);
    cam.transform.position = [0, 1150 * Math.sin(el), -1150 * Math.cos(el)]; cam.transform.rotation = lookAtRotation(cam.transform.position, [0, 0, 0]);
    scene.actors = [...scene.actors.filter((a: any) => a.id !== "actor-1"), actor];
    mark("import"); for (let attempt = 0; ; attempt++) { try { await openMainScene(page); break; } catch (e) { if (attempt > 3) throw e; await page.waitForTimeout(2500); } }
    await page.evaluate((scene: any) => (globalThis as any).__hapticTest.setActiveSceneContent(scene), scene);
    await waitForSceneViewportReady(page);
    await page.waitForFunction(() => (globalThis as any).__hapticTest.pendingTextureEncodes().length === 0, undefined, { timeout: 90000 }).catch(() => { result.encodes = "pending"; });
    await page.waitForTimeout(Number(opts.wait ?? 2500));
    await page.getByTestId("viewport-canvas").screenshot({ path: out + "/viewport.png" });
    mark("viewport");
    if (opts.pick) { const box = (await page.getByTestId("viewport-canvas").boundingBox())!; const [px, py] = opts.pick.split("/").map(Number); await page.mouse.click(box.x + box.width * px!, box.y + box.height * py!); await page.waitForTimeout(2500); await page.getByTestId("viewport-canvas").screenshot({ path: out + "/picked.png" }); result.inspector = (await page.locator("body").innerText()).match(/Model[^\n]*/g)?.slice(0, 4); }
    if (opts.anim) { const a = made.find(([, h]) => headerOf(h).type === "Animation")!; await openAssetFromBrowser(page, a[0]); await page.waitForTimeout(5000); for (const n of [1, 2, 3]) { await page.screenshot({ path: out + `/anim${n}.png` }); await page.waitForTimeout(700); } }
    if (opts.tex) { const t = made.find(([, h]) => headerOf(h).name.endsWith(opts.tex!))!; await openAssetFromBrowser(page, t[0]); await page.waitForTimeout(1500); await page.screenshot({ path: out + "/texture.png" });
      await page.getByTestId("property-wrapU").locator("button,select,[role=combobox]").first().or(page.getByTestId("property-wrapU")).first().click(); await page.getByRole("option", { name: opts.to ?? "Repeat" }).click(); await page.waitForTimeout(400); await page.keyboard.press("Control+s"); step("save"); await page.waitForTimeout(2500); await page.screenshot({ path: out + "/texture2.png" });
      await openMainScene(page); await page.waitForTimeout(3000); await page.getByTestId("viewport-canvas").screenshot({ path: out + "/live.png" }); step("live picture"); }
    if (opts.mat) { const t = made.find(([, h]) => headerOf(h).name.endsWith(opts.mat!))!; await openAssetFromBrowser(page, t[0]); await page.waitForTimeout(3500); await page.screenshot({ path: out + "/material.png" }); }
    if (opts.play !== "0") {
      await page.getByTestId("play-preview").click();
      await page.getByTestId("play-overlay").waitFor({ timeout: 60000 });
      await page.waitForFunction(() => document.querySelector('[data-testid="play-overlay"]')?.getAttribute("data-scene-loading") === "false", undefined, { timeout: 90000 });
      await page.waitForTimeout(2000);
      await page.getByTestId("play-overlay").screenshot({ path: out + "/play.png" }); step("play picture");
      await page.locator(".play-stop").first().click(); await page.getByTestId("play-overlay").waitFor({ state: "detached", timeout: 30000 });
    }
  } catch (e) { sinceBoot = 99; result.error = String(e).slice(0, 700); await page.screenshot({ path: out + "/error.png" }).catch(() => {}); }
  result.log = log;
  result.stages = stages; result.seconds = Math.round((Date.now() - t0) / 1000);
  fs.writeFileSync(out + "/result.json", JSON.stringify(result, null, 1));
  console.log(JSON.stringify(result));
}
await browser.close();
