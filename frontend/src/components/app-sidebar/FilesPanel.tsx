import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronRight,
  ChevronsDownUp,
  Clipboard,
  Copy,
  CornerUpRight,
  File,
  FileCode2,
  FileImage,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  RefreshCw,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from '@/components/ui/sidebar';
import GitBadge from '@/components/shared/GitBadge';
import { useAppState } from '@/context/AppStateContext';
import { filesApi } from '@/services/api';
import {
  absolutePathOf,
  ancestorsOf,
  copyText,
  fileOfRoute,
  fileUrl,
  isAtOrUnder,
  joinPath,
  parentOf,
  routeAfterRename,
  routeIsUnder,
} from '@/lib/files';
import { decorationFor } from '@/lib/git';
import { cn } from '@/lib/utils';
import { useWorkspace } from '@/workspace/WorkspaceContext';

/** One row of the explorer, as the API lists it. */
interface Entry {
  name: string;
  /** Relative to the context directory */
  path: string;
  type: 'folder' | 'file';
  ignored: boolean;
  link: boolean;
}

/** The name being typed into the tree: a new entry's, or a renamed one's. */
interface Editing {
  mode: 'new-file' | 'new-folder' | 'rename';
  /** The folder the name lives in; '' is the context directory */
  parent: string;
  /** The entry being renamed */
  target?: Entry;
}

interface Menu {
  open: boolean;
  x: number;
  y: number;
  /** The row that was right-clicked; null for the empty space around them */
  entry: Entry | null;
}

const ICONS = {
  md: FileText,
  markdown: FileText,
  txt: FileText,
  ts: FileCode2,
  tsx: FileCode2,
  js: FileCode2,
  mjs: FileCode2,
  cjs: FileCode2,
  json: FileCode2,
  yml: FileCode2,
  yaml: FileCode2,
  html: FileCode2,
  css: FileCode2,
  sql: FileCode2,
  sh: FileCode2,
  env: Settings2,
  png: FileImage,
  jpg: FileImage,
  jpeg: FileImage,
  gif: FileImage,
  webp: FileImage,
  svg: FileImage,
};

/**
 * What to look a file's icon up by: its extension, and 'env' for ".env",
 * ".env.local" and their kind, whatever follows the first dot.
 */
const iconKey = (name: string) => {
  if (/^\.env(\.|$)/i.test(name)) { return 'env'; }
  return name.includes('.') ? (name.split('.').pop() || '').toLowerCase() : '';
};

const sameEntries = (a: Entry[] | undefined, b: Entry[]) =>
  Boolean(a) && a!.length === b.length && a!.every((entry, index) => {
    const other = b[index];
    return entry.path === other.path && entry.type === other.type
      && entry.ignored === other.ignored && entry.link === other.link;
  });

/** The paths that are not `target` nor anything inside it. */
const outside = (target: string) => (filePath: string) => !isAtOrUnder(filePath, target);

const messageOf = (ex: any) => ex?.response?.data?.error || ex?.message || String(ex);

const ExplorerContext = createContext<any>(null);

/**
 * The input a name is typed into, in the row where the entry is (or will
 * be). Enter commits, Escape gives up, and clicking away commits too -- the
 * way an editor's explorer does it -- unless there is nothing to commit.
 *
 * `onCommit` does the work and rejects with the error to show; the input
 * stays open on a failure so the name can be corrected rather than retyped.
 */
function NameInput({ initial, placeholder, onCommit, onCancel }: {
  initial: string,
  placeholder: string,
  onCommit: (name: string) => Promise<void>,
  onCancel: () => void,
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  // Enter commits and then the input goes away, which blurs it: this is what
  // keeps that blur from committing a second time
  const settled = useRef(false);

  useEffect(() => {
    // The menu that asked for this is still closing, and a frame from now it
    // has let go of the focus
    const frame = requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) { return; }
      input.scrollIntoView({ block: 'nearest' });
      input.focus();
      // Renaming selects the name without its extension, which is the part
      // that usually changes
      const dot = initial.lastIndexOf('.');
      input.setSelectionRange(0, dot > 0 ? dot : initial.length);
    });
    return () => cancelAnimationFrame(frame);
  }, [initial]);

  const cancel = () => {
    if (settled.current) { return; }
    settled.current = true;
    onCancel();
  };

  const submit = async () => {
    if (busy || settled.current) { return; }

    const name = value.trim();
    if (!name || name === initial) {
      cancel();
      return;
    }

    settled.current = true;
    setBusy(true);
    setError('');
    try {
      await onCommit(name);
    } catch (ex) {
      settled.current = false;
      setError(messageOf(ex));
      setBusy(false);
      inputRef.current?.focus();
    }
  };

  return (
    <div className="relative min-w-0 flex-1">
      <input
        ref={inputRef}
        value={value}
        placeholder={placeholder}
        readOnly={busy}
        spellCheck={false}
        autoComplete="off"
        aria-label={placeholder}
        aria-invalid={Boolean(error)}
        className={cn(
          'bg-background text-foreground ring-ring h-6 w-full min-w-0 rounded-sm border px-1.5 text-[13px] outline-hidden focus:ring-1',
          error && 'border-destructive ring-destructive'
        )}
        onChange={(event) => {
          setValue(event.target.value);
          setError('');
        }}
        onKeyDown={(event) => {
          // Nothing above the input has any business with what is typed here
          event.stopPropagation();
          if (event.key === 'Enter') { submit(); }
          if (event.key === 'Escape') { cancel(); }
        }}
        // Clicking away from a name the server refused gives up on it
        onBlur={() => (error ? cancel() : submit())}
        // The browser's own menu here: it is where Paste lives
        onContextMenu={(event) => event.stopPropagation()}
      />
      {error && (
        <div
          role="alert"
          className="bg-destructive absolute top-full right-0 left-0 z-10 mt-0.5 rounded-sm px-1.5 py-1 text-[11px] leading-snug text-white shadow-md"
        >
          {error}
        </div>
      )}
    </div>
  );
}

/** The row a new file or folder is named in, before it exists. */
function NewEntryRow() {
  const { editing, commitName, cancelName } = useContext(ExplorerContext);
  const isFolder = editing.mode === 'new-folder';
  const Icon = isFolder ? Folder : File;

  return (
    <div className="flex h-7 items-center gap-1.5 pr-1 pl-1">
      {isFolder
        ? <ChevronRight className="text-muted-foreground size-3.5 shrink-0" />
        : <span className="w-3.5 shrink-0" />}
      <Icon className="text-muted-foreground size-4 shrink-0" />
      <NameInput
        initial=""
        placeholder={isFolder ? 'Folder name' : 'File name'}
        onCommit={commitName}
        onCancel={cancelName}
      />
    </div>
  );
}

/** A file or a folder, and under a folder that is open, what is in it. */
function EntryRow({ entry }: { entry: Entry }) {
  const {
    active, expanded, openFile, menuPath, editing, gitIndex,
    toggle, open, showMenu, startRename, askDelete, commitName, cancelName,
  } = useContext(ExplorerContext);

  const isFolder = entry.type === 'folder';
  const isOpen = isFolder && expanded.includes(entry.path);
  const isActive = !isFolder && openFile === entry.path;
  const renaming = editing?.mode === 'rename' && editing.target.path === entry.path;

  // A file carries its own status; a folder the loudest one beneath it
  const status = isFolder ? gitIndex.folders[entry.path] : gitIndex.files[entry.path];
  const decoration = decorationFor(status);

  const rowRef = useRef<HTMLDivElement>(null);

  // The file of the tab on screen is brought into view: when it becomes that
  // file, and when the sidebar is switched to this view with it open
  useEffect(() => {
    if (isActive && active) { rowRef.current?.scrollIntoView({ block: 'nearest' }); }
  }, [isActive, active]);

  const FolderIcon = isOpen ? FolderOpen : Folder;
  const Icon = isFolder ? FolderIcon : (ICONS[iconKey(entry.name)] || File);

  const lead = (
    <>
      {isFolder
        ? <ChevronRight className={cn('text-muted-foreground size-3.5 shrink-0 transition-transform', isOpen && 'rotate-90')} />
        : <span className="w-3.5 shrink-0" />}
      <Icon className={cn('size-4 shrink-0', isOpen || isActive ? 'text-accent-foreground' : 'text-muted-foreground')} />
    </>
  );

  /**
   * The keys an explorer answers to: arrows walk the rows and open or close
   * a folder, F2 renames, Delete deletes.
   */
  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'F2') {
      event.preventDefault();
      startRename(entry);
      return;
    }

    if (event.key === 'Delete' || (event.key === 'Backspace' && event.metaKey)) {
      event.preventDefault();
      askDelete(entry);
      return;
    }

    if (event.key === 'ArrowRight' && isFolder && !isOpen) {
      event.preventDefault();
      toggle(entry);
      return;
    }

    if (event.key === 'ArrowLeft' && isOpen) {
      event.preventDefault();
      toggle(entry);
      return;
    }

    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const rows = Array.from(
        event.currentTarget.closest('[role="tree"]')?.querySelectorAll<HTMLButtonElement>('[data-explorer-row]') || []
      );
      const next = rows[rows.indexOf(event.currentTarget) + (event.key === 'ArrowDown' ? 1 : -1)];
      next?.focus();
    }
  };

  return (
    <div role="treeitem" aria-expanded={isFolder ? isOpen : undefined} aria-selected={isActive}>
      {renaming ? (
        <div className="flex h-7 items-center gap-1.5 pr-1 pl-1">
          {lead}
          <NameInput
            initial={entry.name}
            placeholder={isFolder ? 'Folder name' : 'File name'}
            onCommit={commitName}
            onCancel={cancelName}
          />
        </div>
      ) : (
        <div
          ref={rowRef}
          data-active={isActive}
          data-menu={menuPath === entry.path}
          className="hover:bg-secondary hover:text-foreground data-[active=true]:bg-sidebar-accent data-[active=true]:text-sidebar-accent-foreground data-[menu=true]:bg-secondary flex h-7 items-center rounded-md text-[13px]"
          onContextMenu={(event) => showMenu(event, entry)}
        >
          <button
            type="button"
            data-explorer-row
            onClick={() => (isFolder ? toggle(entry) : open(entry))}
            onKeyDown={handleKeyDown}
            title={entry.link ? `${entry.path} (symbolic link)` : entry.path}
            className="ring-sidebar-ring flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md pr-2 pl-1 text-left outline-hidden focus-visible:ring-2"
          >
            {lead}
            <span
              className={cn(
                'min-w-0 flex-1 truncate',
                decoration?.className,
                // What git ignores is greyed, as an editor greys it
                entry.ignored && 'text-muted-foreground/70'
              )}
            >
              {entry.name}
            </span>
            {entry.link && <CornerUpRight className="text-muted-foreground size-3 shrink-0" />}
            {isFolder ? (
              // A dot rather than a letter: a folder has no status of its
              // own, only something inside it that does
              decoration && (
                <span
                  className={cn('mx-0.5 size-1.5 shrink-0 rounded-full bg-current', decoration.className)}
                  title={`Contains changes (git): ${decoration.label.toLowerCase()}`}
                />
              )
            ) : (
              <GitBadge status={status} className="w-3 shrink-0 text-center" />
            )}
          </button>
        </div>
      )}

      {isOpen && <Entries parent={entry.path} nested />}
    </div>
  );
}

/** What is directly inside a folder, and the row a new entry is named in. */
function Entries({ parent, nested = false }: { parent: string, nested?: boolean }) {
  const { directories, editing } = useContext(ExplorerContext);
  const entries: Entry[] | undefined = directories[parent];
  const creating = editing && editing.mode !== 'rename' && editing.parent === parent;

  // An open folder whose listing has not arrived yet draws nothing: the
  // local API answers before a spinner would have been seen
  if (!creating && !entries?.length) { return null; }

  const rows = (
    <>
      {creating && <NewEntryRow />}
      {(entries || []).map((entry) => <EntryRow key={entry.path} entry={entry} />)}
    </>
  );

  // The line down the side of a folder's contents is what says how deep a
  // row is, as in the flows tree of the other view
  return nested
    ? <div role="group" className="border-sidebar-border ml-[11px] flex flex-col gap-px border-l pl-1">{rows}</div>
    : rows;
}

/**
 * The Files view of the sidebar: the context directory as a file explorer.
 * Every folder and file in it, whatever it is for, with the marks git puts
 * on them -- a letter and a colour on a file that is new or changed, the same
 * colour and a dot on every folder above it, and grey for what is ignored.
 *
 * A click on a file opens it in the code editor, in a tab of its own; a right
 * click opens the menu an explorer has: new file, new folder, duplicate, copy
 * path, rename, delete. Names are typed in the tree itself.
 *
 * Folders are read when they are opened, so a `node_modules` or years of test
 * runs cost nothing until someone looks inside. Like the git view it stays
 * mounted while another view shows, so the folders someone opened are still
 * open when they come back; `active` says when this is the view on screen,
 * which is the only time it reads the disk.
 */
export function FilesPanel({ active }: { active: boolean }) {
  const { contextInfo, gitIndex, refreshTree, refreshApplications, refreshTestRuns } = useAppState();
  const { openTab, retargetTabs, closeTabs, activeRoute } = useWorkspace();

  const contextRoot = contextInfo?.path || '';
  // The file of the tab on screen, to mark its row
  const openFile = useMemo(() => fileOfRoute(activeRoute, contextRoot), [activeRoute, contextRoot]);

  // Every directory that has been read, by its path; '' is the context itself
  const [directories, setDirectories] = useState<Record<string, Entry[]>>({});
  const [expanded, setExpanded] = useState<string[]>([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [menu, setMenu] = useState<Menu>({ open: false, x: 0, y: 0, entry: null });
  const [editing, setEditing] = useState<Editing | null>(null);
  // What the confirmation is about stays known while the dialog fades out:
  // `open` is what closes it
  const [deletion, setDeletion] = useState<{ open: boolean, entry: Entry | null }>({ open: false, entry: null });
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const expandedRef = useRef(expanded);
  useEffect(() => { expandedRef.current = expanded; }, [expanded]);
  const activeRef = useRef(active);
  useEffect(() => { activeRef.current = active; }, [active]);

  /* --------------------------------- reading -------------------------------- */

  /**
   * Read some directories and fold the answer into what is known. One that
   * is gone is forgotten, and so is the fact that it was open.
   */
  const load = useCallback(async (paths: string[]) => {
    const response = await filesApi.list(paths);
    const listed: Record<string, Entry[]> = response.data?.directories || {};

    setDirectories((current) => {
      const next = { ...current };
      let changed = false;

      for (const directory of paths) {
        const entries = listed[directory];
        if (!entries) {
          if (directory in next) {
            delete next[directory];
            changed = true;
          }
        } else if (!sameEntries(next[directory], entries)) {
          next[directory] = entries;
          changed = true;
        }
      }

      // The same object when nothing moved: a poll that found nothing new
      // redraws nothing
      return changed ? next : current;
    });

    const gone = paths.filter((directory) => directory && !listed[directory]);
    if (gone.length) {
      setExpanded((current) => current.filter((open) => !gone.some((directory) => isAtOrUnder(open, directory))));
    }
  }, []);

  /** Read the context directory and every folder that is open on screen. */
  const refresh = useCallback(async () => {
    const open = new Set(expandedRef.current);
    // A folder inside a closed one is not on screen, however open it is
    const shown = expandedRef.current.filter((directory) => ancestorsOf(directory).every((above) => open.has(above)));

    try {
      await load(['', ...shown]);
      setLoadError('');
    } catch (ex) {
      setLoadError(messageOf(ex));
    } finally {
      setReady(true);
    }
  }, [load]);

  // Switching to this view reads the disk, and so does every re-read of the
  // context while it shows: its poll, a focus of the window, a pull, a save
  useEffect(() => {
    if (active) { refresh(); }
  }, [active, contextInfo, refresh]);

  // Reveal the file of the tab on screen: open every folder above it. Only
  // when the tab changes -- a folder someone closed since stays closed.
  const revealed = useRef<string | null>(null);
  useEffect(() => {
    if (revealed.current === openFile) { return; }
    revealed.current = openFile;
    if (!openFile) { return; }

    const above = ancestorsOf(openFile);
    const closed = above.filter((directory) => !expandedRef.current.includes(directory));
    if (!closed.length) { return; }

    setExpanded((current) => [...new Set([...current, ...above])]);
    // Hidden, the folders are read when the view is next shown
    if (activeRef.current) { load(closed).catch(() => undefined); }
  }, [openFile, load]);

  /* --------------------------------- actions -------------------------------- */

  /** Everything that shows files re-reads them: an action here moved some. */
  const settle = useCallback(
    () => Promise.all([refresh(), refreshTree(), refreshApplications(), refreshTestRuns()]),
    [refresh, refreshTree, refreshApplications, refreshTestRuns]
  );

  const toggle = useCallback((entry: Entry) => {
    if (expandedRef.current.includes(entry.path)) {
      setExpanded((current) => current.filter((directory) => directory !== entry.path));
      return;
    }
    setExpanded((current) => [...current, entry.path]);
    load([entry.path]).catch((ex) => setActionError(messageOf(ex)));
  }, [load]);

  const open = useCallback((entry: Entry) => openTab(fileUrl(entry.path)), [openTab]);

  const showMenu = useCallback((event: React.MouseEvent, entry: Entry | null) => {
    event.preventDefault();
    event.stopPropagation();
    setMenu({ open: true, x: event.clientX, y: event.clientY, entry });
  }, []);

  /**
   * Start naming a new file or folder: inside the folder that was clicked,
   * next to the file that was, or at the top of the context.
   */
  const startNew = useCallback(async (mode: 'new-file' | 'new-folder', entry: Entry | null) => {
    const parent = !entry ? '' : (entry.type === 'folder' ? entry.path : parentOf(entry.path));
    setActionError('');

    if (parent && !expandedRef.current.includes(parent)) {
      setExpanded((current) => [...current, parent]);
      await load([parent]).catch(() => undefined);
    }

    setEditing({ mode, parent });
  }, [load]);

  const startRename = useCallback((entry: Entry) => {
    setActionError('');
    setEditing({ mode: 'rename', parent: parentOf(entry.path), target: entry });
  }, []);

  const askDelete = useCallback((entry: Entry) => {
    setDeleteError('');
    setDeletion({ open: true, entry });
  }, []);

  const cancelName = useCallback(() => setEditing(null), []);

  /** Create or rename with the name that was typed. Rejects with the error to show. */
  const commitName = useCallback(async (name: string) => {
    if (!editing) { return; }

    if (editing.mode === 'rename' && editing.target) {
      const from = editing.target.path;
      const response = await filesApi.rename(from, joinPath(editing.parent, name));
      const to: string = response.data.path;

      setEditing(null);
      // The folders that were open inside it are still open under its new name
      setExpanded((current) => current.map((directory) =>
        (isAtOrUnder(directory, from) ? `${to}${directory.slice(from.length)}` : directory)
      ));
      setDirectories((current) => Object.fromEntries(
        Object.entries(current).filter(([directory]) => outside(from)(directory))
      ));
      // No tab is left pointing at a path that no longer exists
      retargetTabs((route) => routeAfterRename(route, from, to, contextRoot));
      await settle();
      return;
    }

    const type = editing.mode === 'new-folder' ? 'folder' : 'file';
    const response = await filesApi.create(joinPath(editing.parent, name), type);

    setEditing(null);
    await settle();
    // A new file is made to be written in
    if (type === 'file') { openTab(fileUrl(response.data.path)); }
  }, [editing, contextRoot, retargetTabs, openTab, settle]);

  const duplicate = async (entry: Entry) => {
    setActionError('');
    try {
      await filesApi.duplicate(entry.path);
      await settle();
    } catch (ex) {
      setActionError(messageOf(ex));
    }
  };

  const copy = async (text: string) => {
    setActionError('');
    if (!(await copyText(text))) {
      setActionError(`The clipboard is not available here. The path is: ${text}`);
    }
  };

  const closeDelete = () => setDeletion((current) => ({ ...current, open: false }));

  const confirmDelete = async () => {
    if (!deletion.entry) { return; }
    const target = deletion.entry.path;

    setDeleteBusy(true);
    setDeleteError('');
    try {
      await filesApi.remove(target);
      closeDelete();
      setExpanded((current) => current.filter(outside(target)));
      setDirectories((current) => Object.fromEntries(
        Object.entries(current).filter(([directory]) => outside(target)(directory))
      ));
      // Any tab showing it -- or anything from inside a deleted folder --
      // closes with it
      closeTabs((route) => routeIsUnder(route, target, contextRoot));
      await settle();
    } catch (ex) {
      setDeleteError(messageOf(ex));
    } finally {
      setDeleteBusy(false);
    }
  };

  const explorer = useMemo(() => ({
    active,
    directories,
    expanded,
    openFile,
    menuPath: menu.open ? menu.entry?.path : null,
    editing,
    gitIndex,
    toggle,
    open,
    showMenu,
    startRename,
    askDelete,
    commitName,
    cancelName,
  }), [
    active, directories, expanded, openFile, menu, editing, gitIndex,
    toggle, open, showMenu, startRename, askDelete, commitName, cancelName,
  ]);

  const target = menu.entry;
  const empty = ready && !loadError && !directories['']?.length && !editing;

  return (
    <div className={cn('flex min-h-0 flex-1 flex-col', !active && 'hidden')}>
      {/* The same group, label and row sizes as the other views, so switching
          between them moves nothing but the content. px-1.5 is the inline
          padding the sidebar's content has there. */}
      <div className="flex min-h-0 flex-1 flex-col px-1.5">
        <SidebarGroup className="min-h-0 flex-1">
          <div className="flex shrink-0 items-center pr-2">
            <SidebarGroupLabel>Files</SidebarGroupLabel>

            <div className="mb-0.5 ml-auto flex items-center gap-1">
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={() => startNew('new-file', null)}
                title="New file"
                aria-label="New file"
              >
                <FilePlus2 className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={() => startNew('new-folder', null)}
                title="New folder"
                aria-label="New folder"
              >
                <FolderPlus className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={() => settle()}
                title="Re-read the context directory"
                aria-label="Refresh files"
              >
                <RefreshCw className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                className="size-6"
                onClick={() => setExpanded([])}
                disabled={!expanded.length}
                title="Collapse every folder"
                aria-label="Collapse every folder"
              >
                <ChevronsDownUp className="size-3.5" />
              </Button>
            </div>
          </div>

          {(loadError || actionError) && (
            <div className="text-destructive mx-2 mb-1 flex shrink-0 items-start gap-1 rounded-md border px-2 py-1.5 text-xs">
              <span className="min-w-0 flex-1 break-words">{actionError || loadError}</span>
              {actionError && (
                <button
                  type="button"
                  className="hover:text-foreground mt-px shrink-0 cursor-pointer"
                  onClick={() => setActionError('')}
                  aria-label="Dismiss"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          )}

          {/* The space under the last row is the context directory itself:
              a right click there offers what can be done at its top */}
          <SidebarGroupContent
            className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
            onContextMenu={(event) => showMenu(event, null)}
          >
            <ExplorerContext.Provider value={explorer}>
              <div role="tree" aria-label="Files of the context directory" className="flex flex-col gap-px pb-2">
                <Entries parent="" />
              </div>
            </ExplorerContext.Provider>

            {empty && (
              <div className="text-muted-foreground px-2 py-1.5 text-xs">
                This folder is empty. Create a file with the + button, or right click here.
              </div>
            )}
          </SidebarGroupContent>
        </SidebarGroup>
      </div>

      {/* ------------------------------ Menu ------------------------------ */}
      {/* Not modal: a right click on another row moves the menu there, as a
          context menu does, rather than only closing this one */}
      <DropdownMenu
        modal={false}
        open={menu.open}
        onOpenChange={(next) => !next && setMenu((current) => ({ ...current, open: false }))}
      >
        {/* A 1px anchor parked under the pointer: Radix positions the menu
            against its trigger, and this is the trigger. It lets every click
            through: it sits on the very pixel that was right-clicked, and a
            second right click there, without moving, is for the row. */}
        <DropdownMenuTrigger asChild>
          <span
            aria-hidden="true"
            style={{ position: 'fixed', left: menu.x, top: menu.y, width: 1, height: 1, pointerEvents: 'none' }}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          side="bottom"
          sideOffset={2}
          className="min-w-48"
          // The focus goes to whatever the item opened -- the name being
          // typed, the dialog -- not back to the anchor
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <DropdownMenuItem onClick={() => startNew('new-file', target)}>
            <FilePlus2 /> New file…
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => startNew('new-folder', target)}>
            <FolderPlus /> New folder…
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          {target ? (
            <>
              <DropdownMenuItem onClick={() => duplicate(target)}>
                <Copy /> Duplicate
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => copy(contextRoot ? absolutePathOf(contextRoot, target.path) : target.path)}>
                <Clipboard /> Copy path
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => copy(target.path)}>
                <Clipboard /> Copy relative path
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => startRename(target)}>
                <Pencil /> Rename…
                <DropdownMenuShortcut>F2</DropdownMenuShortcut>
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onClick={() => askDelete(target)}>
                <Trash2 /> Delete
              </DropdownMenuItem>
            </>
          ) : (
            <>
              <DropdownMenuItem onClick={() => copy(contextRoot)} disabled={!contextRoot}>
                <Clipboard /> Copy path
              </DropdownMenuItem>
              <DropdownMenuItem onClick={() => settle()}>
                <RefreshCw /> Refresh
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {/* ------------------------- Delete confirmation ------------------------- */}
      <Dialog open={deletion.open} onOpenChange={(next) => !next && !deleteBusy && closeDelete()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {deletion.entry?.type === 'folder' ? 'folder' : 'file'}</DialogTitle>
            <DialogDescription>
              “{deletion.entry?.path}” will be permanently deleted
              {deletion.entry?.type === 'folder' ? ', including everything inside it' : ''}. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          {deleteError && <p className="text-destructive text-sm">{deleteError}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={closeDelete} disabled={deleteBusy}>Cancel</Button>
            <Button variant="destructive" onClick={confirmDelete} disabled={deleteBusy}>
              {deleteBusy && <Loader2 className="animate-spin" />}
              Delete
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default FilesPanel;
