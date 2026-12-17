// yargs-parser v22 is ESM-only; Node's require(esm) handles it at runtime,
// but jest's module system does not — mock it out.
jest.mock('yargs-parser', () => () => ({}));

// Every route delegates to a helper; the helpers have their own suites, so
// here we only assert the HTTP contract: status codes, shapes and error mapping.
jest.mock('../../src/helpers/flows');
jest.mock('../../src/helpers/inputs');
jest.mock('../../src/helpers/bases');
jest.mock('../../src/helpers/applications');
jest.mock('../../src/helpers/envTransfer');
jest.mock('../../src/helpers/context');
jest.mock('../../src/helpers/contextFiles');
jest.mock('../../src/helpers/testRuns');

import fs from 'fs';
import os from 'os';
import path from 'path';

import express from 'express';
import request from 'supertest';

import * as flows from '../../src/helpers/flows';
import * as inputs from '../../src/helpers/inputs';
import * as bases from '../../src/helpers/bases';
import * as apps from '../../src/helpers/applications';
import * as envTransfer from '../../src/helpers/envTransfer';
import * as contextHelper from '../../src/helpers/context';
import * as contextFiles from '../../src/helpers/contextFiles';
import * as testRuns from '../../src/helpers/testRuns';

import defineRoutes from '../../src/api/routes';

const app = express();
app.use(express.json());
defineRoutes(app);

beforeEach(() => jest.clearAllMocks());

test('the editor receives only the names of built-in replacers', async () => {
  const res = await request(app).get('/api/flows/replacers');
  expect(res.status).toBe(200);
  expect(res.body).toEqual(expect.arrayContaining(['randomName', 'uuid']));
  expect(res.body.every(name => typeof name === 'string')).toBe(true);
});

describe('GET /api/flows', () => {
  test('returns the list', async () => {
    (flows.list as jest.Mock).mockResolvedValue([{ name: 'a.md' }]);
    const res = await request(app).get('/api/flows');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([{ name: 'a.md' }]);
  });

  test('a helper failure becomes a 500', async () => {
    (flows.list as jest.Mock).mockRejectedValue(new Error('disk gone'));
    const res = await request(app).get('/api/flows');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'disk gone' });
  });
});

describe('GET /api/flows/tree', () => {
  test('returns the tree', async () => {
    (flows.tree as jest.Mock).mockResolvedValue([{ type: 'folder', name: 'examples' }]);
    const res = await request(app).get('/api/flows/tree');
    expect(res.status).toBe(200);
    expect(res.body[0].name).toBe('examples');
  });

  test('a helper failure becomes a 500', async () => {
    (flows.tree as jest.Mock).mockRejectedValue(new Error('nope'));
    expect((await request(app).get('/api/flows/tree')).status).toBe(500);
  });
});

describe('POST /api/flows/parse', () => {
  test('passes the value through to the parser', async () => {
    (flows.parseValue as jest.Mock).mockReturnValue({ steps: [] });
    const res = await request(app).post('/api/flows/parse').send({ value: '# t' });
    expect(res.status).toBe(200);
    expect(flows.parseValue).toHaveBeenCalledWith('# t');
  });

  test('defaults to an empty value', async () => {
    (flows.parseValue as jest.Mock).mockReturnValue({});
    await request(app).post('/api/flows/parse').send({});
    expect(flows.parseValue).toHaveBeenCalledWith('');
  });

  test('a parse error becomes a 400', async () => {
    (flows.parseValue as jest.Mock).mockImplementation(() => { throw new Error('bad flow'); });
    const res = await request(app).post('/api/flows/parse').send({ value: 'x' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'bad flow' });
  });
});

describe('AI flow routes', () => {
  test('POST /create/ai returns the generated flow', async () => {
    (flows.createAI as jest.Mock).mockResolvedValue({ content: '# generated' });
    const res = await request(app).post('/api/flows/create/ai').send({ prompt: 'p' });
    expect(res.status).toBe(200);
    expect(flows.createAI).toHaveBeenCalledWith({ prompt: 'p' });
  });

  test('POST /create/ai maps a failure to 400', async () => {
    (flows.createAI as jest.Mock).mockRejectedValue(new Error('no provider'));
    const res = await request(app).post('/api/flows/create/ai').send({ prompt: 'p' });
    expect(res.status).toBe(400);
  });

  test('POST /edit/ai returns the rewritten flow', async () => {
    (flows.editAI as jest.Mock).mockResolvedValue({ content: '# edited' });
    const res = await request(app).post('/api/flows/edit/ai').send({ prompt: 'p', content: 'c' });
    expect(res.status).toBe(200);
  });

  test('POST /edit/ai maps a failure to 400', async () => {
    (flows.editAI as jest.Mock).mockRejectedValue(new Error('boom'));
    expect((await request(app).post('/api/flows/edit/ai').send({})).status).toBe(400);
  });
});

describe('POST /api/flows/start', () => {
  test('answers with just the execution handle', async () => {
    (flows.start as jest.Mock).mockResolvedValue({ execution: { id: 'exec-1' }, steps: ['lots'] });
    const res = await request(app).post('/api/flows/start').send({ path: 'a.md' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ execution: { id: 'exec-1' } });
  });

  test('a failure to start maps to 400', async () => {
    (flows.start as jest.Mock).mockRejectedValue(new Error('already running'));
    const res = await request(app).post('/api/flows/start').send({});
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'already running' });
  });
});

describe('/api/flows/input', () => {
  test('lists what a running flow is waiting for', async () => {
    (inputs.list as jest.Mock).mockReturnValue([{ id: 'req-1', label: 'Barcode' }]);
    const res = await request(app).get('/api/flows/input');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ inputs: [{ id: 'req-1', label: 'Barcode' }] });
  });

  test('answering resumes the step that asked', async () => {
    (inputs.answer as jest.Mock).mockReturnValue(true);
    const res = await request(app).post('/api/flows/input').send({ id: 'req-1', value: 'AC001' });
    expect(res.status).toBe(200);
    expect(inputs.answer).toHaveBeenCalledWith('req-1', 'AC001');
  });

  test('cancelling gives up on the request instead of answering it', async () => {
    (inputs.cancel as jest.Mock).mockReturnValue(true);
    const res = await request(app).post('/api/flows/input').send({ id: 'req-1', cancel: true });
    expect(res.status).toBe(200);
    expect(inputs.cancel).toHaveBeenCalledWith('req-1', 'Input was cancelled');
    expect(inputs.answer).not.toHaveBeenCalled();
  });

  test('a request nobody is waiting for is a 404', async () => {
    (inputs.answer as jest.Mock).mockReturnValue(false);
    const res = await request(app).post('/api/flows/input').send({ id: 'gone', value: 'x' });
    expect(res.status).toBe(404);
  });

  test('an answer without an id is a 400', async () => {
    const res = await request(app).post('/api/flows/input').send({ value: 'x' });
    expect(res.status).toBe(400);
    expect(inputs.answer).not.toHaveBeenCalled();
  });
});

describe('GET /api/flows/user', () => {
  test('reads the flow at the given path', async () => {
    (flows.getUserFlow as jest.Mock).mockResolvedValue({ title: 'T' });
    const res = await request(app).get('/api/flows/user').query({ path: 'examples/a.md' });
    expect(res.status).toBe(200);
    expect(flows.getUserFlow).toHaveBeenCalledWith('examples/a.md');
  });

  test('a missing flow is a 404', async () => {
    (flows.getUserFlow as jest.Mock).mockRejectedValue(new Error('not found'));
    const res = await request(app).get('/api/flows/user').query({ path: 'nope.md' });
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not found' });
  });
});

describe('flow file and folder routes', () => {
  test('POST /folder creates a folder', async () => {
    (flows.createFolder as jest.Mock).mockResolvedValue({ relativePath: 'new' });
    const res = await request(app).post('/api/flows/folder').send({ path: 'new' });
    expect(res.body).toEqual({ success: true, relativePath: 'new' });
    expect(flows.createFolder).toHaveBeenCalledWith('new');
  });

  test('POST /file forwards path, content and overwrite', async () => {
    (flows.saveFile as jest.Mock).mockResolvedValue({ relativePath: 'a.md' });
    await request(app).post('/api/flows/file').send({ path: 'a.md', content: '# t', overwrite: true });
    expect(flows.saveFile).toHaveBeenCalledWith({
      relativePath: 'a.md', content: '# t', overwrite: true
    });
  });

  test('POST /file defaults overwrite to false', async () => {
    (flows.saveFile as jest.Mock).mockResolvedValue({});
    await request(app).post('/api/flows/file').send({ path: 'a.md', content: 'x' });
    expect((flows.saveFile as jest.Mock).mock.calls[0][0].overwrite).toBe(false);
  });

  test('an existing file maps EEXISTS to 409', async () => {
    const error: NodeJS.ErrnoException = new Error('File already exists');
    error.code = 'EEXISTS';
    (flows.saveFile as jest.Mock).mockRejectedValue(error);
    const res = await request(app).post('/api/flows/file').send({ path: 'a.md' });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'File already exists' });
  });

  test('PUT /properties rewrites the frontmatter', async () => {
    (flows.saveProperties as jest.Mock).mockResolvedValue({ relativePath: 'a.md' });
    await request(app).put('/api/flows/properties').send({ path: 'a.md', properties: { title: 'T' } });
    expect(flows.saveProperties).toHaveBeenCalledWith({
      relativePath: 'a.md', properties: { title: 'T' }
    });
  });

  test('POST /rename moves a file', async () => {
    (flows.rename as jest.Mock).mockResolvedValue({ relativePath: 'b.md' });
    await request(app).post('/api/flows/rename').send({ from: 'a.md', to: 'b.md' });
    expect(flows.rename).toHaveBeenCalledWith('a.md', 'b.md');
  });

  test('DELETE /file accepts the path in the body', async () => {
    (flows.remove as jest.Mock).mockResolvedValue({ removed: true });
    const res = await request(app).delete('/api/flows/file').send({ path: 'a.md' });
    expect(res.body).toEqual({ success: true, removed: true });
    expect(flows.remove).toHaveBeenCalledWith('a.md');
  });

  test('DELETE /file falls back to the query string', async () => {
    (flows.remove as jest.Mock).mockResolvedValue({ removed: true });
    await request(app).delete('/api/flows/file').query({ path: 'q.md' });
    expect(flows.remove).toHaveBeenCalledWith('q.md');
  });

  test('a non-Error rejection still produces a message', async () => {
    (flows.remove as jest.Mock).mockRejectedValue('plain string');
    const res = await request(app).delete('/api/flows/file').send({ path: 'a.md' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'plain string' });
  });
});

describe('/api/views', () => {
  test('GET returns the views document', async () => {
    (bases.load as jest.Mock).mockResolvedValue({ views: [{ name: 'All' }] });
    const res = await request(app).get('/api/views');
    expect(res.status).toBe(200);
    expect(res.body.views[0].name).toBe('All');
  });

  test('GET maps a read failure to 500', async () => {
    (bases.load as jest.Mock).mockRejectedValue(new Error('bad yaml'));
    expect((await request(app).get('/api/views')).status).toBe(500);
  });

  test('PUT saves and returns the normalized document', async () => {
    (bases.save as jest.Mock).mockResolvedValue({ views: [] });
    const res = await request(app).put('/api/views').send({ views: [] });
    expect(res.status).toBe(200);
    expect(bases.save).toHaveBeenCalledWith({ views: [] });
  });

  test('PUT maps a save failure to 400', async () => {
    (bases.save as jest.Mock).mockRejectedValue(new Error('invalid'));
    expect((await request(app).put('/api/views').send({})).status).toBe(400);
  });

  test('GET /query passes folder and view through', async () => {
    (bases.query as jest.Mock).mockResolvedValue({ rows: [] });
    await request(app).get('/api/views/query').query({ folder: 'payments', view: 'All' });
    expect(bases.query).toHaveBeenCalledWith({ folder: 'payments', view: 'All' });
  });

  test('GET /query defaults folder to the whole tree and leaves view unset', async () => {
    (bases.query as jest.Mock).mockResolvedValue({ rows: [] });
    await request(app).get('/api/views/query');
    expect(bases.query).toHaveBeenCalledWith({ folder: '', view: undefined });
  });

  test('GET /query maps an evaluation failure to 400', async () => {
    (bases.query as jest.Mock).mockRejectedValue(new Error('bad formula'));
    expect((await request(app).get('/api/views/query')).status).toBe(400);
  });

  test('GET /operators serves the filter catalog', async () => {
    (bases.filters.catalog as jest.Mock).mockReturnValue({
      conjunctions: [{ id: 'and', label: 'All of the following are true' }],
      operators: [{ id: 'is', label: 'is', types: ['text'], input: 'same' }],
      types: ['text']
    });

    const res = await request(app).get('/api/views/operators');
    expect(res.status).toBe(200);
    expect(res.body.operators[0].id).toBe('is');
  });

  test('POST /preview counts what a candidate view would list, without saving', async () => {
    (bases.query as jest.Mock).mockResolvedValue({
      rows: [{ name: 'a.md' }, { name: 'b.md' }],
      total: 7,
      errors: [],
      columns: []
    });

    const document = { views: [{ name: 'All' }] };
    const res = await request(app).post('/api/views/preview')
      .send({ folder: 'payments', view: 'All', document });

    expect(res.status).toBe(200);
    // Counts only: the rows themselves are not what the editor asked for
    expect(res.body).toEqual({ matched: 2, total: 7, errors: [] });
    expect(bases.query).toHaveBeenCalledWith({ folder: 'payments', view: 'All', document });
    expect(bases.save).not.toHaveBeenCalled();
  });

  test('POST /preview defaults the folder and leaves the view unset', async () => {
    (bases.query as jest.Mock).mockResolvedValue({ rows: [], total: 0, errors: [] });
    await request(app).post('/api/views/preview').send({});
    expect(bases.query).toHaveBeenCalledWith({ folder: '', view: undefined, document: undefined });
  });

  test('POST /preview maps an evaluation failure to 400', async () => {
    (bases.query as jest.Mock).mockRejectedValue(new Error('bad formula'));
    expect((await request(app).post('/api/views/preview').send({})).status).toBe(400);
  });
});

describe('/api/test-runs', () => {
  test('GET returns the run list', async () => {
    (testRuns.list as jest.Mock).mockResolvedValue([{ id: '2026-08-20_10-00-00', status: 'passed' }]);
    const res = await request(app).get('/api/test-runs');
    expect(res.status).toBe(200);
    expect(res.body[0].id).toBe('2026-08-20_10-00-00');
  });

  test('GET maps a read failure to 500', async () => {
    (testRuns.list as jest.Mock).mockRejectedValue(new Error('disk gone'));
    expect((await request(app).get('/api/test-runs')).status).toBe(500);
  });

  test('POST starts a folder run and answers with it', async () => {
    (testRuns.startFolderRun as jest.Mock).mockResolvedValue({ id: 'r1', status: 'running' });

    const res = await request(app)
      .post('/api/test-runs')
      .send({ environment: 'local', folder: 'payments', view: 'All', files: ['payments/a.md'] });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ run: { id: 'r1', status: 'running' } });
    expect(testRuns.startFolderRun).toHaveBeenCalledWith(expect.objectContaining({
      environment: 'local',
      folder: 'payments',
      view: 'All',
      files: ['payments/a.md']
    }));
  });

  test('POST maps a refusal to 400', async () => {
    (testRuns.startFolderRun as jest.Mock).mockRejectedValue(new Error('No flows to run'));
    const res = await request(app).post('/api/test-runs').send({ environment: 'local' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'No flows to run' });
  });

  test('GET /:id answers the run summary', async () => {
    (testRuns.get as jest.Mock).mockResolvedValue({ id: 'r1', flows: [] });
    const res = await request(app).get('/api/test-runs/r1');
    expect(res.status).toBe(200);
    expect(testRuns.get).toHaveBeenCalledWith('r1');
  });

  test('GET /:id maps a missing run to 404', async () => {
    (testRuns.get as jest.Mock).mockRejectedValue(new Error('Test run not found'));
    const res = await request(app).get('/api/test-runs/nope');
    expect(res.status).toBe(404);
  });

  test('GET /:id/report answers the report as HTML', async () => {
    (testRuns.report as jest.Mock).mockResolvedValue('<!DOCTYPE html><html></html>');
    const res = await request(app).get('/api/test-runs/r1/report');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/html');
    expect(res.text).toContain('<!DOCTYPE html>');
    expect(testRuns.report).toHaveBeenCalledWith('r1');
  });

  test('GET /:id/report maps a missing run to 404', async () => {
    (testRuns.report as jest.Mock).mockRejectedValue(new Error('Test run not found'));
    expect((await request(app).get('/api/test-runs/nope/report')).status).toBe(404);
  });

  test('GET /:id/flow passes the id and the file through', async () => {
    (testRuns.getFlow as jest.Mock).mockResolvedValue({ title: 'A', results: {} });
    const res = await request(app).get('/api/test-runs/r1/flow').query({ path: 'payments/a.md' });
    expect(res.status).toBe(200);
    expect(testRuns.getFlow).toHaveBeenCalledWith('r1', 'payments/a.md');
  });

  test('GET /:id/flow maps a missing copy to 404', async () => {
    (testRuns.getFlow as jest.Mock).mockRejectedValue(new Error('Flow not found'));
    expect((await request(app).get('/api/test-runs/r1/flow')).status).toBe(404);
  });

  describe('GET /:id/attachments/*', () => {
    // The helper is mocked, the file is not: what is being tested is that it
    // is really sent, with the type the run gave it
    let root: string;
    const relative = 'attachments/01-pay/02-browser-signin/01-order-confirmed.png';
    const bytes = Buffer.from('0123456789');

    beforeAll(() => {
      root = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-routes-'));
      fs.mkdirSync(path.dirname(path.join(root, relative)), { recursive: true });
      fs.writeFileSync(path.join(root, relative), bytes);
    });

    afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

    const found = (overrides = {}) => ({ root, path: relative, kind: 'image', contentType: 'image/png', ...overrides });

    test('sends the file, as what it is and nothing else', async () => {
      (testRuns.attachment as jest.Mock).mockResolvedValue(found());

      const res = await request(app).get(`/api/test-runs/r1/${relative}`);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('image/png');
      expect(res.headers['x-content-type-options']).toBe('nosniff');
      expect(Buffer.compare(res.body, bytes)).toBe(0);
    });

    test('passes the run and the path on, one decoded segment at a time', async () => {
      (testRuns.attachment as jest.Mock).mockResolvedValue(found());

      await request(app).get('/api/test-runs/r1/attachments/01-pay/a%20b/..%2Fc.png');

      expect(testRuns.attachment).toHaveBeenCalledWith('r1', ['attachments', '01-pay', 'a b', '../c.png']);
    });

    test('answers part of a file, which is how a video is scrubbed', async () => {
      (testRuns.attachment as jest.Mock).mockResolvedValue(found({ contentType: 'video/webm' }));

      const res = await request(app).get(`/api/test-runs/r1/${relative}`).set('Range', 'bytes=2-5');

      expect(res.status).toBe(206);
      expect(res.headers['content-range']).toBe('bytes 2-5/10');
      expect(res.headers['content-type']).toBe('video/webm');
    });

    test('a path that is not an attachment of the run is a 404', async () => {
      (testRuns.attachment as jest.Mock).mockRejectedValue(new Error('Attachment not found'));

      const res = await request(app).get('/api/test-runs/r1/attachments/nope.png');

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Attachment not found' });
    });

    test('a file that went away between being found and being sent is a 404 too', async () => {
      (testRuns.attachment as jest.Mock).mockResolvedValue(found({ path: 'attachments/gone.png' }));

      const res = await request(app).get('/api/test-runs/r1/attachments/gone.png');

      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'Attachment not found' });
    });
  });
});

describe('/api/environment/all-possible', () => {
  test('returns the environment names', async () => {
    (apps.allPossibleEnvironments as jest.Mock).mockResolvedValue(['local', 'prod']);
    const res = await request(app).get('/api/environment/all-possible');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(['local', 'prod']);
  });

  test('a failure maps to 500 with a generic message', async () => {
    (apps.allPossibleEnvironments as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await request(app).get('/api/environment/all-possible');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch environments' });
  });
});

describe('GET /api/environment/status', () => {
  test('returns the env-files matrix', async () => {
    const status = { environments: ['local'], applications: [], summary: { total: 0, missing: 0, creatable: 0, incomplete: 0 } };
    (apps.environmentsStatus as jest.Mock).mockResolvedValue(status);
    const res = await request(app).get('/api/environment/status');
    expect(res.status).toBe(200);
    expect(res.body).toEqual(status);
  });

  test('a failure maps to 500 with a generic message', async () => {
    (apps.environmentsStatus as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await request(app).get('/api/environment/status');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to fetch environments status' });
  });
});

describe('POST /api/environment/readiness', () => {
  const FLOW = [
    '```step', 'application: calculator', 'method: add', '```', ''
  ].join('\n');

  test('answers with what the flow needs and what is missing', async () => {
    const readiness = {
      environment: 'uat',
      environments: ['local', 'uat'],
      known: true,
      applications: ['calculator'],
      missing: [{ application: 'calculator', file: 'applications/calculator/env/uat.env', path: '/x', hasTemplate: true }],
      ready: false
    };
    (apps.environmentReadiness as jest.Mock).mockResolvedValue(readiness);
    (apps.readinessError as jest.Mock).mockReturnValue('Missing environment file for "uat"');

    const res = await request(app)
      .post('/api/environment/readiness')
      .send({ environment: 'uat', value: FLOW });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...readiness, error: 'Missing environment file for "uat"' });

    // The steps of the flow are what the check is asked about
    const [steps, environment] = (apps.environmentReadiness as jest.Mock).mock.calls[0];
    expect(steps.map(step => step.application)).toEqual(['calculator']);
    expect(environment).toBe('uat');
  });

  test('a flow that cannot be parsed is asked about with no steps', async () => {
    (apps.environmentReadiness as jest.Mock).mockResolvedValue({ ready: true, missing: [] });
    (apps.readinessError as jest.Mock).mockReturnValue(null);

    const res = await request(app)
      .post('/api/environment/readiness')
      .send({ environment: 'local', value: '```step\nnot: [valid' });

    expect(res.status).toBe(200);
    expect((apps.environmentReadiness as jest.Mock).mock.calls[0][0]).toEqual([]);
  });

  test('a value that is not a document at all is asked about with no steps', async () => {
    (apps.environmentReadiness as jest.Mock).mockResolvedValue({ ready: true, missing: [] });
    (apps.readinessError as jest.Mock).mockReturnValue(null);

    const res = await request(app)
      .post('/api/environment/readiness')
      .send({ environment: 'local', value: 42 });

    expect(res.status).toBe(200);
    expect((apps.environmentReadiness as jest.Mock).mock.calls[0][0]).toEqual([]);
  });

  test('the applications can be named directly, without a flow to parse', async () => {
    (apps.environmentReadiness as jest.Mock).mockResolvedValue({ ready: true, missing: [] });
    (apps.readinessError as jest.Mock).mockReturnValue(null);

    await request(app)
      .post('/api/environment/readiness')
      .send({ environment: 'local', applications: ['shop', 'payments'] });

    expect((apps.environmentReadiness as jest.Mock).mock.calls[0][0])
      .toEqual([{ application: 'shop' }, { application: 'payments' }]);
  });

  test('the environment is required', async () => {
    const res = await request(app).post('/api/environment/readiness').send({ value: FLOW });
    expect(res.status).toBe(400);
    expect(apps.environmentReadiness).not.toHaveBeenCalled();
  });

  test('a failure maps to 500 with a generic message', async () => {
    (apps.environmentReadiness as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await request(app).post('/api/environment/readiness').send({ environment: 'local', value: FLOW });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to check the environment' });
  });
});

describe('POST /api/environment/create-missing', () => {
  test('creates the missing files, passing the narrowing through', async () => {
    const created = [{ application: 'a', environment: 'prod', path: '/x/prod.env' }];
    (apps.createMissingEnvFiles as jest.Mock).mockResolvedValue(created);

    const res = await request(app)
      .post('/api/environment/create-missing')
      .send({ environment: 'prod', application: 'a' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, created });
    expect(apps.createMissingEnvFiles).toHaveBeenCalledWith({ environment: 'prod', application: 'a' });
  });

  test('a failure maps to 500 with a generic message', async () => {
    (apps.createMissingEnvFiles as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await request(app).post('/api/environment/create-missing').send({});
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to create missing env files' });
  });
});

describe('GET /api/environment/variables', () => {
  test('returns the inventory the export tree renders', async () => {
    const inventory = { applications: [{ name: 'a', slug: 'a', environments: [] }] };
    (envTransfer.inventory as jest.Mock).mockResolvedValue(inventory);

    const res = await request(app).get('/api/environment/variables');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(inventory);
  });

  test('a failure maps to 500 with a generic message', async () => {
    (envTransfer.inventory as jest.Mock).mockRejectedValue(new Error('boom'));
    const res = await request(app).get('/api/environment/variables');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'Failed to list the environment variables' });
  });
});

describe('POST /api/environment/export', () => {
  const selection = [{ application: 'payments', environment: 'uat', keys: ['API_URL'] }];

  test('answers with the document for the selection', async () => {
    const result = { yaml: 'version: 1\n', summary: { applications: 1, environments: 1, variables: 1 } };
    (envTransfer.exportSelection as jest.Mock).mockResolvedValue(result);

    const res = await request(app).post('/api/environment/export').send({ selection });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(result);
    expect(envTransfer.exportSelection).toHaveBeenCalledWith(selection);
  });

  test('an empty selection maps to 400 with the message', async () => {
    (envTransfer.exportSelection as jest.Mock)
      .mockRejectedValue(new Error('Invalid selection: pick at least one variable to export'));

    const res = await request(app).post('/api/environment/export').send({});

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid selection: pick at least one variable to export' });
  });

  test('any other failure maps to 500', async () => {
    (envTransfer.exportSelection as jest.Mock).mockRejectedValue(new Error('disk gone'));
    const res = await request(app).post('/api/environment/export').send({ selection });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'disk gone' });
  });
});

describe('POST /api/environment/import', () => {
  const yaml = 'applications:\n  payments:\n    uat:\n      API_URL: https://uat\n';

  test('writes the document and answers with the report', async () => {
    const result = { dryRun: false, files: [], skipped: [], summary: { files: 0 } };
    (envTransfer.importDocument as jest.Mock).mockResolvedValue(result);

    const res = await request(app).post('/api/environment/import').send({ yaml });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, ...result });
    expect(envTransfer.importDocument).toHaveBeenCalledWith(yaml, { dryRun: false });
  });

  test('dryRun is passed through, so the UI can preview', async () => {
    (envTransfer.importDocument as jest.Mock).mockResolvedValue({ dryRun: true });

    await request(app).post('/api/environment/import').send({ yaml, dryRun: true });

    expect(envTransfer.importDocument).toHaveBeenCalledWith(yaml, { dryRun: true });
  });

  test('a document that is not one maps to 400 with the message', async () => {
    (envTransfer.importDocument as jest.Mock).mockRejectedValue(new Error('Invalid YAML: bad'));
    const res = await request(app).post('/api/environment/import').send({ yaml: 'a: [' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid YAML: bad' });
  });

  test('any other failure maps to 500', async () => {
    (envTransfer.importDocument as jest.Mock).mockRejectedValue(new Error('disk gone'));
    const res = await request(app).post('/api/environment/import').send({ yaml });
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'disk gone' });
  });
});

describe('/api/context', () => {
  test('returns the directory and its git state', async () => {
    (contextHelper.info as jest.Mock).mockResolvedValue({
      path: '/home/someone/ronsel',
      name: 'ronsel',
      custom: false,
      git: { branch: 'main', changes: [] }
    });

    const res = await request(app).get('/api/context');

    expect(res.status).toBe(200);
    expect(res.body.name).toBe('ronsel');
    expect(res.body.git.branch).toBe('main');
  });

  test('a failure maps to 500', async () => {
    (contextHelper.info as jest.Mock).mockRejectedValue(new Error('no such directory'));
    const res = await request(app).get('/api/context');
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: 'no such directory' });
  });
});

describe('/api/context/git', () => {
  test('pull answers with what git printed', async () => {
    (contextHelper.pull as jest.Mock).mockResolvedValue({ output: 'Already up to date.' });
    const res = await request(app).post('/api/context/git/pull');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, output: 'Already up to date.' });
  });

  test('commit passes the message and the selected paths through', async () => {
    (contextHelper.commit as jest.Mock).mockResolvedValue({ output: '1 file changed' });

    const res = await request(app)
      .post('/api/context/git/commit')
      .send({ message: 'update the login flow', paths: ['flows/login.md'] });

    expect(res.status).toBe(200);
    expect(contextHelper.commit).toHaveBeenCalledWith({
      message: 'update the login flow',
      paths: ['flows/login.md']
    });
  });

  test('a git failure is a 400 carrying its message', async () => {
    (contextHelper.commit as jest.Mock).mockRejectedValue(new Error('Nothing staged to commit'));
    const res = await request(app).post('/api/context/git/commit').send({ message: 'x' });
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Nothing staged to commit' });
  });

  test('push answers the same way', async () => {
    (contextHelper.push as jest.Mock).mockResolvedValue({ output: 'To github.com' });
    const res = await request(app).post('/api/context/git/push');
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
  });

  test('a push with no remote is a 400', async () => {
    (contextHelper.push as jest.Mock).mockRejectedValue(new Error('This repository has no remote to push to'));
    const res = await request(app).post('/api/context/git/push');
    expect(res.status).toBe(400);
  });

  test('branches answers with the list the menu draws', async () => {
    (contextHelper.branches as jest.Mock).mockResolvedValue({
      current: 'main',
      local: [{ name: 'main', current: true, upstream: 'origin/main', remote: null, local: null }],
      remote: []
    });

    const res = await request(app).get('/api/context/git/branches');

    expect(res.status).toBe(200);
    expect(res.body.current).toBe('main');
    expect(res.body.local).toHaveLength(1);
  });

  test('checkout passes the branch and how to reach it through', async () => {
    (contextHelper.checkout as jest.Mock).mockResolvedValue({
      output: "Switched to a new branch 'feature'",
      branch: 'feature'
    });

    const res = await request(app)
      .post('/api/context/git/checkout')
      .send({ branch: 'feature', create: true, from: 'main' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      success: true,
      output: "Switched to a new branch 'feature'",
      branch: 'feature'
    });
    expect(contextHelper.checkout).toHaveBeenCalledWith({
      branch: 'feature',
      create: true,
      from: 'main'
    });
  });

  test('a checkout git refuses is a 400 carrying its reason', async () => {
    (contextHelper.checkout as jest.Mock).mockRejectedValue(
      new Error('Your local changes would be overwritten')
    );

    const res = await request(app).post('/api/context/git/checkout').send({ branch: 'other' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Your local changes would be overwritten' });
  });

  test('fetch answers with what git printed', async () => {
    (contextHelper.fetch as jest.Mock).mockResolvedValue({ output: '* [new branch] theirs' });
    const res = await request(app).post('/api/context/git/fetch');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, output: '* [new branch] theirs' });
  });

  test('diff answers with both sides of the file asked for', async () => {
    const result = {
      path: 'flows/login.md',
      status: 'modified',
      from: null,
      original: '# before',
      modified: '# after',
      binary: false
    };
    (contextHelper.diff as jest.Mock).mockResolvedValue(result);

    const res = await request(app).get('/api/context/git/diff').query({ path: 'flows/login.md' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(result);
    expect(contextHelper.diff).toHaveBeenCalledWith('flows/login.md');
  });

  test('a diff of a path outside the context is a 400', async () => {
    (contextHelper.diff as jest.Mock).mockRejectedValue(
      new Error('"../x" is not a file of this directory')
    );

    const res = await request(app).get('/api/context/git/diff').query({ path: '../x' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: '"../x" is not a file of this directory' });
  });

  test('a diff with no path still reaches the helper, which refuses it', async () => {
    (contextHelper.diff as jest.Mock).mockRejectedValue(new Error('"" is not a file of this directory'));

    const res = await request(app).get('/api/context/git/diff');

    expect(res.status).toBe(400);
    expect(contextHelper.diff).toHaveBeenCalledWith('');
  });
});

describe('/api/context/files', () => {
  const taken = () => Object.assign(
    new Error('A file or folder with that name already exists'),
    { code: 'EEXISTS' }
  );

  test('lists the context directory when no path is given', async () => {
    const directories = { '': [{ name: 'flows', path: 'flows', type: 'folder', ignored: false, link: false }] };
    (contextFiles.list as jest.Mock).mockResolvedValue(directories);

    const res = await request(app).get('/api/context/files');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ directories });
    expect(contextFiles.list).toHaveBeenCalledWith(undefined);
  });

  test('lists every directory asked about, in one call', async () => {
    (contextFiles.list as jest.Mock).mockResolvedValue({ '': [], flows: [] });

    const res = await request(app).get('/api/context/files?path=&path=flows');

    expect(res.status).toBe(200);
    expect(contextFiles.list).toHaveBeenCalledWith(['', 'flows']);
  });

  test('a directory outside the context is a 400', async () => {
    (contextFiles.list as jest.Mock).mockRejectedValue(new Error('".." is outside of the context directory'));

    const res = await request(app).get('/api/context/files').query({ path: '..' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: '".." is outside of the context directory' });
  });

  test('reads a file', async () => {
    const file = { path: 'flows/a.md', size: 3, content: '# A', binary: false, tooLarge: false };
    (contextFiles.read as jest.Mock).mockResolvedValue(file);

    const res = await request(app).get('/api/context/files/content').query({ path: 'flows/a.md' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual(file);
    expect(contextFiles.read).toHaveBeenCalledWith('flows/a.md');
  });

  test('a file that is not there is a 404', async () => {
    (contextFiles.read as jest.Mock).mockRejectedValue(new Error('File not found: gone.md'));

    const res = await request(app).get('/api/context/files/content').query({ path: 'gone.md' });

    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'File not found: gone.md' });
  });

  test('reading a folder is a 400', async () => {
    (contextFiles.read as jest.Mock).mockRejectedValue(new Error('"flows" is not a file'));

    expect((await request(app).get('/api/context/files/content').query({ path: 'flows' })).status).toBe(400);
  });

  test('saves a file', async () => {
    (contextFiles.write as jest.Mock).mockResolvedValue({ path: 'flows/a.md' });

    const res = await request(app).put('/api/context/files/content').send({ path: 'flows/a.md', content: '# B' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, path: 'flows/a.md' });
    expect(contextFiles.write).toHaveBeenCalledWith('flows/a.md', '# B');
  });

  test('a save the helper refuses is a 400', async () => {
    (contextFiles.write as jest.Mock).mockRejectedValue(new Error('"flows" is not a file'));

    expect((await request(app).put('/api/context/files/content').send({ path: 'flows' })).status).toBe(400);
  });

  test('creates a file or a folder', async () => {
    (contextFiles.create as jest.Mock).mockResolvedValue({ path: 'flows/eu', type: 'folder' });

    const res = await request(app).post('/api/context/files').send({ path: 'flows/eu', type: 'folder' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, path: 'flows/eu', type: 'folder' });
    expect(contextFiles.create).toHaveBeenCalledWith('flows/eu', { type: 'folder', content: undefined });
  });

  test('creating over something that exists is a 409', async () => {
    (contextFiles.create as jest.Mock).mockRejectedValue(taken());

    const res = await request(app).post('/api/context/files').send({ path: 'flows/a.md' });

    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'A file or folder with that name already exists' });
  });

  test('renames', async () => {
    (contextFiles.rename as jest.Mock).mockResolvedValue({ path: 'flows/b.md', previousPath: 'flows/a.md' });

    const res = await request(app).post('/api/context/files/rename').send({ from: 'flows/a.md', to: 'flows/b.md' });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, path: 'flows/b.md', previousPath: 'flows/a.md' });
    expect(contextFiles.rename).toHaveBeenCalledWith('flows/a.md', 'flows/b.md');
  });

  test('renaming onto a name that is taken is a 409, and a missing file a 404', async () => {
    (contextFiles.rename as jest.Mock).mockRejectedValueOnce(taken());
    expect((await request(app).post('/api/context/files/rename').send({ from: 'a', to: 'b' })).status).toBe(409);

    (contextFiles.rename as jest.Mock).mockRejectedValueOnce(new Error('File not found: a'));
    expect((await request(app).post('/api/context/files/rename').send({ from: 'a', to: 'b' })).status).toBe(404);
  });

  test('duplicates, answering with the path of the copy', async () => {
    (contextFiles.duplicate as jest.Mock).mockResolvedValue({
      path: 'flows/a copy.md',
      previousPath: 'flows/a.md',
      type: 'file'
    });

    const res = await request(app).post('/api/context/files/duplicate').send({ path: 'flows/a.md' });

    expect(res.status).toBe(200);
    expect(res.body.path).toBe('flows/a copy.md');
    expect(contextFiles.duplicate).toHaveBeenCalledWith('flows/a.md');
  });

  test('duplicating what is not there is a 404', async () => {
    (contextFiles.duplicate as jest.Mock).mockRejectedValue(new Error('File not found: gone.md'));

    expect((await request(app).post('/api/context/files/duplicate').send({ path: 'gone.md' })).status).toBe(404);
  });

  test('deletes, with the path in the query string or in the body', async () => {
    (contextFiles.remove as jest.Mock).mockResolvedValue({ path: 'flows/a.md' });

    const byQuery = await request(app).delete('/api/context/files').query({ path: 'flows/a.md' });
    expect(byQuery.status).toBe(200);
    expect(byQuery.body).toEqual({ success: true, path: 'flows/a.md' });

    const byBody = await request(app).delete('/api/context/files').send({ path: 'flows/team' });
    expect(byBody.status).toBe(200);

    expect((contextFiles.remove as jest.Mock).mock.calls).toEqual([['flows/a.md'], ['flows/team']]);
  });

  test('deleting the context directory itself is a 400', async () => {
    (contextFiles.remove as jest.Mock).mockRejectedValue(new Error('A path is required'));

    const res = await request(app).delete('/api/context/files');

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'A path is required' });
  });

  test('a failure with no message still answers', async () => {
    (contextFiles.remove as jest.Mock).mockRejectedValue('boom');

    const res = await request(app).delete('/api/context/files').query({ path: 'x' });

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'boom' });
  });
});
