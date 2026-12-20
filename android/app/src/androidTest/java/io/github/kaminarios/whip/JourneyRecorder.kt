package io.github.kaminarios.whip

import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Rect
import android.net.Uri
import android.os.Bundle
import android.os.SystemClock
import android.util.Base64
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import org.json.JSONArray
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Drives the offline fixture via Android input. No screen comparisons or UI assertions. */
@RunWith(AndroidJUnit4::class)
class JourneyRecorder {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()
  private val context = instrumentation.targetContext

  @Test fun record() {
    val args = InstrumentationRegistry.getArguments()
    assumeTrue(context.packageName.endsWith(".xr.journeys") && args.containsKey("steps"))
    val steps = JSONArray(String(Base64.decode(args.getString("steps"), Base64.URL_SAFE)))
    val activity = instrumentation.startActivitySync(
      Intent(context, MainActivity::class.java)
        .setAction(Intent.ACTION_VIEW)
        .setData(Uri.parse("whip-journey://record/${args.getString("flow")}"))
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    try {
      val directory = requireNotNull(context.getExternalFilesDir(null))
      for (i in 0 until steps.length()) {
        val step = steps.getJSONObject(i)
        when {
          step.has("tap") -> tap(find(step.getString("tap")))
          step.has("field") -> {
            val editor = find(step.getString("field"))
            val text = Bundle().apply {
              putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, step.getString("text"))
            }
            editor.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, text)
          }
          i == 0 -> find(steps.getJSONObject(1).let { it.optString("tap", it.optString("field")) })
        }
        SystemClock.sleep(step.optLong("settle", 850))
        val image = requireNotNull(instrumentation.uiAutomation.takeScreenshot())
        File(directory, "frame-$i.png").outputStream().use {
          image.compress(Bitmap.CompressFormat.PNG, 100, it)
        }
        image.recycle()
      }
    } finally {
      instrumentation.runOnMainSync { activity.finish() }
    }
  }

  private fun find(label: String): AccessibilityNodeInfo {
    val deadline = SystemClock.elapsedRealtime() + 30000
    while (SystemClock.elapsedRealtime() < deadline) {
      val root = instrumentation.uiAutomation.rootInActiveWindow
      if (root?.packageName == context.packageName) {
        root.flatten().firstOrNull { node ->
          node.isVisibleToUser && listOf(node.text, node.contentDescription).any {
            it?.toString()?.trim()?.removeSuffix(",") == label
          }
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

  private fun tap(node: AccessibilityNodeInfo) {
    val target = generateSequence(node) { it.parent }.firstOrNull { it.isClickable } ?: node
    val bounds = Rect()
    target.getBoundsInScreen(bounds)
    val start = SystemClock.uptimeMillis()
    for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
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
