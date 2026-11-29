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

function tracker() {
  const posted: ControlMessage[] = [];
  let stopped = false;
  const sources = createPlaySourceTracker({
    options: {} as PlaySessionOptions,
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
