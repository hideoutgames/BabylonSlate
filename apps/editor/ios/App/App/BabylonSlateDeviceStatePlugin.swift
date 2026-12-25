import Capacitor
import Foundation
import UIKit
import WebKit

/// Notes when iOS ends the web view's process (its memory limit, a crash), then lets Capacitor reload the page as it
/// does by itself. It stands before Capacitor's own navigation delegate and passes every other call on. What it knows
/// lives in this app process, so a page that finds nothing here after a crash knows the whole app was stopped.
final class WebProcessWatch: NSObject, WKNavigationDelegate {
    static let launchedAt = Date()
    /// Written and read on the main thread.
    static private(set) var last: (at: Date, active: Bool)?

    private weak var next: (NSObject & WKNavigationDelegate)?

    init(before next: NSObject & WKNavigationDelegate) {
        self.next = next
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        WebProcessWatch.last = (Date(), UIApplication.shared.applicationState == .active)
        next?.webViewWebContentProcessDidTerminate?(webView)
    }

    override func responds(to selector: Selector!) -> Bool {
        super.responds(to: selector) || next?.responds(to: selector) == true
    }

    override func forwardingTarget(for selector: Selector!) -> Any? { next }
}

/// The device's thermal state, Low Power Mode and battery for the Feature Test Check's report, and the
/// idle timer that keeps the screen on while a check runs where the web view has no Screen Wake Lock.
@objc(BabylonSlateDeviceStatePlugin)
public class BabylonSlateDeviceStatePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BabylonSlateDeviceStatePlugin"
    public let jsName = "BabylonSlateDeviceState"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "read", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setKeepAwake", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "webProcess", returnType: CAPPluginReturnPromise),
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

    /// Times in milliseconds since 1970, as `Date.now()`.
    @objc func webProcess(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            let last = WebProcessWatch.last
            call.resolve([
                "launchedAt": WebProcessWatch.launchedAt.timeIntervalSince1970 * 1000,
                "terminatedAt": last.map { $0.at.timeIntervalSince1970 * 1000 } ?? NSNull(),
                "active": last?.active ?? NSNull(),
            ])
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
