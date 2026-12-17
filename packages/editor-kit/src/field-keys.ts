/**
 * Keeps a key typed in a text field from reaching the canvas, tree or menu around it (letters, Delete, arrows),
 * but lets Ctrl and Cmd chords go on to the editor's shortcut dispatcher on the window, so the shortcuts that work
 * while typing (Save All, Search, Engine Settings) run from the field and Save All keeps the browser's Save Page
 * closed. Text-editing chords (Select All, Copy, Paste, Undo) still stay the field's: the dispatcher leaves them
 * to a focused text field. Use it in every field that stops key propagation.
 */
export function stopPlainKeyPropagation(event: { ctrlKey: boolean; metaKey: boolean; stopPropagation(): void }): void {
  if (event.ctrlKey || event.metaKey) return;
  event.stopPropagation();
}
