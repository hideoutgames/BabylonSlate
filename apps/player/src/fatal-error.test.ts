// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameAssetIndexEntry } from "@haptic/exporter";
import { clearPlayerFatalError, formatPlayerCrashReport, showPlayerFatalError } from "./fatal-error";

const environment = {
  engineVersion: "1.2.3",
  userAgent: "TestAgent/1.0",
  crossOriginIsolated: true,
  time: new Date("2026-12-16T10:20:30.000Z"),
};

const SCENE = "5f0e4d3c-0000-4000-8000-000000000001";
const MATERIAL = "5f0e4d3c-0000-4000-8000-000000000002";
const TEXTURE = "5f0e4d3c-0000-4000-8000-000000000003";
const CLASS = "5f0e4d3c-0000-4000-8000-000000000004";
const FONT = "5f0e4d3c-0000-4000-8000-000000000005";
const LANDSCAPE_CHUNK = "landscape:5f0e4d3c-0000-4000-8000-0000000000aa/5f0e4d3c-0000-4000-8000-0000000000bb";
const LANDSCAPE = `landscape:${SCENE}:${LANDSCAPE_CHUNK}`;
const assets: GameAssetIndexEntry[] = [
  { guid: SCENE, type: "Scene", encoding: "json", name: "Second", assetPath: "Levels/Second.hasset" },
  { guid: MATERIAL, type: "Material", encoding: "json", name: "Rust", assetPath: "Props/Rust.hasset" },
  { guid: TEXTURE, type: "Texture", encoding: "bytes", name: "Rust", assetPath: "Props/Rust Albedo.hasset" },
  { guid: CLASS, type: "Class", encoding: "json", name: "Crate", assetPath: "Props/Crate.hasset" },
  { guid: `script:${CLASS}:Crate`, type: "CompiledScript", encoding: "json", ownerGuid: CLASS },
  // As an export names what it generates: after the owner, and a Landscape's terrain after its actor's and component's ids.
  { guid: `navmesh:${SCENE}`, type: "NavMesh", encoding: "bytes", name: "Second NavMesh" },
  { guid: LANDSCAPE, type: "Landscape", encoding: "bytes", ownerGuid: SCENE, name: `Second ${LANDSCAPE_CHUNK}` },
  { guid: `font-msdf-png:${FONT}`, type: "FontMsdfAtlas", encoding: "bytes", name: "Onest MSDF Atlas" },
  { guid: FONT, type: "Font", encoding: "bytes", name: "Onest", assetPath: "Fonts/Onest.hasset" },
];

function stackedError(message: string, stack: string, cause?: unknown): Error {
  const error = new Error(message, cause === undefined ? undefined : { cause });
  error.stack = stack;
  return error;
}

describe("formatPlayerCrashReport", () => {
  it("reports a scene load failure with the build, the stack, the cause chain and the device", () => {
    const cause = stackedError("Texture hero.png timed out", "Error: Texture hero.png timed out\n    at wait (render.js:9:1)");
    const error = stackedError("Material textures did not become ready\nsecond line", "Error: Material textures did not become ready\n    at load (player.js:1:2)", cause);
    const report = formatPlayerCrashReport({
      kind: "sceneLoad", error, sceneGuid: "scene-2", sceneLoadPhase: "Preparing Materials", restarted: true,
      webglRenderer: "ANGLE (Apple M2)",
      manifest: { project: { name: "Rusty", version: "0.4.0", buildNumber: 7 }, platform: "windows" },
    }, environment);
    expect(report).toBe([
      "The game stopped because of an error.",
      "Game: Rusty 0.4.0 (build 7)",
      "Engine: Haptic 1.2.3",
      "Failed: scene load",
      "Restarted once before: the graphics context was lost while the startup Scene loaded",
      "Scene: scene-2",
      "Load phase: Preparing Materials",
      "Error: Material textures did not become ready\nsecond line",
      "Error stack:",
      "Error: Material textures did not become ready\n    at load (player.js:1:2)",
      "Cause: Texture hero.png timed out",
      "Cause stack:",
      "Error: Texture hero.png timed out\n    at wait (render.js:9:1)",
      "Packaged for: windows",
      "User agent: TestAgent/1.0",
      "Cross-origin isolated: yes",
      "WebGL renderer: ANGLE (Apple M2)",
      "Time: 2026-12-16T10:20:30.000Z",
      "",
    ].join("\n"));
  });

  it("reports a string failure and the worker's own message and stack", () => {
    const report = formatPlayerCrashReport({
      kind: "worker", error: "The game worker failed to start",
      workerReport: { message: "x is not a function", stack: "TypeError: x is not a function\n    at tick (worker.js:3:4)" },
    }, { ...environment, crossOriginIsolated: false });
    expect(report).toContain("Failed: game worker\nError: The game worker failed to start\nWorker error: x is not a function\n"
      + "Worker stack:\nTypeError: x is not a function\n    at tick (worker.js:3:4)\n");
    expect(report).not.toContain("Restarted");
    expect(report).not.toContain("Error stack:");
    expect(report).not.toContain("Game:");
    expect(report).toContain("Cross-origin isolated: no");
  });

  it("truncates a long field with a marker", () => {
    const report = formatPlayerCrashReport({ kind: "boot", error: new Error("a".repeat(4100)) }, environment);
    expect(report).toContain(`Error: ${"a".repeat(4000)}… [truncated 100 characters]\n`);
    expect(report).not.toContain("a".repeat(4001));
  });

  it("writes the names of assets the export knows wherever a message holds their ids", () => {
    const error = stackedError(`Assets ${MATERIAL}, ${TEXTURE} for actor "Crate" failed: Texture ${TEXTURE} timed out`,
      `Error: Assets ${MATERIAL} failed\n    at load (player.js:1:2)`, new Error(`Material "${MATERIAL}" could not be linked`));
    const report = formatPlayerCrashReport({ kind: "sceneLoad", error, sceneGuid: SCENE, manifest: { assets } }, environment);
    expect(report).toContain('Scene: "Second" (Levels/Second.hasset)\n');
    expect(report).toContain('Error: Assets Material "Rust" (Props/Rust.hasset), Texture "Rust" (Props/Rust Albedo.hasset) for actor "Crate" failed: '
      + 'Texture "Rust" (Props/Rust Albedo.hasset) timed out\n');
    expect(report).toContain('Error: Assets Material "Rust" (Props/Rust.hasset) failed\n    at load (player.js:1:2)\n');
    expect(report).toContain('Cause: Material "Rust" (Props/Rust.hasset) could not be linked\n');
    for (const { guid } of assets) expect(report).not.toContain(guid);
  });

  it("names a generated file by the asset it belongs to, and keeps an id the export cannot name", () => {
    const unknown = "5f0e4d3c-0000-4000-8000-0000000000ff";
    const report = formatPlayerCrashReport({ kind: "boot", sceneGuid: unknown, manifest: { assets },
      error: `script:${CLASS}:Crate has invalid script metadata. Asset ${unknown} is not in the exported catalog. navmesh:${SCENE}, ${LANDSCAPE} and font-msdf-png:${FONT}` }, environment);
    expect(report).toContain('Error: Compiled Script of Class "Crate" (Props/Crate.hasset) has invalid script metadata. '
      + `Asset ${unknown} is not in the exported catalog. NavMesh of Scene "Second" (Levels/Second.hasset), Landscape of Scene "Second" (Levels/Second.hasset) and `
      + 'Font MSDF Atlas of Font "Onest" (Fonts/Onest.hasset)\n');
    expect(report).toContain(`Scene: ${unknown}\n`);
  });

  it("names the Material, Texture and actor of a shader or texture that never became ready", () => {
    const names = { manifest: { assets }, actorName: (slotId: number) => slotId === 12 ? "Crate" : undefined };
    const line = (error: string) => formatPlayerCrashReport({ kind: "sceneLoad", error, ...names }, environment).split("\n").find((entry) => entry.startsWith("Error: "));
    expect(line(`Stalled compiling "material:${MATERIAL}" for "actor-12|9ab1c2d3-0000-4000-8000-000000000001" after 40 compiled variants.`))
      .toBe('Error: Stalled compiling Material "Rust" (Props/Rust.hasset) for actor "Crate" after 40 compiled variants.');
    expect(line(`Shader compilation failed for "material:${MATERIAL}:unlit" for instances of "actor-12": no`))
      .toBe('Error: Shader compilation failed for Material "Rust" (Props/Rust.hasset) for instances of actor "Crate": no');
    expect(line(`Still waiting for 2: material "material:${MATERIAL}" texture "${TEXTURE}" for "actor-7|9ab1"`))
      .toBe('Error: Still waiting for 2: Material "Rust" (Props/Rust.hasset) Texture "Rust" (Props/Rust Albedo.hasset) for an actor');
  });

  it("names assets before it cuts a long field, so no part of an id is left at the cut", () => {
    const report = formatPlayerCrashReport({ kind: "boot", error: `Assets ${Array.from({ length: 200 }, () => MATERIAL).join(", ")}`, manifest: { assets } }, environment);
    const field = report.split("\n").find((line) => line.startsWith("Error: "))!;
    expect(field).toMatch(/^Error: Assets Material "Rust".{3900,}… \[truncated \d+ characters\]$/);
    expect(field.length).toBeLessThan(4050);
    expect(field).not.toContain(MATERIAL.slice(0, 8));
  });

  it("lists the inner errors of an aggregate failure", () => {
    const report = formatPlayerCrashReport({ kind: "boot", error: new AggregateError([new Error("first"), "second"], "Startup and cleanup failed.") }, environment);
    expect(report).toContain("Inner error 1: first\n");
    expect(report).toContain("Inner error 2: second\n");
  });
});

describe("showPlayerFatalError", () => {
  let writeText: ReturnType<typeof vi.fn>;
  beforeEach(() => {
    document.body.innerHTML = '<div id="player-root"><canvas id="game"></canvas><div id="player-error" data-testid="player-error" hidden></div></div>';
    writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, "clipboard");
    Reflect.deleteProperty(document, "execCommand");
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  const screen = () => document.querySelector<HTMLElement>('[data-testid="player-error"]')!;
  const copyButton = () => document.querySelector<HTMLButtonElement>('[data-testid="player-error-copy"]')!;
  const details = () => document.querySelector<HTMLPreElement>('[data-testid="player-error-details"]')!;

  it("shows the fixed line, the error's first line and the copy button, as literal text", () => {
    const error = new Error("<b>Boot</b> failed <img src=x>\n    at secret (file.js:1:1)");
    showPlayerFatalError({ kind: "boot", error });
    expect(screen().hidden).toBe(false);
    expect(screen().querySelector("b, img")).toBeNull();
    const lines = [...screen().querySelectorAll("p")].map((line) => line.textContent);
    expect(lines).toEqual(["The game stopped because of an error.", "<b>Boot</b> failed <img src=x>"]);
    expect(copyButton().textContent).toBe("Copy Error Details");
    expect(details().hidden).toBe(true);
    expect(console.error).toHaveBeenCalledWith(expect.any(String), error);
  });

  it("shows the names of assets instead of their ids", () => {
    showPlayerFatalError({ kind: "sceneLoad", error: new Error(`Asset ${SCENE} is not a Scene Layer.`), manifest: { assets } });
    expect(screen().querySelector('[data-testid="player-error-summary"]')!.textContent).toBe('Scene "Second" (Levels/Second.hasset) is not a Scene Layer.');
  });

  it("keeps the first failure on screen", () => {
    showPlayerFatalError({ kind: "sceneLoad", error: new Error("first") });
    showPlayerFatalError({ kind: "worker", error: new Error("second") });
    expect(screen().querySelectorAll("p")[1]!.textContent).toBe("first");
    clearPlayerFatalError();
    expect(screen().hidden).toBe(true);
    showPlayerFatalError({ kind: "worker", error: new Error("again") });
    expect(screen().querySelectorAll("p")[1]!.textContent).toBe("again");
  });

  it("creates the screen on a page without the element", () => {
    document.body.innerHTML = '<div id="player-root"></div>';
    showPlayerFatalError({ kind: "boot", error: new Error("No manifest") });
    expect(document.querySelector("#player-root > [data-testid='player-error'] [data-testid='player-error-copy']")).not.toBeNull();
  });

  it("copies the report, says Copied and then restores the label", async () => {
    vi.useFakeTimers();
    showPlayerFatalError({ kind: "sceneLoad", error: new Error("Scene broke"), sceneGuid: "scene-9" });
    copyButton().click();
    // The write starts inside the click, before any await.
    expect(writeText).toHaveBeenCalledOnce();
    const report = String(writeText.mock.calls[0]![0]);
    expect(report).toMatch(/^The game stopped because of an error\.\n/);
    expect(report).toContain("Scene: scene-9\nError: Scene broke\n");
    expect(report).toBe(details().textContent);
    await vi.waitFor(() => expect(copyButton().textContent).toBe("Copied"));
    vi.advanceTimersByTime(2000);
    expect(copyButton().textContent).toBe("Copy Error Details");
  });

  it("falls back to a selection copy when the Clipboard API refuses", async () => {
    writeText.mockRejectedValue(new DOMException("Denied", "NotAllowedError"));
    let copied = "";
    const execCommand = vi.fn(() => { copied = document.querySelector("textarea")!.value; return true; });
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    showPlayerFatalError({ kind: "worker", error: "Worker stopped" });
    copyButton().click();
    await vi.waitFor(() => expect(copyButton().textContent).toBe("Copied"));
    expect(execCommand).toHaveBeenCalledWith("copy");
    expect(copied).toBe(details().textContent);
    expect(document.querySelector("textarea")).toBeNull();
    expect(details().hidden).toBe(true);
  });

  it("copies by selection alone when there is no Clipboard API", async () => {
    Reflect.deleteProperty(navigator, "clipboard");
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
    showPlayerFatalError({ kind: "boot", error: new Error("Offline") });
    copyButton().click();
    expect(execCommand).toHaveBeenCalledWith("copy");
    await vi.waitFor(() => expect(copyButton().textContent).toBe("Copied"));
  });

  it("says Copy Failed and reveals the report when nothing can copy", async () => {
    writeText.mockRejectedValue(new Error("Denied"));
    Object.defineProperty(document, "execCommand", { configurable: true, value: vi.fn(() => false) });
    showPlayerFatalError({ kind: "sceneLoad", error: new Error("Scene broke") });
    copyButton().click();
    await vi.waitFor(() => expect(copyButton().textContent).toBe("Copy Failed"));
    expect(details().hidden).toBe(false);
    expect(details().textContent).toContain("Error: Scene broke\n");
  });
});
