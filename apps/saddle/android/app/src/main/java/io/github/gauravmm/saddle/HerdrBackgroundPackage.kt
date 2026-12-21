package io.github.gauravmm.saddle

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager

class HerdrBackgroundPackage : ReactPackage {
  @Suppress("OVERRIDE_DEPRECATION")
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(
      SaddleBrowserModule(reactContext),
      SaddleDeviceModule(reactContext),
      SaddleLaunchScreenModule(reactContext),
      ClipboardAttachmentModule(reactContext),
      ComposerFontModule(reactContext),
      CredentialVaultModule(reactContext),
      HerdrBackgroundModule(reactContext),
      HerdrVolumeKeysModule(reactContext),
      PerformanceTraceModule(reactContext),
    )

  override fun createViewManagers(
    reactContext: ReactApplicationContext,
  ): List<ViewManager<*, *>> = emptyList()
}
