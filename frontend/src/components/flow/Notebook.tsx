import { type CSSProperties, type ReactNode, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronsDownUp, ChevronsUpDown, CircleAlert, Loader2, Minus, X } from 'lucide-react';

import { StepVisibility } from '@/context/StepVisibility';

interface Step {
  index: number;
  label: string;
  status?: string;
}

/** One row of the index: a heading of the document, or one of its steps. */
type Entry =
  | { kind: 'heading'; level: number; label: string }
  | { kind: 'step'; step: number };

type Anchor = Entry & { element: HTMLElement };

const statuses = {
  passed: Check,
  failed: X,
  error: CircleAlert,
  running: Loader2,
  skipped: Minus,
};

/**
 * What the index lists, wherever the document draws it: the title the
 * properties show as the page's heading, the h1 to h3 of the prose, a heading
 * whose Markdown is open in the block editor, and the step cells.
 */
const ANCHORS = [
  '.flow-properties > h1',
  '.markdown-body :is(h1, h2, h3)',
  '[data-block-kind="heading"] > .flow-block-source',
  '[data-step]',
].join(', ');

// The "## Heading" a block being edited shows instead of its <h2>
const HEADING_SOURCE = /^ {0,3}(#{1,3})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/;

/**
 * The headings and steps of the document, in the order it shows them.
 *
 * They are read off the page rather than off the Markdown: the page is what
 * the index points into, and it already is what the renderer made of every
 * heading -- nothing here has to agree with it about what a heading is.
 */
function anchorsOf(body: HTMLElement): Anchor[] {
  const anchors: Anchor[] = [];

  body.querySelectorAll<HTMLElement>(ANCHORS).forEach((element) => {
    if (element.dataset.step !== undefined) {
      anchors.push({ element, kind: 'step', step: Number(element.dataset.step) });
      return;
    }
    // A heading inside a step cell is something the step printed
    if (element.closest('[data-step]')) return;

    if (element instanceof HTMLTextAreaElement) {
      const match = HEADING_SOURCE.exec(element.value.split('\n')[0]);
      if (match?.[2]) anchors.push({ element, kind: 'heading', level: match[1].length, label: match[2] });
      return;
    }

    // The title being typed has no text of its own: it is in its editor
    const text = element.textContent || element.querySelector('textarea')?.value || '';
    const label = text.replace(/\s+/g, ' ').trim();
    if (label) anchors.push({ element, kind: 'heading', level: Number(element.tagName[1]), label });
  });

  return anchors;
}

/**
 * How far in each row of the index sits. The headings are its levels -- the
 * shallowest one the document uses is the edge, whichever it is -- and a
 * step is a child of the heading it comes under.
 */
function depthsOf(entries: Entry[]): number[] {
  const top = Math.min(...entries.map(entry => (entry.kind === 'heading' ? entry.level : Infinity)));
  let children = 0;
  return entries.map((entry) => {
    if (entry.kind === 'step') return children;
    children = entry.level - top + 1;
    return entry.level - top;
  });
}

const sameEntries = (left: Entry[], right: Entry[]) =>
  left.length === right.length && left.every((entry, at) => {
    const other = right[at];
    if (entry.kind === 'step') return other.kind === 'step' && other.step === entry.step;
    return other.kind === 'heading' && other.level === entry.level && other.label === entry.label;
  });

function stepList(flow, run, results): Step[] {
  const definitions = new Map<number, any>((flow.steps || []).map(step => [step.stepIndex, step]));
  return (flow.segments || []).filter(segment => segment.type === 'step').map(({ stepIndex, error }) => {
    const step = definitions.get(stepIndex);
    const result = results ? results[stepIndex] : run?.steps?.[run.stepOrder?.[stepIndex]];
    return {
      index: stepIndex,
      label: String(step?.description || step?.method || step?.application || `Step ${stepIndex + 1}`),
      status: error ? 'error' : result?.execution?.status || (step?.enabled === false ? 'skipped' : undefined),
    };
  });
}

/**
 * A flow as a page with an index beside it: the document's h1, h2 and h3 and
 * its steps, each a jump to where it is.
 *
 * A live flow says how its steps went through `run`; a stored one -- a flow
 * of a test run -- through `results`, keyed by step index.
 *
 * The scroll root and step references belong to this panel, including in split view.
 */
export default function Notebook({ flow, run = undefined, results = undefined, children }: {
  flow: any;
  run?: any;
  results?: Record<number, any>;
  children: ReactNode;
}) {
  const pane = useRef<HTMLDivElement>(null);
  const article = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [active, setActive] = useState(0);
  const [hidden, setHidden] = useState(() => new Set<number>());
  const steps = useMemo(() => stepList(flow, run, results), [flow, run, results]);
  const stepsByIndex = useMemo(() => new Map(steps.map(step => [step.index, step])), [steps]);
  const depths = useMemo(() => depthsOf(entries), [entries]);
  const allHidden = steps.every(step => hidden.has(step.index));
  const anchor = useRef<{ cell: HTMLElement; top: number } | null>(null);
  // The row a click on the index asked for, until the reader scrolls away
  const pinned = useRef<{ element: HTMLElement; top: number } | null>(null);

  useLayoutEffect(() => {
    const root = pane.current;
    const body = article.current;
    if (!root || !body) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const anchors = anchorsOf(body);
      setEntries(current => (sameEntries(current, anchors) ? current : anchors.map(({ element: _, ...entry }) => entry)));

      // A row that was asked for stays the current one while the page is
      // where the jump left it: what follows it is often above the reading
      // line too, and the end of the document cannot be scrolled to the top
      const pin = pinned.current;
      const held = pin && Math.abs(root.scrollTop - pin.top) < 2
        ? anchors.findIndex(({ element }) => element === pin.element)
        : -1;
      if (held >= 0) {
        setActive(held);
        return;
      }
      pinned.current = null;

      const line = root.getBoundingClientRect().top + root.clientHeight * 0.3;
      let index = 0;
      for (let at = 0; at < anchors.length; at += 1) {
        if (anchors[at].element.getBoundingClientRect().top > line) break;
        index = at;
      }
      if (root.scrollTop > 0 && root.scrollHeight - root.clientHeight - root.scrollTop < 2) {
        index = Math.max(0, anchors.length - 1);
      }
      setActive(index);
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
    const resizes = new ResizeObserver(schedule);
    resizes.observe(root);
    resizes.observe(body);
    // The document is written in place: blocks come, go, and trade their
    // rendering for their source, and a heading is typed without one node
    // of the page changing
    const mutations = new MutationObserver(schedule);
    mutations.observe(body, {
      childList: true, subtree: true, characterData: true, attributeFilter: ['data-step'],
    });
    body.addEventListener('input', schedule);
    root.addEventListener('scroll', schedule);
    // Before the first paint, so the index does not arrive after the page
    update();
    return () => {
      resizes.disconnect();
      mutations.disconnect();
      body.removeEventListener('input', schedule);
      root.removeEventListener('scroll', schedule);
      cancelAnimationFrame(frame);
    };
  }, []);

  useLayoutEffect(() => {
    const nav = list.current;
    const row = nav?.children[active] as HTMLElement | undefined;
    if (!nav || !row) return;
    if (row.offsetTop < nav.scrollTop) nav.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = row.offsetTop + row.offsetHeight - nav.clientHeight;
    }
  }, [active]);

  const elementAt = (at: number) => (article.current ? anchorsOf(article.current)[at]?.element : undefined);

  const jump = (at: number) => {
    const target = elementAt(at);
    if (!target || !pane.current) return;
    const root = pane.current;
    root.scrollTop += target.getBoundingClientRect().top - root.getBoundingClientRect().top - 24;
    pinned.current = { element: target, top: root.scrollTop };
    setActive(at);
  };

  const toggleAll = () => {
    const cell = elementAt(active);
    if (cell && active > 0) anchor.current = { cell, top: cell.getBoundingClientRect().top };
    setHidden(new Set(allHidden ? [] : steps.map(step => step.index)));
  };

  useLayoutEffect(() => {
    if (anchor.current && pane.current) {
      const { cell, top } = anchor.current;
      pane.current.scrollTop += cell.getBoundingClientRect().top - top;
      anchor.current = null;
    }
  }, [hidden]);

  const toggle = useCallback((index: number) => {
    setHidden(current => {
      const next = new Set(current);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  }, []);
  const visibility = useMemo(() => ({ hidden, toggle }), [hidden, toggle]);

  // A cell the parser has not heard about yet still has its place
  const stepOf = (index: number): Step => stepsByIndex.get(index) || { index, label: `Step ${index + 1}` };

  return (
    <div className="notebook-pane">
      <div className="notebook-frame">
        {entries.length > 0 && (
          <nav className="step-index" aria-label="Flow outline">
            <div className="index-header">
              <span>
                Outline
                {steps.length > 0 && (
                  <span className="tabular-nums">{steps.length} {steps.length === 1 ? 'step' : 'steps'}</span>
                )}
              </span>
              <select aria-label="Jump to a heading or a step" value={active}
                onChange={(event) => jump(Number(event.target.value))}>
                {entries.map((entry, at) => {
                  // An <option> takes no styling: the depth is spaces
                  const indent = '\u00a0\u00a0\u00a0'.repeat(depths[at]);
                  if (entry.kind === 'heading') {
                    return <option key={at} value={at}>{indent}{entry.label}</option>;
                  }
                  const step = stepOf(entry.step);
                  return (
                    <option key={at} value={at}>
                      {indent}{step.index + 1}. {step.label}{step.status ? ' · ' + step.status : ''}
                    </option>
                  );
                })}
              </select>
              {steps.length > 0 && (
                <button type="button" className="fold-steps" onClick={toggleAll}
                  title={allHidden ? 'Expand all YAML blocks' : 'Collapse all YAML blocks'}>
                  {allHidden ? <ChevronsUpDown /> : <ChevronsDownUp />}
                  <span>{allHidden ? 'Expand' : 'Collapse'} all</span>
                </button>
              )}
            </div>
            <ol ref={list}>
              {entries.map((entry, at) => {
                const depth = { '--depth': depths[at] } as CSSProperties;
                // One rule for each level this row is nested under
                const guides = Array.from({ length: depths[at] }, (_, level) => (
                  <span key={level} className="index-guide" style={{ '--at': level } as CSSProperties} aria-hidden="true" />
                ));
                if (entry.kind === 'heading') {
                  return (
                    <li key={at} data-kind="heading" data-level={entry.level} style={depth}>
                      {guides}
                      <button type="button" aria-current={at === active ? 'location' : undefined}
                        title={entry.label} onClick={() => jump(at)}>
                        <span className="line-clamp-2">{entry.label}</span>
                      </button>
                    </li>
                  );
                }
                const { index, label, status } = stepOf(entry.step);
                const Icon = statuses[status || ''];
                return (
                  <li key={at} data-kind="step" style={depth}>
                    {guides}
                    <button type="button" aria-current={at === active ? 'step' : undefined}
                      title={label} onClick={() => jump(at)}>
                      <span className="index-marker" data-status={status}>
                        {Icon ? <Icon aria-label={status} className={status === 'running' ? 'animate-spin' : ''} /> : index + 1}
                      </span>
                      <span className="line-clamp-2">{label}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>
        )}
        <div className="notebook-scroll" ref={pane}>
          <div className="notebook-layout">
            <article ref={article} className="notebook-document">
              <StepVisibility.Provider value={visibility}>{children}</StepVisibility.Provider>
            </article>
          </div>
        </div>
      </div>
    </div>
  );
}
