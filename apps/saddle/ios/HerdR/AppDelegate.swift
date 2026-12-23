import UIKit
internal import Expo
import React
import ReactAppDependencyProvider

@main
class AppDelegate: ExpoAppDelegate, ExpoReactNativeFactoryProvider {
  var window: UIWindow?

  var reactNativeDelegate: ExpoReactNativeFactoryDelegate?
  var reactNativeFactory: RCTReactNativeFactory?

  public override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    do {
      try WhipBackup.applySavedPreference()
    } catch {
      NSLog("Could not apply Whip's device backup preference: %@", error.localizedDescription)
    }
#if targetEnvironment(simulator)
    if Bundle.main.bundleIdentifier == "io.github.gauravmm.saddle.e2e" {
      for name in [
        UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification,
        UIResponder.keyboardDidShowNotification, UIResponder.keyboardDidHideNotification,
      ] {
        NotificationCenter.default.addObserver(self, selector: #selector(recordKeyboard(_:)), name: name, object: nil)
      }
    }
#endif
    let requiresDesignCompatibility =
      (Bundle.main.object(forInfoDictionaryKey: "UIDesignRequiresCompatibility") as? Bool) ?? false
    let glassEffectClass = NSClassFromString("UIGlassEffect")
    let isGlassEffectAPIAvailable =
      glassEffectClass?.responds(to: NSSelectorFromString("effectWithStyle:")) ?? false
    NSLog(
      "[LiquidGlass] native capability supported=%@ apiAvailable=%@ designCompatibility=%@",
      String(!requiresDesignCompatibility && isGlassEffectAPIAvailable),
      String(isGlassEffectAPIAvailable),
      String(requiresDesignCompatibility)
    )

    let delegate = ReactNativeDelegate()
    let factory = ExpoReactNativeFactory(delegate: delegate)
    delegate.dependencyProvider = RCTAppDependencyProvider()

    reactNativeDelegate = delegate
    reactNativeFactory = factory

    // ExpoAppSceneDelegate creates the window and starts React Native.
    return super.application(
      application,
      didFinishLaunchingWithOptions: launchOptions
    )
  }
#if targetEnvironment(simulator)
  // Visibility transitions can be shorter than an accessibility snapshot.
  @objc private func recordKeyboard(_ event: Notification) {
    let url = URL.documentsDirectory.appending(path: "keyboard.log")
    // A requested transition can be cancelled when the first responder changes.
    let transition: String
    switch event.name {
    case UIResponder.keyboardWillShowNotification: transition = "willShow"
    case UIResponder.keyboardWillHideNotification: transition = "willHide"
    case UIResponder.keyboardDidShowNotification: transition = "show"
    case UIResponder.keyboardDidHideNotification: transition = "hide"
    default: return
    }
    do {
      let data = Data((transition + "\n").utf8)
      if !FileManager.default.fileExists(atPath: url.path) {
        try data.write(to: url)
        return
      }
      let file = try FileHandle(forWritingTo: url)
      defer { try? file.close() }
      try file.seekToEnd()
      try file.write(contentsOf: data)
    } catch {
      NSLog("Keyboard test recording failed: %@", error.localizedDescription)
    }
  }
#endif
}

class ReactNativeDelegate: ExpoReactNativeFactoryDelegate {
  override func customize(_ rootView: UIView) {
    super.customize(rootView)
    // Keep the launch artwork visible while the React surface starts.
    if let rootView = rootView as? RCTSurfaceHostingProxyRootView,
      let launchView = UIStoryboard(name: "LaunchScreen", bundle: nil)
        .instantiateInitialViewController()?.view
    {
      rootView.disableActivityIndicatorAutoHide(true)
      rootView.loadingView = launchView
    }
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    bridge.bundleURL ?? bundleURL()
  }

  override func bundleURL() -> URL? {
#if WHIP_EMBEDDED_BUNDLE
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#elseif DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: ".expo/.virtual-metro-entry")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
