/**
 * The context directory as a folder of files: where a file opens, and how the
 * tabs of the workspace follow a file that the explorer renamed or deleted.
 *
 * The explorer knows every file by its path relative to the context
 * directory, with forward slashes. The rest of the app does not: a flow's tab
 * carries the flow's absolute path, a folder's table its path inside `flows/`,
 * an application's page its folder name. Everything here that takes a route
 * translates between the two, so that the explorer can act on a path and have
 * every tab showing it agree.
 */

import { gitDiffUrl } from '@/lib/git';
import { folderUrl } from '@/lib/flows';
import { parseRoute } from '@/workspace/routes';

/**
 * Where a file of the context opens in the code editor: a tab of its own.
 * @param {string} contextPath - Relative to the context directory
 * @returns {string}
 */
export const fileUrl = (contextPath: string) => `/files/view?path=${encodeURIComponent(contextPath)}`;

export const joinPath = (parent: string, name: string) => (parent ? `${parent}/${name}` : name);

export const parentOf = (filePath: string) =>
  (filePath.includes('/') ? filePath.slice(0, filePath.lastIndexOf('/')) : '');

export const baseNameOf = (filePath: string) => filePath.split('/').pop() || '';

/** Every folder above a path, outermost first: 'a/b/c.md' -> ['a', 'a/b']. */
export const ancestorsOf = (filePath: string) => {
  const segments = filePath.split('/').slice(0, -1);
  return segments.map((_, index) => segments.slice(0, index + 1).join('/'));
};

/** Whether `filePath` is `target`, or something inside it. */
export const isAtOrUnder = (filePath: string, target: string) =>
  filePath === target || filePath.startsWith(`${target}/`);

/** A Markdown file under flows/: the files the notebook can open. */
export const isFlowFile = (contextPath: string) => /^flows\/.+\.(md|markdown)$/i.test(contextPath);

const forwardSlashes = (value: string) => value.replaceAll('\\', '/');

/**
 * A file of the context as an absolute path, written the way the context's
 * own path is -- which is how the backend names a flow.
 * @param {string} contextRoot - Absolute path of the context directory
 * @param {string} contextPath - Relative to it
 * @returns {string}
 */
export const absolutePathOf = (contextRoot: string, contextPath: string) => {
  const separator = contextRoot.includes('\\') && !contextRoot.includes('/') ? '\\' : '/';
  const root = contextRoot.replace(/[\\/]+$/, '');
  return contextPath ? `${root}${separator}${contextPath.split('/').join(separator)}` : root;
};

/**
 * An absolute path as a path of the context, or null when it is not in it.
 * @param {string} contextRoot
 * @param {string} absolutePath
 * @returns {string|null}
 */
export const contextPathOf = (contextRoot: string, absolutePath: string) => {
  const root = forwardSlashes(contextRoot).replace(/\/+$/, '');
  const target = forwardSlashes(absolutePath);
  return root && target.startsWith(`${root}/`) ? target.slice(root.length + 1) : null;
};

/**
 * What a tab's route shows, as a path of the context: a file in the editor,
 * a file's diff, a flow, a folder of flows as a table, an application.
 * Null for the tabs that show no particular file -- home, settings, a run.
 *
 * @param {string} route - pathname + search
 * @param {string} contextRoot - Absolute path of the context directory
 * @returns {{kind: string, path: string}|null}
 */
export const routeTarget = (route: string | null | undefined, contextRoot: string) => {
  const { pathname, searchParams } = parseRoute(route);
  const param = searchParams.get('path') || '';

  if (pathname === '/files/view') { return param ? { kind: 'file', path: param } : null; }

  if (pathname === '/git/diff') { return param ? { kind: 'diff', path: param } : null; }

  if (pathname === '/flows/view') {
    const contextPath = contextPathOf(contextRoot || '', param);
    return contextPath ? { kind: 'flow', path: contextPath } : null;
  }

  if (pathname === '/flows/folder') {
    // No path is the flows directory itself
    return { kind: 'flow-folder', path: param ? `flows/${param}` : 'flows' };
  }

  const application = pathname.match(/^\/applications\/([^/]+)$/);
  if (application) {
    return { kind: 'application', path: `applications/${decodeURIComponent(application[1])}` };
  }

  return null;
};

/**
 * The file a route has on screen, for the explorer to mark its row. A folder's
 * table and an application's page are not a file, and mark nothing.
 * @param {string} route
 * @param {string} contextRoot
 * @returns {string|null}
 */
export const fileOfRoute = (route: string | null | undefined, contextRoot: string) => {
  const target = routeTarget(route, contextRoot);
  return target && ['file', 'diff', 'flow'].includes(target.kind) ? target.path : null;
};

/**
 * Where a tab should point once `from` has been renamed to `to`, or null to
 * leave it alone -- because it shows something else, or because what it
 * shows has no route where it went (a folder of flows moved out of flows/).
 *
 * @param {string} route - What the tab shows now
 * @param {string} from - The renamed path, relative to the context
 * @param {string} to - Its new path
 * @param {string} contextRoot
 * @returns {string|null}
 */
export const routeAfterRename = (route: string, from: string, to: string, contextRoot: string) => {
  const target = routeTarget(route, contextRoot);
  if (!target || !isAtOrUnder(target.path, from)) { return null; }

  const moved = `${to}${target.path.slice(from.length)}`;

  if (target.kind === 'file') { return fileUrl(moved); }

  if (target.kind === 'diff') { return gitDiffUrl(moved); }

  if (target.kind === 'flow') {
    // A flow renamed out of flows/, or out of its extension, is a file like
    // any other: the notebook cannot open it any more, the editor can
    return isFlowFile(moved)
      ? `/flows/view?path=${encodeURIComponent(absolutePathOf(contextRoot, moved))}`
      : fileUrl(moved);
  }

  if (target.kind === 'flow-folder') {
    return isAtOrUnder(moved, 'flows') ? folderUrl(moved.slice('flows/'.length)) : null;
  }

  if (target.kind === 'application') {
    const slug = moved.match(/^applications\/([^/]+)$/);
    return slug ? `/applications/${encodeURIComponent(slug[1])}` : null;
  }

  return null;
};

/**
 * Whether a tab shows `target` or something inside it: the tabs to close
 * when the explorer deletes it.
 * @param {string} route
 * @param {string} target - The deleted path, relative to the context
 * @param {string} contextRoot
 * @returns {boolean}
 */
export const routeIsUnder = (route: string, target: string, contextRoot: string) => {
  const shown = routeTarget(route, contextRoot);
  return Boolean(shown && isAtOrUnder(shown.path, target));
};

/**
 * Put a text on the clipboard. The asynchronous clipboard only exists on a
 * secure origin -- localhost is one, a server exposed with --host over plain
 * http is not -- so there the selection of a throwaway textarea is copied
 * instead.
 * @param {string} text
 * @returns {Promise<boolean>} false when the browser allowed neither
 */
export const copyText = async (text: string) => {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    } finally {
      area.remove();
    }
  }
};

/*
 * Two pages can hold the same file: a flow is a document in the notebook and
 * a text file in the editor, and both write as you type. Whoever writes says
 * so here, so the other one -- if it is open and has nothing unsaved of its
 * own -- reads the file again instead of later overwriting it with what it
 * had on screen.
 */

const FILE_WRITTEN = 'ronsel:file-written';

/**
 * Say that a file of the context was just written.
 * @param {string} contextPath - Relative to the context directory
 * @param {string} writer - Who wrote it, so they can ignore their own echo
 */
export const announceFileWritten = (contextPath: string, writer: string) => {
  window.dispatchEvent(new CustomEvent(FILE_WRITTEN, { detail: { path: contextPath, writer } }));
};

/**
 * Hear about files written by anyone but `writer`.
 * @param {string} writer - The listener's own name, as it announces itself
 * @param {(contextPath: string) => void} handler
 * @returns {() => void} Stop listening
 */
export const onFileWritten = (writer: string, handler: (contextPath: string) => void) => {
  const listener = (event: Event) => {
    const detail = (event as CustomEvent).detail;
    if (detail?.path && detail.writer !== writer) { handler(detail.path); }
  };
  window.addEventListener(FILE_WRITTEN, listener);
  return () => window.removeEventListener(FILE_WRITTEN, listener);
};
