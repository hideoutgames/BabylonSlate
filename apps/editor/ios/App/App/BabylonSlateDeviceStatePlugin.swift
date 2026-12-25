import Capacitor
import Foundation
import UIKit

/// The device's thermal state, Low Power Mode and battery for the Feature Test Check's report, and the
/// idle timer that keeps the screen on while a check runs where the web view has no Screen Wake Lock.
@objc(BabylonSlateDeviceStatePlugin)
public class BabylonSlateDeviceStatePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BabylonSlateDeviceStatePlugin"
    public let jsName = "BabylonSlateDeviceState"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKeepAwake", returnType: CAPPluginReturnPromise),
    ]

    override public func load() {
        // iOS posts thermal changes only to a process that has read the state once.
        _ = ProcessInfo.processInfo.thermalState
        for name in [ProcessInfo.thermalStateDidChangeNotification, NSNotification.Name.NSProcessInfoPowerStateDidChange] {
            NotificationCenter.default.addObserver(self, selector: #selector(stateChanged), name: name, object: nil)
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc func read(_ call: CAPPluginCall) {
        DispatchQueue.main.async { call.resolve(self.deviceState()) }
    }

    @objc func setKeepAwake(_ call: CAPPluginCall) {
        let on = call.getBool("on") ?? false
        DispatchQueue.main.async {
            UIApplication.shared.isIdleTimerDisabled = on
            call.resolve()
        }
    }

    /// Posted on any thread; UIDevice is read on the main one.
    @objc private func stateChanged() {
        DispatchQueue.main.async { self.notifyListeners("deviceStateChanged", data: self.deviceState()) }
    }

    private func deviceState() -> [String: Any] {
        let device = UIDevice.current
        // The level and state read as unknown until monitoring is on; it stays on, at no cost worth switching for.
        device.isBatteryMonitoringEnabled = true
        let charging: Any
        switch device.batteryState {
        case .charging, .full: charging = true
        case .unplugged: charging = false
        default: charging = NSNull()
        }
        return [
            "thermal": thermalName(ProcessInfo.processInfo.thermalState) ?? NSNull(),
            "lowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled,
            "batteryLevel": device.batteryLevel < 0 ? NSNull() : Double(device.batteryLevel),
            "charging": charging,
        ]
    }

    private func thermalName(_ state: ProcessInfo.ThermalState) -> String? {
        switch state {
        case .nominal: return "nominal"
        case .fair: return "fair"
        case .serious: return "serious"
        case .critical: return "critical"
        @unknown default: return nil
        }
    }
}
