/**
 * The cookies of a flow: who is logged in, from one step to the next.
 *
 * `httpClient` is stateless, and a context is rebuilt for every step, so a
 * login in one step used to mean nothing to the next unless the application
 * copied `set-cookie` into the flow memory and replayed it by hand. A jar
 * does what a browser would: it keeps what a response set, and sends it back
 * to the host and path it belongs to.
 *
 * A jar is asked for, never assumed -- `HTTP_COOKIES=true` in an application's
 * env file, or `cookies: true` on a call. An application that does not ask
 * sends and keeps exactly what it always did.
 *
 * ## Whose jar
 *
 * A jar belongs to one application and one session:
 *
 *   - **The application**, because that is one system being talked to. On a
 *     developer machine the system under test and its neighbours all answer
 *     on `localhost`, and cookies are not scoped by port: one jar for the
 *     whole flow would hand the session cookie of one to the other, and let
 *     two of them overwrite each other's when they share a framework and
 *     therefore a cookie name.
 *   - **The session**, because two users act in one flow. It is the `session`
 *     of the flow step -- the same key that names the browser a step browses
 *     in, since both answer the same question: who is acting in this step. A
 *     step that names none uses the application's `default` jar, and
 *     `session: false` is a visitor nobody knows: no cookie sent, none kept.
 *
 * Jars live in this module, like the browser sessions in `playwright`: the
 * runner empties them when a flow starts and when it ends, so a login never
 * leaks from one flow of a view into the next.
 *
 * The rules themselves -- domain and path matching, expiry, `Secure`, a
 * cookie replacing its namesake -- are tough-cookie's, which is RFC 6265.
 * Nothing here parses a `set-cookie` header.
 */
import createDebug from 'debug';

import type { CookieJar } from 'tough-cookie';

const debug = createDebug('ronsel:helpers:cookieJars');

/** The library, as its module exports it. */
export type CookieLibrary = typeof import('tough-cookie');

/**
 * The library, loaded the first time a flow keeps a cookie: it brings the
 * public suffix list with it, and most runs never need one.
 */
export const library = (): CookieLibrary => require('tough-cookie');

/** The jar of a step that names no session. */
export const DEFAULT_SESSION = 'default';

/** How a call, or a helper, says whose cookies it means. */
export interface CookieOptions {
  /**
   * Whose jar: a session name, or `false` for none. The `session` of the flow
   * step when omitted, and the application's `default` jar when the step
   * names none either.
   */
  session?: string | false;
}

/** How a request says whether it uses a jar at all. */
export interface RequestCookieOptions extends CookieOptions {
  /** `true` to use a jar on this request, `false` not to, whatever the env file says. */
  cookies?: boolean;
}

/** What a cookie set from application code can carry beyond its name and value. */
export interface SetCookieOptions extends CookieOptions {
  /** The path it is sent to. `/` when omitted. */
  path?: string;
  /** The domain it is sent to, subdomains included. Only the host of `BASE_URL` when omitted. */
  domain?: string;
  /** When it stops being sent. Until the flow ends when omitted. */
  expires?: Date;
  secure?: boolean;
  httpOnly?: boolean;
}

/** A cookie, as application code reads it. */
export interface StoredCookie {
  name: string;
  value: string;
  domain: string | null;
  path: string | null;
  /** `null` for a cookie that lasts as long as its jar. */
  expires: string | null;
  secure: boolean;
  httpOnly: boolean;
}

/** The jars of the flow that is running, by application and session. */
const jars = new Map<string, CookieJar>();

const keyOf = (application, session: string) => `${application || ''}\u0000${session}`;

const isTrue = (value) => String(value ?? '').trim().toLowerCase() === 'true';

const isName = (value): value is string => typeof value === 'string' && value.trim() !== '';

/**
 * The session a context acts as: what the call says, then what the flow step
 * says, then the default one.
 *
 * @returns {string|null} The session name, or null when there is to be none.
 */
export const sessionName = (ctx, options: CookieOptions = {}): string | null => {
  const asked = options.session !== undefined ? options.session : ctx && ctx.session;

  if (asked === false) { return null; }

  return isName(asked) ? asked.trim() : DEFAULT_SESSION;
};

/**
 * Whether a request uses a jar. The call has the last word -- naming a
 * session on a call is asking for its cookies -- and otherwise it is the
 * application's env file.
 */
export const enabled = (ctx, options: RequestCookieOptions = {}): boolean => {
  if (options.cookies !== undefined && options.cookies !== null) { return Boolean(options.cookies); }
  if (isName(options.session)) { return true; }

  return isTrue(ctx && ctx.env && ctx.env.HTTP_COOKIES);
};

/** The jar of an application's session, if anything was ever kept in it. */
export const existing = (application, session: string): CookieJar | undefined => jars.get(keyOf(application, session));

/** The jar of an application's session, made the first time it is asked for. */
export const jar = (application, session: string): CookieJar => {
  const key = keyOf(application, session);
  let found = jars.get(key);

  if (!found) {
    debug('New jar "%s" for %s', session, application || 'an unnamed application');
    const { CookieJar } = library();
    found = new CookieJar();
    jars.set(key, found);
  }

  return found;
};

/**
 * The jar a request goes through, or null when it goes without one: cookies
 * were not asked for, or the step acts as nobody.
 */
export const forRequest = (ctx, options: RequestCookieOptions = {}): CookieJar | null => {
  if (!enabled(ctx, options)) { return null; }

  const session = sessionName(ctx, options);

  return session === null ? null : jar(ctx && ctx.name, session);
};

/**
 * Keep what a response set.
 *
 * A cookie the rules refuse -- another site's domain, a public suffix, a
 * `Secure` one that came over plain HTTP -- is left out, as a browser leaves
 * it out, and never fails the request that carried it.
 *
 * @param {CookieJar} target
 * @param {string} url - The URL that answered.
 * @param {string|string[]} [lines] - Its `set-cookie` header.
 */
export const store = (target: CookieJar, url: string, lines?: string | string[] | null) => {
  if (lines === undefined || lines === null) { return; }

  (Array.isArray(lines) ? lines : [lines]).forEach((line) => {
    try {
      target.setCookieSync(String(line), url);
    }
    catch (ex) {
      debug('Not kept, from %s: %s', url, ex.message);
    }
  });
};

/** The `Cookie` header a request to `url` carries out of a jar; empty when it carries none. */
export const header = (source: CookieJar, url: string): string => {
  try {
    return source.getCookieStringSync(url);
  }
  catch (ex) {
    debug('No cookies for %s: %s', url, ex.message);
    return '';
  }
};

const nameOf = (pair: string) => pair.split('=')[0].trim();

/**
 * A `Cookie` header a method wrote by hand, together with what the jar holds.
 *
 * What the method wrote is sent as it wrote it: it is the more deliberate of
 * the two, so where both name a cookie the jar's is the one left out. The
 * rest of the jar follows.
 */
export const merge = (explicit: string, fromJar: string): string => {
  const written = String(explicit || '').trim().replace(/;\s*$/, '');

  if (!written) { return fromJar || ''; }

  const taken = new Set(written.split(';').map(nameOf));
  const added = String(fromJar || '').split(';')
    .map(pair => pair.trim())
    .filter(pair => pair && !taken.has(nameOf(pair)));

  return [written, ...added].join('; ');
};

/**
 * Every cookie a jar holds that has not expired, oldest first.
 *
 * When a cookie runs out is asked of `expiryTime`, which counts a `Max-Age`
 * from the moment the cookie was set and reads an `Expires` as it stands. A
 * cookie without either lasts as long as its jar.
 */
const contents = (source: CookieJar): StoredCookie[] => {
  const { Cookie } = library();
  const now = Date.now();

  return source.toJSON()!.cookies
    .map(serialized => Cookie.fromJSON(serialized))
    .filter((cookie): cookie is NonNullable<typeof cookie> => Boolean(cookie))
    .map(cookie => ({ cookie, until: cookie.expiryTime() }))
    .filter(({ until }) => until === undefined || until > now)
    .map(({ cookie, until }) => ({
      name: cookie.key,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: until !== undefined && Number.isFinite(until) ? new Date(until).toISOString() : null,
      secure: Boolean(cookie.secure),
      httpOnly: Boolean(cookie.httpOnly)
    }));
};

/** The jar application code means, without making one just to look into it. */
const lookup = (ctx, options: CookieOptions): CookieJar | undefined => {
  const session = sessionName(ctx, options);

  return session === null ? undefined : existing(ctx && ctx.name, session);
};

/**
 * The cookies of a jar, by name. Where two share a name -- one per path, say
 * -- the one a request to the application's `BASE_URL` would carry is the one
 * given.
 *
 * @returns {Object} `{ name: value }`; empty when the jar holds nothing.
 */
export const all = (ctx, options: CookieOptions = {}): Record<string, string> => {
  const source = lookup(ctx, options);
  if (!source) { return {}; }

  const values: Record<string, string> = {};

  contents(source).forEach((cookie) => { values[cookie.name] = cookie.value; });

  const base = ctx && ctx.env && ctx.env.BASE_URL;
  if (base) {
    // tough-cookie puts the most specific path first: taken last to first,
    // the most specific is the one left standing
    try {
      [...source.getCookiesSync(base)].reverse().forEach((cookie) => { values[cookie.key] = cookie.value; });
    }
    catch (ex) {
      debug('BASE_URL is not a URL a cookie can be matched against: %s', ex.message);
    }
  }

  return values;
};

/**
 * The value of a cookie: what a method reads to send a CSRF cookie back as a
 * header.
 *
 * @returns {string|undefined} undefined when the jar has no such cookie.
 */
export const get = (ctx, name: string, options: CookieOptions = {}): string | undefined => all(ctx, options)[name];

/** Everything a jar holds, attributes included, for a method that asserts on an expiry or a path. */
export const list = (ctx, options: CookieOptions = {}): StoredCookie[] => {
  const source = lookup(ctx, options);

  return source ? contents(source) : [];
};

/**
 * Put a cookie in a jar, as if the application's server had set it.
 *
 * @throws {Error} When the step acts as nobody, the application has no
 *   `BASE_URL` to say which host the cookie is for, the name or the value is
 *   not one a `Cookie` header can carry, or the rules refuse it.
 */
export const set = (ctx, name: string, value: unknown, options: SetCookieOptions = {}) => {
  const session = sessionName(ctx, options);

  if (session === null) {
    throw new Error(`No jar to keep the cookie "${name}" in: this step runs with session: false`);
  }

  // A jar takes whatever it is given and the header it writes later is what
  // breaks: `a=1;b` on the wire is two cookies, and nobody finds out why
  if (typeof name !== 'string' || !/^[^\s=;,]+$/.test(name)) {
    throw new Error(`"${name}" is not a name a cookie can have`);
  }

  const text = String(value);

  // eslint-disable-next-line no-control-regex
  if (/[;\u0000-\u001f\u007f]/.test(text)) {
    throw new Error(
      `Cannot set the cookie "${name}": its value has a character no Cookie header can carry. `
      + 'Encode it first, with encodeURIComponent'
    );
  }

  const base = ctx && ctx.env && ctx.env.BASE_URL;

  if (!base) {
    throw new Error(`Cannot set the cookie "${name}": the application has no BASE_URL to say which host it is for`);
  }

  const { Cookie } = library();

  try {
    jar(ctx && ctx.name, session).setCookieSync(new Cookie({
      key: name,
      value: text,
      path: options.path || '/',
      ...(options.domain ? { domain: options.domain } : {}),
      ...(options.expires ? { expires: options.expires } : {}),
      ...(options.secure ? { secure: true } : {}),
      ...(options.httpOnly ? { httpOnly: true } : {})
    }), base);
  }
  catch (ex) {
    // The URL stays out of the message: a BASE_URL can carry credentials
    throw new Error(`Cannot set the cookie "${name}": ${ex.message}`, { cause: ex });
  }
};

/**
 * Forget a session of an application: every cookie in its jar. Closing one
 * that never held anything is not an error.
 *
 * @param {string} application - The application's name.
 * @param {string|false} [session] - The session; the default one when omitted.
 * @returns {boolean} Whether there was a jar to forget.
 */
export const close = (application, session?: string | false): boolean => {
  if (session === false) { return false; }

  const name = isName(session) ? session.trim() : DEFAULT_SESSION;
  const removed = jars.delete(keyOf(application, name));

  if (removed) { debug('Closed jar "%s" of %s', name, application || 'an unnamed application'); }

  return removed;
};

/** Forget the cookies of the session a context acts as. */
export const clear = (ctx, options: CookieOptions = {}): boolean => {
  const session = sessionName(ctx, options);

  return session === null ? false : close(ctx && ctx.name, session);
};

/**
 * Forget every jar. The runner calls this when a flow starts and when it
 * ends, however it ended.
 *
 * @returns {number} How many jars there were.
 */
export const clearAll = (): number => {
  const count = jars.size;

  jars.clear();

  return count;
};

/** The jars that exist right now, as `application/session`, for a test or a debugging session. */
export const openJars = (): string[] => [...jars.keys()].map(key => key.split('\u0000').join('/'));
