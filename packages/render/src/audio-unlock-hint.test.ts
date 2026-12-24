import { afterEach, describe, expect, it, vi } from "vitest";
import { audioUnlockHint, unlockAudioOnUserActivation } from "./audio-unlock-hint";

/** An event target that records its listeners and dispatches plain objects to them. */
function target() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  return {
    listeners,
    addEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      if (typeof fn !== "function") return;
      const set = listeners.get(type) ?? new Set();
      set.add(fn as (event: unknown) => void);
      listeners.set(type, set);
    },
    removeEventListener: (type: string, fn: EventListenerOrEventListenerObject) => {
      listeners.get(type)?.delete(fn as (event: unknown) => void);
    },
    fire(type: string, event: Record<string, unknown> = {}) {
      for (const fn of listeners.get(type) ?? []) fn({ type, ...event });
    },
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("unlockAudioOnUserActivation", () => {
  it("unlocks on the pointer and touch events browsers count as activation, and on a key press anywhere in the page", () => {
    const canvas = target();
    const page = target();
    const unlocks: string[] = [];
    const release = unlockAudioOnUserActivation(async () => { unlocks.push("unlock"); }, { pointer: canvas, keys: page });
    for (const type of ["pointerdown", "pointerup", "touchstart", "touchend"]) canvas.fire(type);
    page.fire("keydown", { key: "a", repeat: false });
    expect(unlocks).toHaveLength(5);
    // Only the canvas takes pointers: a click elsewhere in the editor is not the game's.
    page.fire("pointerdown");
    expect(unlocks).toHaveLength(5);
    release();
    expect(canvas.count() + page.count()).toBe(0);
  });

  it("ignores a held key's repeats and Escape, which browsers do not count as activation", () => {
    const page = target();
    let unlocks = 0;
    unlockAudioOnUserActivation(async () => { unlocks++; }, { pointer: target(), keys: page });
    page.fire("keydown", { key: "ArrowUp", repeat: true });
    page.fire("keydown", { key: "Escape", repeat: false });
    expect(unlocks).toBe(0);
  });

  it("reports a refused unlock once, retries on every later gesture, and reports again only after one succeeded", async () => {
    const page = target();
    const failures: string[] = [];
    let refuse = true;
    unlockAudioOnUserActivation(async () => { if (refuse) throw new Error("not allowed"); },
      { pointer: target(), keys: page, onFailure: (error) => failures.push(String(error)) });
    for (let index = 0; index < 4; index++) { page.fire("keydown", { key: "a" }); await settle(); }
    expect(failures).toEqual(["Error: not allowed"]);
    refuse = false;
    page.fire("keydown", { key: "a" });
    await settle();
    refuse = true;
    page.fire("keydown", { key: "a" });
    await settle();
    expect(failures).toEqual(["Error: not allowed", "Error: not allowed"]);
  });

  it("never throws or leaves a rejection when no failure handler is given", async () => {
    const page = target();
    unlockAudioOnUserActivation(async () => { throw new Error("not allowed"); }, { pointer: target(), keys: page });
    expect(() => page.fire("keydown", { key: "a" })).not.toThrow();
    await settle();
  });
});

describe("audioUnlockHint", () => {
  afterEach(() => vi.unstubAllGlobals());
  const waiting = { queued: 2, unlocked: false };

  it("shows only while sounds wait for the browser", () => {
    expect(audioUnlockHint({ queued: 0, unlocked: false })).toBeNull();
    expect(audioUnlockHint({ queued: 2, unlocked: true })).toBeNull();
    expect(audioUnlockHint(waiting)).toBe("Click or Press a Key for Sound");
  });

  it("asks for a tap where a finger is the main pointer", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(pointer: coarse)" }));
    expect(audioUnlockHint(waiting)).toBe("Tap for Sound");
  });
});
