import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CANVAS_RESIZE_HOLD_MS,
  createCanvasResizeGuard,
  waitForCanvasSize,
} from "./canvas-resize-guard";

describe("waitForCanvasSize", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("releases its visibility observer when a hidden canvas is revealed", async () => {
    let check!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: () => void) { check = callback; }
      observe() {}
      disconnect = disconnect;
    });
    const canvas = { clientWidth: 0, clientHeight: 256 } as HTMLCanvasElement;
    let ready = false;
    const pending = waitForCanvasSize(canvas, new AbortController().signal).then(() => { ready = true; });
    await Promise.resolve();
    expect(ready).toBe(false);
    Object.defineProperty(canvas, "clientWidth", { value: 256 });
    check();
    await pending;
    expect(ready).toBe(true);
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("cancels a superseded hidden load and removes its observer", async () => {
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      observe() {}
      disconnect = disconnect;
    });
    const controller = new AbortController();
    const canvas = { clientWidth: 0, clientHeight: 0 } as HTMLCanvasElement;
    const result = expect(waitForCanvasSize(canvas, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    controller.abort();
    await result;
    expect(disconnect).toHaveBeenCalledOnce();
  });
});

describe("createCanvasResizeGuard", () => {
  it("resizes once for a sized canvas and skips an unchanged integer size", () => {
    const resize = vi.fn();
    const apply = createCanvasResizeGuard(resize);
    const canvas = { clientWidth: 640.4, clientHeight: 360.9 };
    apply(canvas);
    apply(canvas);
    apply({ clientWidth: 640.1, clientHeight: 360.2 });
    expect(resize).toHaveBeenCalledTimes(1);
  });

  it("resizes again when the integer size changes", () => {
    const resize = vi.fn();
    const apply = createCanvasResizeGuard(resize);
    apply({ clientWidth: 640, clientHeight: 360 });
    apply({ clientWidth: 800, clientHeight: 360 });
    expect(resize).toHaveBeenCalledTimes(2);
  });

  it("skips a zero-size canvas", () => {
    const resize = vi.fn();
    const apply = createCanvasResizeGuard(resize);
    apply({ clientWidth: 0, clientHeight: 360 });
    apply({ clientWidth: 640, clientHeight: 0 });
    expect(resize).not.toHaveBeenCalled();
  });

  it("resizes a canvas shown again after it had no layout box, at its old size and without a hold", () => {
    const resize = vi.fn();
    const onHoldChange = vi.fn();
    const pending: Array<() => void> = [];
    const apply = createCanvasResizeGuard(resize, { onHoldChange, schedule: (fn) => pending.push(fn), cancel: () => {} });
    apply({ clientWidth: 640, clientHeight: 360 });
    // A hidden dock tab: the view skipped its resizes, so showing it at the same size must resize again.
    apply({ clientWidth: 0, clientHeight: 0 });
    apply({ clientWidth: 640, clientHeight: 360 });
    expect(resize).toHaveBeenCalledTimes(2);
    apply({ clientWidth: 640, clientHeight: 360 });
    expect(resize).toHaveBeenCalledTimes(2);
    // Shown at another size: still no drag.
    apply({ clientWidth: 0, clientHeight: 0 });
    apply({ clientWidth: 800, clientHeight: 450 });
    expect(resize).toHaveBeenCalledTimes(3);
    expect(onHoldChange).not.toHaveBeenCalled();
    expect(pending).toHaveLength(0);
  });

  it("holds render across rapid size changes and resumes after the hold", () => {
    expect(CANVAS_RESIZE_HOLD_MS).toBe(80);
    const resize = vi.fn();
    const onHoldChange = vi.fn();
    const pending = new Map<number, () => void>();
    let nextId = 1;
    const apply = createCanvasResizeGuard(resize, {
      onHoldChange,
      schedule: (fn) => {
        const id = nextId++;
        pending.set(id, fn);
        return id;
      },
      cancel: (id) => {
        pending.delete(id as number);
      },
    });
    // The first size is no drag: it applies at once, without a hold.
    apply({ clientWidth: 640, clientHeight: 360 });
    expect(resize).toHaveBeenCalledTimes(1);
    expect(onHoldChange).not.toHaveBeenCalled();
    expect(pending.size).toBe(0);

    apply({ clientWidth: 641, clientHeight: 360 });
    expect(resize).toHaveBeenCalledTimes(2);
    expect(onHoldChange.mock.calls).toEqual([[true]]);
    apply({ clientWidth: 642, clientHeight: 360 });
    expect(resize).toHaveBeenCalledTimes(3);
    expect(onHoldChange.mock.calls).toEqual([[true]]);
    expect(pending.size).toBe(1);

    for (const fn of pending.values()) fn();
    pending.clear();
    expect(onHoldChange).toHaveBeenLastCalledWith(false);
    expect(resize).toHaveBeenCalledTimes(4);
    apply.dispose();
  });

  it("cancels a pending resume when disposed", () => {
    const resize = vi.fn();
    const onHoldChange = vi.fn();
    const pending = new Map<number, () => void>();
    let nextId = 1;
    const apply = createCanvasResizeGuard(resize, {
      onHoldChange,
      schedule: (fn) => {
        const id = nextId++;
        pending.set(id, fn);
        return id;
      },
      cancel: (id) => {
        pending.delete(id as number);
      },
    });
    apply({ clientWidth: 640, clientHeight: 360 });
    apply({ clientWidth: 800, clientHeight: 360 });
    expect(pending.size).toBe(1);
    apply.dispose();
    expect(pending.size).toBe(0);
    expect(onHoldChange.mock.calls).toEqual([[true]]);
    expect(resize).toHaveBeenCalledTimes(2);
  });
});
