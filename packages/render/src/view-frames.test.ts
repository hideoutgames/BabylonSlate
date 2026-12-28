import { describe, expect, it, vi } from "vitest";
import { ViewFrames } from "./view-frames";

describe("ViewFrames", () => {
  it("runs a callback once, with the next drawn frame's time, and what it asks for in the frame after", () => {
    const requested = vi.fn(), ran: string[] = [];
    const frames = new ViewFrames(requested);
    frames.request((time) => {
      ran.push(`first ${time}`);
      frames.request((later) => ran.push(`second ${later}`));
    });
    expect(ran).toEqual([]);
    frames.run(100);
    expect(ran).toEqual(["first 100"]);
    frames.run(133);
    frames.run(166);
    expect(ran).toEqual(["first 100", "second 133"]);
    // An idle view is told of each, so it does not leave them to a half-rate slot.
    expect(requested).toHaveBeenCalledTimes(2);
  });

  it("never runs a cancelled callback, one cancelled by an earlier callback of its frame included", () => {
    const frames = new ViewFrames(() => {});
    const cancelled = vi.fn(), kept = vi.fn();
    frames.cancel(frames.request(cancelled));
    let id = 0;
    frames.request(() => frames.cancel(id));
    id = frames.request(cancelled);
    frames.request(kept);
    frames.run(16);
    expect(cancelled).not.toHaveBeenCalled();
    expect(kept).toHaveBeenCalledExactlyOnceWith(16);
  });

  it("does not run a frame's callbacks again after one throws", () => {
    const frames = new ViewFrames(() => {});
    const fail = vi.fn(() => { throw new Error("step failed"); });
    frames.request(fail);
    expect(() => frames.run(16)).toThrow("step failed");
    frames.run(33);
    expect(fail).toHaveBeenCalledOnce();
  });
});
