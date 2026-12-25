package com.gauravmanek.saddle

import android.os.Handler
import android.os.Looper
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

class SaddleDeviceModule(context: ReactApplicationContext) : ReactContextBaseJavaModule(context) {
  private val handler = Handler(Looper.getMainLooper())

  override fun getName(): String = "WhipDevice"

  @ReactMethod fun presentationSize(promise: Promise) {
    handler.post { promise.resolve((reactApplicationContext.currentActivity as? MainActivity)?.externalViewport?.size()) }
  }

  @ReactMethod fun motionState(promise: Promise) {
    handler.post { promise.resolve((reactApplicationContext.currentActivity as? MainActivity)?.externalViewport?.motionState()) }
  }

  @ReactMethod fun configureMotion(enabled: Boolean, sensitivity: Int, requestPermission: Boolean) {
    handler.post { (reactApplicationContext.currentActivity as? MainActivity)?.externalViewport?.configureMotion(enabled, sensitivity, requestPermission) }
  }

  @ReactMethod fun setMotionBottom(angle: Double?) {
    handler.post { (reactApplicationContext.currentActivity as? MainActivity)?.externalViewport?.setBottom(angle?.toInt()) }
  }
}
