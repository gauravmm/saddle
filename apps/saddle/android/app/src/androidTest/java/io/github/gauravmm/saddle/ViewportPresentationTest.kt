package io.github.gauravmm.saddle

import android.content.Intent
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.media.ImageReader
import android.os.SystemClock
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.webkit.WebView
import android.widget.EditText
import android.widget.FrameLayout
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class ViewportPresentationTest {
  private val instrumentation = InstrumentationRegistry.getInstrumentation()

  @Test fun drawsAndUpdatesMountedViewportsWithoutMovingHandsetFocus() {
    val activity = instrumentation.startActivitySync(
      Intent(instrumentation.targetContext, MainActivity::class.java)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
    ) as MainActivity
    val displays = activity.getSystemService(DisplayManager::class.java)
    ImageReader.newInstance(WIDTH, HEIGHT, PixelFormat.RGBA_8888, 3).use { reader ->
      // An app-owned private display keeps the normal display selector out of this test.
      val display = checkNotNull(displays.createVirtualDisplay(
        "Whip viewport test",
        WIDTH,
        HEIGHT,
        160,
        reader.surface,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_PRESENTATION or
          DisplayManager.VIRTUAL_DISPLAY_FLAG_OWN_CONTENT_ONLY,
      ))
      try {
        val root = onMain { FrameLayout(activity) }
        val first = onMain { View(activity).apply { setBackgroundColor(Color.GREEN) } }
        val webViewport = onMain { FrameLayout(activity) }
        val web = onMain { WebView(activity) }
        val editor = onMain { EditText(activity).apply { showSoftInputOnFocus = false } }
        val presentation = onMain { ViewportPresentation(activity, display.display) }
        try {
          onMain {
            activity.hideLaunchScreen()
            root.addView(first, FrameLayout.LayoutParams(SOURCE_SIZE, SOURCE_SIZE))
            root.addView(webViewport, FrameLayout.LayoutParams(SOURCE_SIZE, SOURCE_SIZE, Gravity.RIGHT))
            webViewport.addView(web, FrameLayout.LayoutParams(-1, -1))
            root.addView(editor, FrameLayout.LayoutParams(SOURCE_SIZE, 48, Gravity.BOTTOM))
            activity.addContentView(root, ViewGroup.LayoutParams(-1, -1))
            assertTrue(editor.requestFocus())
            web.setLayerType(View.LAYER_TYPE_HARDWARE, null)
            web.setBackgroundColor(Color.TRANSPARENT)
            web.settings.javaScriptEnabled = true
            web.loadDataWithBaseURL(
              null,
              "<html><style>html,body { margin:0; background:#00f }</style><body></body></html>",
              "text/html",
              "UTF-8",
              null,
            )
          }
          await("Handset editor did not receive window focus") {
            onMain { editor.isFocused && editor.hasWindowFocus() }
          }
          onMain {
            presentation.setViewport(first)
            presentation.show()
          }
          awaitFrame(reader, Color.GREEN, "The original viewport should be centered")
          onMain { first.setBackgroundColor(Color.RED) }
          awaitFrame(reader, Color.RED, "Changes to the source should redraw the presentation")

          onMain { presentation.setViewport(webViewport) }
          awaitFrame(reader, Color.BLUE, "The presentation should switch to a hardware-layer WebView")
          onMain {
            web.evaluateJavascript(
              "document.documentElement.style.background = document.body.style.background = '#ff0'",
              null,
            )
          }
          awaitFrame(reader, Color.YELLOW, "The mounted WebView should keep drawing live content")
          // XR sets the actual display geometry and scales only the handset preview.
          onMain {
            webViewport.layoutParams = FrameLayout.LayoutParams(WIDTH, HEIGHT)
            webViewport.pivotX = 0f
            webViewport.pivotY = 0f
            webViewport.scaleX = 0.5f
            webViewport.scaleY = 0.5f
          }
          awaitFrame(reader, Color.YELLOW, "The scaled handset preview should fill the external display", full = true)
          // A single live browser page spans two fields of view. Pitch changes
          // which pixels we see, while scrolling the WebView moves the document.
          var pitch = 0f
          onMain {
            webViewport.layoutParams = FrameLayout.LayoutParams(WIDTH, HEIGHT * 2)
            web.loadDataWithBaseURL(
              null,
              """<meta name="viewport" content="width=device-width, initial-scale=1">
                <style>body{margin:0}div{height:50vh}</style>
                <div style="background:red"></div><div style="background:lime"></div>
                <div style="background:blue"></div><div style="background:black"></div>""",
              "text/html", "UTF-8", null,
            )
            presentation.setViewport(webViewport, outline = true) { topAnchoredCrop(pitch, 0f, 100) }
          }
          awaitFrame(reader, Color.RED, "At rest the glasses show the page top", full = true)
          onMain { pitch = -25f }
          awaitFrame(reader, Color.GREEN, "Looking down reveals the second band", full = true)
          onMain {
            assertTrue("Pitch must never scroll the browser", web.scrollY == 0)
            web.scrollBy(0, HEIGHT)
          }
          awaitFrame(reader, Color.BLUE, "Scrolling moves the page at the current pitch", full = true)
          onMain { pitch = 0f }
          awaitFrame(reader, Color.GREEN, "Returning to rest preserves the new scroll position", full = true)
          onMain { assertTrue(web.scrollY == HEIGHT) }

          // Move only the crop, without a new layout or redraw on the phone.
          var offset = 0f
          val tall = onMain {
            object : View(activity) {
              val ink = Paint().apply { color = Color.MAGENTA }
              override fun onDraw(canvas: Canvas) {
                canvas.drawColor(Color.CYAN)
                canvas.drawRect(0f, HEIGHT.toFloat(), WIDTH.toFloat(), 2f * HEIGHT, ink)
              }
            }.also {
              root.addView(it, FrameLayout.LayoutParams(WIDTH, HEIGHT * 2))
              presentation.setViewport(it) { offset }
            }
          }
          awaitFrame(reader, Color.CYAN, "Look up to see the upper half", full = true)
          onMain { offset = 1f }
          awaitFrame(reader, Color.MAGENTA, "Look down to see the lower half", full = true)
          onMain {
            assertTrue(tall.height == 2 * HEIGHT)
            assertSame(root, first.parent)
            assertSame(root, webViewport.parent)
            assertSame(webViewport, web.parent)
            assertTrue("The editor should retain handset focus", editor.isFocused && editor.hasWindowFocus())
            presentation.setViewport(null)
          }
          awaitFrame(reader, Color.BLACK, "Clearing the source should clear the display")
        } finally {
          onMain {
            presentation.dismiss()
            (root.parent as? ViewGroup)?.removeView(root)
            webViewport.removeView(web)
            web.destroy()
          }
        }
      } finally {
        display.release()
      }
    }
  }

  private fun awaitFrame(reader: ImageReader, expected: Int, message: String, full: Boolean = false) {
    await(message) {
      reader.acquireLatestImage()?.use { image ->
        val plane = image.planes.single()
        fun matches(x: Int, y: Int, color: Int): Boolean {
          val offset = y * plane.rowStride + x * plane.pixelStride
          fun channel(index: Int) = plane.buffer.get(offset + index).toInt() and 0xff
          return kotlin.math.abs(channel(0) - Color.red(color)) <= 8 &&
            kotlin.math.abs(channel(1) - Color.green(color)) <= 8 &&
            kotlin.math.abs(channel(2) - Color.blue(color)) <= 8
        }
        val middle = HEIGHT / 2
        val edge = if (full) expected else Color.BLACK
        matches(4, 4, edge) && matches(WIDTH - 5, HEIGHT - 5, edge) &&
          matches(50, middle, edge) && matches(WIDTH - 50, middle, edge) &&
          matches(110, middle, expected) && matches(WIDTH - 110, middle, expected) &&
          matches(WIDTH / 2, 50, expected) && matches(WIDTH / 2, HEIGHT - 50, expected)
      } == true
    }
  }

  private fun await(message: String, condition: () -> Boolean) {
    val deadline = SystemClock.elapsedRealtime() + 10_000
    do {
      if (condition()) return
      SystemClock.sleep(20)
    } while (SystemClock.elapsedRealtime() < deadline)
    throw AssertionError(message)
  }

  private fun <T> onMain(work: () -> T): T {
    var result: Result<T>? = null
    instrumentation.runOnMainSync { result = runCatching(work) }
    return checkNotNull(result).getOrThrow()
  }

  private companion object {
    const val WIDTH = 480
    const val HEIGHT = 320
    const val SOURCE_SIZE = 160
  }
}
