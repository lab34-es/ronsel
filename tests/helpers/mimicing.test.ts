jest.mock('yargs-parser', () => () => ({}));
jest.mock('../../src/helpers/paths');

import fs from 'fs';
import * as paths from '../../src/helpers/paths';
import * as httpServer from '../../src/helpers/httpServer';
import * as mimicing from '../../src/helpers/mimicing';

const step = (...applications: string[]) => ({
  mimic: applications.map(application => ({ application }))
});

beforeEach(() => {
  jest.clearAllMocks();
  (paths.contextDir as jest.Mock).mockImplementation(
    async (parts: string[]) => `/ctx/${parts.join('/')}`
  );
});

describe('mimicing.validate', () => {
  test('true when every mimic file is present', async () => {
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    await expect(mimicing.validate([step('calculator')])).resolves.toBe(true);
    expect(paths.contextDir).toHaveBeenCalledWith(['applications', 'calculator']);
    exists.mockRestore();
  });

  test('deduplicates the applications across steps', async () => {
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValue(true);
    await mimicing.validate([step('calculator'), step('calculator', 'httpbin')]);
    expect(paths.contextDir).toHaveBeenCalledTimes(2);
    exists.mockRestore();
  });

  test('steps with no mimic block contribute nothing', async () => {
    await expect(mimicing.validate([{}, { mimic: [] }])).resolves.toBe(true);
    expect(paths.contextDir).not.toHaveBeenCalled();
  });

  test('false, with a message, when a mimic file is missing', async () => {
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    await expect(mimicing.validate([step('calculator')])).resolves.toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('has no mimic file'));
    exists.mockRestore();
  });

  test('a path resolution failure is reported, not thrown', async () => {
    (paths.contextDir as jest.Mock).mockRejectedValue(new Error('no home'));
    await expect(mimicing.validate([step('calculator')])).resolves.toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Error validating mimic files'));
  });
});

describe('mimicing.load', () => {
  test('returns an empty map when nothing is mimicked', async () => {
    await expect(mimicing.load([{}])).resolves.toEqual({});
  });

  test('exits when a mimic file is missing', async () => {
    const exists = jest.spyOn(fs, 'existsSync').mockReturnValue(false);
    await mimicing.load([step('calculator')]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('has no mimic file'));
    expect(process.exit).toHaveBeenCalledWith(1);
    exists.mockRestore();
  });

  test('a path resolution failure is reported and exits', async () => {
    (paths.contextDir as jest.Mock).mockRejectedValue(new Error('boom'));
    await mimicing.load([step('calculator')]);
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('Error loading mimic files'));
    expect(process.exit).toHaveBeenCalledWith(1);
  });
});

describe('mimicing.startStep', () => {
  const mimicApp = () => ({ start: jest.fn().mockResolvedValue('started'), stop: jest.fn() });

  test('starts each mimicked application with the flow attached', async () => {
    const calculator = mimicApp();
    const reporter = { mimicStart: jest.fn() };
    const flow = { reporter };

    await mimicing.startStep({ calculator }, { mimic: [{ application: 'calculator', port: 4000 }] }, flow);

    expect(calculator.start).toHaveBeenCalledWith({ flow, application: 'calculator', port: 4000 });
  });

  test('announces the batch once and then each application', async () => {
    const calculator = mimicApp();
    const reporter = { mimicStart: jest.fn() };

    await mimicing.startStep({ calculator }, { mimic: [{ application: 'calculator' }] }, { reporter });

    expect(reporter.mimicStart).toHaveBeenCalledTimes(2);
    expect(reporter.mimicStart).toHaveBeenNthCalledWith(1);
    expect(reporter.mimicStart).toHaveBeenNthCalledWith(2, { application: 'calculator' });
  });

  test('a step with no mimic block starts nothing and announces nothing', async () => {
    const reporter = { mimicStart: jest.fn() };
    await expect(mimicing.startStep({}, {}, { reporter })).resolves.toEqual([]);
    expect(reporter.mimicStart).not.toHaveBeenCalled();
  });

  test('an empty mimic list announces nothing', async () => {
    const reporter = { mimicStart: jest.fn() };
    await mimicing.startStep({}, { mimic: [] }, { reporter });
    expect(reporter.mimicStart).not.toHaveBeenCalled();
  });
});

describe('mimicing.stopAll', () => {
  const flow = { reporter: { mimicStart: jest.fn() } };
  const entry = (application: string) => ({ application, port: 4000 });

  afterEach(() => jest.useRealTimers());

  test('stops what was started, with what it was started with, and only once', async () => {
    const calculator = { start: jest.fn(), stop: jest.fn().mockResolvedValue(undefined) };
    const mimicked = { mimic: [entry('calculator')] };

    // A step that is tried again starts its mimics again
    await mimicing.startStep({ calculator }, mimicked, flow);
    await mimicing.startStep({ calculator }, mimicked, flow);
    await mimicing.stopAll();
    await mimicing.stopAll();

    expect(calculator.stop).toHaveBeenCalledTimes(1);
    expect(calculator.stop).toHaveBeenCalledWith({ flow, application: 'calculator', port: 4000 });
  });

  test('closes the servers of a mimic that does not stop them itself', async () => {
    let server: any;
    const forgetful = {
      start: async (config: any) => { server = await httpServer.start(config, 0, (req, res) => res.json({})); }
    };

    await mimicing.startStep({ forgetful }, { mimic: [{ application: 'forgetful' }] }, flow);
    expect(server.listening).toBe(true);

    await mimicing.stopAll();
    expect(server.listening).toBe(false);
  });

  test('one that was still starting when another failed is closed too', async () => {
    let server: any;
    const slow = {
      start: async (config: any) => {
        await new Promise(resolve => setTimeout(resolve, 20));
        server = await httpServer.start(config, 0, (req, res) => res.json({}));
      }
    };
    const broken = { start: () => { throw new Error('nope'); } };

    await expect(mimicing.startStep({ slow, broken }, { mimic: [entry('slow'), entry('broken')] }, flow))
      .rejects.toThrow('nope');
    await mimicing.stopAll();

    expect(server.listening).toBe(false);
  });

  test('one that cannot stop is reported, and the others stop all the same', async () => {
    const broken = { start: jest.fn(), stop: () => { throw new Error('nope'); } };
    const calculator = { start: jest.fn(), stop: jest.fn() };

    await mimicing.startStep({ broken, calculator }, { mimic: [entry('broken'), entry('calculator')] }, flow);
    await expect(mimicing.stopAll()).resolves.toBeUndefined();

    expect(calculator.stop).toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"broken"'), expect.any(Error));
  });

  test('one that never finishes stopping does not hold the run', async () => {
    jest.useFakeTimers();
    const stuck = { start: jest.fn(), stop: () => new Promise(() => {}) };

    await mimicing.startStep({ stuck }, { mimic: [entry('stuck')] }, flow);
    const stopped = mimicing.stopAll();
    await jest.advanceTimersByTimeAsync(5000);
    await stopped;

    expect(console.error).toHaveBeenCalledWith(expect.stringContaining('"stuck"'), expect.any(Error));
  });
});
