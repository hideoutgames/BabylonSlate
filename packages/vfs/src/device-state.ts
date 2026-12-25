import { isMobilePlatform } from "./platform";
import type { NativeDeviceState } from "./device-state-mobile";

/** How hot the device runs, coolest first, in iOS's four steps (`ProcessInfo.ThermalState`); Android's seven map onto them. */
export const THERMAL_STATES = ["nominal", "fair", "serious", "critical"] as const;
export type ThermalState = (typeof THERMAL_STATES)[number];

/**
 * What slows a device down by itself: its thermal state, Low Power Mode and battery, read from the native shell beside
 * its memory counters (`device-memory.ts`). For diagnosis only. Each is null where the host cannot tell.
 */
export interface HostDeviceState {
  thermal: ThermalState | null;
  lowPowerMode: boolean | null;
  /** 0 to 1. */
  batteryLevel: number | null;
  /** On external power, a full battery included. */
  charging: boolean | null;
}

/** The app's main frame of a native shell: the bridge never answers any other frame (`device-memory.ts`). */
function hasNativeShell(): boolean {
  return isMobilePlatform() && window.parent === window;
}

function hostDeviceState(native: NativeDeviceState): HostDeviceState | null {
  const state: HostDeviceState = {
    thermal: THERMAL_STATES.find((entry) => entry === native.thermal) ?? null,
    lowPowerMode: typeof native.lowPowerMode === "boolean" ? native.lowPowerMode : null,
    batteryLevel: typeof native.batteryLevel === "number" && native.batteryLevel >= 0 ? native.batteryLevel : null,
    charging: typeof native.charging === "boolean" ? native.charging : null,
  };
  return Object.values(state).some((value) => value !== null) ? state : null;
}

/** The device's state now; null where no native shell reports it (a browser, the desktop app). */
export async function getHostDeviceState(): Promise<HostDeviceState | null> {
  if (!hasNativeShell()) return null;
  try {
    return hostDeviceState(await (await import("./device-state-mobile")).nativeDeviceState().plugin.read());
  } catch {
    // A shell without the plugin.
    return null;
  }
}

/**
 * Whether the system ended the page's own process, which the iOS app outlives (it reloads the page): known only to the
 * app process, so it is forgotten with it. Times as `Date.now()`.
 */
export interface HostWebProcess {
  /** When the app process started. */
  launchedAt: number;
  /** When the system last ended the web view's process under it; null when it never did. */
  terminatedAt: number | null;
  /** Whether the app was in front then. */
  active: boolean | null;
}

/** Null where no shell tells (a browser, the desktop app, Android). */
export async function getHostWebProcess(): Promise<HostWebProcess | null> {
  if (!hasNativeShell()) return null;
  try {
    const native = await (await import("./device-state-mobile")).nativeDeviceState().plugin.webProcess();
    if (typeof native.launchedAt !== "number") return null;
    return {
      launchedAt: native.launchedAt,
      terminatedAt: typeof native.terminatedAt === "number" ? native.terminatedAt : null,
      active: typeof native.active === "boolean" ? native.active : null,
    };
  } catch {
    // A shell without it.
    return null;
  }
}

/** Calls `listener` as the thermal state or Low Power Mode changes, where the shell tells; returns the unsubscribe. */
export function onHostDeviceStateChange(listener: (state: HostDeviceState) => void): () => void {
  if (!hasNativeShell()) return () => {};
  let stopped = false;
  let remove: (() => void) | null = null;
  void (async () => {
    const { plugin } = (await import("./device-state-mobile")).nativeDeviceState();
    const handle = await plugin.addListener("deviceStateChanged", (native) => {
      const state = stopped ? null : hostDeviceState(native);
      if (state) listener(state);
    });
    remove = () => void handle.remove();
    if (stopped) remove();
  })().catch(() => {
    // A shell without the plugin: readers still poll.
  });
  return () => {
    stopped = true;
    remove?.();
  };
}

/** Native holds in place: the idle timer is one switch for the whole app. */
let nativeHolds = 0;

async function holdNatively(): Promise<(() => void) | null> {
  if (!hasNativeShell()) return null;
  try {
    const { plugin } = (await import("./device-state-mobile")).nativeDeviceState();
    await plugin.setKeepAwake({ on: true });
    nativeHolds += 1;
    return () => {
      nativeHolds -= 1;
      if (nativeHolds === 0) void plugin.setKeepAwake({ on: false }).catch(() => {});
    };
  } catch {
    return null;
  }
}

/**
 * Keeps the screen on until the returned function is called: a Screen Wake Lock where the web view grants one, taken
 * again when the page comes back to the front (the browser drops it while hidden), else the native shell's idle timer.
 * Where neither is there, the screen turns off as the system decides.
 */
export async function holdScreenAwake(): Promise<() => void> {
  const wakeLock = typeof navigator === "undefined" ? undefined : navigator.wakeLock as WakeLock | undefined;
  let sentinel: WakeLockSentinel | null = null;
  try {
    sentinel = await wakeLock?.request("screen") ?? null;
  } catch {
    // Refused (a hidden page, a web view without permission): the native timer, below.
  }
  if (!wakeLock || !sentinel) return once(await holdNatively());
  let released = false;
  const again = () => {
    if (released || document.visibilityState !== "visible" || !sentinel?.released) return;
    wakeLock.request("screen").then((next) => {
      if (released) void next.release();
      else sentinel = next;
    }, () => {});
  };
  document.addEventListener("visibilitychange", again);
  return once(() => {
    released = true;
    document.removeEventListener("visibilitychange", again);
    void sentinel?.release();
  });
}

function once(release: (() => void) | null): () => void {
  let pending = release;
  return () => {
    const run = pending;
    pending = null;
    run?.();
  };
}
