import assert from "node:assert/strict";
import test from "node:test";
import {
  beginInlinePreview,
  cancelInlinePreview,
  clearInlinePreviewEditor,
  finishInlinePreview,
  setInlinePreviewEditor,
  updateInlinePreview,
} from "../src/inline-preview.js";

class FakeEditor {
  state: { lines: string[]; cursorLine: number; cursorCol: number };
  renders = 0;
  changes = 0;
  tui = { requestRender: () => { this.renders += 1; } };
  constructor(text: string, line = 0, col = text.length) {
    this.state = { lines: text.split("\n"), cursorLine: line, cursorCol: col };
  }
  getText(): string { return this.state.lines.join("\n"); }
  getCursor() { return { line: this.state.cursorLine, col: this.state.cursorCol }; }
  setCursorCol(col: number) { this.state.cursorCol = col; }
  onChange() { this.changes += 1; }
  invalidate() {}
}

test("inline preview inserts at the cursor and replaces in place", () => {
  const editor = new FakeEditor("hello  world", 0, 6);
  setInlinePreviewEditor(editor);

  assert.equal(beginInlinePreview(), true);
  assert.equal(updateInlinePreview("there"), true);
  assert.equal(editor.getText(), "hello there world");
  assert.deepEqual(editor.getCursor(), { line: 0, col: 11 });

  assert.equal(updateInlinePreview("there all"), true);
  assert.equal(editor.getText(), "hello there all world");
  assert.equal(finishInlinePreview("there, everyone"), true);
  assert.equal(editor.getText(), "hello there, everyone world");
  assert.deepEqual(editor.getCursor(), { line: 0, col: 21 });
  assert.ok(editor.renders > 0);
  clearInlinePreviewEditor(editor);
});

test("cancelling restores the prompt before dictation", () => {
  const editor = new FakeEditor("prefix suffix", 0, 7);
  setInlinePreviewEditor(editor);
  beginInlinePreview();
  updateInlinePreview("dictated words");
  assert.equal(editor.getText(), "prefix dictated wordssuffix");
  cancelInlinePreview();
  assert.equal(editor.getText(), "prefix suffix");
  assert.deepEqual(editor.getCursor(), { line: 0, col: 7 });
  clearInlinePreviewEditor(editor);
});

test("inline preview yields if the user edits the prompt mid-recording", () => {
  const editor = new FakeEditor("", 0, 0);
  setInlinePreviewEditor(editor);
  beginInlinePreview();
  assert.equal(updateInlinePreview("first"), true);
  editor.state.lines[0] = "typed by user";
  assert.equal(updateInlinePreview("second"), false);
  assert.equal(editor.getText(), "typed by user");
  assert.equal(finishInlinePreview("final"), false);
  clearInlinePreviewEditor(editor);
});
