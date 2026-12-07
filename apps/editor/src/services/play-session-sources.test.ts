import { describe, expect, it, vi } from "vitest";
import type { ControlMessage } from "@haptic/bridge";
import type { Text2DGlyphRequest } from "@haptic/core";
import type { EngineHandle } from "@haptic/render";
import type { GameWorkerHost } from "./game-worker-host";
import type { PlaySessionOptions } from "./play-session-types";

const measured = vi.hoisted(() => ({ requests: [] as Text2DGlyphRequest[][], none: false }));
vi.mock("@haptic/render", () => ({
  measureText2DGlyphs: (requests: Text2DGlyphRequest[]) => {
    measured.requests.push(requests);
    if (measured.none) return null;
    return { glyphs: Object.fromEntries(requests.map((request) => [request.stack, [{ [request.ch]: [200, 80, 20] }, {}, {}, {}]])), pixel: {} };
  },
}));

const { createPlaySourceTracker } = await import("./play-session-sources");
const { PlayAssetPreparationError, PlayScriptCompileError } = await import("./play-asset-problems");

function tracker(options: Partial<PlaySessionOptions> = {}) {
  const posted: ControlMessage[] = [];
  let stopped = false;
  const sources = createPlaySourceTracker({
    options: options as PlaySessionOptions,
    handle: {} as EngineHandle,
    worker: () => ({ postControl: (control: ControlMessage) => posted.push(control) }) as unknown as GameWorkerHost,
    runtime: () => null,
    stopped: () => stopped,
    loadControl: () => { throw new Error("unused"); },
  });
  return { sources, posted, stop: () => { stopped = true; } };
}

describe("Play source tracker: 2D Text glyph requests", () => {
  const request: Text2DGlyphRequest = { stack: "Body", pixelSize: 0, ch: "☃", variant: 0 };

  it("measures the glyphs the game worker asked for after the requesting tick and sends them back", async () => {
    measured.requests = []; measured.none = false;
    const { sources, posted } = tracker();
    expect(sources.receive({ type: "requestText2DGlyphs", requests: [request] })).toBe(true);
    // Never inside the tick that asked.
    expect(measured.requests).toEqual([]);
    await vi.waitFor(() => expect(posted).toHaveLength(1));
    expect(measured.requests).toEqual([[request]]);
    expect(posted[0]).toEqual({ type: "loadText2DGlyphs", table: { glyphs: { Body: [{ "☃": [200, 80, 20] }, {}, {}, {}] }, pixel: {} } });
  });

  it("sends nothing when this page measures none, or once Play has stopped", async () => {
    measured.requests = []; measured.none = true;
    const none = tracker();
    none.sources.receive({ type: "requestText2DGlyphs", requests: [request] });
    await vi.waitFor(() => expect(measured.requests).toHaveLength(1));
    await Promise.resolve();
    expect(none.posted).toEqual([]);
    measured.requests = []; measured.none = false;
    const stopped = tracker();
    stopped.sources.receive({ type: "requestText2DGlyphs", requests: [request] });
    stopped.stop();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(measured.requests).toEqual([]);
    expect(stopped.posted).toEqual([]);
  });
});

describe("Play source tracker: failed load requests", () => {
  const widget = { placeholder: false, path: "assets/Widget.class.hasset", header: { guid: "widget", name: "Widget", type: "Class" } };
  const registry = {
    getByGuid: (guid: string) => (guid === "widget" ? widget : undefined),
    getByPath: (path: string) => (path === widget.path ? widget : undefined),
  } as unknown as ConstructorParameters<typeof PlayScriptCompileError>[0];
  const stale = (nodeId: string, message: string) => ({ severity: "error" as const, code: "member.missing_function", message,
    assetGuid: widget.path, graphId: "graph:assets/Widget.class.hasset", nodeId });

  const failedResult = async (error: unknown) => {
    const { sources, posted } = tracker({ acquireAssetSources: vi.fn(async () => { throw error; }) });
    expect(sources.receive({ type: "assetPreload", preloadId: "load-1", ownerId: "rt-1", assetGuids: ["hud"], priority: "gameplay" })).toBe(true);
    await vi.waitFor(() => expect(posted.some((control) => control.type === "assetPreloadResult")).toBe(true));
    return posted.find((control) => control.type === "assetPreloadResult");
  };

  it("reports a compile failure with the requested assets by name and each compile error at its node, never the requester's id", async () => {
    const compile = new PlayScriptCompileError(registry, [
      stale("call-appear", 'Function "Trigger Appear" is not declared'), stale("call-hide", 'Function "Hide" is not declared'),
    ]);
    const reason = 'Class "Widget" does not compile. Function "Trigger Appear" is not declared. 1 more compile error.';
    const error = new PlayAssetPreparationError(`Asset preparation for rt-1 failed: ${compile.message}`,
      { assets: 'Scene Layer "HUD_Main"', reason: compile.message, cause: compile });
    expect(await failedResult(error)).toEqual({
      type: "assetPreloadResult", preloadId: "load-1", success: false, error: reason, assetLabel: 'Scene Layer "HUD_Main"',
      sources: [
        { code: "member.missing_function", message: 'Class "Widget" does not compile. Function "Trigger Appear" is not declared.',
          assetGuid: widget.path, graphId: "graph:assets/Widget.class.hasset", nodeId: "call-appear" },
        { code: "member.missing_function", message: 'Class "Widget" does not compile. Function "Hide" is not declared.',
          assetGuid: widget.path, graphId: "graph:assets/Widget.class.hasset", nodeId: "call-hide" },
      ],
    });
  });

  it("reports any other failure by its own message, without the requester's id", async () => {
    expect(await failedResult(new Error("The Play asset session is closed."))).toEqual({
      type: "assetPreloadResult", preloadId: "load-1", success: false, error: "The Play asset session is closed." });
  });
});
