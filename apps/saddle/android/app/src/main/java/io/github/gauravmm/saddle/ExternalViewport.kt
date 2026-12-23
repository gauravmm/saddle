package io.github.gauravmm.saddle

import android.app.Activity
import kotlin.math.roundToInt
import android.hardware.display.DisplayManager
import android.util.Log
import android.view.Display
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import android.widget.Toast
import com.facebook.react.bridge.Arguments
import com.facebook.react.uimanager.util.ReactFindViewUtil

/** Activity-scoped routing. Both windows stay on the UI thread and share one session. */
internal class ExternalViewport(private val activity: Activity) :
  DisplayManager.DisplayListener, ViewTreeObserver.OnPreDrawListener {
  private val displays = activity.getSystemService(DisplayManager::class.java)
  private val root get() = activity.window.decorView
  private var presentation: ViewportPresentation? = null
  private var source: View? = null
  private var sourceId = VIEWPORT
  private var dirty = false
  private val preferences = activity.getSharedPreferences("xr-display", Activity.MODE_PRIVATE)
  private var enabled = preferences.getBoolean("tracking", false)
  private var sensitivity = preferences.getInt("sensitivity", 100)
  private var bottomAngle = preferences.getInt("bottomAngle", 0)
  private var status = "stopped"
  private val streaming get() = enabled && status == "streaming"
  private val tracker = XrealTracker(activity) { next ->
    val wasStreaming = streaming
    status = next
    if (wasStreaming != streaming) publishSize()
  }
  private val bottomCrop = { bottomAnchoredCrop(tracker.pitchDegrees(), bottomAngle.toFloat(), sensitivity) }
  private val topCrop = { topAnchoredCrop(tracker.pitchDegrees(), bottomAngle.toFloat(), sensitivity) }

  private val sources = mapOf(TOP_VIEWPORT to topCrop, TALL_VIEWPORT to bottomCrop, VIEWPORT to null)

  private fun isAir() = presentation?.display?.name?.contains("Air 2 Pro", ignoreCase = true) == true

  fun motionState() = Arguments.createMap().apply {
    putBoolean("enabled", enabled)
    putInt("sensitivity", sensitivity)
    putInt("bottomAngle", bottomAngle)
    putString("status", when {
      !enabled -> "stopped"
      !isAir() -> "disconnected"
      else -> status
    })
    if (streaming) tracker.pitchDegrees()?.let { putDouble("pitch", it.toDouble()) }
  }

  fun configureMotion(enable: Boolean, gain: Int, requestPermission: Boolean) {
    enabled = enable
    sensitivity = gain.coerceIn(50, 200)
    preferences.edit().putBoolean("tracking", enabled).putInt("sensitivity", sensitivity).apply()
    if (!enabled) {
      tracker.stop()
      publishSize()
    } else if (isAir() && requestPermission && !streaming) {
      tracker.start(requestPermission = true)
    }
  }

  fun setBottom(angle: Int?) {
    val degrees = angle ?: if (streaming) tracker.pitchDegrees()?.roundToInt() else null
    if (degrees == null) {
      Toast.makeText(activity, "No tracking signal. Try again when tracking resumes.", Toast.LENGTH_SHORT).show()
      return
    }
    val firstCalibration = !preferences.contains("bottomAngle")
    bottomAngle = degrees.coerceIn(-90, 90)
    preferences.edit().putInt("bottomAngle", bottomAngle).apply()
    if (firstCalibration) publishSize()
    if (angle == null) {
      Toast.makeText(activity, "Bottom angle saved at $bottomAngle°", Toast.LENGTH_SHORT).show()
    }
  }

  private val mounted = ReactFindViewUtil.OnMultipleViewsFoundListener { _, _ -> dirty = true }
  private val layout = ViewTreeObserver.OnGlobalLayoutListener {
    if (source == null) dirty = true
  }

  fun size() = presentation?.window?.decorView?.takeIf { it.width > 0 && it.height > 0 }?.let {
    Arguments.createMap().apply {
      putInt("width", it.width)
      putInt("height", it.height)
      putBoolean("tracking", streaming)
      putBoolean("calibrated", preferences.contains("bottomAngle"))
    }
  }

  private fun publishSize() {
    val context = (activity.application as MainApplication).reactHost.currentReactContext ?: return
    if (context.hasActiveReactInstance()) context.emitDeviceEvent("whipPresentationSize", size())
  }

  fun start() {
    displays.registerDisplayListener(this, null)
    refresh()
  }

  fun stop() {
    displays.unregisterDisplayListener(this)
    close()
  }

  override fun onDisplayAdded(displayId: Int) = refresh()
  override fun onDisplayRemoved(displayId: Int) = refresh()
  override fun onDisplayChanged(displayId: Int) = refresh()

  private fun refresh() {
    // Never guess between multiple presentation destinations.
    val display = displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
      .singleOrNull {
        it.isValid && it.displayId != Display.DEFAULT_DISPLAY &&
          it.displayId != root.display?.displayId && it.flags and Display.FLAG_PRIVATE == 0
      }
    if (display?.displayId == presentation?.display?.displayId && presentation?.isShowing == true) return
    close()
    if (display == null || activity.isFinishing || activity.isDestroyed) return

    try {
      val next = ViewportPresentation(activity, display)
      next.setOnDismissListener {
        if (presentation === next) {
          close()
          // Android can dismiss a Presentation when the display metrics change.
          if (display.isValid) refresh()
        }
      }
      next.show()
      presentation = next
      if (enabled && isAir()) tracker.start(requestPermission = false)
      next.window?.decorView?.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
        if (presentation === next) publishSize()
      }
      publishSize()
      dirty = true
      ReactFindViewUtil.addViewsListener(mounted, sources.keys)
      root.viewTreeObserver.addOnGlobalLayoutListener(layout)
      root.viewTreeObserver.addOnPreDrawListener(this)
      root.postInvalidateOnAnimation()
    } catch (error: WindowManager.InvalidDisplayException) {
      Log.w("Whip", "External display disconnected while attaching", error)
    } catch (error: WindowManager.BadTokenException) {
      Log.w("Whip", "Activity window unavailable for presentation", error)
    } catch (error: SecurityException) {
      Log.w("Whip", "Android denied presentation access", error)
    }
  }

  override fun onPreDraw(): Boolean {
    // A changing nativeID can arrive before Fabric attaches the new view. Resolve
    // after mounting, and avoid walking the transcript on every animation frame.
    val current = source
    if (dirty || (current != null && (!current.isAttachedToWindow ||
        current.getTag(com.facebook.react.R.id.view_tag_native_id) != sourceId))) {
      dirty = false
      sourceId = VIEWPORT
      source = sources.keys.firstNotNullOfOrNull { id ->
        ReactFindViewUtil.findView(root, id)?.also { sourceId = id }
      }
      presentation?.setViewport(source, crop = sources[sourceId], outline = sourceId == TOP_VIEWPORT)
    }
    return true
  }

  private fun close() {
    val old = presentation ?: return
    presentation = null
    tracker.stop()
    status = "stopped"
    publishSize()
    ReactFindViewUtil.removeViewsListener(mounted)
    root.viewTreeObserver.removeOnPreDrawListener(this)
    root.viewTreeObserver.removeOnGlobalLayoutListener(layout)
    source = null
    old.setViewport(null)
    old.dismiss()
  }

  private companion object {
    const val TOP_VIEWPORT = "whip-top-panning-viewport"
    const val TALL_VIEWPORT = "whip-panning-viewport"
    const val VIEWPORT = "whip-external-viewport"
  }
}
