import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight, ListFilter, Loader2, Plus, Trash2, UserRound } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  HEADLINE_PROPERTIES,
  defaultDisplayName,
  formatValue,
  inferType,
  isEmpty,
  parseInputValue,
  toInputValue,
} from '@/lib/properties';
import { cn } from '@/lib/utils';

// What a brand new property starts as. Nothing is stored anywhere: from the
// next read on, the value itself is what says what the property is.
const NEW_PROPERTY_TYPES = [
  { value: 'text', label: 'Text', initial: '' },
  { value: 'number', label: 'Number', initial: 0 },
  { value: 'checkbox', label: 'Checkbox', initial: false },
  { value: 'date', label: 'Date', initial: '' },
  { value: 'list', label: 'List', initial: [] },
];

const INPUT_TYPES = { number: 'number', date: 'date' };

/**
 * Rebuild a properties object with one key renamed, keeping the order.
 * @param {Object} properties
 * @param {string} from
 * @param {string} to
 * @returns {Object}
 */
function renameKey(properties, from, to) {
  return Object.fromEntries(
    Object.entries(properties).map(([key, value]) => [key === from ? to : key, value])
  );
}

/**
 * A textarea as tall as what is written in it. The title and the description
 * wrap where they are read, so their editor wraps in the same places and
 * never scrolls on its own -- the document does.
 */
function GrowingTextarea({ value, ...props }: React.ComponentProps<typeof Textarea>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  // The width the height was last worked out for
  const width = useRef(-1);

  const fit = useCallback(() => {
    const element = ref.current;
    if (!element) { return; }
    width.current = element.clientWidth;
    element.style.height = 'auto';
    // scrollHeight stops at the padding: the border is added back
    element.style.height = `${element.scrollHeight + element.offsetHeight - element.clientHeight}px`;
  }, []);

  // Typing changes the height...
  useLayoutEffect(fit, [fit, value]);

  // ...and so does the column getting narrower, which re-wraps the text
  useEffect(() => {
    const element = ref.current;
    if (!element) { return undefined; }
    const observer = new ResizeObserver(() => {
      if (element.clientWidth !== width.current) { fit(); }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);

  // The caret starts after the last word, where the writing carries on
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) { return; }
    element.focus({ preventScroll: true });
    element.setSelectionRange(element.value.length, element.value.length);
  }, []);

  return <Textarea ref={ref} rows={1} value={value} {...props} />;
}

/**
 * The frontmatter of a flow, as a property list.
 *
 * `title` and `description` are ordinary frontmatter properties, but they are
 * rendered above the list — as the document's heading and standfirst — the
 * way Obsidian treats them.
 *
 * @param {Object} props
 * @param {Object} props.properties - The flow's frontmatter
 * @param {string} props.fallbackTitle - Shown when there is no title property
 * @param {boolean} props.saving
 * @param {Function} props.onChange - Called with the whole new frontmatter
 */
export function FlowProperties({
  properties,
  fallbackTitle,
  saving,
  onChange,
  titleInBody = false,
}) {
  const [editing, setEditing] = useState<any>(null);
  const [draft, setDraft] = useState('');
  const [adding, setAdding] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState('text');

  const meta = properties || {};
  const entries = Object.entries(meta).filter(([key]) => !HEADLINE_PROPERTIES.includes(key));

  const tags = Array.isArray(meta.tags) ? meta.tags.map(formatValue) : [];
  const owner = typeof meta.owner === 'string' ? meta.owner : '';

  const commit = (next) => {
    setEditing(null);
    onChange(next);
  };

  const setValue = (key, value) => commit({ ...meta, [key]: value });

  const startEditing = (key) => {
    setEditing({ key, field: 'value' });
    setDraft(toInputValue(meta[key]));
  };

  const startRenaming = (key) => {
    setEditing({ key, field: 'name' });
    setDraft(key);
  };

  const commitEditing = () => {
    if (!editing) { return; }
    const { key, field } = editing;

    if (field === 'name') {
      const name = draft.trim();
      if (!name || name === key || Object.prototype.hasOwnProperty.call(meta, name)) {
        setEditing(null);
        return;
      }
      commit(renameKey(meta, key, name));
      return;
    }

    // A description is written in a textarea: the blank lines left under it
    // are not part of it, and would only turn the YAML into a block scalar
    const text = key === 'description' ? draft.trimEnd() : draft;
    const value = parseInputValue(text, inferType(meta[key]));
    if (JSON.stringify(value) === JSON.stringify(meta[key])) {
      setEditing(null);
      return;
    }
    commit({ ...meta, [key]: value });
  };

  const remove = (key) => {
    const next = { ...meta };
    delete next[key];
    commit(next);
  };

  const addProperty = () => {
    const name = newName.trim();
    if (!name || Object.prototype.hasOwnProperty.call(meta, name)) {
      setAdding(false);
      setNewName('');
      return;
    }
    const type = NEW_PROPERTY_TYPES.find((candidate) => candidate.value === newType);
    setAdding(false);
    setNewName('');
    setNewType('text');
    commit({ ...meta, [name]: type ? type.initial : '' });
  };

  const editKeys = (event) => {
    if (event.key === 'Enter') { commitEditing(); }
    if (event.key === 'Escape') { setEditing(null); }
  };

  // The description is a paragraph: Enter is a new line in it, so leaving is
  // what commits -- or Cmd/Ctrl+Enter, for whoever would rather not reach
  // for the mouse. The title wraps too, but it is one line, and Enter ends it
  const headlineKeys = (event, multiline) => {
    if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commitEditing();
    }
    if (event.key === 'Escape') { setEditing(null); }
  };

  /**
   * The right-hand side of a property row.
   * @param {string} key
   * @returns {React.ReactNode}
   */
  const renderValue = (key) => {
    const value = meta[key];
    const type = inferType(value);

    if (editing?.key === key && editing.field === 'value') {
      return (
        <Input
          autoFocus
          type={INPUT_TYPES[type] || 'text'}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commitEditing}
          onKeyDown={editKeys}
          placeholder={type === 'list' ? 'comma, separated, values' : ''}
          className="h-7 text-sm"
        />
      );
    }

    // A checkbox is a single click, so it never has an editing state
    if (type === 'checkbox') {
      return (
        <button
          type="button"
          onClick={() => setValue(key, !value)}
          className={cn(
            'border-input flex size-4 items-center justify-center rounded-sm border',
            value && 'bg-primary text-primary-foreground border-primary'
          )}
          aria-label={`${key}: ${value ? 'yes' : 'no'}`}
          aria-pressed={Boolean(value)}
        >
          {value && <Check className="size-3" />}
        </button>
      );
    }

    if (type === 'list') {
      return (
        <button
          type="button"
          onClick={() => startEditing(key)}
          className="flex w-full flex-wrap gap-1 text-left"
        >
          {value.length === 0
            ? <span className="text-muted-foreground/60 text-sm">Empty</span>
            : value.map((item, index) => (
              <Badge key={index} variant="secondary" className="font-normal">{formatValue(item)}</Badge>
            ))}
        </button>
      );
    }

    if (type === 'object') {
      // A nested block (latentApplications…) is structure, not a value:
      // it belongs in the Source tab
      return (
        <span className="text-muted-foreground font-mono text-xs [overflow-wrap:anywhere]">
          {formatValue(value)}
        </span>
      );
    }

    return (
      <button
        type="button"
        onClick={() => startEditing(key)}
        className="w-full text-left text-sm [overflow-wrap:anywhere]"
      >
        {isEmpty(value)
          ? <span className="text-muted-foreground/60">Empty</span>
          : formatValue(value)}
      </button>
    );
  };

  /**
   * A headline property — title and description — rendered as the document's
   * own heading rather than as a row of the list. Both are edited where they
   * are read, in a textarea that wraps as they do and grows with them: the
   * title stays one line of the file however many it takes on the page, the
   * description is a paragraph and may have several.
   * @param {string} key
   * @param {string} placeholder
   * @param {string} className
   * @returns {React.ReactNode}
   */
  const renderHeadline = (key, placeholder, className) => {
    const value = meta[key];
    const multiline = key === 'description';

    if (editing?.key === key && editing.field === 'value') {
      return (
        <GrowingTextarea
          value={draft}
          // A line break pasted into the title is a space
          onChange={(event) => setDraft(
            multiline ? event.target.value : event.target.value.replace(/\s*\n\s*/g, ' ')
          )}
          onBlur={commitEditing}
          onKeyDown={(event) => headlineKeys(event, multiline)}
          placeholder={placeholder}
          aria-label={defaultDisplayName(`note.${key}`)}
          className={cn(
            'min-h-0 resize-none overflow-hidden border-x-0 border-t-0 px-0 pt-0 pb-1 shadow-none',
            multiline && 'whitespace-pre-wrap',
            className
          )}
        />
      );
    }

    const shown = isEmpty(value) ? null : formatValue(value);

    return (
      <button
        type="button"
        onClick={() => {
          setEditing({ key, field: 'value' });
          setDraft(toInputValue(value ?? ''));
        }}
        className={cn(
          'block w-full text-left',
          multiline && 'whitespace-pre-wrap',
          className,
          !shown && 'text-muted-foreground/50'
        )}
      >
        {shown || placeholder}
      </button>
    );
  };

  return (
    <section className="flow-properties" aria-label="Flow properties">
      {!titleInBody && (
        <h1>{renderHeadline('title', fallbackTitle || 'Untitled flow', 'flow-title')}</h1>
      )}
      {meta.description && renderHeadline('description', 'Add a description…', 'flow-lead')}

      <details>
        <summary className="property-summary">
          {owner && <span className="flex min-w-0 items-center gap-1.5">
            <UserRound className="size-4 shrink-0" />
            <span className="truncate">{owner}</span>
          </span>}
          {tags.slice(0, 3).map((tag, index) =>
            <span key={index} className="flow-tag">{tag}</span>
          )}
          {tags.length > 3 && <span className="text-xs">+{tags.length - 3}</span>}
          <span className="show-properties">
            <ListFilter className="size-4" /> Properties
            <ChevronRight className="size-3.5" />
          </span>
        </summary>
        <div className="property-fields">
          {titleInBody && renderHeadline('title', 'Add a title…', 'text-sm')}
          {!meta.description && renderHeadline('description', 'Add a description…', 'mb-2 text-sm')}
          <dl className="grid gap-0.5">
            {entries.map(([key]) => (
              <div key={key} className="group/prop flex items-start gap-3 rounded-sm px-1 py-1 hover:bg-muted/40">
                <dt className="w-1/3 max-w-40 shrink-0">
                  {editing?.key === key && editing.field === 'name' ? (
                    <Input
                      autoFocus
                      value={draft}
                      onChange={(event) => setDraft(event.target.value)}
                      onBlur={commitEditing}
                      onKeyDown={editKeys}
                      className="h-7 text-sm"
                    />
                  ) : (
                    <button
                      type="button"
                      onClick={() => startRenaming(key)}
                      className="text-muted-foreground w-full truncate text-left text-sm"
                      title={`${key} — click to rename`}
                    >
                      {defaultDisplayName(`note.${key}`)}
                    </button>
                  )}
                </dt>

                <dd className="min-w-0 flex-1">{renderValue(key)}</dd>

                <button
                  type="button"
                  onClick={() => remove(key)}
                  className="text-muted-foreground hover:text-destructive shrink-0 opacity-0 group-hover/prop:opacity-100 focus-visible:opacity-100"
                  aria-label={`Remove the ${key} property`}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </dl>

          {entries.length === 0 && !adding && (
            <p className="text-muted-foreground px-1 text-sm">No properties yet.</p>
          )}

          {adding && (
            <div className="flex flex-wrap items-center gap-2 px-1 py-1">
              <Input
                autoFocus
                value={newName}
                onChange={(event) => setNewName(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') { addProperty(); }
                  if (event.key === 'Escape') { setAdding(false); setNewName(''); }
                }}
                placeholder="Property name"
                className="h-7 w-40 text-sm"
              />
              <Select value={newType} onValueChange={setNewType}>
                <SelectTrigger size="sm" className="w-32" aria-label="Property type">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {NEW_PROPERTY_TYPES.map((type) => (
                    <SelectItem key={type.value} value={type.value}>{type.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" onClick={addProperty}>Add</Button>
              <Button size="sm" variant="ghost" onClick={() => { setAdding(false); setNewName(''); }}>
                Cancel
              </Button>
            </div>
          )}

          <div className="flex items-center gap-2 pt-1">
            {!adding && (
              <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setAdding(true)}>
                <Plus /> Add property
              </Button>
            )}
            {saving && (
              <span className="text-muted-foreground flex items-center gap-1 text-xs">
                <Loader2 className="size-3 animate-spin" /> Saving…
              </span>
            )}
          </div>
        </div>
      </details>
    </section>
  );
}

export default FlowProperties;
