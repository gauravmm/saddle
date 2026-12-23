import WhipTerminalInputObjC
import XCTest

final class WhipTerminalInputViewTests: XCTestCase {
  @MainActor
  func testCommittedTypingLeavesAnEmptyEditorAndBackspaceKeepsWorking() {
    let view = WhipTerminalInputView(frame: .zero)
    view.inputEnabled = true
    var data: [String] = []
    view.onTerminalInput = { if let text = $0["data"] as? String { data.append(text) } }

    let editor = view.editor
    editor.insertText("👩🏽‍💻")
    editor.insertText("\n")
    XCTAssertEqual(editor.text, "")
    XCTAssertNil(editor.markedTextRange)
    XCTAssertTrue(editor.hasText)
    for _ in 0..<128 { editor.deleteBackward() }

    XCTAssertEqual(data, ["👩🏽‍💻", "\r"] + Array(repeating: "\u{7F}", count: 128))
    XCTAssertEqual(editor.text, "")
  }

  @MainActor
  func testMarkedTextStreamsWhileActiveAndCannotBeReplacedAfterCommit() throws {
    let view = WhipTerminalInputView(frame: .zero)
    view.inputEnabled = true
    var data: [String] = []
    view.onTerminalInput = { if let text = $0["data"] as? String { data.append(text) } }

    let editor = view.editor
    editor.setMarkedText("a🙂", selectedRange: NSRange(location: 3, length: 0))
    editor.setMarkedText("a🦊", selectedRange: NSRange(location: 3, length: 0))
    XCTAssertEqual(data, ["a🙂", "\u{7F}🦊"])
    let oldRange = try XCTUnwrap(editor.markedTextRange)

    editor.unmarkText()
    XCTAssertNil(editor.markedTextRange)
    XCTAssertEqual(editor.text, "")
    let delegate = try XCTUnwrap(editor.delegate)
    delegate.textViewDidChangeSelection?(editor)
    delegate.textViewDidChange?(editor)
    editor.replace(oldRange, withText: "correction")
    editor.insertText("字")

    XCTAssertEqual(data, ["a🙂", "\u{7F}🦊", "字"])
    XCTAssertEqual(editor.text, "")
  }

  @MainActor
  func testChangingBindingRejectsLateEditsFromTheOldEditor() {
    let view = WhipTerminalInputView(frame: .zero)
    view.inputEnabled = true
    view.binding = "old"
    var data: [String] = []
    view.onTerminalInput = {
      if let binding = $0["binding"] as? String, let text = $0["data"] as? String {
        data.append("\(binding):\(text)")
      }
    }
    let oldEditor = view.editor
    oldEditor.setMarkedText("候", selectedRange: NSRange(location: 1, length: 0))

    view.binding = "new"
    oldEditor.insertText("stale")
    oldEditor.deleteBackward()
    oldEditor.unmarkText()
    view.editor.insertText("新")

    XCTAssertEqual(data, ["old:候", "new:新"])
    XCTAssertEqual(oldEditor.text, "")
  }

  @MainActor
  func testOversizedMarkedTextStreamsOnceAndRetiresItsEditor() {
    let view = WhipTerminalInputView(frame: .zero)
    view.inputEnabled = true
    var data: [String] = []
    view.onTerminalInput = { if let text = $0["data"] as? String { data.append(text) } }

    let oldEditor = view.editor
    let oversized = String(repeating: "候", count: 2_048)
    oldEditor.setMarkedText(oversized, selectedRange: NSRange(location: oversized.utf16.count, length: 0))
    XCTAssertFalse(oldEditor === view.editor)
    XCTAssertEqual(oldEditor.text, "")
    oldEditor.setMarkedText("late", selectedRange: NSRange(location: 4, length: 0))
    view.editor.insertText("fresh")

    XCTAssertEqual(data, [oversized, "fresh"])
  }
}
