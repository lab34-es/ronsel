// Cookies, end to end: the real httpClient and the real axios against a real
// HTTP server on a free port, and -- for what happens when a flow ends -- the
// real runner. Nothing about the jar is mocked here; `cookieJars.test.ts` has
// the rules one by one, this file has them on the wire.

// yargs-parser v22 is ESM-only; Node's require(esm) handles it at runtime,
// but jest's module system does not — mock it out.
jest.mock('yargs-parser', () => () => ({}));

import fs from 'fs';
import http from 'http';
import os from 'os';
import path from 'path';
import type { AddressInfo } from 'net';

// A throwaway context directory for the flows the runner runs. The "mock"
// prefix is what lets jest.mock's hoisted factory reference it.
const mockContext = fs.mkdtempSync(path.join(os.tmpdir(), 'ronsel-cookies-'));

jest.mock('../../src/helpers/paths', () => ({
  contextDir: async (parts) => require('path').join(mockContext, ...(parts || [])),
  createFolder: async () => {},
  findFiles: () => []
}));

// Neither is what this suite is about
jest.mock('../../src/helpers/mimicing');
jest.mock('../../src/helpers/runner/tester');

import * as apps from '../../src/helpers/applications';
import * as mimicing from '../../src/helpers/mimicing';
import * as tester from '../../src/helpers/runner/tester';
import * as cookieJars from '../../src/helpers/cookieJars';
import * as httpClient from '../../src/helpers/httpClient';
import * as v1 from '../../src/helpers/runner/v1';
import { createReporterMock } from '../mocks/reporter.mock';

/** One request, as a server received it. */
interface Seen { server: string; host: string; path: string; cookie: string | null; via: string | null }

let seen: Seen[];

/**
 * What every server of this suite does. The query string says what to answer:
 * `set` is a `Set-Cookie` line (repeat it for several), `to` a redirect, and
 * `status` the status code. The body says which `Cookie` header came in.
 */
const answer = (name: string) => (req: http.IncomingMessage, res: http.ServerResponse) => {
  const url = new URL(req.url || '/', `http://${req.headers.host}`);
  const cookie = req.headers.cookie ?? null;

  seen.push({
    server: name,
    host: String(req.headers.host),
    path: url.pathname,
    cookie,
    via: (req.headers['x-forwarded-by'] as string) ?? null
  });

  const lines = url.searchParams.getAll('set');
  if (lines.length) { res.setHeader('Set-Cookie', lines); }

  const to = url.searchParams.get('to');
  const status = Number(url.searchParams.get('status')) || (to ? 302 : 200);

  if (to) { res.setHeader('Location', to); }

  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ cookie, server: name }));
};

/** What a test asks a path to answer with. */
interface Answer { set?: string[]; to?: string; status?: number }

/** A path, with what the server is to answer on it. */
const answering = (pathname: string, { set = [], to, status }: Answer = {}) => {
  const query = new URLSearchParams();

  set.forEach(line => query.append('set', line));
  if (to) { query.set('to', to); }
  if (status) { query.set('status', String(status)); }

  const text = query.toString();
  return text ? `${pathname}?${text}` : pathname;
};

const listen = (server: http.Server) => new Promise<number>((resolve) => {
  server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port));
});

const close = (server: http.Server) => new Promise<void>((resolve) => {
  server.closeAllConnections();
  server.close(() => resolve());
});

/**
 * Every name is this machine, so a test can say `shop.example.test` and
 * reach the server above: what domain a cookie belongs to is decided by the
 * name in the URL, never by the address behind it.
 */
const toLoopback = (_hostname, _options, callback) => callback(null, '127.0.0.1', 4);

let shopServer: http.Server;
let neighbourServer: http.Server;
let proxyServer: http.Server;
let port: number;
let neighbourPort: number;
let proxyPort: number;

beforeAll(async () => {
  shopServer = http.createServer(answer('shop'));
  neighbourServer = http.createServer(answer('neighbour'));

  // A forward proxy, as small as one gets: it is asked for an absolute URL
  // and fetches it, saying on the way that it was the one who did
  proxyServer = http.createServer((req, res) => {
    const target = new URL(req.url || '/');

    const forwarded = http.request({
      host: '127.0.0.1',
      port: target.port,
      path: target.pathname + target.search,
      method: req.method,
      headers: { ...req.headers, 'x-forwarded-by': 'proxy' }
    }, (upstream) => {
      res.writeHead(upstream.statusCode || 502, upstream.headers);
      upstream.pipe(res);
    });

    req.pipe(forwarded);
  });

  port = await listen(shopServer);
  neighbourPort = await listen(neighbourServer);
  proxyPort = await listen(proxyServer);
});

afterAll(async () => {
  await Promise.all([close(shopServer), close(neighbourServer), close(proxyServer)]);
  fs.rmSync(mockContext, { recursive: true, force: true });
});

/**
 * An application context, the way the runner builds one: anew for every
 * step. Cookies are asked for, as an env file with `HTTP_COOKIES=true` would.
 */
const app = (overrides: Record<string, any> = {}): Record<string, any> => {
  const { env, ...rest } = overrides;

  return {
    name: 'shop',
    env: { BASE_URL: `http://127.0.0.1:${port}`, HTTP_COOKIES: 'true', ...(env || {}) },
    reporter: createReporterMock(),
    ...rest
  };
};

/** The `Cookie` header the server got on its last request to a path. */
const cookieSentTo = (pathname: string) => {
  const requests = seen.filter(request => request.path === pathname);

  if (!requests.length) { throw new Error(`Nothing was asked of ${pathname}`); }

  return requests[requests.length - 1].cookie;
};

beforeEach(() => {
  seen = [];
  cookieJars.clearAll();
});

describe('cookies kept from one step to the next', () => {
  test('a cookie a response set goes out with the next request', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/; HttpOnly'] }));

    const [, status, body] = await httpClient.get(app(), '/whoami');

    expect(status).toBe(200);
    expect(body.cookie).toBe('sid=abc123');
  });

  test('the first request of a flow carries none', async () => {
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBeNull();
  });

  test('every method sends them: get, post, put, patch and delete', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app(), '/a');
    await httpClient.post(app(), '/b', { data: { any: 'thing' } });
    await httpClient.put(app(), '/c', { data: { any: 'thing' } });
    await httpClient.patch(app(), '/d', { data: { any: 'thing' } });
    await httpClient.del(app(), '/e');

    expect(['/a', '/b', '/c', '/d', '/e'].map(cookieSentTo)).toEqual(Array(5).fill('sid=abc123'));
  });

  test('a cookie issued again replaces the one before: the latest is the one sent', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=first; Path=/'] }));
    await httpClient.post(app(), answering('/login', { set: ['sid=second; Path=/'] }));

    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBe('sid=second');
  });

  test('a cookie the server takes back is dropped', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/', 'theme=dark; Path=/'] }));
    await httpClient.post(app(), answering('/logout', { set: ['sid=; Max-Age=0; Path=/'] }));

    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBe('theme=dark');
  });

  test('so is one given an expiry in the past', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));
    await httpClient.post(app(), answering('/logout', {
      set: ['sid=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/']
    }));

    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBeNull();
  });

  test('a cookie stops going out once its time is up', async () => {
    await httpClient.post(app(), answering('/login', { set: ['flash=saved; Max-Age=1; Path=/'] }));

    await httpClient.get(app(), '/at-once');
    await new Promise(resolve => setTimeout(resolve, 1200));
    await httpClient.get(app(), '/later');

    expect(cookieSentTo('/at-once')).toBe('flash=saved');
    expect(cookieSentTo('/later')).toBeNull();
  });

  test('a cookie goes to the path it was set for, and nowhere else', async () => {
    await httpClient.post(app(), answering('/admin/enter', { set: ['area=admin; Path=/admin'] }));

    await httpClient.get(app(), '/admin/users');
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/admin/users')).toBe('area=admin');
    expect(cookieSentTo('/whoami')).toBeNull();
  });

  test('a cookie without a Domain stays with the host that set it', async () => {
    const shop = { BASE_URL: `http://shop.example.test:${port}` };
    const api = { BASE_URL: `http://api.example.test:${port}` };

    await httpClient.post(app({ env: shop }), answering('/login', { set: ['sid=abc123; Path=/'] }), { lookup: toLoopback });

    await httpClient.get(app({ env: shop }), '/on-shop', { lookup: toLoopback });
    await httpClient.get(app({ env: api }), '/on-api', { lookup: toLoopback });

    expect(cookieSentTo('/on-shop')).toBe('sid=abc123');
    expect(cookieSentTo('/on-api')).toBeNull();
  });

  test('one with a Domain goes to every host under it, and to no other', async () => {
    const shop = { BASE_URL: `http://shop.example.test:${port}` };
    const api = { BASE_URL: `http://api.example.test:${port}` };
    const elsewhere = { BASE_URL: `http://shop.example.org:${port}` };

    await httpClient.post(
      app({ env: shop }),
      answering('/login', { set: ['sso=abc123; Domain=example.test; Path=/'] }),
      { lookup: toLoopback }
    );

    await httpClient.get(app({ env: api }), '/on-api', { lookup: toLoopback });
    await httpClient.get(app({ env: elsewhere }), '/elsewhere', { lookup: toLoopback });

    expect(cookieSentTo('/on-api')).toBe('sso=abc123');
    expect(cookieSentTo('/elsewhere')).toBeNull();
  });

  test('a cookie for another site is left out, and the response that carried it is not failed', async () => {
    const shop = { BASE_URL: `http://shop.example.test:${port}` };
    const elsewhere = { BASE_URL: `http://shop.example.org:${port}` };

    const [, status] = await httpClient.post(
      app({ env: shop }),
      answering('/login', { set: ['tracker=1; Domain=example.org; Path=/', 'sid=abc123; Path=/'] }),
      { lookup: toLoopback }
    );

    await httpClient.get(app({ env: shop }), '/on-shop', { lookup: toLoopback });
    await httpClient.get(app({ env: elsewhere }), '/elsewhere', { lookup: toLoopback });

    expect(status).toBe(200);
    expect(cookieSentTo('/on-shop')).toBe('sid=abc123');
    expect(cookieSentTo('/elsewhere')).toBeNull();
  });

  test('a response that failed sets cookies like any other', async () => {
    const [, status] = await httpClient.post(app(), answering('/login', { status: 401, set: ['attempts=1; Path=/'] }));

    await httpClient.get(app(), '/whoami');

    expect(status).toBe(401);
    expect(cookieSentTo('/whoami')).toBe('attempts=1');
  });

  test('the method still gets the set-cookie header, as it always did', async () => {
    const [headers] = await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    expect(headers['set-cookie']).toEqual(['sid=abc123; Path=/']);
  });

  test('cookies are not scoped by port: the same host on another port gets them', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app({ env: { BASE_URL: `http://127.0.0.1:${neighbourPort}` } }), '/whoami');

    expect(seen[seen.length - 1]).toEqual(expect.objectContaining({ server: 'neighbour', cookie: 'sid=abc123' }));
  });

  test('which is why each application has a jar of its own: a neighbour on the same host gets none', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app({ name: 'billing', env: { BASE_URL: `http://127.0.0.1:${neighbourPort}` } }), '/whoami');

    expect(seen[seen.length - 1]).toEqual(expect.objectContaining({ server: 'neighbour', cookie: null }));
    expect(cookieJars.openJars()).toEqual(['shop/default', 'billing/default']);
  });

  test('nor can two applications that share a cookie name overwrite each other', async () => {
    const billing = { name: 'billing', env: { BASE_URL: `http://127.0.0.1:${neighbourPort}` } };

    await httpClient.post(app(), answering('/login', { set: ['sid=of-the-shop; Path=/'] }));
    await httpClient.post(app(billing), answering('/login', { set: ['sid=of-billing; Path=/'] }));

    await httpClient.get(app(), '/shop-again');
    await httpClient.get(app(billing), '/billing-again');

    expect(cookieSentTo('/shop-again')).toBe('sid=of-the-shop');
    expect(cookieSentTo('/billing-again')).toBe('sid=of-billing');
  });
});

describe('more than one identity in a flow', () => {
  test('two sessions are two users, each with their own cookies', async () => {
    await httpClient.post(app({ session: 'ada' }), answering('/login', { set: ['sid=ada-1; Path=/'] }));
    await httpClient.post(app({ session: 'grace' }), answering('/login', { set: ['sid=grace-1; Path=/'] }));

    await httpClient.get(app({ session: 'ada' }), '/as-ada');
    await httpClient.get(app({ session: 'grace' }), '/as-grace');
    await httpClient.get(app(), '/as-nobody-in-particular');

    expect(cookieSentTo('/as-ada')).toBe('sid=ada-1');
    expect(cookieSentTo('/as-grace')).toBe('sid=grace-1');
    expect(cookieSentTo('/as-nobody-in-particular')).toBeNull();
  });

  test('a step without a session is the default user, from one step to the next', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app({ session: undefined }), '/whoami');

    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
    expect(cookieJars.openJars()).toEqual(['shop/default']);
  });

  test('a call can act as somebody other than the step', async () => {
    await httpClient.post(app({ session: 'ada' }), answering('/login', { set: ['sid=ada-1; Path=/'] }));
    await httpClient.post(app({ session: 'ada' }), answering('/login', { set: ['sid=grace-1; Path=/'] }), {
      session: 'grace'
    });

    await httpClient.get(app({ session: 'ada' }), '/as-ada');
    await httpClient.get(app({ session: 'ada' }), '/as-grace', { session: 'grace' });

    expect(cookieSentTo('/as-ada')).toBe('sid=ada-1');
    expect(cookieSentTo('/as-grace')).toBe('sid=grace-1');
  });

  test('session: false on a step is a visitor nobody knows: nothing sent, nothing kept', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app({ session: false }), answering('/as-a-stranger', { set: ['seen=1; Path=/'] }));
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/as-a-stranger')).toBeNull();
    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
    expect(cookieJars.openJars()).toEqual(['shop/default']);
  });

  test('and so is session: false on a call', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app(), answering('/as-a-stranger', { set: ['seen=1; Path=/'] }), { session: false });
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/as-a-stranger')).toBeNull();
    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
  });
});

describe('cookies only when asked for', () => {
  /** An application whose env file never mentions cookies. */
  const plain = (overrides: Record<string, any> = {}) => app({ env: { HTTP_COOKIES: undefined }, ...overrides });

  test('an application that did not ask keeps nothing and sends nothing', async () => {
    const [headers] = await httpClient.post(plain(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(plain(), '/whoami');

    expect(cookieSentTo('/whoami')).toBeNull();
    expect(cookieJars.openJars()).toEqual([]);

    // What it did before, it still does: the header is the method's to read
    expect(headers['set-cookie']).toEqual(['sid=abc123; Path=/']);
  });

  test('not even when its steps name a session, as steps that browse do', async () => {
    await httpClient.post(plain({ session: 'ada' }), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(plain({ session: 'ada' }), '/whoami');

    expect(cookieSentTo('/whoami')).toBeNull();
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('a Cookie header it writes by hand goes out exactly as written', async () => {
    await httpClient.get(plain(), '/whoami', { headers: { Cookie: 'sid=by-hand; theme=dark' } });

    expect(cookieSentTo('/whoami')).toBe('sid=by-hand; theme=dark');
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('HTTP_COOKIES=false is the same as not having it', async () => {
    const off = () => app({ env: { HTTP_COOKIES: 'false' } });

    await httpClient.post(off(), answering('/login', { set: ['sid=abc123; Path=/'] }));
    await httpClient.get(off(), '/whoami');

    expect(cookieSentTo('/whoami')).toBeNull();
  });

  test('cookies: true on a call asks for them without the env file', async () => {
    await httpClient.post(plain(), answering('/login', { set: ['sid=abc123; Path=/'] }), { cookies: true });

    await httpClient.get(plain(), '/with', { cookies: true });
    await httpClient.get(plain(), '/without');

    expect(cookieSentTo('/with')).toBe('sid=abc123');
    expect(cookieSentTo('/without')).toBeNull();
  });

  test('cookies: false on a call leaves the jar out of it: nothing sent, nothing kept', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.get(app(), answering('/without', { set: ['seen=1; Path=/'] }), { cookies: false });
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/without')).toBeNull();
    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
  });

  test('neither option reaches the request itself', async () => {
    // axios would take `session` or `cookies` for a query, a header or
    // nothing at all, but the server would be the one to find out
    await httpClient.get(app(), '/whoami', { cookies: true, session: 'ada', params: { page: 2 } });

    expect(seen).toEqual([expect.objectContaining({ path: '/whoami', cookie: null })]);
  });
});

describe('cookies and redirects', () => {
  test('a cookie set on a redirect is kept, and sent to where the redirect leads', async () => {
    // The classic login: 302 to the home page, session cookie on the 302
    const [, status, body] = await httpClient.post(
      app(),
      answering('/login', { set: ['sid=abc123; Path=/; HttpOnly'], to: '/home', status: 303 })
    );

    await httpClient.get(app(), '/whoami');

    expect(status).toBe(200);
    expect(body.cookie).toBe('sid=abc123');
    expect(cookieSentTo('/home')).toBe('sid=abc123');
    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
  });

  test('every hop of a chain is kept', async () => {
    const last = answering('/third', { set: ['c=3; Path=/'] });
    const second = answering('/second', { set: ['b=2; Path=/'], to: last });

    await httpClient.get(app(), answering('/first', { set: ['a=1; Path=/'], to: second }));
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/first')).toBeNull();
    expect(cookieSentTo('/second')).toBe('a=1');
    expect(cookieSentTo('/third')).toBe('a=1; b=2');
    expect(cookieSentTo('/whoami')).toBe('a=1; b=2; c=3');
  });

  test('a redirect that takes a cookie back sends the next hop without it', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    await httpClient.post(app(), answering('/logout', { set: ['sid=; Max-Age=0; Path=/'], to: '/goodbye' }));

    expect(cookieSentTo('/logout')).toBe('sid=abc123');
    expect(cookieSentTo('/goodbye')).toBeNull();
  });

  test('a redirect to another host does not take this host\'s cookies along', async () => {
    const shop = { BASE_URL: `http://shop.example.test:${port}` };

    await httpClient.post(app({ env: shop }), answering('/login', { set: ['sid=abc123; Path=/'] }), { lookup: toLoopback });

    await httpClient.get(
      app({ env: shop }),
      answering('/leave', { to: `http://partner.example.org:${neighbourPort}/arrive` }),
      { lookup: toLoopback }
    );

    expect(cookieSentTo('/leave')).toBe('sid=abc123');
    expect(seen[seen.length - 1]).toEqual(expect.objectContaining({ server: 'neighbour', path: '/arrive', cookie: null }));
  });

  test('what the other host sets on the way is kept for it, and for it only', async () => {
    const shop = { BASE_URL: `http://shop.example.test:${port}` };
    const back = `http://shop.example.test:${port}/back`;
    const partner = `http://partner.example.org:${neighbourPort}`;

    // Out to a partner that signs the user in, and back: the round trip of
    // a single sign-on
    await httpClient.get(
      app({ env: shop }),
      answering('/sso', { to: `${partner}${answering('/authorize', { set: ['idp=xyz; Path=/'], to: back })}` }),
      { lookup: toLoopback }
    );

    await httpClient.get(app({ env: shop }), answering('/sso', { to: `${partner}/again` }), { lookup: toLoopback });

    expect(cookieSentTo('/back')).toBeNull();
    expect(cookieSentTo('/again')).toBe('idp=xyz');
    expect(httpClient.cookies.all(app({ env: shop }))).toEqual({ idp: 'xyz' });
  });

  test('a redirect that is not followed still has its cookie kept', async () => {
    const [headers, status] = await httpClient.post(
      app(),
      answering('/login', { set: ['sid=abc123; Path=/'], to: '/home' }),
      { maxRedirects: 0 }
    );

    await httpClient.get(app(), '/whoami');

    expect(status).toBe(302);
    expect(headers.location).toBe('/home');
    expect(seen.map(request => request.path)).toEqual(['/login', '/whoami']);
    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
  });

  test('a beforeRedirect the method passes is still called, after the cookies are in place', async () => {
    const beforeRedirect = jest.fn((options) => { options.headers['x-seen-by'] = 'the method'; });

    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'], to: '/home' }), { beforeRedirect });

    expect(beforeRedirect).toHaveBeenCalledTimes(1);

    const [options, response, request] = beforeRedirect.mock.calls[0] as any[];

    expect(options.href).toBe(`http://127.0.0.1:${port}/home`);
    expect(options.headers.Cookie).toBe('sid=abc123');
    expect(response.statusCode).toBe(302);
    expect(request.url).toContain('/login');
  });

  test('without a jar, redirects are followed as they always were', async () => {
    const beforeRedirect = jest.fn();

    const [, status] = await httpClient.post(
      app({ env: { HTTP_COOKIES: undefined } }),
      answering('/login', { set: ['sid=abc123; Path=/'], to: '/home' }),
      { beforeRedirect }
    );

    expect(status).toBe(200);
    expect(beforeRedirect).toHaveBeenCalledTimes(1);
    expect(cookieSentTo('/home')).toBeNull();
  });
});

describe('a Cookie header the method writes by hand', () => {
  beforeEach(async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/', 'theme=dark; Path=/'] }));
  });

  test('goes out as written, with the cookies of the jar after it', async () => {
    await httpClient.get(app(), '/whoami', { headers: { Cookie: 'debug=1' } });

    expect(cookieSentTo('/whoami')).toBe('debug=1; sid=abc123; theme=dark');
  });

  test('wins where both name a cookie', async () => {
    await httpClient.get(app(), '/whoami', { headers: { Cookie: 'sid=by-hand' } });

    expect(cookieSentTo('/whoami')).toBe('sid=by-hand; theme=dark');
  });

  test('is for that request alone: the jar is as it was', async () => {
    await httpClient.get(app(), '/once', { headers: { Cookie: 'sid=by-hand; debug=1' } });
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBe('sid=abc123; theme=dark');
    expect(httpClient.cookies.all(app())).toEqual({ sid: 'abc123', theme: 'dark' });
  });

  test('is one header on the wire, however the method spelled it', async () => {
    await httpClient.get(app(), '/whoami', { headers: { cookie: 'debug=1' } });

    expect(cookieSentTo('/whoami')).toBe('debug=1; sid=abc123; theme=dark');
  });

  test('follows a redirect on the same host, as it does without a jar', async () => {
    await httpClient.get(app(), answering('/moved', { to: '/here' }), { headers: { Cookie: 'debug=1' } });

    expect(cookieSentTo('/here')).toBe('debug=1; sid=abc123; theme=dark');
  });

  test('and stays behind when the redirect leaves the host, as it does without a jar', async () => {
    const shop = { BASE_URL: `http://shop.example.test:${port}` };
    const away = `http://partner.example.org:${neighbourPort}/arrive`;

    await httpClient.get(app({ env: shop }), answering('/moved', { to: away }), {
      headers: { Cookie: 'debug=1' }, lookup: toLoopback
    });

    expect(cookieSentTo('/moved')).toBe('debug=1');
    expect(cookieSentTo('/arrive')).toBeNull();

    // The same call from an application that keeps no cookies
    seen = [];
    await httpClient.get(app({ env: { ...shop, HTTP_COOKIES: undefined } }), answering('/moved', { to: away }), {
      headers: { Cookie: 'debug=1' }, lookup: toLoopback
    });

    expect(cookieSentTo('/moved')).toBe('debug=1');
    expect(cookieSentTo('/arrive')).toBeNull();
  });
});

describe('what a method already passes keeps working', () => {
  test('a custom agent is the one that carries the requests', async () => {
    const agent = new http.Agent({ keepAlive: false });
    const connect = jest.spyOn(agent as any, 'createConnection');

    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'], to: '/home' }), { httpAgent: agent });
    await httpClient.get(app(), '/whoami', { httpAgent: agent });

    // Three requests: the login, the page it redirected to, and the last one
    expect(connect).toHaveBeenCalledTimes(3);
    expect(cookieSentTo('/home')).toBe('sid=abc123');
    expect(cookieSentTo('/whoami')).toBe('sid=abc123');

    agent.destroy();
  });

  test('a proxy still carries them, cookies and redirects included', async () => {
    const proxy = { protocol: 'http', host: '127.0.0.1', port: proxyPort };
    const shop = { BASE_URL: `http://shop.example.test:${port}` };

    await httpClient.post(app({ env: shop }), answering('/login', { set: ['sid=abc123; Path=/'], to: '/home' }), { proxy });
    await httpClient.get(app({ env: shop }), '/whoami', { proxy });

    expect(seen.map(request => [request.path, request.via, request.cookie])).toEqual([
      ['/login', 'proxy', null],
      ['/home', 'proxy', 'sid=abc123'],
      ['/whoami', 'proxy', 'sid=abc123']
    ]);
  });

  test('skipCertCheck does what it did, and certificates are checked again once the request is over', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }), { skipCertCheck: true });
    await httpClient.get(app(), '/whoami', { skipCertCheck: true });

    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
    expect(process.env.NODE_TLS_REJECT_UNAUTHORIZED).not.toBe('0');
  });

  test('headers from the env file go out beside the cookies', async () => {
    const keyed = () => app({ env: { X_API_KEY: 'k-123' } });

    await httpClient.post(keyed(), answering('/login', { set: ['sid=abc123; Path=/'] }));
    await httpClient.get(keyed(), '/whoami', { headers: { 'x-request-id': 'r-1' } });

    expect(cookieSentTo('/whoami')).toBe('sid=abc123');
  });

  test('a request that cannot be made fails as it always did', async () => {
    const nowhere = app({ env: { BASE_URL: 'http://127.0.0.1:1' } });

    await expect(httpClient.get(nowhere, '/whoami')).rejects.toThrow(/ECONNREFUSED/);
  });
});

describe('the jar, from application code', () => {
  test('a method reads a cookie to send its value back as a header', async () => {
    await httpClient.get(app(), answering('/form', { set: ['XSRF-TOKEN=t0k3n; Path=/', 'sid=abc123; Path=/; HttpOnly'] }));

    const ctx = app();
    const token = httpClient.cookies.get(ctx, 'XSRF-TOKEN');

    await httpClient.post(ctx, '/orders', { headers: { 'x-xsrf-token': token }, data: { item: 1 } });

    expect(token).toBe('t0k3n');
    expect(cookieSentTo('/orders')).toBe('XSRF-TOKEN=t0k3n; sid=abc123');
  });

  test('a cookie that is not there reads as undefined', () => {
    expect(httpClient.cookies.get(app(), 'sid')).toBeUndefined();
  });

  test('every cookie, by name or with what it was set with', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/; HttpOnly', 'theme=dark; Path=/'] }));

    expect(httpClient.cookies.all(app())).toEqual({ sid: 'abc123', theme: 'dark' });
    expect(httpClient.cookies.list(app())).toEqual([
      { name: 'sid', value: 'abc123', domain: '127.0.0.1', path: '/', expires: null, secure: false, httpOnly: true },
      { name: 'theme', value: 'dark', domain: '127.0.0.1', path: '/', expires: null, secure: false, httpOnly: false }
    ]);
  });

  test('a method plants a cookie, and the next request carries it', async () => {
    httpClient.cookies.set(app(), 'locale', 'en');

    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBe('locale=en');
  });

  test('a cookie planted for a path goes there only', async () => {
    httpClient.cookies.set(app(), 'area', 'admin', { path: '/admin' });

    await httpClient.get(app(), '/admin/users');
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/admin/users')).toBe('area=admin');
    expect(cookieSentTo('/whoami')).toBeNull();
  });

  test('a method clears the jar, and the next request is a stranger\'s', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    expect(httpClient.cookies.clear(app())).toBe(true);
    await httpClient.get(app(), '/whoami');

    expect(cookieSentTo('/whoami')).toBeNull();
  });

  test('each of them reaches another session when asked to', async () => {
    await httpClient.post(app({ session: 'ada' }), answering('/login', { set: ['sid=ada-1; Path=/'] }));

    expect(httpClient.cookies.get(app(), 'sid', { session: 'ada' })).toBe('ada-1');
    expect(httpClient.cookies.all(app(), { session: 'ada' })).toEqual({ sid: 'ada-1' });
    expect(httpClient.cookies.list(app(), { session: 'ada' })).toHaveLength(1);

    httpClient.cookies.set(app(), 'locale', 'en', { session: 'ada' });
    await httpClient.get(app({ session: 'ada' }), '/as-ada');
    expect(cookieSentTo('/as-ada')).toBe('sid=ada-1; locale=en');

    expect(httpClient.cookies.clear(app(), { session: 'ada' })).toBe(true);
    await httpClient.get(app({ session: 'ada' }), '/as-ada');
    expect(cookieSentTo('/as-ada')).toBeNull();
  });
});

describe('what the run log is told', () => {
  test('the request that is reported has the Cookie header that went out', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=abc123; Path=/'] }));

    const ctx = app();
    await httpClient.get(ctx, '/whoami');

    expect(ctx.reporter.request).toHaveBeenCalledWith('GET', {
      url: `http://127.0.0.1:${port}/whoami`,
      options: expect.objectContaining({ headers: { Cookie: 'sid=abc123' } })
    });
  });

  test('and no Cookie header when none went out', async () => {
    const ctx = app();
    await httpClient.get(ctx, '/whoami');

    expect(ctx.reporter.request.mock.calls[0][1].options.headers).toEqual({});
  });

  test('the response that is reported has the set-cookie header that came back', async () => {
    const ctx = app();
    await httpClient.post(ctx, answering('/login', { set: ['sid=abc123; Path=/'] }));

    expect(ctx.reporter.response.mock.calls[0][0].headers['set-cookie']).toEqual(['sid=abc123; Path=/']);
  });
});

describe('when the flow ends', () => {
  /** Run a flow through the real runner, the way the CLI does. */
  const run = (...steps: any[]) => v1.run({ steps }, {
    environment: 'local', cli: true, exitOnFailure: false, reporter: { server: null }
  });

  /** What each step of the last flow answered: the Cookie header the server got. */
  let answers: Array<string | null>;

  beforeEach(() => {
    answers = [];

    const envDir = path.join(mockContext, 'applications', 'shop', 'env');
    fs.mkdirSync(envDir, { recursive: true });
    fs.writeFileSync(path.join(envDir, 'local.env'), `BASE_URL=http://127.0.0.1:${port}\nHTTP_COOKIES=true\n`, 'utf8');

    // An application as its author would write it: it hands its context to
    // httpClient and never mentions a cookie
    (apps.applications as any).shop = {
      login: (ctx, parameters) => httpClient.post(ctx, answering('/login', {
        set: [`sid=${parameters.body.user}-1; Path=/; HttpOnly`]
      })),
      whoami: async (ctx) => {
        const response = await httpClient.get(ctx, '/whoami');
        answers.push(response[2].cookie);
        return response;
      },
      boom: async () => { throw new Error('kaput'); }
    };

    jest.spyOn(apps, 'environmentReadiness').mockImplementation(async (steps, environment) => ({
      environment,
      environments: ['local'],
      known: true,
      applications: apps.applicationsOf(steps),
      missing: [],
      ready: true
    }));

    (mimicing.validate as jest.Mock).mockReturnValue(true);
    (mimicing.load as jest.Mock).mockResolvedValue({});
    (mimicing.startStep as jest.Mock).mockResolvedValue([]);
    (tester.getReady as jest.Mock).mockResolvedValue(undefined);
    (tester.test as jest.Mock).mockResolvedValue({ hasErrors: false });
  });

  afterEach(() => jest.restoreAllMocks());

  const login = (user: string, more: Record<string, any> = {}) => ({
    application: 'shop', method: 'login', parameters: { body: { user } }, ...more
  });
  const whoami = (more: Record<string, any> = {}) => ({ application: 'shop', method: 'whoami', ...more });

  test('a login in one step is still there in the next', async () => {
    await run(login('ada'), whoami(), whoami());

    expect(answers).toEqual(['sid=ada-1', 'sid=ada-1']);
  });

  test('a flow leaves no cookies behind, and the next one starts with none', async () => {
    await run(login('ada'), whoami());

    expect(cookieJars.openJars()).toEqual([]);

    await run(whoami());

    expect(answers).toEqual(['sid=ada-1', null]);
  });

  test('a flow that fails leaves none behind either', async () => {
    await run(login('ada'), { application: 'shop', method: 'boom' });

    expect(cookieJars.openJars()).toEqual([]);

    await run(whoami());

    expect(answers).toEqual([null]);
  });

  test('cookies left over from outside a run are not this flow\'s', async () => {
    await httpClient.post(app(), answering('/login', { set: ['sid=left-over; Path=/'] }));

    await run(whoami());

    expect(answers).toEqual([null]);
  });

  test('the session of a step picks the user, straight from the flow file', async () => {
    await run(
      login('ada', { session: 'ada' }),
      login('grace', { session: 'grace' }),
      whoami({ session: 'ada' }),
      whoami({ session: 'grace' }),
      whoami(),
      whoami({ session: false })
    );

    expect(answers).toEqual(['sid=ada-1', 'sid=grace-1', null, null]);
  });

  test('closeSession on a step is that user\'s last: later steps under the name start logged out', async () => {
    await run(
      login('ada', { session: 'ada' }),
      login('grace', { session: 'grace' }),
      whoami({ session: 'ada', closeSession: true }),
      whoami({ session: 'ada' }),
      whoami({ session: 'grace' })
    );

    expect(answers).toEqual(['sid=ada-1', null, 'sid=grace-1']);
  });

  test('closeSession without a session name ends the default one', async () => {
    await run(login('ada'), whoami({ closeSession: true }), whoami());

    expect(answers).toEqual(['sid=ada-1', null]);
  });
});

describe('the package', () => {
  test('an application reaches the jar through the httpClient it imports from ronsel', () => {
    const ronsel = require('../../src/index');

    expect(ronsel.httpClient.cookies).toBe(httpClient.cookies);
    expect(Object.keys(ronsel.httpClient.cookies)).toEqual(['get', 'all', 'list', 'set', 'clear']);
  });
});
