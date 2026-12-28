package expo.modules.whipterminalinput

import android.app.Activity
import android.content.Context
import android.os.Looper
import android.text.InputType
import android.view.KeyEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager
import android.widget.EditText
import android.widget.FrameLayout
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.Implementation
import org.robolectric.annotation.Implements
import org.robolectric.shadows.ShadowInputMethodManager

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE, shadows = [RecordingInputMethodManager::class])
class WhipTerminalInputViewTest {
  private lateinit var view: WhipTerminalInputView

  @Before fun setup() {
    val activity = Robolectric.buildActivity(Activity::class.java).setup().visible()
    view = WhipTerminalInputView(activity.get())
    activity.get().setContentView(view)
    activity.windowFocusChanged(true)
    view.binding = "pane-1:1"
    view.inputEnabled = true
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertTrue(view.isFocused)
  }

  private fun connection(): InputConnection = view.onCreateInputConnection(EditorInfo())!!

  /** The text being composed, without the stand-in text reported before it. */
  private fun InputConnection.preedit() =
    getTextBeforeCursor(100, 0).toString().removePrefix(TerminalInputConnection.CONTEXT_PADDING)

  @Test fun editsAndBarrierAcknowledgmentsKeepTheSameOrderedEventStream() {
    val events = mutableListOf<Map<String, Any>>()
    view.onTerminalInput = { events.add(it) }
    val editor = connection()
    for (letter in listOf("t", "e", "h")) editor.commitText(letter, 1)
    assertFalse(editor.replaceText(0, 3, "the", 1, null))
    view.barrier(view.binding, 7)
    assertEquals(listOf("t", "e", "h"), events.dropLast(1).map { it["data"] })
    assertEquals(mapOf("binding" to view.binding, "commandId" to 7), events.last())
    assertFalse(editor.commitText("stale", 1))
    assertEquals(4, events.size)
  }

  @Test fun editorAsksForLiteralTypingWithoutCapitalsOrCorrection() {
    val info = EditorInfo()
    assertNotNull(view.onCreateInputConnection(info))
    assertEquals(InputType.TYPE_CLASS_TEXT, info.inputType and InputType.TYPE_MASK_CLASS)
    assertEquals(InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD, info.inputType and InputType.TYPE_MASK_VARIATION)
    assertEquals(0, info.inputType and InputType.TYPE_TEXT_FLAG_AUTO_CORRECT)
    val caps = InputType.TYPE_TEXT_FLAG_CAP_CHARACTERS or InputType.TYPE_TEXT_FLAG_CAP_WORDS or
      InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
    assertEquals(0, info.inputType and caps)
    assertEquals(0, info.initialCapsMode)
    assertTrue(info.inputType and InputType.TYPE_TEXT_FLAG_MULTI_LINE != 0)
    assertTrue(info.inputType and InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS != 0)
    assertEquals(0, info.imeOptions and EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING)
    assertEquals(EditorInfo.IME_ACTION_NONE, info.imeOptions and EditorInfo.IME_MASK_ACTION)
  }

  @Test fun frameworkSuggestionReplacementUsesTheNativeEditorAndRejectsLateCalls() {
    val info = EditorInfo()
    val editor = view.onCreateInputConnection(info)!!
    val base = info.initialSelStart
    assertTrue(base > 0)
    assertTrue(editor.setComposingText("teh", 1))
    assertTrue(editor.replaceText(base, base + 3, "the", 1, null))
    assertEquals("", editor.preedit())
    view.barrier(view.binding, 1)
    assertFalse(editor.replaceText(base, base, "late", 1, null))
    assertTrue(connection().setComposingText("fresh", 1))
  }

  @Test fun railBarrierAndSessionSwitchRetireOldConnections() {
    val beforeTab = connection()
    beforeTab.setComposingText("git ch", 1)
    view.barrier(view.binding, 1)
    assertFalse(beforeTab.commitText("git change", 1))
    val next = connection()
    assertEquals("", next.preedit())
    assertTrue(next.setComposingText("fresh", 1))
    view.binding = "pane-2:2"
    assertFalse(next.deleteSurroundingText(5, 0))
    assertEquals("", connection().preedit())
  }

  @Test fun disabledAndBlurredEditorsCannotAcceptLateImeInput() {
    val beforeComposer = connection()
    beforeComposer.setComposingText("old", 1)
    view.inputEnabled = false
    assertFalse(beforeComposer.commitText("late", 1))
    assertNull(view.onCreateInputConnection(EditorInfo()))
    assertFalse(view.isFocused)
  }

  @Test fun connectionThatAndroidRequestsAndDiscardsLeavesTheOneInUseAlive() {
    // Android 17 asks for another connection after a restart and keeps the previous one.
    val used = connection()
    connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    assertTrue(used.commitText("a", 1))
    assertTrue(used.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
    assertEquals(listOf("a", "\u007f"), writes)
    view.resetEditor()
    assertFalse(used.commitText("stale", 1))
  }

  @Test fun emptyEditorShowsTextToDeleteSoThatSwiftKeySendsBackspace() {
    val editor = connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    repeat(1100) {
      // Past the initial offset, where the reported position starts over.
      val text = editor.getExtractedText(android.view.inputmethod.ExtractedTextRequest(), 0)!!
      assertTrue(text.selectionStart > 0)
      assertTrue(text.startOffset >= 0)
      assertEquals(text.text.length, text.selectionStart)
      assertEquals(" ", editor.getTextBeforeCursor(1, 0).toString())
      assertTrue(editor.deleteSurroundingText(1, 0))
    }
    assertEquals("\u007f".repeat(1100), writes.joinToString(""))
  }

  @Test fun closingAnEditorAndWindowFocusLossInvalidateTheOldConnection() {
    val first = connection()
    val replacement = connection()
    first.closeConnection()
    assertFalse(first.commitText("late", 1))
    assertTrue(replacement.setComposingText("live", 1))
    view.onWindowFocusChanged(false)
    assertFalse(replacement.commitText("stale", 1))
  }

  @Test fun virtualCtrlInputCannotLeaveAComposingTransaction() {
    val old = connection()
    old.setComposingText("word", 1)
    view.modifiedInput = true
    assertFalse(old.commitText("stale", 1))
    val modified = connection()
    assertTrue(modified.setComposingText("c", 1))
    assertFalse(modified.setComposingText("cc", 1))
    assertEquals("", connection().preedit())
  }

  @Test fun backspaceKeyEventsKeepTheEmptyConnectionAliveAcrossRepeats() {
    val editor = connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    assertTrue(editor.commitText("x", 1))
    repeat(8) {
      assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
      assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))
    }
    assertTrue(editor.commitText("z", 1))
    assertEquals("x" + "\u007f".repeat(8) + "z", writes.joinToString(""))
  }

  @Test fun kittyBackspaceKeyEventsKeepTheConnectionAliveAcrossRepeats() {
    view.keys.kittyKeyboardReportAll = true
    val editor = connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    assertTrue(editor.setComposingText("ab", 1))
    repeat(8) {
      assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
      assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))
    }
    // The app encodes a plain DEL for the Kitty protocol, as it does for deleteSurroundingText.
    assertEquals("ab" + "\u007f".repeat(8), writes.joinToString(""))
    assertEquals("", editor.preedit())
  }

  @Test fun physicalKeysForwardedByTheKeyboardKeepTheConnectionForTheKeysBehindThem() {
    val editor = connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    val restarts = RecordingInputMethodManager.restarts
    for (code in listOf(KeyEvent.KEYCODE_L, KeyEvent.KEYCODE_S, KeyEvent.KEYCODE_ENTER)) {
      for (action in listOf(KeyEvent.ACTION_DOWN, KeyEvent.ACTION_UP)) {
        assertTrue(editor.sendKeyEvent(KeyEvent(0, 0, action, code, 0, 0, 5, 0)))
      }
    }
    assertEquals("ls\r", writes.joinToString(""))
    assertEquals(restarts, RecordingInputMethodManager.restarts)
  }

  @Test fun directTypingNeverRequestsCapsAndPreservesExplicitShift() {
    val editor = connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    val modes = InputType.TYPE_TEXT_FLAG_CAP_SENTENCES or InputType.TYPE_TEXT_FLAG_CAP_WORDS
    assertEquals(0, editor.getCursorCapsMode(modes))
    assertTrue(editor.commitText("aB", 1))
    assertEquals(0, editor.getCursorCapsMode(modes))
    assertEquals(listOf("aB"), writes)
  }

  @Test fun keyRepeatsCrossFromLiveCompositionIntoRemoteTextWithoutRefocusing() {
    val editor = connection()
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    assertTrue(editor.commitText("ab", 1))
    assertTrue(editor.setComposingText("c😀", 1))
    repeat(73) {
      assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
      assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))
    }
    assertEquals("", editor.preedit())
    assertTrue(editor.getExtractedText(android.view.inputmethod.ExtractedTextRequest(), 0)!!.startOffset > 0)
    assertTrue(editor.commitText("z", 1))
    assertEquals("abc😀" + "\u007f".repeat(73) + "z", writes.joinToString(""))
  }

  @Test fun imeKeyEventsRetirePreeditBeforeNavigationOrInterrupt() {
    val keys = listOf(
      KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_TAB),
      KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_UP),
      KeyEvent(0, 0, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_C, 0, KeyEvent.META_CTRL_ON),
    )
    for (event in keys) {
      val previous = connection()
      previous.setComposingText("word", 1)
      assertTrue(previous.sendKeyEvent(event))
      assertFalse(previous.commitText("stale", 1))
      assertEquals("", connection().preedit())
    }
  }

  @Test fun blurStaysBlurredUntilFocusIsExplicitlyRequested() {
    val previous = connection()
    view.blurInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertFalse(view.isFocused)
    assertFalse(previous.commitText("late", 1))
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertTrue(view.isFocused)
    assertTrue(connection().commitText("new", 1))
  }

  @Test fun disablingNativeInputHidesItsKeyboardAndReenablingRestartsTheRetiredConnection() {
    val imm = view.context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    assertTrue(shadowOf(imm).isSoftInputVisible)
    val old = connection()
    view.inputEnabled = false
    assertFalse(shadowOf(imm).isSoftInputVisible)
    view.inputEnabled = true
    val before = RecordingInputMethodManager.restarts
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertTrue(RecordingInputMethodManager.restarts > before)
    assertTrue(shadowOf(imm).isSoftInputVisible)
    assertFalse(old.commitText("late", 1))
    assertTrue(connection().commitText("fresh", 1))
  }

  @Test fun closedConnectionsAndWindowFocusReturnRequestAFreshEditor() {
    connection().closeConnection()
    var before = RecordingInputMethodManager.restarts
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertTrue(RecordingInputMethodManager.restarts > before)
    val old = connection()
    view.onWindowFocusChanged(false)
    before = RecordingInputMethodManager.restarts
    view.onWindowFocusChanged(true)
    assertTrue(RecordingInputMethodManager.restarts > before)
    assertFalse(old.commitText("late", 1))
  }

  @Test fun disablingTheNativeViewDoesNotHideAComposerThatAlreadyTookFocus() {
    val activity = view.context as Activity
    val layout = FrameLayout(activity)
    activity.setContentView(layout)
    layout.addView(view)
    val composer = EditText(activity)
    layout.addView(composer)
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    composer.requestFocus()
    val imm = activity.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    imm.showSoftInput(composer, InputMethodManager.SHOW_IMPLICIT)
    view.inputEnabled = false
    assertTrue(shadowOf(imm).isSoftInputVisible)
  }

  @Test fun handingOverStopsInputButLeavesTheKeyboardForTheNextEditor() {
    val imm = view.context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    val activity = view.context as Activity
    val layout = FrameLayout(activity)
    activity.setContentView(layout)
    layout.addView(view)
    val composer = EditText(activity)
    layout.addView(composer)
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    val old = connection()
    view.handOver()
    assertTrue(shadowOf(imm).isSoftInputVisible)
    assertFalse(old.commitText("late", 1))
    composer.requestFocus()
    assertFalse(view.isFocused)
    assertFalse(view.isFocusable)
    view.inputEnabled = false
    assertTrue(shadowOf(imm).isSoftInputVisible)
  }

  @Test fun aHandOverNobodyTookIsHiddenByTheNextDisable() {
    val imm = view.context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    view.handOver()
    assertTrue(shadowOf(imm).isSoftInputVisible)
    view.inputEnabled = false
    assertFalse(shadowOf(imm).isSoftInputVisible)
    assertFalse(view.isFocused)
  }

  private fun recordBacks(): List<Map<String, Any>> {
    val events = mutableListOf<Map<String, Any>>()
    view.onTerminalInput = { events.add(it) }
    return events
  }

  private var backPresses = 0L

  private fun backKey(action: Int, press: Long, flags: Int = 0) = view.onKeyPreIme(KeyEvent.KEYCODE_BACK,
    KeyEvent(press, press, action, KeyEvent.KEYCODE_BACK, 0, 0, -1, 0, flags))

  /** One whole press. Returns whether the view swallowed it. */
  private fun pressBackKey(canceled: Boolean = false): Boolean {
    val press = ++backPresses
    val down = backKey(KeyEvent.ACTION_DOWN, press)
    assertEquals(down, backKey(KeyEvent.ACTION_UP, press, if (canceled) KeyEvent.FLAG_CANCELED else 0))
    return down
  }

  /** The callback the window would run for Back, or null when this view holds none. */
  private fun registeredBack(): OnBackInvokedCallback? = BackDispatcher.registered.singleOrNull()

  // The suite runs on API 35, where the view expects key events.
  @Test fun beforeAndroid16BackActsOncePerPressFromItsKeyEvents() {
    val events = recordBacks()
    assertFalse(pressBackKey())
    view.interceptBack = true
    assertTrue(pressBackKey())
    assertEquals(listOf(mapOf("binding" to view.binding, "back" to true)), events)
    assertTrue(pressBackKey(canceled = true))
    assertEquals(1, events.size)
    view.interceptBack = false
    assertFalse(pressBackKey())
    assertEquals(1, events.size)
  }

  @Test fun beforeAndroid16NoCallbackIsRegistered() {
    useBackDispatcher(byCallback = false)
    view.interceptBack = true
    assertNull(registeredBack())
  }

  @Test fun backCallbackIsHeldOnlyWhileInterceptingInAFocusedWindow() {
    useBackDispatcher()
    assertNull(registeredBack())
    view.interceptBack = true
    assertNotNull(registeredBack())
    assertEquals(OnBackInvokedDispatcher.PRIORITY_OVERLAY, BackDispatcher.priority)
    view.interceptBack = false
    assertNull(registeredBack())

    view.interceptBack = true
    view.onWindowFocusChanged(false) // A dialog or sheet on top.
    assertNull(registeredBack())
    view.onWindowFocusChanged(true)
    assertNotNull(registeredBack())

    val parent = view.parent as ViewGroup
    parent.removeView(view)
    assertNull(registeredBack())
    parent.addView(view)
    assertNotNull(registeredBack())
  }

  @Test fun aBackGestureActsThroughTheCallbackAlone() {
    useBackDispatcher()
    val events = recordBacks()
    view.interceptBack = true
    registeredBack()!!.onBackInvoked()
    registeredBack()!!.onBackInvoked()
    assertEquals(List(2) { mapOf("binding" to view.binding, "back" to true) }, events)
  }

  @Test fun inKeysOneBackKeyPressIsOneStepAlthoughItsUpArrivesAfterTheModeChanged() {
    useBackDispatcher()
    var backs = 0
    // The app leaves keys as soon as it hears of Back.
    view.onTerminalInput = { backs++; view.interceptBack = false }
    view.interceptBack = true
    assertTrue(backKey(KeyEvent.ACTION_DOWN, 1))
    registeredBack()!!.onBackInvoked()
    assertTrue(backKey(KeyEvent.ACTION_UP, 1))
    assertEquals(1, backs)
    // The next press starts outside keys and belongs to the app.
    assertFalse(backKey(KeyEvent.ACTION_DOWN, 2))
    assertFalse(backKey(KeyEvent.ACTION_UP, 2))
    assertEquals(1, backs)
  }

  @Test fun inXrOneBackKeyPressIsOneExitWhileInterceptionContinues() {
    useBackDispatcher()
    val events = recordBacks()
    view.interceptBack = true
    for (press in 1L..2L) {
      assertTrue(backKey(KeyEvent.ACTION_DOWN, press))
      registeredBack()!!.onBackInvoked()
      assertTrue(backKey(KeyEvent.ACTION_UP, press))
      assertEquals(press.toInt(), events.size)
    }
  }

  @Test fun aBackPressThatStartedElsewhereIsNotSwallowed() {
    val events = recordBacks()
    assertFalse(backKey(KeyEvent.ACTION_DOWN, 1))
    view.interceptBack = true
    assertFalse(backKey(KeyEvent.ACTION_UP, 1))
    // A press whose up event never came must not claim a later one.
    assertTrue(backKey(KeyEvent.ACTION_DOWN, 2))
    assertFalse(backKey(KeyEvent.ACTION_UP, 3))
    assertTrue(events.isEmpty())
  }

  @Test fun aCallbackThatOutlivesInterceptionReportsNothing() {
    useBackDispatcher()
    val events = recordBacks()
    view.interceptBack = true
    val callback = registeredBack()!!
    view.interceptBack = false
    callback.onBackInvoked()
    assertTrue(events.isEmpty())
  }

  @Test fun enteringDirectKeyModeAllowsImmediateBackspaceWithPositiveInitialCursor() {
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    val info = EditorInfo()
    val editor = view.onCreateInputConnection(info)!!
    assertEquals(TerminalInputConnection.INITIAL_CONTEXT_OFFSET, info.initialSelStart)
    assertEquals(TerminalInputConnection.INITIAL_CONTEXT_OFFSET, info.initialSelEnd)
    val surrounding = editor.getSurroundingText(100, 100, 0)!!
    assertEquals(TerminalInputConnection.CONTEXT_PADDING, surrounding.text.toString())
    assertEquals(surrounding.text.length, surrounding.selectionStart)
    assertEquals(TerminalInputConnection.INITIAL_CONTEXT_OFFSET, surrounding.offset + surrounding.selectionStart)

    // Immediate backspace before any typing via both deleteSurroundingText and KEYCODE_DEL.
    assertTrue(editor.deleteSurroundingText(1, 0))
    assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
    assertTrue(editor.sendKeyEvent(KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))
    assertEquals(listOf("\u007f", "\u007f"), writes)
  }

  @Test fun closeConnectionAndNullConnectionDoNotBreakBackspaceKeyEvents() {
    val writes = mutableListOf<String>()
    view.onTerminalInput = { writes.add(it["data"] as String) }
    val editor = connection()
    // Android 12+ may close the InputConnection (e.g. IME overlay) while view keeps focus.
    editor.closeConnection()
    val restartsBefore = RecordingInputMethodManager.restarts
    assertTrue(view.onKeyDown(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
    assertTrue(view.onKeyUp(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))
    // Also verify DEL right after resetEditor() (connection == null) emits without restart spam.
    view.resetEditor()
    val restartsAfterReset = RecordingInputMethodManager.restarts
    assertTrue(view.onKeyDown(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
    assertTrue(view.onKeyUp(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))
    assertEquals(listOf("\u007f", "\u007f"), writes)
    assertEquals(restartsBefore, restartsAfterReset - 1)
    assertEquals(restartsAfterReset, RecordingInputMethodManager.restarts)
  }

  @Test fun fullAndroidDirectKeyLifecycleFromComposeThroughAutocompleteAndFocusLoss() {
    val activity = view.context as Activity
    val layout = FrameLayout(activity)
    activity.setContentView(layout)
    val composer = EditText(activity)
    layout.addView(composer)
    layout.addView(view)

    val writes = mutableListOf<String>()
    view.onTerminalInput = { if (it["data"] is String) writes.add(it["data"] as String) }

    // 1. Start in Compose (EditText focused, native terminal input disabled).
    view.inputEnabled = false
    composer.requestFocus()
    assertTrue(composer.isFocused)

    // 2. Switch to Keys (state 2) and immediately tap Backspace before typing anything.
    view.inputEnabled = true
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertTrue(view.isFocused)
    val info1 = EditorInfo()
    val editor1 = view.onCreateInputConnection(info1)!!
    val base1 = info1.initialSelStart
    assertTrue(base1 > 0)
    assertTrue(editor1.deleteSurroundingText(1, 0))

    // 3. Adversarial autocomplete batch edit inside Keys mode (must not replicate word).
    assertTrue(editor1.setComposingText("hello", 1))
    assertTrue(editor1.beginBatchEdit())
    assertTrue(editor1.finishComposingText())
    assertTrue(editor1.setComposingRegion(base1 - 1, base1 - 1 + 5))
    assertTrue(editor1.commitText("hello ", 1))
    assertFalse(editor1.endBatchEdit())

    // 4. Press Enter (retires editor) and immediately backspace before onCreateInputConnection runs.
    assertTrue(editor1.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER)))
    assertTrue(view.onKeyUp(KeyEvent.KEYCODE_ENTER, KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ENTER)))
    assertTrue(view.onKeyDown(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
    assertTrue(view.onKeyUp(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DEL)))

    // 5. Recreate connection, simulate Android closeConnection() + window focus bounce, then backspace.
    val editor2 = connection()
    editor2.closeConnection()
    assertTrue(view.onKeyDown(KeyEvent.KEYCODE_DEL, KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
    view.onWindowFocusChanged(false)
    view.onWindowFocusChanged(true)
    val editor3 = connection()
    assertTrue(editor3.deleteSurroundingText(1, 0))

    assertEquals("\u007fhello \r\u007f\u007f\u007f", writes.joinToString(""))
  }

  /** Replaces the view with one whose window records back callbacks, as on Android 16. */
  private fun useBackDispatcher(byCallback: Boolean = true) {
    BackDispatcher.registered.clear()
    val activity = view.context as Activity
    val layout = object : FrameLayout(activity) {
      override fun findOnBackInvokedDispatcherForChild(child: View, requester: View) = BackDispatcher
    }
    view = WhipTerminalInputView(activity, backArrivesByCallback = byCallback)
    layout.addView(view)
    activity.setContentView(layout)
    view.binding = "pane-1:1"
    view.inputEnabled = true
    view.focusInput()
    shadowOf(Looper.getMainLooper()).idle()
    assertTrue(view.isFocused)
  }
}

private object BackDispatcher : OnBackInvokedDispatcher {
  val registered = mutableListOf<OnBackInvokedCallback>()
  var priority = -1
  override fun registerOnBackInvokedCallback(priority: Int, callback: OnBackInvokedCallback) {
    this.priority = priority
    registered.add(callback)
  }
  override fun unregisterOnBackInvokedCallback(callback: OnBackInvokedCallback) { registered.remove(callback) }
}

@Implements(InputMethodManager::class)
class RecordingInputMethodManager : ShadowInputMethodManager() {
  companion object { var restarts = 0 }
  @Implementation override fun restartInput(view: View) { restarts++ }
}
