import Capacitor
import UIKit

/// The app's screen: Capacitor's web view with the local "Sampl" plugin (see SamplPlugin.swift)
/// and the app's dark background behind it, also where the page has not drawn yet.
class ModMeloViewController: CAPBridgeViewController {
    private static let background = UIColor(red: 0x0d / 255.0, green: 0x0e / 255.0, blue: 0x12 / 255.0, alpha: 1)

    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(SamplPlugin())
        view.backgroundColor = Self.background
        webView?.backgroundColor = Self.background
        webView?.isOpaque = false
        webView?.scrollView.backgroundColor = Self.background
        // the page scrolls its own lists; the whole page does not bounce
        webView?.scrollView.bounces = false
        #if DEBUG
        if #available(iOS 16.4, *) { webView?.isInspectable = true }
        #endif
    }

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
}
