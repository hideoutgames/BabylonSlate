import { afterEach, expect, it, vi } from "vitest";
import { createDefaultScene } from "@haptic/core";
import type { NavigationPreviewAnswer, NavigationPreviewRequest } from "@haptic/runtime/editor/navigation-preview-worker";
import { createNavigationPreviewHost } from "./navigation-preview-host";

class FakeWorker {
  static last: FakeWorker;
  readonly posted: NavigationPreviewRequest[] = [];
  terminated = false;
  onmessage: (event: { data: NavigationPreviewAnswer }) => void = () => {};
  onerror: (event: { message: string }) => void = () => {};
  constructor() { FakeWorker.last = this; }
  postMessage(request: NavigationPreviewRequest) { this.posted.push(request); }
  terminate() { this.terminated = true; }
}
afterEach(() => { vi.unstubAllGlobals(); });

const input = () => ({ scene: createDefaultScene(), tilemaps: new Map(), tilesets: new Map(), sprites: new Map(), pixelsPerUnit: 100 });

it("gives the worker the Models it asks for, and each request its own answer", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  const host = createNavigationPreviewHost(async (guid) => guid === "rock" ? { source: new Uint8Array([1]), payload: {} as never } : null), worker = FakeWorker.last;
  const first = host.build(input(), { rock: "1" }), second = host.build(input(), { rock: "1" });
  worker.onmessage({ data: { type: "needModel", assetGuid: "rock", revision: "1" } });
  worker.onmessage({ data: { type: "needModel", assetGuid: "gone", revision: "4" } });
  await vi.waitFor(() => expect(worker.posted.slice(2)).toEqual([
    { type: "model", assetGuid: "rock", revision: "1", source: new Uint8Array([1]), payload: {} },
    { type: "model", assetGuid: "gone", revision: "4", source: null, payload: null },
  ]));
  worker.onmessage({ data: { type: "built", id: 1, bytes: null } });
  worker.onmessage({ data: { type: "failed", id: 2, error: "No room" } });
  expect(await first).toBeNull();
  await expect(second).rejects.toThrow("No room");
});

it("ends what waits with the worker, and says why it failed", async () => {
  vi.stubGlobal("Worker", FakeWorker);
  const ended = createNavigationPreviewHost(async () => null), waiting = ended.build(input(), {});
  ended.terminate();
  expect([await waiting, FakeWorker.last.terminated]).toEqual([null, true]);
  const broken = createNavigationPreviewHost(async () => null), lost = broken.build(input(), {});
  FakeWorker.last.onerror({ message: "did not load" });
  await expect(lost).rejects.toThrow("did not load");
  await expect(broken.build(input(), {})).rejects.toThrow("did not load");
});
