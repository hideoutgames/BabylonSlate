import UIKit
import Capacitor

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        if window == nil {
            window = UIWindow(windowScene: windowScene)
            window?.rootViewController = BabylonSlateBridgeViewController()
        }
        correctHiddenKeyboardFrames()
        window?.makeKeyAndVisible()
        disableWebViewBounce()
        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        disableWebViewBounce()
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }

    /// WebKit shortens `window.visualViewport` by the last keyboard frame UIKit sent whenever that frame has a height in
    /// the window. A hidden keyboard is an empty strip along the bottom edge of the screen. When the app starts on an
    /// upright iPad the screen is still portrait, so that edge is a side of the landscape-only window: the strip is as
    /// high as the window, the page reads a visual viewport 0 px high and menus open off screen. Turning the iPad sends
    /// no new frame, so each such strip is followed by the same one along the window's own bottom edge.
    private func correctHiddenKeyboardFrames() {
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(keyboardFrameChanged), name: name, object: nil)
        }
    }

    @objc private func keyboardFrameChanged(_ notification: Notification) {
        guard let window = window,
              let end = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect else { return }
        let onScreen = end.intersection(window.screen.bounds)
        guard !onScreen.isNull, onScreen.isEmpty,
              window.convert(onScreen, from: window.screen.coordinateSpace).height > 0 else { return }
        // Later, so that WebKit has already read the frame this replaces.
        DispatchQueue.main.async {
            let bounds = window.bounds
            let bottomEdge = CGRect(x: bounds.minX, y: bounds.maxY, width: bounds.width, height: 0)
            var userInfo = notification.userInfo ?? [:]
            userInfo[UIResponder.keyboardFrameEndUserInfoKey] = window.convert(bottomEdge, to: window.screen.coordinateSpace)
            NotificationCenter.default.post(
                name: UIResponder.keyboardDidChangeFrameNotification, object: notification.object, userInfo: userInfo)
        }
    }

    /// WKWebView rubber-band is independent of CSS overflow; disable it for the app shell.
    private func disableWebViewBounce() {
        DispatchQueue.main.async {
            guard let root = self.window?.rootViewController as? CAPBridgeViewController,
                  let scrollView = root.webView?.scrollView else { return }
            scrollView.bounces = false
            scrollView.alwaysBounceVertical = false
            scrollView.alwaysBounceHorizontal = false
        }
    }
}
