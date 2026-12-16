import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ExternalLink,
  GitCommitHorizontal,
  Loader2,
  RefreshCw,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from '@/components/ui/sidebar';
import { Textarea } from '@/components/ui/textarea';
import BranchMenu from '@/components/shared/BranchMenu';
import GitBadge from '@/components/shared/GitBadge';
import { useAppState } from '@/context/AppStateContext';
import { contextApi } from '@/services/api';
import { gitDiffUrl } from '@/lib/git';
import { cn } from '@/lib/utils';
import { useActiveLocation, useWorkspace } from '@/workspace/WorkspaceContext';

/** A changed file as the list draws it: its name, and the folder it is in. */
const splitPath = (filePath) => {
  const cut = filePath.lastIndexOf('/');
  return cut < 0
    ? { name: filePath, folder: '' }
    : { name: filePath.slice(cut + 1), folder: filePath.slice(0, cut) };
};

/**
 * The git view of the sidebar: what changed in the context directory, which
 * branch it is on, and the three things one does about that -- pull, commit,
 * push -- without leaving the app for a terminal.
 *
 * The sidebar keeps it mounted while it shows its other view, so a commit
 * message half written survives a look at the flows; `active` says when this
 * is the view on screen.
 *
 * Every action re-reads the context afterwards, so the list here and the
 * branch under it always describe the same moment.
 *
 * Clicking a changed file opens its diff against HEAD in a tab, the way an
 * editor's source control view does; its checkbox is what picks it for the
 * commit.
 */
export function GitPanel({ active }: { active: boolean }) {
  const { contextInfo, refreshContext, refreshTree, refreshApplications } = useAppState();
  const { openTab } = useWorkspace();
  const location = useActiveLocation();
  const git = contextInfo?.git;

  // The file whose diff is the tab on screen, to mark its row
  const openDiff = location.pathname === '/git/diff' ? location.searchParams.get('path') : null;

  const [message, setMessage] = useState('');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState<any>(null);
  const [output, setOutput] = useState('');

  const changes = useMemo(
    () => (git?.changes || []).filter(change => change.contextPath),
    [git]
  );

  // The working copy moves under a panel that never closes -- a poll, a pull,
  // a save in another tab -- so a selection is only ever the part of it that
  // still names a change. A path git no longer knows would fail the commit.
  const picked = useMemo(() => {
    const present = new Set(changes.map(change => change.contextPath));
    return selected.filter(filePath => present.has(filePath));
  }, [changes, selected]);

  // Switching to this view is the moment the user asks "what is going on
  // right now": answer with fresh state, not with whatever the last poll saw,
  // and without the result of an action they have since walked away from.
  useEffect(() => {
    if (!active) { return; }
    setError(null);
    setOutput('');
    refreshContext();
  }, [active, refreshContext]);

  const toggle = (filePath) => {
    setSelected(picked.includes(filePath)
      ? picked.filter(value => value !== filePath)
      : picked.concat(filePath));
  };

  /**
   * Run one git action, then re-read everything it could have changed:
   * a pull rewrites files, which rewrites the tree and the applications list.
   */
  const act = async (name, call) => {
    setBusy(name);
    setError(null);
    setOutput('');

    try {
      const response = await call();
      setOutput(String(response.data?.output || '').trim());
      if (name === 'commit') {
        setMessage('');
        setSelected([]);
      }
      await Promise.all([refreshTree(), refreshApplications()]);
    } catch (ex) {
      setError(ex.response?.data?.error || ex.message);
      await refreshContext();
    } finally {
      setBusy('');
    }
  };

  // Nothing is known about the folder until the first read comes back, and
  // "not a repository" is not something to say on a guess
  if (!contextInfo) {
    return <div className={cn('min-h-0 flex-1', !active && 'hidden')} />;
  }

  if (!git) {
    return (
      <div className={cn('text-muted-foreground min-h-0 flex-1 overflow-y-auto px-5.5 py-4 text-xs leading-relaxed', !active && 'hidden')}>
        This context directory is not inside a git repository. Run{' '}
        <code className="bg-muted rounded px-1 py-0.5 font-mono">git init</code> in it to track
        your flows and applications with the rest of your team.
      </div>
    );
  }

  const allPicked = changes.length > 0 && picked.length === changes.length;
  const commitLabel = picked.length
    ? `Commit ${picked.length} selected`
    : (changes.length ? `Commit all (${changes.length})` : 'Commit');

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', !active && 'hidden')}>
      {/* ------------------------ Changes ------------------------ */}
      {/* The same group, label and row sizes as the other view, so switching
          between the two moves nothing but the content. px-1.5 is the inline
          padding the sidebar's content has there. */}
      <div className="flex min-h-0 flex-1 flex-col px-1.5">
        <SidebarGroup className="min-h-0 flex-1">
          <div className="flex shrink-0 items-center pr-2">
            <SidebarGroupLabel>Changes</SidebarGroupLabel>
            {changes.length > 0 && (
              <span className="text-muted-foreground mb-0.5 text-[11px] tabular-nums">{changes.length}</span>
            )}

            <div className="mb-0.5 ml-auto flex items-center gap-1">
              {git.remote?.webUrl && (
                <Button variant="ghost" size="icon-sm" className="size-6" asChild>
                  <a
                    href={git.remote.webUrl}
                    target="_blank"
                    rel="noreferrer"
                    title={`Open ${git.remote.name} (${git.remote.url})`}
                  >
                    <ExternalLink className="size-3.5" />
                    <span className="sr-only">Open {git.remote.name} in the browser</span>
                  </a>
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={() => refreshContext()}
                title="Re-read the working copy"
                aria-label="Refresh git status"
              >
                <RefreshCw className="size-3.5" />
              </Button>
              {/* Ticks every file, or none. Selecting nothing commits
                  everything too, so what this is really for is "all of them
                  but these". */}
              {changes.length > 0 && (
                <Checkbox
                  className="ml-1"
                  checked={allPicked ? true : (picked.length ? 'indeterminate' : false)}
                  onCheckedChange={(checked) => setSelected(
                    checked ? changes.map(change => change.contextPath) : []
                  )}
                  title={allPicked ? 'Clear selection' : 'Select every changed file'}
                  aria-label="Select every changed file"
                />
              )}
            </div>
          </div>

          <SidebarGroupContent className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto">
            {changes.length === 0 ? (
              <div className="text-muted-foreground px-2 py-1.5 text-xs">Working copy clean.</div>
            ) : (
              <ul className="flex flex-col gap-0.5">
                {changes.map((change) => {
                  const { name, folder } = splitPath(change.contextPath);
                  return (
                    <li key={change.contextPath}>
                      {/* Two targets in one row: the file opens its diff
                          in a tab, and the box at the end -- only the box --
                          selects it for the commit. Selecting nothing commits
                          everything, so the boxes are a narrowing, not a
                          requirement. */}
                      <div
                        data-active={openDiff === change.contextPath}
                        className="hover:bg-secondary hover:text-foreground data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground flex h-7 items-center gap-2 rounded-md pr-2 text-[13px]"
                      >
                        <button
                          type="button"
                          onClick={() => openTab(gitDiffUrl(change.contextPath))}
                          className="ring-sidebar-ring flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-md pl-2 text-left outline-hidden focus-visible:ring-2"
                          title={`Open the diff of ${change.from ? `${change.from} → ${change.path}` : change.path}`}
                        >
                          <GitBadge status={change.status} className="w-3 shrink-0 text-center" />
                          <span className={cn('max-w-[75%] min-w-0 truncate', change.status === 'deleted' && 'line-through')}>
                            {name}
                          </span>
                          <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                            {folder}
                          </span>
                          {change.staged && (
                            <span className="text-muted-foreground shrink-0 text-[10px] uppercase">
                              staged
                            </span>
                          )}
                        </button>
                        <Checkbox
                          checked={picked.includes(change.contextPath)}
                          onCheckedChange={() => toggle(change.contextPath)}
                          aria-label={`Select ${change.contextPath}`}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </SidebarGroupContent>
        </SidebarGroup>
      </div>

      {/* ------------------- Branch and commit ------------------- */}
      <div className="border-sidebar-border flex shrink-0 flex-col gap-2 border-t px-3.5 py-2">
        {/* A container, so the two buttons can tell how wide the sidebar was
            dragged: under 14.5rem they keep their arrow and their count and
            drop their word, rather than squeeze the branch name out. */}
        <div className="@container">
          <div className="flex flex-wrap items-center gap-1">
            <BranchMenu className="min-w-0 flex-1 basis-16 justify-start" />

            <div className="ml-auto flex items-center gap-1">
              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-xs has-[>svg]:px-2"
                onClick={() => act('pull', () => contextApi.pull())}
                disabled={Boolean(busy)}
                title="git pull --rebase --autostash"
                aria-label={git.behind > 0 ? `Pull (${git.behind})` : 'Pull'}
              >
                {busy === 'pull' ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowDown className="size-3.5" />}
                <span className="@max-[14.5rem]:hidden">Pull</span>
                {git.behind > 0 && <span className="tabular-nums opacity-70">{git.behind}</span>}
              </Button>

              <Button
                size="sm"
                variant="outline"
                className="h-7 gap-1 px-2 text-xs has-[>svg]:px-2"
                onClick={() => act('push', () => contextApi.push())}
                disabled={Boolean(busy) || !git.remote}
                title={git.remote ? `git push to ${git.remote.name}` : 'No remote configured'}
                aria-label={git.ahead > 0 ? `Push (${git.ahead})` : 'Push'}
              >
                {busy === 'push' ? <Loader2 className="size-3.5 animate-spin" /> : <ArrowUp className="size-3.5" />}
                <span className="@max-[14.5rem]:hidden">Push</span>
                {git.ahead > 0 && <span className="tabular-nums opacity-70">{git.ahead}</span>}
              </Button>
            </div>
          </div>
        </div>

        <Textarea
          value={message}
          placeholder="Commit message"
          aria-label="Commit message"
          className="max-h-40 min-h-16 resize-none px-2.5"
          onChange={(event) => setMessage(event.target.value)}
          disabled={!changes.length}
        />

        {error && (
          <pre className="text-destructive max-h-32 overflow-auto rounded-md border p-2 text-xs whitespace-pre-wrap">
            {error}
          </pre>
        )}
        {!error && output && (
          <pre className="text-muted-foreground max-h-32 overflow-auto rounded-md border p-2 text-xs whitespace-pre-wrap">
            {output}
          </pre>
        )}

        <div className="flex justify-end">
          <Button
            size="sm"
            className="h-7 text-xs"
            onClick={() => act('commit', () => contextApi.commit(message, picked))}
            disabled={Boolean(busy) || !changes.length || !message.trim()}
          >
            {busy === 'commit' ? <Loader2 className="size-3.5 animate-spin" /> : <GitCommitHorizontal className="size-3.5" />}
            {commitLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}

export default GitPanel;
