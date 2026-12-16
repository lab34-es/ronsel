import fs from 'fs';
import path from 'path';

import * as paths from './paths';
import * as git from './git';

/**
 * The context directory as a file explorer sees it.
 *
 * The rest of the app knows the context by what it means -- flows,
 * applications, test runs -- and each of those has its own helper with its
 * own rules. This one knows it only as a folder: every directory and every
 * file in it, whatever it is for, to be listed, opened, created, renamed,
 * duplicated and deleted the way an editor's explorer does.
 *
 * Two rules hold for every path that comes in from a request: it never leaves
 * the context directory, and it never reaches into `.git`. Everything else in
 * the folder is the user's own, and is theirs to change.
 */

/** One row of the explorer. */
export interface ContextEntry {
  name: string;
  /** Relative to the context directory, always with forward slashes */
  path: string;
  /** For a symbolic link, what it points to; a broken one is a file */
  type: 'folder' | 'file';
  /** Kept out of the repository by .gitignore. Always false outside one */
  ignored: boolean;
  /** A symbolic link */
  link: boolean;
}

/** A file's content, or the reason there is none to show. */
export interface ContextFile {
  path: string;
  /** Bytes on disk */
  size: number;
  /** '' for a file that is binary or too large */
  content: string;
  binary: boolean;
  tooLarge: boolean;
}

// The repository's own database is not a folder of the context: it is never
// listed, and no path may go through it.
const FORBIDDEN_SEGMENT = '.git';

// What an operating system leaves behind in every folder it has shown
const NOISE = ['.ds_store', 'thumbs.db'];

// Past this an editor in a browser tab stops being one
const MAX_EDITABLE_BYTES = 5 * 1024 * 1024;

// Git's own test for "is this binary": a NUL byte in the first 8000 bytes
const BINARY_SNIFF = 8000;

/** A path as requests carry it: forward slashes, whatever the platform. */
const toPosix = (value: string) => (path.sep === '\\' ? value.split('\\').join('/') : value);

const taken = () => {
  const error: NodeJS.ErrnoException = new Error('A file or folder with that name already exists');
  error.code = 'EEXISTS';
  return error;
};

/** lstat, so a broken symbolic link still counts as being there. */
const lstatOf = (absolute: string) => fs.promises.lstat(absolute).catch(() => null);

/**
 * Resolve a path of a request inside the context directory.
 *
 * @param {unknown} relativePath - Relative to the context directory
 * @param {Object} [options]
 * @param {boolean} [options.root] - Accept the context directory itself ('')
 * @returns {Promise<{base: string, absolute: string, relative: string}>}
 */
const resolve = async (relativePath: unknown, options: { root?: boolean } = {}) => {
  const base = path.resolve(await paths.contextRoot());
  // "/flows/a.md" means the same as "flows/a.md": there is nothing above the
  // context for a leading slash to mean
  const wanted = toPosix(String(relativePath ?? '')).trim().replace(/^\/+/, '');
  const absolute = path.resolve(base, wanted || '.');
  const relative = path.relative(base, absolute);

  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error(`"${wanted}" is outside of the context directory`);
  }

  if (!relative && !options.root) {
    throw new Error('A path is required');
  }

  const segments = relative ? relative.split(path.sep) : [];
  if (segments.some(segment => segment.toLowerCase() === FORBIDDEN_SEGMENT)) {
    throw new Error(`"${wanted}" belongs to git, not to the context`);
  }

  return { base, absolute, relative: segments.join('/') };
};

/** Folders first, then files; each group the way a person would sort names. */
const byName = (a: ContextEntry, b: ContextEntry) => {
  if (a.type !== b.type) { return a.type === 'folder' ? -1 : 1; }
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' });
};

/**
 * What is directly inside each of the directories asked about.
 *
 * The explorer is lazy -- it asks for the root, and for a folder when it is
 * opened -- so a `node_modules` or years of test runs cost nothing until
 * someone looks inside. It asks for every open folder at once when it
 * refreshes, which is why this takes a list: one request, and one git process
 * to say which entries are ignored, however many folders are open.
 *
 * A directory that is not there (any more) is simply missing from the answer:
 * a folder deleted while it was open in the explorer is not an error.
 *
 * @param {unknown} directories - Paths relative to the context directory;
 *   '' (or nothing) is the context directory itself
 * @returns {Promise<Record<string, ContextEntry[]>>} directory -> its entries
 */
export const list = async (directories?: unknown): Promise<Record<string, ContextEntry[]>> => {
  const asked = Array.isArray(directories) ? directories : [directories];
  const listed: Record<string, ContextEntry[]> = {};
  let base = '';

  for (const directory of asked.length ? asked : ['']) {
    const target = await resolve(directory, { root: true });
    base = target.base;

    if (listed[target.relative]) { continue; }

    let dirents: fs.Dirent[];
    try {
      dirents = await fs.promises.readdir(target.absolute, { withFileTypes: true });
    }
    catch {
      continue;
    }

    const entries: ContextEntry[] = [];

    for (const dirent of dirents) {
      const lower = dirent.name.toLowerCase();
      if (lower === FORBIDDEN_SEGMENT || NOISE.includes(lower)) { continue; }

      const link = dirent.isSymbolicLink();
      let folder = dirent.isDirectory();

      if (link) {
        // What the link points to decides how it is drawn; one pointing
        // nowhere is still a row, so it can be seen and deleted
        const stat = await fs.promises.stat(path.join(target.absolute, dirent.name)).catch(() => null);
        folder = Boolean(stat && stat.isDirectory());
      }

      entries.push({
        name: dirent.name,
        path: target.relative ? `${target.relative}/${dirent.name}` : dirent.name,
        type: folder ? 'folder' : 'file',
        ignored: false,
        link
      });
    }

    listed[target.relative] = entries.sort(byName);
  }

  const all = Object.values(listed).flat();
  const ignored = await git.ignored(base, all.map(entry => entry.path));
  for (const entry of all) {
    entry.ignored = ignored.has(entry.path);
  }

  return listed;
};

/**
 * One file, for the editor.
 *
 * A binary file, and one too large to edit in a browser, come back without
 * their content and with the flag that says why.
 *
 * @param {unknown} relativePath
 * @returns {Promise<ContextFile>}
 */
export const read = async (relativePath: unknown): Promise<ContextFile> => {
  const { absolute, relative } = await resolve(relativePath);

  const stat = await fs.promises.stat(absolute).catch(() => null);
  if (!stat) {
    throw new Error(`File not found: ${relative}`);
  }
  if (!stat.isFile()) {
    throw new Error(`"${relative}" is not a file`);
  }

  const file: ContextFile = { path: relative, size: stat.size, content: '', binary: false, tooLarge: false };

  if (stat.size > MAX_EDITABLE_BYTES) {
    return { ...file, tooLarge: true };
  }

  const buffer = await fs.promises.readFile(absolute);
  if (buffer.subarray(0, BINARY_SNIFF).includes(0)) {
    return { ...file, binary: true };
  }

  return { ...file, content: buffer.toString('utf8') };
};

/**
 * Write a file, creating it -- and any folder on the way to it -- when it is
 * not there. This is the editor saving: replacing what is on disk is the
 * point.
 *
 * @param {unknown} relativePath
 * @param {unknown} content
 * @returns {Promise<{path: string}>}
 */
export const write = async (relativePath: unknown, content: unknown) => {
  const { absolute, relative } = await resolve(relativePath);

  const stat = await fs.promises.stat(absolute).catch(() => null);
  if (stat && !stat.isFile()) {
    throw new Error(`"${relative}" is not a file`);
  }

  await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
  await fs.promises.writeFile(absolute, String(content ?? ''), 'utf8');

  return { path: relative };
};

/**
 * Create a file or a folder. Fails when the path is taken, so the explorer
 * never silently replaces something.
 *
 * @param {unknown} relativePath
 * @param {Object} [options] - { type: 'file' | 'folder', content }
 * @returns {Promise<{path: string, type: 'file' | 'folder'}>}
 */
export const create = async (
  relativePath: unknown,
  options: { type?: unknown, content?: unknown } = {}
) => {
  const { absolute, relative } = await resolve(relativePath);
  const type: 'file' | 'folder' = options.type === 'folder' ? 'folder' : 'file';

  if (await lstatOf(absolute)) {
    throw taken();
  }

  if (type === 'folder') {
    await fs.promises.mkdir(absolute, { recursive: true });
  }
  else {
    await fs.promises.mkdir(path.dirname(absolute), { recursive: true });
    // 'wx' fails rather than replace a file that appeared since the check
    await fs.promises.writeFile(absolute, String(options.content ?? ''), { encoding: 'utf8', flag: 'wx' });
  }

  return { path: relative, type };
};

/**
 * Rename a file or a folder -- or move it, when the new path names another
 * folder.
 *
 * @param {unknown} fromPath
 * @param {unknown} toPath
 * @returns {Promise<{path: string, previousPath: string}>}
 */
export const rename = async (fromPath: unknown, toPath: unknown) => {
  const from = await resolve(fromPath);
  const to = await resolve(toPath);

  if (!(await lstatOf(from.absolute))) {
    throw new Error(`File not found: ${from.relative}`);
  }

  if (from.absolute === to.absolute) {
    return { path: to.relative, previousPath: from.relative };
  }

  // Renaming only the casing (readme.md -> README.md) finds itself at the
  // destination on a case-insensitive file system: only another file is a clash
  if (await lstatOf(to.absolute) && from.absolute.toLowerCase() !== to.absolute.toLowerCase()) {
    throw taken();
  }

  if (to.absolute.startsWith(from.absolute + path.sep)) {
    throw new Error('Cannot move a folder inside itself');
  }

  await fs.promises.mkdir(path.dirname(to.absolute), { recursive: true });
  await fs.promises.rename(from.absolute, to.absolute);

  return { path: to.relative, previousPath: from.relative };
};

/**
 * The name a copy gets, the way editors name them: "a.md" becomes
 * "a copy.md", and a copy of that "a copy 2.md". A folder has no extension to
 * keep at the end, and neither has a dotfile.
 *
 * @param {string} name - The name being copied
 * @param {boolean} isFolder
 * @returns {string}
 */
export const copyName = (name: string, isFolder: boolean): string => {
  const extension = isFolder ? '' : path.extname(name);
  const stem = extension ? name.slice(0, -extension.length) : name;

  const numbered = stem.match(/^(.+ copy)(?: (\d+))?$/);
  if (numbered) {
    return `${numbered[1]} ${(Number(numbered[2]) || 1) + 1}${extension}`;
  }

  return `${stem} copy${extension}`;
};

/**
 * Copy a file or a folder next to itself, under the first copy name that is
 * free.
 *
 * @param {unknown} relativePath
 * @returns {Promise<{path: string, previousPath: string, type: 'file' | 'folder'}>}
 */
export const duplicate = async (relativePath: unknown) => {
  const { base, absolute, relative } = await resolve(relativePath);

  const stat = await lstatOf(absolute);
  if (!stat) {
    throw new Error(`File not found: ${relative}`);
  }

  const isFolder = stat.isDirectory();
  const directory = path.dirname(absolute);

  let name = path.basename(absolute);
  let target: string;
  do {
    name = copyName(name, isFolder);
    target = path.join(directory, name);
  } while (await lstatOf(target));

  await fs.promises.cp(absolute, target, {
    recursive: true,
    force: false,
    errorOnExist: true,
    // A link is copied as the link it is, not as an absolute path to where
    // it happened to point from here
    verbatimSymlinks: true
  });

  return {
    path: toPosix(path.relative(base, target)),
    previousPath: relative,
    type: isFolder ? 'folder' as const : 'file' as const
  };
};

/**
 * Delete a file, or a folder with everything in it. There is no bin to bring
 * it back from: the explorer asks before it calls this.
 *
 * @param {unknown} relativePath
 * @returns {Promise<{path: string}>}
 */
export const remove = async (relativePath: unknown) => {
  const { absolute, relative } = await resolve(relativePath);

  if (!(await lstatOf(absolute))) {
    throw new Error(`File not found: ${relative}`);
  }

  await fs.promises.rm(absolute, { recursive: true, force: true });

  return { path: relative };
};
