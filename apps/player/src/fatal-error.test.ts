// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearPlayerFatalError, formatPlayerCrashReport, showPlayerFatalError } from "./fatal-error";

const environment = {
  engineVersion: "1.2.3",
  userAgent: "TestAgent/1.0",
  crossOriginIsolated: true,
  time: new Date("2026-12-16T10:20:30.000Z"),
};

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
