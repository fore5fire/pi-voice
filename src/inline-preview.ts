/**
 * Inline provisional transcript support for the prompt editor.
 *
 * Streaming partials are inserted at the editor's cursor and replaced in
 * place with the final transcript. The editor text is edited directly (not
 * via key events) so the caret stays after the provisional text while any
 * existing text after the insertion point is preserved.
 */

type EditorCursor = { line: number; col: number };

type EditorState = {
  lines: string[];
  cursorLine: number;
  cursorCol: number;
};

type PreviewEditor = {
  getText(): string;
  getCursor?(): EditorCursor;
  onChange?: (text: string) => void;
  invalidate?(): void;
  state?: EditorState;
  setCursorCol?: (col: number) => void;
  cancelAutocomplete?: () => void;
  preferredVisualCol?: number | null;
  snappedFromCursorCol?: number | null;
  tui?: { requestRender?: () => void };
};

type ActivePreview = {
  editor: PreviewEditor;
  baseText: string;
  anchorLine: number;
  anchorCol: number;
  preview: string;
  lastAppliedText: string;
};

let currentEditor: PreviewEditor | undefined;
let active: ActivePreview | undefined;
let queuedSubmit: (() => void) | undefined;

/** The hold-to-talk editor wrapper calls this whenever an editor is created. */
export function setInlinePreviewEditor(editor: unknown): void {
  currentEditor = editor as PreviewEditor;
}

export function clearInlinePreviewEditor(editor?: unknown): void {
  if (!editor || currentEditor === (editor as PreviewEditor)) {
    currentEditor = undefined;
  }
}

export function isInlinePreviewActive(): boolean {
  return active !== undefined;
}

/** Remember a submit requested while provisional text was still in the prompt. */
export function queueSubmitForPreview(submit: () => void): void {
  queuedSubmit = submit;
}

export function takeQueuedSubmit(): (() => void) | undefined {
  const submit = queuedSubmit;
  queuedSubmit = undefined;
  return submit;
}

export function clearQueuedSubmit(): void {
  queuedSubmit = undefined;
}

function buildWithPreview(
  preview: ActivePreview,
  previewText: string,
): { lines: string[]; cursorLine: number; cursorCol: number } {
  const baseLines = preview.baseText.split("\n");
  const anchorLine = Math.max(0, Math.min(preview.anchorLine, baseLines.length - 1));
  const anchorText = baseLines[anchorLine] ?? "";
  const anchorCol = Math.max(0, Math.min(preview.anchorCol, anchorText.length));
  const before = anchorText.slice(0, anchorCol);
  const after = anchorText.slice(anchorCol);
  const previewLines = previewText.split("\n");

  if (previewLines.length === 1) {
    const lines = [...baseLines];
    lines[anchorLine] = before + previewText + after;
    return {
      lines,
      cursorLine: anchorLine,
      cursorCol: anchorCol + previewText.length,
    };
  }

  const lines = [
    ...baseLines.slice(0, anchorLine),
    before + (previewLines[0] ?? ""),
    ...previewLines.slice(1, -1),
    (previewLines[previewLines.length - 1] ?? "") + after,
    ...baseLines.slice(anchorLine + 1),
  ];
  return {
    lines,
    cursorLine: anchorLine + previewLines.length - 1,
    cursorCol: (previewLines[previewLines.length - 1] ?? "").length,
  };
}

function applyPreview(preview: ActivePreview, previewText: string): boolean {
  const editor = preview.editor;
  if (editor.getText() !== preview.lastAppliedText) {
    // The user edited the prompt while preview was live. Do not overwrite it.
    active = undefined;
    return false;
  }
  if (preview.preview === previewText) return true;

  const state = editor.state;
  if (!state || !Array.isArray(state.lines)) {
    active = undefined;
    return false;
  }

  const built = buildWithPreview(preview, previewText);
  editor.cancelAutocomplete?.();
  state.lines = built.lines;
  state.cursorLine = built.cursorLine;
  state.cursorCol = built.cursorCol;
  editor.preferredVisualCol = null;
  editor.snappedFromCursorCol = null;
  editor.setCursorCol?.(built.cursorCol);
  editor.onChange?.(editor.getText());
  editor.invalidate?.();
  editor.tui?.requestRender?.();

  preview.preview = previewText;
  preview.lastAppliedText = built.lines.join("\n");
  return true;
}

/** Snapshot the editor cursor before recording starts. */
export function beginInlinePreview(): boolean {
  const editor = currentEditor;
  if (!editor || !editor.state || !Array.isArray(editor.state.lines)) return false;
  if (active?.editor === editor) return true;
  if (active) cancelInlinePreview();

  const baseText = editor.getText();
  const cursor = editor.getCursor?.() ?? {
    line: Math.max(0, editor.state.lines.length - 1),
    col: (editor.state.lines[editor.state.lines.length - 1] ?? "").length,
  };
  active = {
    editor,
    baseText,
    anchorLine: cursor.line,
    anchorCol: cursor.col,
    preview: "",
    lastAppliedText: baseText,
  };
  return true;
}

/** Replace the provisional text in the editor with a newer partial. */
export function updateInlinePreview(text: string): boolean {
  if (!active) return false;
  return applyPreview(active, text);
}

/** Replace the provisional text with the final transcript, in place. */
export function finishInlinePreview(finalText: string): boolean {
  const preview = active;
  if (!preview) return false;
  active = undefined;
  return applyPreview(preview, finalText);
}

/** Remove provisional text and restore the editor to its pre-recording text. */
export function cancelInlinePreview(): void {
  clearQueuedSubmit();
  const preview = active;
  active = undefined;
  if (preview) applyPreview(preview, "");
}
