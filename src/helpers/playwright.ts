import assert from 'node:assert';
import colors from 'colors';
import path from 'path';
import fs from 'fs';
import YAML from 'yaml';
import createDebug from 'debug';

const debug = createDebug('ronsel:helpers:playwright');

import { chromium, firefox, webkit, devices } from 'playwright';

import * as replacer from './replacer';
import * as browsers from './browsers';
import * as attachments from './attachments';
import * as gif from './gif';
import * as devtools from './devtools';

const ALLOWED_METHODS = [
  'goto',
  'click',
  'type',
  'waitForSelector',
  'assertTitle',
  // TODO: 'assert' and 'route' are accepted but have no implementation yet;
  // a step using either is validated and then silently does nothing.
  'assert',
  'route',
  'screenshot',
  'waitForInput',
  'waitForTimeout',
  'scrape',
  'cookies',
  'storage',
  'hover',
  'press',
  'fill',
  'selectOption',
  'check',
  'uncheck',
  'dblclick',
  'focus',
  'dragAndDrop',
  'evaluate',
  'keyboard',
  'mouse',
  'upload'
];

/**
 * The methods that bring something back from the browser. What they collect
 * is merged, in step order, into the body the run returns -- so a later step
 * of the same yaml reads it as `{{ steps.<id>.result.<key> }}`, and the flow
 * asserts on it as the step's body.
 *
 * `waitForInput` also leaves a `result` behind and is deliberately not here:
 * what somebody typed into the terminal is for the script that asked for it.
 */
const HARVESTING_METHODS = ['scrape', 'cookies', 'storage'];

const BROWSER_TYPES = {
  chromium,
  firefox,
  webkit
};

/**
 * A browser kept alive between runs.
 *
 * Everything a step needs to carry on where the previous one stopped: the
 * same browser, the same context (so cookies and storage survive) and the
 * same page (so the URL, the scroll and whatever was typed survive too).
 * `browserType` and `device` are kept to tell the author when a later step
 * asks for a browser the session cannot give it -- and so is whether it was
 * opened to have DevTools, which is the third thing a browser cannot be given
 * once it is open.
 */
interface Session {
  name: string;
  browser: any;
  context: any;
  page: any;
  /** The DevTools of the browser, when it was opened with them and they could be reached */
  inspector: devtools.Inspector | null;
  /** Whether it was opened to have them, reached or not */
  withDevtools: boolean;
  browserType: string;
  device: string;
  keepOpen: boolean;
}

/**
 * The open sessions, by name.
 *
 * Without a session every `run` launches a browser and closes it when its
 * steps are done, so a flow that browses in three steps opens three browsers
 * and each one starts from a blank page. A named session keeps the browser
 * here instead, and the next run asking for the same name gets the page the
 * previous one left behind.
 *
 * A promise, not a session, is stored: it goes in before the browser has
 * finished launching, so two runs asking for the same name at once share one
 * browser rather than racing to open two.
 *
 * The runner closes what is left here when the flow finishes -- see
 * `closeSessions`.
 */
const sessions = new Map<string, Promise<Session>>();

/**
 * Which session a run belongs to, from the most specific source to the least:
 * the argument given to `run`, the `session` of the flow step (the runner
 * puts it on the context), the step parameters, and finally the yaml file's
 * own `session`. `session: false` anywhere in that order opts out, so a step
 * can ask for its own throw-away browser even when the yaml names a session.
 *
 * @returns {string|null} The session name, or null to run on a fresh browser.
 */
const sessionName = (ctx, flow, stepParams, options) => {
  const candidates = [
    options && options.session,
    ctx && ctx.session,
    stepParams && stepParams.session,
    flow && flow.session
  ];

  for (const candidate of candidates) {
    if (candidate === false) {return null;}
    if (typeof candidate === 'string' && candidate.trim()) {return candidate.trim();}
  }

  return null;
};

/**
 * `npm install` brings in playwright itself, but not the browsers it drives:
 * those are downloaded once, with `npx playwright install` -- which is what
 * `ronsel start` offers to do, and what this says to run when nobody took it up
 * on the offer. Until it has happened every launch fails, so the error says
 * what to run instead of leaving playwright's own message to be read as a
 * broken flow.
 *
 * The sentence itself comes from the browsers helper, so the flow that fails
 * and the question at start say the same thing in the same words.
 */
const isMissingBrowserError = (ex) => {
  const message = String((ex && ex.message) || ex || '');

  return message.includes('Executable doesn\'t exist')
    || message.includes('playwright install');
};

const missingBrowserError = (browserType, ex) => new Error([
  `${browsers.notInstalled([browserType])}:`,
  `run "${browsers.command([browserType])}"`,
  `(or "${browsers.command(browsers.BROWSERS)}" for all of them) and run the flow again.`
].join(' ') + `\n\n${(ex && ex.message) || ex}`);

/**
 * Things worth saying once. A flow of ten browser steps on a machine with no
 * ffmpeg has one thing to be told, not ten.
 */
const said = new Set<string>();

const sayOnce = (message: string) => {
  if (said.has(message)) { return; }
  said.add(message);
  console.warn(message);
};

/**
 * Launch a browser, give it a context and a page, and return the three --
 * and a way to its DevTools, when it was asked to have them.
 *
 * DevTools is decided here and nowhere else: Chromium opens it with the tab
 * or not at all, so a browser that was opened without cannot be given it by
 * a later step. Not having it is never a reason not to open: the browser
 * comes up as it would have, and what is missing is said once.
 *
 * @param {Object} flow - The parsed yaml file, for its launch and context options
 * @param {string} browserType - chromium, firefox or webkit
 * @param {string} device - A key of playwright's `devices`
 * @param {boolean} [withDevtools] - Open it with DevTools, to be filmed
 */
const openBrowser = async (flow, browserType, device, withDevtools = false) => {
  const { launchOptions = {} } = flow;

  // Setup with enhanced launch options
  let defaultLaunchOptions: Record<string, any> = {
    headless: false,
    args: [],
    ignoreHTTPSErrors: true,
    timeout: 30000,
    ...launchOptions
  };

  // What the script asked for, before DevTools has a say in it
  const askedLaunchOptions = defaultLaunchOptions;

  let inspectable = false;

  if (withDevtools && browserType !== 'chromium') {
    sayOnce([
      `DevTools is only recorded in Chromium: this script runs on ${browserType},`,
      'and no DevTools video is kept.'
    ].join(' '));
  }
  else if (withDevtools) {
    const prepared = devtools.launchOptions(defaultLaunchOptions);

    if (prepared.reason) { sayOnce(prepared.reason); }
    else {
      defaultLaunchOptions = prepared.options;
      inspectable = true;
    }
  }

  const launch = async (options: Record<string, any>) => {
    debug('Launching browser with options: %O', options);

    try {
      return await BROWSER_TYPES[browserType].launch(options);
    }
    catch (ex) {
      if (isMissingBrowserError(ex)) {throw missingBrowserError(browserType, ex);}
      throw ex;
    }
  };

  let browser;

  if (inspectable) {
    try {
      browser = await launch(defaultLaunchOptions);
    }
    catch (ex) {
      // A headless script is given the full Chromium for its DevTools, which is
      // another program than the one it would have run on -- and one that has
      // been seen to take longer than the launch timeout to come up. The step
      // asked for a browser first and a film of its DevTools second, so it
      // gets the browser it would have had
      inspectable = false;

      sayOnce([
        `The browser could not be opened with its DevTools (${String((ex && ex.message) || ex).split('\n')[0]}):`,
        'it is opened without them, and no DevTools video is kept.'
      ].join(' '));

      browser = await launch(askedLaunchOptions);
    }
  }
  else {
    browser = await launch(defaultLaunchOptions);
  }

  const constextOptions = {
    ...devices[device],
    viewport: devices[device].viewport,
    locale: 'en-US',
    timezoneId: 'Europe/Brussels',
    permissions: [],
    // geolocation: null,
    ...flow.contextOptions
  };

  debug('Creating browser context with options: %O', constextOptions);
  const context = await browser.newContext(constextOptions);

  const page = await context.newPage();

  // Enhanced error handling and logging
  page.on('console', msg => console.log('Browser console:', msg.text()));
  page.on('pageerror', err => console.error('Browser page error:', err));

  // Now that there is a tab, there is a DevTools for it. Before the script
  // goes anywhere, so that the first thing it asks the network for is seen
  const inspector = inspectable ? await devtools.open(browser) : null;

  if (inspectable && !inspector) {
    sayOnce('The browser\'s DevTools could not be reached: no DevTools video is kept.');
  }

  return { browser, context, page, inspector };
};

/**
 * The session called `name`, opening its browser if this is the first step
 * that asks for it.
 *
 * @param {Object} devtoolsFor - What is wanted of DevTools: `open` for the
 *        browser to be opened with them, which is true when any step of the
 *        flow will film them; `film` when this very step does
 */
const acquireSession = (
  name,
  flow,
  browserType,
  device,
  devtoolsFor = { open: false, film: false }
): Promise<Session> => {
  const existing = sessions.get(name);

  if (existing) {
    debug('Reusing session "%s"', name);
    return existing.then(session => {
      // The browser is already open: a later step asking for a different one
      // gets the one it was given, which is worth saying out loud
      if (session.browserType !== browserType || session.device !== device) {
        debug(
          'Session "%s" runs on %s/%s; the %s/%s this step asks for is ignored',
          name, session.browserType, session.device, browserType, device
        );
      }

      // And so does one asking for the DevTools of a browser that came up
      // without. Within a flow the runner sees it coming and the browser is
      // opened with them; this is the session that outlived the flow that
      // opened it, or was opened by a call that did not say
      if (devtoolsFor.film && !session.withDevtools) {
        sayOnce([
          `DevTools is not recorded in the session "${name}": its browser was opened without it,`,
          'and DevTools comes with the browser. Ask for it where the session is opened.'
        ].join(' '));
      }

      return session;
    });
  }

  debug('Opening session "%s" on %s/%s', name, browserType, device);

  const created = openBrowser(flow, browserType, device, devtoolsFor.open)
    .then(({ browser, context, page, inspector }) => ({
      name,
      browser,
      context,
      page,
      inspector,
      withDevtools: devtoolsFor.open,
      browserType,
      device,
      keepOpen: Boolean(flow.keepOpen)
    }));

  // Stored before it resolves, so a second run asking for the same name waits
  // for this browser instead of opening another one
  sessions.set(name, created);

  // A browser that never opened must not stay behind as a poisoned entry
  created.catch(() => {
    if (sessions.get(name) === created) {sessions.delete(name);}
  });

  return created;
};

/**
 * Close a session and forget it. Closing one that does not exist is not an
 * error: it is what a flow that already closed it does.
 *
 * @param {string} name
 * @returns {Promise<boolean>} Whether there was a session to close
 */
export const closeSession = async (name) => {
  const pending = sessions.get(name);
  if (!pending) {return false;}

  // Out of the map first: whatever happens below, no step gets a browser
  // that is on its way out
  sessions.delete(name);

  try {
    const session = await pending;
    debug('Closing session "%s"', name);
    await session.context.close();
    await session.browser.close();
  }
  catch (ex) {
    // A browser that died on its own is already as closed as we need it
    debug('Could not close session "%s": %s', name, ex.message);
  }

  return true;
};

/**
 * Close every open session. The runner calls this when a flow finishes, so a
 * browser a flow left open does not outlive it.
 *
 * @param {Object} [opts]
 * @param {boolean} [opts.force] - Close even the sessions opened with
 *                                 `keepOpen`, which are otherwise left
 *                                 running for whoever asked to look at them
 * @returns {Promise<string[]>} The names of the sessions that were open
 */
export const closeSessions = async ({ force = false } = {}) => {
  const names = [...sessions.keys()];

  for (const name of names) {
    const session = await (sessions.get(name) || Promise.resolve(null)).catch(() => null);

    if (session && session.keepOpen && !force) {
      debug('Leaving session "%s" open: it was opened with keepOpen', name);
      sessions.delete(name);
      continue;
    }

    await closeSession(name);
  }

  return names;
};

/** Whether a session is open, for an application that branches on it. */
export const hasSession = (name) => sessions.has(name);

/** The names of the open sessions. */
export const openSessions = () => [...sessions.keys()];

const error = (ctx, yamlFile, error) => {
  const message = `Error in ${yamlFile}: ${error}`;
  console.error(message);
  process.exit(9);
};

/**
 * Turn the text a page gave us into the value the yaml asked for.
 *
 * Shared by every method that harvests something -- `scrape` reads it off an
 * element, `cookies` and `storage` read it out of the browser -- so all three
 * spell `output` and `regex` the same way.
 *
 * @param {string} text - The raw text, as the browser holds it
 * @param {string} output - The format to have the output in (defaults to string)
 * - number
 * - string
 * - date
 * - boolean
 * @param {string} regexp - The regex to apply to the result
 * @returns {*} The formatted value, or null when the regex did not match
 */
const formatValue = (text, output, regexp) => {
  // Apply default output
  if (!output) {output = 'string';}

  const expectsArrayAsOutput = output.includes('[]');
  if (expectsArrayAsOutput) {
    return 'not supported yet';
  }

  if (text === null || text === undefined) {return null;}

  text = String(text);

  if (regexp) {
    const regex = new RegExp(regexp);
    const match = text.match(regex);
    if (match) {
      text = match[0];
    } else {
      return null;
    }
  }

  let result;

  if (output === 'number') {result = Number(text.replace(/[^0-9.]/g, ''));}
  if (output === 'string') {result = text.trim();}
  if (output === 'date') {result = new Date(text).toISOString();}
  if (output === 'boolean') {result = ['true', 'yes', '1', 'si'].includes(text.toLowerCase());}
  return result || text;
};

/**
 * @param {*} elements - What `page.$$` returned for the selector
 * @param {string} output - The format to have the output in (defaults to string)
 * @param {string} regexp - The regex to apply to the result
 * @returns 
 */
const formatScrapeResult = async (elements, output, regexp) => {
  // Apply default output
  if (!output) {output = 'string';}

  const expectsArrayAsOutput = output.includes('[]');
  if (expectsArrayAsOutput) {
    return 'not supported yet';
  }

  let firstElement = Array.isArray(elements) ? elements[0] : elements;
  firstElement = await firstElement.textContent();

  return Promise.resolve(formatValue(firstElement, output, regexp));
};

/**
 * A cookie name can be written out in full, or as `/pattern/flags` when the
 * application generates it.
 *
 * @returns {RegExp|null} The pattern, or null when the name is a literal
 */
const namePattern = (name) => {
  if (typeof name !== 'string' || !name.startsWith('/')) {return null;}

  const end = name.lastIndexOf('/');
  if (end < 1) {return null;}

  return new RegExp(name.slice(1, end), name.slice(end + 1));
};

const nameMatches = (actual, expected) => {
  const pattern = namePattern(expected);
  return pattern ? pattern.test(actual) : actual === expected;
};

/**
 * Read a path such as `user.id` out of a value, without throwing on the way
 * through something that is not an object.
 */
const at = (value, path) => String(path).split('.').reduce(
  (acc, key) => (acc === null || acc === undefined ? undefined : acc[key]),
  value
);

/**
 * The cookies the context holds, as the yaml asked for them.
 *
 * The cookies come from the context and not from the page, so a cookie set
 * on the identity provider is still there after the redirect back.
 *
 * @param {Object} context - The browser context
 * @param {Object} parameters - Output key -> what to take, i.e.
 *   `{ name, domain, path, field, output, regex }`. A key with no
 *   `name` collects every cookie as a `{ name: value }` object.
 */
const collectCookies = async (context, parameters) => {
  const cookies = (await context.cookies()) || [];
  const results = {};

  for (const key in parameters) {
    const { name, domain, path: cookiePath, field, output, regex } = parameters[key] || {};

    const matches = cookies.filter(cookie =>
      (!name || nameMatches(cookie.name, name))
      && (!domain || String(cookie.domain || '').includes(domain))
      && (!cookiePath || cookie.path === cookiePath)
    );

    debug('Cookie "%s": %d match(es) for %s', key, matches.length, name || 'every cookie');

    if (!name) {
      results[key] = matches.reduce((acc, cookie) => {
        acc[cookie.name] = cookie.value;
        return acc;
      }, {});
      continue;
    }

    const cookie = matches[0];

    if (!cookie) {
      results[key] = null;
      continue;
    }

    // `value` is what a flow almost always wants; the rest of the cookie is
    // there for the flows that assert on an expiry or a domain
    const raw = !field || field === 'value' ? cookie.value : cookie[field];

    results[key] = formatValue(raw, output, regex);
  }

  return results;
};

/**
 * `window.localStorage` (or `sessionStorage`) of the page, as a plain object.
 *
 * Storage belongs to the origin the page is on, so this is read from the page
 * rather than from the context: what a flow gets is the storage of the site
 * it is looking at.
 */
const readStorage = (page, type) => page.evaluate((kind) => {
  // This runs in the browser, not in node: `globalThis` is the window there,
  // and is what keeps the DOM out of this package's types
  const scope = globalThis as any;
  const store = kind === 'session' ? scope.sessionStorage : scope.localStorage;
  const entries = {};
  for (let index = 0; index < store.length; index++) {
    const key = store.key(index);
    entries[key] = store.getItem(key);
  }
  return entries;
}, type === 'session' ? 'session' : 'local');

/**
 * What the page keeps in local or session storage, as the yaml asked for it.
 *
 * @param {Object} page - The page whose origin owns the storage
 * @param {Object} parameters - Output key -> what to take, i.e.
 *   `{ key, type, json, output, regex }`. A key with no `key`
 *   collects the whole store. `json` takes a path out of a value the
 *   application stored as JSON -- `json: true` parses it whole.
 */
const collectStorage = async (page, parameters) => {
  const stores = {};
  const results = {};

  for (const outputKey in parameters) {
    const { key, type = 'local', json, output, regex } = parameters[outputKey] || {};

    // One read per store, however many keys the step asks for
    if (!stores[type]) {stores[type] = (await readStorage(page, type)) || {};}

    const store = stores[type];

    if (!key) {
      results[outputKey] = store;
      continue;
    }

    let raw = store[key];

    debug('Storage "%s": %s storage key "%s" is %s', outputKey, type, key, raw === undefined ? 'not set' : 'set');

    if (raw === undefined || raw === null) {
      results[outputKey] = null;
      continue;
    }

    if (json) {
      try {
        const parsed = JSON.parse(raw);
        raw = json === true ? parsed : at(parsed, json);
      }
      catch (ex) {
        // A value that is not JSON is not an error worth stopping a flow for:
        // the step says so and the assertion on it fails
        debug('Storage key "%s" is not JSON: %s', key, ex.message);
        raw = null;
      }
    }

    // A string is formatted like a scrape -- trimmed, and cast when the yaml
    // says so. What `json` pulled out of a stored object already has a type
    // of its own, and keeps it unless the yaml asks for another one.
    results[outputKey] = typeof raw === 'string' || output || regex
      ? formatValue(raw, output, regex)
      : raw;
  }

  return results;
};

/**
 * Given a list of steps, return a list of steps with unique ids
 * 
 * @param {*} steps 
 * @returns 
 */
const buildSteps = (steps) => {
  // Add "id" property to each step with "applciation.method" as the value
  steps = steps.map((step, _index) => {
    if (typeof step === 'string') {return { id: `${step}`, method: step };}
    if (step.slug) {return { ...step, id: step.slug };}

    const stepIdParts = [
      step.method
    ];

    return {
      id: stepIdParts.filter(Boolean).join('-'),
      ...step
    };
  });

  // ids must be unique. If one is not unique, add a number to it
  const ids = steps.map(step => step.id);
  const uniqueIds = [...new Set(ids)];
  if (ids.length !== uniqueIds.length) {
    steps = steps.map((step, index) => {
      if (ids.filter(id => id === step.id).length === 1) {return step;}
      return { id: `${step.id}-${index}`, ...step };
    });
  }
  return steps;
};

const buildData = (data, vars, _index) => {
  const {
    steps,
    ...rest
  } = vars;

  // Convert each step into a property in a json object
  const stepData = steps.reduce((acc, step) => {
    acc[step.id] = step;
    return acc;
  }, {});

  data = replacer.json(JSON.stringify(data), Object.assign({}, rest, { steps: stepData }));

  return data;
};

/**
 * What a run was asked to capture -- `screenshot`, `video`, `gif` and
 * `devtools`, each off, on or on-failure -- from the most specific place that
 * says so to the
 * least: the argument given to `run`, the flow step or, failing that, the
 * flow's frontmatter (the runner puts whichever spoke on the context), and
 * finally the application's env file, which is where an environment says
 * "here, everything is recorded".
 *
 * The same order `session` is read in, for the same reason: the nearer
 * something is to the step, the more it knows about it.
 *
 * @throws When one of them holds something that is not a mode -- before any
 *         browser is opened, so the step fails saying what is wrong with it
 */
const captureModes = (ctx, options): Record<attachments.CaptureKind, attachments.CaptureMode> => {
  const env = (ctx && ctx.env) || {};

  return attachments.CAPTURE_KINDS.reduce((modes, kind) => {
    modes[kind] = attachments.resolveMode(kind, [
      options && options[kind],
      ctx && ctx[kind],
      env[attachments.ENV[kind]]
    ]);
    return modes;
  }, {} as Record<attachments.CaptureKind, attachments.CaptureMode>);
};

/** Whether a capture is kept come what may, or only for a step that fails. */
const keptWhen = (mode: attachments.CaptureMode) => (mode === 'on' ? 'always' : 'on-failure');

/**
 * Video is encoded by an ffmpeg playwright downloads next to the browsers.
 * It comes with any of them, so it is only missing where the browsers were
 * brought in some other way -- and then playwright says so in the words of a
 * missing browser, which is why this is asked first.
 */
const isMissingFfmpegError = (ex) => {
  const message = String((ex && ex.message) || ex || '');

  return message.includes('Video rendering requires ffmpeg')
    || (message.includes('ffmpeg') && message.includes('Executable doesn\'t exist'));
};

/** How long a screenshot of a page that just failed is waited for. */
const FAILURE_SCREENSHOT_TIMEOUT = 5000;

/** The widest, or tallest, a video is recorded at. */
const MAX_VIDEO_SIDE = 1280;

/**
 * Take a picture of the page for the run to keep.
 *
 * This is the capture nobody wrote down as a step -- the page as the script
 * left it, the page at the moment it broke -- so it is never what fails one:
 * a page that will not be photographed is said and passed over.
 *
 * @returns {Promise<Object|null>} The attachment, or null when there is none
 */
const shoot = async (page, collector: attachments.Collector | null, { name, when, timeout }: {
  name: string;
  when: 'always' | 'on-failure';
  timeout?: number;
}) => {
  const file = collector ? collector.file({ name, ext: 'png' }) : null;
  if (!collector || !file) { return null; }

  try {
    await page.screenshot({ path: file, type: 'png', ...(timeout ? { timeout } : {}) });
    return collector.add({ name, file, when });
  }
  catch (ex) {
    debug('Could not take the screenshot "%s": %s', name, ex.message);
    collector.discard(file);
    return null;
  }
};

/**
 * The size a page is recorded at: its own, so text stays legible, down to a
 * side of 1280 at most. Left to itself playwright scales everything to fit
 * 800, which turns a desktop page into something to squint at.
 */
const recordingSize = (page) => {
  const viewport = typeof page.viewportSize === 'function' ? page.viewportSize() : null;
  if (!viewport || !viewport.width || !viewport.height) { return undefined; }

  const scale = Math.min(1, MAX_VIDEO_SIDE / Math.max(viewport.width, viewport.height));

  return {
    width: Math.floor(viewport.width * scale),
    height: Math.floor(viewport.height * scale)
  };
};

/** What `startRecording` leaves for `stopRecording`. */
interface Recording {
  page: any;
  /** Where the video will be, when one is being recorded */
  video: string | null;
  /** The frames of the gif, when one was asked for */
  frames: ReturnType<typeof gif.recorder> | null;
}

/**
 * Start recording the page, for the video, the gif, or both.
 *
 * The page is recorded, not the context: a recording that starts and stops
 * with the script works the same on a browser opened for it and on one a
 * session has had open for three steps, and gives each step its own clip.
 * (Recording the context only writes its file when the context closes, which
 * for a session is the end of the flow.)
 *
 * The two have one source. Playwright encodes the video itself, with its
 * ffmpeg, and hands the same frames over for the gif -- which therefore needs
 * no ffmpeg at all, and is still made when the video cannot be.
 *
 * Never throws: a step is not failed for want of its recording.
 *
 * @returns {Promise<Recording|null>} Null when nothing is being recorded
 */
const startRecording = async (page, collector: attachments.Collector | null, capture): Promise<Recording | null> => {
  const wantsVideo = capture.video !== 'off';
  const wantsGif = capture.gif !== 'off';

  if (!collector || (!wantsVideo && !wantsGif)) { return null; }

  if (!page.screencast || typeof page.screencast.start !== 'function') {
    sayOnce('This browser cannot be recorded: no video or gif is kept.');
    return null;
  }

  const frames = wantsGif ? gif.recorder() : null;
  const size = recordingSize(page);

  let video = wantsVideo ? collector.file({ name: 'Video', ext: 'webm' }) : null;

  const start = (file: string | null) => page.screencast.start({
    ...(size ? { size } : {}),
    ...(file ? { path: file } : {}),
    ...(frames ? { onFrame: frame => frames.push(frame.data) } : {})
  });

  // A start that fails leaves the page convinced it is recording, and a page
  // that belongs to a session would refuse the next step's recording for it.
  // Stopping what never started is how it is told otherwise
  const giveUp = () => page.screencast.stop().catch(() => {});

  try {
    if (video || frames) { await start(video); }
  }
  catch (ex) {
    await giveUp();

    if (video) {
      collector.discard(video);
      video = null;
    }

    sayOnce(isMissingFfmpegError(ex)
      ? [
        'No video was recorded: ffmpeg, which playwright encodes it with, is not installed.',
        `Run "${browsers.command(['ffmpeg'])}" and run the flow again.`
      ].join(' ')
      : `No video was recorded: ${ex.message}`);

    // The gif never needed what the video was missing
    if (!frames) { return null; }

    try {
      await start(null);
    }
    catch (again) {
      await giveUp();
      sayOnce(`No gif was recorded: ${again.message}`);
      return null;
    }
  }

  if (!video && !frames) { return null; }

  return { page, video, frames };
};

/**
 * Stop the recording and hand the run what came of it.
 *
 * Stopping is what writes the video: until then it lives in the browser's
 * own scratch folder. So this comes before anything closes -- the page of a
 * browser that is gone has no recording left to save.
 *
 * The gif is only promised here. It is made once the step is over, and only
 * if it is going to be kept: see `helpers/gif`.
 */
const stopRecording = async (recording: Recording | null, collector: attachments.Collector | null, capture) => {
  if (!recording || !collector) { return; }

  const { page, video, frames } = recording;

  let saved = true;
  try {
    await page.screencast.stop();
  }
  catch (ex) {
    saved = false;
    // As above: whatever went wrong, the page must not be left recording
    await page.screencast.stop().catch(() => {});
    sayOnce(`The recording could not be saved: ${ex.message}`);
  }

  if (video) {
    if (saved) { collector.add({ name: 'Video', file: video, when: keptWhen(capture.video) }); }
    else { collector.discard(video); }
  }

  if (frames) {
    const taken = frames.take();

    if (taken.frames.length) {
      collector.defer({
        name: 'GIF',
        ext: 'gif',
        when: keptWhen(capture.gif),
        produce: file => gif.write(file, taken)
      });
    }
  }
};

/** What `startInspecting` leaves for `stopInspecting`. */
interface Inspecting {
  /** Where the video of DevTools is being written */
  file: string;
  recording: devtools.Recording;
}

/**
 * Start filming the browser's DevTools, for a step that asked for it.
 *
 * It is a film of its own, next to the one of the page and never part of
 * it: the two are drawn on different surfaces, and each recorder sees one.
 * Like the page's, it starts and stops with the script, so every step of a
 * session leaves its own clip.
 *
 * Never throws: a step is not failed for want of its recording.
 *
 * @param {Object|null} inspector - The browser's DevTools, when it has them
 * @param {string} panel - The panel to film, already checked
 * @returns {Promise<Inspecting|null>} Null when nothing is being filmed
 */
const startInspecting = async (
  inspector: devtools.Inspector | null,
  collector: attachments.Collector | null,
  capture,
  panel: string
): Promise<Inspecting | null> => {
  // No inspector is a browser without DevTools, and why was said when it was opened
  if (!inspector || !collector || capture.devtools === 'off') { return null; }

  const file = collector.file({ name: 'DevTools', ext: 'webm' });
  if (!file) { return null; }

  try {
    return { file, recording: await devtools.record(inspector, file, { panel }) };
  }
  catch (ex) {
    collector.discard(file);
    sayOnce(`No DevTools video was recorded: ${ex.message}`);
    return null;
  }
};

/**
 * Stop filming DevTools and hand the run what came of it.
 *
 * Like the page's recording, this comes before anything closes: the frames
 * stop when the browser does, and ffmpeg is still writing the last of them.
 */
const stopInspecting = async (inspecting: Inspecting | null, collector: attachments.Collector | null, capture) => {
  if (!inspecting || !collector) { return; }

  const { file, recording } = inspecting;
  const problem: any = await recording.stop().catch(ex => ex);

  if (!problem) {
    collector.add({ name: 'DevTools', file, when: keptWhen(capture.devtools) });
    return;
  }

  collector.discard(file);

  // The one process that was never there is ffmpeg: it is asked for by path,
  // or by name where playwright has not downloaded its own
  sayOnce(problem.code === 'ENOENT'
    ? [
      'No DevTools video was recorded: ffmpeg, which it is encoded with, is not installed.',
      `Run "${browsers.command(['ffmpeg'])}" and run the flow again.`
    ].join(' ')
    : `The DevTools video could not be saved: ${problem.message}`);
};

/**
 * Run a browser flow.
 *
 * @param {Object} ctx - The application context. `ctx.session` is the session
 *                       the flow step asked for, and `ctx.closeSession` says
 *                       the step is the last one that needs it.
 * @param {string} yamlFile - The yaml file, relative to the application folder
 * @param {Object} stepParams - The parameters of the flow step
 * @param {Object} [options] - Overrides for what the step said
 * @param {string|false} [options.session] - Run on this session, or on a
 *                                           throw-away browser when false
 * @param {boolean} [options.closeSession] - Close the session when the run ends
 * @param {string|boolean} [options.screenshot] - off, on or on-failure: a
 *                         picture of the page as the script leaves it, and
 *                         of the page at the moment it breaks
 * @param {string|boolean} [options.video] - off, on or on-failure: a .webm
 *                         of the script, start to end
 * @param {string|boolean} [options.gif] - off, on or on-failure: the same,
 *                         as a .gif
 * @param {string|boolean} [options.devtools] - off, on or on-failure: a
 *                         .webm of the browser's DevTools while the script
 *                         ran. Chromium only
 * @param {string} [options.devtoolsPanel] - The panel of DevTools to film:
 *                         network unless something says otherwise
 *
 * What is captured goes to the run through `ctx.attachments`, which the
 * runner provides; called with a context that has none, nothing is kept. A
 * `screenshot` step of the yaml is a different matter: it is an instruction,
 * taken whatever the four above say.
 */
export const run = (ctx, yamlFile, stepParams, options: Record<string, any> = {}) => {
  const yamlPath = path.join(ctx.path, yamlFile);
  const yaml = fs.readFileSync(yamlPath, 'utf8');

  const flow = YAML.parse(yaml);
  const { keepOpen, browserType = 'chromium' } = flow;
  let { device, steps } = flow;

  // Which browser this run gets: a named one that outlives it, or its own
  const session = sessionName(ctx, flow, stepParams, options);

  // And whether this run is the one that ends the session
  const endSession = Boolean(
    options.closeSession !== undefined ? options.closeSession
      : ctx.closeSession !== undefined ? ctx.closeSession
        : flow.closeSession
  );

  steps = buildSteps(steps);

  // Validate device
  if (!device) {device = 'iPhone 11 Pro';}
  if (!devices[device]) {
    error(ctx, yamlFile, `Invalid device: ${device}`);
  }

  debug('Browser Type: %s', browserType);
  debug('Device: %s', device);

  // Validate browser type
  if (!BROWSER_TYPES[browserType]) {
    error(ctx, yamlFile, `Invalid browser type: ${browserType}. Supported types are: ${Object.keys(BROWSER_TYPES).join(', ')}`);
  }

  // Validate methods
  const methodNames = steps.map(step => step.method);
  const invalidMethods = methodNames.filter(method => !ALLOWED_METHODS.includes(method));
  if (invalidMethods.length) {
    error(ctx, yamlFile, `Invalid methods: ${invalidMethods.join(', ')}`);
  }

  return (async () => {
    // What this run captures. Settled before a browser is opened: a mode
    // that is not one fails the step here, saying so, rather than half way
    // through a script
    const capture = captureModes(ctx, options);

    // Where it goes: the run's, through the context. A run that is not
    // recorded -- or a call made outside of one -- has nowhere to keep
    // anything, and then nothing is captured at all
    const collector: attachments.Collector | null =
      ctx && ctx.attachments && ctx.attachments.enabled ? ctx.attachments : null;

    if (!collector && Object.values(capture).some(mode => mode !== 'off')) {
      sayOnce('Screenshots and recordings were asked for, but this run is not recorded: none are kept.');
    }

    // Which panel of DevTools is filmed, read the way the modes are and
    // refused as early: a panel that is not one fails the step before there
    // is a browser. Only where DevTools is filmed at all -- nobody is told
    // off for a word that would not have been used
    const films = Boolean(collector) && capture.devtools !== 'off';
    const panel = films
      ? devtools.resolvePanel([
        options.devtoolsPanel,
        ctx && ctx.devtoolsPanel,
        ((ctx && ctx.env) || {})[devtools.PANEL_ENV]
      ])
      : devtools.DEFAULT_PANEL;

    // A sessioned run browses in the browser the session already has open,
    // on the page the previous step left behind. Everything below is the
    // same either way: the steps cannot tell the difference.
    //
    // DevTools is the browser's from the moment it opens, so a session is
    // opened with them when any step of the flow is going to film them, not
    // only when this one does. A browser of its own lives for this step and
    // answers for this step alone.
    const { browser, context, page, inspector } = session
      ? await acquireSession(session, flow, browserType, device, {
        open: films || Boolean(collector && ctx && ctx.devtoolsWanted),
        film: films
      })
      : await openBrowser(flow, browserType, device, films);

    const recording = await startRecording(page, collector, capture);
    const inspecting = await startInspecting(inspector, collector, capture, panel);

    let failure: any = null;

    try {
      let currentStep = 0;

      for (const step of steps) {
        // Replace step values
        steps[currentStep] = buildData(steps[currentStep], {
          ctx,
          steps,
          parameters: stepParams,
          ...step.parameters || {}
        }, currentStep);

        const { method, parameters } = steps[currentStep];

        debug('Executing step %d: %s with parameters: %O', currentStep + 1, method, parameters);
        ctx.reporter.playwrightStep(ctx, method, parameters);
        
        switch (method) {
          case 'goto':
            debug('URL: Navigating to %s', parameters.url);
            await page.goto(parameters.url, { 
              waitUntil: parameters.waitUntil || 'networkidle',
              timeout: parameters.timeout || 30000 
            });
            break;
          case 'click':
            debug('Clicking on selector: %s', parameters.selector);
            await page.click(parameters.selector, { 
              button: parameters.button || 'left',
              clickCount: parameters.clickCount || 1,
              delay: parameters.delay,
              timeout: parameters.timeout
            });
            break;
          case 'type':
            debug('Typing in selector: %s', parameters.selector);
            await page.type(parameters.selector, parameters.text, {
              delay: parameters.delay,
              timeout: parameters.timeout
            });
            break;
          case 'fill':
            debug('Filling selector: %s with value', parameters.selector);
            await page.fill(parameters.selector, parameters.value, {
              timeout: parameters.timeout
            });
            break;
          case 'upload': {
            // What a page offers as a button is an `<input type="file">` the
            // stylesheet hides, and a hidden element is one nothing can be
            // clicked into: the file goes on the input itself, which is what
            // makes the page believe somebody picked it in the dialog.
            //
            // A path is read the way the yaml was -- from the application
            // folder -- so a script names the file next to it rather than
            // wherever the run happens to have been started from.
            const files = (Array.isArray(parameters.files) ? parameters.files
              : [parameters.files || parameters.file])
              .filter(Boolean)
              .map(file => path.isAbsolute(file) ? file : path.join(ctx.path, file));

            // Thrown rather than exited on: a file that is not there is the
            // run's own failure, and the flow has to be able to report it
            files.forEach(file => {
              if (!fs.existsSync(file)) {
                throw new Error(`Error in ${yamlFile}: upload file not found: ${file}`);
              }
            });

            debug('Uploading %o to selector: %s', files, parameters.selector);
            await page.setInputFiles(parameters.selector, files, {
              timeout: parameters.timeout
            });
            break;
          }
          case 'press':
            debug('Pressing key %s on selector: %s', parameters.key, parameters.selector);
            await page.press(parameters.selector, parameters.key, {
              delay: parameters.delay,
              timeout: parameters.timeout
            });
            break;
          case 'hover':
            debug('Hovering over selector: %s', parameters.selector);
            await page.hover(parameters.selector, {
              position: parameters.position,
              timeout: parameters.timeout
            });
            break;
          case 'dragAndDrop':
            debug('Dragging from %s to %s', parameters.source, parameters.target);
            await page.dragAndDrop(parameters.source, parameters.target, {
              force: parameters.force,
              timeout: parameters.timeout
            });
            break;
          case 'selectOption':
            debug('Selecting option in selector: %s', parameters.selector);
            await page.selectOption(parameters.selector, parameters.values, {
              timeout: parameters.timeout
            });
            break;
          case 'check':
            debug('Checking selector: %s', parameters.selector);
            await page.check(parameters.selector, {
              position: parameters.position,
              timeout: parameters.timeout
            });
            break;
          case 'dblclick':
            debug('Double clicking on selector: %s', parameters.selector);
            await page.dblclick(parameters.selector, {
              button: parameters.button || 'left',
              delay: parameters.delay,
              timeout: parameters.timeout
            });
            break;
          case 'focus':
            debug('Focusing selector: %s', parameters.selector);
            await page.focus(parameters.selector, {
              timeout: parameters.timeout
            });
            break;
          case 'uncheck':
            debug('Unchecking selector: %s', parameters.selector);
            await page.uncheck(parameters.selector, {
              position: parameters.position,
              timeout: parameters.timeout
            });
            break;
          case 'evaluate':
            await page.evaluate(parameters.pageFunction, parameters.arg);
            break;
          case 'keyboard':
            await page.keyboard[parameters.action](...(parameters.args || []));
            break;
          case 'mouse':
            await page.mouse[parameters.action](...(parameters.args || []));
            break;
          case 'waitForTimeout':
            await page.waitForTimeout(parameters.time);
            break;
          case 'waitForSelector':
            debug('Waiting for selector: %s', parameters.selector);
            await page.waitForSelector(parameters.selector);
            break;
          case 'assertTitle':
            assert(await page.title() === parameters.title);
            break;
          case 'screenshot': {
            // A picture somebody asked for at this point of the script. It
            // goes to the run, where the report shows it the moment it is
            // taken -- and, for the scripts written before there was a run to
            // keep it in, to the `path` they name as well.
            const wanted = parameters || {};
            const asked = String(wanted.type || path.extname(String(wanted.path || '')).slice(1)).toLowerCase();
            const type = asked === 'jpeg' || asked === 'jpg' ? 'jpeg' : 'png';
            const name = String(wanted.name || 'Screenshot');

            const file = collector ? collector.file({ name, ext: type === 'jpeg' ? 'jpg' : 'png' }) : null;
            const destination = file || wanted.path;

            if (!destination) {
              debug('Nowhere to keep the screenshot "%s": this run is not recorded', name);
              break;
            }

            // Unlike the pictures a flow's `screenshot` setting takes, this
            // one is a step: when it cannot be taken -- the element it names
            // is not there -- the script has failed like at any other step
            try {
              await (wanted.selector ? page.locator(wanted.selector) : page).screenshot({
                path: destination,
                type,
                ...(wanted.selector ? {} : { fullPage: Boolean(wanted.fullPage) }),
                ...(type === 'jpeg' && wanted.quality !== undefined ? { quality: wanted.quality } : {}),
                ...(wanted.timeout ? { timeout: wanted.timeout } : {})
              });
            }
            catch (ex) {
              if (collector && file) {collector.discard(file);}
              throw ex;
            }

            if (collector && file) {
              if (wanted.path) {
                fs.mkdirSync(path.dirname(path.resolve(wanted.path)), { recursive: true });
                fs.copyFileSync(file, wanted.path);
              }
              collector.add({ name, file });
            }
            break;
          }
          case 'waitForInput':
            process.stdout.write(colors.yellow.bold('      Enter an input and press enter to continue: '));
            await new Promise<void>(resolve => process.stdin.once('data', (key) => {
              const input = key.toString().trim().replace('\n', '');
              steps[currentStep].result = { input };
              resolve();
            }));
            break;
          case 'scrape': {
            const results = {};
            for (const key in parameters) {
              const { selector, output, regex } = parameters[key];
              debug('Scraping selector: %s for key: %s', selector, key);
              const elements = await page.$$(selector);
              results[key] = await formatScrapeResult(elements, output, regex);
            }
            debug('Scrape results: %O', results);
            steps[currentStep].result = results;
            break;
          }
          case 'cookies': {
            const results = await collectCookies(context, parameters);
            debug('Cookie results: %O', results);
            steps[currentStep].result = results;
            break;
          }
          case 'storage': {
            const results = await collectStorage(page, parameters);
            debug('Storage results: %O', results);
            steps[currentStep].result = results;
            break;
          }
          default:
            break;
        }

        currentStep++;
      }

      // The page as the script left it. For `on-failure` it is taken all the
      // same and held: the script going through is not the step passing --
      // its `test` has yet to look at what came back, and by then the
      // browser is gone
      if (capture.screenshot !== 'off') {
        await shoot(page, collector, { name: 'End of step', when: keptWhen(capture.screenshot) });
      }
    }
    catch (error) {
      debug('Flow execution failed: %s', error.message);
      failure = error;

      // The page at the moment it broke -- not waited for long: a page that
      // hung is why some scripts fail, and it will not answer this either
      if (capture.screenshot !== 'off') {
        await shoot(page, collector, {
          name: 'Failure',
          when: keptWhen(capture.screenshot),
          timeout: FAILURE_SCREENSHOT_TIMEOUT
        });
      }
    }

    // Before anything closes: stopping is what saves the video
    await stopRecording(recording, collector, capture);
    await stopInspecting(inspecting, collector, capture);

    // Teardown. A script that failed closes its browser like one that did
    // not: what there was to see is in the screenshot and the recording now,
    // and a browser left behind is one nobody is going to close.
    try {
      if (session) {
        // The browser belongs to the session, not to this run: it closes when
        // the step says so, or when the runner ends the flow -- which is what
        // a step that failed is about to make happen
        if (endSession && !failure) {
          await closeSession(session);
        } else {
          debug('Leaving session "%s" open for the next step', session);
        }
      } else if (!keepOpen) {
        debug('Closing browser context and browser');
        await context.close();
        await browser.close();
      } else {
        debug('Keeping browser open as requested');
      }
    }
    catch (ex) {
      // The step already has a reason to fail: it is the one worth reading
      if (!failure) {throw ex;}
      debug('Could not close the browser after the failure: %s', ex.message);
    }

    if (failure) {throw failure;}

    // Everything the run picked up off the browser, in one object: what
    // `scrape` read off the page, and what `cookies` and `storage` read out
    // of the browser itself. It is the body of the step, so a flow asserts
    // on it with `test.body` and keeps what it wants with the step's
    // `memory` mapping -- nothing here reaches the flow memory on its own.
    const allScrappedData = steps
      .filter(step => HARVESTING_METHODS.includes(step.method))
      .map(step => step.result)
      .reduce((acc, result) => Object.assign(acc, result), {});

    debug('Flow completed successfully. Harvested data: %O', allScrappedData);

    return [null, null, allScrappedData];
  })();
};
