/**
 * The browser's DevTools, on video.
 *
 * A video of a browser step shows the page, and only the page: playwright
 * films the surface the page is drawn on, and DevTools is drawn on another.
 * No option of the recording puts the two together, so the DevTools of a step
 * are filmed on their own and kept next to its video -- what the page asked
 * the network for, what it logged, while the script was at work.
 *
 * Three things stand between a flow and that video, and each is its own part
 * of this file:
 *
 *   - **Having DevTools at all.** Chromium opens them for every tab when it is
 *     launched with one argument. A headless playwright runs "chromium
 *     headless shell", which has none, so a headless launch is moved to the
 *     full Chromium (`launchOptions`).
 *   - **Reaching them.** DevTools is a page of its own, and playwright leaves
 *     it out of the pages it hands over. The browser's own protocol does not:
 *     it lists it as a target, and a target can be talked to (`open`).
 *   - **Filming them.** The browser hands over what DevTools draws as JPEGs,
 *     and the ffmpeg playwright downloads turns them into a `.webm`, fed the
 *     very way playwright feeds it (`encoder`, `record`).
 *
 * Only Chromium has any of this. And none of it is ever what fails a step:
 * `open` answers null where there are no DevTools to be had, and a recording
 * that did not work out says so and leaves the step alone.
 */
import fs from 'fs';
import path from 'path';
import childProcess from 'child_process';
import createDebug from 'debug';

import * as browsers from './browsers';

const debug = createDebug('ronsel:helpers:devtools');

/**
 * The panels DevTools can be filmed on: the word on the tab, and what
 * DevTools itself calls the panel behind it. A name it does not know it
 * ignores without a word, so the words are checked here.
 */
export const PANELS: Record<string, string> = {
  elements: 'elements',
  console: 'console',
  sources: 'sources',
  network: 'network',
  performance: 'timeline',
  memory: 'heap-profiler',
  application: 'resources'
};

/** The one that moves while a script runs, and that a failing step is usually about. */
export const DEFAULT_PANEL = 'network';

/** The variable of an application's env file that names the panel. */
export const PANEL_ENV = 'PLAYWRIGHT_DEVTOOLS_PANEL';

/**
 * The panel a step films, from the most specific place that says so to the
 * least -- the order `attachments.resolveMode` reads a mode in.
 *
 * A name that is no panel is an error rather than the default, for the reason
 * a mode that is no mode is: whoever wrote `devtoolsPanel: netwrok` wanted
 * the network, and would otherwise be handed something else in silence.
 *
 * @param {Array<*>} candidates - Most specific first
 * @returns {string} A key of `PANELS`
 */
export const resolvePanel = (candidates: unknown[]): string => {
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null) { continue; }
    if (typeof candidate === 'string' && !candidate.trim()) { continue; }

    const name = typeof candidate === 'string' ? candidate.trim().toLowerCase() : '';

    if (!Object.prototype.hasOwnProperty.call(PANELS, name)) {
      throw new Error([
        `Unknown DevTools panel ${JSON.stringify(candidate)}:`,
        `use ${browsers.list(Object.keys(PANELS)).replace(' and ', ' or ')}.`,
        'It is read from "devtoolsPanel" on the step, then from "devtoolsPanel" in the flow\'s frontmatter,',
        `then from ${PANEL_ENV} in the application's env file.`
      ].join(' '));
    }

    return name;
  }

  return DEFAULT_PANEL;
};

/** What makes Chromium open DevTools for every tab it opens. */
export const LAUNCH_ARGUMENT = '--auto-open-devtools-for-tabs';

/**
 * The options to launch Chromium with so that it has DevTools, or the reason
 * it cannot have them.
 *
 * A browser with a window has them whatever it is. A headless one only when
 * it is the full Chromium, in the headless mode that is the same browser
 * without the window -- which is what `channel: 'chromium'` asks playwright
 * for. Left alone, a headless playwright runs the headless shell: quicker to
 * start, and with no DevTools in it at all.
 *
 * @param {Object} options - The launch options the flow settled on
 * @param {Object} [deps]
 * @param {Function} [deps.installed] - Whether a browser is on the machine
 * @returns {{ options: Object, reason?: string }} `reason` is set when the
 *          options come back untouched: there will be no DevTools
 */
export const launchOptions = (
  options: Record<string, any> = {},
  { installed = browsers.isInstalled }: { installed?: (browser: string) => boolean } = {}
): { options: Record<string, any>; reason?: string } => {
  const args: string[] = Array.isArray(options.args) ? options.args : [];
  const withDevtools = { ...options, args: args.includes(LAUNCH_ARGUMENT) ? args : [...args, LAUNCH_ARGUMENT] };

  if (!options.headless) { return { options: withDevtools }; }

  if (options.channel) {
    // The headless shell by its own name is still the headless shell
    return /headless-shell/.test(String(options.channel))
      ? { options, reason: `DevTools is not recorded: the "${options.channel}" channel is a browser without DevTools.` }
      : { options: withDevtools };
  }

  if (!installed('chromium')) {
    return {
      options,
      reason: [
        'DevTools is not recorded: a headless browser only has DevTools in the full Chromium, which is not installed.',
        `Run "${browsers.command(['chromium'])}" and run the flow again.`
      ].join(' ')
    };
  }

  return { options: { ...withDevtools, channel: 'chromium' } };
};

/** What playwright calls its ffmpeg, by platform. */
const FFMPEG_BINARIES: Record<string, string> = {
  darwin: 'ffmpeg-mac',
  linux: 'ffmpeg-linux',
  win32: 'ffmpeg-win64.exe'
};

/**
 * The ffmpeg to encode with.
 *
 * Playwright downloads one next to the browsers, built with exactly what a
 * recording needs, and it is the one its own videos are made with. Where it
 * is, playwright does not say, but where the browsers are it does: the
 * executable of Chromium is `<downloads>/chromium-<revision>/...`, and ffmpeg
 * is `<downloads>/ffmpeg-<revision>/<binary>`.
 *
 * Failing that, whatever `ffmpeg` the machine has on its PATH -- and when
 * there is none either, the encoder is told so by the process that never
 * started, which is where "ffmpeg is not installed" is said.
 *
 * @returns {string} A path, or the bare command
 */
export const ffmpegPath = ({ chromium = browsers.executablePath('chromium'), platform = process.platform }: {
  chromium?: string | null;
  platform?: string;
} = {}): string => {
  const binary = FFMPEG_BINARIES[platform];

  const isChromiums = (dir: string) => /^chromium[-_]/.test(path.basename(dir));

  let dir = chromium && binary ? path.dirname(chromium) : '';

  while (dir && dir !== path.dirname(dir) && !isChromiums(dir)) { dir = path.dirname(dir); }

  // A Chromium from somewhere else -- a channel, a path of the flow's own --
  // says nothing about where playwright keeps its downloads
  if (!dir || !isChromiums(dir)) { return 'ffmpeg'; }

  const downloads = path.dirname(dir);

  try {
    // The newest first: an upgrade of playwright leaves the old ones behind
    const revisions = fs.readdirSync(downloads)
      .filter(name => /^ffmpeg-\d+$/.test(name))
      .sort((a, b) => Number(b.slice(7)) - Number(a.slice(7)));

    for (const revision of revisions) {
      const file = path.join(downloads, revision, binary);
      if (fs.existsSync(file)) { return file; }
    }
  }
  catch (ex) {
    debug('Could not look for ffmpeg in %s: %s', downloads, ex.message);
  }

  return 'ffmpeg';
};

/*
 * A Matroska stream, just enough of one: a header that says "one video track
 * of JPEGs", then every frame in a cluster of its own, stamped with the
 * millisecond it was drawn at.
 *
 * It is what playwright itself pipes into ffmpeg, and the reason is the
 * stamps. DevTools draws when it has something to draw -- sixteen times a
 * second while a waterfall grows, not at all while the page thinks -- and a
 * plain run of pictures would play all of that back at one speed. With a
 * time on every frame, ffmpeg holds each one for as long as it was really on
 * screen.
 */
const hex = (value: string) => Buffer.from(value, 'hex');

/** A size, or a track number, in the variable-length form EBML counts in. */
const vint = (value: number): Buffer => {
  let length = 1;
  while (value >= 2 ** (7 * length) - 1) { length += 1; }

  const buffer = Buffer.alloc(length);
  let rest = value;

  for (let i = length - 1; i >= 0; i -= 1) {
    buffer[i] = rest & 255;
    rest = Math.floor(rest / 256);
  }

  buffer[0] |= 1 << (8 - length);

  return buffer;
};

/** A plain unsigned integer, in as few bytes as it takes. */
const uint = (value: number): Buffer => {
  const bytes: number[] = [];
  let rest = value;

  while (rest > 0) {
    bytes.unshift(rest & 255);
    rest = Math.floor(rest / 256);
  }

  return Buffer.from(bytes.length ? bytes : [0]);
};

const element = (id: string, payload: Buffer): Buffer => Buffer.concat([hex(id), vint(payload.length), payload]);

/**
 * The start of the stream: what it is, and the one track in it.
 *
 * @returns {Buffer}
 */
export const streamHeader = (): Buffer => {
  const ebml = element('1A45DFA3', Buffer.concat([
    element('4286', uint(1)), // EBMLVersion
    element('42F7', uint(1)), // EBMLReadVersion
    element('42F2', uint(4)), // EBMLMaxIDLength
    element('42F3', uint(8)), // EBMLMaxSizeLength
    element('4282', Buffer.from('matroska')), // DocType
    element('4287', uint(4)), // DocTypeVersion
    element('4285', uint(2)) // DocTypeReadVersion
  ]));

  const info = element('1549A966', Buffer.concat([
    // A million nanoseconds to the tick: the stamps below are milliseconds
    element('2AD7B1', uint(1e6)),
    element('4D80', Buffer.from('ronsel')), // MuxingApp
    element('5741', Buffer.from('ronsel')) // WritingApp
  ]));

  const tracks = element('1654AE6B', element('AE', Buffer.concat([
    element('D7', uint(1)), // TrackNumber
    element('73C5', uint(1)), // TrackUID
    element('83', uint(1)), // TrackType: video
    element('9C', uint(0)), // FlagLacing
    element('86', Buffer.from('V_MJPEG')), // CodecID
    // A size has to be said and is not known yet. One by one, so that ffmpeg
    // takes the real one from the first JPEG instead of believing this
    element('E0', Buffer.concat([element('B0', uint(1)), element('BA', uint(1))]))
  ])));

  // A segment of unknown size: it ends when the pipe does
  return Buffer.concat([ebml, hex('18538067'), Buffer.from([1, 255, 255, 255, 255, 255, 255, 255]), info, tracks]);
};

/**
 * What goes in front of one frame: a cluster with its time, and the header
 * of the one block in it. The JPEG itself follows, untouched.
 *
 * @param {number} at - Milliseconds from the start of the recording
 * @param {number} size - Of the frame, in bytes
 * @returns {Buffer}
 */
export const frameHeader = (at: number, size: number): Buffer => {
  const block = Buffer.concat([
    hex('A3'), // SimpleBlock
    vint(4 + size),
    vint(1), // Of track 1
    Buffer.from([0, 0]), // At the time of its cluster, exactly
    Buffer.from([128]) // A keyframe: every JPEG stands on its own
  ]);
  const time = element('E7', uint(at));

  return Buffer.concat([hex('1F43B675'), vint(time.length + block.length + size), time, block]);
};

/** Frames a second in the video. DevTools draws fewer; the rest are held. */
export const FRAMES_PER_SECOND = 25;

/** DevTools is filmed in a window of this size, and never bigger. */
export const WIDTH = 1280;
export const HEIGHT = 720;

/** How long ffmpeg is given to finish a file once it has every frame. */
const ENCODER_TIMEOUT = 20000;

/** The least the last frame stays up: a video that ends the instant something was drawn hides it. */
const LAST_FRAME = 1000;

/** The size of a video, in pixels. */
export interface Size {
  width: number;
  height: number;
}

/**
 * What is done to every frame on its way into the video.
 *
 * A video has one size and the frames may not: a window can be dragged
 * while it is filmed, and the frame drawn while it was half way there is a
 * size of its own. Left to itself ffmpeg takes the size of the first frame
 * and stretches every other one to it -- one odd frame at the start, and the
 * whole video is squeezed. So the size is said, and a frame of another one is
 * fitted inside it, whole and in proportion, on grey.
 *
 * With no size to go by, the first frame's is taken after all, cut to even
 * sides: the encoder will not have odd ones.
 */
const frameFilter = (size?: Size | null): string => {
  const width = size ? Math.floor(size.width / 2) * 2 : 0;
  const height = size ? Math.floor(size.height / 2) * 2 : 0;

  if (!(width > 0 && height > 0)) { return 'crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0'; }

  return `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:0:0:gray`;
};

/**
 * What ffmpeg is asked to do: read the stream above, write VP9 in a `.webm`.
 * The settings are playwright's own for a video of this size, so the two
 * recordings of a step look alike.
 */
const encoderArguments = (file: string, fps: number, size?: Size | null): string[] => [
  '-loglevel', 'error',
  '-f', 'matroska',
  '-fpsprobesize', '0',
  '-probesize', '32',
  '-analyzeduration', '0',
  '-i', 'pipe:0',
  '-y',
  '-an',
  '-r', String(fps),
  '-c:v', 'libvpx-vp9',
  '-qmin', '0',
  '-qmax', '50',
  '-crf', '8',
  '-deadline', 'realtime',
  '-cpu-used', '8',
  '-lag-in-frames', '0',
  '-b:v', '2500k',
  '-threads', '2',
  '-row-mt', '1',
  '-vf', frameFilter(size),
  file
];

/** What `encoder` hands back. */
export interface Encoder {
  /** A frame, and when it was drawn: milliseconds from the start of the recording */
  write(frame: Buffer, at: number): void;
  /**
   * No more frames. The last one stays up until `end`, and the file is
   * finished. Resolves to null when the file is there, and to what went
   * wrong when it is not -- with `code: 'ENOENT'` for an ffmpeg that is not
   * on the machine.
   */
  stop(end: number): Promise<Error | null>;
}

/**
 * Turn frames into a `.webm`, as they come.
 *
 * Nothing is kept in memory but the last frame: each one goes down the pipe
 * the moment it arrives, so a step that browses for ten minutes costs what
 * one that browses for ten seconds does.
 *
 * Never throws, and neither does anything it hands back: whatever goes wrong
 * with the process is remembered, and told by `stop`.
 *
 * @param {string} file - Where the video goes. A `.webm`
 * @param {Object} [options]
 * @param {Size} [options.size] - The size of the video. The first frame's
 *                                when it is not said
 * @param {string} [options.ffmpeg] - The executable
 * @param {Function} [options.spawn] - child_process.spawn, for tests
 * @param {number} [options.fps]
 * @param {number} [options.timeout] - How long ffmpeg has to finish the file
 * @returns {Encoder}
 */
export const encoder = (file: string, {
  size = null,
  ffmpeg = ffmpegPath(),
  spawn = childProcess.spawn,
  fps = FRAMES_PER_SECOND,
  timeout = ENCODER_TIMEOUT
}: {
  size?: Size | null;
  ffmpeg?: string;
  spawn?: (...args: any[]) => any;
  fps?: number;
  timeout?: number;
} = {}): Encoder => {
  let problem: any = null;
  let last: { frame: Buffer; at: number } | null = null;
  let stopped = false;
  let said = '';
  let child: any = null;

  let exited: Promise<number | null> = Promise.resolve(null);

  const fail = (ex: any) => { problem = problem || ex; };

  try {
    child = spawn(ffmpeg, encoderArguments(file, fps, size), { stdio: ['pipe', 'ignore', 'pipe'], windowsHide: true });

    exited = new Promise(resolve => {
      // An executable that is not there does not throw: it says so here
      child.once('error', (ex: any) => { fail(ex); resolve(null); });
      child.once('close', (code: number | null) => resolve(code));
    });

    // A pipe into a process that died answers with an error event, and an
    // error event nobody listens to takes the whole run down with it
    child.stdin.on('error', fail);

    if (child.stderr) {
      child.stderr.on('data', (chunk: Buffer) => { said = (said + String(chunk)).slice(-500); });
    }

    child.stdin.write(streamHeader());
  }
  catch (ex) {
    fail(ex);
  }

  const emit = (frame: Buffer, at: number) => {
    if (problem || !child) { return; }

    try {
      child.stdin.write(frameHeader(Math.round(at), frame.length));
      child.stdin.write(frame);
    }
    catch (ex) {
      fail(ex);
    }
  };

  return {
    write(frame, at) {
      if (stopped) { return; }

      // Never backwards: a frame stamped before the one it follows would
      // have ffmpeg drop it, or the one before
      const when = Math.max(0, at, last ? last.at : 0);

      emit(frame, when);
      last = { frame, at: when };
    },

    async stop(end) {
      if (stopped) { return problem || new Error('The recording was already stopped'); }
      stopped = true;

      // A frame lasts until the next one. So the last is said once more, at
      // the end: without it the video stops when DevTools last drew
      // something, not when the step did
      if (last) { emit(last.frame, Math.max(end, last.at + LAST_FRAME)); }

      try {
        if (child) { child.stdin.end(); }
      }
      catch (ex) {
        fail(ex);
      }

      const kill = () => {
        try { if (child) { child.kill(); } }
        catch (ex) { debug('Could not stop ffmpeg: %s', ex.message); }
      };

      // A recording that is already lost is not waited for: whatever ffmpeg
      // still has to say, it is not going to be a video
      if (problem) {
        kill();
        return problem;
      }

      let timer: NodeJS.Timeout | undefined;
      const patience = new Promise<'late'>(resolve => { timer = setTimeout(() => resolve('late'), timeout); });
      const code = await Promise.race([exited, patience]);
      clearTimeout(timer);

      if (code === 'late') {
        kill();
        return new Error('ffmpeg did not finish the video');
      }

      if (problem) { return problem; }
      if (!last) { return new Error('DevTools drew nothing'); }
      if (code !== 0) { return new Error(`ffmpeg ended with code ${code}${said.trim() ? `: ${said.trim()}` : ''}`); }

      return null;
    }
  };
};

/** A way of talking to the DevTools of one browser. What `open` hands back. */
export interface Inspector {
  /** Ask the DevTools page something, in the browser's own protocol */
  send(method: string, params?: Record<string, any>): Promise<any>;
  /** Run an expression in the DevTools page itself, and have its value back */
  evaluate(expression: string): Promise<any>;
  /** Hear what the DevTools page says without being asked. Returns how to stop hearing it */
  on(listener: (method: string, params: any) => void): () => void;
}

/** How long one question to DevTools is waited for. */
const SEND_TIMEOUT = 10000;

/** How long DevTools is given to show up after a page was opened, and to draw itself. */
const OPEN_TIMEOUT = 8000;

const POLL = 100;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Whether a target is DevTools itself, and not one of the frames it keeps for its own use. */
const isDevtools = (target: any) => Boolean(
  target && typeof target.url === 'string' && target.url.startsWith('devtools://devtools/bundled/devtools_app')
);

/**
 * Which tabs DevTools has selected, by id -- `tab-network`, and whatever is
 * selected in the smaller tab strips under it. Its interface is built out of
 * shadow roots, so they are all walked.
 *
 * Empty until DevTools has drawn itself, which is the other thing it is asked
 * for: there is no event to wait on from out here.
 */
const SELECTED_TABS = `(() => {
  const found = [];
  const walk = root => {
    for (const el of root.querySelectorAll('*')) {
      if (el.classList.contains('tabbed-pane-header-tab') && el.classList.contains('selected')) { found.push(el.id); }
      if (el.shadowRoot) { walk(el.shadowRoot); }
    }
  };
  walk(document);
  return found;
})()`;

/**
 * A mark left on the DevTools that is about to be loaded again. Loading again
 * is not instant, and for a moment the questions meant for the new DevTools
 * are still answered by the old one -- which was drawn, and listening, and is
 * about to be neither. The mark goes with the document it was left on.
 */
const STALE = '__ronselStale';

/**
 * Whether DevTools is listening to the tab it inspects.
 *
 * Having drawn itself is not it. DevTools shows its tabs first and connects
 * to the page after, and a script that navigates in between has its first
 * requests missing from the Network panel for good -- measured: the tabs are
 * there some forty milliseconds before anything is listening, which is more
 * than a `goto` needs.
 *
 * So it is asked what only a connected DevTools can answer: that it has the
 * page as a target, a network model on it, and the page's resources back
 * from the browser. That last one is an answer to a question DevTools asked
 * after it switched the network on, so by then the switch was thrown.
 *
 * This reaches into DevTools' own modules, which nothing promises will keep
 * their names. A DevTools that no longer has them answers `'unknown'` rather
 * than failing, and is waited for the old way.
 */
const LISTENING = `(async () => {
  if (window.${STALE}) { return false; }

  try {
    const SDK = await import('./core/sdk/sdk.js');
    const target = SDK.TargetManager.TargetManager.instance().primaryPageTarget();
    if (!target) { return false; }

    const network = target.model(SDK.NetworkManager.NetworkManager);
    const resources = target.model(SDK.ResourceTreeModel.ResourceTreeModel);

    return Boolean(network && resources && resources.cachedResourcesLoaded());
  }
  catch (ex) {
    return 'unknown';
  }
})()`;

/** How many times in a row DevTools has to say it cannot tell before it is believed. */
const UNKNOWN_LIMIT = 3;

/** How long a DevTools that cannot say it is listening is given to get there, once drawn. */
const SETTLE = 500;

/**
 * DevTools keeps its settings in the browser's profile, as JSON, and reads
 * them when it starts. Two are set, each under both of the names DevTools
 * has had for it:
 *
 *   - a window of its own. Docked, it is drawn around a hole where the page
 *     shows through, and a film of it is mostly that hole;
 *   - no "DevTools is now available in ..." bar, which takes a fifth of the
 *     window on any machine that is not set to English.
 */
const SETTINGS = `(() => {
  const set = (key, value) => InspectorFrontendHost.setPreference(key, JSON.stringify(value));
  set('current-dock-state', 'undocked');
  set('currentDockState', 'undocked');
  set('disable-locale-info-bar', true);
  set('disableLocaleInfoBar', true);
  window.${STALE} = true;
  return true;
})()`;

/**
 * Wait for something to be so, asking every now and then.
 *
 * @returns {Promise<*>} What `check` answered, or null when it never did
 */
const until = async <T>(check: () => Promise<T | null | undefined | false>, timeout: number): Promise<T | null> => {
  const deadline = Date.now() + timeout;

  for (;;) {
    // Not answering is an answer too: DevTools has none while it is loading
    const value = await check().catch(() => null);
    if (value) { return value; }
    if (Date.now() >= deadline) { return null; }

    await sleep(POLL);
  }
};

/**
 * Talk to one target through the session of the browser.
 *
 * Playwright gives a session to the browser and to its own pages, and
 * DevTools is not one of its pages. So the messages for it go inside
 * messages to the browser -- `Target.sendMessageToTarget` one way,
 * `Target.receivedMessageFromTarget` the other -- and are matched up here,
 * question to answer, by a number.
 */
const talkTo = async (cdp: any, targetId: string, timeout: number): Promise<Inspector> => {
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: false });

  let sequence = 0;
  const waiting = new Map<number, {
    resolve: (value: any) => void;
    reject: (ex: Error) => void;
    timer: NodeJS.Timeout;
  }>();
  const listeners = new Set<(method: string, params: any) => void>();

  cdp.on('Target.receivedMessageFromTarget', (event: any) => {
    if (!event || event.sessionId !== sessionId) { return; }

    let message: any;
    try {
      message = JSON.parse(event.message);
    }
    catch (ex) {
      debug('DevTools said something that is not JSON: %s', ex.message);
      return;
    }

    if (message.id === undefined) {
      listeners.forEach(listener => {
        try { listener(message.method, message.params); }
        catch (ex) { debug('A listener of %s failed: %s', message.method, ex.message); }
      });
      return;
    }

    const asked = waiting.get(message.id);
    if (!asked) { return; }

    waiting.delete(message.id);
    clearTimeout(asked.timer);

    if (message.error) { asked.reject(new Error(message.error.message || 'DevTools refused')); }
    else { asked.resolve(message.result); }
  });

  const send: Inspector['send'] = (method, params = {}) => new Promise((resolve, reject) => {
    const id = sequence += 1;

    // A DevTools that went away with its browser never answers, and a step
    // must not wait for it for ever
    const timer = setTimeout(() => {
      waiting.delete(id);
      reject(new Error(`DevTools did not answer ${method}`));
    }, timeout);

    waiting.set(id, { resolve, reject, timer });

    const message = JSON.stringify({ id, method, params });

    Promise.resolve(cdp.send('Target.sendMessageToTarget', { sessionId, message }))
      .catch((ex: Error) => {
        waiting.delete(id);
        clearTimeout(timer);
        reject(ex);
      });
  });

  const evaluate: Inspector['evaluate'] = async (expression) => {
    const answer = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });

    if (answer && answer.exceptionDetails) {
      const { exception, text } = answer.exceptionDetails;
      throw new Error((exception && exception.description) || text || 'DevTools could not evaluate that');
    }

    return answer && answer.result ? answer.result.value : undefined;
  };

  const on: Inspector['on'] = (listener) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  };

  return { send, evaluate, on };
};

/** How long a window is given to become the size it was told to be. */
const RESIZE_TIMEOUT = 2000;

/**
 * Give DevTools a window of the size it is filmed at -- its own window, and
 * only if it has one. Docked, "the window DevTools is in" is the window of
 * the page, and that one is the flow's to size.
 *
 * A window is not resized by the time the browser says it will be, and what
 * is drawn in the meantime is drawn at a size in between. So this waits
 * until DevTools itself sees the new width, and not for long: a screen too
 * small for the window never gives it.
 */
const resize = async (cdp: any, targetId: string, inspector: Inspector, timeout = RESIZE_TIMEOUT) => {
  const { targetInfos = [] } = await cdp.send('Target.getTargets');
  const { windowId } = await cdp.send('Browser.getWindowForTarget', { targetId });

  for (const target of targetInfos) {
    if (target.type !== 'page' || String(target.url).startsWith('devtools://')) { continue; }

    const other = await cdp.send('Browser.getWindowForTarget', { targetId: target.targetId }).catch(() => null);
    if (other && other.windowId === windowId) {
      debug('DevTools is still docked: its window is left as it is');
      return;
    }
  }

  await cdp.send('Browser.setWindowBounds', { windowId, bounds: { width: WIDTH, height: HEIGHT } });

  const sized = await until(async () => (await inspector.evaluate('innerWidth')) === WIDTH, timeout);
  if (!sized) { debug('The DevTools window did not become %dpx wide', WIDTH); }
};

/**
 * Wait until DevTools is listening to its tab: see `LISTENING`.
 *
 * @returns {Promise<boolean>} Whether it said so. False is "carry on, it may
 *          miss the first thing the script does", never a reason to stop
 */
const listening = async (inspector: Inspector, timeout: number, settle: number): Promise<boolean> => {
  let unknown = 0;

  const state = await until(async () => {
    const answer = await inspector.evaluate(LISTENING);

    if (answer === true) { return 'listening'; }

    // Once could be a DevTools half way through loading itself
    unknown = answer === 'unknown' ? unknown + 1 : 0;

    return unknown >= UNKNOWN_LIMIT ? 'unknown' : null;
  }, timeout);

  if (state === 'listening') { return true; }

  if (state === 'unknown') {
    // A DevTools whose insides have moved. What can still be seen from out
    // here is that it has drawn itself, and connecting comes right after
    debug('DevTools cannot say whether it is listening: waiting for it to draw itself, and %dms more', settle);

    await until(async () => (await inspector.evaluate(SELECTED_TABS)).length > 0, timeout);
    await sleep(settle);
  }
  else {
    debug('DevTools was not listening after %dms: carrying on regardless', timeout);
  }

  return false;
};

/**
 * Reach the DevTools of a browser that was launched to have them, and set
 * them up to be filmed: a window of their own, of a known size, listening to
 * the tab before the script does anything in it.
 *
 * Called once a page is open, because DevTools opens with the tab. It is
 * told its settings and then loaded again, which is the only moment it reads
 * them; the tab it inspects does not notice.
 *
 * @param {Object} browser - playwright's, of a Chromium
 * @param {Object} [options]
 * @param {number} [options.timeout] - How long to wait for DevTools, twice:
 *                                     to appear, and to be listening
 * @returns {Promise<Inspector|null>} Null when there are no DevTools to
 *          reach. Never throws
 */
export const open = async (browser: any, {
  timeout = OPEN_TIMEOUT,
  sendTimeout = SEND_TIMEOUT,
  resizeTimeout = RESIZE_TIMEOUT,
  settle = SETTLE
}: {
  timeout?: number;
  sendTimeout?: number;
  resizeTimeout?: number;
  settle?: number;
} = {}): Promise<Inspector | null> => {
  try {
    const cdp = await browser.newBrowserCDPSession();

    const target = await until(async () => {
      const { targetInfos = [] } = await cdp.send('Target.getTargets');
      return targetInfos.find(isDevtools);
    }, timeout);

    if (!target) {
      debug('No DevTools appeared within %dms', timeout);
      return null;
    }

    const inspector = await talkTo(cdp, target.targetId, sendTimeout);

    // The host object is there before DevTools itself is, so this needs no waiting for
    await until(() => inspector.evaluate(SETTINGS), timeout);

    const reloaded = await inspector.send('Page.reload').then(() => true, (ex) => {
      debug('DevTools would not reload: %s', ex.message);
      return false;
    });

    // A DevTools that stayed as it was is the one to wait for after all
    if (!reloaded) { await inspector.evaluate(`delete window.${STALE}`).catch(() => {}); }

    await listening(inspector, timeout, settle);

    await resize(cdp, target.targetId, inspector, resizeTimeout)
      .catch(ex => debug('Could not size the DevTools window: %s', ex.message));

    return inspector;
  }
  catch (ex) {
    debug('Could not reach DevTools: %s', ex.message);
    return null;
  }
};

/** How long a panel is given to come to the front. */
const PANEL_TIMEOUT = 3000;

/**
 * Bring a panel to the front, and see that it came.
 *
 * `DevToolsAPI.showPanel` is how the browser itself asks DevTools for a
 * panel -- it is what "Inspect" uses to land on Elements. It is asked again
 * until the tab says it is selected: a DevTools still putting itself together
 * hears the first one and does nothing about it.
 *
 * @returns {Promise<boolean>} Whether the panel is showing
 */
const show = async (inspector: Inspector, panel: string, timeout = PANEL_TIMEOUT): Promise<boolean> => {
  const id = PANELS[panel] || PANELS[DEFAULT_PANEL];

  const showing = await until(async () => {
    await inspector.evaluate(`DevToolsAPI.showPanel(${JSON.stringify(id)})`);
    return (await inspector.evaluate(SELECTED_TABS)).includes(`tab-${id}`);
  }, timeout);

  if (!showing) { debug('The %s panel did not come to the front', panel); }

  return Boolean(showing);
};

/** A recording in progress. What `record` hands back. */
export interface Recording {
  /** Stop filming and finish the file. Null when it is there, what went wrong when it is not. Never throws */
  stop(): Promise<Error | null>;
}

/**
 * Film DevTools into a file, from now until `stop`.
 *
 * @param {Inspector} inspector - From `open`
 * @param {string} file - Where the `.webm` goes
 * @param {Object} [options]
 * @param {string} [options.panel] - A key of `PANELS`
 * @param {Function} [options.encode] - `encoder`, for tests
 * @param {Function} [options.now] - The clock, for tests
 * @returns {Promise<Recording>}
 * @throws When DevTools would not be filmed. Nothing is left running, and
 *         nothing is left in the file
 */
export const record = async (inspector: Inspector, file: string, {
  panel = DEFAULT_PANEL,
  encode = encoder,
  now = Date.now,
  panelTimeout = PANEL_TIMEOUT
}: {
  panel?: string;
  encode?: (file: string, options: { size: Size | null }) => Encoder;
  now?: () => number;
  panelTimeout?: number;
} = {}): Promise<Recording> => {
  await show(inspector, panel, panelTimeout);

  // The size of what is about to be filmed, as DevTools sees it. A frame is
  // never bigger than the window it is a picture of
  const size: Size | null = await inspector.evaluate('({ width: innerWidth, height: innerHeight })')
    .then(seen => (seen && seen.width > 0 && seen.height > 0
      ? { width: Math.min(seen.width, WIDTH), height: Math.min(seen.height, HEIGHT) }
      : null))
    .catch(() => null);

  const started = now();
  const video = encode(file, { size });

  const deaf = inspector.on((method, params) => {
    if (method !== 'Page.screencastFrame' || !params || typeof params.data !== 'string') { return; }

    // Said at once, whatever becomes of the frame: the browser holds the
    // next one back until this one was acknowledged
    inspector.send('Page.screencastFrameAck', { sessionId: params.sessionId })
      .catch(ex => debug('Could not acknowledge a frame: %s', ex.message));

    // When the browser drew it, which is a little before we heard of it
    const drawn = params.metadata && Number(params.metadata.timestamp) * 1000;

    video.write(Buffer.from(params.data, 'base64'), (Number.isFinite(drawn) && drawn > 0 ? drawn : now()) - started);
  });

  try {
    await inspector.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 80,
      maxWidth: WIDTH,
      maxHeight: HEIGHT,
      everyNthFrame: 1
    });
  }
  catch (ex) {
    deaf();
    await video.stop(now() - started);
    throw ex;
  }

  let stopping: Promise<Error | null> | null = null;

  return {
    stop() {
      stopping = stopping || (async () => {
        await inspector.send('Page.stopScreencast')
          .catch(ex => debug('Could not stop filming DevTools: %s', ex.message));
        deaf();

        return video.stop(now() - started);
      })();

      return stopping;
    }
  };
};
