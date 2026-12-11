import https from 'https';
import axios from 'axios';
import createDebug from 'debug';

import * as cookieJars from './cookieJars';
import type { CookieOptions, SetCookieOptions, StoredCookie } from './cookieJars';

const debug = createDebug('ronsel:helpers:httpClient');

/** The key a header is written under, whatever its capitals. */
const headerKey = (headers, name: string) =>
  Object.keys(headers || {}).find(key => key.toLowerCase() === name);

/** A header's value, off a plain object or axios's own header class. */
const headerValue = (headers, name: string) => {
  if (!headers) { return undefined; }
  if (typeof headers.get === 'function') { return headers.get(name); }

  const key = headerKey(headers, name);
  return key ? headers[key] : undefined;
};

/**
 * Put a jar between a request and the wire.
 *
 * Going out, the request gets the cookies the jar holds for its URL. A
 * `Cookie` header the method wrote itself stays as written, with the rest of
 * the jar after it -- see `cookieJars.merge`.
 *
 * Coming back is the part a jar that only read the response would miss.
 * axios follows redirects on its own, and the classic login answers 302 with
 * the session cookie on the redirect itself: by the time there is a response
 * to read, that cookie is gone. `beforeRedirect` is axios's hook for every
 * hop, so what a redirect sets is kept there, and the next hop is given the
 * cookies its own URL is due -- which is also what stops one host's cookies
 * from following a redirect to another.
 *
 * Nothing here touches the agent, the proxy or the TLS settings: whatever a
 * method passes for those is used as it always was.
 *
 * @param {CookieJar} jar - The jar this request goes through.
 * @param {string} url - Where the request is going.
 * @param {Object} options - The axios options, changed in place.
 * @returns {Function} To be given the final response, so its cookies are kept.
 */
const throughJar = (jar, url: string, options) => {
  const written = headerKey(options.headers, 'cookie');
  const explicit = written ? String(options.headers[written] ?? '') : '';

  // What the method wrote goes wherever the first request goes. Whether it
  // follows a redirect is follow-redirects' call, as it is without a jar
  let explicitFollows = Boolean(explicit);
  let current = url;

  const dress = (headers, mine: string) => {
    const existing = headerKey(headers, 'cookie');
    if (existing) { delete headers[existing]; }

    const value = cookieJars.merge(mine, cookieJars.header(jar, current));
    if (value) { headers[existing || 'Cookie'] = value; }
  };

  dress(options.headers, explicit);

  const theirs = options.beforeRedirect;

  options.beforeRedirect = (redirect, response, request) => {
    // What the redirect itself set, kept against the URL that answered
    cookieJars.store(jar, (request && request.url) || current, headerValue(response && response.headers, 'set-cookie'));

    redirect.headers = redirect.headers || {};

    // follow-redirects has already dropped the Cookie header if the redirect
    // leaves the host, and a header dropped once does not come back
    explicitFollows = explicitFollows && Boolean(headerKey(redirect.headers, 'cookie'));
    current = redirect.href || current;

    dress(redirect.headers, explicitFollows ? explicit : '');
    debug('Redirected to %s', current);

    if (typeof theirs === 'function') { return theirs(redirect, response, request); }
  };

  return (response) => {
    if (response && response.headers) {
      cookieJars.store(jar, current, headerValue(response.headers, 'set-cookie'));
    }
  };
};

/** Where requests that skip the certificate check go, when they bring no agent of their own. */
const uncheckedAgent = new https.Agent({ keepAlive: true, rejectUnauthorized: false });

/**
 * The axios options that make one request, and no other, skip the certificate
 * check.
 *
 * Node also has a switch for the whole process, `NODE_TLS_REJECT_UNAUTHORIZED`,
 * and it must never be used for this: whatever else is on its way at that
 * moment -- another step, or the Jira and SharePoint clients with their
 * credentials -- would go unchecked too. An agent is private to the requests
 * that are given it, and so are the connections it leaves open: a checked
 * request never ends up on a socket whose certificate nobody looked at.
 *
 * A method that passes its own agent, for a client certificate or a proxy,
 * still has its requests carried by it. It is asked to skip the check for this
 * request only, the agent itself is not changed, and if it says
 * `rejectUnauthorized` on its own that is what counts.
 *
 * @param {Object} options - The axios options of the request. Not changed.
 * @returns {Object} What to add to them.
 */
const withoutCertCheck = (options) => {
  const theirs = options.httpsAgent;

  return {
    httpsAgent: !theirs ? uncheckedAgent : Object.create(theirs, {
      // Read by axios when it opens a tunnel through a proxy
      options: { value: { rejectUnauthorized: false, ...theirs.options } },
      // Called by Node for everything else
      addRequest: {
        value: (request, target) => theirs.addRequest(request, { ...target, rejectUnauthorized: false })
      }
    }),
    // HTTP/2 does not go through agents
    http2Options: { rejectUnauthorized: false, ...options.http2Options }
  };
};

/**
 * Generates request headers based on the context environment
 * @param {Object} ctx - The context object containing environment variables
 * @returns {Object} - Compiled headers object
 */
const headers = (ctx) => {
  const { env } = ctx;
  // Merge all conditional headers into a single object
  return [
    env.X_API_KEY ? { 'x-api-key': env.X_API_KEY } : {},
    env.HTTP_BASIC_AUTH ? { 'Authorization': `Basic ${Buffer.from(env.HTTP_BASIC_AUTH).toString('base64')}` } : {}
  ].reduce((acc, h) => Object.assign(acc, h), {});
};

/**
 * Core fetch function to make HTTP requests
 * @param {Object} ctx - The context object containing environment and reporter
 * @param {string} urlPath - The URL path to be appended to the base URL
 * @param {Object} opts - Request options including method, headers, data, etc.
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const _fetch = (ctx, urlPath, opts?) => {
  // Prepare meta object to track request timing
  const meta = { start: Date.now() };

  const filteredCase = ctx.case || ''; // Default case if not provided

  // ctx.env must contain all ctx.env variables, giving priority
  // to the ones ending by "filteredCase" (e.g. "BASE_URL_filteredCase")

  if (filteredCase) {
    ctx.env = Object.keys(ctx.env).reduce((acc, key) => {
      // Check if the key ends with the filtered case
      if (key.endsWith(`_${filteredCase}`)) {
        // Create a new key without the filtered case suffix
        const newKey = key.replace(`_${filteredCase}`, '');
        acc[newKey] = ctx.env[key]; // Assign the value to the new key
      } else {
        acc[key] = ctx.env[key]; // Keep the original key-value pair
      }
      return acc;
    }, {});
  }

  // Build full URL by combining base URL with the provided path
  const fullUrl = `${ctx.env.BASE_URL}${urlPath}`;
  
  // Debug URL
  debug('Request URL: %s', fullUrl);
  
  // Extract special options and keep standard axios options
  const {
    skipCertCheck, // Whether this request, and only this one, skips certificate validation
    cookies: useCookies, // Whether this request goes through a cookie jar
    session, // Whose jar, when it is not the step's
    ...options
  } = opts || {};

  // Initialize and merge headers from context
  if (!options.headers) {options.headers = {};}
  options.headers = Object.assign(headers(ctx), options.headers);

  // Process request body for JSON objects
  if (options.data) {
    if (typeof options.data === 'object') {
      options.data = JSON.stringify(options.data);
      options.headers['content-type'] = 'application/json';
    }
  }
  
  if (options.body) {
    if (typeof options.body === 'object') {
      options.data = JSON.stringify(options.body);
      options.headers['content-type'] = 'application/json';
      delete options.body; // Remove body to avoid duplication
    }
  }

  // Cookies, for an application that asked for them: the ones the jar holds
  // for this URL go out with the request, and what comes back is kept. Before
  // the request is logged, so the log shows the Cookie header that was sent
  const jar = cookieJars.forRequest(ctx, { cookies: useCookies, session });
  const keepCookies = jar ? throughJar(jar, fullUrl, options) : () => {};

  // Log the outgoing request using the context's reporter
  ctx.reporter.request(options.method, { url: fullUrl, options });

  // Prepare axios request configuration
  const axiosRequest = Object.assign({}, { url: fullUrl }, options, skipCertCheck ? withoutCertCheck(options) : {});

  // Perform the request and handle response processing
  return axios.request(axiosRequest)
    .then(response => {
      keepCookies(response);
      return formatResponse(ctx, response, meta);
    })
    .catch(error => {
      // A 4xx or a 5xx sets cookies like any other response
      keepCookies(error && error.response);
      return formatResponse(ctx, error, meta);
    });
};

/**
 * Process and format HTTP response
 * @param {Object} ctx - The context object
 * @param {Object|Error} response - The axios response or error object
 * @param {Object} meta - Metadata including timing information
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const formatResponse = async (ctx, response, meta) => {
  let body;

  // Record end time for performance tracking
  meta.end = Date.now();

  // Determine if response is JSON based on content-type header
  // Note: For error cases, we'll check if response.response exists and has headers
  let isJson = false;
  if (response instanceof Error && (response as any).response && (response as any).response.headers) {
    const errorHeaders = (response as any).response.headers;
    isJson = errorHeaders['content-type'] && errorHeaders['content-type'].includes('application/json');
  } else if (response.headers) {
    isJson = response.headers.get && response.headers.get('content-type') &&
      response.headers.get('content-type').includes('application/json');
  }

  if (response instanceof Error) {
    // HTTP errors (4xx / 5xx) are regular responses for a flow: the step
    // tests decide whether the status code is expected or not.
    if ((response as any).response) {
      return formatResponse(ctx, (response as any).response, meta);
    }

    // Network / setup errors: fail the step (the runner reports the error
    // under the step) instead of killing the whole process.
    console.error('Error:', response.message);
    throw response;
  }

  const headers = response.headers;
  const status = response.status;

  // Re-determine if response is JSON. Supports both AxiosHeaders (with a
  // .get method) and plain header objects.
  const contentType = headers
    ? (typeof headers.get === 'function' ? headers.get('content-type') : headers['content-type'])
    : null;
  isJson = Boolean(contentType && contentType.includes('application/json'));
  
  // Parse response body according to content type
  try {
    if (isJson && response.data) {
      body = typeof response.data === 'string' ? JSON.parse(response.data) : response.data;
    } else {
      body = response.data || '';
    }
  } catch (_error) {
    // Fallback to raw data if parsing fails
    body = response.data || '';
  }
  
  // Log the response using the context's reporter and return response components
  return Promise.resolve([headers, status, body])
    .then(([headers, status, body]) => {
      const timing = meta.end - meta.start;
      ctx.reporter.response({ headers, status, body }, {
        ...meta,
        timing // Calculate total request duration
      });
      return [headers, status, body];
    });
};

/**
 * Perform a GET request
 * @param {Object} ctx - The context object
 * @param {string} url - The URL path
 * @param {Object} opts - Request options
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const get = (ctx, url, opts?) => {
  return _fetch(ctx, url, Object.assign(opts || {}, { method: 'GET' }));
};

/**
 * Perform a POST request
 * @param {Object} ctx - The context object
 * @param {string} url - The URL path
 * @param {Object} opts - Request options
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const post = (ctx, url, opts?) => {
  return _fetch(ctx, url, Object.assign(opts || {}, { method: 'POST' }));
};

/**
 * Perform a PUT request
 * @param {Object} ctx - The context object
 * @param {string} url - The URL path
 * @param {Object} opts - Request options
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const put = (ctx, url, opts?) => {
  return _fetch(ctx, url, Object.assign(opts || {}, { method: 'PUT' }));
};

/**
 * Perform a DELETE request
 * @param {Object} ctx - The context object
 * @param {string} url - The URL path
 * @param {Object} opts - Request options
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const del = (ctx, url, opts?) => {
  return _fetch(ctx, url, Object.assign(opts || {}, { method: 'DELETE' }));
};

/**
 * Perform a PATCH request
 * @param {Object} ctx - The context object
 * @param {string} url - The URL path
 * @param {Object} opts - Request options
 * @returns {Promise<Array>} - Promise resolving to [headers, status, body]
 */
const patch = (ctx, url, opts?) => {
  return _fetch(ctx, url, Object.assign(opts || {}, { method: 'PATCH' }));
};

/**
 * The cookie jar of the step, for a method that needs more of it than having
 * its cookies sent: reading one to send it back as a header, planting one, or
 * starting over.
 *
 *     const token = httpClient.cookies.get(ctx, 'XSRF-TOKEN');
 *     httpClient.cookies.set(ctx, 'locale', 'en');
 *     httpClient.cookies.clear(ctx);
 *
 * Each of them means the jar of the step's `session` -- the application's
 * default one when the step names none -- unless `{ session }` names another.
 */
const cookies = {
  /**
   * The value of a cookie, or undefined when the jar has none by that name.
   * @param {Object} ctx - The application context
   * @param {string} name - The cookie's name
   * @param {CookieOptions} [options]
   */
  get: (ctx, name: string, options?: CookieOptions): string | undefined => cookieJars.get(ctx, name, options),

  /**
   * Every cookie of the jar, as `{ name: value }`.
   * @param {Object} ctx - The application context
   * @param {CookieOptions} [options]
   */
  all: (ctx, options?: CookieOptions): Record<string, string> => cookieJars.all(ctx, options),

  /**
   * Every cookie of the jar with its attributes: domain, path, expiry.
   * @param {Object} ctx - The application context
   * @param {CookieOptions} [options]
   */
  list: (ctx, options?: CookieOptions): StoredCookie[] => cookieJars.list(ctx, options),

  /**
   * Put a cookie in the jar, for the host of `BASE_URL`.
   * @param {Object} ctx - The application context
   * @param {string} name - The cookie's name
   * @param {*} value - Its value
   * @param {SetCookieOptions} [options] - `path`, `domain`, `expires`, `secure`, `httpOnly`
   */
  set: (ctx, name: string, value: unknown, options?: SetCookieOptions): void =>
    cookieJars.set(ctx, name, value, options),

  /**
   * Forget every cookie of the jar: the next request is a stranger's.
   * @param {Object} ctx - The application context
   * @param {CookieOptions} [options]
   * @returns {boolean} Whether there was anything to forget
   */
  clear: (ctx, options?: CookieOptions): boolean => cookieJars.clear(ctx, options)
};

export {
  get,
  post,
  put,
  del,
  patch,
  cookies
};
