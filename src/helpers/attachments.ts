/**
 * What a step leaves behind to be looked at: screenshots and recordings.
 *
 * A step's request, response and tests are data, and travel inside the step
 * itself. A picture is a file, so it lives in the folder of the run and the
 * step carries a list that says where:
 *
 *   test-runs/<run>/
 *     attachments/
 *       01-<flow>/
 *         02-<step>/
 *           01-order-confirmed.png
 *           02-video.webm
 *
 * The files are written straight to that place while the flow is running --
 * there is nothing to move when it ends -- and every one is announced the
 * moment it exists, through the update the step already sends. That is what
 * lets the report show a screenshot while the browser is still on the next
 * page.
 *
 * ## The collector
 *
 * The runner makes one collector per step and puts it on the context of the
 * method, as `ctx.attachments`. A helper asks it where to write (`file`), and
 * says when the file is there (`add`). Two things are the collector's own to
 * decide:
 *
 *   - **What is kept.** `screenshot: on-failure` and its siblings mean a file
 *     is only worth keeping when the step fails, and a step can fail after
 *     its method returned: the browser did its part, and the `test` of the
 *     step did not hold. Only the runner knows, so a file added with
 *     `when: 'on-failure'` is held back until the runner says how the step
 *     ended (`settle`).
 *   - **What a retry means.** A step that is tried again reports its last
 *     attempt, as it does for its request and its response: `reset` takes
 *     the files of the attempt before with it. Names never repeat within a
 *     step, so a picture that was replaced never has the address of the one
 *     it replaced.
 *
 * Capturing is never what fails a step. Everything here that touches the
 * disk is allowed to not work.
 */
import fs from 'fs';
import path from 'path';
import createDebug from 'debug';

const debug = createDebug('ronsel:helpers:attachments');

/** The folder of a run that holds them. */
export const DIRECTORY = 'attachments';

/**
 * What can be asked for, each with a mode: `screenshot`, `video` and `gif`
 * of the page, and `devtools` -- a video of the browser's DevTools while the
 * page was at work.
 */
export type CaptureKind = 'screenshot' | 'video' | 'gif' | 'devtools';

/** Never, always, or only for a step that ends up failing. */
export type CaptureMode = 'off' | 'on' | 'on-failure';

export const CAPTURE_KINDS: CaptureKind[] = ['screenshot', 'video', 'gif', 'devtools'];

/**
 * The variable of an application's env file that sets the default of each,
 * for the environment the file belongs to: recording in `ci.env` and not in
 * `local.env` is one line, and no flow has to change.
 */
export const ENV: Record<CaptureKind, string> = {
  screenshot: 'PLAYWRIGHT_SCREENSHOT',
  video: 'PLAYWRIGHT_VIDEO',
  gif: 'PLAYWRIGHT_GIF',
  devtools: 'PLAYWRIGHT_DEVTOOLS'
};

/**
 * The files a run may hold and the API may serve, by extension. A gif is an
 * image: it is shown where a screenshot would be, and moves on its own.
 */
export const TYPES: Record<string, { kind: 'image' | 'video'; contentType: string }> = {
  png: { kind: 'image', contentType: 'image/png' },
  jpg: { kind: 'image', contentType: 'image/jpeg' },
  jpeg: { kind: 'image', contentType: 'image/jpeg' },
  gif: { kind: 'image', contentType: 'image/gif' },
  webm: { kind: 'video', contentType: 'video/webm' }
};

/** One file of a step, as the step carries it and the copy of the run stores it. */
export interface Attachment {
  /** What the report calls it */
  name: string;
  /** Where it is, from the folder of the run, with forward slashes */
  path: string;
  kind: 'image' | 'video';
  contentType: string;
  /** In bytes */
  size: number;
}

/** Where the attachments of one flow of a run go. */
export interface AttachmentTarget {
  runId: string;
  /** The folder of the run, absolute */
  root: string;
  /** The flow's own folder inside it, with forward slashes */
  dir: string;
}

/** What `ctx.attachments` is. */
export interface Collector {
  /** False when the run has no folder to keep anything in */
  readonly enabled: boolean;
  /**
   * Where to write a file. Null when nothing can be kept, which is the
   * caller's cue to not capture at all.
   */
  file(options: { name?: string; ext: string }): string | null;
  /**
   * Say a file is there. It is announced at once, or held until the step's
   * verdict with `when: 'on-failure'`. A file from somewhere else is copied in.
   */
  add(options: { name?: string; file: string; when?: 'always' | 'on-failure' }): Attachment | null;
  /**
   * A file that is only made if it is going to be kept, and only once the
   * step is over -- for what is expensive to produce.
   */
  defer(options: {
    name?: string;
    ext: string;
    when?: 'always' | 'on-failure';
    produce: (file: string) => Promise<void> | void;
  }): boolean;
  /** A capture that did not work out: forget the file `file` handed out */
  discard(file: string): void;
  /** How the step ended. Publishes what was held or drops it; never announces. */
  settle(failed: boolean): Promise<void>;
  /** A new attempt: the files of the one before go */
  reset(): void;
}

/**
 * A name a folder or a file can carry on every system: lower case, and only
 * what `resolveRunDir` accepts minus the dot -- so nothing here can be a
 * hidden file, a parent folder or a second extension.
 *
 * @param {*} value
 * @param {string} fallback - What to call it when nothing is left of the name
 * @param {number} [max] - Names end up in paths, and paths have limits
 */
export const slug = (value: unknown, fallback: string, max = 48): string => {
  const cleaned = String(value === undefined || value === null ? '' : value)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, max)
    .replace(/[-_]+$/g, '');

  return cleaned || fallback;
};

const pad = (value: number) => String(value).padStart(2, '0');

const MODES: Record<string, CaptureMode> = {
  on: 'on',
  true: 'on',
  off: 'off',
  false: 'off',
  'on-failure': 'on-failure',
  // What Playwright Test calls the same thing, one word per kind. Somebody
  // who knows it from there is right to expect it to work here
  'only-on-failure': 'on-failure',
  'retain-on-failure': 'on-failure'
};

/**
 * The mode a capture runs in, from the most specific place that says so to
 * the least. The first candidate that says anything wins, `false` included:
 * a step can switch off what its flow switched on.
 *
 * A value that is not a mode is an error rather than "off". Whoever wrote
 * `video: onfailure` wanted a video, and would otherwise find out there is
 * none on the day they need it.
 *
 * @param {CaptureKind} kind
 * @param {Array<*>} candidates - Most specific first
 * @returns {CaptureMode}
 */
export const resolveMode = (kind: CaptureKind, candidates: unknown[]): CaptureMode => {
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) { continue; }
    if (typeof candidate === 'string' && !candidate.trim()) { continue; }

    const mode = (typeof candidate === 'boolean' || typeof candidate === 'string')
      ? MODES[String(candidate).trim().toLowerCase()]
      : undefined;

    if (!mode) {
      throw new Error([
        `Unknown ${kind} mode ${JSON.stringify(candidate)}: use off, on or on-failure.`,
        `It is read from "${kind}" on the step, then from "${kind}" in the flow's frontmatter,`,
        `then from ${ENV[kind]} in the application's env file.`
      ].join(' '));
    }

    return mode;
  }

  return 'off';
};

/**
 * Whether any of these asks for a capture -- `on`, or `on-failure`.
 *
 * For what has to be decided before the step that wants it is reached. A
 * browser is given its DevTools when it is opened, and a session's browser
 * is opened by its first step: the runner asks this about every step of the
 * flow, so that the one opening the browser knows what a later one will want.
 *
 * It only looks ahead, so it never complains: a word that is not a mode is
 * for `resolveMode` to refuse, when the step that says it is run.
 *
 * @param {Array<*>} values - What each step says, or its flow for it
 * @returns {boolean}
 */
export const asked = (values: unknown[]): boolean => values.some(value => {
  const mode = (typeof value === 'boolean' || typeof value === 'string')
    ? MODES[String(value).trim().toLowerCase()]
    : undefined;

  return Boolean(mode) && mode !== 'off';
});

/**
 * The attachments of a step as they are safe to store and to read back:
 * the five fields, each of the type it should be, and a path that stays in
 * the attachments folder. The copy of a run is a document anybody can edit,
 * and its paths are later used to open files.
 *
 * @param {*} value - What a step carries, or what a stored result says
 * @returns {Attachment[]}
 */
export const entries = (value: unknown): Attachment[] => {
  if (!Array.isArray(value)) { return []; }

  return value
    .filter(item => item && typeof item === 'object')
    .map(item => {
      const segments = typeof item.path === 'string' ? item.path.split('/') : [];
      const type = TYPES[path.extname(String(item.path || '')).slice(1).toLowerCase()];

      if (!type || segments[0] !== DIRECTORY || segments.length < 2) { return null; }
      if (segments.some(segment => !segment || segment === '.' || segment === '..' || /[\\\0]/.test(segment))) {
        return null;
      }

      return {
        name: typeof item.name === 'string' && item.name ? item.name : segments[segments.length - 1],
        path: segments.join('/'),
        kind: type.kind,
        contentType: type.contentType,
        size: typeof item.size === 'number' && item.size >= 0 ? item.size : 0
      };
    })
    .filter(Boolean) as Attachment[];
};

/**
 * The file an attachment path names inside a run, or null when it names
 * nothing that may be served: a path that leaves the attachments folder, a
 * kind of file a run does not hold, a link pointing somewhere else.
 *
 * @param {string} root - The folder of the run, absolute
 * @param {string|string[]} relative - The path from it, whole or in segments
 */
export const locate = (root: string, relative: string | string[]) => {
  const segments = Array.isArray(relative)
    ? relative.map(String)
    : String(relative || '').replace(/\\/g, '/').split('/');

  if (segments.length < 2 || segments[0] !== DIRECTORY) { return null; }
  if (segments.some(segment => !segment || segment === '.' || segment === '..' || /[/\\\0]/.test(segment))) {
    return null;
  }

  const type = TYPES[path.extname(segments[segments.length - 1]).slice(1).toLowerCase()];
  if (!type) { return null; }

  const base = path.resolve(root, DIRECTORY);
  const absolute = path.resolve(root, ...segments);
  if (!absolute.startsWith(base + path.sep)) { return null; }

  try {
    if (!fs.statSync(absolute).isFile()) { return null; }

    // A link inside the folder is still a way out of it
    const real = fs.realpathSync(absolute);
    if (!real.startsWith(fs.realpathSync(base) + path.sep)) { return null; }
  }
  catch {
    return null;
  }

  return { absolute, relative: segments.join('/'), kind: type.kind, contentType: type.contentType };
};

/**
 * What git is told about the attachments of a run. A context is often a
 * repository, and not every one ignores `test-runs/`: the copies of a run are
 * documents somebody may well want to commit, and a video next to them is
 * not. The copies are let through, for the flows folder that happens to be
 * called `attachments`.
 */
const GITIGNORE = [
  '# Screenshots and recordings of this run: evidence, not sources',
  '*',
  '!*/',
  '!*.md',
  '!*.markdown',
  ''
].join('\n');

const remove = (file: string) => {
  try {
    fs.rmSync(file, { force: true });
  }
  catch (ex) {
    debug('Could not remove %s: %s', file, ex.message);
  }
};

/** The collector of a run that has nowhere to keep anything. */
const disabled = (): Collector => ({
  enabled: false,
  file: () => null,
  add: () => null,
  defer: () => false,
  discard: () => {},
  settle: async () => {},
  reset: () => {}
});

/**
 * The collector of one step.
 *
 * @param {Object} options
 * @param {Object} options.flow - The flow being run; its step is what gets the list
 * @param {string} options.stepId
 * @param {number} options.stepIndex - The step's position in the flow
 * @param {AttachmentTarget} [options.target] - Where the flow's attachments
 *                                              go. Without one nothing is kept
 * @returns {Collector}
 */
export const collector = ({ flow, stepId, stepIndex, target }: {
  flow: any;
  stepId: string;
  stepIndex: number;
  target?: AttachmentTarget | null;
}): Collector => {
  if (!target || !target.root || !target.dir) { return disabled(); }

  const relativeDir = [target.dir, `${pad(stepIndex + 1)}-${slug(stepId, 'step')}`].join('/');
  const absoluteDir = path.resolve(target.root, ...relativeDir.split('/'));

  /** Every file handed out, and what to call it */
  const handed = new Map<string, string>();

  let published: Attachment[] = [];
  let held: Array<{
    name: string;
    file: string;
    when: 'always' | 'on-failure';
    produce?: (file: string) => Promise<void> | void;
  }> = [];

  // Counts up for as long as the step lives, attempts included: a file of
  // the second attempt must not have the address of one of the first, or
  // whoever is looking at the first keeps looking at it
  let sequence = 0;
  let settled = false;

  const step = () => (flow && Array.isArray(flow.steps) ? flow.steps[stepIndex] : null);

  /** Put the list on the step, where the update and the copy of the run read it */
  const assign = () => {
    const current = step();
    if (!current) { return; }

    if (published.length) { current.attachments = [...published]; }
    else { delete current.attachments; }
  };

  const announce = () => {
    try {
      flow.reporter.stepUpdate(stepId);
    }
    catch (ex) {
      debug('Could not announce the attachments of %s: %s', stepId, ex.message);
    }
  };

  /** Say it on the terminal, where the path is all there is to show */
  const report = (entry: Attachment) => {
    try {
      if (flow.reporter && typeof flow.reporter.attachment === 'function') { flow.reporter.attachment(entry); }
    }
    catch (ex) {
      debug('Could not report %s: %s', entry.path, ex.message);
    }
  };

  const prepare = () => {
    fs.mkdirSync(absoluteDir, { recursive: true });

    try {
      fs.writeFileSync(path.join(target.root, DIRECTORY, '.gitignore'), GITIGNORE, { flag: 'wx' });
    }
    catch (ex) {
      // Already there, from an earlier step of the run
      if (ex.code !== 'EEXIST') { debug('Could not write the .gitignore: %s', ex.message); }
    }
  };

  const describe = (name: string, file: string): Attachment | null => {
    const type = TYPES[path.extname(file).slice(1).toLowerCase()];
    if (!type) { return null; }

    let size;
    try {
      size = fs.statSync(file).size;
    }
    catch (ex) {
      debug('Nothing was written to %s: %s', file, ex.message);
      return null;
    }

    return {
      name,
      path: [relativeDir, path.basename(file)].join('/'),
      kind: type.kind,
      contentType: type.contentType,
      size
    };
  };

  const file: Collector['file'] = ({ name, ext }) => {
    if (settled) { return null; }

    const extension = String(ext || '').replace(/^\./, '').toLowerCase();
    if (!TYPES[extension]) {
      throw new Error(`A run does not keep .${extension} files: use ${Object.keys(TYPES).join(', ')}`);
    }

    try {
      prepare();
    }
    catch (ex) {
      debug('Could not create %s: %s', absoluteDir, ex.message);
      return null;
    }

    sequence += 1;

    const label = String(name || '').trim() || extension;
    const absolute = path.join(absoluteDir, `${pad(sequence)}-${slug(label, extension)}.${extension}`);

    handed.set(absolute, label);

    return absolute;
  };

  const discard: Collector['discard'] = (unwanted) => {
    if (!handed.has(unwanted)) { return; }

    handed.delete(unwanted);
    remove(unwanted);
  };

  const add: Collector['add'] = ({ name, file: source, when = 'always' }) => {
    let kept = source;

    // A file from somewhere else is taken in, so the run holds all of its own
    if (!handed.has(source)) {
      const reserved = file({ name: name || path.basename(source, path.extname(source)), ext: path.extname(source) });
      if (!reserved) { return null; }

      try {
        fs.copyFileSync(source, reserved);
      }
      catch (ex) {
        debug('Could not take %s in: %s', source, ex.message);
        discard(reserved);
        return null;
      }

      kept = reserved;
    }

    // The step already ended: there is no update left to carry it
    if (settled) {
      discard(kept);
      return null;
    }

    const label = String(name || '').trim() || handed.get(kept) || path.basename(kept);
    const entry = describe(label, kept);

    if (!entry) {
      discard(kept);
      return null;
    }

    if (when === 'on-failure') {
      held.push({ name: label, file: kept, when });
      return entry;
    }

    published.push(entry);
    assign();
    report(entry);
    announce();

    return entry;
  };

  const defer: Collector['defer'] = ({ name, ext, when = 'always', produce }) => {
    const reserved = file({ name, ext });
    if (!reserved) { return false; }

    held.push({ name: handed.get(reserved) as string, file: reserved, when, produce });

    return true;
  };

  const settle: Collector['settle'] = async (failed) => {
    // From here on nothing is taken: the update the runner sends next is the
    // step's last, and it has to say everything
    settled = true;

    const pending = held;
    held = [];

    for (const item of pending) {
      if (item.when === 'on-failure' && !failed) {
        discard(item.file);
        continue;
      }

      if (item.produce) {
        try {
          await item.produce(item.file);
        }
        catch (ex) {
          console.warn(`Could not produce the attachment "${item.name}": ${ex.message}`);
          discard(item.file);
          continue;
        }
      }

      const entry = describe(item.name, item.file);

      if (entry) {
        published.push(entry);
        report(entry);
      }
      else {
        discard(item.file);
      }
    }

    assign();
  };

  const reset: Collector['reset'] = () => {
    const announced = published.length > 0;

    [...handed.keys()].forEach(remove);
    handed.clear();

    published = [];
    held = [];
    settled = false;

    assign();

    // Only a list that was showing something has anything to take back
    if (announced) { announce(); }
  };

  return { enabled: true, file, add, defer, discard, settle, reset };
};
