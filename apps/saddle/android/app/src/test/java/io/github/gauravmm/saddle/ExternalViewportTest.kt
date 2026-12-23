package io.github.gauravmm.saddle

import android.app.Activity
import android.app.Presentation
import android.view.Display
import android.view.View
import android.view.ViewGroup
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.shadows.ShadowDialog
import org.robolectric.shadows.ShadowDisplayManager
import org.robolectric.shadows.ShadowLooper
import org.robolectric.util.ReflectionHelpers

@RunWith(RobolectricTestRunner::class)
@Config(
  sdk = [35],
  manifest = Config.NONE,
  application = MainApplication::class,
  shadows = [InertMainApplication::class],
  instrumentedPackages = ["io.github.gauravmm.saddle.MainApplication"],
)
class ExternalViewportTest {
  private lateinit var activity: Activity
  private lateinit var viewport: ExternalViewport

  @Before fun handset() {
    activity = Robolectric.buildActivity(Activity::class.java).setup().get()
    viewport = ExternalViewport(activity)
  }

  /** Adds an external presentation-capable display, as a DisplayPort or HDMI sink reports itself. */
  private fun external(name: String, extraFlags: Int = 0): Int {
    val id = ShadowDisplayManager.addDisplay("w960dp-h540dp", TYPE_EXTERNAL)
    val display = RuntimeEnvironment.getApplication().getSystemService(android.hardware.display.DisplayManager::class.java).getDisplay(id)
    shadowOf(display).setName(name)
    shadowOf(display).setFlags(Display.FLAG_PRESENTATION or extraFlags)
    ShadowLooper.idleMainLooper()
    return id
  }

  private fun showing(): List<Presentation> =
    ShadowDialog.getShownDialogs().filterIsInstance<Presentation>().filter { it.isShowing }

  private fun mirroredSource(presentation: Presentation): View? =
    ReflectionHelpers.getField(ReflectionHelpers.getField<Any>(presentation, "viewport"), "source")

  @Test fun noExternalDisplayShowsNothing() {
    viewport.start()
    assertEquals(emptyList<Presentation>(), showing())
  }

  @Test fun oneExternalDisplayIsChosenAndNeverTheHandset() {
    val glasses = external("XREAL Air 2 Pro")
    viewport.start()
    val shown = showing().single()
    assertEquals(glasses, shown.display.displayId)
    assertTrue(shown.display.displayId != Display.DEFAULT_DISPLAY)
    assertTrue(shown.display.displayId != activity.window.decorView.display.displayId)
  }

  @Test fun severalExternalDisplaysAreAmbiguousAndShowNothing() {
    external("Monitor A")
    external("Monitor B")
    viewport.start()
    assertEquals(emptyList<Presentation>(), showing())
  }

  @Test fun privateDisplaysAreNeverCandidates() {
    external("Another app's virtual display", Display.FLAG_PRIVATE)
    viewport.start()
    assertEquals(emptyList<Presentation>(), showing())
    // A private display also does not make a single public display ambiguous.
    val glasses = external("XREAL Air 2 Pro")
    assertEquals(glasses, showing().single().display.displayId)
  }

  @Test fun secondDisplayArrivingMakesTheChoiceAmbiguousAndDismissesThePresentation() {
    external("Monitor A")
    viewport.start()
    val first = showing().single()
    external("Monitor B")
    assertFalse(first.isShowing)
    assertEquals(emptyList<Presentation>(), showing())
  }

  @Test fun pauseTeardownDismissesAndStaysDismissedWhileDisplaysChange() {
    // MainActivity.onPause calls stop(); Android pauses the activity on lock and backgrounding.
    val glasses = external("XREAL Air 2 Pro")
    viewport.start()
    val shown = showing().single()
    viewport.stop()
    ShadowLooper.idleMainLooper()
    assertFalse(shown.isShowing)
    // No listener may resurrect a presentation while the handset is locked or backgrounded.
    ShadowDisplayManager.changeDisplay(glasses, "w1280dp-h720dp")
    external("Monitor B")
    ShadowDisplayManager.removeDisplay(glasses)
    ShadowLooper.idleMainLooper()
    assertEquals(emptyList<Presentation>(), showing())
  }

  @Test fun coveringATopAnchoredPageClearsItEvenWhenTheTabStaysMounted() {
    external("XREAL Air 2 Pro")
    val content = activity.findViewById<ViewGroup>(android.R.id.content)
    val tag = com.facebook.react.R.id.view_tag_native_id
    val page = View(activity).apply { setTag(tag, "whip-top-panning-viewport") }
    content.addView(page)
    viewport.start()
    val display = showing().single()
    viewport.onPreDraw()
    assertSame(page, mirroredSource(display))
    page.setTag(tag, null)
    viewport.onPreDraw()
    assertNull(mirroredSource(display))
    assertSame(content, page.parent)
    viewport.stop()
  }

  @Test fun reattachStartsAFreshPresentationWithoutThePreviousSessionSource() {
    external("XREAL Air 2 Pro")
    val content = activity.findViewById<ViewGroup>(android.R.id.content)
    val firstScreen = View(activity).apply { setTag(com.facebook.react.R.id.view_tag_native_id, "whip-external-viewport") }
    content.addView(firstScreen)
    viewport.start()
    val first = showing().single()
    viewport.onPreDraw()
    assertSame(firstScreen, mirroredSource(first))

    viewport.stop()
    assertNull("the dismissed presentation must drop the handset view", mirroredSource(first))

    content.removeView(firstScreen)
    val nextScreen = View(activity).apply { setTag(com.facebook.react.R.id.view_tag_native_id, "whip-external-viewport") }
    content.addView(nextScreen)
    viewport.start()
    val second = showing().single()
    assertNotSame(first, second)
    assertNull("a new presentation starts blank until the current view is resolved", mirroredSource(second))
    viewport.onPreDraw()
    assertSame(nextScreen, mirroredSource(second))
  }

  private companion object {
    // Display.TYPE_EXTERNAL is hidden from the public SDK.
    const val TYPE_EXTERNAL = 2
  }
}
