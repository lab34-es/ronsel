import React, { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { DiffEditor } from '@monaco-editor/react';
import type { editor } from 'monaco-editor';
import { AlertCircle, FileX2, RefreshCw } from 'lucide-react';

import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import GitBadge from '@/components/shared/GitBadge';
import { useAppState } from '@/context/AppStateContext';
import { useTheme } from '@/context/ThemeContext';
import { MONACO_FONT_FAMILY, languageForPath } from '@/lib/monaco';
import { cn } from '@/lib/utils';
import { contextApi } from '@/services/api';
import { useTabVisible } from '@/workspace/RoutePanel';

// Nothing about these changes from one render to the next: a new object each
// time would have the editor re-apply them on every render.
const DIFF_OPTIONS: editor.IDiffEditorConstructionOptions = {
  readOnly: true,
  originalEditable: false,
  // Side by side, always: Monaco would otherwise fold into one column below
  // 900px, and the two columns are the point of this view
  renderSideBySide: true,
  useInlineViewWhenSpaceIsLimited: false,
  minimap: { enabled: false },
  fontFamily: MONACO_FONT_FAMILY,
  fontSize: 13,
  scrollBeyondLastLine: false,
  automaticLayout: true,
};

/**
 * Monaco's diff editor over two strings, read only.
 *
 * Monaco wants its diff editor to let go of both models before they are
 * disposed, and reports an unexpected error when they go first -- which is
 * the order @monaco-editor/react tears them down in. This component is the
 * editor's parent, so its cleanup runs before the library's: it detaches the
 * models and disposes them, and leaves the library nothing to dispose but the
 * editor itself.
 *
 * Monaco also writes `visibility: visible` on the two halves of the diff (it
 * flips them to hidden only for its accessible diff viewer), so they escape
 * the `visibility: hidden` a tab is hidden with and stay on screen over every
 * other tab. While the tab is hidden the halves are hidden here, with an
 * !important that beats Monaco's inline style; on screen, Monaco decides.
 */
function TextDiff({ original, modified, language }: { original: string, modified: string, language: string }) {
  const { theme } = useTheme();
  const visible = useTabVisible();
  const editorRef = useRef<editor.IStandaloneDiffEditor | null>(null);

  useEffect(() => () => {
    const diffEditor = editorRef.current;
    const model = diffEditor?.getModel();
    diffEditor?.setModel(null);
    model?.original.dispose();
    model?.modified.dispose();
  }, []);

  return (
    <div className={cn('h-full', !visible && '[&_.monaco-diff-editor_.editor]:invisible!')}>
      <DiffEditor
        height="100%"
        original={original}
        modified={modified}
        language={language}
        theme={theme === 'dark' ? 'lab34-dark' : 'lab34-light'}
        options={DIFF_OPTIONS}
        onMount={(diffEditor) => { editorRef.current = diffEditor; }}
      />
    </div>
  );
}

/**
 * One changed file of the context against HEAD, side by side: what the last
 * commit has on the left, what is on disk now on the right. The git view of
 * the sidebar opens it when a file's row is clicked.
 *
 * It follows the working copy: every time the app re-reads the context -- its
 * poll, a focus of the window, a commit, a pull -- the file is read again, so
 * an edit made elsewhere shows up here without reopening the tab.
 */
export function GitDiffPage() {
  const [searchParams] = useSearchParams();
  const filePath = searchParams.get('path') || '';
  const { contextInfo, refreshContext } = useAppState();

  const [diff, setDiff] = useState<any>(null);
  const [error, setError] = useState('');

  // Another file: what was on screen belongs to the one before
  useEffect(() => {
    setDiff(null);
    setError('');
  }, [filePath]);

  useEffect(() => {
    let cancelled = false;

    contextApi.diff(filePath)
      .then((response) => {
        if (cancelled) { return; }
        setDiff(response.data);
        setError('');
      })
      .catch((ex) => {
        if (cancelled) { return; }
        setError(ex.response?.data?.error || ex.message);
      });

    return () => { cancelled = true; };
  }, [filePath, contextInfo]);

  const header = (
    <div className="flex shrink-0 items-center gap-2 border-b px-3 py-1.5">
      <GitBadge status={diff?.status} className="w-3 shrink-0 text-center" />
      <span className="min-w-0 truncate font-mono text-xs" title={filePath}>{filePath}</span>
      {diff?.from && (
        <span className="text-muted-foreground min-w-0 truncate text-xs" title={diff.from}>
          renamed from <span className="font-mono">{diff.from}</span>
        </span>
      )}
      {diff && !diff.status && (
        <span className="text-muted-foreground shrink-0 text-xs">No changes</span>
      )}
      <div className="flex-1" />
      <span className="text-muted-foreground hidden shrink-0 text-xs sm:inline">
        HEAD ⟷ working copy
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="size-6"
        onClick={() => refreshContext()}
        title="Read the file again"
        aria-label="Refresh diff"
      >
        <RefreshCw className="size-3.5" />
      </Button>
    </div>
  );

  let body: React.ReactNode;

  if (error) {
    body = (
      <Alert variant="destructive" className="m-3 w-auto">
        <AlertCircle />
        <AlertTitle>Could not compare this file</AlertTitle>
        <AlertDescription>{error}</AlertDescription>
      </Alert>
    );
  } else if (!diff) {
    body = (
      <div className="grid h-full grid-cols-2 gap-3 p-3">
        <Skeleton className="h-full w-full" />
        <Skeleton className="h-full w-full" />
      </div>
    );
  } else if (diff.binary) {
    body = (
      <div className="text-muted-foreground flex h-full flex-col items-center justify-center gap-2 text-sm">
        <FileX2 className="size-6" />
        This is a binary file: there is no text to compare.
      </div>
    );
  } else {
    body = (
      <TextDiff
        original={diff.original}
        modified={diff.modified}
        language={languageForPath(diff.path)}
      />
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="min-h-0 flex-1">{body}</div>
    </div>
  );
}

export default GitDiffPage;
