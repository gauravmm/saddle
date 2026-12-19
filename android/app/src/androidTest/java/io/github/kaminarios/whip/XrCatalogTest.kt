package io.github.kaminarios.whip

import android.content.Intent
import android.graphics.Rect
import android.os.SystemClock
import android.view.MotionEvent
import android.view.accessibility.AccessibilityNodeInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class XrCatalogTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()

  @Test fun opensStoryAndReturnsToSettings() {
    val context = instrumentation.targetContext
    assumeTrue(context.packageName == "io.github.kaminarios.whip.xr")
    val activity = instrumentation.startActivitySync(
      Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    )
    try {
      await("More tab") { nodes -> nodes.any { it.matchesLabel("Interface catalog") } || click(nodes, "More") }
      await("Interface catalog row") { nodes ->
        if (click(nodes, "Interface catalog")) true else {
          nodes.firstOrNull { it.isScrollable }?.performAction(AccessibilityNodeInfo.ACTION_SCROLL_FORWARD)
          false
        }
      }
      await("loaded Storybook story") { nodes ->
        nodes.any { node -> node.labels().any {
          it.contains("Viewport checks") || it.matches(Regex("(Phone|XR)\\s*/[^/]+/[^/]+"))
        } }
      }
      await("Close catalog") { click(it, "Close catalog") }
      await("return to settings") { nodes ->
        nodes.any { it.matchesLabel("Interface catalog") } && nodes.none { it.matchesLabel("Close catalog") }
      }
    } finally {
      instrumentation.runOnMainSync { activity.finish() }
    }
  }

  // Storybook keeps animation frames active. Poll the live tree without an idle wait.
  private fun await(description: String, matches: (List<AccessibilityNodeInfo>) -> Boolean) {
    val automation = instrumentation.uiAutomation
    val deadline = SystemClock.elapsedRealtime() + 30000
    while (SystemClock.elapsedRealtime() < deadline) {
      val root = automation.rootInActiveWindow
      if (root?.packageName == instrumentation.targetContext.packageName) {
        val tree = root.flatten().toList()
        if (matches(tree)) return
      }
      SystemClock.sleep(350)
    }
    throw AssertionError("Timed out waiting for $description")
  }

  private fun AccessibilityNodeInfo.flatten(): Sequence<AccessibilityNodeInfo> = sequence {
    yield(this@flatten)
    for (i in 0 until childCount) getChild(i)?.let { yieldAll(it.flatten()) }
  }

  private fun AccessibilityNodeInfo.labels() = listOfNotNull(text?.toString(), contentDescription?.toString())
  private fun AccessibilityNodeInfo.matchesLabel(label: String) =
    labels().any { it == label || it.startsWith("$label,") }

  private fun click(nodes: List<AccessibilityNodeInfo>, label: String): Boolean {
    val target = nodes.firstNotNullOfOrNull { node ->
      if (!node.matchesLabel(label)) null
      else generateSequence(node) { it.parent }.firstOrNull { it.isClickable }
    } ?: return false
    if (!target.isEnabled || !target.isVisibleToUser) return false
    val bounds = Rect()
    target.getBoundsInScreen(bounds)
    if (bounds.isEmpty) return false
    // React Native can dispatch a press while reporting ACTION_CLICK as unhandled.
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
    return true
  }
}
