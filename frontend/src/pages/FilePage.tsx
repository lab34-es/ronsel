import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import Editor from '@monaco-editor/react';
import type { OnMount } from '@monaco-editor/react';
import { AlertCircle, Check, CloudOff, FileText, FileX2, GitCompare, Loader2, NotebookText } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import GitBadge from '@/components/shared/GitBadge';
import { useAppState } from '@/context/AppStateContext';
import { useTheme } from '@/context/ThemeContext';
import { absolutePathOf, announceFileWritten, isAtOrUnder, isFlowFile, onFileWritten } from '@/lib/files';
import { gitDiffUrl } from '@/lib/git';
import { MONACO_FONT_FAMILY, languageForPath } from '@/lib/monaco';
import { filesApi } from '@/services/api';
import { useTabVisible } from '@/workspace/RoutePanel';
import { useWorkspace } from '@/workspace/WorkspaceContext';

// The name this page writes under, so it can tell its own saves from the
// notebook's when both have the same flow open
const WRITER = 'file-page';

// A pause in the typing is what commits the file, as in the notebook
const SAVE_DELAY = 700;

// Nothing about these changes from one render to the next: a new object each
// time would have the editor re-apply them on every render.
const EDITOR_OPTIONS = {
  minimap: { enabled: false },
  fontFamily: MONACO_FONT_FAMILY,
  fontSize: 13,
  padding: { top: 12 },
  wordWrap: 'on' as const,
  scrollBeyondLastLine: false,
  automaticLayout: true,
};

const formatSize = (bytes: number) => {
  if (bytes < 1024) { return `${bytes} B`; }
  if (bytes < 1024 * 1024) { return `${(bytes / 1024).toFixed(1)} KB`; }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

/**
 * What decides how a flow is listed in the sidebar: its frontmatter and its
 * first heading. A save that leaves these alone has nothing to tell the tree.
 */
const headOf = (content: string) => {
  const frontmatter = content.match(/^---\r?\n[\s\S]*?\r?\n---/)?.[0] || '';
  const heading = content.match(/^#\s.*$/m)?.[0] || '';
  return `${frontmatter}\n${heading}`;
};

/**
 * One file of the context in the code editor. The Files view of the sidebar
 * opens it when a file is clicked, whatever the file is: a flow is its
 * Markdown here, an application its source, views.yaml its YAML.
 *
 * There is no Save button, as in the notebook: the file is written a moment
 * after the typing stops, and Cmd/Ctrl+S writes it at once.
 *
 * It follows the disk. Every time the app re-reads the context -- its poll, a
 * focus of the window, a pull, a branch switch -- the file is read again, and
 * so it is when another page says it wrote it. What is on screen is replaced
 * only while it holds nothing unsaved: an edit in progress is never thrown
 * away for what the disk has.
 */
export function FilePage() {
  const [searchParams] = useSearchParams();
  const filePath = searchParams.get('path') || '';

  const { contextInfo, gitIndex, refreshContext, refreshTree, refreshApplications } = useAppState();
  const { openTab } = useWorkspace();
  const { theme } = useTheme();
  const visible = useTabVisible();

  // What the last read said about the file, without its content
  const [file, setFile] = useState<any>(null);
  const [draft, setDraft] = useState('');
  const [loadError, setLoadError] = useState('');
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  // Bumped when another page says it wrote this file
  const [writtenElsewhere, setWrittenElsewhere] = useState(0);

  // What is on disk, as far as this page knows. The state drives the
  // indicator; the refs are what the write queue and the re-reads go by.
  const [savedContent, setSavedContent] = useState('');
  const savedRef = useRef('');
  const draftRef = useRef('');
  const pathRef = useRef(filePath);
  // The path whose content is on screen: '' until the first read answers.
  // The state is for drawing, the ref for the callbacks.
  const [loadedPath, setLoadedPath] = useState('');
  const loadedPathRef = useRef('');
  // Writes are chained, so two of them cannot land out of order; the count
  // lets a read that raced one know its answer is already old
  const writeQueueRef = useRef<Promise<void>>(Promise.resolve());
  const writesRef = useRef(0);

  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => { pathRef.current = filePath; }, [filePath]);

  const loaded = Boolean(file) && loadedPath === filePath;
  const editable = loaded && !file.binary && !file.tooLarge;
  const dirty = editable && draft !== savedContent;
  const status = gitIndex.files[filePath] || null;

  /* ------------------------------ persistence ------------------------------ */

  /**
   * Write the file to disk, then tell whoever shows something made from it:
   * the git decorations always, the flows tree when a flow's title may have
   * moved, the applications when one of their files did.
   *
   * @param {string} content - What to write
   */
  const persist = useCallback((content: string) => {
    const target = pathRef.current;
    if (!target || loadedPathRef.current !== target) { return Promise.resolve(); }

    writeQueueRef.current = writeQueueRef.current.then(async () => {
      const previous = savedRef.current;
      if (content === previous) { return; }

      setSaveState('saving');
      writesRef.current += 1;
      try {
        await filesApi.save(target, content);
        savedRef.current = content;
        setSavedContent(content);
        setSaveState('saved');
        setSaveError('');
        announceFileWritten(target, WRITER);

        if (isFlowFile(target) && headOf(content) !== headOf(previous)) {
          // Reads the context too
          refreshTree();
        } else {
          if (isAtOrUnder(target, 'applications')) { refreshApplications(); }
          refreshContext();
        }
      } catch (ex: any) {
        setSaveState('error');
        setSaveError(ex.response?.data?.error || ex.message);
      } finally {
        writesRef.current += 1;
      }
    });

    return writeQueueRef.current;
  }, [refreshApplications, refreshContext, refreshTree]);

  // Autosave: a pause in the typing is what commits the file
  useEffect(() => {
    if (!dirty) { return undefined; }
    const timer = setTimeout(() => { persist(draft); }, SAVE_DELAY);
    return () => clearTimeout(timer);
  }, [dirty, draft, persist]);

  // Closing the tab (or the page) must not drop the last keystrokes
  useEffect(() => {
    const flush = () => {
      if (loadedPathRef.current === pathRef.current && draftRef.current !== savedRef.current) {
        persist(draftRef.current);
      }
    };
    window.addEventListener('beforeunload', flush);
    return () => {
      window.removeEventListener('beforeunload', flush);
      flush();
    };
  }, [persist]);

  /* --------------------------------- reading -------------------------------- */

  useEffect(() => onFileWritten(WRITER, (written) => {
    if (written === pathRef.current) { setWrittenElsewhere((count) => count + 1); }
  }), []);

  // A hidden tab reads nothing: it catches up the moment it is shown
  useEffect(() => {
    if (!filePath || !visible) { return undefined; }

    let cancelled = false;
    const writesAtStart = writesRef.current;

    filesApi.read(filePath)
      .then((response) => {
        if (cancelled) { return; }

        const { content = '', ...meta } = response.data;
        const first = loadedPathRef.current !== filePath;
        const unsaved = draftRef.current !== savedRef.current;

        if (first) {
          // A tab only changes path when the explorer renamed its file, and
          // then what was being typed belongs to the file under its new name
          const carried = Boolean(loadedPathRef.current) && unsaved;
          loadedPathRef.current = filePath;
          setLoadedPath(filePath);
          savedRef.current = content;
          setSavedContent(content);
          if (!carried) { setDraft(content); }
          setSaveState('idle');
          setSaveError('');
        } else if (!unsaved && writesRef.current === writesAtStart && content !== savedRef.current) {
          // The disk moved under an editor with nothing of its own to lose.
          // A write of ours since the request went out makes this answer
          // older than what is on screen, and it is then dropped.
          savedRef.current = content;
          setSavedContent(content);
          setDraft(content);
          setSaveState('idle');
        }

        setFile(meta);
        setLoadError('');
      })
      .catch((ex) => {
        if (cancelled) { return; }
        // A read that fails over unsaved edits takes nothing off the screen:
        // the save that follows will say what is wrong, if anything is
        if (loadedPathRef.current === filePath && draftRef.current !== savedRef.current) { return; }
        setLoadError(ex.response?.data?.error || ex.message);
      });

    return () => { cancelled = true; };
  }, [filePath, visible, contextInfo, writtenElsewhere]);

  /* --------------------------------- editor --------------------------------- */

  const persistRef = useRef(persist);
  useEffect(() => { persistRef.current = persist; }, [persist]);

  // Cmd/Ctrl+S writes now rather than opening the browser's "Save page"
  const handleMount: OnMount = (instance, monaco) => {
    instance.addAction({
      id: 'ronsel.save',
      label: 'Save',
      keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS],
      run: () => { persistRef.current(draftRef.current); },
    });
  };

  if (!filePath) {
    return (
      <div className="p-6">
        <Alert>
          <FileText />
          <AlertTitle>No file selected</AlertTitle>
          <AlertDescription>Pick a file from the Files view of the sidebar.</AlertDescription>
        </Alert>
      </div>
    );
  }

  const header = (
    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
      <GitBadge status={status} className="w-3 shrink-0 text-center" />
      <span className="min-w-0 truncate font-mono text-xs" title={filePath}>{filePath}</span>

      {/* There is no Save button: this says what the file is doing */}
      {saveState === 'error' ? (
        <span className="text-destructive flex shrink-0 items-center gap-1 text-xs" title={saveError}>
          <CloudOff className="size-3.5" /> Not saved
        </span>
      ) : saveState === 'saving' || dirty ? (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
          <Loader2 className="size-3.5 animate-spin" /> Saving…
        </span>
      ) : saveState === 'saved' ? (
        <span className="text-muted-foreground flex shrink-0 items-center gap-1 text-xs">
          <Check className="size-3.5" /> Saved
        </span>
      ) : null}

      <div className="flex-1" />

      {status && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 shrink-0 gap-1 px-2 text-xs has-[>svg]:px-2"
          onClick={() => openTab(gitDiffUrl(filePath))}
          title="Compare with the last commit"
        >
          <GitCompare className="size-3.5" /> Changes
        </Button>
      )}
      {isFlowFile(filePath) && contextInfo?.path && (
        <Button
          variant="ghost"
          size="sm"
          className="h-6 shrink-0 gap-1 px-2 text-xs has-[>svg]:px-2"
          onClick={() => openTab(
            `/flows/view?path=${encodeURIComponent(absolutePathOf(contextInfo.path, filePath))}`
          )}
          title="Open this flow as a notebook, where it can be run"
        >
          <NotebookText className="size-3.5" /> Open as flow
        </Button>
      )}
    </div>
  );

  let body: React.ReactNode;

  if (loadError) {
    body = (
      <Alert variant="destructive" className="m-3 w-auto">
        <AlertCircle />
        <AlertTitle>Could not open this file</AlertTitle>
        <AlertDescription>{loadError}</AlertDescription>
      </Alert>
    );
  } else if (!loaded) {
    body = <div className="h-full p-3"><Skeleton className="h-full w-full" /></div>;
  } else if (file.binary || file.tooLarge) {
    body = (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm">
        <FileX2 className="size-6" />
        {file.binary
          ? 'This is a binary file: there is no text to edit.'
          : `This file is too large to edit here (${formatSize(file.size)}).`}
      </div>
    );
  } else {
    body = (
      <Editor
        height="100%"
        path={`context/${filePath}`}
        language={languageForPath(filePath)}
        theme={theme === 'dark' ? 'lab34-dark' : 'lab34-light'}
        value={draft}
        onChange={(value) => setDraft(value ?? '')}
        onMount={handleMount}
        options={EDITOR_OPTIONS}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      {saveState === 'error' && saveError && (
        <Alert variant="destructive" className="m-3 w-auto">
          <AlertCircle />
          <AlertTitle>Could not save this file</AlertTitle>
          <AlertDescription>{saveError}</AlertDescription>
        </Alert>
      )}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}

export default FilePage;
