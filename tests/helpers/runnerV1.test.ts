jest.mock('yargs-parser', () => () => ({}));
jest.mock('../../src/helpers/paths');
jest.mock('../../src/helpers/mimicing');
jest.mock('../../src/helpers/runner/tester');

// The runner closes the browser sessions a flow left open; the real helper
// would pull playwright itself in for a suite that never opens a browser.
jest.mock('../../src/helpers/playwright', () => ({
  closeSessions: jest.fn().mockResolvedValue([])
}));

// run() builds its own reporter and assigns it onto the flow, so the recorder
// has to come from the module rather than from the flow we pass in.
jest.mock('../../src/helpers/reporter', () => {
  const recorder = {
    server: { emit: jest.fn() },
    stepStart: jest.fn(),
    stepSkip: jest.fn(),
    stepUpdate: jest.fn(),
    execution: jest.fn(),
    diagram: jest.fn(),
    response: jest.fn(),
    test: jest.fn(),
    mimicStart: jest.fn()
  };
  return { get: () => recorder, __recorder: recorder };
});

import fs from 'fs';
import os from 'os';
import path from 'path';

import * as paths from '../../src/helpers/paths';
import * as mimicing from '../../src/helpers/mimicing';
import * as cookieJars from '../../src/helpers/cookieJars';
import * as tester from '../../src/helpers/runner/tester';
import * as apps from '../../src/helpers/applications';
import * as reporterHelper from '../../src/helpers/reporter';
import * as playwright from '../../src/helpers/playwright';
import * as mysqlClient from '../../src/helpers/mysqlClient';
import * as v1 from '../../src/helpers/runner/v1';

const recorder = (reporterHelper as any).__recorder;

let calculatorAdd: jest.Mock;

/** The runner decorates the flow in place (execution, memory, per-step data). */
const flowWith = (...steps: any[]): Record<string, any> => ({ steps });

const readFile = fs.readFileSync;

/**
 * What reading a file of the context answers. Only of the context: jest reads
 * its own files through this same `fs` -- the source maps it needs to print an
 * error, once they are in its cache -- and faking those breaks the error too.
 */
const contextFilesRead = (answer: () => string) =>
  jest.spyOn(fs, 'readFileSync').mockImplementation(((file: any, ...rest: any[]) =>
    String(file).startsWith('/ctx/') ? answer() : (readFile as any)(file, ...rest)) as any);

/** Run a flow through the CLI path, which awaits the processor. */
const runCli = (flow: any, opts: any = {}) =>
  v1.run(flow, { environment: 'local', cli: true, reporter: { server: null }, ...opts });

beforeEach(() => {
  jest.clearAllMocks();

  calculatorAdd = jest.fn().mockResolvedValue([{ 'content-type': 'json' }, 200, { sum: 3 }, { last: 3 }]);
  apps.applications.calculator = { add: calculatorAdd };

  // What a flow needs before it can start is the applications helper's job,
  // and has its own tests on a real context directory: here every
  // application the flow uses has its env file, on a known environment
  jest.spyOn(apps, 'environmentReadiness').mockImplementation(async (steps, environment) => {
    const environments = ['local', 'prod'];
    return {
      environment,
      environments,
      known: environments.includes(environment),
      applications: apps.applicationsOf(steps),
      missing: [],
      ready: environments.includes(environment)
    };
  });

  (paths.contextDir as jest.Mock).mockImplementation(async (parts: string[]) => `/ctx/${parts.join('/')}`);
  jest.spyOn(fs, 'existsSync').mockReturnValue(true);
  contextFilesRead(() => 'BASE_URL=http://x\n');

  (mimicing.validate as jest.Mock).mockResolvedValue(true);
  (mimicing.load as jest.Mock).mockResolvedValue({});
  (mimicing.startStep as jest.Mock).mockResolvedValue([]);
  (tester.getReady as jest.Mock).mockResolvedValue(undefined);
  (tester.test as jest.Mock).mockResolvedValue({ hasErrors: false });
});

afterEach(() => jest.restoreAllMocks());

describe('v1.run - happy path', () => {
  test('executes a step and records the response', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add', parameters: { body: { a: 1 } } });

    const result: any = await runCli(flow);

    expect(calculatorAdd).toHaveBeenCalled();
    expect(result[0].response).toEqual({ headers: { 'content-type': 'json' }, status: 200, body: { sum: 3 } });
    expect(flow.execution.status).toBe('passed');
  });

  test('gives every step an id and reports the diagram', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });
    await runCli(flow);

    expect(flow.steps[0].id).toBe('calculator-add');
    expect(recorder.diagram).toHaveBeenCalled();
  });

  test('a slug becomes the step id', async () => {
    const flow = flowWith({ slug: 'the-sum', application: 'calculator', method: 'add' });
    await runCli(flow);
    expect(flow.steps[0].id).toBe('the-sum');
  });

  test('repeated steps get suffixed ids', async () => {
    const flow = flowWith(
      { application: 'calculator', method: 'add' },
      { application: 'calculator', method: 'add' }
    );
    await runCli(flow);
    expect(flow.steps.map((s: any) => s.id)).toEqual(['calculator-add-0', 'calculator-add-1']);
  });

  test('waitForTime is part of the id', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add', waitForTime: { time: 5 } });
    await runCli(flow);
    expect(flow.steps[0].id).toBe('calculator-add-waitForTime-5');
  });

  test('memory returned by a step is merged into the flow', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });
    await runCli(flow);
    expect(flow.memory).toEqual({ last: 3 });
  });

  test('timings are recorded', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });
    await runCli(flow);
    expect(flow.steps[0].execution.times.duration).toBeGreaterThanOrEqual(0);
  });

  test('mimicked applications are started for each step', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });
    await runCli(flow);
    expect(mimicing.startStep).toHaveBeenCalled();
  });
});

describe('v1.run - what a step keeps in memory', () => {
  test('a mapping keeps a value the method only returned', async () => {
    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      memory: { the_sum: '{{ body.sum }}' }
    });

    await runCli(flow);

    expect(flow.memory.the_sum).toBe(3);
  });

  test('a lone expression keeps the type it had', async () => {
    calculatorAdd.mockResolvedValue([{}, 200, { token: 'a.b=', count: 7 }, {}]);

    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      memory: { token: '{{ body.token }}', count: '{{ body.count }}' }
    });

    await runCli(flow);

    // Rendered through Handlebars the '=' would arrive as '&#x3D;' and the
    // number as a string: a token has to survive the trip intact
    expect(flow.memory.token).toBe('a.b=');
    expect(flow.memory.count).toBe(7);
  });

  test('the status is in scope too', async () => {
    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      memory: { code: '{{ status }}' }
    });

    await runCli(flow);

    expect(flow.memory.code).toBe(200);
  });

  test('a template that is more than one expression is rendered', async () => {
    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      memory: { header: 'Bearer {{ body.sum }}' }
    });

    await runCli(flow);

    expect(flow.memory.header).toBe('Bearer 3');
  });

  test('an earlier step is in scope by its id', async () => {
    const flow = flowWith(
      { slug: 'first', application: 'calculator', method: 'add' },
      {
        slug: 'second',
        application: 'calculator',
        method: 'add',
        memory: { earlier: '{{ steps.first.response.body.sum }}' }
      }
    );

    await runCli(flow);

    expect(flow.memory.earlier).toBe(3);
  });

  test('the mapping has the last word over what the method returned', async () => {
    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      memory: { last: '{{ body.sum }}' }
    });

    await runCli(flow);

    // The method returns `{ last: 3 }`; the flow renames the same value, and
    // what the flow said is what stands
    expect(flow.memory.last).toBe(3);
  });

  test('a value that resolves to nothing is not remembered', async () => {
    const flow = flowWith(
      { slug: 'first', application: 'calculator', method: 'add' },
      {
        slug: 'second',
        application: 'calculator',
        method: 'add',
        memory: { last: '{{ body.nothing }}' }
      }
    );

    await runCli(flow);

    // The earlier value stands rather than being shadowed by an empty one
    expect(flow.memory.last).toBe(3);
  });

  test('a literal is kept as it is written', async () => {
    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      memory: { environment: 'local', attempts: 2 }
    });

    await runCli(flow);

    expect(flow.memory.environment).toBe('local');
    expect(flow.memory.attempts).toBe(2);
  });

  test('a step with no mapping changes nothing', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });
    await runCli(flow);
    expect(flow.memory).toEqual({ last: 3 });
  });
});

describe('v1.run - environment validation', () => {
  test('an unknown environment fails the flow', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow, { environment: 'staging' });

    expect(flow.execution.status).toBe('error');
    expect(flow.execution.error.name).toBe('InvalidEnvironment');
  });

  test('a missing env file fails the flow before any step runs', async () => {
    (apps.environmentReadiness as jest.Mock).mockResolvedValue({
      environment: 'local',
      environments: ['local', 'prod'],
      known: true,
      applications: ['calculator'],
      missing: [{
        application: 'calculator',
        file: 'applications/calculator/env/local.env',
        path: '/ctx/applications/calculator/env/local.env',
        hasTemplate: false
      }],
      ready: false
    });
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.execution.error.name).toBe('MissingEnvironmentFile');
    expect(flow.execution.error.message).toContain('Missing environment file');
    expect(flow.execution.error.message).toContain('applications/calculator/env/local.env');
    expect(calculatorAdd).not.toHaveBeenCalled();
  });

  test('an unreadable env file fails the flow', async () => {
    contextFilesRead(() => { throw new Error('EACCES'); });
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.execution.error.name).toBe('EnvironmentSetupError');
  });

  test('the tester pseudo-application needs no env file', async () => {
    const flow = flowWith({ application: 'tester', method: 'noop' });
    await runCli(flow);
    expect(flow.execution.error.name).not.toBe('EnvironmentSetupError');
  });
});

describe('v1.run - failures', () => {
  test('an unknown method fails the step', async () => {
    const flow = flowWith({ application: 'calculator', method: 'divide' });

    await runCli(flow);

    expect(flow.steps[0].execution.status).toBe('error');
    expect(flow.steps[0].execution.error.message).toContain('Method not found: divide');
  });

  test('an unknown application fails the step', async () => {
    const flow = flowWith({ application: 'ghost', method: 'add' });
    await runCli(flow);
    expect(flow.steps[0].execution.status).toBe('error');
  });

  test('a throwing application method fails the step', async () => {
    calculatorAdd.mockRejectedValue(new Error('boom'));
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.steps[0].execution.error.message).toContain('boom');
  });

  test('an error with nothing in its own message still says what happened', async () => {
    // pg's answer to a refused connection: the message is empty and the two
    // attempts are in .errors. Reported as-is the UI showed an empty box.
    const refused: NodeJS.ErrnoException = new Error('connect ECONNREFUSED 127.0.0.1:5432');
    refused.code = 'ECONNREFUSED';
    const aggregate: any = new AggregateError([refused], '');
    aggregate.code = 'ECONNREFUSED';
    calculatorAdd.mockRejectedValue(aggregate);

    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    const { error } = flow.steps[0].execution;
    expect(error.name).toBe('AggregateError');
    expect(error.message).toContain('connect ECONNREFUSED 127.0.0.1:5432');
    expect(error.code).toBe('ECONNREFUSED');
    expect(error.causes[0].message).toBe('connect ECONNREFUSED 127.0.0.1:5432');
    expect(error.stack).toBeDefined();
    expect(flow.execution.error.message).toContain('connect ECONNREFUSED 127.0.0.1:5432');
  });

  test('what is reported to the UI survives being serialised', async () => {
    const looping: any = new Error('looping');
    looping.cause = looping;
    calculatorAdd.mockRejectedValue(looping);

    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(() => JSON.stringify(flow.steps[0].execution.error)).not.toThrow();
    expect(() => JSON.stringify(flow.execution.error)).not.toThrow();
  });
});

describe('v1.run - step retries', () => {
  test('an empty response is retried up to the configured number of times', async () => {
    calculatorAdd
      .mockResolvedValueOnce([null, null, null])
      .mockResolvedValueOnce([{}, 200, { sum: 3 }, {}]);

    const flow = flowWith({
      application: 'calculator', method: 'add', retry: { times: 2, delay: 0 }
    });

    await runCli(flow);

    expect(calculatorAdd).toHaveBeenCalledTimes(2);
    expect(flow.execution.status).toBe('passed');
  });

  test('running out of retries fails the step', async () => {
    calculatorAdd.mockResolvedValue([null, null, null]);
    const flow = flowWith({
      application: 'calculator', method: 'add', retry: { times: 1, delay: 0 }
    });

    await runCli(flow);

    expect(flow.steps[0].execution.error.message).toContain('max retries reached');
  });

  test('an empty response with no retry configuration simply passes through', async () => {
    calculatorAdd.mockResolvedValue([null, null, null]);
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(calculatorAdd).toHaveBeenCalledTimes(1);
    expect(flow.execution.status).toBe('passed');
  });
});

describe('v1.run - latent applications', () => {
  test('are stopped once the flow has passed', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.execution.status).toBe('passed');
    expect(tester.shutdown).toHaveBeenCalledWith(flow);
  });

  test('are stopped when the flow failed, too', async () => {
    calculatorAdd.mockRejectedValue(new Error('boom'));
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.execution.status).toBe('error');
    expect(tester.shutdown).toHaveBeenCalledWith(flow);
  });

  test('are stopped when one of them could not start', async () => {
    (tester.getReady as jest.Mock).mockRejectedValue(new Error('Kafka client orders could not listen'));
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(calculatorAdd).not.toHaveBeenCalled();
    expect(tester.shutdown).toHaveBeenCalledWith(flow);
  });
});

describe('v1.run - test assertions', () => {
  test('a passing assertion marks the step passed', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add', test: { status: 200 } });

    await runCli(flow);

    expect(tester.test).toHaveBeenCalled();
    expect(flow.steps[0].execution.status).toBe('passed');
  });

  test('a failing assertion fails the step', async () => {
    (tester.test as jest.Mock).mockResolvedValue({ hasErrors: true, status: [{}] });
    const flow = flowWith({ application: 'calculator', method: 'add', test: { status: 200 } });

    await runCli(flow);

    expect(flow.steps[0].execution.error.name).toBe('TestFailed');
  });

  test('a failing assertion is retried when the test asks for it', async () => {
    (tester.test as jest.Mock)
      .mockResolvedValueOnce({ hasErrors: true })
      .mockResolvedValue({ hasErrors: false });

    const flow = flowWith({
      application: 'calculator', method: 'add',
      test: { status: 200, retry: { times: 2, delay: 0 } }
    });

    await runCli(flow);

    expect(tester.test).toHaveBeenCalledTimes(2);
    expect(flow.execution.status).toBe('passed');
  });

  test('the retry delay defaults to a second', async () => {
    (tester.test as jest.Mock).mockResolvedValue({ hasErrors: true });
    const test = { status: 200, retry: { times: 1 } } as any;
    const flow = flowWith({ application: 'calculator', method: 'add', test });

    jest.useFakeTimers();
    const pending = runCli(flow);
    await jest.advanceTimersByTimeAsync(2000);
    await pending;
    jest.useRealTimers();

    expect(test.retry.delay).toBe(1000);
  });

  test('a retry count that is not a positive number is rejected', async () => {
    (tester.test as jest.Mock).mockResolvedValue({ hasErrors: true });
    const flow = flowWith({
      application: 'calculator', method: 'add',
      test: { status: 200, retry: { times: 0 } }
    });

    await runCli(flow);

    expect(flow.steps[0].execution.error.message).toContain('times must be a number');
  });

  test('a negative retry delay is rejected', async () => {
    (tester.test as jest.Mock).mockResolvedValue({ hasErrors: true });
    const flow = flowWith({
      application: 'calculator', method: 'add',
      test: { status: 200, retry: { times: 1, delay: -5 } }
    });

    await runCli(flow);

    expect(flow.steps[0].execution.error.message).toContain('delay must be a number');
  });
});

describe('v1.run - steps that are switched off', () => {
  test('a step with enabled: false is skipped, and the rest still runs', async () => {
    const flow = flowWith(
      { application: 'calculator', method: 'add', enabled: false },
      { application: 'calculator', method: 'add', parameters: { body: { a: 1 } } }
    );

    await runCli(flow);

    expect(calculatorAdd).toHaveBeenCalledTimes(1);
    expect(flow.steps[0].execution.status).toBe('skipped');
    expect(flow.steps[1].execution.status).toBe('passed');
    expect(flow.execution.status).toBe('passed');
  });

  test('the skipped step keeps its place, so the cells still line up', async () => {
    const flow = flowWith(
      { application: 'calculator', method: 'add' },
      { application: 'calculator', method: 'add', enabled: false, slug: 'parked' },
      { application: 'calculator', method: 'add' }
    );

    await runCli(flow);

    expect(flow.steps).toHaveLength(3);
    expect(flow.steps[1].id).toBe('parked');
    expect(recorder.stepSkip).toHaveBeenCalledWith('parked');
    expect(recorder.stepStart).not.toHaveBeenCalledWith('parked');
  });

  test('a step that is off needs no env file of its own', async () => {
    const flow = flowWith(
      { application: 'unconfigured', method: 'add', enabled: false },
      { application: 'calculator', method: 'add' }
    );

    await runCli(flow);

    expect((apps.environmentReadiness as jest.Mock).mock.calls[0][0])
      .toEqual([expect.objectContaining({ application: 'calculator' })]);
    expect(flow.execution.status).toBe('passed');
  });

  test('a step that is off loads no mimic of its own', async () => {
    const flow = flowWith(
      { application: 'calculator', method: 'add', enabled: false, mimic: [{ application: 'ghost' }] },
      { application: 'calculator', method: 'add' }
    );

    await runCli(flow);

    expect((mimicing.load as jest.Mock).mock.calls[0][0]).toHaveLength(1);
    expect((mimicing.validate as jest.Mock).mock.calls[0][0]).toHaveLength(1);
  });

  test('a flow whose every step is off passes without calling anything', async () => {
    const flow = flowWith(
      { application: 'calculator', method: 'add', enabled: false },
      { application: 'calculator', method: 'add', enabled: 'false' }
    );

    await runCli(flow);

    expect(calculatorAdd).not.toHaveBeenCalled();
    expect(flow.execution.status).toBe('passed');
  });

  test('enabled: true runs the step, like saying nothing at all', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add', enabled: true });

    await runCli(flow);

    expect(calculatorAdd).toHaveBeenCalledTimes(1);
    expect(flow.steps[0].execution.status).toBe('passed');
  });
});

describe('v1.run - mimic validation', () => {
  // The helper looks the mimic files up on disk, so what it answers is a
  // promise: a runner that did not wait for it would take any answer for yes
  test('an invalid mimic configuration fails the flow', async () => {
    (mimicing.validate as jest.Mock).mockResolvedValue(false);
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.execution.error).toMatchObject({ name: 'InvalidMimic', code: 5 });
    expect(calculatorAdd).not.toHaveBeenCalled();
    expect(mimicing.load).not.toHaveBeenCalled();
  });

  test('a valid one lets the flow run', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(flow.execution.status).toBe('passed');
  });
});

describe('v1.run - mimics', () => {
  test('are stopped once the flow has passed, before the next one can start', async () => {
    let runningMeanwhile: boolean | undefined;
    (mimicing.stopAll as jest.Mock).mockImplementation(async () => { runningMeanwhile = v1.isRunning(); });

    await runCli(flowWith({ application: 'calculator', method: 'add' }));

    expect(mimicing.stopAll).toHaveBeenCalledTimes(1);
    expect(runningMeanwhile).toBe(true);
  });

  test('are stopped when the flow failed, too', async () => {
    calculatorAdd.mockRejectedValue(new Error('boom'));

    await runCli(flowWith({ application: 'calculator', method: 'add' }));

    expect(mimicing.stopAll).toHaveBeenCalledTimes(1);
  });
});

describe('v1.run - concurrency and API mode', () => {
  test('the API path answers immediately with the execution handle', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });

    const result: any = await v1.run(flow, {
      environment: 'local', cli: false, reporter: { server: null }
    });

    expect(result).toEqual({ execution: expect.objectContaining({ id: expect.any(String), status: 'running' }) });
  });

  test('a second flow is refused while one is running', async () => {
    const slow = jest.fn(() => new Promise(resolve => setTimeout(
      () => resolve([{}, 200, {}, {}]), 50
    )));
    apps.applications.calculator = { add: slow };

    const first = runCli(flowWith({ application: 'calculator', method: 'add' }));
    const second = await runCli(flowWith({ application: 'calculator', method: 'add' }));

    expect(second).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith('Already running');

    await first;
  });

  test('the lock is released once a flow finishes', async () => {
    await runCli(flowWith({ application: 'calculator', method: 'add' }));
    const second: any = await runCli(flowWith({ application: 'calculator', method: 'add' }));
    expect(second).toBeDefined();
  });
});

describe('v1.run - database connections', () => {
  test('whatever a flow left connected is hung up on when it ends', async () => {
    const closeAll = jest.spyOn(mysqlClient, 'closeAll');

    await runCli(flowWith({ application: 'calculator', method: 'add' }));

    expect(closeAll).toHaveBeenCalledTimes(1);
  });

  test('a flow that failed hangs up too, before the process is told to exit', async () => {
    const closeAll = jest.spyOn(mysqlClient, 'closeAll');
    calculatorAdd.mockRejectedValue(new Error('nope'));

    await runCli(flowWith({ application: 'calculator', method: 'add' })).catch(() => {});

    expect(closeAll).toHaveBeenCalled();
    expect(closeAll.mock.invocationCallOrder[0])
      .toBeLessThan((process.exit as unknown as jest.Mock).mock.invocationCallOrder[0]);
  });
});

describe('v1.run - browser sessions', () => {
  test('the step tells the application which session it runs in', async () => {
    await runCli(flowWith({
      application: 'calculator',
      method: 'add',
      session: 'shop',
      closeSession: true
    }));

    expect(calculatorAdd).toHaveBeenCalledWith(
      expect.objectContaining({ session: 'shop', closeSession: true }),
      expect.anything(),
      expect.anything()
    );
  });

  test('a step that names no session says so', async () => {
    await runCli(flowWith({ application: 'calculator', method: 'add' }));

    expect(calculatorAdd.mock.calls[0][0].session).toBeUndefined();
  });

  test('whatever the flow left open is closed when it ends', async () => {
    await runCli(flowWith({ application: 'calculator', method: 'add', session: 'shop' }));

    expect(playwright.closeSessions).toHaveBeenCalled();
  });

  test('a flow that failed still closes its sessions', async () => {
    calculatorAdd.mockRejectedValue(new Error('nope'));

    await runCli(flowWith({ application: 'calculator', method: 'add', session: 'shop' }))
      .catch(() => {});

    expect(playwright.closeSessions).toHaveBeenCalled();
  });
});

describe('v1.run - cookies', () => {
  /** A method that logs somebody in: a cookie in the jar of the step. */
  const login = jest.fn(async (ctx) => {
    cookieJars.store(cookieJars.jar(ctx.name, cookieJars.sessionName(ctx) as string), 'http://x/login', 'sid=abc123; Path=/');
    return [{}, 200, {}, {}];
  });

  /** A method that says which jars exist while it runs. */
  let jarsSeen: string[][];
  const look = jest.fn(async () => {
    jarsSeen.push(cookieJars.openJars());
    return [{}, 200, {}, {}];
  });

  beforeEach(() => {
    jarsSeen = [];
    cookieJars.clearAll();
    apps.applications.calculator = { add: calculatorAdd, login, look };
    apps.applications.billing = { login, look };
  });

  afterEach(() => { delete apps.applications.billing; });

  test('what one step kept is there for the next', async () => {
    await runCli(flowWith(
      { application: 'calculator', method: 'login' },
      { application: 'calculator', method: 'look' }
    ));

    expect(jarsSeen).toEqual([['calculator/default']]);
  });

  test('a flow that passed leaves no cookies behind', async () => {
    await runCli(flowWith({ application: 'calculator', method: 'login' }));

    expect(cookieJars.openJars()).toEqual([]);
  });

  test('neither does one that failed', async () => {
    calculatorAdd.mockRejectedValue(new Error('nope'));

    await runCli(flowWith(
      { application: 'calculator', method: 'login' },
      { application: 'calculator', method: 'add' }
    ), { exitOnFailure: false });

    expect(cookieJars.openJars()).toEqual([]);
  });

  test('nor one that never got to its first step', async () => {
    cookieJars.jar('calculator', 'default');

    await runCli(flowWith({ application: 'calculator', method: 'look' }), {
      environment: 'nowhere', exitOnFailure: false
    });

    expect(look).not.toHaveBeenCalled();
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('a flow started from the UI is cleaned up once it is over, too', async () => {
    let finished;
    const over = new Promise((resolve) => { finished = resolve; });

    await v1.run(flowWith({ application: 'calculator', method: 'login' }), {
      environment: 'local', cli: false, reporter: { server: { emit: jest.fn() } }, onFinished: finished
    });
    await over;

    expect(login).toHaveBeenCalled();
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('a flow starts with no cookies, whatever was left lying around', async () => {
    cookieJars.jar('calculator', 'default');
    cookieJars.jar('calculator', 'ada');

    await runCli(flowWith({ application: 'calculator', method: 'look' }));

    expect(jarsSeen).toEqual([[]]);
  });

  test('a flow that was refused because another is running does not empty the jars of that one', async () => {
    const slow = jest.fn(async (ctx) => {
      await login(ctx);
      await new Promise(resolve => setTimeout(resolve, 50));
      jarsSeen.push(cookieJars.openJars());
      return [{}, 200, {}, {}];
    });
    apps.applications.calculator = { add: slow };

    const first = runCli(flowWith({ application: 'calculator', method: 'add' }));
    await new Promise(resolve => setTimeout(resolve, 10));
    const second = await runCli(flowWith({ application: 'calculator', method: 'add' }));

    await first;

    expect(second).toBeUndefined();
    expect(jarsSeen).toEqual([['calculator/default']]);
  });

  test('the session of a step names the jar', async () => {
    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      { application: 'calculator', method: 'login', session: 'grace' },
      { application: 'calculator', method: 'look' }
    ));

    expect(jarsSeen).toEqual([['calculator/ada', 'calculator/grace']]);
  });

  test('closeSession forgets the cookies of that session once the step is done', async () => {
    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      { application: 'calculator', method: 'login', session: 'grace' },
      { application: 'calculator', method: 'look', session: 'ada', closeSession: true },
      { application: 'calculator', method: 'look' }
    ));

    // Still there while its last step runs, gone for the one after
    expect(jarsSeen).toEqual([
      ['calculator/ada', 'calculator/grace'],
      ['calculator/grace']
    ]);
  });

  test('it is the session of that application that ends, not its namesake in another', async () => {
    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      { application: 'billing', method: 'login', session: 'ada' },
      { application: 'calculator', method: 'look', session: 'ada', closeSession: true },
      { application: 'billing', method: 'look' }
    ));

    expect(jarsSeen[1]).toEqual(['billing/ada']);
  });

  test('closeSession on a step without a session ends the default one', async () => {
    await runCli(flowWith(
      { application: 'calculator', method: 'login' },
      { application: 'calculator', method: 'login', session: 'ada' },
      { application: 'calculator', method: 'look', closeSession: true },
      { application: 'calculator', method: 'look' }
    ));

    expect(jarsSeen[1]).toEqual(['calculator/ada']);
  });

  test('closeSession on a step with session: false has nothing to forget', async () => {
    await runCli(flowWith(
      { application: 'calculator', method: 'login' },
      { application: 'calculator', method: 'look', session: false, closeSession: true },
      { application: 'calculator', method: 'look' }
    ));

    expect(jarsSeen[1]).toEqual(['calculator/default']);
  });

  test('a step that is tried again keeps its session until it is done', async () => {
    // The same user trying again: logging them out between attempts would
    // make every retry of a logged-in step fail for a reason of our own
    (tester.test as jest.Mock)
      .mockResolvedValueOnce({ hasErrors: true })
      .mockResolvedValueOnce({ hasErrors: false });

    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      {
        application: 'calculator', method: 'look', session: 'ada', closeSession: true,
        test: { status: 200, retry: { times: 2, delay: 1 } }
      },
      { application: 'calculator', method: 'look' }
    ));

    expect(jarsSeen).toEqual([['calculator/ada'], ['calculator/ada'], []]);
  });

  test('so does one that answered nothing and is run again', async () => {
    const quiet = jest.fn()
      .mockImplementationOnce(async () => { jarsSeen.push(cookieJars.openJars()); return []; })
      .mockImplementationOnce(async () => { jarsSeen.push(cookieJars.openJars()); return [{}, 200, {}, {}]; });
    apps.applications.calculator = { login, look, quiet };

    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      {
        application: 'calculator', method: 'quiet', session: 'ada', closeSession: true,
        retry: { times: 2, delay: 1 }
      },
      { application: 'calculator', method: 'look' }
    ));

    expect(jarsSeen).toEqual([['calculator/ada'], ['calculator/ada'], []]);
  });

  test('a step that fails ends the flow, and the flow ends every session', async () => {
    const failing = jest.fn(async () => {
      jarsSeen.push(cookieJars.openJars());
      throw new Error('logout failed');
    });
    apps.applications.calculator = { login, failing };

    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      { application: 'calculator', method: 'failing', session: 'ada', closeSession: true }
    ), { exitOnFailure: false });

    expect(jarsSeen).toEqual([['calculator/ada']]);
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('a step that does not close its session leaves the jars alone', async () => {
    const closeSpy = jest.spyOn(cookieJars, 'close');

    await runCli(flowWith(
      { application: 'calculator', method: 'login', session: 'ada' },
      { application: 'calculator', method: 'look', session: 'ada' }
    ));

    expect(closeSpy).not.toHaveBeenCalled();
  });
});

describe('v1.run - what a step leaves to be looked at', () => {
  // A real folder: the collector writes and deletes files, and that is the
  // thing being tested. `fs.existsSync` is mocked for this whole suite, so
  // what is on disk is read off the folder instead.
  let root: string;

  const target = () => ({ runId: 'run-1', root, dir: 'attachments/01-pay' });

  const filesOf = (stepFolder = '01-calculator-add') => {
    try {
      return fs.readdirSync(path.join(root, 'attachments', '01-pay', stepFolder));
    }
    catch {
      return [];
    }
  };

  /** A method that takes a picture, the way `playwright.run` does with its context. */
  const shooting = (options: Record<string, any> = {}, result: any = [{}, 200, { ok: true }, {}]) =>
    jest.fn(async (ctx) => {
      const file = ctx.attachments.file({ name: 'Shot', ext: 'png' });
      fs.writeFileSync(file, 'png');
      ctx.attachments.add({ name: 'Shot', file, ...options });
      return result;
    });

  /** What every update of the step said, in order. */
  const updatesOf = (flow: Record<string, any>) => {
    const updates: Array<{ status: string; attachments: string[] }> = [];
    recorder.stepUpdate.mockImplementation(() => {
      updates.push({
        status: flow.steps[0].execution.status,
        attachments: (flow.steps[0].attachments || []).map(item => item.name)
      });
    });
    return updates;
  };

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-runner-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('the application is told what to capture: the step first, then the document', async () => {
    const flow = {
      ...flowWith({ application: 'calculator', method: 'add', screenshot: false, gif: 'on' }),
      screenshot: 'on-failure',
      video: 'on'
    };

    await runCli(flow);

    expect(calculatorAdd.mock.calls[0][0]).toMatchObject({ screenshot: false, video: 'on', gif: 'on' });
  });

  test('a flow that asks for nothing says nothing', async () => {
    await runCli(flowWith({ application: 'calculator', method: 'add' }));

    const ctx = calculatorAdd.mock.calls[0][0];
    expect(ctx.screenshot).toBeUndefined();
    expect(ctx.video).toBeUndefined();
    expect(ctx.gif).toBeUndefined();
    expect(ctx.devtools).toBeUndefined();
    expect(ctx.devtoolsPanel).toBeUndefined();
    expect(ctx.devtoolsWanted).toBe(false);
  });

  test('the DevTools and their panel travel the same way: the step first, then the document', async () => {
    const flow = {
      ...flowWith({ application: 'calculator', method: 'add', devtools: 'on-failure' }),
      devtools: 'on',
      devtoolsPanel: 'console'
    };

    await runCli(flow);

    expect(calculatorAdd.mock.calls[0][0]).toMatchObject({ devtools: 'on-failure', devtoolsPanel: 'console' });
  });

  test('every step is told when any step of the flow wants DevTools, for the one that opens the browser', async () => {
    const step = { application: 'calculator', method: 'add' };
    const asking = (...steps: Record<string, any>[]) => flowWith(...steps.map(extra => ({ ...step, ...extra })));

    // The second step asks, and the first -- which opens the browser -- hears of it
    await runCli(asking({}, { devtools: 'on' }));
    expect(calculatorAdd.mock.calls.map(call => call[0].devtoolsWanted)).toEqual([true, true]);

    // The document asks for every step, and one of them saying no changes nothing for the rest
    calculatorAdd.mockClear();
    await runCli({ ...asking({ devtools: false }, {}), devtools: 'on-failure' });
    expect(calculatorAdd.mock.calls.map(call => call[0].devtoolsWanted)).toEqual([true, true]);

    // A step that is switched off wants nothing
    calculatorAdd.mockClear();
    await runCli(asking({}, { devtools: 'on', enabled: false }));
    expect(calculatorAdd.mock.calls.map(call => call[0].devtoolsWanted)).toEqual([false]);

    // And a word that is not a mode is for the step that says it to be told about
    calculatorAdd.mockClear();
    await runCli(asking({ devtools: 'always' }));
    expect(calculatorAdd.mock.calls.map(call => call[0].devtoolsWanted)).toEqual([false]);
  });

  test('a run that is not recorded has nowhere to keep anything', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow);

    expect(calculatorAdd.mock.calls[0][0].attachments.enabled).toBe(false);
    expect(flow.execution).not.toHaveProperty('run');
  });

  test('the execution says which test run its attachments are in', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add' });

    await runCli(flow, { attachments: target() });

    expect(flow.execution.run).toBe('run-1');
    expect(calculatorAdd.mock.calls[0][0].attachments.enabled).toBe(true);
  });

  test('a picture is on the step while it is still running, and still there once it passed', async () => {
    apps.applications.calculator = { add: shooting() };
    const flow = flowWith({ application: 'calculator', method: 'add' });
    const updates = updatesOf(flow);

    await runCli(flow, { attachments: target() });

    expect(updates).toContainEqual({ status: 'running', attachments: ['Shot'] });
    expect(updates[updates.length - 1]).toEqual({ status: 'passed', attachments: ['Shot'] });
    expect(flow.steps[0].attachments).toEqual([{
      name: 'Shot',
      path: 'attachments/01-pay/01-calculator-add/01-shot.png',
      kind: 'image',
      contentType: 'image/png',
      size: 3
    }]);
    expect(filesOf()).toEqual(['01-shot.png']);
  });

  test('what was only for a failure is gone when the step passes', async () => {
    apps.applications.calculator = { add: shooting({ when: 'on-failure' }) };
    const flow = flowWith({ application: 'calculator', method: 'add' });
    const updates = updatesOf(flow);

    await runCli(flow, { attachments: target() });

    expect(updates.every(update => update.attachments.length === 0)).toBe(true);
    expect(flow.steps[0]).not.toHaveProperty('attachments');
    expect(filesOf()).toEqual([]);
  });

  test('and kept when the method fails, in the last thing the step says', async () => {
    apps.applications.calculator = {
      add: jest.fn(async (ctx) => {
        const file = ctx.attachments.file({ name: 'Failure', ext: 'png' });
        fs.writeFileSync(file, 'png');
        ctx.attachments.add({ name: 'Failure', file, when: 'on-failure' });
        throw new Error('selector not found');
      })
    };
    const flow = flowWith({ application: 'calculator', method: 'add' });
    const updates = updatesOf(flow);

    await runCli(flow, { attachments: target(), exitOnFailure: false });

    expect(updates[updates.length - 1]).toEqual({ status: 'error', attachments: ['Failure'] });
    expect(filesOf()).toEqual(['01-failure.png']);
  });

  test('and kept when the browser did its part but the test of the step did not hold', async () => {
    apps.applications.calculator = { add: shooting({ when: 'on-failure' }) };
    (tester.test as jest.Mock).mockResolvedValue({ hasErrors: true });
    const flow = flowWith({ application: 'calculator', method: 'add', test: { status: 200 } });
    const updates = updatesOf(flow);

    await runCli(flow, { attachments: target(), exitOnFailure: false });

    expect(flow.steps[0].execution.status).toBe('error');
    expect(updates[updates.length - 1]).toEqual({ status: 'error', attachments: ['Shot'] });
    expect(filesOf()).toEqual(['01-shot.png']);
  });

  test('a step tried again shows its last attempt, under a name the first never had', async () => {
    apps.applications.calculator = { add: shooting() };
    (tester.test as jest.Mock)
      .mockResolvedValueOnce({ hasErrors: true })
      .mockResolvedValue({ hasErrors: false });
    const flow = flowWith({
      application: 'calculator',
      method: 'add',
      test: { status: 200, retry: { times: 1, delay: 1 } }
    });

    await runCli(flow, { attachments: target() });

    expect(apps.applications.calculator.add).toHaveBeenCalledTimes(2);
    expect(flow.steps[0].execution.status).toBe('passed');
    expect(flow.steps[0].attachments.map(item => item.path)).toEqual([
      'attachments/01-pay/01-calculator-add/02-shot.png'
    ]);
    expect(filesOf()).toEqual(['02-shot.png']);
  });

  test('a method that answered nothing and is tried again starts clean too', async () => {
    const add = jest.fn()
      .mockImplementationOnce(async (ctx) => {
        const file = ctx.attachments.file({ name: 'Shot', ext: 'png' });
        fs.writeFileSync(file, 'png');
        ctx.attachments.add({ file });
        return [null, null, null];
      })
      .mockResolvedValue([{}, 200, { ok: true }, {}]);
    apps.applications.calculator = { add };
    const flow = flowWith({ application: 'calculator', method: 'add', retry: { times: 1, delay: 1 } });

    await runCli(flow, { attachments: target() });

    expect(add).toHaveBeenCalledTimes(2);
    expect(flow.steps[0]).not.toHaveProperty('attachments');
    expect(filesOf()).toEqual([]);
  });

  test('what is only made once the step is over is in its last update', async () => {
    const produce = jest.fn(async (file: string) => { fs.writeFileSync(file, 'gif'); });
    apps.applications.calculator = {
      add: jest.fn(async (ctx) => {
        ctx.attachments.defer({ name: 'Recording', ext: 'gif', produce });
        return [{}, 200, { ok: true }, {}];
      })
    };
    const flow = flowWith({ application: 'calculator', method: 'add' });
    const updates = updatesOf(flow);

    await runCli(flow, { attachments: target() });

    expect(produce).toHaveBeenCalledTimes(1);
    expect(updates[updates.length - 1]).toEqual({ status: 'passed', attachments: ['Recording'] });
    // Nothing is said after it: whoever listens takes `passed` for the end
    expect(updates.filter(update => update.status === 'passed')).toHaveLength(1);
  });

  test('each step keeps its own, in a folder of its own', async () => {
    apps.applications.calculator = { add: shooting() };
    const flow = flowWith(
      { application: 'calculator', method: 'add' },
      { application: 'calculator', method: 'add' }
    );

    await runCli(flow, { attachments: target() });

    expect(flow.steps.map(step => step.attachments[0].path)).toEqual([
      'attachments/01-pay/01-calculator-add-0/01-shot.png',
      'attachments/01-pay/02-calculator-add-1/01-shot.png'
    ]);
  });

  test('a step that is switched off is given nothing to keep things in', async () => {
    const flow = flowWith({ application: 'calculator', method: 'add', enabled: false });

    await runCli(flow, { attachments: target() });

    expect(flow.steps[0].execution.status).toBe('skipped');
    expect(filesOf()).toEqual([]);
  });
});
