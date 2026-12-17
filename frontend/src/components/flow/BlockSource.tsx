import React, { useLayoutEffect, useRef, useState } from 'react';

import type { Suggestion } from '@/lib/step-suggestions';
import { cn } from '@/lib/utils';

/**
 * The source of the one block the caret is in.
 *
 * A plain textarea that grows with its content, so the document does not jump
 * when a paragraph turns from rendered Markdown into the Markdown itself.
 * A visible completion gets first refusal on keys before BlockEditor handles them.
 */
export function BlockSource({
  value,
  suggest,
  onChange,
  onKeyDown,
  onBlur,
  onClick,
  initialCaret,
  placeholder,
  className,
  textareaRef,
}: {
  value: string;
  suggest?: (value: string, at: number, explicit: boolean) => Suggestion[];
  onChange: (value: string, caret: number) => void;
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onBlur?: () => void;
  onClick?: (event: React.MouseEvent<HTMLTextAreaElement>) => void;
  initialCaret?: number;
  placeholder?: string;
  className?: string;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
}) {
  const caretApplied = useRef(false);

  const [preview, setPreview] = useState<{
    source: string; at: number; options: Suggestion[]; index: number;
  } | null>(null);
  const ghost = preview?.source === value ? preview.options[preview.index] : undefined;
  const lastLine = preview && value.indexOf('\n', preview.at) === -1;
  const mirror = useRef<HTMLDivElement>(null);
  const nextCaret = useRef<number | null>(null);

  function request(element: HTMLTextAreaElement, explicit = false) {
    if (!suggest) return;
    const { value: source, selectionStart: at, selectionEnd } = element;
    const options = at === selectionEnd ? suggest(source, at, explicit) : [];
    setPreview(options.length ? { source, at, options, index: 0 } : null);
  }

  function handleKey(event: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing) return;
    if (!suggest) return onKeyDown(event);
    const element = event.currentTarget;
    if (event.ctrlKey && event.code === 'Space') {
      event.preventDefault();
      request(element, true);
      return;
    }
    if (preview && ghost && preview.at === element.selectionStart && preview.at === element.selectionEnd) {
      if (event.key === 'Escape') {
        event.preventDefault();
        setPreview(null);
        return;
      }
      if (!event.shiftKey && !event.metaKey && !event.ctrlKey) {
        if (!event.altKey && event.key === 'Tab') {
          event.preventDefault();
          const { at } = preview;
          const caret = at + ghost.caret;
          nextCaret.current = caret;
          setPreview(null);
          onChange(value.slice(0, at) + ghost.text + value.slice(at), caret);
          return;
        }
        if ((event.key === 'ArrowDown' && (!lastLine || event.altKey)) || (event.key === 'ArrowUp' && !event.altKey)) {
          event.preventDefault();
          const size = preview.options.length;
          const delta = event.key === 'ArrowDown' ? 1 : -1;
          setPreview({ ...preview, index: (preview.index + size + delta) % size });
          return;
        }
      }
      if (event.key.length > 1 && event.key !== 'Shift') setPreview(null);
    }
    onKeyDown(event);
  }

  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    if (nextCaret.current !== null) {
      element.setSelectionRange(nextCaret.current, nextCaret.current);
      nextCaret.current = null;
    }
    if (mirror.current) mirror.current.scrollLeft = element.scrollLeft;
  }, [value, ghost, textareaRef]);

  // Grow to fit: the textarea must never scroll on its own, the document does
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = 'auto';
    element.style.height = `${element.scrollHeight}px`;
  }, [value, textareaRef]);

  // The caret lands where the click (or the key that moved into this block)
  // asked for, once, when the block starts being edited
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element || caretApplied.current) return;
    caretApplied.current = true;

    const caret = Math.max(0, Math.min(initialCaret ?? value.length, value.length));
    element.focus({ preventScroll: true });
    element.setSelectionRange(caret, caret);
  }, [initialCaret, value, textareaRef]);

  const source = (
    <textarea
      ref={textareaRef}
      className={cn('flow-block-source', className)}
      value={value}
      placeholder={placeholder}
      rows={1}
      spellCheck={false}
      style={ghost ? { color: 'transparent', caretColor: 'var(--prose)' } : undefined}
      onScroll={(event) => { if (mirror.current) mirror.current.scrollLeft = event.currentTarget.scrollLeft; }}
      onChange={(event) => {
        onChange(event.target.value, event.target.selectionStart);
        if (!(event.nativeEvent as InputEvent).isComposing) request(event.target);
      }}
      onKeyDown={handleKey}
      onBlur={() => { setPreview(null); onBlur?.(); }}
      onMouseDown={() => setPreview(null)}
      onClick={onClick}
    />
  );
  if (!suggest) return source;
  return (
    <div className="grid grid-cols-1">
      {source}
      {ghost && preview && (
        <>
          <div
            ref={mirror}
            aria-hidden="true"
            className={cn('flow-block-source pointer-events-none select-none', className)}
            style={{ overflow: 'hidden' }}
          >
            {value.slice(0, preview.at)}<span className="text-muted-foreground opacity-75">{ghost.text}</span>{value.slice(preview.at)}
          </div>
          <div role="status" className="text-muted-foreground flex justify-end gap-2 text-xs">
            <span className="sr-only">{ghost.text}</span>
            {preview.options.length > 1 && <span>↑ {lastLine ? 'Alt+↓' : '↓'} {preview.index + 1} / {preview.options.length}</span>}
            <span>Tab to accept</span><span>Esc to dismiss</span>
          </div>
        </>
      )}
    </div>
  );
}

export default BlockSource;
