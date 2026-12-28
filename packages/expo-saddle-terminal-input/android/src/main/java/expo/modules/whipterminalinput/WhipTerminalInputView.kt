package expo.modules.whipterminalinput

import android.content.Context
import android.graphics.Rect
import android.os.Build
import android.text.InputType
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.InputConnection
import android.view.inputmethod.InputMethodManager

/** A nonvisual input owner. xterm remains responsible for all terminal drawing. */
internal class WhipTerminalInputView(
  context: Context,
  private val backArrivesByCallback: Boolean = Build.VERSION.SDK_INT >= Build.VERSION_CODES.BAKLAVA,
) : View(context) {
  var onTerminalInput: ((Map<String, Any>) -> Unit)? = null
  var binding = ""
    set(value) {
      if (field == value) return
      field = value
      resetEditor()
    }
  var inputEnabled = false
    set(value) {
      if (field == value) {
        // A hand-over that no editor took still leaves its keyboard here.
        if (!value && isFocused) blurInput()
        return
      }
      field = value
      if (!value && !handingOver) blurInput()
    }
  private var handingOver = false
  val keys = TerminalKeyEncoder()
  var modifiedInput = false
    set(value) {
      if (field == value) return
      field = value
      resetEditor()
    }
  /** The connection the keyboard used last, or the newest one. */
  private var connection: TerminalInputConnection? = null
  private val openConnections = mutableSetOf<TerminalInputConnection>()
  private val pressedKeys = mutableSetOf<Int>()
  private val imm get() = context.getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
  private val acceptsInput get() = inputEnabled && binding.isNotEmpty() && isFocused &&
    isAttachedToWindow && hasWindowFocus()

  init {
    isFocusable = false
    importantForAccessibility = IMPORTANT_FOR_ACCESSIBILITY_NO
    // Prevent autofill from recording terminal input or credentials.
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      importantForAutofill = IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS
    }
  }

  override fun onCheckIsTextEditor(): Boolean = inputEnabled

  override fun onCreateInputConnection(outAttrs: EditorInfo): InputConnection? {
    if (!acceptsInput) return null
    // Android 17 can ask for a connection and keep using the previous one, so
    // that one lives until Android closes it or an editor reset retires them all.
    // Commands, not prose: the composer is where the keyboard may correct text.
    // Some keyboards ignore NO_SUGGESTIONS and still capitalize or correct. They
    // treat a visible password literally, at the cost of glide typing.
    outAttrs.inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS or
      InputType.TYPE_TEXT_VARIATION_VISIBLE_PASSWORD or InputType.TYPE_TEXT_FLAG_MULTI_LINE
    outAttrs.imeOptions = EditorInfo.IME_ACTION_NONE or EditorInfo.IME_FLAG_NO_ENTER_ACTION or
      EditorInfo.IME_FLAG_NO_EXTRACT_UI or EditorInfo.IME_FLAG_NO_FULLSCREEN
    outAttrs.initialSelStart = TerminalInputConnection.INITIAL_CONTEXT_OFFSET
    outAttrs.initialSelEnd = TerminalInputConnection.INITIAL_CONTEXT_OFFSET
    var created: TerminalInputConnection? = null
    val editor = TerminalInputConnection(
      view = this,
      acceptsInput = { acceptsInput },
      emit = {
        if (modifiedInput) resetEditor()
        emit(data = it)
      },
      selectionChanged = { start, end, composingStart, composingEnd ->
        imm.updateSelection(this, start, end, composingStart, composingEnd)
      },
      keyEvent = {
        connection = created
        handleKey(it)
      },
      overflow = ::resetEditor,
      extractedTextChanged = { token, text -> imm.updateExtractedText(this, token, text) },
      onClosed = {
        openConnections.remove(created)
        if (connection === created) connection = openConnections.lastOrNull()
      },
      initialContextOffset = TerminalInputConnection.INITIAL_CONTEXT_OFFSET,
    ).also {
      created = it
      connection = it
      openConnections.add(it)
    }
    return when {
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> TerminalInputConnectionApi34(editor)
      Build.VERSION.SDK_INT >= Build.VERSION_CODES.S -> TerminalInputConnectionApi31(editor)
      else -> editor
    }
  }

  fun focusInput() {
    if (!inputEnabled || binding.isEmpty()) return
    isFocusableInTouchMode = true
    isFocusable = true
    requestFocus()
    // Run after WebView touch focus and after a newly mounted view is attached.
    post {
      if (!inputEnabled || binding.isEmpty() || !isAttachedToWindow || !hasWindowFocus()) return@post
      requestFocus()
      if (connection?.surroundingTextOffset() == null) imm.restartInput(this)
      imm.showSoftInput(this, InputMethodManager.SHOW_IMPLICIT)
    }
  }

  private fun retireConnections() {
    openConnections.forEach { it.retire() }
    openConnections.clear()
    connection = null
  }

  private fun retireInput() {
    retireConnections()
    keys.reset()
    pressedKeys.clear()
  }

  private fun releaseFocus() {
    isFocusableInTouchMode = false
    isFocusable = false
  }

  fun blurInput() {
    val ownedKeyboard = isFocused
    retireInput()
    releaseFocus()
    clearFocus()
    // React Native's Keyboard.dismiss only knows registered TextInputs. Hide
    // our own IME, while leaving an editor that already took focus alone.
    if (ownedKeyboard) imm.hideSoftInputFromWindow(windowToken, 0)
  }

  /**
   * Stop taking input but keep focus, so the keyboard stays up for the editor
   * that is about to take it. Blurring first would hide it and show it again.
   */
  fun handOver() {
    if (!inputEnabled) return
    if (!isFocused) {
      inputEnabled = false
      return
    }
    retireInput()
    handingOver = true
    inputEnabled = false
    handingOver = false
  }

  fun resetEditor() {
    retireConnections()
    keys.reset()
    if (isFocused) imm.restartInput(this)
  }

  /** Rail/paste commands share the UI-thread event stream with IME operations. */
  fun barrier(expectedBinding: String, commandId: Int) {
    if (binding != expectedBinding) return
    resetEditor()
    emit(commandId = commandId)
  }

  private fun handleKey(event: KeyEvent): Boolean {
    if (!acceptsInput) return false
    if (event.action == KeyEvent.ACTION_UP) return pressedKeys.remove(event.keyCode)
    val data = keys.encode(event) ?: return false
    pressedKeys.add(event.keyCode)
    if (data.isEmpty()) return true // A hardware dead key waits for its next key.
    // A keyboard may switch from composing text to DEL events mid-word, or
    // send DEL after closeConnection()/resetEditor() before a new connection opens.
    // Keep the connection alive for repeats, even past the local boundary.
    val editor = connection?.takeIf { it.isOpen }
    // The app encodes a plain DEL for the Kitty protocol, so it needs no restart either.
    val plainBackspace = data == TerminalInputConnection.BACKSPACE || keys.kittyKeyboardReportAll && event.hasNoModifiers()
    if (event.keyCode == KeyEvent.KEYCODE_DEL && plainBackspace) {
      if (editor != null) return editor.deleteBackwardKey()
      emit(data = TerminalInputConnection.BACKSPACE)
      return true
    }
    if (event.keyCode == KeyEvent.KEYCODE_FORWARD_DEL && (editor == null || editor.editable.isEmpty())) {
      emit(data = data)
      return true
    }
    // Gboard forwards physical keys here for a visible password. A restart would lose
    // the keys right behind this one, and without a preedit there is nothing to end.
    if (event.deviceId != KeyCharacterMap.VIRTUAL_KEYBOARD && editor != null && editor.editable.isEmpty()) {
      editor.forgetCommitted()
      emit(data = data)
      return true
    }
    retireConnections()
    // Preserve hardware dead-key state until the encoder has consumed it.
    imm.restartInput(this)
    emit(data = data)
    return true
  }

  override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean = handleKey(event) || super.onKeyDown(keyCode, event)
  override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean =
    pressedKeys.remove(keyCode) || super.onKeyUp(keyCode, event)
  override fun onKeyMultiple(keyCode: Int, repeatCount: Int, event: KeyEvent): Boolean =
    handleKey(event) || super.onKeyMultiple(keyCode, repeatCount, event)

  override fun onFocusChanged(gainFocus: Boolean, direction: Int, previouslyFocusedRect: Rect?) {
    super.onFocusChanged(gainFocus, direction, previouslyFocusedRect)
    if (gainFocus) return
    resetEditor()
    if (!inputEnabled) releaseFocus()
  }

  override fun onWindowFocusChanged(hasWindowFocus: Boolean) {
    super.onWindowFocusChanged(hasWindowFocus)
    syncBackHandler(hasWindowFocus)
    if (!hasWindowFocus) resetEditor()
    else if (inputEnabled && isFocused) resetEditor()
  }

  // The system otherwise spends Back on hiding the keyboard, and React navigation
  // never hears of it. The app sets this only while Back should come here.
  var interceptBack = false
    set(value) {
      if (field == value) return
      field = value
      syncBackHandler()
    }
  private var unregisterBack: (() -> Unit)? = null
  /** The Back press whose key events belong to this view, by its down time. */
  private var backPressDownTime: Long? = null

  private fun reportBack() {
    if (interceptBack && hasWindowFocus() && binding.isNotEmpty()) {
      onTerminalInput?.invoke(mapOf("binding" to binding, "back" to true))
    }
  }

  // Only PRIORITY_OVERLAY runs before the keyboard's own callback. A registration
  // that outlives its need would swallow Back for the rest of the app.
  private fun syncBackHandler(windowFocused: Boolean = hasWindowFocus()) {
    if (!backArrivesByCallback || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return
    val wanted = interceptBack && isAttachedToWindow && windowFocused
    if (!wanted) {
      unregisterBack?.invoke()
      unregisterBack = null
    } else if (unregisterBack == null) {
      val dispatcher = findOnBackInvokedDispatcher() ?: return
      val callback = android.window.OnBackInvokedCallback { reportBack() }
      dispatcher.registerOnBackInvokedCallback(android.window.OnBackInvokedDispatcher.PRIORITY_OVERLAY, callback)
      unregisterBack = { dispatcher.unregisterOnBackInvokedCallback(callback) }
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    syncBackHandler()
  }

  // From Android 16 a Back key runs the callback between its down and up events,
  // so there the key events are only swallowed. By the time the up event arrives
  // the app may have stopped intercepting; the press still belongs to this view.
  override fun onKeyPreIme(keyCode: Int, event: KeyEvent): Boolean {
    if (keyCode != KeyEvent.KEYCODE_BACK) return super.onKeyPreIme(keyCode, event)
    if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
      backPressDownTime = if (interceptBack && acceptsInput) event.downTime else null
    }
    if (backPressDownTime != event.downTime) return super.onKeyPreIme(keyCode, event)
    if (event.action == KeyEvent.ACTION_UP) {
      backPressDownTime = null
      if (!backArrivesByCallback && !event.isCanceled) reportBack()
    }
    return true
  }

  override fun onDetachedFromWindow() {
    unregisterBack?.invoke()
    unregisterBack = null
    blurInput()
    super.onDetachedFromWindow()
  }

  private fun emit(data: String? = null, commandId: Int? = null) {
    val payload = mutableMapOf<String, Any>("binding" to binding).apply {
      if (data != null) put("data", data)
      if (commandId != null) put("commandId", commandId)
    }
    onTerminalInput?.invoke(payload)
  }
}
