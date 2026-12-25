// #if WITH_MOBILE
import { registerPlugin, type PluginListenerHandle } from "@capacitor/core";

/** What the native shell reports of the device (`HostDeviceState`), each null where it cannot tell. */
export interface NativeDeviceState {
  thermal?: string | null;
  lowPowerMode?: boolean | null;
  batteryLevel?: number | null;
  charging?: boolean | null;
}

/** What the iOS app process knows of its web view's process; times as `Date.now()`. */
export interface NativeWebProcess {
  launchedAt?: number;
  terminatedAt?: number | null;
  active?: boolean | null;
}

export interface BabylonSlateDeviceStatePlugin {
  read(): Promise<NativeDeviceState>;
  /** Keeps the screen from turning off by itself (`on`), or lets it again. */
  setKeepAwake(options: { on: boolean }): Promise<void>;
  /** iOS only. */
  webProcess(): Promise<NativeWebProcess>;
  /** iOS: the thermal state or Low Power Mode changed. Android sends none: its readers poll. */
  addListener(event: "deviceStateChanged", listener: (state: NativeDeviceState) => void): Promise<PluginListenerHandle>;
}

let plugin: BabylonSlateDeviceStatePlugin | null = null;

/**
 * The iOS and Android shells' device state plugin, in a holder: a Capacitor plugin answers every property, `then`
 * included, so a promise must never resolve to one.
 */
export function nativeDeviceState(): { plugin: BabylonSlateDeviceStatePlugin } {
  plugin ??= registerPlugin<BabylonSlateDeviceStatePlugin>("BabylonSlateDeviceState");
  return { plugin };
}
// #endif
