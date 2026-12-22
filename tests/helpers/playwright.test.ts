jest.mock('yargs-parser', () => () => ({}));

// A fake browser: every page method is a spy, so the whole step switch can be
// driven without launching anything.
const page: any = {};
const context: any = {};
const browser: any = {};

const PAGE_METHODS = [
  'goto', 'click', 'type', 'fill', 'press', 'hover', 'dragAndDrop', 'selectOption',
  'check', 'uncheck', 'dblclick', 'focus', 'waitForSelector', 'waitForTimeout',
  'screenshot', 'evaluate', 'title', 'route', 'on', '$$', 'setInputFiles'
];

/** What the fake browser keeps in local and session storage. */
const storage: any = { local: {}, session: {} };

/** What the fake page is recording, between a `screencast.start` and its `stop`. */
let recordingNow: any = null;

const resetBrowser = () => {
  PAGE_METHODS.forEach(m => { page[m] = jest.fn().mockResolvedValue(undefined); });

  // A screenshot is a file: whoever asked for one finds it where they said
  page.screenshot = jest.fn(async (options: any = {}) => {
    if (options.path) { require('fs').writeFileSync(options.path, 'png'); }
  });
  page.locator = jest.fn(() => ({
    screenshot: jest.fn(async (options: any = {}) => {
      if (options.path) { require('fs').writeFileSync(options.path, 'element'); }
    })
  }));
  page.viewportSize = jest.fn(() => ({ width: 1280, height: 720 }));

  // And so is a video, but only once the recording is stopped -- which is
  // exactly what the real thing does, and what the order of things relies on
  recordingNow = null;
  page.screencast = {
    start: jest.fn(async (options: any = {}) => { recordingNow = options; }),
    stop: jest.fn(async () => {
      if (recordingNow && recordingNow.path) { require('fs').writeFileSync(recordingNow.path, 'webm'); }
      recordingNow = null;
    })
  };
  page.title = jest.fn().mockResolvedValue('Expected title');
  page.$$ = jest.fn().mockResolvedValue([{ textContent: jest.fn().mockResolvedValue(' 42 items ') }]);
  page.on = jest.fn();
  page.keyboard = { press: jest.fn().mockResolvedValue(undefined) };
  page.mouse = { move: jest.fn().mockResolvedValue(undefined) };

  storage.local = {};
  storage.session = {};
  // The helper hands `page.evaluate` a function meant for the browser and the
  // store to read; there is no browser here, so the fake answers with the
  // store itself
  page.evaluate = jest.fn((_fn: any, kind: any) => Promise.resolve(storage[kind] || {}));

  context.newPage = jest.fn().mockResolvedValue(page);
  context.route = jest.fn().mockResolvedValue(undefined);
  context.close = jest.fn().mockResolvedValue(undefined);
  context.cookies = jest.fn().mockResolvedValue([]);

  browser.newContext = jest.fn().mockResolvedValue(context);
  browser.close = jest.fn().mockResolvedValue(undefined);
};

const launch = jest.fn((..._args: any[]) => Promise.resolve(browser));

jest.mock('playwright', () => ({
  chromium: { launch: (options: any) => launch(options) },
  firefox: { launch: (options: any) => launch(options) },
  webkit: { launch: (options: any) => launch(options) },
  devices: {
    'iPhone 11 Pro': { viewport: { width: 375, height: 812 }, userAgent: 'iPhone' },
    'Desktop Chrome': { viewport: { width: 1280, height: 720 }, userAgent: 'Chrome' }
  }
}));

// The browser's DevTools, which only a real Chromium has: reaching them and
// filming them are spies here. What a launch needs to have them, and which
// panel a step means, are the real thing -- the first told that every browser
// is on the machine, which is the one question it would ask of it.
const inspector: any = { send: jest.fn(), evaluate: jest.fn(), on: jest.fn() };
const openDevtools = jest.fn((..._args: any[]): Promise<any> => Promise.resolve(inspector));
const recordDevtools = jest.fn();
const chromiumInstalled = jest.fn((..._args: any[]) => true);

jest.mock('../../src/helpers/devtools', () => {
  const actual = jest.requireActual('../../src/helpers/devtools');

  return {
    ...actual,
    launchOptions: (options: any) => actual.launchOptions(options, { installed: chromiumInstalled }),
    open: (browserGiven: any) => openDevtools(browserGiven),
    record: (...args: any[]) => recordDevtools(...args)
  };
});

import fs from 'fs';
import os from 'os';
import path from 'path';
import YAML from 'yaml';

import jpeg from 'jpeg-js';

import * as playwright from '../../src/helpers/playwright';
import * as attachments from '../../src/helpers/attachments';

const CTX_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-'));

const ctx = () => ({
  path: CTX_DIR,
  env: {},
  reporter: { playwrightStep: jest.fn() }
});

/** Write a browser flow to the context folder and return its file name. */
const writeFlow = (flow: any) => {
  const file = `flow-${Math.random().toString(36).slice(2)}.yaml`;
  fs.writeFileSync(path.join(CTX_DIR, file), YAML.stringify(flow), 'utf8');
  return file;
};

/** Write a browser flow and run it. */
const run = (flow: any, stepParams: any = {}, context: any = ctx()) =>
  playwright.run(context, writeFlow(flow), stepParams);

/** What the fake DevTools recording does when it is stopped: null is "the file is there". */
let devtoolsStops: () => Promise<Error | null> = async () => null;

beforeEach(() => {
  jest.clearAllMocks();
  resetBrowser();

  openDevtools.mockImplementation(() => Promise.resolve(inspector));
  chromiumInstalled.mockImplementation(() => true);

  // A film of DevTools is a file too, and like the page's it is only there
  // once the recording was stopped
  devtoolsStops = async () => null;
  recordDevtools.mockImplementation(async (_inspector: any, file: string) => ({
    stop: jest.fn(async () => {
      const problem = await devtoolsStops();
      if (!problem) { fs.writeFileSync(file, 'devtools'); }
      return problem;
    })
  }));
});

afterAll(() => fs.rmSync(CTX_DIR, { recursive: true, force: true }));

describe('playwright.run - setup', () => {
  test('launches the default browser and device', async () => {
    await run({ steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] });

    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ headless: false, timeout: 30000 }));
    expect(browser.newContext).toHaveBeenCalledWith(expect.objectContaining({
      locale: 'en-US', timezoneId: 'Europe/Brussels'
    }));
  });

  test('honours an explicit browser type and device', async () => {
    await run({
      browserType: 'firefox',
      device: 'Desktop Chrome',
      steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }]
    });
    expect(launch).toHaveBeenCalled();
  });

  test('launch options are merged over the defaults', async () => {
    await run({
      launchOptions: { headless: true, timeout: 5000 },
      steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }]
    });
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ headless: true, timeout: 5000 }));
  });

  test('a missing browser binary is reported as an install to run', async () => {
    launch.mockRejectedValueOnce(new Error(
      'browserType.launch: Executable doesn\'t exist at /root/.cache/ms-playwright/chromium/chrome'
    ));

    await expect(run({ steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] }))
      .rejects.toThrow(/npx playwright install chromium/);
  });

  test('the browser that is missing is the one named in the error', async () => {
    launch.mockRejectedValueOnce(new Error('Please run the following command: npx playwright install'));

    await expect(run({ browserType: 'firefox', steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] }))
      .rejects.toThrow(/The firefox browser is not installed/);
  });

  test('any other launch failure is left alone', async () => {
    launch.mockRejectedValueOnce(new Error('no display'));

    await expect(run({ steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] }))
      .rejects.toThrow('no display');
  });

  test('context options are merged too', async () => {
    await run({
      contextOptions: { locale: 'fr-BE' },
      steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }]
    });
    expect(browser.newContext).toHaveBeenCalledWith(expect.objectContaining({ locale: 'fr-BE' }));
  });

  test('the page loads everything it asks for, images included', async () => {
    // It used to refuse every .jpg, which is a page nobody ever saw -- and
    // not one to take a picture of
    await run({ steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] });
    expect(context.route).not.toHaveBeenCalled();
  });

  test('closes the browser when the flow ends', async () => {
    await run({ steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] });
    expect(context.close).toHaveBeenCalled();
    expect(browser.close).toHaveBeenCalled();
  });

  test('keepOpen leaves the browser running', async () => {
    await run({ keepOpen: true, steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] });
    expect(browser.close).not.toHaveBeenCalled();
  });

  test('an unknown device is fatal', async () => {
    await run({ device: 'Nokia 3310', steps: [{ method: 'goto', parameters: { url: 'https://x' } }] })
      .catch(() => {});
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Invalid device'));
    expect(process.exit).toHaveBeenCalledWith(9);
  });

  test('an unknown browser type is fatal', async () => {
    await run({ browserType: 'netscape', steps: [{ method: 'goto', parameters: { url: 'https://x' } }] })
      .catch(() => {});
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Invalid browser type'));
  });

  test('an unsupported method is fatal', async () => {
    await run({ steps: [{ method: 'teleport', parameters: {} }] });
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Invalid methods: teleport'));
  });

  test('a failure inside the run rejects', async () => {
    page.goto = jest.fn().mockRejectedValue(new Error('net down'));
    await expect(run({ steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }] }))
      .rejects.toThrow('net down');
  });
});

describe('playwright.run - steps', () => {
  const single = (method: string, parameters: any = {}) => run({ steps: [{ method, parameters }] });

  test('goto passes waitUntil and timeout', async () => {
    await single('goto', { url: 'https://x.test' });
    expect(page.goto).toHaveBeenCalledWith('https://x.test', { waitUntil: 'networkidle', timeout: 30000 });
  });

  test('goto honours explicit options', async () => {
    await single('goto', { url: 'https://x.test', waitUntil: 'load', timeout: 1000 });
    expect(page.goto).toHaveBeenCalledWith('https://x.test', { waitUntil: 'load', timeout: 1000 });
  });

  test('click defaults the button and count', async () => {
    await single('click', { selector: '#go' });
    expect(page.click).toHaveBeenCalledWith('#go', expect.objectContaining({ button: 'left', clickCount: 1 }));
  });

  test('the simple selector-driven methods', async () => {
    await single('type', { selector: '#a', text: 'hello' });
    expect(page.type).toHaveBeenCalledWith('#a', 'hello', expect.any(Object));

    await single('fill', { selector: '#a', value: 'v' });
    expect(page.fill).toHaveBeenCalledWith('#a', 'v', expect.any(Object));

    await single('press', { selector: '#a', key: 'Enter' });
    expect(page.press).toHaveBeenCalledWith('#a', 'Enter', expect.any(Object));

    await single('hover', { selector: '#a' });
    expect(page.hover).toHaveBeenCalled();

    await single('check', { selector: '#a' });
    expect(page.check).toHaveBeenCalled();

    await single('uncheck', { selector: '#a' });
    expect(page.uncheck).toHaveBeenCalled();

    await single('dblclick', { selector: '#a' });
    expect(page.dblclick).toHaveBeenCalled();

    await single('focus', { selector: '#a' });
    expect(page.focus).toHaveBeenCalled();

    await single('waitForSelector', { selector: '#a' });
    expect(page.waitForSelector).toHaveBeenCalledWith('#a');

    await single('waitForTimeout', { time: 100 });
    expect(page.waitForTimeout).toHaveBeenCalledWith(100);

    const legacy = path.join(CTX_DIR, 'a.png');
    await single('screenshot', { path: legacy });
    expect(page.screenshot).toHaveBeenCalledWith({ path: legacy, type: 'png', fullPage: false });
  });

  test('dragAndDrop and selectOption', async () => {
    await single('dragAndDrop', { source: '#a', target: '#b' });
    expect(page.dragAndDrop).toHaveBeenCalledWith('#a', '#b', expect.any(Object));

    await single('selectOption', { selector: '#s', values: ['x'] });
    expect(page.selectOption).toHaveBeenCalledWith('#s', ['x'], expect.any(Object));
  });

  test('upload puts the file on the input, from the application folder', async () => {
    fs.writeFileSync(path.join(CTX_DIR, 'boxcfg.xml'), '<config/>', 'utf8');

    await single('upload', { selector: 'input[type="file"]', file: 'boxcfg.xml' });
    expect(page.setInputFiles).toHaveBeenCalledWith(
      'input[type="file"]',
      [path.join(CTX_DIR, 'boxcfg.xml')],
      expect.any(Object)
    );
  });

  test('upload takes an absolute path and a list of them', async () => {
    const absolute = path.join(CTX_DIR, 'boxcfg.xml');
    fs.writeFileSync(absolute, '<config/>', 'utf8');

    await single('upload', { selector: '#f', files: [absolute, 'boxcfg.xml'] });
    expect(page.setInputFiles).toHaveBeenCalledWith('#f', [absolute, absolute], expect.any(Object));
  });

  test('upload rejects when the file is not there', async () => {
    await expect(single('upload', { selector: '#f', file: 'missing.xml' }))
      .rejects.toThrow(/upload file not found/);
  });

  test('evaluate runs the expression', async () => {
    await single('evaluate', { expression: '1 + 1' });
    expect(page.evaluate).toHaveBeenCalled();
  });

  test('keyboard and mouse forward to their namespaces', async () => {
    await single('keyboard', { action: 'press', args: ['Enter'] });
    expect(page.keyboard.press).toHaveBeenCalledWith('Enter');

    await single('mouse', { action: 'move', args: [1, 2] });
    expect(page.mouse.move).toHaveBeenCalledWith(1, 2);
  });

  test('keyboard and mouse tolerate missing args', async () => {
    await single('keyboard', { action: 'press' });
    expect(page.keyboard.press).toHaveBeenCalledWith();
  });

  test('assertTitle passes when the page title matches', async () => {
    await expect(run({
      steps: [{ method: 'assertTitle', parameters: { title: 'Expected title' } }]
    })).resolves.toBeDefined();
  });

  test('assertTitle fails the run when the title differs', async () => {
    await expect(run({
      steps: [{ method: 'assertTitle', parameters: { title: 'Something else' } }]
    })).rejects.toBeDefined();
  });

  test('every step is announced to the reporter', async () => {
    const context = ctx();
    await run({
      steps: [
        { method: 'goto', parameters: { url: 'https://x.test' } },
        { method: 'click', parameters: { selector: '#a' } }
      ]
    }, {}, context);

    expect(context.reporter.playwrightStep).toHaveBeenCalledTimes(2);
  });
});

describe('playwright.run - scraping', () => {
  test('collects scraped values into the result', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { total: { selector: '#total', output: 'string' } } }]
    });
    expect(scraped).toEqual({ total: '42 items' });
  });

  test('a number output strips everything but digits', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { total: { selector: '#total', output: 'number' } } }]
    });
    expect(scraped.total).toBe(42);
  });

  test('a boolean output recognises the truthy words', async () => {
    page.$$ = jest.fn().mockResolvedValue([{ textContent: jest.fn().mockResolvedValue('yes') }]);
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { flag: { selector: '#f', output: 'boolean' } } }]
    });
    expect(scraped.flag).toBe(true);
  });

  test('a date output is normalised to ISO', async () => {
    page.$$ = jest.fn().mockResolvedValue([{ textContent: jest.fn().mockResolvedValue('2026-01-15') }]);
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { when: { selector: '#d', output: 'date' } } }]
    });
    expect(scraped.when).toContain('2026-01-15');
  });

  test('a regex narrows the scraped text', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { n: { selector: '#t', output: 'string', regex: '\\d+' } } }]
    });
    expect(scraped.n).toBe('42');
  });

  test('a regex that does not match yields null', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { n: { selector: '#t', output: 'string', regex: 'zzz' } } }]
    });
    expect(scraped.n).toBeNull();
  });

  test('array outputs are not supported yet', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { n: { selector: '#t', output: 'string[]' } } }]
    });
    expect(scraped.n).toBe('not supported yet');
  });

  test('the output defaults to string', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'scrape', parameters: { n: { selector: '#t' } } }]
    });
    expect(scraped.n).toBe('42 items');
  });

  test('a flow with no scrape steps returns an empty object', async () => {
    const [, , scraped]: any = await run({
      steps: [{ method: 'goto', parameters: { url: 'https://x.test' } }]
    });
    expect(scraped).toEqual({});
  });
});

describe('playwright.run - cookies', () => {
  const withCookies = (cookies: any[]) => {
    context.cookies = jest.fn().mockResolvedValue(cookies);
  };

  test('takes the value of a cookie by name', async () => {
    withCookies([{ name: 'connect.sid', value: 's:abc123', domain: 'acme.me', path: '/' }]);

    const [, , harvested]: any = await run({
      steps: [{ method: 'cookies', parameters: { sessionId: { name: 'connect.sid' } } }]
    });

    expect(harvested).toEqual({ sessionId: 's:abc123' });
  });

  test('a name written as a pattern matches a generated cookie', async () => {
    withCookies([{ name: 'csrf_a1b2', value: 'tok', domain: 'acme.me', path: '/' }]);

    const [, , harvested]: any = await run({
      steps: [{ method: 'cookies', parameters: { csrf: { name: '/^csrf_/' } } }]
    });

    expect(harvested.csrf).toBe('tok');
  });

  test('another field of the cookie can be asked for', async () => {
    withCookies([{ name: 'sid', value: 'v', domain: '.acme.me', path: '/', httpOnly: true }]);

    const [, , harvested]: any = await run({
      steps: [{ method: 'cookies', parameters: { where: { name: 'sid', field: 'domain' } } }]
    });

    expect(harvested.where).toBe('.acme.me');
  });

  test('the domain and the path narrow which cookie is taken', async () => {
    withCookies([
      { name: 'sid', value: 'other', domain: 'other.test', path: '/' },
      { name: 'sid', value: 'mine', domain: 'acme.me', path: '/app' }
    ]);

    const [, , harvested]: any = await run({
      steps: [{
        method: 'cookies',
        parameters: { sid: { name: 'sid', domain: 'acme.me', path: '/app' } }
      }]
    });

    expect(harvested.sid).toBe('mine');
  });

  test('a key with no name collects every cookie', async () => {
    withCookies([
      { name: 'a', value: '1', domain: 'acme.me', path: '/' },
      { name: 'b', value: '2', domain: 'acme.me', path: '/' }
    ]);

    const [, , harvested]: any = await run({
      steps: [{ method: 'cookies', parameters: { all: {} } }]
    });

    expect(harvested.all).toEqual({ a: '1', b: '2' });
  });

  test('a cookie that is not there is null, not an error', async () => {
    withCookies([]);

    const [, , harvested]: any = await run({
      steps: [{ method: 'cookies', parameters: { sessionId: { name: 'nope' } } }]
    });

    expect(harvested.sessionId).toBeNull();
  });

  test('output and regex format the cookie like a scrape', async () => {
    withCookies([{ name: 'count', value: 'items: 42', domain: 'acme.me', path: '/' }]);

    const [, , harvested]: any = await run({
      steps: [{
        method: 'cookies',
        parameters: { count: { name: 'count', output: 'number', regex: '\\d+' } }
      }]
    });

    expect(harvested.count).toBe(42);
  });
});

describe('playwright.run - storage', () => {
  test('takes a key out of local storage', async () => {
    storage.local = { 'auth.token': 'ey.jwt.value' };

    const [, , harvested]: any = await run({
      steps: [{ method: 'storage', parameters: { token: { key: 'auth.token' } } }]
    });

    expect(harvested).toEqual({ token: 'ey.jwt.value' });
  });

  test('session storage is asked for by type', async () => {
    storage.local = { where: 'local' };
    storage.session = { where: 'session' };

    const [, , harvested]: any = await run({
      steps: [{ method: 'storage', parameters: { where: { key: 'where', type: 'session' } } }]
    });

    expect(harvested.where).toBe('session');
  });

  test('a json path reaches into a stored object', async () => {
    storage.local = { 'auth.user': JSON.stringify({ id: 42, name: 'Ada' }) };

    const [, , harvested]: any = await run({
      steps: [{
        method: 'storage',
        parameters: { userId: { key: 'auth.user', json: 'id' } }
      }]
    });

    expect(harvested.userId).toBe(42);
  });

  test('json true parses the whole value', async () => {
    storage.local = { user: JSON.stringify({ id: 1 }) };

    const [, , harvested]: any = await run({
      steps: [{ method: 'storage', parameters: { user: { key: 'user', json: true } } }]
    });

    expect(harvested.user).toEqual({ id: 1 });
  });

  test('a value that is not json is null rather than a failed run', async () => {
    storage.local = { user: 'not json at all' };

    const [, , harvested]: any = await run({
      steps: [{ method: 'storage', parameters: { user: { key: 'user', json: 'id' } } }]
    });

    expect(harvested.user).toBeNull();
  });

  test('a key that is not set is null', async () => {
    storage.local = {};

    const [, , harvested]: any = await run({
      steps: [{ method: 'storage', parameters: { token: { key: 'auth.token' } } }]
    });

    expect(harvested.token).toBeNull();
  });

  test('a key with no storage key collects the whole store', async () => {
    storage.local = { a: '1', b: '2' };

    const [, , harvested]: any = await run({
      steps: [{ method: 'storage', parameters: { all: {} } }]
    });

    expect(harvested.all).toEqual({ a: '1', b: '2' });
  });

  test('the store is read once however many keys are asked for', async () => {
    storage.local = { a: '1', b: '2' };

    await run({
      steps: [{ method: 'storage', parameters: { a: { key: 'a' }, b: { key: 'b' } } }]
    });

    expect(page.evaluate).toHaveBeenCalledTimes(1);
  });

  test('scraped and harvested values land in the same body', async () => {
    storage.local = { 'auth.token': 'tok' };
    context.cookies = jest.fn().mockResolvedValue([
      { name: 'sid', value: 'abc', domain: 'acme.me', path: '/' }
    ]);

    const [, , harvested]: any = await run({
      steps: [
        { method: 'scrape', parameters: { total: { selector: '#total' } } },
        { method: 'cookies', parameters: { sid: { name: 'sid' } } },
        { method: 'storage', parameters: { token: { key: 'auth.token' } } }
      ]
    });

    expect(harvested).toEqual({ total: '42 items', sid: 'abc', token: 'tok' });
  });

  test('nothing harvested reaches the flow memory on its own', async () => {
    storage.local = { 'auth.token': 'tok' };

    const result: any = await run({
      steps: [{ method: 'storage', parameters: { token: { key: 'auth.token' } } }]
    });

    // Three elements, not four: what a step remembers is the flow's decision
    expect(result).toHaveLength(3);
  });
});

describe('playwright.run - step ids', () => {
  test('a bare string step is accepted and reaches the reporter', async () => {
    const context = ctx();
    // A string step carries no parameters. `screenshot` is the one method
    // that needs none: outside of a run it has nowhere to keep the picture,
    // and says nothing more about it
    await expect(run({ steps: ['screenshot'] }, {}, context)).resolves.toBeDefined();
    expect(context.reporter.playwrightStep).toHaveBeenCalledWith(context, 'screenshot', undefined);
    expect(page.screenshot).not.toHaveBeenCalled();
  });

  test('a method that does need parameters still fails without them', async () => {
    await expect(run({ steps: ['goto'] })).rejects.toThrow();
  });

  test('a slug is used as the id', async () => {
    await expect(run({
      steps: [{ slug: 'open-home', method: 'goto', parameters: { url: 'https://x.test' } }]
    })).resolves.toBeDefined();
  });

  test('repeated methods get distinct ids', async () => {
    await expect(run({
      steps: [
        { method: 'click', parameters: { selector: '#a' } },
        { method: 'click', parameters: { selector: '#b' } }
      ]
    })).resolves.toBeDefined();
    expect(page.click).toHaveBeenCalledTimes(2);
  });
});

describe('playwright.run - sessions', () => {
  // Sessions outlive a run by design, so every test has to hand its browser
  // back -- the next one gets fresh spies and would otherwise drive the old
  // ones through a session left behind here.
  afterEach(() => playwright.closeSessions({ force: true }));

  const goto = (url = 'https://x.test') => ({ method: 'goto', parameters: { url } });

  test('a named session is opened once and reused by the next run', async () => {
    await run({ session: 'shop', steps: [goto()] });
    await run({ session: 'shop', steps: [goto('https://x.test/cart')] });

    expect(launch).toHaveBeenCalledTimes(1);
    expect(browser.newContext).toHaveBeenCalledTimes(1);
    expect(context.newPage).toHaveBeenCalledTimes(1);
    // Both runs browsed, on the one page the session holds
    expect(page.goto).toHaveBeenCalledTimes(2);
  });

  test('without a session every run gets its own browser', async () => {
    await run({ steps: [goto()] });
    await run({ steps: [goto()] });

    expect(launch).toHaveBeenCalledTimes(2);
  });

  test('a sessioned run leaves the browser open', async () => {
    await run({ session: 'shop', steps: [goto()] });

    expect(context.close).not.toHaveBeenCalled();
    expect(browser.close).not.toHaveBeenCalled();
    expect(playwright.hasSession('shop')).toBe(true);
    expect(playwright.openSessions()).toEqual(['shop']);
  });

  test('the flow step names the session, through the context', async () => {
    await run({ steps: [goto()] }, {}, { ...ctx(), session: 'from-the-step' });

    expect(playwright.hasSession('from-the-step')).toBe(true);
  });

  test('the step parameters can name it too', async () => {
    await run({ steps: [goto()] }, { session: 'from-the-parameters' });

    expect(playwright.hasSession('from-the-parameters')).toBe(true);
  });

  test('the step wins over the yaml file', async () => {
    await run({ session: 'from-the-yaml', steps: [goto()] }, {}, { ...ctx(), session: 'from-the-step' });

    expect(playwright.openSessions()).toEqual(['from-the-step']);
  });

  test('session: false on the step asks for a throw-away browser', async () => {
    await run({ session: 'from-the-yaml', steps: [goto()] }, {}, { ...ctx(), session: false });

    expect(playwright.openSessions()).toEqual([]);
    expect(browser.close).toHaveBeenCalled();
  });

  test('closeSession ends the session when the run is done', async () => {
    await run({ session: 'shop', steps: [goto()] });
    await run({ session: 'shop', closeSession: true, steps: [goto()] });

    expect(browser.close).toHaveBeenCalled();
    expect(playwright.hasSession('shop')).toBe(false);
  });

  test('a step can end the session through the context', async () => {
    await run({ session: 'shop', steps: [goto()] });
    await run({ steps: [goto()] }, {}, { ...ctx(), session: 'shop', closeSession: true });

    expect(playwright.hasSession('shop')).toBe(false);
  });

  test('two runs asking at once share one browser', async () => {
    await Promise.all([
      run({ session: 'shop', steps: [goto()] }),
      run({ session: 'shop', steps: [goto()] })
    ]);

    expect(launch).toHaveBeenCalledTimes(1);
  });

  test('the next run keeps the browser the session was opened with', async () => {
    await run({ session: 'shop', browserType: 'chromium', steps: [goto()] });
    await run({ session: 'shop', browserType: 'firefox', steps: [goto()] });

    expect(launch).toHaveBeenCalledTimes(1);
  });

  test('a browser that fails to open leaves no session behind', async () => {
    launch.mockRejectedValueOnce(new Error('no display'));

    await expect(run({ session: 'shop', steps: [goto()] })).rejects.toThrow('no display');
    expect(playwright.hasSession('shop')).toBe(false);
  });

  test('scraping still returns what the run collected', async () => {
    const [, , scraped]: any = await run({
      session: 'shop',
      steps: [{ method: 'scrape', parameters: { total: { selector: '#total' } } }]
    });

    expect(scraped).toEqual({ total: '42 items' });
  });
});

describe('playwright.closeSessions', () => {
  afterEach(() => playwright.closeSessions({ force: true }));

  test('closes every open session and names them', async () => {
    await playwright.run(ctx(), writeFlow({ session: 'a', steps: [] }), {});
    await playwright.run(ctx(), writeFlow({ session: 'b', steps: [] }), {});

    await expect(playwright.closeSessions()).resolves.toEqual(['a', 'b']);
    expect(playwright.openSessions()).toEqual([]);
    expect(browser.close).toHaveBeenCalledTimes(2);
  });

  test('a session opened with keepOpen is left running', async () => {
    await playwright.run(ctx(), writeFlow({ session: 'a', keepOpen: true, steps: [] }), {});

    await playwright.closeSessions();

    expect(browser.close).not.toHaveBeenCalled();
    // Forgotten all the same: the flow that opened it is over
    expect(playwright.hasSession('a')).toBe(false);
  });

  test('force closes it anyway', async () => {
    await playwright.run(ctx(), writeFlow({ session: 'a', keepOpen: true, steps: [] }), {});

    await playwright.closeSessions({ force: true });

    expect(browser.close).toHaveBeenCalled();
  });

  test('closing a session nobody opened is not an error', async () => {
    await expect(playwright.closeSession('nope')).resolves.toBe(false);
  });
});

describe('playwright.run - what a run keeps', () => {
  // A run folder, a flow of one step and the collector the runner would have
  // made for it: the real one, because where the files end up and when they
  // are announced is half of what is being tested.
  let root: string;
  let flow: Record<string, any>;
  let collector: attachments.Collector;

  const stepDir = () => path.join(root, 'attachments', '01-shop', '01-browser-signin');
  const kept = () => (fs.existsSync(stepDir()) ? fs.readdirSync(stepDir()).sort() : []);
  const onStep = () => (flow.steps[0].attachments || []).map(item => item.name);

  /** The context of a step of a recorded run, asking for whatever `asks` says. */
  const recorded = (asks: Record<string, any> = {}) => ({ ...ctx(), attachments: collector, ...asks });

  const goto = { method: 'goto', parameters: { url: 'https://x.test' } };

  /** A frame of one colour, as the browser would hand it over. */
  const frame = (shade: number) => {
    const data = Buffer.alloc(16 * 16 * 4, shade);
    return { data: jpeg.encode({ data, width: 16, height: 16 }, 90).data };
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'pw-run-'));
    flow = { steps: [{ id: 'browser-signIn' }], reporter: { stepUpdate: jest.fn() } };
    collector = attachments.collector({
      flow,
      stepId: 'browser-signIn',
      stepIndex: 0,
      target: { runId: 'run-1', root, dir: 'attachments/01-shop' }
    });
  });

  afterEach(async () => {
    await playwright.closeSessions({ force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('the screenshot step', () => {
    test('goes to the run, and is on the step the moment it is taken', async () => {
      let seenWhileBrowsing: string[] = [];
      page.click = jest.fn(async () => { seenWhileBrowsing = onStep(); });

      await run({
        steps: [
          goto,
          { method: 'screenshot', parameters: { name: 'Order confirmed' } },
          { method: 'click', parameters: { selector: '#next' } }
        ]
      }, {}, recorded());

      expect(seenWhileBrowsing).toEqual(['Order confirmed']);
      expect(flow.reporter.stepUpdate).toHaveBeenCalledWith('browser-signIn');
      expect(flow.steps[0].attachments).toEqual([{
        name: 'Order confirmed',
        path: 'attachments/01-shop/01-browser-signin/01-order-confirmed.png',
        kind: 'image',
        contentType: 'image/png',
        size: 3
      }]);
      expect(page.screenshot).toHaveBeenCalledWith({
        path: path.join(stepDir(), '01-order-confirmed.png'),
        type: 'png',
        fullPage: false
      });
    });

    test('with no parameters at all is a picture called Screenshot', async () => {
      await run({ steps: [goto, 'screenshot'] }, {}, recorded());

      expect(onStep()).toEqual(['Screenshot']);
      expect(kept()).toEqual(['01-screenshot.png']);
    });

    test('takes the whole page, or a jpeg of a quality, when asked', async () => {
      await run({
        steps: [{
          method: 'screenshot',
          parameters: { name: 'Receipt', fullPage: true, type: 'jpeg', quality: 60, timeout: 2000 }
        }]
      }, {}, recorded());

      expect(page.screenshot).toHaveBeenCalledWith({
        path: path.join(stepDir(), '01-receipt.jpg'),
        type: 'jpeg',
        fullPage: true,
        quality: 60,
        timeout: 2000
      });
      expect(flow.steps[0].attachments[0]).toMatchObject({ kind: 'image', contentType: 'image/jpeg' });
    });

    test('quality means nothing to a png, and is not passed on', async () => {
      await run({ steps: [{ method: 'screenshot', parameters: { quality: 60 } }] }, {}, recorded());

      expect(page.screenshot.mock.calls[0][0]).not.toHaveProperty('quality');
    });

    test('of one element is taken of that element', async () => {
      await run({
        steps: [{ method: 'screenshot', parameters: { name: 'Basket', selector: '#basket', fullPage: true } }]
      }, {}, recorded());

      expect(page.locator).toHaveBeenCalledWith('#basket');
      expect(page.locator.mock.results[0].value.screenshot).toHaveBeenCalledWith({
        path: path.join(stepDir(), '01-basket.png'),
        type: 'png'
      });
      expect(page.screenshot).not.toHaveBeenCalled();
      expect(onStep()).toEqual(['Basket']);
    });

    test('a script that names a path still finds its file there, as well as in the run', async () => {
      const legacy = path.join(CTX_DIR, 'shots', 'home.jpg');

      await run({ steps: [{ method: 'screenshot', parameters: { path: legacy } }] }, {}, recorded());

      expect(fs.readFileSync(legacy, 'utf8')).toBe('png');
      // The file it asked for is a jpeg, so that is what was taken
      expect(kept()).toEqual(['01-screenshot.jpg']);
      expect(page.screenshot.mock.calls[0][0].type).toBe('jpeg');
    });

    test('that cannot be taken fails the script, and leaves nothing half written', async () => {
      page.screenshot = jest.fn().mockRejectedValue(new Error('page crashed'));

      await expect(run({ steps: [{ method: 'screenshot', parameters: { name: 'Gone' } }] }, {}, recorded()))
        .rejects.toThrow('page crashed');

      expect(kept()).toEqual([]);
      expect(flow.steps[0].attachments).toBeUndefined();
    });

    test('is taken whatever the flow said about screenshots', async () => {
      await run({ steps: ['screenshot'] }, {}, recorded({ screenshot: 'off' }));

      expect(onStep()).toEqual(['Screenshot']);
    });
  });

  describe('screenshot: on', () => {
    test('keeps the page as the script left it', async () => {
      await run({ steps: [goto] }, {}, recorded({ screenshot: 'on' }));

      expect(onStep()).toEqual(['End of step']);
      expect(kept()).toEqual(['01-end-of-step.png']);
      expect(page.screenshot.mock.invocationCallOrder[0]).toBeGreaterThan(page.goto.mock.invocationCallOrder[0]);
      expect(page.screenshot.mock.invocationCallOrder[0]).toBeLessThan(context.close.mock.invocationCallOrder[0]);
    });

    test('keeps the page at the moment the script broke, and fails with what broke it', async () => {
      page.click = jest.fn().mockRejectedValue(new Error('no such button'));

      await expect(run({ steps: [goto, { method: 'click', parameters: { selector: '#pay' } }] }, {}, recorded({ screenshot: true })))
        .rejects.toThrow('no such button');

      expect(onStep()).toEqual(['Failure']);
      // Not waited for long: a page that hung will not answer this either
      expect(page.screenshot).toHaveBeenCalledWith(expect.objectContaining({ timeout: 5000 }));
    });

    test('a page that will not be photographed does not hide why the script failed', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));
      page.screenshot = jest.fn().mockRejectedValue(new Error('Timeout 5000ms exceeded'));

      await expect(run({ steps: [goto] }, {}, recorded({ screenshot: 'on' }))).rejects.toThrow('net down');

      expect(kept()).toEqual([]);
    });

    test('nor does it fail a script that went through', async () => {
      page.screenshot = jest.fn().mockRejectedValue(new Error('target closed'));

      await expect(run({ steps: [goto] }, {}, recorded({ screenshot: 'on' }))).resolves.toBeDefined();
      expect(flow.steps[0].attachments).toBeUndefined();
    });
  });

  describe('screenshot: on-failure', () => {
    test('says nothing while the step could still pass, and keeps nothing if it does', async () => {
      await run({ steps: [goto] }, {}, recorded({ screenshot: 'on-failure' }));

      // Taken, because once the browser is closed it is too late -- but held
      expect(page.screenshot).toHaveBeenCalledTimes(1);
      expect(onStep()).toEqual([]);
      expect(flow.reporter.stepUpdate).not.toHaveBeenCalled();

      await collector.settle(false);

      expect(onStep()).toEqual([]);
      expect(kept()).toEqual([]);
    });

    test('is there when the script went through and the test of the step did not hold', async () => {
      await run({ steps: [goto] }, {}, recorded({ screenshot: 'only-on-failure' }));
      await collector.settle(true);

      expect(onStep()).toEqual(['End of step']);
    });

    test('is there when the script itself failed', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));

      await run({ steps: [goto] }, {}, recorded({ screenshot: 'on-failure' })).catch(() => {});
      expect(onStep()).toEqual([]);

      await collector.settle(true);

      expect(onStep()).toEqual(['Failure']);
    });
  });

  describe('who decides', () => {
    test('the env file of the application sets it for an environment', async () => {
      await run({ steps: [goto] }, {}, { ...recorded(), env: { PLAYWRIGHT_SCREENSHOT: 'on' } });

      expect(onStep()).toEqual(['End of step']);
    });

    test('the flow outranks the env file, to switch it off as much as on', async () => {
      await run({ steps: [goto] }, {}, { ...recorded({ screenshot: false }), env: { PLAYWRIGHT_SCREENSHOT: 'on' } });

      expect(page.screenshot).not.toHaveBeenCalled();
    });

    test('and what the application passes to run outranks both', async () => {
      await playwright.run(
        { ...recorded({ screenshot: false }), env: { PLAYWRIGHT_SCREENSHOT: 'off' } },
        writeFlow({ steps: [goto] }),
        {},
        { screenshot: 'on' }
      );

      expect(onStep()).toEqual(['End of step']);
    });

    test('something that is not a mode fails the step before a browser is opened', async () => {
      await expect(run({ steps: [goto] }, {}, recorded({ video: 'onfailure' })))
        .rejects.toThrow(/Unknown video mode "onfailure"/);

      expect(launch).not.toHaveBeenCalled();
      // Thrown, not exited on: the run it belongs to has to be able to report it
      expect(process.exit).not.toHaveBeenCalled();
    });

    test('a run that is not recorded is told once that nothing is kept', async () => {
      await expect(run({ steps: [goto] }, {}, { ...ctx(), screenshot: 'on', video: 'on', gif: 'on' }))
        .resolves.toBeDefined();

      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('this run is not recorded'));
      expect(page.screenshot).not.toHaveBeenCalled();
      expect(page.screencast.start).not.toHaveBeenCalled();
    });

    test('a collector with nowhere to write counts as none', async () => {
      const nowhere = attachments.collector({ flow, stepId: 'browser-signIn', stepIndex: 0 });

      await run({ steps: [goto, 'screenshot'] }, {}, { ...ctx(), attachments: nowhere, video: 'on' });

      expect(page.screenshot).not.toHaveBeenCalled();
      expect(page.screencast.start).not.toHaveBeenCalled();
    });
  });

  describe('video', () => {
    test('records the script from before its first step, at the size of the page', async () => {
      await run({ steps: [goto] }, {}, recorded({ video: 'on' }));

      expect(page.screencast.start).toHaveBeenCalledWith({
        size: { width: 1280, height: 720 },
        path: path.join(stepDir(), '01-video.webm')
      });
      expect(page.screencast.start.mock.invocationCallOrder[0]).toBeLessThan(page.goto.mock.invocationCallOrder[0]);
    });

    test('is saved by stopping, so it stops before the browser closes', async () => {
      await run({ steps: [goto] }, {}, recorded({ video: 'on' }));

      expect(page.screencast.stop.mock.invocationCallOrder[0]).toBeLessThan(context.close.mock.invocationCallOrder[0]);
      expect(flow.steps[0].attachments).toEqual([{
        name: 'Video',
        path: 'attachments/01-shop/01-browser-signin/01-video.webm',
        kind: 'video',
        contentType: 'video/webm',
        size: 4
      }]);
    });

    test('a page bigger than a video should be is recorded smaller, and one of no size left alone', async () => {
      page.viewportSize = jest.fn(() => ({ width: 2560, height: 1440 }));
      await run({ steps: [goto] }, {}, recorded({ video: 'on' }));
      expect(page.screencast.start.mock.calls[0][0].size).toEqual({ width: 1280, height: 720 });

      page.viewportSize = jest.fn(() => null);
      await run({ steps: [goto] }, {}, recorded({ video: 'on' }));
      expect(page.screencast.start.mock.calls[1][0]).not.toHaveProperty('size');
    });

    test('of a script that failed is saved too, before the browser is closed', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));

      await expect(run({ steps: [goto] }, {}, recorded({ video: 'on' }))).rejects.toThrow('net down');

      expect(onStep()).toEqual(['Video']);
      expect(page.screencast.stop.mock.invocationCallOrder[0]).toBeLessThan(context.close.mock.invocationCallOrder[0]);
    });

    test('on-failure is recorded all the same, and only kept for a step that fails', async () => {
      await run({ steps: [goto] }, {}, recorded({ video: 'retain-on-failure' }));

      expect(page.screencast.start).toHaveBeenCalled();
      expect(onStep()).toEqual([]);
      expect(kept()).toEqual(['01-video.webm']);

      await collector.settle(false);

      expect(kept()).toEqual([]);
    });

    test('on-failure is there for a step that failed', async () => {
      await run({ steps: [goto] }, {}, recorded({ video: 'on-failure' }));
      await collector.settle(true);

      expect(onStep()).toEqual(['Video']);
    });

    test('with no ffmpeg says what to install, once, and does not fail the step', async () => {
      page.screencast.start = jest.fn().mockRejectedValue(new Error([
        'screencast.start: Executable doesn\'t exist at /cache/ms-playwright/ffmpeg-1011/ffmpeg-mac',
        'Video rendering requires ffmpeg binary.'
      ].join('\n')));

      await expect(run({ steps: [goto] }, {}, recorded({ video: 'on' }))).resolves.toBeDefined();
      await run({ steps: [goto] }, {}, recorded({ video: 'on' }));

      const warnings = (console.warn as jest.Mock).mock.calls.filter(call => String(call[0]).includes('ffmpeg'));
      expect(warnings).toHaveLength(1);
      expect(warnings[0][0]).toContain('npx playwright install ffmpeg');
      expect(onStep()).toEqual([]);
      expect(kept()).toEqual([]);
    });

    test('a recording that would not start is stopped anyway, or the page stays stuck recording', async () => {
      page.screencast.start = jest.fn().mockRejectedValue(new Error('recorder exploded'));

      await expect(run({ steps: [goto] }, {}, recorded({ video: 'on' }))).resolves.toBeDefined();

      expect(page.screencast.stop).toHaveBeenCalledTimes(1);
      expect(console.warn).toHaveBeenCalledWith('No video was recorded: recorder exploded');
      expect(page.goto).toHaveBeenCalled();
    });

    test('a recording that would not stop is given up on, and the step goes on', async () => {
      page.screencast.stop = jest.fn().mockRejectedValue(new Error('ffmpeg died'));

      await expect(run({ steps: [goto] }, {}, recorded({ video: 'on' }))).resolves.toBeDefined();

      expect(page.screencast.stop).toHaveBeenCalledTimes(2);
      expect(console.warn).toHaveBeenCalledWith('The recording could not be saved: ffmpeg died');
      expect(onStep()).toEqual([]);
      expect(context.close).toHaveBeenCalled();
    });

    test('a browser that cannot be recorded is said, and browsed in all the same', async () => {
      delete page.screencast;

      await expect(run({ steps: [goto] }, {}, recorded({ video: 'on' }))).resolves.toBeDefined();

      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('cannot be recorded'));
    });

    test('nothing is recorded when nothing was asked for', async () => {
      await run({ steps: [goto] }, {}, recorded());

      expect(page.screencast.start).not.toHaveBeenCalled();
      expect(page.screencast.stop).not.toHaveBeenCalled();
    });
  });

  describe('gif', () => {
    /** A page that draws three frames while it loads. */
    const drawing = () => {
      page.goto = jest.fn(async () => {
        [10, 120, 240].forEach(shade => recordingNow.onFrame(frame(shade)));
      });
    };

    test('is made from the frames of the page, once the step is over', async () => {
      drawing();

      await run({ steps: [goto] }, {}, recorded({ gif: 'on' }));

      // Promised, not made: making it is the expensive part
      expect(onStep()).toEqual([]);
      expect(kept()).toEqual([]);

      await collector.settle(false);

      expect(flow.steps[0].attachments).toEqual([expect.objectContaining({
        name: 'GIF',
        path: 'attachments/01-shop/01-browser-signin/01-gif.gif',
        kind: 'image',
        contentType: 'image/gif'
      })]);
      expect(fs.readFileSync(path.join(stepDir(), '01-gif.gif')).subarray(0, 6).toString()).toBe('GIF89a');
    });

    test('needs no video, and so no ffmpeg: only the frames are asked for', async () => {
      drawing();

      await run({ steps: [goto] }, {}, recorded({ gif: 'on' }));

      const asked = page.screencast.start.mock.calls[0][0];
      expect(asked).not.toHaveProperty('path');
      expect(asked.onFrame).toEqual(expect.any(Function));
    });

    test('and video come out of one recording', async () => {
      drawing();

      await run({ steps: [goto] }, {}, recorded({ video: 'on', gif: 'on' }));
      await collector.settle(false);

      expect(page.screencast.start).toHaveBeenCalledTimes(1);
      expect(onStep()).toEqual(['Video', 'GIF']);
    });

    test('on-failure is never encoded for a step that passed', async () => {
      drawing();

      await run({ steps: [goto] }, {}, recorded({ gif: 'on-failure' }));
      await collector.settle(false);

      expect(onStep()).toEqual([]);
      expect(kept()).toEqual([]);
    });

    test('on-failure is there for a step that failed', async () => {
      drawing();

      await run({ steps: [goto] }, {}, recorded({ gif: 'on-failure' }));
      await collector.settle(true);

      expect(onStep()).toEqual(['GIF']);
    });

    test('is still made when the video could not be', async () => {
      const start = jest.fn()
        .mockRejectedValueOnce(new Error('no encoder for this'))
        .mockImplementation(async (options: any) => { recordingNow = options; });
      page.screencast.start = start;
      drawing();

      await run({ steps: [goto] }, {}, recorded({ video: 'on', gif: 'on' }));
      await collector.settle(false);

      expect(start).toHaveBeenCalledTimes(2);
      expect(start.mock.calls[1][0]).not.toHaveProperty('path');
      expect(onStep()).toEqual(['GIF']);
    });

    test('a page that cannot hand over frames at all has neither', async () => {
      page.screencast.start = jest.fn().mockRejectedValue(new Error('no frames from this browser'));

      await expect(run({ steps: [goto] }, {}, recorded({ video: 'on', gif: 'on' }))).resolves.toBeDefined();
      await collector.settle(false);

      expect(console.warn).toHaveBeenCalledWith('No gif was recorded: no frames from this browser');
      expect(onStep()).toEqual([]);
    });

    test('a page that drew nothing makes no gif', async () => {
      await run({ steps: [goto] }, {}, recorded({ gif: 'on' }));
      await collector.settle(false);

      expect(onStep()).toEqual([]);
    });
  });

  describe('devtools', () => {
    const ARGUMENT = '--auto-open-devtools-for-tabs';

    /** The stop of the nth DevTools recording that was started. */
    const stopOf = async (nth = 0) => (await recordDevtools.mock.results[nth].value).stop as jest.Mock;

    test('the browser is launched to have them, and they are filmed into the run', async () => {
      await run({ steps: [goto] }, {}, recorded({ devtools: 'on' }));

      expect(launch.mock.calls[0][0].args).toEqual([ARGUMENT]);
      expect(openDevtools).toHaveBeenCalledWith(browser);
      expect(recordDevtools).toHaveBeenCalledWith(inspector, path.join(stepDir(), '01-devtools.webm'), {
        panel: 'network'
      });
      expect(flow.steps[0].attachments).toEqual([{
        name: 'DevTools',
        path: 'attachments/01-shop/01-browser-signin/01-devtools.webm',
        kind: 'video',
        contentType: 'video/webm',
        size: 8
      }]);
    });

    test('they are reached once there is a tab, and filmed from before the script goes anywhere', async () => {
      await run({ steps: [goto] }, {}, recorded({ devtools: 'on' }));

      const order = (spy: jest.Mock) => spy.mock.invocationCallOrder[0];

      expect(order(context.newPage)).toBeLessThan(order(openDevtools));
      expect(order(openDevtools)).toBeLessThan(order(recordDevtools));
      expect(order(recordDevtools)).toBeLessThan(order(page.goto));
    });

    test('the film is finished before the browser closes', async () => {
      await run({ steps: [goto] }, {}, recorded({ devtools: 'on' }));

      const stop = await stopOf();

      expect(stop).toHaveBeenCalledTimes(1);
      expect(stop.mock.invocationCallOrder[0]).toBeLessThan(context.close.mock.invocationCallOrder[0]);
    });

    test('it is a film of its own, next to the page\'s', async () => {
      await run({ steps: [goto] }, {}, recorded({ video: 'on', devtools: 'on' }));

      expect(kept()).toEqual(['01-video.webm', '02-devtools.webm']);
      expect(onStep()).toEqual(['Video', 'DevTools']);
    });

    test('a launch keeps the arguments the script gave it', async () => {
      await run({ launchOptions: { args: ['--lang=es'] }, steps: [goto] }, {}, recorded({ devtools: 'on' }));

      expect(launch.mock.calls[0][0].args).toEqual(['--lang=es', ARGUMENT]);
    });

    test('a headless script is moved to the full Chromium, the one with DevTools in it', async () => {
      await run({ launchOptions: { headless: true }, steps: [goto] }, {}, recorded({ devtools: 'on' }));

      expect(launch.mock.calls[0][0]).toMatchObject({ headless: true, channel: 'chromium', args: [ARGUMENT] });
    });

    test('with no full Chromium a headless script runs as it would have, and says what is missing', async () => {
      chromiumInstalled.mockImplementation(() => false);

      await expect(run({ launchOptions: { headless: true }, steps: [goto] }, {}, recorded({ devtools: 'on' })))
        .resolves.toBeDefined();

      expect(launch.mock.calls[0][0]).not.toHaveProperty('channel');
      expect(launch.mock.calls[0][0].args).toEqual([]);
      expect(openDevtools).not.toHaveBeenCalled();
      expect(recordDevtools).not.toHaveBeenCalled();
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('npx playwright install chromium'));
    });

    test('only Chromium has them: another browser is launched as ever, and told once', async () => {
      await run({ browserType: 'firefox', steps: [goto] }, {}, recorded({ devtools: 'on' }));
      await run({ browserType: 'firefox', steps: [goto] }, {}, recorded({ devtools: 'on' }));

      expect(launch.mock.calls[0][0].args).toEqual([]);
      expect(openDevtools).not.toHaveBeenCalled();
      expect(onStep()).toEqual([]);

      const warnings = (console.warn as jest.Mock).mock.calls.filter(call => String(call[0]).includes('firefox'));
      expect(warnings).toEqual([[
        'DevTools is only recorded in Chromium: this script runs on firefox, and no DevTools video is kept.'
      ]]);
    });

    test('nothing of it happens when nobody asked', async () => {
      await run({ steps: [goto] }, {}, recorded({ video: 'on' }));

      expect(launch.mock.calls[0][0].args).toEqual([]);
      expect(openDevtools).not.toHaveBeenCalled();
      expect(recordDevtools).not.toHaveBeenCalled();
    });

    test('nor in a run that keeps nothing: a browser is not opened differently for a film nobody gets', async () => {
      await run({ steps: [goto] }, {}, { ...ctx(), devtools: 'on' });

      expect(launch.mock.calls[0][0].args).toEqual([]);
      expect(openDevtools).not.toHaveBeenCalled();
    });

    describe('which panel', () => {
      const panelOf = (nth = 0) => recordDevtools.mock.calls[nth][2].panel;

      test('is the step\'s, or the flow\'s, to say', async () => {
        await run({ steps: [goto] }, {}, recorded({ devtools: 'on', devtoolsPanel: 'Console' }));

        expect(panelOf()).toBe('console');
      });

      test('then the environment\'s', async () => {
        await run({ steps: [goto] }, {}, {
          ...recorded({ devtools: 'on' }),
          env: { PLAYWRIGHT_DEVTOOLS_PANEL: 'application' }
        });
        await run({ steps: [goto] }, {}, {
          ...recorded({ devtools: 'on', devtoolsPanel: 'sources' }),
          env: { PLAYWRIGHT_DEVTOOLS_PANEL: 'application' }
        });

        expect(panelOf(0)).toBe('application');
        expect(panelOf(1)).toBe('sources');
      });

      test('and before either, the application\'s that calls run', async () => {
        const file = writeFlow({ steps: [goto] });

        await playwright.run(recorded({ devtoolsPanel: 'sources' }), file, {}, {
          devtools: 'on',
          devtoolsPanel: 'memory'
        });

        expect(panelOf()).toBe('memory');
      });

      test('a panel that is not one fails the step before any browser is opened', async () => {
        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on', devtoolsPanel: 'netwrok' })))
          .rejects.toThrow(/Unknown DevTools panel "netwrok"/);

        expect(launch).not.toHaveBeenCalled();
      });

      test('and is nobody\'s business where DevTools is not filmed', async () => {
        await expect(run({ steps: [goto] }, {}, recorded({ devtoolsPanel: 'netwrok' }))).resolves.toBeDefined();
        await expect(run({ steps: [goto] }, {}, { ...ctx(), devtools: 'on', devtoolsPanel: 'netwrok' }))
          .resolves.toBeDefined();
      });
    });

    describe('who decides, and what is kept', () => {
      test('the environment can ask for it, and the flow can say no', async () => {
        await run({ steps: [goto] }, {}, { ...recorded(), env: { PLAYWRIGHT_DEVTOOLS: 'on' } });
        expect(recordDevtools).toHaveBeenCalledTimes(1);

        await run({ steps: [goto] }, {}, { ...recorded({ devtools: false }), env: { PLAYWRIGHT_DEVTOOLS: 'on' } });
        expect(recordDevtools).toHaveBeenCalledTimes(1);
      });

      test('a mode that is not one fails the step, saying where it was read', async () => {
        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'always' })))
          .rejects.toThrow(/Unknown devtools mode "always".*PLAYWRIGHT_DEVTOOLS/);
      });

      test('on-failure films every step and keeps the film of the ones that fail', async () => {
        await run({ steps: [goto] }, {}, recorded({ devtools: 'on-failure' }));

        expect(recordDevtools).toHaveBeenCalledTimes(1);
        expect(onStep()).toEqual([]);

        await collector.settle(false);
        expect(kept()).toEqual([]);
      });

      test('and a script that broke has its DevTools on film', async () => {
        page.goto = jest.fn().mockRejectedValue(new Error('net down'));

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on-failure' }))).rejects.toThrow('net down');

        expect(await stopOf()).toHaveBeenCalledTimes(1);

        await collector.settle(true);
        expect(kept()).toEqual(['01-devtools.webm']);
        expect(onStep()).toEqual(['DevTools']);
      });
    });

    describe('when it does not work out, the step is none the worse', () => {
      test('a browser that will not open with them is opened the way the script asked', async () => {
        launch.mockRejectedValueOnce(new Error('browserType.launch: Timeout 30000ms exceeded.\nCall log:\n  - <launching>'));

        await expect(run({ launchOptions: { headless: true }, steps: [goto] }, {}, recorded({ devtools: 'on' })))
          .resolves.toBeDefined();

        expect(launch).toHaveBeenCalledTimes(2);
        expect(launch.mock.calls[0][0]).toMatchObject({ headless: true, channel: 'chromium', args: [ARGUMENT] });
        expect(launch.mock.calls[1][0]).toMatchObject({ headless: true, args: [] });
        expect(launch.mock.calls[1][0]).not.toHaveProperty('channel');

        expect(openDevtools).not.toHaveBeenCalled();
        expect(recordDevtools).not.toHaveBeenCalled();
        expect(page.goto).toHaveBeenCalled();
        expect(kept()).toEqual([]);
        expect(console.warn).toHaveBeenCalledWith([
          'The browser could not be opened with its DevTools (browserType.launch: Timeout 30000ms exceeded.):',
          'it is opened without them, and no DevTools video is kept.'
        ].join(' '));
      });

      test('the page is still filmed in the browser that did open', async () => {
        launch.mockRejectedValueOnce(new Error('the full Chromium hung'));

        await run({ steps: [goto] }, {}, recorded({ video: 'on', devtools: 'on' }));

        expect(launch.mock.calls[1][0].args).toEqual([]);
        expect(kept()).toEqual(['01-video.webm']);
        expect(onStep()).toEqual(['Video']);
      });

      test('a browser that will not open either way fails the step, as it would have', async () => {
        launch.mockRejectedValueOnce('no display, said as a string');
        launch.mockRejectedValueOnce(new Error('still no display'));

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).rejects.toThrow('still no display');

        expect(launch).toHaveBeenCalledTimes(2);
        expect(console.warn).toHaveBeenCalledWith([
          'The browser could not be opened with its DevTools (no display, said as a string):',
          'it is opened without them, and no DevTools video is kept.'
        ].join(' '));
      });

      test('a browser that is missing either way is still an install to run', async () => {
        const missing = () => new Error('browserType.launch: Executable doesn\'t exist at /root/.cache/ms-playwright');

        launch.mockRejectedValueOnce(missing());
        launch.mockRejectedValueOnce(missing());

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' })))
          .rejects.toThrow(/npx playwright install chromium/);
      });

      test('a session keeps the browser that did open, and is told nothing more about it', async () => {
        launch.mockRejectedValueOnce(new Error('the session\'s Chromium hung'));

        await run({ session: 'fellback', steps: [goto] }, {}, recorded({ devtools: 'on' }));
        await run({ session: 'fellback', steps: [goto] }, {}, recorded({ devtools: 'on' }));

        expect(launch).toHaveBeenCalledTimes(2);
        expect(recordDevtools).not.toHaveBeenCalled();
        expect(page.goto).toHaveBeenCalledTimes(2);

        const warnings = (console.warn as jest.Mock).mock.calls.map(call => String(call[0]));

        expect(warnings.filter(warning => warning.includes('the session\'s Chromium hung'))).toHaveLength(1);
        expect(warnings.filter(warning => warning.includes('"fellback"'))).toEqual([]);
      });

      test('DevTools that cannot be reached', async () => {
        openDevtools.mockImplementation(() => Promise.resolve(null));

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).resolves.toBeDefined();

        expect(recordDevtools).not.toHaveBeenCalled();
        expect(page.goto).toHaveBeenCalled();
        expect(console.warn)
          .toHaveBeenCalledWith('The browser\'s DevTools could not be reached: no DevTools video is kept.');
      });

      test('a film that would not start', async () => {
        recordDevtools.mockRejectedValue(new Error('Screencast is not available'));

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).resolves.toBeDefined();

        expect(console.warn).toHaveBeenCalledWith('No DevTools video was recorded: Screencast is not available');
        expect(kept()).toEqual([]);
        expect(page.goto).toHaveBeenCalled();
      });

      test('no ffmpeg to encode it with: what to install, once', async () => {
        devtoolsStops = async () => Object.assign(new Error('spawn ffmpeg ENOENT'), { code: 'ENOENT' });

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).resolves.toBeDefined();
        await run({ steps: [goto] }, {}, recorded({ devtools: 'on' }));

        const warnings = (console.warn as jest.Mock).mock.calls
          .filter(call => String(call[0]).includes('No DevTools video was recorded: ffmpeg'));

        expect(warnings).toHaveLength(1);
        expect(warnings[0][0]).toContain('npx playwright install ffmpeg');
        expect(onStep()).toEqual([]);
        expect(kept()).toEqual([]);
      });

      test('a film that could not be finished, said or thrown', async () => {
        devtoolsStops = async () => new Error('ffmpeg ended with code 1');
        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).resolves.toBeDefined();
        expect(console.warn).toHaveBeenCalledWith('The DevTools video could not be saved: ffmpeg ended with code 1');

        devtoolsStops = async () => { throw new Error('the browser went away'); };
        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).resolves.toBeDefined();
        expect(console.warn).toHaveBeenCalledWith('The DevTools video could not be saved: the browser went away');

        expect(kept()).toEqual([]);
        expect(context.close).toHaveBeenCalledTimes(2);
      });

      test('a run folder that cannot be written to', async () => {
        fs.rmSync(root, { recursive: true, force: true });
        fs.writeFileSync(root, 'a file where the run folder should be');

        await expect(run({ steps: [goto] }, {}, recorded({ devtools: 'on' }))).resolves.toBeDefined();

        expect(recordDevtools).not.toHaveBeenCalled();
      });
    });

    describe('in a session', () => {
      test('every step gets a film of its own, of the same DevTools', async () => {
        await run({ session: 'inspected', steps: [goto] }, {}, recorded({ devtools: 'on' }));
        await run({ session: 'inspected', steps: [goto] }, {}, recorded({ devtools: 'on', devtoolsPanel: 'console' }));

        expect(launch).toHaveBeenCalledTimes(1);
        expect(openDevtools).toHaveBeenCalledTimes(1);
        expect(recordDevtools.mock.calls.map(call => call[2].panel)).toEqual(['network', 'console']);
        expect(kept()).toEqual(['01-devtools.webm', '02-devtools.webm']);
      });

      test('the browser is opened with them for a later step, by a step that films nothing', async () => {
        await run({ session: 'ahead', steps: [goto] }, {}, recorded({ devtoolsWanted: true }));

        expect(launch.mock.calls[0][0].args).toEqual([ARGUMENT]);
        expect(openDevtools).toHaveBeenCalledTimes(1);
        expect(recordDevtools).not.toHaveBeenCalled();

        await run({ session: 'ahead', steps: [goto] }, {}, recorded({ devtools: 'on', devtoolsWanted: true }));

        expect(recordDevtools).toHaveBeenCalledTimes(1);
        expect(onStep()).toEqual(['DevTools']);
      });

      test('but not in a run that keeps nothing, whatever a later step wants', async () => {
        await run({ session: 'unrecorded', steps: [goto] }, {}, { ...ctx(), devtoolsWanted: true });

        expect(launch.mock.calls[0][0].args).toEqual([]);
        expect(openDevtools).not.toHaveBeenCalled();
      });

      test('a browser of its own answers for its own step, whatever the others want', async () => {
        await run({ steps: [goto] }, {}, recorded({ devtoolsWanted: true }));

        expect(launch.mock.calls[0][0].args).toEqual([]);
        expect(openDevtools).not.toHaveBeenCalled();
      });

      test('one that was opened without cannot be given them: said once, by name', async () => {
        await run({ session: 'plain', steps: [goto] }, {}, recorded());
        await run({ session: 'plain', steps: [goto] }, {}, recorded({ devtools: 'on' }));
        await run({ session: 'plain', steps: [goto] }, {}, recorded({ devtools: 'on' }));

        expect(launch).toHaveBeenCalledTimes(1);
        expect(recordDevtools).not.toHaveBeenCalled();

        const warnings = (console.warn as jest.Mock).mock.calls.filter(call => String(call[0]).includes('"plain"'));
        expect(warnings).toHaveLength(1);
        expect(warnings[0][0]).toMatch(/DevTools is not recorded in the session "plain": its browser was opened without it/);
      });

      test('a step of it that asks for nothing is not filmed, and not told anything', async () => {
        await run({ session: 'quiet', steps: [goto] }, {}, recorded({ devtools: 'on' }));
        await run({ session: 'quiet', steps: [goto] }, {}, recorded());

        expect(recordDevtools).toHaveBeenCalledTimes(1);
        expect((console.warn as jest.Mock).mock.calls.filter(call => String(call[0]).includes('"quiet"'))).toEqual([]);
      });
    });
  });

  describe('when the script ends', () => {
    test('a browser opened for a script that failed is closed like any other', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));

      await expect(run({ steps: [goto] })).rejects.toThrow('net down');

      expect(context.close).toHaveBeenCalled();
      expect(browser.close).toHaveBeenCalled();
    });

    test('unless the script asked for it to stay open', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));

      await expect(run({ keepOpen: true, steps: [goto] })).rejects.toThrow('net down');

      expect(browser.close).not.toHaveBeenCalled();
    });

    test('a browser that will not close does not hide why the script failed', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));
      context.close = jest.fn().mockRejectedValue(new Error('browser already gone'));

      await expect(run({ steps: [goto] })).rejects.toThrow('net down');
    });

    test('but is the failure of a script that had none of its own', async () => {
      context.close = jest.fn().mockRejectedValue(new Error('browser already gone'));

      await expect(run({ steps: [goto] })).rejects.toThrow('browser already gone');
    });

    test('a session is left to the flow when its step failed, even one that was closing it', async () => {
      page.goto = jest.fn().mockRejectedValue(new Error('net down'));

      await expect(run({ session: 'shop', closeSession: true, steps: [goto] })).rejects.toThrow('net down');

      expect(playwright.hasSession('shop')).toBe(true);
      expect(browser.close).not.toHaveBeenCalled();
    });

    test('every step of a session gets a recording of its own, on the page they share', async () => {
      await run({ session: 'shop', steps: [goto] }, {}, recorded({ video: 'on' }));
      await run({ session: 'shop', steps: [goto] }, {}, recorded({ video: 'on' }));

      expect(launch).toHaveBeenCalledTimes(1);
      expect(page.screencast.start).toHaveBeenCalledTimes(2);
      expect(page.screencast.stop).toHaveBeenCalledTimes(2);
      expect(context.close).not.toHaveBeenCalled();
      expect(kept()).toEqual(['01-video.webm', '02-video.webm']);
    });
  });
});
