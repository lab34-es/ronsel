jest.mock('yargs-parser', () => () => ({}));

import fs from 'fs';
import os from 'os';
import path from 'path';
import { EventEmitter } from 'events';

import * as devtools from '../../src/helpers/devtools';

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

/**
 * An ffmpeg that is not one: it takes what is piped in and ends when told.
 * `spawn` is what the encoder is given in place of child_process.spawn.
 */
const fakeFfmpeg = ({ code = 0, hangs = false }: { code?: number | null; hangs?: boolean } = {}) => {
  const child: any = new EventEmitter();
  const written: Buffer[] = [];

  child.stdin = new EventEmitter();
  child.stdin.write = jest.fn((chunk: Buffer) => { written.push(Buffer.from(chunk)); return true; });
  child.stdin.end = jest.fn(() => {
    if (!hangs) { setImmediate(() => child.emit('close', code)); }
  });
  child.stderr = new EventEmitter();
  child.kill = jest.fn();

  const spawn = jest.fn((..._args: any[]) => child);

  return { child, spawn, written, all: () => Buffer.concat(written) };
};

/** Every cluster of a stream the encoder wrote: when, and how big its frame said it was. */
const clusters = (stream: Buffer) => {
  const found: number[] = [];
  let at = stream.indexOf(Buffer.from('1F43B675', 'hex'));

  while (at >= 0) {
    // id, a one-byte size, then the Timestamp element: id E7, size, value
    const sizeLength = 8 - Math.floor(Math.log2(stream[at + 4])) ;
    const time = at + 4 + sizeLength;
    expect(stream[time]).toBe(0xe7);

    const bytes = stream[time + 1] & 0x7f;
    found.push(stream.subarray(time + 2, time + 2 + bytes).reduce((sum, byte) => sum * 256 + byte, 0));

    at = stream.indexOf(Buffer.from('1F43B675', 'hex'), at + 4);
  }

  return found;
};

describe('devtools.resolvePanel', () => {
  test('nothing said anywhere is the network', () => {
    expect(devtools.resolvePanel([])).toBe('network');
    expect(devtools.resolvePanel([undefined, null, '', '  '])).toBe('network');
  });

  test('the first place that says something wins, however it is written', () => {
    expect(devtools.resolvePanel([undefined, 'console', 'network'])).toBe('console');
    expect(devtools.resolvePanel([' Application '])).toBe('application');
  });

  test('every panel on offer has a name DevTools knows it by', () => {
    expect(Object.keys(devtools.PANELS)).toEqual([
      'elements', 'console', 'sources', 'network', 'performance', 'memory', 'application'
    ]);
    expect(devtools.PANELS.performance).toBe('timeline');
    expect(devtools.PANELS.memory).toBe('heap-profiler');
    expect(devtools.PANELS.application).toBe('resources');
  });

  test('a name that is no panel is an error that says where it was read from', () => {
    expect(() => devtools.resolvePanel(['netwrok'])).toThrow(/Unknown DevTools panel "netwrok"/);
    expect(() => devtools.resolvePanel(['netwrok'])).toThrow(/memory or application/);
    expect(() => devtools.resolvePanel(['netwrok'])).toThrow(/devtoolsPanel/);
    expect(() => devtools.resolvePanel(['netwrok'])).toThrow(/PLAYWRIGHT_DEVTOOLS_PANEL/);
    expect(() => devtools.resolvePanel([true])).toThrow(/Unknown DevTools panel true/);
    // Not a panel, though every object has one
    expect(() => devtools.resolvePanel(['constructor'])).toThrow(/Unknown DevTools panel/);
  });
});

describe('devtools.launchOptions', () => {
  const installed = () => true;

  test('a browser with a window only needs the argument', () => {
    expect(devtools.launchOptions({ headless: false, args: ['--lang=es'] }, { installed })).toEqual({
      options: { headless: false, args: ['--lang=es', '--auto-open-devtools-for-tabs'] }
    });
  });

  test('the argument is not given twice, and a launch that said nothing gets it all the same', () => {
    const args = ['--auto-open-devtools-for-tabs'];

    expect(devtools.launchOptions({ args }, { installed }).options.args).toEqual(args);
    expect(devtools.launchOptions(undefined, { installed }).options.args).toEqual(args);
    expect(devtools.launchOptions({ args: 'nonsense' }, { installed }).options.args).toEqual(args);
  });

  test('a headless one is moved to the full Chromium, which is the one that has DevTools', () => {
    expect(devtools.launchOptions({ headless: true, timeout: 5 }, { installed })).toEqual({
      options: { headless: true, timeout: 5, args: ['--auto-open-devtools-for-tabs'], channel: 'chromium' }
    });
  });

  test('a channel somebody chose is theirs: a real browser has DevTools headless or not', () => {
    expect(devtools.launchOptions({ headless: true, channel: 'chrome' }, { installed }).options)
      .toEqual({ headless: true, channel: 'chrome', args: ['--auto-open-devtools-for-tabs'] });
  });

  test('the headless shell, asked for by name, comes back untouched and says why', () => {
    const options = { headless: true, channel: 'chromium-headless-shell' };
    const prepared = devtools.launchOptions(options, { installed });

    expect(prepared.options).toBe(options);
    expect(prepared.reason).toMatch(/"chromium-headless-shell" channel is a browser without DevTools/);
  });

  test('a headless launch with no full Chromium on the machine says what to install', () => {
    const options = { headless: true };
    const prepared = devtools.launchOptions(options, { installed: () => false });

    expect(prepared.options).toBe(options);
    expect(prepared.reason).toMatch(/only has DevTools in the full Chromium, which is not installed/);
    expect(prepared.reason).toMatch(/npx playwright install chromium/);
  });

  test('asks the browsers helper when nobody answers for it', () => {
    // Whatever it says, it says one of the two things above
    const prepared = devtools.launchOptions({ headless: true });

    expect(Boolean(prepared.reason) || prepared.options.channel === 'chromium').toBe(true);
  });
});

describe('devtools.ffmpegPath', () => {
  let downloads: string;

  const chromium = () => path.join(downloads, 'chromium-1259', 'chrome-mac-arm64', 'Chromium.app', 'Contents', 'chrome');

  const put = (revision: string, binary: string) => {
    fs.mkdirSync(path.join(downloads, revision), { recursive: true });
    fs.writeFileSync(path.join(downloads, revision, binary), '');
  };

  beforeEach(() => {
    downloads = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-ffmpeg-'));
    fs.mkdirSync(path.dirname(chromium()), { recursive: true });
  });

  afterEach(() => fs.rmSync(downloads, { recursive: true, force: true }));

  test('is the one playwright downloaded next to the browsers', () => {
    put('ffmpeg-1013', 'ffmpeg-mac');

    expect(devtools.ffmpegPath({ chromium: chromium(), platform: 'darwin' }))
      .toBe(path.join(downloads, 'ffmpeg-1013', 'ffmpeg-mac'));
  });

  test('the newest that is really there, by number and not by spelling', () => {
    put('ffmpeg-999', 'ffmpeg-linux');
    put('ffmpeg-1013', 'ffmpeg-linux');
    // A download that was cut short: the folder, and nothing in it
    fs.mkdirSync(path.join(downloads, 'ffmpeg-1100'));

    expect(devtools.ffmpegPath({ chromium: chromium(), platform: 'linux' }))
      .toBe(path.join(downloads, 'ffmpeg-1013', 'ffmpeg-linux'));
  });

  test('is called by its Windows name on Windows', () => {
    put('ffmpeg-1013', 'ffmpeg-win64.exe');

    expect(devtools.ffmpegPath({ chromium: chromium(), platform: 'win32' }))
      .toBe(path.join(downloads, 'ffmpeg-1013', 'ffmpeg-win64.exe'));
  });

  test('is whatever the machine calls ffmpeg when playwright has none', () => {
    expect(devtools.ffmpegPath({ chromium: chromium(), platform: 'darwin' })).toBe('ffmpeg');
    expect(devtools.ffmpegPath({ chromium: null, platform: 'darwin' })).toBe('ffmpeg');
    expect(devtools.ffmpegPath({ chromium: chromium(), platform: 'sunos' })).toBe('ffmpeg');
    // A Chromium that is not one of playwright's downloads
    expect(devtools.ffmpegPath({ chromium: '/Applications/Chromium.app/chrome', platform: 'darwin' })).toBe('ffmpeg');
    // And one whose downloads folder is gone
    expect(devtools.ffmpegPath({ chromium: path.join(downloads, 'gone', 'chromium-1', 'chrome'), platform: 'darwin' }))
      .toBe('ffmpeg');
  });

  test('answers on its own, from where the browsers are', () => {
    expect(typeof devtools.ffmpegPath()).toBe('string');
  });
});

describe('devtools - the stream ffmpeg is fed', () => {
  test('starts by saying what it is: Matroska, one track of JPEGs', () => {
    const header = devtools.streamHeader();

    expect(header.subarray(0, 4).toString('hex')).toBe('1a45dfa3');
    expect(header.includes(Buffer.from('matroska'))).toBe(true);
    expect(header.includes(Buffer.from('V_MJPEG'))).toBe(true);
    // A segment that ends when the pipe does
    expect(header.includes(Buffer.from('18538067' + '01ffffffffffffff', 'hex'))).toBe(true);
  });

  test('every frame is a cluster of its own, stamped with its time', () => {
    const header = devtools.frameHeader(1500, 4);

    expect(header.subarray(0, 4).toString('hex')).toBe('1f43b675');
    // Timestamp 1500, in two bytes
    expect(header.includes(Buffer.from('e78205dc', 'hex'))).toBe(true);
    // A block of the frame and its four bytes of header, on track 1, a keyframe
    expect(header.subarray(-6).toString('hex')).toBe('a38881000080');
    // The cluster says how much follows: its time, the block header, the frame
    expect(header[4] & 0x7f).toBe(4 + 6 + 4);
  });

  test('a frame at the very start is stamped zero, and a big one says its size in more bytes', () => {
    expect(devtools.frameHeader(0, 4).includes(Buffer.from('e78100', 'hex'))).toBe(true);

    const big = devtools.frameHeader(0, 70000);
    // 70000 + 4 does not fit in two bytes of a size
    expect(big.includes(Buffer.from('a3' + '211174', 'hex'))).toBe(true);
  });
});

describe('devtools.encoder', () => {
  const file = '/runs/attachments/02-devtools.webm';

  test('runs ffmpeg on the stream, into the file, at the size it was told', () => {
    const { spawn } = fakeFfmpeg();

    devtools.encoder(file, { ffmpeg: '/pw/ffmpeg', spawn, size: { width: 1281, height: 689 } });

    const [command, args, options] = spawn.mock.calls[0];
    expect(command).toBe('/pw/ffmpeg');
    expect(args.slice(-1)).toEqual([file]);
    expect(args.join(' ')).toContain('-f matroska');
    expect(args.join(' ')).toContain('-i pipe:0');
    expect(args.join(' ')).toContain('-c:v libvpx-vp9');
    expect(args.join(' ')).toContain('-r 25');
    // Even sides, and a frame of another size fitted inside rather than stretched
    expect(args[args.indexOf('-vf') + 1])
      .toBe('scale=1280:688:force_original_aspect_ratio=decrease,pad=1280:688:0:0:gray');
    expect(options.stdio).toEqual(['pipe', 'ignore', 'pipe']);
  });

  test('with no size to go by, takes the first frame\'s and makes it even', () => {
    const { spawn } = fakeFfmpeg();

    devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn });
    devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn, size: { width: 0, height: 600 } });

    for (const [, args] of spawn.mock.calls) {
      expect(args[args.indexOf('-vf') + 1]).toBe('crop=trunc(iw/2)*2:trunc(ih/2)*2:0:0');
    }
  });

  test('every frame goes down the pipe as it comes, under its own time', async () => {
    const ffmpeg = fakeFfmpeg();
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });

    video.write(JPEG, 0);
    video.write(JPEG, 480.4);

    expect(ffmpeg.written[0]).toEqual(devtools.streamHeader());
    expect(ffmpeg.written[2]).toEqual(JPEG);
    expect(clusters(ffmpeg.all())).toEqual([0, 480]);

    await expect(video.stop(3000)).resolves.toBeNull();

    // The last frame, said again at the end: it was on screen until then
    expect(clusters(ffmpeg.all())).toEqual([0, 480, 3000]);
    expect(ffmpeg.child.stdin.end).toHaveBeenCalledTimes(1);
  });

  test('time never runs backwards, and never starts before the start', async () => {
    const ffmpeg = fakeFfmpeg();
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });

    video.write(JPEG, -12);
    video.write(JPEG, 900);
    video.write(JPEG, 700);

    // A step that ended the moment the last thing was drawn still shows it
    await video.stop(900);

    expect(clusters(ffmpeg.all())).toEqual([0, 900, 900, 1900]);
  });

  test('nothing is taken once it has stopped, and stopping twice says so', async () => {
    const ffmpeg = fakeFfmpeg();
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });

    video.write(JPEG, 0);
    await video.stop(100);

    const before = ffmpeg.written.length;
    video.write(JPEG, 200);

    expect(ffmpeg.written).toHaveLength(before);
    await expect(video.stop(300)).resolves.toMatchObject({ message: 'The recording was already stopped' });
  });

  test('an ffmpeg that is not on the machine is told by stop, with its code', async () => {
    const ffmpeg = fakeFfmpeg({ hangs: true });
    const video = devtools.encoder(file, { ffmpeg: '/nowhere/ffmpeg', spawn: ffmpeg.spawn });

    ffmpeg.child.emit('error', Object.assign(new Error('spawn /nowhere/ffmpeg ENOENT'), { code: 'ENOENT' }));
    // And what was written into the pipe of a process that never was
    ffmpeg.child.stdin.emit('error', new Error('write EPIPE'));

    const before = ffmpeg.written.length;
    video.write(JPEG, 0);
    expect(ffmpeg.written).toHaveLength(before);

    await expect(video.stop(100)).resolves.toMatchObject({ code: 'ENOENT' });
  });

  test('a spawn that throws is a problem to tell, not one to throw', async () => {
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: () => { throw new Error('no processes left'); } });

    expect(() => video.write(JPEG, 0)).not.toThrow();
    await expect(video.stop(100)).resolves.toMatchObject({ message: 'no processes left' });
  });

  test('a pipe that breaks mid-way is remembered', async () => {
    const ffmpeg = fakeFfmpeg();
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });

    video.write(JPEG, 0);
    ffmpeg.child.stdin.write = jest.fn(() => { throw new Error('write after end'); });
    video.write(JPEG, 40);
    ffmpeg.child.stdin.end = jest.fn(() => { throw new Error('already ended'); });

    await expect(video.stop(100)).resolves.toMatchObject({ message: 'write after end' });
  });

  test('an ffmpeg that ends badly says what it said', async () => {
    const ffmpeg = fakeFfmpeg({ code: 1 });
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });

    video.write(JPEG, 0);
    ffmpeg.child.stderr.emit('data', Buffer.from('Unknown encoder libvpx-vp9\n'));

    await expect(video.stop(100)).resolves
      .toMatchObject({ message: 'ffmpeg ended with code 1: Unknown encoder libvpx-vp9' });
  });

  test('and one that says nothing still says how it ended', async () => {
    const ffmpeg = fakeFfmpeg({ code: 1 });
    delete ffmpeg.child.stderr;

    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });
    video.write(JPEG, 0);

    await expect(video.stop(100)).resolves.toMatchObject({ message: 'ffmpeg ended with code 1' });
  });

  test('a recording of nothing is no video', async () => {
    const ffmpeg = fakeFfmpeg();
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn });

    await expect(video.stop(100)).resolves.toMatchObject({ message: 'DevTools drew nothing' });
  });

  test('an ffmpeg that never finishes is stopped, and the step moves on', async () => {
    const ffmpeg = fakeFfmpeg({ hangs: true });
    const video = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: ffmpeg.spawn, timeout: 10 });

    video.write(JPEG, 0);

    await expect(video.stop(100)).resolves.toMatchObject({ message: 'ffmpeg did not finish the video' });
    expect(ffmpeg.child.kill).toHaveBeenCalled();

    // Even one that will not be stopped
    const stubborn = fakeFfmpeg({ hangs: true });
    stubborn.child.kill = jest.fn(() => { throw new Error('no such process'); });
    const second = devtools.encoder(file, { ffmpeg: 'ffmpeg', spawn: stubborn.spawn, timeout: 10 });
    second.write(JPEG, 0);

    await expect(second.stop(100)).resolves.toMatchObject({ message: 'ffmpeg did not finish the video' });
  });
});

/**
 * A browser as its own protocol shows it: targets, windows, and one DevTools
 * that answers what it is asked. `devtoolsSays` is the DevTools page itself.
 */
const fakeBrowser = ({
  targets = [
    { targetId: 'page-1', type: 'page', url: 'about:blank' },
    { targetId: 'frame-1', type: 'page', url: 'devtools://devtools/bundled/device_mode_emulation_frame.html' },
    { targetId: 'devtools-1', type: 'page', url: 'devtools://devtools/bundled/devtools_app.html?remoteBase=x' }
  ],
  windows = { 'page-1': 1, 'devtools-1': 2 } as Record<string, number>,
  devtoolsSays = (_method: string, _params: any): any => ({})
}: {
  targets?: any[];
  windows?: Record<string, number>;
  devtoolsSays?: (method: string, params: any) => any;
} = {}) => {
  const cdp: any = new EventEmitter();
  const asked: Array<{ method: string; params: any }> = [];

  /** What DevTools says without being asked */
  const say = (method: string, params: any, sessionId = 'session-1') =>
    cdp.emit('Target.receivedMessageFromTarget', { sessionId, message: JSON.stringify({ method, params }) });

  cdp.send = jest.fn(async (method: string, params: any = {}) => {
    switch (method) {
      case 'Target.getTargets': return { targetInfos: targets };
      case 'Target.attachToTarget': return { sessionId: 'session-1' };
      case 'Browser.getWindowForTarget': {
        if (!windows[params.targetId]) { throw new Error('No window for that target'); }
        return { windowId: windows[params.targetId] };
      }
      case 'Browser.setWindowBounds': return {};
      case 'Target.sendMessageToTarget': {
        const { id, method: inner, params: innerParams } = JSON.parse(params.message);
        asked.push({ method: inner, params: innerParams });

        setImmediate(() => {
          let message: Record<string, any>;
          try {
            const result = devtoolsSays(inner, innerParams);
            if (result === undefined) { return; } // Never answers
            message = { id, result };
          }
          catch (ex) {
            message = { id, error: { message: ex.message } };
          }
          cdp.emit('Target.receivedMessageFromTarget', { sessionId: params.sessionId, message: JSON.stringify(message) });
        });
        return {};
      }
      default: throw new Error(`Not a method of this fake: ${method}`);
    }
  });

  const browser = { newBrowserCDPSession: jest.fn(async () => cdp) };

  return { browser, cdp, asked, say };
};

/** Whether an expression is the one that asks DevTools if it is listening to its tab. */
const asksIfListening = (expression: string) => expression.includes('TargetManager');

/**
 * A DevTools that has drawn itself, is listening to its tab, is 1280 wide,
 * and shows the panel it was last asked for.
 */
const drawnDevtools = () => {
  let showing = 'elements';

  return (method: string, params: any) => {
    if (method !== 'Runtime.evaluate') { return {}; }

    const { expression } = params;
    const value = (v: any) => ({ result: { value: v } });

    if (asksIfListening(expression)) { return value(true); }
    if (expression.includes('InspectorFrontendHost.setPreference')) { return value(true); }
    if (expression.startsWith('DevToolsAPI.showPanel')) {
      showing = JSON.parse(expression.slice('DevToolsAPI.showPanel('.length, -1));
      return value(undefined);
    }
    if (expression.includes('tabbed-pane-header-tab')) { return value([`tab-${showing}`, 'tab-styles']); }
    if (expression === 'innerWidth') { return value(1280); }
    if (expression.includes('innerHeight')) { return value({ width: 1280, height: 688 }); }

    return value(null);
  };
};

const fast = { timeout: 300, sendTimeout: 100, resizeTimeout: 100, settle: 5 };

/** A drawn DevTools that answers the question of whether it is listening with these, in turn, then with the last. */
const listeningSays = (...answers: any[]) => {
  const drawn = drawnDevtools();
  let asked = 0;

  const says = (method: string, params: any) => {
    if (method === 'Runtime.evaluate' && asksIfListening(params.expression)) {
      const answer = answers[Math.min(asked, answers.length - 1)];
      asked += 1;
      return { result: { value: answer } };
    }
    return drawn(method, params);
  };

  return { says, asked: () => asked };
};

describe('devtools.open', () => {
  test('finds DevTools among the targets, and not the frames it keeps for itself', async () => {
    const { browser, cdp } = fakeBrowser({ devtoolsSays: drawnDevtools() });

    await expect(devtools.open(browser, fast)).resolves.not.toBeNull();

    expect(cdp.send).toHaveBeenCalledWith('Target.attachToTarget', { targetId: 'devtools-1', flatten: false });
  });

  test('gives it a window of its own, without its language bar, and loads it again to make it so', async () => {
    const { browser, asked } = fakeBrowser({ devtoolsSays: drawnDevtools() });

    await devtools.open(browser, fast);

    const settings = asked.find(item => item.method === 'Runtime.evaluate'
      && item.params.expression.includes('setPreference'));

    expect(settings?.params.expression).toContain('set(\'current-dock-state\', \'undocked\')');
    expect(settings?.params.expression).toContain('set(\'currentDockState\', \'undocked\')');
    expect(settings?.params.expression).toContain('set(\'disable-locale-info-bar\', true)');

    const order = asked.map(item => item.method);
    expect(order.indexOf('Page.reload')).toBeGreaterThan(asked.indexOf(settings as any));
  });

  test('sizes that window to what a video of it should be, once it is one', async () => {
    const { browser, cdp } = fakeBrowser({ devtoolsSays: drawnDevtools() });

    await devtools.open(browser, fast);

    expect(cdp.send).toHaveBeenCalledWith('Browser.setWindowBounds', {
      windowId: 2,
      bounds: { width: 1280, height: 720 }
    });
  });

  test('a DevTools that stayed docked shares the page\'s window, which is left alone', async () => {
    const { browser, cdp } = fakeBrowser({ devtoolsSays: drawnDevtools(), windows: { 'page-1': 1, 'devtools-1': 1 } });

    await expect(devtools.open(browser, fast)).resolves.not.toBeNull();

    expect(cdp.send).not.toHaveBeenCalledWith('Browser.setWindowBounds', expect.anything());
  });

  test('a window that will not be sized, or will not grow, is not a reason to go without', async () => {
    // No window to be asked about at all
    const windowless = fakeBrowser({ devtoolsSays: drawnDevtools(), windows: {} });
    await expect(devtools.open(windowless.browser, fast)).resolves.not.toBeNull();

    // A page with no window of its own to compare with, and a screen too small for 1280
    const narrow = drawnDevtools();
    const small = fakeBrowser({
      windows: { 'devtools-1': 2 },
      devtoolsSays: (method, params) => (method === 'Runtime.evaluate' && params.expression === 'innerWidth'
        ? { result: { value: 900 } }
        : narrow(method, params))
    });

    await expect(devtools.open(small.browser, fast)).resolves.not.toBeNull();
    expect(small.cdp.send).toHaveBeenCalledWith('Browser.setWindowBounds', expect.anything());
  });

  test('a browser with no DevTools answers null, and so does one that will not be talked to', async () => {
    const without = fakeBrowser({ targets: [{ targetId: 'page-1', type: 'page', url: 'about:blank' }] });
    await expect(devtools.open(without.browser, { timeout: 20 })).resolves.toBeNull();

    const none = fakeBrowser({ targets: undefined });
    none.cdp.send = jest.fn(async () => ({}));
    await expect(devtools.open(none.browser, { timeout: 20 })).resolves.toBeNull();

    const firefox = { newBrowserCDPSession: jest.fn().mockRejectedValue(new Error('CDP is Chromium\'s')) };
    await expect(devtools.open(firefox, fast)).resolves.toBeNull();
  });

  describe('waits for DevTools to be listening to its tab, which is later than having drawn itself', () => {
    const expressions = (asked: Array<{ method: string; params: any }>) => asked
      .filter(item => item.method === 'Runtime.evaluate')
      .map(item => item.params.expression as string);

    test('asks until it says so, and only then moves on to its window', async () => {
      const { says, asked: times } = listeningSays(false, false, true);
      const { browser, cdp } = fakeBrowser({ devtoolsSays: says });

      let askedWhenSized = -1;
      const send = cdp.send;
      cdp.send = jest.fn((method: string, params: any) => {
        if (method === 'Browser.setWindowBounds') { askedWhenSized = times(); }
        return send(method, params);
      });

      await expect(devtools.open(browser, fast)).resolves.not.toBeNull();

      expect(times()).toBe(3);
      expect(askedWhenSized).toBe(3);
    });

    test('the DevTools that is about to be loaded again is marked, so that it is not the one that answers', async () => {
      const { browser, asked } = fakeBrowser({ devtoolsSays: drawnDevtools() });

      await devtools.open(browser, fast);

      const all = expressions(asked);
      const settings = all.find(expression => expression.includes('setPreference')) as string;
      const question = all.find(asksIfListening) as string;

      expect(settings).toContain('window.__ronselStale = true');
      expect(question).toContain('if (window.__ronselStale) { return false; }');
      // Nothing takes the mark off: it goes with the document
      expect(all.some(expression => expression.startsWith('delete window.'))).toBe(false);
    });

    test('one that will not reload is the one to wait for after all, and has its mark taken off', async () => {
      const drawn = drawnDevtools();
      const { browser, asked } = fakeBrowser({
        devtoolsSays: (method, params) => {
          if (method === 'Page.reload') { throw new Error('Not allowed'); }
          // Even a mark that will not come off is no reason to go without
          if (method === 'Runtime.evaluate' && params.expression.startsWith('delete ')) { throw new Error('No'); }
          return drawn(method, params);
        }
      });

      await expect(devtools.open(browser, fast)).resolves.not.toBeNull();

      expect(expressions(asked)).toContain('delete window.__ronselStale');
    });

    test('a DevTools that cannot tell is believed the third time, and waited for by what it has drawn', async () => {
      const { says, asked: times } = listeningSays('unknown');
      const { browser, asked } = fakeBrowser({ devtoolsSays: says });

      await expect(devtools.open(browser, fast)).resolves.not.toBeNull();

      expect(times()).toBe(3);
      expect(expressions(asked).some(expression => expression.includes('tabbed-pane-header-tab'))).toBe(true);
    });

    test('once is not believed: a DevTools still loading itself may not know yet', async () => {
      // Twice, then something else: the count starts again, and it never gets to three
      const { says, asked: times } = listeningSays('unknown', 'unknown', false, true);
      const { browser, asked } = fakeBrowser({ devtoolsSays: says });

      await expect(devtools.open(browser, { ...fast, timeout: 2000 })).resolves.not.toBeNull();

      expect(times()).toBe(4);
      expect(expressions(asked).some(expression => expression.includes('tabbed-pane-header-tab'))).toBe(false);
    });

    test('one that never listens is handed over all the same: the step is not held up for a film', async () => {
      const { says } = listeningSays(false);
      const { browser } = fakeBrowser({ devtoolsSays: says });

      await expect(devtools.open(browser, { ...fast, timeout: 30 })).resolves.not.toBeNull();
    });
  });
});

describe('devtools - talking to DevTools', () => {
  const opened = async (devtoolsSays: (method: string, params: any) => any = drawnDevtools()) => {
    const fake = fakeBrowser({ devtoolsSays });
    const inspector = await devtools.open(fake.browser, fast) as devtools.Inspector;

    return { ...fake, inspector };
  };

  test('an answer goes to the question it answers', async () => {
    const { inspector } = await opened((method, params) => ({ echoed: [method, params] }));

    const [first, second] = await Promise.all([
      inspector.send('Page.enable'),
      inspector.send('Page.navigate', { url: 'x' })
    ]);

    expect(first).toEqual({ echoed: ['Page.enable', {}] });
    expect(second).toEqual({ echoed: ['Page.navigate', { url: 'x' }] });
  });

  test('a refusal is an error with what DevTools said, or with something when it said nothing', async () => {
    const { inspector, cdp } = await opened((method) => {
      if (method === 'Page.bogus') { throw new Error('\'Page.bogus\' wasn\'t found'); }
      return method === 'Page.silent' ? undefined : {};
    });

    await expect(inspector.send('Page.bogus')).rejects.toThrow('\'Page.bogus\' wasn\'t found');

    const asking = inspector.send('Page.silent');
    const { id } = JSON.parse(cdp.send.mock.calls.slice(-1)[0][1].message);
    cdp.emit('Target.receivedMessageFromTarget', {
      sessionId: 'session-1',
      message: JSON.stringify({ id, error: {} })
    });

    await expect(asking).rejects.toThrow('DevTools refused');
  });

  test('a DevTools that never answers is not waited for for ever', async () => {
    const { inspector } = await opened(method => (method === 'Page.silent' ? undefined : {}));

    await expect(inspector.send('Page.silent')).rejects.toThrow('DevTools did not answer Page.silent');
  });

  test('a browser that will not pass the question on says so', async () => {
    const { inspector, cdp } = await opened();
    cdp.send = jest.fn().mockRejectedValue(new Error('Target closed'));

    await expect(inspector.send('Page.enable')).rejects.toThrow('Target closed');
  });

  test('what is not for this DevTools, or makes no sense, is let go by', async () => {
    const { inspector, cdp } = await opened();
    const heard = jest.fn();
    inspector.on(heard);

    cdp.emit('Target.receivedMessageFromTarget', null);
    cdp.emit('Target.receivedMessageFromTarget', { sessionId: 'another', message: '{"method":"Page.x"}' });
    cdp.emit('Target.receivedMessageFromTarget', { sessionId: 'session-1', message: 'not json' });
    // An answer to a question nobody is waiting on any more
    cdp.emit('Target.receivedMessageFromTarget', { sessionId: 'session-1', message: '{"id":9999,"result":{}}' });

    expect(heard).not.toHaveBeenCalled();
  });

  test('what DevTools says unasked reaches whoever listens, until they stop', async () => {
    const { inspector, say } = await opened();
    const heard = jest.fn();
    const broken = jest.fn(() => { throw new Error('a listener of its own mind'); });

    inspector.on(broken);
    const deaf = inspector.on(heard);

    say('Page.screencastFrame', { data: 'abc' });
    expect(heard).toHaveBeenCalledWith('Page.screencastFrame', { data: 'abc' });
    expect(broken).toHaveBeenCalled();

    deaf();
    say('Page.screencastFrame', { data: 'def' });
    expect(heard).toHaveBeenCalledTimes(1);
  });

  test('evaluate hands back the value, and throws what the page threw', async () => {
    const { inspector } = await opened((method, params) => {
      if (method !== 'Runtime.evaluate') { return {}; }
      if (params.expression === 'boom') {
        return { exceptionDetails: { exception: { description: 'ReferenceError: boom is not defined' } } };
      }
      if (params.expression === 'quiet') { return { exceptionDetails: { text: 'Uncaught' } }; }
      if (params.expression === 'mute') { return { exceptionDetails: {} }; }
      if (params.expression === 'nothing') { return {}; }
      return { result: { value: 42 } };
    });

    await expect(inspector.evaluate('6 * 7')).resolves.toBe(42);
    await expect(inspector.evaluate('nothing')).resolves.toBeUndefined();
    await expect(inspector.evaluate('boom')).rejects.toThrow('ReferenceError: boom is not defined');
    await expect(inspector.evaluate('quiet')).rejects.toThrow('Uncaught');
    await expect(inspector.evaluate('mute')).rejects.toThrow('DevTools could not evaluate that');
  });
});

describe('devtools.record', () => {
  const file = '/runs/attachments/02-devtools.webm';

  /** An inspector over a fake DevTools, and an encoder that only takes notes. */
  const setup = async (devtoolsSays: (method: string, params: any) => any = drawnDevtools()) => {
    const fake = fakeBrowser({ devtoolsSays });
    const inspector = await devtools.open(fake.browser, fast) as devtools.Inspector;

    const frames: Array<{ frame: string; at: number }> = [];
    const video = {
      write: jest.fn((frame: Buffer, at: number) => { frames.push({ frame: frame.toString(), at }); }),
      stop: jest.fn(async (_end: number): Promise<Error | null> => null)
    };
    const encode = jest.fn((..._args: any[]) => video);

    let clock = 1000;
    const now = () => clock;
    const tick = (ms: number) => { clock += ms; };

    fake.asked.length = 0;

    return { ...fake, inspector, video, encode, frames, now, tick };
  };

  const frame = (text: string, timestamp?: number) => ({
    data: Buffer.from(text).toString('base64'),
    sessionId: 7,
    metadata: timestamp === undefined ? {} : { timestamp }
  });

  test('brings the panel forward, then films: the panel first, the frames after', async () => {
    const { inspector, encode, asked, now } = await setup();

    await devtools.record(inspector, file, { panel: 'performance', encode, now });

    const methods = asked.map(item => (item.method === 'Runtime.evaluate' ? item.params.expression : item.method));
    const shown = methods.indexOf('DevToolsAPI.showPanel("timeline")');

    expect(shown).toBeGreaterThanOrEqual(0);
    expect(methods.indexOf('Page.startScreencast')).toBeGreaterThan(shown);
    expect(asked.find(item => item.method === 'Page.startScreencast')?.params).toEqual({
      format: 'jpeg',
      quality: 80,
      maxWidth: 1280,
      maxHeight: 720,
      everyNthFrame: 1
    });
  });

  test('films the network when nobody said which, and anything it does not know as that too', async () => {
    const { inspector, encode, asked, now } = await setup();

    await devtools.record(inspector, file, { encode, now });
    await devtools.record(inspector, file, { panel: 'nonsense', encode, now });

    const shown = asked
      .filter(item => item.method === 'Runtime.evaluate' && item.params.expression.startsWith('DevToolsAPI'))
      .map(item => item.params.expression);

    expect(new Set(shown)).toEqual(new Set(['DevToolsAPI.showPanel("network")']));
  });

  test('a panel that will not come forward is filmed as it is', async () => {
    const stuck = drawnDevtools();
    const { inspector, encode, now } = await setup((method, params) =>
      (method === 'Runtime.evaluate' && params.expression.startsWith('DevToolsAPI') ? { result: {} } : stuck(method, params)));

    await expect(devtools.record(inspector, file, { panel: 'console', encode, now, panelTimeout: 20 }))
      .resolves.toBeDefined();
  });

  test('the video is the size of the window DevTools is in, and never bigger than a video should be', async () => {
    const { inspector, encode, now } = await setup();
    await devtools.record(inspector, file, { encode, now });
    expect(encode).toHaveBeenCalledWith(file, { size: { width: 1280, height: 688 } });

    const big = drawnDevtools();
    const huge = await setup((method, params) =>
      (method === 'Runtime.evaluate' && params.expression.includes('innerHeight')
        ? { result: { value: { width: 2560, height: 1400 } } }
        : big(method, params)));
    await devtools.record(huge.inspector, file, { encode: huge.encode, now: huge.now });
    expect(huge.encode).toHaveBeenCalledWith(file, { size: { width: 1280, height: 720 } });
  });

  test('a DevTools that will not say its size is filmed at whatever the first frame is', async () => {
    const quiet = drawnDevtools();

    for (const answer of [{ result: { value: null } }, { result: { value: { width: 0, height: 0 } } }, 'throw']) {
      const { inspector, encode, now } = await setup((method, params) => {
        if (method === 'Runtime.evaluate' && params.expression.includes('innerHeight')) {
          if (answer === 'throw') { throw new Error('no window'); }
          return answer;
        }
        return quiet(method, params);
      });

      await devtools.record(inspector, file, { encode, now });
      expect(encode).toHaveBeenCalledWith(file, { size: null });
    }
  });

  test('every frame is acknowledged and goes to the video, at the time the browser drew it', async () => {
    const { inspector, encode, say, asked, frames, now, tick } = await setup();

    await devtools.record(inspector, file, { encode, now });

    // Drawn at 1.25s on the browser's clock, heard a little later
    tick(300);
    say('Page.screencastFrame', frame('first', 1.25));
    // A frame that does not say when: the moment it was heard
    tick(200);
    say('Page.screencastFrame', frame('second'));
    say('Page.screencastFrame', { ...frame('third'), metadata: { timestamp: 'soon' } });

    expect(frames).toEqual([
      { frame: 'first', at: 250 },
      { frame: 'second', at: 500 },
      { frame: 'third', at: 500 }
    ]);
    expect(asked.filter(item => item.method === 'Page.screencastFrameAck').map(item => item.params))
      .toEqual([{ sessionId: 7 }, { sessionId: 7 }, { sessionId: 7 }]);
  });

  test('what is not a frame is not filmed', async () => {
    const { inspector, encode, say, video, now } = await setup();

    await devtools.record(inspector, file, { encode, now });

    say('Page.frameNavigated', { frame: {} });
    say('Page.screencastFrame', null);
    say('Page.screencastFrame', { sessionId: 7 });

    expect(video.write).not.toHaveBeenCalled();
  });

  test('a frame that cannot be acknowledged is filmed all the same', async () => {
    const fine = drawnDevtools();
    const { inspector, encode, say, video, now } = await setup((method, params) => {
      if (method === 'Page.screencastFrameAck') { throw new Error('No such frame'); }
      return fine(method, params);
    });

    await devtools.record(inspector, file, { encode, now });
    say('Page.screencastFrame', frame('one', 2));
    await new Promise(resolve => setImmediate(resolve));

    expect(video.write).toHaveBeenCalledTimes(1);
  });

  test('stop ends the filming, finishes the file at that moment, and hears no more', async () => {
    const { inspector, encode, say, asked, video, now, tick } = await setup();

    const recording = await devtools.record(inspector, file, { encode, now });
    tick(2500);

    await expect(recording.stop()).resolves.toBeNull();

    expect(asked.map(item => item.method)).toContain('Page.stopScreencast');
    expect(video.stop).toHaveBeenCalledWith(2500);

    say('Page.screencastFrame', frame('late', 9));
    expect(video.write).not.toHaveBeenCalled();
  });

  test('stopping twice stops once, and what went wrong with the file is what stop says', async () => {
    const { inspector, encode, video, now } = await setup();
    const problem = Object.assign(new Error('spawn ffmpeg ENOENT'), { code: 'ENOENT' });
    video.stop.mockResolvedValue(problem);

    const recording = await devtools.record(inspector, file, { encode, now });
    const [first, second] = await Promise.all([recording.stop(), recording.stop()]);

    expect(first).toBe(problem);
    expect(second).toBe(problem);
    expect(video.stop).toHaveBeenCalledTimes(1);
  });

  test('a DevTools that is gone by the time it is stopped still gets its file finished', async () => {
    const fine = drawnDevtools();
    const { inspector, encode, video, now } = await setup((method, params) => {
      if (method === 'Page.stopScreencast') { throw new Error('Target closed'); }
      return fine(method, params);
    });

    const recording = await devtools.record(inspector, file, { encode, now });

    await expect(recording.stop()).resolves.toBeNull();
    expect(video.stop).toHaveBeenCalledTimes(1);
  });

  test('a DevTools that will not be filmed throws, with nothing left running', async () => {
    const fine = drawnDevtools();
    const { inspector, encode, say, video, now } = await setup((method, params) => {
      if (method === 'Page.startScreencast') { throw new Error('Screencast is not available'); }
      return fine(method, params);
    });

    await expect(devtools.record(inspector, file, { encode, now })).rejects.toThrow('Screencast is not available');

    expect(video.stop).toHaveBeenCalledTimes(1);
    say('Page.screencastFrame', frame('orphan', 1));
    expect(video.write).not.toHaveBeenCalled();
  });

  test('encodes with the real thing unless told otherwise', async () => {
    const { inspector } = await setup();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-devtools-'));
    const spawn = jest.spyOn(require('child_process'), 'spawn').mockImplementation(() => fakeFfmpeg().child);

    try {
      const recording = await devtools.record(inspector, path.join(dir, 'devtools.webm'));

      expect(spawn).toHaveBeenCalledTimes(1);
      // Nothing was drawn: there is no video, and saying so is not throwing
      await expect(recording.stop()).resolves.toMatchObject({ message: 'DevTools drew nothing' });
    }
    finally {
      spawn.mockRestore();
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
