package io.github.gauravmm.saddle

import android.app.Activity
import android.app.Presentation
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.RectF
import android.graphics.drawable.ColorDrawable
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.util.Log
import android.view.Display
import android.view.View
import android.view.ViewTreeObserver
import android.view.Window
import android.view.WindowManager.LayoutParams
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import kotlin.math.roundToInt

/** Displays the marked handset viewport using its existing native view hierarchy. */
internal class ViewportPresentation(activity: Activity, display: Display) :
  Presentation(activity, display) {
  private val viewport = ViewportView(context)

  fun setViewport(source: View?, outline: Boolean = false, crop: (() -> Float)? = null) {
    viewport.setSource(source, crop, outline)
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val presentationWindow = requireNotNull(window)
    presentationWindow.requestFeature(Window.FEATURE_NO_TITLE)
    presentationWindow.addFlags(
      LayoutParams.FLAG_HARDWARE_ACCELERATED or
        LayoutParams.FLAG_NOT_FOCUSABLE or
        LayoutParams.FLAG_NOT_TOUCHABLE,
    )
    presentationWindow.clearFlags(LayoutParams.FLAG_DIM_BEHIND)
    presentationWindow.setBackgroundDrawable(ColorDrawable(Color.BLACK))
    presentationWindow.setLayout(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT)
    WindowCompat.setDecorFitsSystemWindows(presentationWindow, false)
    setContentView(viewport)
    WindowCompat.getInsetsController(presentationWindow, viewport)
      .hide(WindowInsetsCompat.Type.systemBars())
  }

  override fun onStop() {
    setViewport(null)
    super.onStop()
  }

  private class ViewportView(context: Context) : View(context), View.OnAttachStateChangeListener {
    private var source: View? = null
    private var sourceObserver: ViewTreeObserver? = null
    private var crop: (() -> Float)? = null
    private var position = 0.5f
    private var showOutline = false
    private var outlineParent: View? = null
    private val outlineBounds = RectF()
    private val previewOutline = GradientDrawable().apply {
      setColor(Color.TRANSPARENT)
    }

    // The parent overlay follows the phone's transformed preview, receives no
    // touches, and is outside the subtree drawn onto the glasses.
    private fun updateOutline(view: View, visibleHeight: Float) {
      val parent = view.parent as? View ?: return
      val top = (view.height - visibleHeight) * position
      val rect = outlineBounds
      rect.set(0f, top, view.width.toFloat(), top + visibleHeight)
      view.matrix.mapRect(rect)
      rect.offset(view.left.toFloat(), view.top.toFloat())
      previewOutline.setBounds(rect.left.roundToInt(), rect.top.roundToInt(),
        rect.right.roundToInt(), rect.bottom.roundToInt())
      if (outlineParent !== parent) {
        clearOutline()
        previewOutline.setStroke((2 * parent.resources.displayMetrics.density).roundToInt(), 0xb34788ff.toInt())
        parent.overlay.add(previewOutline)
        outlineParent = parent
      }
    }

    private fun clearOutline() {
      outlineParent?.overlay?.remove(previewOutline)
      outlineParent = null
    }

    // Sample on the presentation display clock. No React renders or terminal
    // resizes per sample. Avoid redrawing a stationary terminal for sensor noise.
    private val pan = object : Runnable {
      override fun run() {
        val next = crop?.invoke() ?: return
        if (!isAttachedToWindow) return
        if (kotlin.math.abs(next - position) * height >= 0.5f) {
          position = next
          invalidate()
        }
        postOnAnimation(this)
      }
    }
    private var framePending = false
    private var drawFailureLogged = false
    private val sourceDrawListener = ViewTreeObserver.OnDrawListener { scheduleFrame() }
    private val sourceLayoutListener = OnLayoutChangeListener { _, _, _, _, _, _, _, _, _ ->
      scheduleFrame()
    }

    init {
      importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    }

    fun setSource(next: View?, nextCrop: (() -> Float)?, outline: Boolean) {
      if (source === next && crop === nextCrop && showOutline == outline) return
      showOutline = outline
      crop = nextCrop
      position = crop?.invoke() ?: 0.5f
      stopWatchingSource()
      source = next
      drawFailureLogged = false
      if (isAttachedToWindow) {
        watchSource()
        scheduleFrame()
      }
    }

    override fun onAttachedToWindow() {
      super.onAttachedToWindow()
      watchSource()
      scheduleFrame()
    }

    override fun onDetachedFromWindow() {
      stopWatchingSource()
      framePending = false
      super.onDetachedFromWindow()
    }

    override fun onViewAttachedToWindow(view: View) {
      watchSourceDraws(view)
      scheduleFrame()
    }

    override fun onViewDetachedFromWindow(view: View) {
      stopWatchingSourceDraws()
      scheduleFrame()
    }

    override fun onDraw(canvas: Canvas) {
      framePending = false
      canvas.drawColor(Color.BLACK)
      val view = source ?: return
      if (!canvas.isHardwareAccelerated || !view.isAttachedToWindow || !view.isShown ||
        view.rootView === rootView || view.windowVisibility != VISIBLE || view.alpha <= 0f
      ) return

      val sourceWidth = view.width
      val sourceHeight = view.height
      if (sourceWidth <= 0 || sourceHeight <= 0 || width <= 0 || height <= 0) return

      val widthScale = width.toFloat() / sourceWidth
      val panning = crop != null && sourceHeight * widthScale > height
      val scale = if (panning) widthScale else minOf(widthScale, height.toFloat() / sourceHeight)
      if (showOutline && panning) updateOutline(view, height / scale) else clearOutline()
      val checkpoint = canvas.save()
      var failed = false
      try {
        canvas.translate((width - sourceWidth * scale) / 2f, (height - sourceHeight * scale) * (if (panning) position else 0.5f))
        canvas.scale(scale, scale)
        canvas.clipRect(0, 0, sourceWidth, sourceHeight)
        view.draw(canvas)
      } catch (error: RuntimeException) {
        failed = true
        if (!drawFailureLogged) {
          drawFailureLogged = true
          Log.w("ViewportPresentation", "Unable to draw the handset viewport", error)
        }
      } finally {
        canvas.restoreToCount(checkpoint)
      }
      if (failed) canvas.drawColor(Color.BLACK)
    }

    private fun watchSource() {
      val view = source ?: return
      if (crop != null) postOnAnimation(pan)
      view.addOnAttachStateChangeListener(this)
      view.addOnLayoutChangeListener(sourceLayoutListener)
      if (view.isAttachedToWindow) watchSourceDraws(view)
    }

    private fun stopWatchingSource() {
      clearOutline()
      removeCallbacks(pan)
      stopWatchingSourceDraws()
      source?.removeOnLayoutChangeListener(sourceLayoutListener)
      source?.removeOnAttachStateChangeListener(this)
    }

    private fun watchSourceDraws(view: View) {
      val observer = view.viewTreeObserver
      // This listener should only follow traversal of the handset's window.
      if (observer === viewTreeObserver || !observer.isAlive) return
      observer.addOnDrawListener(sourceDrawListener)
      sourceObserver = observer
    }

    private fun stopWatchingSourceDraws() {
      sourceObserver?.takeIf { it.isAlive }?.removeOnDrawListener(sourceDrawListener)
      sourceObserver = null
    }

    private fun scheduleFrame() {
      if (framePending) return
      framePending = true
      postInvalidateOnAnimation()
    }
  }
}
