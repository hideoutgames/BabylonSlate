import AVFoundation
import Capacitor
import Foundation

@objc(BabylonSlateAudioLifecyclePlugin)
public class BabylonSlateAudioLifecyclePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BabylonSlateAudioLifecyclePlugin"
    public let jsName = "BabylonSlateAudioLifecycle"
    public let pluginMethods: [CAPPluginMethod] = []

    override public func load() {
        do {
            let session = AVAudioSession.sharedInstance()
            try session.setCategory(.playback, mode: .default, options: [.mixWithOthers])
            try session.setActive(true)
        } catch {
            print("BabylonSlateAudioLifecycle: session setup failed", error.localizedDescription)
        }

        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleInterruption(_:)),
            name: AVAudioSession.interruptionNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleRouteChange(_:)),
            name: AVAudioSession.routeChangeNotification,
            object: nil
        )
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    @objc func handleInterruption(_ notification: Notification) {
        guard let userInfo = notification.userInfo,
              let typeValue = userInfo[AVAudioSessionInterruptionTypeKey] as? UInt,
              let type = AVAudioSession.InterruptionType(rawValue: typeValue) else {
            return
        }

        if type == .began {
            // iOS posts this "began" late, for an app it suspended, and never follows it with "ended":
            // the session is not interrupted any more, so forwarding it would keep audio paused.
            if wasSuspended(userInfo) {
                return
            }
            notifyListeners("audioInterruption", data: ["type": "began"])
            return
        }

        var shouldResume = false
        if let optionsValue = userInfo[AVAudioSessionInterruptionOptionKey] as? UInt {
            let options = AVAudioSession.InterruptionOptions(rawValue: optionsValue)
            shouldResume = options.contains(.shouldResume)
        }
        if shouldResume {
            // The system deactivates the session for the interruption; resuming needs it back.
            do {
                try AVAudioSession.sharedInstance().setActive(true)
            } catch {
                print("BabylonSlateAudioLifecycle: session reactivation failed", error.localizedDescription)
            }
        }
        notifyListeners("audioInterruption", data: [
            "type": "ended",
            "shouldResume": shouldResume,
        ])
    }

    /// The deployment target (iOS 17) has the reason key, which replaced the deprecated "was suspended" flag.
    private func wasSuspended(_ userInfo: [AnyHashable: Any]) -> Bool {
        guard let reasonValue = userInfo[AVAudioSessionInterruptionReasonKey] as? UInt else {
            return false
        }
        return AVAudioSession.InterruptionReason(rawValue: reasonValue) == .appWasSuspended
    }

    @objc func handleRouteChange(_ notification: Notification) {
        var reason = -1
        if let userInfo = notification.userInfo,
           let number = userInfo[AVAudioSessionRouteChangeReasonKey] as? NSNumber {
            reason = number.intValue
        }
        notifyListeners("audioRouteChange", data: ["reason": reason])
    }
}
