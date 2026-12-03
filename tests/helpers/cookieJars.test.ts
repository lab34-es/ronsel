import * as toughCookie from 'tough-cookie';

import * as cookieJars from '../../src/helpers/cookieJars';

/** An application context, as the runner hands one to a method. */
const shop = (overrides: Record<string, any> = {}): Record<string, any> => ({
  name: 'shop',
  env: { BASE_URL: 'http://shop.example.test:3000/api' },
  ...overrides
});

const LOGIN = 'http://shop.example.test:3000/api/login';

afterEach(() => {
  jest.useRealTimers();
  cookieJars.clearAll();
});

describe('cookieJars.library', () => {
  test('is tough-cookie, loaded when a jar is first needed', () => {
    expect(cookieJars.library().CookieJar).toBe(toughCookie.CookieJar);
  });
});

describe('cookieJars.sessionName', () => {
  test('a step that names no session acts as the default one', () => {
    expect(cookieJars.sessionName(shop())).toBe('default');
    expect(cookieJars.sessionName(shop())).toBe(cookieJars.DEFAULT_SESSION);
  });

  test('the session of the flow step names the jar', () => {
    expect(cookieJars.sessionName(shop({ session: 'ada' }))).toBe('ada');
  });

  test('what the call says outranks what the step says', () => {
    expect(cookieJars.sessionName(shop({ session: 'ada' }), { session: 'grace' })).toBe('grace');
  });

  test('a call can name a session for a step that asked for none', () => {
    expect(cookieJars.sessionName(shop({ session: false }), { session: 'grace' })).toBe('grace');
  });

  test('session: false is nobody, on the step or on the call', () => {
    expect(cookieJars.sessionName(shop({ session: false }))).toBeNull();
    expect(cookieJars.sessionName(shop({ session: 'ada' }), { session: false })).toBeNull();
  });

  test('a name is taken without the spaces around it', () => {
    expect(cookieJars.sessionName(shop({ session: '  ada ' }))).toBe('ada');
  });

  test('a blank name, or one that is not text, is the default session', () => {
    expect(cookieJars.sessionName(shop({ session: '   ' }))).toBe('default');
    expect(cookieJars.sessionName(shop({ session: 7 }))).toBe('default');
    expect(cookieJars.sessionName(shop({ session: null }))).toBe('default');
  });

  test('copes with no context at all', () => {
    expect(cookieJars.sessionName(undefined)).toBe('default');
  });
});

describe('cookieJars.enabled', () => {
  test('cookies are off unless somebody asks for them', () => {
    expect(cookieJars.enabled(shop())).toBe(false);
    expect(cookieJars.enabled(undefined)).toBe(false);
    expect(cookieJars.enabled({ name: 'shop' })).toBe(false);
  });

  test('HTTP_COOKIES=true in the env file switches them on', () => {
    expect(cookieJars.enabled(shop({ env: { HTTP_COOKIES: 'true' } }))).toBe(true);
    expect(cookieJars.enabled(shop({ env: { HTTP_COOKIES: ' TRUE ' } }))).toBe(true);
  });

  test('anything but true leaves them off', () => {
    ['false', '', '1', 'yes', 'on'].forEach((value) => {
      expect(cookieJars.enabled(shop({ env: { HTTP_COOKIES: value } }))).toBe(false);
    });
  });

  test('the call has the last word over the env file', () => {
    expect(cookieJars.enabled(shop({ env: { HTTP_COOKIES: 'true' } }), { cookies: false })).toBe(false);
    expect(cookieJars.enabled(shop(), { cookies: true })).toBe(true);
  });

  test('naming a session on a call is asking for its cookies', () => {
    expect(cookieJars.enabled(shop(), { session: 'ada' })).toBe(true);
  });

  test('unless the same call says cookies: false', () => {
    expect(cookieJars.enabled(shop(), { session: 'ada', cookies: false })).toBe(false);
  });

  test('the session of the step does not switch them on by itself', () => {
    // A step names a session for its browser too: an application that never
    // asked for cookies must not start keeping them because of it
    expect(cookieJars.enabled(shop({ session: 'ada' }))).toBe(false);
  });

  test('neither does session: false on a call', () => {
    expect(cookieJars.enabled(shop(), { session: false })).toBe(false);
  });
});

describe('cookieJars.forRequest', () => {
  test('no jar, and none made, when cookies were not asked for', () => {
    expect(cookieJars.forRequest(shop())).toBeNull();
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('the jar of the application and the session, the same one every time', () => {
    const ctx = shop({ env: { HTTP_COOKIES: 'true' }, session: 'ada' });

    const first = cookieJars.forRequest(ctx);

    expect(first).toBeInstanceOf(toughCookie.CookieJar);
    expect(cookieJars.forRequest(ctx)).toBe(first);
    expect(cookieJars.openJars()).toEqual(['shop/ada']);
  });

  test('two sessions of one application have a jar each', () => {
    const ada = cookieJars.forRequest(shop({ session: 'ada' }), { cookies: true });
    const grace = cookieJars.forRequest(shop({ session: 'grace' }), { cookies: true });

    expect(ada).not.toBe(grace);
    expect(cookieJars.openJars()).toEqual(['shop/ada', 'shop/grace']);
  });

  test('two applications have a jar each, even under one session name', () => {
    const one = cookieJars.forRequest(shop(), { cookies: true });
    const other = cookieJars.forRequest(shop({ name: 'billing' }), { cookies: true });

    expect(one).not.toBe(other);
    expect(cookieJars.openJars()).toEqual(['shop/default', 'billing/default']);
  });

  test('no jar for a step that acts as nobody, whatever the env file says', () => {
    expect(cookieJars.forRequest(shop({ env: { HTTP_COOKIES: 'true' }, session: false }))).toBeNull();
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('an application without a name still gets a jar', () => {
    expect(cookieJars.forRequest({ env: {} }, { cookies: true })).toBeInstanceOf(toughCookie.CookieJar);
    expect(cookieJars.openJars()).toEqual(['/default']);
  });
});

describe('cookieJars.existing', () => {
  test('is the jar once there is one, and nothing before', () => {
    expect(cookieJars.existing('shop', 'default')).toBeUndefined();

    const made = cookieJars.jar('shop', 'default');

    expect(cookieJars.existing('shop', 'default')).toBe(made);
  });
});

describe('cookieJars.store and cookieJars.header', () => {
  let jar: toughCookie.CookieJar;

  beforeEach(() => { jar = cookieJars.jar('shop', 'default'); });

  test('what a response set goes back to the host that set it', () => {
    cookieJars.store(jar, LOGIN, ['sid=abc123; Path=/; HttpOnly', 'theme=dark; Path=/']);

    expect(cookieJars.header(jar, 'http://shop.example.test:3000/api/orders')).toBe('sid=abc123; theme=dark');
  });

  test('a single set-cookie line is taken as it is', () => {
    cookieJars.store(jar, LOGIN, 'sid=abc123; Path=/');

    expect(cookieJars.header(jar, LOGIN)).toBe('sid=abc123');
  });

  test('a response that set nothing changes nothing', () => {
    cookieJars.store(jar, LOGIN, undefined);
    cookieJars.store(jar, LOGIN, null);
    cookieJars.store(jar, LOGIN, []);

    expect(cookieJars.header(jar, LOGIN)).toBe('');
  });

  test('a cookie issued again replaces its namesake', () => {
    cookieJars.store(jar, LOGIN, 'sid=first; Path=/');
    cookieJars.store(jar, LOGIN, 'sid=second; Path=/');

    expect(cookieJars.header(jar, LOGIN)).toBe('sid=second');
  });

  test('Max-Age=0 drops a cookie', () => {
    cookieJars.store(jar, LOGIN, ['sid=abc123; Path=/', 'theme=dark; Path=/']);
    cookieJars.store(jar, LOGIN, 'sid=; Max-Age=0; Path=/');

    expect(cookieJars.header(jar, LOGIN)).toBe('theme=dark');
  });

  test('so does an Expires in the past', () => {
    cookieJars.store(jar, LOGIN, 'sid=abc123; Path=/');
    cookieJars.store(jar, LOGIN, 'sid=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/');

    expect(cookieJars.header(jar, LOGIN)).toBe('');
  });

  test('a cookie stops being sent once its time is up', () => {
    jest.useFakeTimers({ now: new Date('2026-03-01T10:00:00Z') });

    cookieJars.store(jar, LOGIN, 'flash=saved; Max-Age=60; Path=/');
    expect(cookieJars.header(jar, LOGIN)).toBe('flash=saved');

    jest.setSystemTime(new Date('2026-03-01T10:01:01Z'));
    expect(cookieJars.header(jar, LOGIN)).toBe('');
  });

  test('a cookie goes to the path it was set for, and below it', () => {
    cookieJars.store(jar, 'http://shop.example.test:3000/admin/enter', 'area=admin; Path=/admin');

    expect(cookieJars.header(jar, 'http://shop.example.test:3000/admin/users')).toBe('area=admin');
    expect(cookieJars.header(jar, 'http://shop.example.test:3000/api/orders')).toBe('');
  });

  test('without a Path, it is the folder of the URL that set it', () => {
    cookieJars.store(jar, 'http://shop.example.test:3000/api/login', 'step=2');

    expect(cookieJars.header(jar, 'http://shop.example.test:3000/api/orders')).toBe('step=2');
    expect(cookieJars.header(jar, 'http://shop.example.test:3000/other')).toBe('');
  });

  test('where two share a name, the more specific path goes first', () => {
    cookieJars.store(jar, LOGIN, 'sid=site; Path=/');
    cookieJars.store(jar, LOGIN, 'sid=api; Path=/api');

    expect(cookieJars.header(jar, LOGIN)).toBe('sid=api; sid=site');
  });

  test('a cookie without a Domain stays with the host that set it', () => {
    cookieJars.store(jar, LOGIN, 'sid=abc123; Path=/');

    expect(cookieJars.header(jar, 'http://api.example.test:3000/')).toBe('');
    expect(cookieJars.header(jar, 'http://example.test:3000/')).toBe('');
  });

  test('one with a Domain goes to every host under it', () => {
    cookieJars.store(jar, LOGIN, 'sso=abc123; Domain=example.test; Path=/');

    expect(cookieJars.header(jar, 'http://api.example.test:3000/')).toBe('sso=abc123');
    expect(cookieJars.header(jar, 'http://example.test/')).toBe('sso=abc123');
    expect(cookieJars.header(jar, 'http://example.org/')).toBe('');
  });

  test('cookies are not scoped by port: the same host on another port gets them', () => {
    cookieJars.store(jar, 'http://localhost:3000/login', 'sid=abc123; Path=/');

    expect(cookieJars.header(jar, 'http://localhost:4000/')).toBe('sid=abc123');
  });

  test('localhost and 127.0.0.1 are two hosts', () => {
    cookieJars.store(jar, 'http://localhost:3000/login', 'sid=abc123; Path=/');

    expect(cookieJars.header(jar, 'http://127.0.0.1:3000/')).toBe('');
  });

  test('a cookie for another site is left out, and the response is not failed for it', () => {
    expect(() => cookieJars.store(jar, LOGIN, ['other=1; Domain=example.org', 'sid=abc123; Path=/'])).not.toThrow();

    expect(cookieJars.header(jar, 'http://example.org/')).toBe('');
    expect(cookieJars.header(jar, LOGIN)).toBe('sid=abc123');
  });

  test('so is one for a whole public suffix', () => {
    cookieJars.store(jar, 'http://shop.example.com/login', 'wide=1; Domain=com');

    expect(cookieJars.header(jar, 'http://shop.example.com/')).toBe('');
  });

  test('a Secure cookie that came over plain HTTP is left out', () => {
    cookieJars.store(jar, LOGIN, 'locked=1; Secure; Path=/');

    expect(cookieJars.header(jar, 'https://shop.example.test:3000/')).toBe('');
  });

  test('except on localhost, where a browser accepts it too', () => {
    cookieJars.store(jar, 'http://localhost:3000/login', 'locked=1; Secure; Path=/');

    expect(cookieJars.header(jar, 'http://localhost:3000/')).toBe('locked=1');
  });

  test('a Secure cookie set over HTTPS is kept from plain HTTP', () => {
    cookieJars.store(jar, 'https://shop.example.test/login', 'locked=1; Secure; Path=/');

    expect(cookieJars.header(jar, 'https://shop.example.test/')).toBe('locked=1');
    expect(cookieJars.header(jar, 'http://shop.example.test/')).toBe('');
  });

  test('a line that is no cookie at all is ignored', () => {
    expect(() => cookieJars.store(jar, LOGIN, ['', ';;;', 'sid=abc123'])).not.toThrow();

    expect(cookieJars.header(jar, LOGIN)).toBe('sid=abc123');
  });

  test('a URL that is not one carries no cookies, and breaks nothing', () => {
    cookieJars.store(jar, LOGIN, 'sid=abc123; Path=/');

    expect(() => cookieJars.store(jar, 'not a url', 'a=1')).not.toThrow();
    expect(cookieJars.header(jar, 'not a url')).toBe('');
  });

  test('a jar that fails to answer sends nothing rather than failing the request', () => {
    const broken = { getCookieStringSync: () => { throw new Error('nope'); } } as unknown as toughCookie.CookieJar;

    expect(cookieJars.header(broken, LOGIN)).toBe('');
  });
});

describe('cookieJars.merge', () => {
  test('the jar alone, when the method wrote no header', () => {
    expect(cookieJars.merge('', 'sid=abc123; theme=dark')).toBe('sid=abc123; theme=dark');
  });

  test('the header alone, when the jar is empty', () => {
    expect(cookieJars.merge('debug=1', '')).toBe('debug=1');
  });

  test('nothing, when there is neither', () => {
    expect(cookieJars.merge('', '')).toBe('');
    expect(cookieJars.merge(undefined as any, undefined as any)).toBe('');
  });

  test('what the method wrote first, the rest of the jar after it', () => {
    expect(cookieJars.merge('debug=1', 'sid=abc123; theme=dark')).toBe('debug=1; sid=abc123; theme=dark');
  });

  test('where both name a cookie, the one the method wrote is the one sent', () => {
    expect(cookieJars.merge('sid=mine', 'sid=abc123; theme=dark')).toBe('sid=mine; theme=dark');
  });

  test('what the method wrote goes out exactly as written', () => {
    expect(cookieJars.merge('a=1;b=2', 'c=3')).toBe('a=1;b=2; c=3');
  });

  test('a trailing semicolon does not leave a hole', () => {
    expect(cookieJars.merge('a=1; b=2; ', 'b=9; c=3')).toBe('a=1; b=2; c=3');
  });
});

describe('cookieJars.get, cookieJars.all and cookieJars.list', () => {
  test('nothing to read before anything was kept, and no jar is made to look', () => {
    expect(cookieJars.get(shop(), 'sid')).toBeUndefined();
    expect(cookieJars.all(shop())).toEqual({});
    expect(cookieJars.list(shop())).toEqual([]);
    expect(cookieJars.openJars()).toEqual([]);
  });

  test('the value of a cookie, by name', () => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, ['sid=abc123; Path=/', 'XSRF-TOKEN=t0k3n; Path=/']);

    expect(cookieJars.get(shop(), 'XSRF-TOKEN')).toBe('t0k3n');
    expect(cookieJars.get(shop(), 'missing')).toBeUndefined();
  });

  test('every cookie of the jar, by name', () => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, ['sid=abc123; Path=/', 'theme=dark; Path=/']);

    expect(cookieJars.all(shop())).toEqual({ sid: 'abc123', theme: 'dark' });
  });

  test('the jar of the step, or the one the call names', () => {
    cookieJars.store(cookieJars.jar('shop', 'ada'), LOGIN, 'sid=ada-1; Path=/');
    cookieJars.store(cookieJars.jar('shop', 'grace'), LOGIN, 'sid=grace-1; Path=/');

    expect(cookieJars.get(shop({ session: 'ada' }), 'sid')).toBe('ada-1');
    expect(cookieJars.get(shop({ session: 'ada' }), 'sid', { session: 'grace' })).toBe('grace-1');
    expect(cookieJars.get(shop(), 'sid')).toBeUndefined();
  });

  test('another application does not see them', () => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, 'sid=abc123; Path=/');

    expect(cookieJars.all(shop({ name: 'billing' }))).toEqual({});
  });

  test('nobody has no cookies to read', () => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, 'sid=abc123; Path=/');

    expect(cookieJars.all(shop({ session: false }))).toEqual({});
    expect(cookieJars.list(shop(), { session: false })).toEqual([]);
  });

  test('where two share a name, the one a request to BASE_URL carries is the one read', () => {
    const jar = cookieJars.jar('shop', 'default');

    cookieJars.store(jar, LOGIN, 'sid=site; Path=/');
    cookieJars.store(jar, 'http://shop.example.test:3000/admin/enter', 'sid=admin; Path=/admin');
    cookieJars.store(jar, LOGIN, 'sid=api; Path=/api');

    expect(cookieJars.get(shop(), 'sid')).toBe('api');
    expect(cookieJars.get(shop({ env: { BASE_URL: 'http://shop.example.test:3000' } }), 'sid')).toBe('site');
    expect(cookieJars.get(shop({ env: { BASE_URL: 'http://shop.example.test:3000/admin' } }), 'sid')).toBe('admin');
  });

  test('a cookie another host set on the way is there to read as well', () => {
    const jar = cookieJars.jar('shop', 'default');

    cookieJars.store(jar, LOGIN, 'sid=abc123; Path=/');
    cookieJars.store(jar, 'http://login.example.org/callback', 'sso=xyz; Path=/');

    expect(cookieJars.all(shop())).toEqual({ sid: 'abc123', sso: 'xyz' });
  });

  test('without a BASE_URL, or with one that is no URL, cookies are still read by name', () => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, 'sid=abc123; Path=/');

    expect(cookieJars.all({ name: 'shop' })).toEqual({ sid: 'abc123' });
    expect(cookieJars.all(shop({ env: {} }))).toEqual({ sid: 'abc123' });
    expect(cookieJars.all(shop({ env: { BASE_URL: 'nope' } }))).toEqual({ sid: 'abc123' });
  });

  test('a jar that cannot match BASE_URL still gives what it holds', () => {
    const jar = cookieJars.jar('shop', 'default');

    cookieJars.store(jar, LOGIN, 'sid=abc123; Path=/');
    jest.spyOn(jar, 'getCookiesSync').mockImplementation(() => { throw new Error('nope'); });

    expect(cookieJars.all(shop())).toEqual({ sid: 'abc123' });
  });

  test('list gives each cookie with what it was set with', () => {
    jest.useFakeTimers({ now: new Date('2026-03-01T10:00:00Z') });

    cookieJars.store(cookieJars.jar('shop', 'default'), 'https://shop.example.test/api/login', [
      'sid=abc123; Path=/; HttpOnly; Secure',
      'remember=1; Max-Age=3600; Domain=example.test; Path=/api'
    ]);

    expect(cookieJars.list(shop())).toEqual([
      {
        name: 'sid', value: 'abc123', domain: 'shop.example.test', path: '/',
        expires: null, secure: true, httpOnly: true
      },
      {
        name: 'remember', value: '1', domain: 'example.test', path: '/api',
        expires: '2026-03-01T11:00:00.000Z', secure: false, httpOnly: false
      }
    ]);
  });

  test('a cookie whose time is up is no longer there to read', () => {
    jest.useFakeTimers({ now: new Date('2026-03-01T10:00:00Z') });

    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, ['flash=saved; Max-Age=60; Path=/', 'sid=abc123; Path=/']);
    expect(cookieJars.all(shop())).toEqual({ flash: 'saved', sid: 'abc123' });

    jest.setSystemTime(new Date('2026-03-01T10:01:01Z'));

    expect(cookieJars.all(shop())).toEqual({ sid: 'abc123' });
    expect(cookieJars.list(shop()).map(cookie => cookie.name)).toEqual(['sid']);
  });
});

describe('cookieJars.set', () => {
  test('a cookie set by hand goes out like one the server set', () => {
    cookieJars.set(shop(), 'locale', 'en');

    expect(cookieJars.header(cookieJars.jar('shop', 'default'), LOGIN)).toBe('locale=en');
    expect(cookieJars.get(shop(), 'locale')).toBe('en');
  });

  test('it is for the host of BASE_URL, on every path unless told otherwise', () => {
    cookieJars.set(shop(), 'locale', 'en');
    cookieJars.set(shop(), 'area', 'admin', { path: '/admin' });

    const jar = cookieJars.jar('shop', 'default');

    expect(cookieJars.header(jar, 'http://shop.example.test:3000/anything')).toBe('locale=en');
    expect(cookieJars.header(jar, 'http://shop.example.test:3000/admin/users')).toBe('area=admin; locale=en');
    expect(cookieJars.header(jar, 'http://api.example.test:3000/')).toBe('');
  });

  test('a domain widens it to the hosts under it', () => {
    cookieJars.set(shop(), 'sso', 'abc123', { domain: 'example.test' });

    expect(cookieJars.header(cookieJars.jar('shop', 'default'), 'http://api.example.test/')).toBe('sso=abc123');
  });

  test('it carries the attributes it was given', () => {
    const expires = new Date(Date.now() + 60_000);

    cookieJars.set(shop({ env: { BASE_URL: 'https://shop.example.test' } }), 'sid', 'abc123', {
      expires, secure: true, httpOnly: true
    });

    expect(cookieJars.list(shop())).toEqual([expect.objectContaining({
      name: 'sid', value: 'abc123', secure: true, httpOnly: true, expires: expires.toISOString()
    })]);
  });

  test('a value that is not text is written as text', () => {
    cookieJars.set(shop(), 'page', 3);

    expect(cookieJars.get(shop(), 'page')).toBe('3');
  });

  test('it replaces its namesake', () => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, 'sid=server; Path=/');

    cookieJars.set(shop(), 'sid', 'mine');

    expect(cookieJars.header(cookieJars.jar('shop', 'default'), LOGIN)).toBe('sid=mine');
  });

  test('it goes in the jar of the step, or in the one the call names', () => {
    cookieJars.set(shop({ session: 'ada' }), 'locale', 'en');
    cookieJars.set(shop({ session: 'ada' }), 'locale', 'nl', { session: 'grace' });

    expect(cookieJars.get(shop({ session: 'ada' }), 'locale')).toBe('en');
    expect(cookieJars.get(shop({ session: 'grace' }), 'locale')).toBe('nl');
  });

  test('nobody has no jar to put it in', () => {
    expect(() => cookieJars.set(shop({ session: false }), 'locale', 'en'))
      .toThrow('No jar to keep the cookie "locale" in: this step runs with session: false');
  });

  test('an application without a BASE_URL cannot say which host it is for', () => {
    expect(() => cookieJars.set({ name: 'shop', env: {} }, 'locale', 'en'))
      .toThrow('Cannot set the cookie "locale": the application has no BASE_URL to say which host it is for');
    expect(() => cookieJars.set({ name: 'shop' }, 'locale', 'en')).toThrow('has no BASE_URL');
  });

  test('a name no cookie can have is refused', () => {
    ['', 'two words', 'a=b', 'a;b'].forEach((name) => {
      expect(() => cookieJars.set(shop(), name, 'x')).toThrow(`"${name}" is not a name a cookie can have`);
    });
    expect(() => cookieJars.set(shop(), undefined as any, 'x')).toThrow('is not a name a cookie can have');
  });

  test('a value that would break the header is refused, with the way out', () => {
    expect(() => cookieJars.set(shop(), 'filter', 'a;b'))
      .toThrow('Cannot set the cookie "filter": its value has a character no Cookie header can carry. '
        + 'Encode it first, with encodeURIComponent');
    expect(() => cookieJars.set(shop(), 'filter', 'a\nb')).toThrow('no Cookie header can carry');

    cookieJars.set(shop(), 'filter', encodeURIComponent('a;b'));
    expect(cookieJars.get(shop(), 'filter')).toBe('a%3Bb');
  });

  test('what the rules refuse is said, without the BASE_URL in the message', () => {
    const ctx = shop({ env: { BASE_URL: 'http://user:hunter2@shop.example.test' } });

    let thrown;
    try { cookieJars.set(ctx, 'sid', 'abc123', { domain: 'example.org' }); }
    catch (ex) { thrown = ex; }

    expect(thrown.message).toContain('Cannot set the cookie "sid": Cookie not in this host\'s domain');
    expect(thrown.message).not.toContain('hunter2');
    expect(thrown.cause).toBeInstanceOf(Error);
  });

  test('a BASE_URL that is no URL is said so', () => {
    expect(() => cookieJars.set(shop({ env: { BASE_URL: 'nope' } }), 'sid', 'abc123'))
      .toThrow('Cannot set the cookie "sid": Invalid URL');
  });
});

describe('cookieJars.close, cookieJars.clear and cookieJars.clearAll', () => {
  beforeEach(() => {
    cookieJars.store(cookieJars.jar('shop', 'default'), LOGIN, 'sid=anyone; Path=/');
    cookieJars.store(cookieJars.jar('shop', 'ada'), LOGIN, 'sid=ada-1; Path=/');
    cookieJars.store(cookieJars.jar('billing', 'ada'), 'http://billing.example.test/login', 'sid=ada-2; Path=/');
  });

  test('closing a session forgets that application\'s cookies for it, and no others', () => {
    expect(cookieJars.close('shop', 'ada')).toBe(true);

    expect(cookieJars.openJars()).toEqual(['shop/default', 'billing/ada']);
    expect(cookieJars.get(shop({ session: 'ada' }), 'sid')).toBeUndefined();
  });

  test('without a name it is the default session that is closed', () => {
    expect(cookieJars.close('shop')).toBe(true);
    expect(cookieJars.close('shop', '  ')).toBe(false);

    expect(cookieJars.openJars()).toEqual(['shop/ada', 'billing/ada']);
  });

  test('closing a session that kept nothing is not an error', () => {
    expect(cookieJars.close('shop', 'nobody-yet')).toBe(false);
    expect(cookieJars.openJars()).toHaveLength(3);
  });

  test('session: false has nothing to close', () => {
    expect(cookieJars.close('shop', false)).toBe(false);
    expect(cookieJars.openJars()).toHaveLength(3);
  });

  test('clear forgets the jar of the step', () => {
    expect(cookieJars.clear(shop({ session: 'ada' }))).toBe(true);
    expect(cookieJars.clear(shop({ session: 'ada' }))).toBe(false);

    expect(cookieJars.openJars()).toEqual(['shop/default', 'billing/ada']);
  });

  test('or the one the call names', () => {
    expect(cookieJars.clear(shop(), { session: 'ada' })).toBe(true);

    expect(cookieJars.openJars()).toEqual(['shop/default', 'billing/ada']);
  });

  test('clear on a step that acts as nobody forgets nothing', () => {
    expect(cookieJars.clear(shop({ session: false }))).toBe(false);
    expect(cookieJars.openJars()).toHaveLength(3);
  });

  test('a session that logs in again after a clear starts from nothing', () => {
    cookieJars.clear(shop({ session: 'ada' }));

    const again = cookieJars.jar('shop', 'ada');

    expect(cookieJars.header(again, LOGIN)).toBe('');
  });

  test('clearAll forgets every jar, and says how many there were', () => {
    expect(cookieJars.clearAll()).toBe(3);
    expect(cookieJars.clearAll()).toBe(0);

    expect(cookieJars.openJars()).toEqual([]);
  });
});
