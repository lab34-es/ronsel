import type { OnMount } from '@monaco-editor/react';
import { suggestMarkdown, type Catalog, type Suggestion } from './step-suggestions';

function insertText({ text, caret }: Suggestion) {
  if (caret === text.length) return text;
  const escape = (part: string) => part.replace(/[\\$}]/g, '\\$&');
  return { snippet: escape(text.slice(0, caret)) + '$0' + escape(text.slice(caret)) };
}

export function mountStepSuggestions(
  editor: Parameters<OnMount>[0], monaco: Parameters<OnMount>[1], catalog: () => Catalog
) {
  const provider = monaco.languages.registerInlineCompletionsProvider('markdown', {
    provideInlineCompletions(model, position, context) {
      if (model !== editor.getModel() || !editor.hasTextFocus()) return;
      const { lineNumber, column } = position;
      const range = new monaco.Range(lineNumber, column, lineNumber, column);
      const lf = monaco.editor.EndOfLinePreference.LF;
      const at = model.getValueLengthInRange(new monaco.Range(1, 1, lineNumber, column), lf);
      const explicit = context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Explicit;
      const options = suggestMarkdown(model.getValue(lf), at, catalog(), explicit);
      return { items: options.map(option => ({ range, insertText: insertText(option) })) };
    },
    disposeInlineCompletions() {},
  });
  editor.onDidDispose(() => provider.dispose());
  const { KeyCode, KeyMod } = monaco;
  const command = (key: number, action: string, when?: string) =>
    editor.addCommand(key, () => editor.trigger('keyboard', 'editor.action.inlineSuggest.' + action, {}), when);
  command(KeyMod.WinCtrl | KeyCode.Space, 'trigger');
  command(KeyMod.CtrlCmd | KeyCode.Space, 'trigger');
  // Monaco normally indents when the ghost starts with a full tab of spaces.
  // Nested YAML suggestions already include the indentation to insert.
  command(KeyCode.Tab, 'commit', 'inlineSuggestionVisible && !suggestWidgetVisible && !editorTabMovesFocus && !editorHasSelection');
  command(KeyCode.DownArrow, 'showNext', 'inlineSuggestionVisible');
  command(KeyCode.UpArrow, 'showPrevious', 'inlineSuggestionVisible');
}
