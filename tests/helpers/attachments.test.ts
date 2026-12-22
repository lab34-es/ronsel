import fs from 'fs';
import os from 'os';
import path from 'path';

import * as attachments from '../../src/helpers/attachments';

/** A run folder, and a flow of one step that reports into it. */
let root: string;

const PNG = Buffer.from('not really a png, but nobody here looks inside');

const flowOf = (steps: Record<string, any>[] = [{ id: 'browser-signIn' }]): Record<string, any> => ({
  steps,
  reporter: { stepUpdate: jest.fn() }
});

const target = (): attachments.AttachmentTarget => ({ runId: 'run-1', root, dir: 'attachments/01-checkout' });

const collectorFor = (flow: Record<string, any>, stepIndex = 0) => attachments.collector({
  flow,
  stepId: flow.steps[stepIndex].id,
  stepIndex,
  target: target()
});

/** Write a file where the collector said, the way a screenshot would. */
const capture = (collector: attachments.Collector, name?: string, ext = 'png') => {
  const file = collector.file({ name, ext }) as string;
  fs.writeFileSync(file, PNG);
  return file;
};

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-attachments-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe('attachments.slug', () => {
  test('a name becomes something a folder can be called', () => {
    expect(attachments.slug('Order confirmed!', 'x')).toBe('order-confirmed');
    expect(attachments.slug('browser-signIn', 'x')).toBe('browser-signin');
  });

  test('nothing of a path survives in it', () => {
    expect(attachments.slug('../../etc/passwd', 'x')).toBe('etc-passwd');
    expect(attachments.slug('.hidden.png', 'x')).toBe('hidden-png');
  });

  test('a name with nothing usable in it gets the fallback', () => {
    expect(attachments.slug('', 'step')).toBe('step');
    expect(attachments.slug(null, 'step')).toBe('step');
    expect(attachments.slug('¿?¡!', 'step')).toBe('step');
  });

  test('is cut where a path would get too long, and not on a dash', () => {
    expect(attachments.slug('abcd efgh', 'x', 5)).toBe('abcd');
  });
});

describe('attachments.resolveMode', () => {
  test('nothing said anywhere is off', () => {
    expect(attachments.resolveMode('video', [])).toBe('off');
    expect(attachments.resolveMode('video', [undefined, null, '', '  '])).toBe('off');
  });

  test('the three modes, and the booleans a checkbox property holds', () => {
    expect(attachments.resolveMode('video', ['on'])).toBe('on');
    expect(attachments.resolveMode('video', [true])).toBe('on');
    expect(attachments.resolveMode('video', ['off'])).toBe('off');
    expect(attachments.resolveMode('video', [false])).toBe('off');
    expect(attachments.resolveMode('video', ['on-failure'])).toBe('on-failure');
  });

  test('what an env file holds is text, in any case', () => {
    expect(attachments.resolveMode('gif', ['true'])).toBe('on');
    expect(attachments.resolveMode('gif', [' On-Failure '])).toBe('on-failure');
  });

  test('the words Playwright Test uses for the same thing', () => {
    expect(attachments.resolveMode('screenshot', ['only-on-failure'])).toBe('on-failure');
    expect(attachments.resolveMode('video', ['retain-on-failure'])).toBe('on-failure');
  });

  test('the most specific place that says anything wins, false included', () => {
    expect(attachments.resolveMode('video', [undefined, 'on-failure', 'on'])).toBe('on-failure');
    expect(attachments.resolveMode('video', [false, 'on'])).toBe('off');
  });

  test('a value that is not a mode is an error that says where it is read from', () => {
    expect(() => attachments.resolveMode('video', ['onfailure'])).toThrow(/Unknown video mode "onfailure"/);
    expect(() => attachments.resolveMode('video', ['onfailure'])).toThrow(/frontmatter/);
    expect(() => attachments.resolveMode('video', ['onfailure'])).toThrow(/PLAYWRIGHT_VIDEO/);
    expect(() => attachments.resolveMode('gif', [{ a: 1 }])).toThrow(/Unknown gif mode/);
    expect(() => attachments.resolveMode('screenshot', [3])).toThrow(/PLAYWRIGHT_SCREENSHOT/);
  });

  test('the browser\'s DevTools are asked for like the rest, under a variable of their own', () => {
    expect(attachments.CAPTURE_KINDS).toEqual(['screenshot', 'video', 'gif', 'devtools']);
    expect(attachments.resolveMode('devtools', [undefined, 'on-failure'])).toBe('on-failure');
    expect(() => attachments.resolveMode('devtools', ['yes']))
      .toThrow(/Unknown devtools mode "yes".*PLAYWRIGHT_DEVTOOLS/);
  });
});

describe('attachments.asked', () => {
  test('is whether any of them wants a capture, kept always or only on failure', () => {
    expect(attachments.asked([undefined, 'off', 'on'])).toBe(true);
    expect(attachments.asked([false, ' On-Failure '])).toBe(true);
    expect(attachments.asked([true])).toBe(true);
    expect(attachments.asked(['retain-on-failure'])).toBe(true);
  });

  test('nobody asking is no', () => {
    expect(attachments.asked([])).toBe(false);
    expect(attachments.asked([undefined, null, '', 'off', false])).toBe(false);
  });

  test('a word that is not a mode is not a yes: the step that says it is the one to be told', () => {
    expect(attachments.asked(['always', 3, { on: true }])).toBe(false);
  });
});

describe('attachments.collector', () => {
  test('a file goes to the folder of the step, under the flow, under the run', () => {
    const flow = flowOf([{ id: 'calculator-add' }, { id: 'browser-signIn' }]);
    const collector = collectorFor(flow, 1);

    const file = collector.file({ name: 'Order confirmed', ext: 'png' });

    expect(file).toBe(path.join(root, 'attachments', '01-checkout', '02-browser-signin', '01-order-confirmed.png'));
    expect(fs.existsSync(path.dirname(file as string))).toBe(true);
  });

  test('a file that was added is on the step, and announced at once', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);

    const entry = collector.add({ name: 'Order confirmed', file: capture(collector, 'Order confirmed') });

    expect(entry).toEqual({
      name: 'Order confirmed',
      path: 'attachments/01-checkout/01-browser-signin/01-order-confirmed.png',
      kind: 'image',
      contentType: 'image/png',
      size: PNG.length
    });
    expect(flow.steps[0].attachments).toEqual([entry]);
    expect(flow.reporter.stepUpdate).toHaveBeenCalledWith('browser-signIn');
  });

  test('each update carries a new list, so nothing watching one sees it change', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);

    collector.add({ file: capture(collector, 'One') });
    const first = flow.steps[0].attachments;
    collector.add({ file: capture(collector, 'Two') });

    expect(first).toHaveLength(1);
    expect(flow.steps[0].attachments).toHaveLength(2);
    expect(flow.steps[0].attachments.map(item => item.name)).toEqual(['One', 'Two']);
  });

  test('a file with no name is called after what it is', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);

    const video = collector.file({ ext: '.WEBM' }) as string;
    fs.writeFileSync(video, PNG);

    expect(path.basename(video)).toBe('01-webm.webm');
    expect(collector.add({ file: video })).toMatchObject({ name: 'webm', kind: 'video', contentType: 'video/webm' });
  });

  test('a kind of file a run does not keep is refused', () => {
    expect(() => collectorFor(flowOf()).file({ name: 'page', ext: 'html' })).toThrow(/does not keep \.html files/);
  });

  test('a file from somewhere else is copied in', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);
    const elsewhere = path.join(root, 'Receipt.png');
    fs.writeFileSync(elsewhere, PNG);

    const entry = collector.add({ file: elsewhere });

    expect(entry).toMatchObject({ name: 'Receipt', path: 'attachments/01-checkout/01-browser-signin/01-receipt.png' });
    expect(fs.existsSync(path.join(root, entry!.path))).toBe(true);
    expect(fs.existsSync(elsewhere)).toBe(true);
  });

  test('a file from somewhere else that is not there is nothing', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);

    expect(collector.add({ file: path.join(root, 'missing.png') })).toBeNull();
    expect(flow.steps[0].attachments).toBeUndefined();
    expect(fs.readdirSync(path.join(root, 'attachments', '01-checkout', '01-browser-signin'))).toEqual([]);
  });

  test('a file that was promised and never written is nothing', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);

    expect(collector.add({ file: collector.file({ name: 'ghost', ext: 'png' }) as string })).toBeNull();
    expect(flow.reporter.stepUpdate).not.toHaveBeenCalled();
  });

  test('a capture that did not work out is forgotten', () => {
    const collector = collectorFor(flowOf());
    const file = capture(collector, 'half');

    collector.discard(file);
    collector.discard(path.join(root, 'run.json'));

    expect(fs.existsSync(file)).toBe(false);
  });

  test('the folder tells git to leave the files alone, and the copies of a run be', () => {
    const collector = collectorFor(flowOf());

    capture(collector, 'one');
    capture(collector, 'two');

    const ignore = fs.readFileSync(path.join(root, 'attachments', '.gitignore'), 'utf8');
    expect(ignore.split('\n')).toEqual(expect.arrayContaining(['*', '!*/', '!*.md', '!*.markdown']));
  });

  test('each file that is kept is said on the terminal too, when it is kept', async () => {
    const flow = flowOf();
    flow.reporter.attachment = jest.fn();
    const collector = collectorFor(flow);

    const shown = collector.add({ name: 'Shown', file: capture(collector, 'Shown') });
    collector.add({ name: 'Held', file: capture(collector, 'Held'), when: 'on-failure' });

    expect(flow.reporter.attachment).toHaveBeenCalledTimes(1);
    expect(flow.reporter.attachment).toHaveBeenCalledWith(shown);

    await collector.settle(true);

    expect(flow.reporter.attachment).toHaveBeenCalledTimes(2);
    expect(flow.reporter.attachment).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Held' }));
  });

  test('a reporter that cannot say it does not lose the file either', () => {
    const flow = flowOf();
    flow.reporter.attachment = jest.fn(() => { throw new Error('no terminal'); });
    const collector = collectorFor(flow);

    expect(collector.add({ file: capture(collector, 'kept') })).not.toBeNull();
    expect(flow.reporter.stepUpdate).toHaveBeenCalled();
  });

  test('a reporter that cannot take the update does not lose the file', () => {
    const flow = flowOf();
    flow.reporter.stepUpdate.mockImplementation(() => { throw new Error('Step with id x not found'); });
    const collector = collectorFor(flow);

    expect(collector.add({ file: capture(collector, 'kept') })).not.toBeNull();
    expect(flow.steps[0].attachments).toHaveLength(1);
  });

  describe('a file kept only when the step fails', () => {
    test('is not announced when it is added', () => {
      const flow = flowOf();
      const collector = collectorFor(flow);

      const entry = collector.add({ name: 'End of the script', file: capture(collector), when: 'on-failure' });

      expect(entry).not.toBeNull();
      expect(flow.steps[0].attachments).toBeUndefined();
      expect(flow.reporter.stepUpdate).not.toHaveBeenCalled();
    });

    test('is on the step once it failed -- and the update is left to the runner', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const file = capture(collector, 'Failure');
      collector.add({ name: 'Failure', file, when: 'on-failure' });

      await collector.settle(true);

      expect(flow.steps[0].attachments).toEqual([expect.objectContaining({ name: 'Failure' })]);
      expect(fs.existsSync(file)).toBe(true);
      expect(flow.reporter.stepUpdate).not.toHaveBeenCalled();
    });

    test('is deleted once it passed', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const file = capture(collector, 'Failure');
      collector.add({ name: 'Failure', file, when: 'on-failure' });

      await collector.settle(false);

      expect(flow.steps[0].attachments).toBeUndefined();
      expect(fs.existsSync(file)).toBe(false);
    });

    test('what was announced on the way stays, pass or fail', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      collector.add({ name: 'Order confirmed', file: capture(collector, 'Order confirmed') });
      collector.add({ name: 'Failure', file: capture(collector, 'Failure'), when: 'on-failure' });

      await collector.settle(false);

      expect(flow.steps[0].attachments.map(item => item.name)).toEqual(['Order confirmed']);
    });
  });

  describe('a file made only if it is kept', () => {
    test('is produced when the step ends, and is on the step', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const produce = jest.fn(async (file: string) => { fs.writeFileSync(file, PNG); });

      expect(collector.defer({ name: 'Recording', ext: 'gif', produce })).toBe(true);
      expect(produce).not.toHaveBeenCalled();

      await collector.settle(false);

      expect(produce).toHaveBeenCalledWith(path.join(root, 'attachments', '01-checkout', '01-browser-signin', '01-recording.gif'));
      expect(flow.steps[0].attachments).toEqual([expect.objectContaining({
        name: 'Recording',
        kind: 'image',
        contentType: 'image/gif'
      })]);
    });

    test('is never produced for a step that passed, when it was for failures', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const produce = jest.fn();

      collector.defer({ name: 'Recording', ext: 'gif', when: 'on-failure', produce });
      await collector.settle(false);

      expect(produce).not.toHaveBeenCalled();
      expect(flow.steps[0].attachments).toBeUndefined();
    });

    test('is produced for a step that failed', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);

      collector.defer({ ext: 'gif', when: 'on-failure', produce: (file) => fs.writeFileSync(file, PNG) });
      await collector.settle(true);

      expect(flow.steps[0].attachments).toHaveLength(1);
    });

    test('one that cannot be produced is left out, and says so', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);

      collector.defer({ name: 'Recording', ext: 'gif', produce: async () => { throw new Error('no frames'); } });
      collector.defer({ name: 'Empty', ext: 'gif', produce: async () => {} });
      await collector.settle(true);

      expect(flow.steps[0].attachments).toBeUndefined();
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('no frames'));
    });
  });

  describe('once the step is over', () => {
    test('nothing more is taken, and what arrives late is deleted', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const late = capture(collector, 'late');

      await collector.settle(false);

      expect(collector.add({ file: late })).toBeNull();
      expect(fs.existsSync(late)).toBe(false);
      expect(collector.file({ name: 'later', ext: 'png' })).toBeNull();
      expect(collector.defer({ ext: 'gif', produce: jest.fn() })).toBe(false);
      expect(collector.add({ file: path.join(root, 'run.json') })).toBeNull();
      expect(flow.reporter.stepUpdate).not.toHaveBeenCalled();
    });
  });

  describe('a step that is tried again', () => {
    test('starts without the files of the attempt before, and says so once', () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const first = capture(collector, 'Order confirmed');
      collector.add({ name: 'Order confirmed', file: first });
      const held = capture(collector, 'Failure');
      collector.add({ name: 'Failure', file: held, when: 'on-failure' });
      flow.reporter.stepUpdate.mockClear();

      collector.reset();

      expect(fs.existsSync(first)).toBe(false);
      expect(fs.existsSync(held)).toBe(false);
      expect(flow.steps[0].attachments).toBeUndefined();
      expect(flow.reporter.stepUpdate).toHaveBeenCalledTimes(1);
    });

    test('a first attempt has nothing to take back, and announces nothing', () => {
      const flow = flowOf();

      collectorFor(flow).reset();

      expect(flow.reporter.stepUpdate).not.toHaveBeenCalled();
    });

    test('never reuses the name of a file it already gave out', async () => {
      const flow = flowOf();
      const collector = collectorFor(flow);
      const first = capture(collector, 'Order confirmed');
      collector.add({ file: first });
      await collector.settle(true);

      collector.reset();
      const second = capture(collector, 'Order confirmed');

      expect(path.basename(first)).toBe('01-order-confirmed.png');
      expect(path.basename(second)).toBe('02-order-confirmed.png');
      expect(collector.add({ file: second })).not.toBeNull();
    });
  });

  describe('a run with nowhere to keep anything', () => {
    test('takes nothing, and breaks nothing', async () => {
      const flow = flowOf();
      const collector = attachments.collector({ flow, stepId: 'browser-signIn', stepIndex: 0 });

      expect(collector.enabled).toBe(false);
      expect(collector.file({ name: 'x', ext: 'png' })).toBeNull();
      expect(collector.add({ file: path.join(root, 'x.png') })).toBeNull();
      expect(collector.defer({ ext: 'gif', produce: jest.fn() })).toBe(false);
      collector.discard('x');
      collector.reset();
      await collector.settle(true);

      expect(flow.steps[0].attachments).toBeUndefined();
      expect(attachments.collector({ flow, stepId: 'a', stepIndex: 0, target: { runId: 'r', root: '', dir: '' } }).enabled).toBe(false);
    });

    test('a folder that cannot be made is the same as none', () => {
      fs.writeFileSync(path.join(root, 'attachments'), 'a file where the folder should be');
      const collector = collectorFor(flowOf());

      expect(collector.enabled).toBe(true);
      expect(collector.file({ name: 'x', ext: 'png' })).toBeNull();
      expect(collector.defer({ ext: 'gif', produce: jest.fn() })).toBe(false);
    });
  });

  test('a flow that lost its step keeps the file anyway', () => {
    const flow = flowOf();
    const collector = collectorFor(flow);
    flow.steps = [];

    expect(collector.add({ file: capture(collector, 'kept') })).not.toBeNull();
  });
});

describe('attachments.entries', () => {
  const entry = {
    name: 'Order confirmed',
    path: 'attachments/01-checkout/01-browser-signin/01-order-confirmed.png',
    kind: 'image',
    contentType: 'image/png',
    size: 12
  };

  test('keeps what a collector made, as it made it', () => {
    expect(attachments.entries([entry])).toEqual([entry]);
  });

  test('anything that is not a list of them is no attachments', () => {
    expect(attachments.entries(undefined)).toEqual([]);
    expect(attachments.entries('attachments/x.png')).toEqual([]);
    expect(attachments.entries([null, 'x', 3])).toEqual([]);
  });

  test('a path that leaves the folder, or is not a kind a run keeps, is dropped', () => {
    expect(attachments.entries([
      { ...entry, path: 'attachments/../run.json' },
      { ...entry, path: 'attachments/../../secrets.png' },
      { ...entry, path: 'flows/x.png' },
      { ...entry, path: 'attachments/x/page.html' },
      { ...entry, path: 'attachments//x.png' },
      { ...entry, path: 'attachments/a\\b.png' },
      { ...entry, path: 'attachments' },
      { ...entry, path: 42 }
    ])).toEqual([]);
  });

  test('what the file is comes from the file, not from what the document claims', () => {
    expect(attachments.entries([{ path: 'attachments/a/clip.webm', kind: 'image', contentType: 'text/html', size: -1 }]))
      .toEqual([{ name: 'clip.webm', path: 'attachments/a/clip.webm', kind: 'video', contentType: 'video/webm', size: 0 }]);
  });
});

describe('attachments.locate', () => {
  const relative = 'attachments/01-checkout/01-browser-signin/01-shot.png';

  beforeEach(() => {
    fs.mkdirSync(path.join(root, 'attachments', '01-checkout', '01-browser-signin'), { recursive: true });
    fs.writeFileSync(path.join(root, relative), PNG);
    fs.writeFileSync(path.join(root, 'run.json'), '{}');
  });

  test('finds a file of the run, from a path or from its segments', () => {
    expect(attachments.locate(root, relative)).toEqual({
      absolute: path.join(root, relative),
      relative,
      kind: 'image',
      contentType: 'image/png'
    });
    expect(attachments.locate(root, relative.split('/'))).toMatchObject({ relative });
    expect(attachments.locate(root, relative.replace(/\//g, '\\'))).toMatchObject({ relative });
  });

  test('nothing outside the attachments folder', () => {
    expect(attachments.locate(root, 'run.json')).toBeNull();
    expect(attachments.locate(root, 'attachments/../run.json')).toBeNull();
    expect(attachments.locate(root, ['attachments', '..', 'run.json'])).toBeNull();
    expect(attachments.locate(root, ['attachments', '../run.png'])).toBeNull();
    expect(attachments.locate(root, 'attachments')).toBeNull();
    expect(attachments.locate(root, '')).toBeNull();
    expect(attachments.locate(root, undefined as any)).toBeNull();
  });

  test('nothing that is not a picture or a recording', () => {
    fs.writeFileSync(path.join(root, 'attachments', 'notes.md'), '# notes');

    expect(attachments.locate(root, 'attachments/notes.md')).toBeNull();
    expect(attachments.locate(root, 'attachments/.gitignore')).toBeNull();
  });

  test('nothing that is not there, and no folder', () => {
    fs.mkdirSync(path.join(root, 'attachments', 'folder.png'));

    expect(attachments.locate(root, 'attachments/missing.png')).toBeNull();
    expect(attachments.locate(root, 'attachments/folder.png')).toBeNull();
  });

  test('no link to somewhere else', () => {
    const outside = path.join(root, 'secret.png');
    fs.writeFileSync(outside, PNG);
    fs.symlinkSync(outside, path.join(root, 'attachments', 'link.png'));

    expect(attachments.locate(root, 'attachments/link.png')).toBeNull();
  });
});
