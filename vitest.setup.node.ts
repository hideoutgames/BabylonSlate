/**
 * Vitest setup for the node project: every snapshot publisher a test creates checks each publish against a
 * whole-World pass, and a test fails when any published frame differed. A difference means some World change
 * reached no `WorldChangeObserver` or `RenderSlotObserver` notification: fix the notifier, not the check.
 * Every Scene Layer layout made in part is compared with a whole one in the same way: a difference means an element's
 * layout reads something of another actor that `KeptOverlayLayout.update` does not follow.
 * Imports only the switch modules, so test files that never build a runtime pay nothing.
 */
import { afterAll, afterEach, expect } from "vitest";
import { layoutUpdateVerification, resetLayoutUpdateVerification, verifyLayoutUpdates } from "./packages/runtime/src/scene-layer-layout-verification";
import {
  resetSnapshotPublishVerification,
  snapshotPublishVerification,
  verifySnapshotPublishes,
} from "./packages/runtime/src/snapshot-verification";

verifySnapshotPublishes(true);
verifyLayoutUpdates(true);

function expectNoMismatch(): void {
  const { mismatches, samples } = snapshotPublishVerification();
  resetSnapshotPublishVerification();
  const layouts = layoutUpdateVerification(), differed = layouts.mismatches, differences = layouts.samples.join("\n");
  resetLayoutUpdateVerification();
  expect(mismatches, `Snapshot publishes differed from a whole-World pass:\n${samples.join("\n")}`).toBe(0);
  expect(differed, `Scene Layer layouts made in part differed from a whole one:\n${differences}`).toBe(0);
}

afterEach(expectNoMismatch);
afterAll(expectNoMismatch);
