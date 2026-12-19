package io.github.kaminarios.whip

import android.app.Activity
import com.facebook.react.bridge.Arguments
import android.hardware.display.DisplayManager
import android.util.Log
import android.view.Display
import android.view.View
import android.view.ViewTreeObserver
import android.view.WindowManager
import com.facebook.react.uimanager.util.ReactFindViewUtil

/** Activity-scoped routing. Both windows stay on the UI thread and share one session. */
internal class ExternalViewport(private val activity: Activity) :
  DisplayManager.DisplayListener, ViewTreeObserver.OnPreDrawListener {
  private val displays = activity.getSystemService(DisplayManager::class.java)
  private val root get() = activity.window.decorView
  private var presentation: ViewportPresentation? = null
  private var source: View? = null
  private var dirty = false
  private val mounted = ReactFindViewUtil.OnMultipleViewsFoundListener { _, _ -> dirty = true }
  private val layout = ViewTreeObserver.OnGlobalLayoutListener {
    if (source == null) dirty = true
  }

  fun size() = presentation?.window?.decorView?.takeIf { it.width > 0 && it.height > 0 }?.let {
    Arguments.createMap().apply {
      putInt("width", it.width)
      putInt("height", it.height)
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
      next.window?.decorView?.addOnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
        if (presentation === next) publishSize()
      }
      publishSize()
      dirty = true
      ReactFindViewUtil.addViewsListener(mounted, setOf(VIEWPORT))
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
        current.getTag(com.facebook.react.R.id.view_tag_native_id) != VIEWPORT))) {
      dirty = false
      source = ReactFindViewUtil.findView(root, VIEWPORT)
      presentation?.setViewport(source)
    }
    return true
  }

  private fun close() {
    val old = presentation ?: return
    presentation = null
    publishSize()
    ReactFindViewUtil.removeViewsListener(mounted)
    root.viewTreeObserver.removeOnPreDrawListener(this)
    root.viewTreeObserver.removeOnGlobalLayoutListener(layout)
    source = null
    old.setViewport(null)
    old.dismiss()
  }

  private companion object {
    const val VIEWPORT = "whip-external-viewport"
  }
}
