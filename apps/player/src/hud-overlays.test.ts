// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { audioStats } from "@haptic/render";
import { mountPlayerDebuggerOverlays, mountPreviewAudioHint } from "./hud";

describe("mountPlayerDebuggerOverlays", () => {
  it("shows the occlusion overlay's caption while showocclusion is on, its canvas only while culling, and removes it when off", () => {
    let frame: FrameRequestCallback | undefined;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { frame = callback; return 1; });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    // jsdom has no 2D context; the overlay draws nothing then, and its caption still shows.
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    let overlay: ReturnType<NonNullable<Parameters<typeof mountPlayerDebuggerOverlays>[1]["occlusionOverlay"]>> = {
      buffer: { width: 2, height: 1, depth: new Float32Array([4, Infinity]) }, text: "occlusion culled 3/9, 1 occluders",
    };
    const parent = document.createElement("div");
    const stop = mountPlayerDebuggerOverlays(parent, { bundleDebugger: true, occlusionOverlay: () => overlay });
    const element = () => parent.querySelector<HTMLElement>("[data-testid=occlusion-debug-overlay]");
    frame!(0);
    expect(element()?.textContent).toBe("occlusion culled 3/9, 1 occluders");
    expect(element()?.querySelector("canvas")?.style.display).toBe("block");
    overlay = { buffer: null, text: "occlusion culling off" };
    frame!(0);
    expect(element()?.textContent).toBe("occlusion culling off");
    expect(element()?.querySelector("canvas")?.style.display).toBe("none");
    overlay = null;
    frame!(0);
    expect(element()).toBeNull();
    stop();
    vi.restoreAllMocks();
  });
});

describe("the audio hint", () => {
  let frame: FrameRequestCallback | undefined;
  const step = () => frame!(0);
  const hint = (parent: HTMLElement) => parent.querySelector<HTMLElement>("[data-testid=play-audio-unlock-hint]");
  const waiting = () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => { frame = callback; return 1; });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    Object.assign(audioStats, { queued: 1, unlocked: false });
  };
  afterEach(() => { vi.restoreAllMocks(); Object.assign(audioStats, { queued: 0, unlocked: false }); });

  it("shows over a Preview Build while its sounds wait, and goes once they may play", () => {
    waiting();
    const parent = document.createElement("div");
    const stop = mountPreviewAudioHint(parent);
    step();
    expect(hint(parent)?.textContent).toBe("Click or Press a Key for Sound");
    // A click on it is the game's, which starts the sound.
    expect(hint(parent)?.style.pointerEvents).toBe("none");
    audioStats.unlocked = true;
    step();
    expect(hint(parent)).toBeNull();
    audioStats.unlocked = false;
    step();
    stop();
    expect(hint(parent)).toBeNull();
  });

  it("never shows in an exported game, one with Bundle Debugger included", () => {
    waiting();
    const parent = document.createElement("div");
    const stop = mountPlayerDebuggerOverlays(parent, { bundleDebugger: true });
    step();
    expect(parent.textContent).not.toMatch(/sound|audio to|enable/i);
    expect(hint(parent)).toBeNull();
    stop();
  });
});
