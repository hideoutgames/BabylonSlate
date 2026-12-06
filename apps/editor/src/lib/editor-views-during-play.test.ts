import { expect, it } from "vitest";
import type { AbstractEngine } from "@babylonjs/core/Engines/abstractEngine";
import { keepEditorViewsForPlay, watchEditorViewsContextLoss } from "./editor-views-during-play";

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

it("keeps the editor's views unless Drop Editor World During Simulation And Play is on", () => {
  expect(keepEditorViewsForPlay(engine(), false)).toBe(true);
  expect(keepEditorViewsForPlay(engine(), true)).toBe(false);
});

it("releases them without an Engine, on an Engine whose context is lost, and on one that lost it before, once restored", () => {
  expect(keepEditorViewsForPlay(null, false)).toBe(false);
  const lost = engine();
  lost._contextWasLost = true;
  expect(keepEditorViewsForPlay(lost, false)).toBe(false);

  const restored = engine();
  const unwatch = watchEditorViewsContextLoss(restored);
  restored.loseContext();
  restored.restoreContext();
  expect(keepEditorViewsForPlay(restored, false)).toBe(false);
  unwatch();
  // A loss nobody watched for is known only while it lasts.
  const unwatched = engine();
  unwatched.loseContext();
  unwatched.restoreContext();
  expect(keepEditorViewsForPlay(unwatched, false)).toBe(true);
});
