package com.gauravmanek.saddle

import android.accessibilityservice.AccessibilityService
import android.app.Activity
import android.app.Notification
import android.app.NotificationManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Rect
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.util.Base64
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.InputMethodManager
import android.webkit.WebView
import android.widget.HorizontalScrollView
import android.widget.ScrollView
import android.widget.TextView
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Drives the offline fixture via Android input and checks notification dismissal. */
@RunWith(AndroidJUnit4::class)
class JourneyRecorder {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext

  private val controls = linkedMapOf<Pair<String, String>, Rect>()

  @Test fun record() {
    val args = InstrumentationRegistry.getArguments()
    assumeTrue(context.packageName.endsWith(".journeys") && args.containsKey("steps"))
    val steps = JSONArray(String(Base64.decode(args.getString("steps"), Base64.URL_SAFE)))
    val activity = instrumentation.startActivitySync(
      Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_VIEW)
        .setData(Uri.parse("whip-journey://record/${args.getString("flow")}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    var startedNotificationService = false
    try {
      val directory = requireNotNull(context.getExternalFilesDir(null))
      var splitTerminal: Pair<WebView, Int>? = null
      for (i in 0 until steps.length()) {
        val step = steps.getJSONObject(i)
        if (step.has("spacesVisible") && splitTerminal == null) {
          splitTerminal = terminalViewport(activity)
        }
        if (step.optBoolean("showBackgroundNotification")) {
          instrumentation.runOnMainSync {
            HerdrBackgroundService.updateCounts(2, 0, 0)
          }
          val serviceIntent = Intent(context, HerdrBackgroundService::class.java)
            .setAction(HerdrBackgroundService.ACTION_START)
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.startForegroundService(serviceIntent)
          } else {
            context.startService(serviceIntent)
          }
          startedNotificationService = true
          waitForMonitoringCard("2 hosts connected", "0 blocked sessions")
          instrumentation.runOnMainSync {
            HerdrBackgroundService.updateCounts(step.getInt("hostCount"), step.getInt("disconnected"), step.getInt("blocked"))
          }
          waitForMonitoringCard("1 host connected · 1 disconnected", "2 blocked sessions")
          instrumentation.uiAutomation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS)
          SystemClock.sleep(step.optLong("settle", 1200))
          val hint = context.getString(R.string.herdr_background_pause)
          fun expanded() = instrumentation.uiAutomation.rootInActiveWindow.flatten()
            .any { it.isVisibleToUser && it.text?.contains(hint) == true }
          if (!expanded()) {
            val expand = instrumentation.uiAutomation.rootInActiveWindow.flatten()
              .firstOrNull { it.isVisibleToUser && it.contentDescription?.toString() == "Expand" }
              ?: error("Cannot expand the monitoring notification")
            tap(expand)
            SystemClock.sleep(850)
          }
          check(expanded()) { "Missing monitoring pause hint" }
        } else {
          if (step.optBoolean("scrollNavigationEnd")) {
            find("Jump to Needs you · 1")
            instrumentation.runOnMainSync {
              val bar = activity.window.decorView.descendants().filterIsInstance<HorizontalScrollView>()
                .first { it.isShown && it.childCount > 0 }
              bar.scrollTo(bar.getChildAt(0).width, 0)
            }
            SystemClock.sleep(450)
          }
          if (step.optBoolean("scrollToStart")) {
            if (step.has("start")) find(step.getString("start"))
            SystemClock.sleep(500)
            instrumentation.runOnMainSync { scrollContainer(activity)?.scrollTo(0, 0) }
            SystemClock.sleep(500)
          }
          if (step.optBoolean("scrollToEnd")) {
            instrumentation.runOnMainSync {
              scrollContainer(activity)?.let { it.scrollTo(0, it.getChildAt(0).height) }
            }
            SystemClock.sleep(500)
          }
          when {
            step.has("start") -> find(step.getString("start"))
            step.has("drag") -> {
              val start = Rect().also { find(step.getString("drag")).getBoundsInScreen(it) }
              val end = Rect().also { find(step.getString("to")).getBoundsInScreen(it) }
              val drag = instrumentation.uiAutomation.executeShellCommand(
                "input swipe ${start.centerX()} ${start.centerY()} ${end.centerX()} ${end.centerY()} 600"
              )
              android.os.ParcelFileDescriptor.AutoCloseInputStream(drag).use { it.readBytes() }
            }
            step.has("swipeLeft") -> {
              val bounds = Rect()
              find(step.getString("swipeLeft")).getBoundsInScreen(bounds)
              val y = bounds.centerY()
              val swipe = instrumentation.uiAutomation.executeShellCommand(
                "input swipe ${bounds.centerX() + bounds.width() / 4} $y ${bounds.left + bounds.width() / 4} $y 220"
              )
              android.os.ParcelFileDescriptor.AutoCloseInputStream(swipe).use { it.readBytes() }
            }
            step.has("longPress") -> tap(find(step.getString("longPress")), holdMs = 800L)
            step.has("tap") -> tap(find(step.getString("tap")))
            step.has("type") -> instrumentation.sendStringSync(step.getString("type"))
            step.has("field") -> {
              val editor = find(step.getString("field"), editable = true)
              val text = Bundle().apply {
                putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, step.getString("text"))
              }
              editor.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, text)
            }
            i == 0 && steps.length() > 1 -> find(steps.getJSONObject(1).let { it.optString("tap", it.optString("longPress", it.optString("field"))) })
          }
          SystemClock.sleep(step.optLong("settle", 850))
          if (step.has("expect")) find(step.getString("expect"))
          if (step.optBoolean("hideKeyboard")) {
            instrumentation.runOnMainSync {
              activity.getSystemService(InputMethodManager::class.java)
                .hideSoftInputFromWindow(activity.window.decorView.windowToken, 0)
            }
            SystemClock.sleep(850)
          }
        }
        controls.clear()
        val image = if (step.optBoolean("fullHeight")) capturePage(activity) else screenshot(activity)
        if (step.has("spacesVisible")) {
          val (original, splitWidth) = checkNotNull(splitTerminal)
          val (current, width) = terminalViewport(activity)
          check(current === original) { "Toggling Spaces replaced the terminal" }
          check(if (step.getBoolean("spacesVisible")) width == splitWidth else width > splitWidth) {
            "Unexpected terminal width after toggling Spaces: $width (split width $splitWidth)"
          }
          check(controls.keys.any { it.second == "Compose, Unsent draft" }) { "Lost the draft after toggling Spaces" }
        }
        File(directory, "frame-$i.png").outputStream().use {
          image.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
        image.recycle()
        val visible = JSONArray()
        for ((key, rect) in controls) {
          val bounds = JSONArray().put(rect.left).put(rect.top).put(rect.right).put(rect.bottom)
          visible.put(JSONObject().put("id", key.first).put("label", key.second).put("bounds", bounds))
        }
        File(directory, "frame-$i.ui.json").writeText(JSONObject().put("visible", visible).toString())
      }
      if (startedNotificationService && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        verifyMonitoringDismissal()
      }
    } finally {
      if (startedNotificationService) {
        instrumentation.uiAutomation.performGlobalAction(AccessibilityService.GLOBAL_ACTION_BACK)
        context.stopService(Intent(context, HerdrBackgroundService::class.java))
      }
      instrumentation.runOnMainSync { activity.finish() }
    }
  }

  private fun monitoringCard() = context.getSystemService(NotificationManager::class.java)
    .activeNotifications.firstOrNull { it.notification.category == Notification.CATEGORY_SERVICE }?.notification

  private fun waitForMonitoringCard(title: String, body: String) {
    repeat(150) {
      val extras = monitoringCard()?.extras
      if (extras?.getCharSequence(Notification.EXTRA_TITLE)?.toString() == title &&
          extras.getCharSequence(Notification.EXTRA_TEXT)?.toString() == body) return
      SystemClock.sleep(100)
    }
    val extras = monitoringCard()?.extras
    error("Expected '$title' and '$body', found ${extras?.getCharSequence(Notification.EXTRA_TITLE)} and ${extras?.getCharSequence(Notification.EXTRA_TEXT)}")
  }

  private fun verifyMonitoringDismissal() {
    val initial = checkNotNull(monitoringCard()) { "Monitoring card disappeared before swipe" }
    check(initial.actions.isNullOrEmpty() && initial.deleteIntent != null)
    val title = initial.extras.getCharSequence(Notification.EXTRA_TITLE).toString()
    val bounds = Rect()
    val node = instrumentation.uiAutomation.rootInActiveWindow.flatten()
      .firstOrNull { it.text?.toString() == title } ?: error("Cannot find monitoring card '$title'")
    node.getBoundsInScreen(bounds)
    val width = context.resources.displayMetrics.widthPixels
    val y = bounds.centerY()
    // On a split notification shade the left side of the display holds quick settings.
    val swipe = instrumentation.uiAutomation.executeShellCommand("input swipe ${bounds.centerX()} $y ${width - 1} $y 170")
    android.os.ParcelFileDescriptor.AutoCloseInputStream(swipe).use { it.readBytes() }
    repeat(40) {
      SystemClock.sleep(100)
      var active = true
      instrumentation.runOnMainSync { active = HerdrBackgroundService.active }
      if (!active && monitoringCard() == null) {
        instrumentation.runOnMainSync { HerdrBackgroundService.updateCounts(2, 0, 0) }
        check(monitoringCard() == null) { "A count update resumed monitoring" }
        return
      }
    }
    error("Dismissing the monitoring notification did not pause the service")
  }

  // Late layout, fades and the keyboard end at slightly different times in each run,
  // so wait until nothing has moved for a second. A screen that never rests is captured as it is.
  private fun screenshot(activity: Activity): Bitmap {
    instrumentation.runOnMainSync { (activity.currentFocus as? TextView)?.isCursorVisible = false }
    var image = requireNotNull(instrumentation.uiAutomation.takeScreenshot())
    val deadline = SystemClock.elapsedRealtime() + 5000
    var still = 0
    while (still < 5 && SystemClock.elapsedRealtime() < deadline) {
      SystemClock.sleep(200)
      val next = requireNotNull(instrumentation.uiAutomation.takeScreenshot())
      still = if (next.sameAs(image)) still + 1 else 0
      image.recycle()
      image = next
    }
    // A full-height page consists of several viewports. Keep each named control once per frame.
    instrumentation.uiAutomation.rootInActiveWindow?.flatten()?.forEach { node ->
      if (node.isVisibleToUser && node.packageName == context.packageName) {
        val id = node.viewIdResourceName.orEmpty()
        val label = (node.contentDescription ?: node.text?.takeIf { node.isClickable })?.toString().orEmpty()
        if (id.isNotBlank() || label.isNotBlank()) {
          // Keep the first viewport measurement when a stitched page scrolls past this control.
          controls.getOrPut(id to label) { Rect().also { node.getBoundsInScreen(it) } }
        }
      }
    }
    return image
  }

  private fun View.descendants(): Sequence<View> = sequence {
    yield(this@descendants)
    if (this@descendants is ViewGroup) {
      for (i in 0 until childCount) yieldAll(getChildAt(i).descendants())
    }
  }

  private fun terminalViewport(activity: Activity): Pair<WebView, Int> {
    var viewport: Pair<WebView, Int>? = null
    instrumentation.runOnMainSync {
      viewport = activity.window.decorView.descendants().filterIsInstance<WebView>()
        .singleOrNull { it.isShown && it.width > 0 }?.let { it to it.width }
    }
    return checkNotNull(viewport) { "Expected one visible terminal WebView" }
  }

  private fun scrollContainer(activity: Activity) =
    activity.window.decorView.descendants().filterIsInstance<ScrollView>()
      .filter { it.isShown && it.height > 0 && it.childCount > 0 }
      .maxByOrNull { it.width * it.height }

  private fun settle(scroll: ScrollView) {
    // A main-thread scroll can finish before its pixels reach the display.
    SystemClock.sleep(350)
    if (Build.VERSION.SDK_INT >= 29 && scroll.isHardwareAccelerated) {
      val frame = CountDownLatch(1)
      instrumentation.runOnMainSync {
        scroll.viewTreeObserver.registerFrameCommitCallback { frame.countDown() }
        scroll.invalidate()
      }
      frame.await(2, TimeUnit.SECONDS)
    }
    SystemClock.sleep(100)
  }

  // Keep the non-scrolling header from the first frame and floating navigation
  // from the last. FlatList can revise its estimated height as new rows mount.
  private fun capturePage(activity: Activity): Bitmap {
    var view: ScrollView? = null
    instrumentation.runOnMainSync { view = scrollContainer(activity) }
    val scroll = view ?: return screenshot(activity)
    val bounds = Rect()
    var original = 0
    var scrollbar = false
    instrumentation.runOnMainSync {
      scroll.getGlobalVisibleRect(bounds)
      original = scroll.scrollY
      scrollbar = scroll.isVerticalScrollBarEnabled
      scroll.isVerticalScrollBarEnabled = false
      scroll.scrollTo(0, 0)
    }
    val strips = mutableListOf<Bitmap>()
    try {
      // Join in the overlap, below sticky section headers and above floating
      // controls. Keep both ends of the join at the same content coordinate.
      val stride = bounds.height() / 2
      val seam = bounds.top + bounds.height() / 4
      var offset = 0
      while (true) {
        settle(scroll)
        val frame = screenshot(activity)
        var next = offset
        instrumentation.runOnMainSync {
          scroll.scrollTo(0, offset + stride)
          next = scroll.scrollY
        }
        val last = next <= offset
        val top = if (offset == 0) 0 else seam
        val bottom = if (last) frame.height else seam + next - offset
        if (last && strips.isEmpty()) return frame
        strips += Bitmap.createBitmap(frame, 0, top, frame.width, bottom - top)
        if (strips.last() !== frame) frame.recycle()
        if (last) break
        offset = next
      }
      val page = Bitmap.createBitmap(strips.first().width, strips.sumOf { it.height }, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(page)
      var y = 0
      for (strip in strips) {
        canvas.drawBitmap(strip, null, Rect(0, y, page.width, y + strip.height), null)
        y += strip.height
      }
      return page
    } finally {
      strips.forEach { it.recycle() }
      instrumentation.runOnMainSync {
        scroll.scrollTo(0, original)
        scroll.isVerticalScrollBarEnabled = scrollbar
      }
    }
  }

  private fun find(label: String, editable: Boolean = false): AccessibilityNodeInfo {
    val deadline = SystemClock.elapsedRealtime() + 30000
    while (SystemClock.elapsedRealtime() < deadline) {
      val root = instrumentation.uiAutomation.rootInActiveWindow
      if (root?.packageName == context.packageName) {
        // A modal backdrop may share the Cancel button's label. Its center
        // is covered by the dialog, so prefer the smaller visible target.
        root.flatten().filter { node ->
          node.isVisibleToUser && (!editable || node.isEditable) && listOf(node.text, node.contentDescription, node.viewIdResourceName).any {
            it?.toString()?.trim()?.removeSuffix(",") == label
          }
        }.minByOrNull { node ->
          val bounds = Rect()
          node.getBoundsInScreen(bounds)
          bounds.width().toLong() * bounds.height()
        }?.let { return it }
      }
      SystemClock.sleep(180)
    }
    error("Cannot drive control '$label'")
  }

  private fun AccessibilityNodeInfo.flatten(): Sequence<AccessibilityNodeInfo> = sequence {
    yield(this@flatten)
    for (i in 0 until childCount) getChild(i)?.let { yieldAll(it.flatten()) }
  }

  private fun tap(node: AccessibilityNodeInfo, holdMs: Long = 0L) {
    val target = generateSequence(node) { it.parent }.firstOrNull { it.isClickable } ?: node
    val bounds = Rect()
    target.getBoundsInScreen(bounds)
    val start = SystemClock.uptimeMillis()
    for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
      if (action == MotionEvent.ACTION_UP && holdMs > 0) SystemClock.sleep(holdMs)
      val event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action,
        bounds.exactCenterX(), bounds.exactCenterY(), 0)
      try {
        instrumentation.sendPointerSync(event)
      } finally {
        event.recycle()
      }
    }
  }
}
