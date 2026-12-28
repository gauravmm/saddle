package expo.modules.whipterminalinput

import android.text.Selection
import android.view.KeyEvent
import android.view.View
import android.view.inputmethod.EditorInfo
import android.view.inputmethod.ExtractedText
import android.view.inputmethod.ExtractedTextRequest
import android.view.inputmethod.InputConnection
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], manifest = Config.NONE)
class TerminalInputConnectionTest {
  private lateinit var input: TerminalInputConnection
  private val writes = mutableListOf<String>()
  private val selections = mutableListOf<List<Int>>()
  private val events = mutableListOf<KeyEvent>()
  private var acceptsInput = true
  private var overflows = 0
  private val extractedUpdates = mutableListOf<Pair<Int, ExtractedText>>()

  @Before fun setup() {
    input = newConnection()
  }

  private fun newConnection() = TerminalInputConnection(
    View(RuntimeEnvironment.getApplication()), { acceptsInput }, writes::add,
    { start, end, composingStart, composingEnd -> selections.add(listOf(start, end, composingStart, composingEnd)) },
    { events.add(it); true }, { overflows++ },
    { token, text -> extractedUpdates.add(token to text) },
  )

  @Test fun slashAndResumeAreDeliveredBeforeCompositionFinishes() {
    input.beginBatchEdit()
    for (text in listOf("/", "/r", "/re", "/res", "/resu", "/resum", "/resume")) {
      input.setComposingText(text, 1)
      assertEquals(text, writes.joinToString(""))
    }
    assertTrue(selections.isEmpty())
    assertFalse(input.endBatchEdit())
    assertEquals(listOf(7, 7, 0, 7), selections.last())
    input.commitText("/resume", 1)
    input.finishComposingText()
    assertEquals("/resume", writes.joinToString(""))
    assertEquals("", input.getTextBeforeCursor(100, 0).toString())
  }

  @Test fun composingAutocorrectionOnlyEditsTheCurrentTransaction() {
    input.commitText("git ", 1)
    input.setComposingText("analuz", 1)
    input.setComposingText("analyze", 1)
    input.commitText("analyze ", 1)
    assertEquals(listOf("git ", "analuz", "\u007f\u007fyze", " "), writes)
    assertEquals("", input.editable.toString())
  }

  @Test fun suggestionReplacementIsDeliveredImmediatelyBeforeBatchEnds() {
    input.setComposingText("teh", 1)
    input.beginBatchEdit()
    assertTrue(TerminalInputConnectionApi34(input).replaceText(0, 3, "the", 1, null))
    assertEquals(listOf("teh", "\u007f\u007fhe"), writes)
    assertEquals("", input.editable.toString())
    input.endBatchEdit()
  }

  @Test fun individualLetterCommitsAreDeliveredAndForgottenInsideABatch() {
    val modern = TerminalInputConnectionApi34(input)
    modern.beginBatchEdit()
    for (letter in "teh") {
      modern.commitText(letter.toString(), 1)
      assertEquals(letter.toString(), writes.last())
      assertEquals("", input.getTextBeforeCursor(100, 0).toString())
    }
    assertFalse(modern.replaceText(0, 3, "the", 1, null))
    assertFalse(modern.replaceText(3, 3, "the", 1, null))
    assertFalse(modern.setComposingRegion(0, 3))
    assertEquals(listOf("t", "e", "h"), writes)
    modern.endBatchEdit()
    assertEquals(listOf(3, 3, -1, -1), selections.last())
  }

  @Test fun onlyLivePreeditIsAddressableAtTheReportedImeCoordinates() {
    val modern = TerminalInputConnectionApi34(input)
    modern.commitText("earlier ", 1)
    modern.setComposingText("teh", 1)
    assertEquals("teh", input.editable.toString())
    assertEquals(listOf(11, 11, 8, 11), selections.last())
    val surrounding = modern.getSurroundingText(100, 100, 0)!!
    assertEquals("teh", surrounding.text.toString())
    assertEquals(8, surrounding.offset)
    assertEquals(3, surrounding.selectionStart)
    assertFalse(modern.replaceText(0, 7, "stale", 1, null))
    val extracted = modern.getExtractedText(ExtractedTextRequest(), 0)!!
    assertEquals(8, extracted.startOffset)
    assertEquals(3, extracted.selectionStart)
    assertTrue(modern.replaceText(8, 11, "the", 1, null))
    assertEquals("\u007f\u007fhe", writes.last())
    modern.setComposingText("next", 1)
    assertFalse(modern.replaceText(8, 11, "stale", 1, null))
    assertEquals("next", writes.last())
  }

  @Test fun suggestionReplacementHonorsItsRangeAndCursorWithoutEditingCommittedHistory() {
    input.commitText("earlier ", 1)
    input.setComposingText("ab😀cd", 1)
    val modern = TerminalInputConnectionApi34(input)
    assertFalse(modern.replaceText(11, 12, "x", 1, null)) // Inside a surrogate pair.
    assertFalse(modern.replaceText(0, 100, "x", 1, null))
    assertEquals(listOf("earlier ", "ab😀cd"), writes)
    assertTrue(modern.replaceText(12, 10, "好", 1, null)) // Reversed range.
    assertEquals("\u001b[D\u001b[D\u007f好", writes.last())
    assertEquals("", input.editable.toString())
    assertFalse(modern.replaceText(0, 2, "stale", 1, null))
    assertTrue(modern.commitText("!", 1, null))
    assertEquals("!", writes.last())
    input.retire()
    assertFalse(modern.replaceText(0, 0, "late", 1, null))
    assertFalse(modern.commitText("late", 1, null))
  }

  @Test fun dictationCanReadAndReviseLivePreeditWithoutReplayingCommittedText() {
    input.commitText("earlier ", 1)
    val request = ExtractedTextRequest().apply { token = 7 }
    assertEquals("", input.getExtractedText(request, InputConnection.GET_EXTRACTED_TEXT_MONITOR)!!.text)
    input.beginBatchEdit()
    input.setComposingText("turn on", 1)
    assertEquals(listOf("earlier ", "turn on"), writes)
    assertTrue(extractedUpdates.isEmpty())
    input.endBatchEdit()
    val (token, snapshot) = extractedUpdates.last()
    assertEquals(7, token)
    assertEquals("turn on", snapshot.text.toString())
    assertEquals(7, snapshot.selectionEnd)
    input.setComposingText("turn off", 1)
    assertEquals("\u007f" + "ff", writes.last())
    assertEquals("turn on", snapshot.text.toString()) // Snapshots cannot mutate under the IME.
    input.commitText("turn off", 1)
    assertEquals("", extractedUpdates.last().second.text.toString())
    input.retire()
    assertNull(input.getExtractedText(request, 0))
    assertFalse(input.commitText("late transcript", 1))
  }

  @Test fun finishDoesNotResendPreeditAndTheNextCommitCannotDeleteIt() {
    input.setComposingText("old", 1)
    input.finishComposingText()
    assertFalse(input.setComposingRegion(0, 100))
    input.commitText("new", 1)
    assertEquals(listOf("old", "new"), writes)
  }

  @Test fun selectionAndComposingRegionReplaceOnlyTheSelectedPreedit() {
    input.setComposingText("abcd", 1)
    input.setComposingRegion(1, 3)
    input.setComposingText("X", 1)
    assertEquals("aXd", input.editable.toString())
    assertEquals(listOf("abcd", "\u001b[D\u007f\u007fX"), writes)
    assertEquals("aX", input.getTextBeforeCursor(100, 0).toString())
    assertEquals("d", input.getTextAfterCursor(100, 0).toString())
    input.setSelection(2, 1) // Android permits reversed selections.
    assertEquals("X", input.getSelectedText(0).toString())
    input.finishComposingText()
    assertEquals("", input.editable.toString())
  }

  @Test fun cursorPositionsAreHonoredDuringComposition() {
    input.setComposingText("abc", 0)
    assertEquals(0, Selection.getSelectionEnd(input.editable))
    assertEquals("abc\u001b[D\u001b[D\u001b[D", writes.joinToString(""))
    input.setSelection(2, 2)
    assertEquals("\u001b[C\u001b[C", writes.last())
    assertFalse(input.setSelection(-1, 2))
    assertFalse(input.setSelection(0, 100))
  }

  @Test fun supplementaryCharactersUseOneTerminalDeletion() {
    input.setComposingText("a😀", 1)
    input.setComposingText("a好", 1)
    assertEquals(listOf("a😀", "\u007f好"), writes)
    assertFalse(input.setSelection(100, 100))
  }

  @Test fun codeUnitDeletionDoesNotSplitSurrogatePairs() {
    input.setComposingText("a😀", 1)
    input.deleteSurroundingText(1, 0)
    assertEquals("a", input.editable.toString())
    assertEquals("\u007f", writes.last())
  }

  @Test fun codePointDeletionCanEditBothSidesOfTheCursor() {
    input.setComposingText("a😀bc", 1)
    input.setSelection(3, 3)
    input.deleteSurroundingTextInCodePoints(1, 1)
    assertEquals("ac", input.editable.toString())
    assertEquals(1, Selection.getSelectionEnd(input.editable))
    assertEquals("\u001b[C\u007f\u007f", writes.last())
  }

  @Test fun invalidSurrogatesDoNotEmitPartialCodePointDeletion() {
    input.setComposingText("\uD800x", 1)
    writes.clear()
    input.deleteSurroundingTextInCodePoints(2, 0)
    assertTrue(writes.isEmpty())
  }

  @Test fun repeatedAndBulkDeletionKeepEmittingWhenThePreeditIsEmpty() {
    input.commitText("git ", 1)
    input.setComposingText("😀", 1)
    val presses = TerminalInputConnection.MAX_PREEDIT + 2
    repeat(presses) { assertTrue(input.deleteSurroundingText(1, 0)) }
    assertTrue(input.deleteSurroundingTextInCodePoints(12, 2))
    val bulk = "\u007f".repeat(12) + "\u001b[3~".repeat(2)
    assertEquals(listOf("git ", "😀") + List(presses) { "\u007f" } + bulk, writes)
    assertEquals("", input.getTextBeforeCursor(100, 0).toString())
  }

  @Test fun nestedBatchesDeferSelectionNotificationsButNeverInput() {
    input.beginBatchEdit()
    input.beginBatchEdit()
    input.setComposingText("a", 1)
    assertEquals(listOf("a"), writes)
    assertTrue(input.endBatchEdit())
    assertTrue(selections.isEmpty())
    assertFalse(input.endBatchEdit())
    assertEquals(1, selections.size)
    assertFalse(input.endBatchEdit())
  }

  @Test fun staleImeCallsAfterTabHistoryCtrlCOrPasteCannotDeleteOrReinsertText() {
    for (boundary in listOf("\t", "\u001b[A", "\u0003", "pasted")) {
      writes.clear()
      val old = newConnection()
      old.setComposingText("git ch", 1)
      old.retire() // The view retires/restarts input before the external action.
      writes.add(boundary)
      assertFalse(old.commitText("git change", 1))
      assertFalse(old.setComposingText("stale", 1))
      assertFalse(old.setSelection(0, 0))
      assertFalse(old.deleteSurroundingText(5, 0))
      assertFalse(old.deleteSurroundingTextInCodePoints(5, 0))
      assertFalse(old.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DEL)))
      val fresh = newConnection()
      fresh.setComposingText("x", 1)
      fresh.commitText("x", 1)
      assertEquals(listOf("git ch", boundary, "x"), writes)
    }
  }

  @Test fun closeAndFocusLossRejectInputAndQueries() {
    input.setComposingText("abc", 1)
    acceptsInput = false
    assertFalse(input.commitText("x", 1))
    assertNull(input.getTextBeforeCursor(10, 0))
    acceptsInput = true
    input.closeConnection()
    assertEquals(0, input.editable.length)
    assertFalse(input.beginBatchEdit())
    assertFalse(input.finishComposingText())
  }

  @Test fun actionsAndKeyEventsReachTheSharedHardwareHandlerImmediately() {
    input.setComposingText("/", 1)
    assertTrue(input.performEditorAction(EditorInfo.IME_ACTION_GO))
    assertEquals(KeyEvent.KEYCODE_ENTER, events.last().keyCode)
    input.sendKeyEvent(KeyEvent(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_DOWN))
    assertEquals(KeyEvent.KEYCODE_DPAD_DOWN, events.last().keyCode)
    assertEquals(listOf("/"), writes)
  }

  @Test fun preeditIsBounded() {
    input.setComposingText("a".repeat(TerminalInputConnection.MAX_PREEDIT + 1), 1)
    assertEquals(1, overflows)
  }

  @Test fun imeNewlineIsAnImmediateEnterAndForgetsPreedit() {
    input.setComposingText("/", 1)
    input.commitText("/\n", 1)
    assertEquals(listOf("/", "\r"), writes)
    assertEquals(0, input.editable.length)
  }

  @Test fun initialVirtualOffsetAllowsImmediateBackspaceAndNeverReachesZero() {
    val offsetConnection = TerminalInputConnection(
      View(RuntimeEnvironment.getApplication()), { acceptsInput }, writes::add,
      { start, end, composingStart, composingEnd -> selections.add(listOf(start, end, composingStart, composingEnd)) },
      { events.add(it); true }, { overflows++ },
      { token, text -> extractedUpdates.add(token to text) },
      initialContextOffset = TerminalInputConnection.INITIAL_CONTEXT_OFFSET,
    )
    assertEquals(TerminalInputConnection.INITIAL_CONTEXT_OFFSET, offsetConnection.surroundingTextOffset())
    // Immediate backspace on an untouched empty editor emits DEL right away.
    assertTrue(offsetConnection.deleteSurroundingText(1, 0))
    assertTrue(offsetConnection.deleteSurroundingTextInCodePoints(1, 0))
    assertTrue(offsetConnection.deleteBackwardKey())
    assertEquals(listOf("\u007f", "\u007f", "\u007f"), writes)
    assertEquals(TerminalInputConnection.INITIAL_CONTEXT_OFFSET - 3, offsetConnection.surroundingTextOffset())

    // Deleting past the entire virtual offset re-anchors above zero so IMEs never see cursor 0.
    val extraDeletes = TerminalInputConnection.INITIAL_CONTEXT_OFFSET + 32
    repeat(extraDeletes) {
      assertTrue(offsetConnection.deleteSurroundingText(1, 0))
      val offset = offsetConnection.surroundingTextOffset()!!
      assertTrue("contextOffset must remain positive for IME backspace", offset >= 1)
      assertTrue(selections.last()[0] >= 1)
    }
    assertEquals(3 + extraDeletes, writes.size)
    assertTrue(offsetConnection.getExtractedText(ExtractedTextRequest(), 0)!!.startOffset >= 1)
  }

  @Test fun batchAutocompleteAfterFinishComposingTextDoesNotReplicateWord() {
    // Pattern 1: finishComposingText -> setComposingRegion -> commitText inside a batch.
    input.setComposingText("word", 1)
    input.beginBatchEdit()
    assertTrue(input.finishComposingText())
    assertTrue(input.setComposingRegion(0, 4))
    assertTrue(input.commitText("word ", 1))
    assertFalse(input.endBatchEdit())
    assertEquals("word ", writes.joinToString(""))
    assertEquals("", input.editable.toString())

    // Pattern 2: finishComposingText -> setSelection -> commitText inside a batch.
    writes.clear()
    val selectionBase = input.surroundingTextOffset()!!
    input.setComposingText("analuz", 1)
    input.beginBatchEdit()
    assertTrue(input.finishComposingText())
    assertTrue(input.setSelection(selectionBase, selectionBase + 6))
    assertTrue(input.commitText("analyze ", 1))
    assertFalse(input.endBatchEdit())
    assertEquals(listOf("analuz", "\u007f\u007fyze "), writes)

    // Pattern 3: finishComposingText -> API 34 replaceText inside a batch.
    writes.clear()
    val replaceBase = input.surroundingTextOffset()!!
    val modern = TerminalInputConnectionApi34(input)
    modern.setComposingText("teh", 1)
    modern.beginBatchEdit()
    assertTrue(modern.finishComposingText())
    assertTrue(modern.replaceText(replaceBase, replaceBase + 3, "the ", 1, null))
    assertFalse(modern.endBatchEdit())
    assertEquals(listOf("teh", "\u007f\u007fhe "), writes)
  }

  @Test fun rejectedAutocompleteReTargetFallbackCommitDoesNotReplicateWord() {
    // Out-of-batch Samsung/Gboard/SwiftKey autocomplete: word already committed,
    // IME tries setComposingRegion/replaceText on committed range (rejected),
    // ignores false return, and calls commitText with the full word + suffix.
    input.setComposingText("hello", 1)
    input.finishComposingText()
    assertFalse(input.setComposingRegion(0, 5))
    assertTrue(input.commitText("hello ", 1))
    assertEquals("hello ", writes.joinToString(""))

    writes.clear()
    val base = input.surroundingTextOffset()!!
    val modern = TerminalInputConnectionApi34(input)
    modern.commitText("world", 1)
    assertFalse(modern.replaceText(base, base + 5, "worlds", 1, null))
    assertTrue(modern.commitText("worlds", 1))
    assertEquals("worlds", writes.joinToString(""))

    // Legitimate repeated typing without a rejected re-target is never suppressed.
    writes.clear()
    assertTrue(input.commitText("echo", 1))
    assertTrue(input.commitText("echo", 1))
    assertEquals(listOf("echo", "echo"), writes)
  }

  @Test fun backspaceThatShortensARejectedCommittedRangeDeletesInsteadOfRetyping() {
    // An IME may delete by marking the committed word again and composing a shorter one.
    for (letter in listOf("h", "e", "y")) input.commitText(letter, 1)
    writes.clear()
    val end = input.surroundingTextOffset()!!
    assertFalse(input.setComposingRegion(end - 3, end))
    assertTrue(input.setComposingText("he", 1))
    assertTrue(input.setComposingText("h", 1)) // The word stays marked for the next tap.
    assertTrue(input.setComposingText("", 1))
    assertEquals(listOf("\u007f", "\u007f", "\u007f"), writes)
    assertEquals(end - 3, input.surroundingTextOffset())
    assertTrue(input.commitText("x", 1))
    assertEquals("x", writes.last())
  }

  @Test fun backspaceThatReplacesTheLastCommittedLetterWithNothingDeletesIt() {
    input.commitText("a", 1)
    writes.clear()
    val end = input.surroundingTextOffset()!!
    assertFalse(input.setComposingRegion(end - 1, end))
    assertTrue(input.commitText("", 1))
    assertEquals(listOf("\u007f"), writes)
  }

  @Test fun composingTextWithNewlineRetiresConnectionSoLateCommitCannotDuplicate() {
    assertTrue(input.setComposingText("ls\n", 1))
    assertEquals(1, overflows)
    assertFalse(input.isOpen)
    assertFalse(input.commitText("ls\n", 1))
    assertEquals(listOf("ls\r"), writes)
  }

  @Test fun deleteBackwardKeyDeletesSelectionAndRecoversFromInvalidSurrogate() {
    input.setComposingText("abcd", 1)
    input.setSelection(1, 3)
    assertTrue(input.deleteBackwardKey())
    assertEquals("ad", input.editable.toString())
    assertEquals(listOf("abcd", "\u001b[D", "\u007f\u007f"), writes)

    writes.clear()
    input.finishComposingText()
    input.setComposingText("\uD800", 1)
    writes.clear()
    assertTrue(input.deleteBackwardKey())
    assertEquals("", input.editable.toString())
    assertEquals(listOf("\u007f"), writes)
  }
}
