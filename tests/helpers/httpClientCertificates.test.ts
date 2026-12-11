// `skipCertCheck`, on the wire: the real httpClient and the real axios against
// real HTTPS servers whose certificate nobody signed. What is at stake is not
// so much the request that skips the check as every other one: the Jira and
// SharePoint clients send credentials from this same process, with a plain
// axios, while flows run.

import http from 'http';
import http2 from 'http2';
import https from 'https';
import net from 'net';
import type { AddressInfo } from 'net';

import axios from 'axios';

import * as httpClient from '../../src/helpers/httpClient';
import { createReporterMock } from '../mocks/reporter.mock';
import { cert, key } from '../mocks/selfSignedCert';

const REFUSED = { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' };

/** The paths each server was asked for, in order. */
let asked: string[];

/** The requests to `/held`, waiting for the test to let them be answered. */
let held: (() => void)[];
let onHeld: () => void;

const answer = (name: string) => (req: any, res: any) => {
  asked.push(`${name} ${req.url}`);

  const reply = () => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ server: name }));
  };

  if (req.url === '/held') {
    held.push(reply);
    onHeld();
    return;
  }

  reply();
};

const servers: net.Server[] = [];
const sockets = new Set<net.Socket>();

const listen = async (server: net.Server) => {
  servers.push(server);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', () => resolve()); });
  return (server.address() as AddressInfo).port;
};

let target: string;
let integration: string;
let overHttp2: string;
let redirecting: string;
let proxyPort: number;

beforeAll(async () => {
  target = `https://127.0.0.1:${await listen(https.createServer({ key, cert }, answer('target')))}`;
  integration = `https://127.0.0.1:${await listen(https.createServer({ key, cert }, answer('integration')))}`;
  overHttp2 = `https://127.0.0.1:${await listen(http2.createSecureServer({ key, cert }, answer('http2')))}`;

  redirecting = `http://127.0.0.1:${await listen(http.createServer((req, res) => {
    res.writeHead(302, { Location: `${target}${req.url}` });
    res.end();
  }))}`;

  // A proxy that opens tunnels, which is how an HTTPS request goes through one
  const proxy = http.createServer();
  proxy.on('connect', (req, client) => {
    asked.push(`proxy ${req.url}`);
    const [host, port] = String(req.url).split(':');
    const upstream = net.connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.pipe(client).pipe(upstream);
    });
    upstream.on('error', () => client.destroy());
  });
  proxyPort = await listen(proxy);
});

afterAll(async () => {
  sockets.forEach(socket => socket.destroy());
  await Promise.all(servers.map(server => new Promise<void>(resolve => { server.close(() => resolve()); })));
});

beforeEach(() => {
  asked = [];
  held = [];
  onHeld = () => {};
});

const app = (baseUrl = target) => ({
  name: 'shop',
  env: { BASE_URL: baseUrl } as Record<string, string>,
  reporter: createReporterMock()
});

/** What an integration does: a plain axios request with its credentials. */
const asIntegration = (baseUrl = integration) =>
  axios.get(`${baseUrl}/issue`, { headers: { Authorization: 'Bearer secret' } });

/** A request that skips the check and is still waiting for its answer. */
const skippedInFlight = async () => {
  const arrived = new Promise<void>(resolve => { onHeld = resolve; });
  const response = httpClient.get(app(), '/held', { skipCertCheck: true });
  await arrived;
  return { response, answer: held[held.length - 1] };
};

describe('the request that asked', () => {
  test('gets its answer from a server whose certificate is not valid', async () => {
    const [, status, body] = await httpClient.get(app(), '/', { skipCertCheck: true });

    expect(status).toBe(200);
    expect(body).toEqual({ server: 'target' });
  });

  test.each([undefined, false])('is refused when skipCertCheck is %s', async (skipCertCheck) => {
    await expect(httpClient.get(app(), '/', { skipCertCheck })).rejects.toMatchObject(REFUSED);
    expect(asked).toEqual([]);
  });

  test('takes the skip along when it is redirected', async () => {
    const [, status] = await httpClient.get(app(redirecting), '/home', { skipCertCheck: true });

    expect(status).toBe(200);
    expect(asked).toEqual(['target /home']);
  });

  test('takes it through a proxy', async () => {
    const proxy = { protocol: 'http', host: '127.0.0.1', port: proxyPort };

    await httpClient.get(app(), '/', { skipCertCheck: true, proxy });
    expect(asked).toEqual([`proxy ${target.slice('https://'.length)}`, 'target /']);

    await expect(httpClient.get(app(), '/', { proxy })).rejects.toMatchObject(REFUSED);
  });

  test('skips it over HTTP/2 too', async () => {
    const [, status] = await httpClient.get(app(overHttp2), '/', { skipCertCheck: true, httpVersion: 2 });

    expect(status).toBe(200);
    expect(asked).toEqual(['http2 /']);
  });
});

describe('every other request', () => {
  test('is checked while one that skips the check is in flight', async () => {
    const skipped = await skippedInFlight();

    await expect(asIntegration()).rejects.toMatchObject(REFUSED);
    await expect(httpClient.get(app(integration), '/')).rejects.toMatchObject(REFUSED);

    skipped.answer();
    await skipped.response;

    // The credentials never left: nothing but the skipped request was served
    expect(asked).toEqual(['target /held']);
  });

  test('is checked after several of them overlapped', async () => {
    const first = await skippedInFlight();
    const second = await skippedInFlight();

    first.answer();
    await first.response;
    second.answer();
    await second.response;

    await expect(asIntegration()).rejects.toMatchObject(REFUSED);
  });

  test('is not sent over a connection that one of them left open', async () => {
    await httpClient.get(app(), '/', { skipCertCheck: true });

    await expect(asIntegration(target)).rejects.toMatchObject(REFUSED);
    await expect(httpClient.get(app(), '/')).rejects.toMatchObject(REFUSED);
    expect(asked).toEqual(['target /']);
  });

  test('the setting of the process is not touched, not even meanwhile', async () => {
    // Jest hands its tests a copy of process.env, so that Node would not obey
    // it here: the tests above cannot tell, and this one can
    const before = { ...process.env };
    const skipped = await skippedInFlight();

    expect(process.env).toEqual(before);

    skipped.answer();
    await skipped.response;
    expect(process.env).toEqual(before);
  });
});

describe('an agent the method passes', () => {
  test('carries the request that skips the check, and checks the next one', async () => {
    const httpsAgent = new https.Agent({ keepAlive: true });
    const connect = jest.spyOn(httpsAgent as any, 'createConnection');

    await httpClient.get(app(), '/', { skipCertCheck: true, httpsAgent });
    expect(connect).toHaveBeenCalledTimes(1);

    await expect(httpClient.get(app(), '/', { httpsAgent })).rejects.toMatchObject(REFUSED);
    expect(connect).toHaveBeenCalledTimes(2);
    expect(httpsAgent.options).not.toHaveProperty('rejectUnauthorized');

    httpsAgent.destroy();
  });

  test('has its options kept when the request goes through a proxy', async () => {
    const proxy = { protocol: 'http', host: '127.0.0.1', port: proxyPort };
    const httpsAgent = new https.Agent({ maxVersion: 'TLSv1.2' });

    await httpClient.get(app(), '/', { skipCertCheck: true, httpsAgent, proxy });
    await expect(httpClient.get(app(), '/', { httpsAgent, proxy })).rejects.toMatchObject(REFUSED);
    expect(asked.filter(line => line.startsWith('target'))).toEqual(['target /']);
  });

  test('has the last word when it says rejectUnauthorized itself', async () => {
    const httpsAgent = new https.Agent({ rejectUnauthorized: true });

    await expect(httpClient.get(app(), '/', { skipCertCheck: true, httpsAgent })).rejects.toMatchObject(REFUSED);
  });
});
