jest.mock('yargs-parser', () => () => ({}));

import request from 'supertest';
import * as httpServer from '../../src/helpers/httpServer';

const reporter = () => ({
  mimicRequest: jest.fn(),
  mimicResponse: jest.fn(),
  mimicResponseBody: jest.fn()
});

const mimicConfig = (application: string, rep = reporter()) => ({
  application,
  flow: { reporter: rep }
});

// Every test asks for port 0 and lets the OS hand out a free one. Fixed ports
// made this suite flaky on CI: 45000+ falls inside Linux's ephemeral range
// (32768-60999), so a busy runner could claim the same port between listen()
// and connect() and the request came back ECONNREFUSED at random.
//
// The registry in httpServer keys on (application, port), so what keeps the
// tests from reusing each other's server is now the application name alone --
// give every test its own.
const PORT = 0;
const urlOf = (server: any) => `http://127.0.0.1:${server.address().port}`;

afterEach(() => httpServer.stopAll());

describe('httpServer.start', () => {
  test('serves the callback\'s response and reports the exchange', async () => {
    const rep = reporter();

    const server: any = await httpServer.start(mimicConfig('calculator', rep), PORT, (req, res) => {
      res.json({ sum: 3 });
    });

    const res = await request(urlOf(server)).post('/add').send({ a: 1, b: 2 });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ sum: 3 });
    expect(rep.mimicRequest).toHaveBeenCalledWith('calculator', '/add', expect.objectContaining({
      method: 'POST',
      body: { a: 1, b: 2 }
    }));
    expect(rep.mimicResponse).toHaveBeenCalledWith('calculator', '/add');
    expect(rep.mimicResponseBody).toHaveBeenCalledWith({ sum: 3 });
  });

  test('resolves with an http server that is listening', async () => {
    const server: any = await httpServer.start(mimicConfig('httpbin'), PORT, (req, res) => res.json({}));

    expect(server).toBeDefined();
    expect(typeof server.close).toBe('function');
    expect(server.listening).toBe(true);
  });

  test('starting the same application and port again reuses the running server', async () => {
    const first: any = await httpServer.start(mimicConfig('reused'), PORT, (req, res) => res.json({ n: 1 }));

    const second: any = await httpServer.start(mimicConfig('reused'), PORT, (req, res) => res.json({ n: 2 }));

    expect(second).toBe(first);
    const res = await request(urlOf(first)).get('/');
    expect(res.body).toEqual({ n: 1 });
  });

  test('templated responses are rendered against the request body', async () => {
    const server: any = await httpServer.start(mimicConfig('templated'), PORT, (req, res) => {
      res.json({ echoed: '{{name}}' });
    });

    const res = await request(urlOf(server)).post('/').send({ name: 'ana' });
    expect(res.body).toEqual({ echoed: 'ana' });
  });

  test('urlencoded bodies are parsed too', async () => {
    const rep = reporter();
    const server: any = await httpServer.start(mimicConfig('form', rep), PORT, (req, res) => res.json({ ok: true }));

    await request(urlOf(server)).post('/form').type('form').send({ a: '1' });
    expect(rep.mimicRequest).toHaveBeenCalledWith('form', '/form', expect.objectContaining({ body: { a: '1' } }));
  });
});

describe('httpServer.start - where it listens', () => {
  test('only this machine can reach it unless the mimic says otherwise', async () => {
    const server: any = await httpServer.start(mimicConfig('local'), PORT, (req, res) => res.json({}));
    expect(server.address().address).toBe('127.0.0.1');
  });

  test('host widens it, for a system under test that is somewhere else', async () => {
    const config = { ...mimicConfig('containers'), host: '0.0.0.0' };
    const server: any = await httpServer.start(config, PORT, (req, res) => res.json({}));
    expect(server.address().address).toBe('0.0.0.0');
  });

  test('a port somebody else holds is an error, and is not kept as a running server', async () => {
    const holder: any = await httpServer.start(mimicConfig('holder'), PORT, (req, res) => res.json({}));
    const { port } = holder.address();
    const start = () => httpServer.start(mimicConfig('late'), port, (req, res) => res.json({}));

    await expect(start()).rejects.toMatchObject({ code: 'EADDRINUSE' });

    await httpServer.stop('holder');
    const server: any = await start();
    expect(server.listening).toBe(true);
  });

  test('two starts at once share the server instead of fighting for the port', async () => {
    const start = () => httpServer.start(mimicConfig('twice'), PORT, (req, res) => res.json({}));
    const [first, second] = await Promise.all([start(), start()]);
    expect(second).toBe(first);
  });
});

describe('httpServer.stop', () => {
  test('stopping what was never started resolves quietly', async () => {
    await expect(httpServer.stop('not-a-server')).resolves.toBeUndefined();
    await expect(httpServer.stop(undefined)).resolves.toBeUndefined();
  });

  test('stops the application it is given, and no other', async () => {
    const config = mimicConfig('stopped');
    const stopped: any = await httpServer.start(config, PORT, (req, res) => res.json({}));
    const kept: any = await httpServer.start(mimicConfig('kept'), PORT, (req, res) => res.json({}));

    await httpServer.stop(config, PORT + 1);
    expect(stopped.listening).toBe(true);

    await httpServer.stop(config);
    expect(stopped.listening).toBe(false);
    expect(kept.listening).toBe(true);
  });
});

describe('httpServer.stopAll', () => {
  test('the next start answers with its own callback, not the old one', async () => {
    await httpServer.start(mimicConfig('again'), PORT, (req, res) => res.json({ n: 1 }));
    await httpServer.stopAll();

    const server: any = await httpServer.start(mimicConfig('again'), PORT, (req, res) => res.json({ n: 2 }));
    expect((await request(urlOf(server)).get('/')).body).toEqual({ n: 2 });
  });

  test('a request the mimic never answers does not hold it', async () => {
    let received: () => void = () => {};
    const arrived = new Promise<void>(resolve => { received = resolve; });
    const server: any = await httpServer.start(mimicConfig('silent'), PORT, () => received());

    const pending = fetch(urlOf(server)).then(() => 'answered', () => 'cut');
    await arrived;
    await httpServer.stopAll();

    await expect(pending).resolves.toBe('cut');
  });

  test('one that was still starting is stopped too', async () => {
    const starting = httpServer.start(mimicConfig('starting'), PORT, (req, res) => res.json({}));
    await httpServer.stopAll();
    expect((await starting as any).listening).toBe(false);
  });
});
