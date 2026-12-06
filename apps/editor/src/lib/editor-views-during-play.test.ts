import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { keepEditorViewsForPlay, watchEditorViewsContextLoss } from "./editor-views-during-play";

const testMode = vi.hoisted(() => ({ enabled: true }));
vi.mock("@haptic/vfs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@haptic/vfs")>()),
  isTestModeEnabled: () => testMode.enabled,
}));

const DESKTOP = { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", maxTouchPoints: 0 };
const IPAD = { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0.1 Safari/605.1.15", maxTouchPoints: 5 };

/** The parts of a Babylon Engine the policy reads: its loss flag and its loss observable. */
function engine() {
  const observers = new Set<() => void>();
  const value = {
    _contextWasLost: false,
    onContextLostObservable: {
      add: (observer: () => void) => { observers.add(observer); return observer; },
      remove: (observer: () => void) => observers.delete(observer),
    },
    loseContext() { this._contextWasLost = true; for (const observer of observers) observer(); },
    restoreContext() { this._contextWasLost = false; },
  };
  return value as typeof value & AbstractEngine;
}

beforeEach(() => { testMode.enabled = true; });
afterEach(() => {
  vi.unstubAllGlobals();
  delete (globalThis as { __hapticForceEditorViewRelease?: boolean }).__hapticForceEditorViewRelease;
});

it("keeps the editor's views on a desktop and releases them on an iPad, which reports a Mac with touch", () => {
  vi.stubGlobal("navigator", DESKTOP);
  expect(keepEditorViewsForPlay(engine())).toBe(true);
  vi.stubGlobal("navigator", IPAD);
  expect(keepEditorViewsForPlay(engine())).toBe(false);
});

it("releases them without an Engine, on an Engine whose context is lost, and on one that lost it before, once restored", () => {
  vi.stubGlobal("navigator", DESKTOP);
  expect(keepEditorViewsForPlay(null)).toBe(false);
  const lost = engine();
  lost._contextWasLost = true;
  expect(keepEditorViewsForPlay(lost)).toBe(false);

  const restored = engine();
  const unwatch = watchEditorViewsContextLoss(restored);
  restored.loseContext();
  restored.restoreContext();
  expect(keepEditorViewsForPlay(restored)).toBe(false);
  unwatch();
  // A loss nobody watched for is known only while it lasts.
  const unwatched = engine();
  unwatched.loseContext();
  unwatched.restoreContext();
  expect(keepEditorViewsForPlay(unwatched)).toBe(true);
});

it("releases them when a test forces the release path, and only in test mode", () => {
  vi.stubGlobal("navigator", DESKTOP);
  (globalThis as { __hapticForceEditorViewRelease?: boolean }).__hapticForceEditorViewRelease = true;
  expect(keepEditorViewsForPlay(engine())).toBe(false);
  testMode.enabled = false;
  expect(keepEditorViewsForPlay(engine())).toBe(true);
});
