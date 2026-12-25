import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getPlatform = vi.fn(() => "ios");
const native = {
  read: vi.fn<() => Promise<unknown>>(),
  webProcess: vi.fn<() => Promise<unknown>>(),
  setKeepAwake: vi.fn<(options: { on: boolean }) => Promise<void>>(async () => {}),
  addListener: vi.fn<(event: string, listener: (state: unknown) => void) => Promise<{ remove: () => Promise<void> }>>(),
};
vi.mock("@capacitor/core", () => ({
  Capacitor: { getPlatform: () => getPlatform() },
  // As Capacitor's proxy: every property is a method, `then` included.
  registerPlugin: () => new Proxy(native, { get: (target, name) => Reflect.get(target, name) ?? (() => Promise.reject(new Error("not implemented"))) }),
}));
(globalThis as { Capacitor?: unknown }).Capacitor = { getPlatform: () => getPlatform() };

const { getHostDeviceState, getHostWebProcess, holdScreenAwake, onHostDeviceStateChange } = await import("./device-state");

beforeEach(() => {
  getPlatform.mockReturnValue("ios");
  native.read.mockReset();
  native.setKeepAwake.mockClear();
  native.addListener.mockReset();
  const mainFrame: { parent?: unknown } = {};
  mainFrame.parent = mainFrame;
  vi.stubGlobal("window", mainFrame);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe("host device state", () => {
  it("reads the native shell's state, and an unknown value as not known", async () => {
    native.read.mockResolvedValueOnce({ thermal: "serious", lowPowerMode: false, batteryLevel: 0.5, charging: true });
    expect(await getHostDeviceState()).toEqual({ thermal: "serious", lowPowerMode: false, batteryLevel: 0.5, charging: true });
    native.read.mockResolvedValueOnce({ thermal: "molten", lowPowerMode: true, batteryLevel: -1, charging: null });
    expect(await getHostDeviceState()).toEqual({ thermal: null, lowPowerMode: true, batteryLevel: null, charging: null });
  });

  it("reports nothing in a browser, in a frame, or from a shell without the plugin", async () => {
    native.read.mockRejectedValueOnce(new Error("not implemented"));
    expect(await getHostDeviceState()).toBeNull();
    native.read.mockClear();
    getPlatform.mockReturnValue("web");
    expect(await getHostDeviceState()).toBeNull();
    getPlatform.mockReturnValue("ios");
    vi.stubGlobal("window", { parent: {} });
    expect(await getHostDeviceState()).toBeNull();
    expect(native.read).not.toHaveBeenCalled();
  });

  it("tells when the system ended the page's process, and nothing from a shell that cannot", async () => {
    native.webProcess.mockResolvedValueOnce({ launchedAt: 1_000, terminatedAt: 5_000, active: true });
    expect(await getHostWebProcess()).toEqual({ launchedAt: 1_000, terminatedAt: 5_000, active: true });
    native.webProcess.mockResolvedValueOnce({ launchedAt: 1_000, terminatedAt: null, active: null });
    expect(await getHostWebProcess()).toEqual({ launchedAt: 1_000, terminatedAt: null, active: null });
    native.webProcess.mockRejectedValueOnce(new Error("not implemented"));
    expect(await getHostWebProcess()).toBeNull();
  });

  it("hands on the shell's change events until unsubscribed", async () => {
    let send!: (state: unknown) => void;
    const remove = vi.fn(async () => {});
    native.addListener.mockImplementation(async (event, listener) => {
      expect(event).toBe("deviceStateChanged");
      send = listener;
      return { remove };
    });
    const seen: unknown[] = [];
    const stop = onHostDeviceStateChange((state) => seen.push(state.thermal));
    await vi.waitFor(() => expect(send).toBeTypeOf("function"));
    send({ thermal: "fair", lowPowerMode: false });
    stop();
    send({ thermal: "critical", lowPowerMode: false });
    expect(seen).toEqual(["fair"]);
    await vi.waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  });
});

describe("holdScreenAwake", () => {
  function wakeLockHost() {
    const sentinels: { released: boolean; release: () => Promise<void> }[] = [];
    const listeners = new Set<() => void>();
    vi.stubGlobal("navigator", { wakeLock: { request: vi.fn(async () => {
      const sentinel = { released: false, release: async () => { sentinel.released = true; } };
      sentinels.push(sentinel);
      return sentinel;
    }) } });
    vi.stubGlobal("document", {
      visibilityState: "visible",
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    });
    return { sentinels, shown: () => { for (const listener of listeners) listener(); } };
  }

  it("holds a Screen Wake Lock, takes it again after the page was hidden, and lets go of the one it holds", async () => {
    const host = wakeLockHost();
    const release = await holdScreenAwake();
    host.sentinels[0]!.released = true;
    host.shown();
    await vi.waitFor(() => expect(host.sentinels).toHaveLength(2));
    await Promise.resolve();
    release();
    expect(host.sentinels[1]!.released).toBe(true);
    host.shown();
    expect(host.sentinels).toHaveLength(2);
    expect(native.setKeepAwake).not.toHaveBeenCalled();
  });

  it("uses the native idle timer where the web view has no lock, until the last hold is released", async () => {
    vi.stubGlobal("navigator", {});
    const first = await holdScreenAwake();
    const second = await holdScreenAwake();
    first();
    first();
    expect(native.setKeepAwake.mock.calls.map(([options]) => options.on)).toEqual([true, true]);
    second();
    expect(native.setKeepAwake).toHaveBeenLastCalledWith({ on: false });
  });
});
