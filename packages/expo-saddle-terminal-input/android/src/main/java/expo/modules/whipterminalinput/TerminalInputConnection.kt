package expo.modules.whipterminalinput

import android.text.Editable
import android.text.Selection
import android.text.SpannableStringBuilder
import android.text.SpannedString
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.BaseInputConnection
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedText
import android.view.inputmethod.ExtractedTextRequest

/**
 * An editor for active IME composition. Mutations are sent immediately and
 * committed text is discarded, even inside an IME batch edit.
 * Navigation, paste, focus and session boundaries retire the whole connection.
 */
internal class TerminalInputConnection(
  view: View,
  private val acceptsInput: () -> Boolean,
  private val emit: (String) -> Unit,
  private val selectionChanged: (Int, Int, Int, Int) -> Unit,
  private val keyEvent: (KeyEvent) -> Boolean,
  private val overflow: () -> Unit,
  private val extractedTextChanged: (Int, ExtractedText) -> Unit = { _, _ -> },
  private val onClosed: () -> Unit = {},
  private val initialContextOffset: Int = 0,
) : BaseInputConnection(view, true) {
  private val buffer = SpannableStringBuilder()
  private var open = true
  private var batchDepth = 0
  private var mutationDepth = 0
  private var selectionDirty = false
  private var discardPending = false
  private var terminalCursor = 0
  private var contextOffset = initialContextOffset
  private var committedTail = ""
  private var rejectedCommittedPrefix: String? = null
  private var extractedRequest: ExtractedTextRequest? = null
  val isOpen: Boolean get() = open
  private val active: Boolean get() = open && acceptsInput()

  init { Selection.setSelection(buffer, 0) }

  // A blank preedit is not the start of a sentence. Some IMEs query this
  // independently of the capitalization flags supplied in EditorInfo.
  override fun getCursorCapsMode(reqModes: Int): Int = 0

  override fun getEditable(): Editable = buffer

  fun retire() {
    open = false
    batchDepth = 0
    discardPending = false
    committedTail = ""
    rejectedCommittedPrefix = null
    extractedRequest = null
    forgetText()
  }

  /** A key went to the terminal directly, so committed text no longer ends at the cursor. */
  fun forgetCommitted() {
    committedTail = ""
    rejectedCommittedPrefix = null
  }

  override fun closeConnection() {
    retire()
    onClosed()
  }

  override fun beginBatchEdit(): Boolean {
    if (!active) return false
    batchDepth++
    return true
  }

  override fun endBatchEdit(): Boolean {
    if (!active || batchDepth == 0) return false
    batchDepth--
    if (batchDepth == 0 && discardPending) {
      discardPending = false
      discardFinishedText()
    }
    reportSelection()
    return batchDepth > 0
  }

  override fun commitText(text: CharSequence?, newCursorPosition: Int): Boolean {
    val value = resolveRejectedRange(terminalText(text))
    return mutate { super.commitText(value, newCursorPosition) }
  }

  override fun setComposingText(text: CharSequence?, newCursorPosition: Int): Boolean {
    val value = resolveRejectedRange(terminalText(text))
    val hasNewline = '\r' in value
    val result = mutate {
      super.setComposingText(value, newCursorPosition).also {
        if (hasNewline) super.finishComposingText()
      }
    }
    if (result && hasNewline) {
      retire()
      overflow()
    }
    return result
  }

  override fun setComposingRegion(start: Int, end: Int): Boolean {
    if (!active) return false
    val localStart = start - contextOffset
    val localEnd = end - contextOffset
    if (!validRange(localStart, localEnd)) {
      recordRejectedCommittedRange(start, end)
      return false
    }
    rejectedCommittedPrefix = null
    return mutate { super.setComposingRegion(localStart, localEnd) }
  }

  override fun finishComposingText(): Boolean {
    rejectedCommittedPrefix = null
    return mutate(discardImmediately = batchDepth == 0) { super.finishComposingText() }
  }

  /** API 34 range replacements may revise only the live preedit. */
  fun replaceTextRange(start: Int, end: Int, text: CharSequence, newCursorPosition: Int): Boolean {
    if (!active) return false
    val localStart = start - contextOffset
    val localEnd = end - contextOffset
    if (buffer.isEmpty() || !validRange(localStart, localEnd)) {
      recordRejectedCommittedRange(start, end)
      return false
    }
    rejectedCommittedPrefix = null
    return mutate {
      // Call the base operations inside one mutation. Calling our public finish
      // operation here would discard the preedit before the range is replaced.
      super.finishComposingText()
      super.setSelection(localStart, localEnd)
      super.commitText(terminalText(text), newCursorPosition)
    }
  }

  override fun setSelection(start: Int, end: Int): Boolean {
    if (!active) return false
    val localStart = start - contextOffset
    val localEnd = end - contextOffset
    if (!validRange(localStart, localEnd)) {
      recordRejectedCommittedRange(start, end)
      return false
    }
    rejectedCommittedPrefix = null
    return mutate(discardImmediately = batchDepth == 0) { super.setSelection(localStart, localEnd) }
  }

  private fun validRange(start: Int, end: Int) = start in 0..buffer.length && end in 0..buffer.length &&
    isCodePointBoundary(start) && isCodePointBoundary(end)

  fun surroundingTextOffset(): Int? = if (active) contextOffset else null

  /**
   * Stand-in text reported before the preedit, up to [room] long. SwiftKey sends
   * nothing for Backspace when it sees no text to delete, but the remote line may
   * have some. It ends mid-sentence so that no keyboard capitalizes what follows.
   */
  fun contextPadding(room: Int = PADDING_LENGTH): String =
    if (initialContextOffset == 0) "" else CONTEXT_PADDING.takeLast(minOf(room, contextOffset).coerceAtLeast(0))

  override fun getTextBeforeCursor(length: Int, flags: Int): CharSequence? {
    if (!active || length < 0) return null
    val text = super.getTextBeforeCursor(length, flags) ?: return null
    val padding = contextPadding(length - text.length)
    return if (padding.isEmpty()) text else SpannableStringBuilder(padding).append(text)
  }

  override fun getTextAfterCursor(length: Int, flags: Int): CharSequence? =
    if (active && length >= 0) super.getTextAfterCursor(length, flags) else null

  override fun getSelectedText(flags: Int): CharSequence? =
    if (active) super.getSelectedText(flags) else null

  override fun getExtractedText(request: ExtractedTextRequest?, flags: Int): ExtractedText? {
    if (!active || request == null) return null
    if (flags and GET_EXTRACTED_TEXT_MONITOR != 0) extractedRequest = request
    return extractText(request.flags)
  }

  private fun extractText(flags: Int) = ExtractedText().apply {
    val padding = contextPadding()
    val padded = SpannableStringBuilder(padding).append(buffer)
    text = if (flags and GET_TEXT_WITH_STYLES != 0) SpannedString(padded) else padded.toString()
    startOffset = contextOffset - padding.length
    partialStartOffset = -1
    partialEndOffset = -1
    selectionStart = padding.length + Selection.getSelectionStart(buffer)
    selectionEnd = padding.length + Selection.getSelectionEnd(buffer)
  }

  override fun deleteSurroundingText(beforeLength: Int, afterLength: Int): Boolean =
    deleteAroundSelection(beforeLength, afterLength, false)

  override fun deleteSurroundingTextInCodePoints(beforeLength: Int, afterLength: Int): Boolean =
    deleteAroundSelection(beforeLength, afterLength, true)

  fun deleteBackwardKey(): Boolean {
    if (!active) return false
    rejectedCommittedPrefix = null
    val start = minOf(Selection.getSelectionStart(buffer), Selection.getSelectionEnd(buffer))
    val end = maxOf(Selection.getSelectionStart(buffer), Selection.getSelectionEnd(buffer))
    if (start != end) {
      return mutate {
        buffer.delete(start, end)
        true
      }
    }
    val loneSurrogateBefore = start > 0 && Character.isSurrogate(buffer[start - 1]) &&
      !(start >= 2 && Character.isHighSurrogate(buffer[start - 2]) && Character.isLowSurrogate(buffer[start - 1]))
    if (loneSurrogateBefore) {
      return mutate {
        buffer.delete(start - 1, start)
        true
      }
    }
    return deleteSurroundingTextInCodePoints(1, 0)
  }

  private fun deleteAroundSelection(beforeLength: Int, afterLength: Int, codePoints: Boolean): Boolean {
    if (!active || beforeLength < 0 || afterLength < 0) return false
    rejectedCommittedPrefix = null
    val start = minOf(Selection.getSelectionStart(buffer), Selection.getSelectionEnd(buffer))
    val end = maxOf(Selection.getSelectionStart(buffer), Selection.getSelectionEnd(buffer))
    val before = beforeLength.coerceAtMost(MAX_PREEDIT)
    val after = afterLength.coerceAtMost(MAX_PREEDIT)
    var left = if (codePoints) Character.offsetByCodePoints(buffer, start, -minOf(before, codePointCount(0, start)))
      else (start - before).coerceAtLeast(0)
    var right = if (codePoints) Character.offsetByCodePoints(buffer, end, minOf(after, codePointCount(end, buffer.length)))
      else (end.toLong() + after).coerceAtMost(buffer.length.toLong()).toInt()
    // Never split a UTF-16 pair, even for an IME using the code-unit API.
    if (!isCodePointBoundary(left)) left--
    if (!isCodePointBoundary(right)) right++
    if (codePoints && !validSurrogates(buffer.substring(left, right))) return true
    val knownBefore = if (codePoints) codePointCount(left, start) else start - left
    val knownAfter = if (codePoints) codePointCount(end, right) else right - end
    return mutate {
      // Delete outside the selection, preserving Android's selection/spans.
      buffer.delete(end, right)
      buffer.delete(left, start)
      reconcileText() // Explicit edits outside preedit are relative to its boundaries.
      val cursor = terminalCursor
      val data = StringBuilder()
      if (before > knownBefore) {
        val remoteDeletes = before - knownBefore
        // Keep the reported caret moving back through discarded commits without
        // hitting index 0, where Android IMEs can suppress further Backspace.
        contextOffset = if (initialContextOffset > 0) {
          val remaining = contextOffset - remoteDeletes
          if (remaining >= 1) remaining else initialContextOffset
        } else {
          (contextOffset - remoteDeletes).coerceAtLeast(0)
        }
        committedTail = dropLastCodePoints(committedTail, remoteDeletes)
        data.append(moveCursor(0)).append(BACKSPACE.repeat(remoteDeletes))
      }
      if (after > knownAfter) {
        data.append(moveCursor(codePointCount(0, buffer.length)))
          .append(DELETE.repeat(after - knownAfter))
      }
      data.append(moveCursor(cursor))
      if (data.isNotEmpty()) emit(data.toString())
      true
    }
  }

  override fun sendKeyEvent(event: KeyEvent): Boolean {
    if (!active) return false
    rejectedCommittedPrefix = null
    return keyEvent(event)
  }

  override fun performEditorAction(actionCode: Int): Boolean {
    if (!active || actionCode == EditorInfo.IME_ACTION_NONE) return false
    return keyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ENTER))
  }

  private var sentText = ""

  private fun terminalText(text: CharSequence?): String =
    text?.toString()?.replace("\r\n", "\r")?.replace('\n', '\r') ?: ""

  private inline fun mutate(discardImmediately: Boolean = true, operation: () -> Boolean): Boolean {
    if (!active) return false
    mutationDepth++
    try {
      val result = operation()
      reconcileText()
      if (discardImmediately) {
        discardPending = false
        discardFinishedText()
      } else if (buffer.isNotEmpty() && getComposingSpanStart(buffer) < 0) {
        discardPending = true
      }
      selectionDirty = true
      return result
    } finally {
      mutationDepth--
      reportSelection()
      if (buffer.length > MAX_PREEDIT) overflow()
    }
  }

  private fun reconcileText() {
    val next = buffer.toString()
    val oldPoints = sentText.codePoints().toArray()
    val newPoints = next.codePoints().toArray()
    var prefix = 0
    while (prefix < minOf(oldPoints.size, newPoints.size) && oldPoints[prefix] == newPoints[prefix]) prefix++
    var suffix = 0
    while (suffix < minOf(oldPoints.size, newPoints.size) - prefix
      && oldPoints[oldPoints.lastIndex - suffix] == newPoints[newPoints.lastIndex - suffix]) suffix++
    val data = StringBuilder()
    if (sentText != next) {
      data.append(moveCursor(oldPoints.size - suffix))
      data.append(BACKSPACE.repeat(oldPoints.size - suffix - prefix))
      data.append(String(newPoints, prefix, newPoints.size - suffix - prefix))
      terminalCursor = newPoints.size - suffix
    }
    sentText = next
    val selection = Selection.getSelectionEnd(buffer).coerceIn(0, buffer.length)
    data.append(moveCursor(codePointCount(0, selection)))
    if (data.isNotEmpty()) emit(data.toString())
  }

  private fun moveCursor(position: Int): String {
    val delta = position - terminalCursor
    terminalCursor = position
    return if (delta < 0) LEFT.repeat(-delta) else RIGHT.repeat(delta)
  }

  private fun forgetText() {
    removeComposingSpans(buffer)
    buffer.clear()
    Selection.setSelection(buffer, 0)
    sentText = ""
    terminalCursor = 0
  }

  private fun discardFinishedText() {
    if (buffer.isEmpty() || getComposingSpanStart(buffer) >= 0) return
    val finished = buffer.toString()
    committedTail = if ('\r' in finished) {
      ""
    } else {
      (committedTail + finished).takeLast(MAX_COMMITTED_TAIL)
    }
    // Keep absolute IME positions so committed ranges stay outside the preedit.
    contextOffset += buffer.length
    forgetText()
  }

  private fun recordRejectedCommittedRange(start: Int, end: Int) {
    val low = minOf(start, end)
    val high = maxOf(start, end)
    val span = high - low
    rejectedCommittedPrefix = if (buffer.isEmpty() && high == contextOffset && span in 1..committedTail.length) {
      committedTail.substring(committedTail.length - span)
    } else {
      null
    }
  }

  /** Text that follows a rejected range replaces that range, whatever the IME was told. */
  private fun resolveRejectedRange(text: String): String {
    val prefix = rejectedCommittedPrefix.also { rejectedCommittedPrefix = null }
    if (!active || prefix == null || buffer.isNotEmpty()) return text
    if (prefix.startsWith(text)) {
      // Some IMEs implement Backspace by composing a shorter copy of the word.
      reclaimCommitted(prefix)
      return text
    }
    return text.removePrefix(prefix)
  }

  /** Make text that was already sent the live preedit again, without sending it. */
  private fun reclaimCommitted(text: String) {
    contextOffset -= text.length
    committedTail = committedTail.removeSuffix(text)
    buffer.append(text)
    Selection.setSelection(buffer, buffer.length)
    setComposingSpans(buffer)
    sentText = text
    terminalCursor = codePointCount(0, buffer.length)
  }

  private fun dropLastCodePoints(text: String, count: Int): String {
    if (text.isEmpty() || count <= 0) return text
    var end = text.length
    var remaining = count
    while (end > 0 && remaining > 0) {
      end = Character.offsetByCodePoints(text, end, -1)
      remaining--
    }
    return text.substring(0, end)
  }

  private fun reportSelection() {
    if (!active || !selectionDirty || batchDepth > 0 || mutationDepth > 0) return
    selectionDirty = false
    val composingStart = getComposingSpanStart(buffer)
    val composingEnd = getComposingSpanEnd(buffer)
    selectionChanged(contextOffset + Selection.getSelectionStart(buffer), contextOffset + Selection.getSelectionEnd(buffer),
      if (composingStart >= 0) contextOffset + composingStart else -1,
      if (composingEnd >= 0) contextOffset + composingEnd else -1)
    extractedRequest?.let { extractedTextChanged(it.token, extractText(it.flags)) }
  }

  private fun isCodePointBoundary(index: Int): Boolean = index == 0 || index == buffer.length ||
    !(Character.isHighSurrogate(buffer[index - 1]) && Character.isLowSurrogate(buffer[index]))

  private fun codePointCount(start: Int, end: Int): Int = Character.codePointCount(buffer, start, end)

  private fun validSurrogates(text: String): Boolean {
    var index = 0
    while (index < text.length) {
      val character = text[index++]
      if (Character.isHighSurrogate(character)) {
        if (index == text.length || !Character.isLowSurrogate(text[index++])) return false
      } else if (Character.isLowSurrogate(character)) return false
    }
    return true
  }

  companion object {
    const val INITIAL_CONTEXT_OFFSET = 1024
    private const val PADDING_LENGTH = 64
    // Short words, because a held Backspace deletes a whole word at a time.
    val CONTEXT_PADDING = "x ".repeat(PADDING_LENGTH / 2)
    const val MAX_COMMITTED_TAIL = 64
    const val MAX_PREEDIT = 1024
    const val BACKSPACE = "\u007f"
    const val DELETE = "\u001b[3~"
    const val LEFT = "\u001b[D"
    const val RIGHT = "\u001b[C"
  }
}
