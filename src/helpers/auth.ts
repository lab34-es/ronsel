import { randomBytes, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { RequestHandler } from 'express';

/** The access URL and Socket.IO handshake carry their capability here. */
export const QUERY_PARAMETER = 'ronsel-token';

const tokenFromAuthorization = (request: IncomingMessage): string | null => {
  const authorization = request.headers.authorization;
  if (!authorization) { return null; }

  const match = /^Bearer ([^\s]+)$/i.exec(authorization);
  return match ? match[1] : null;
};

const tokenFromSocketQuery = (request: IncomingMessage): string | null => {
  const target = new URL(request.url || '/', 'http://ronsel.local');
  return target.searchParams.get(QUERY_PARAMETER);
};

/** Compare capabilities without exposing how much of one was correct. */
const matches = (presented: string | null, expected: string): boolean => {
  if (presented === null) { return false; }

  const candidate = Buffer.from(presented, 'utf8');
  const secret = Buffer.from(expected, 'utf8');

  return candidate.length === secret.length && timingSafeEqual(candidate, secret);
};

export type AccessControl = {
  authorizeSocket: (request: IncomingMessage) => boolean;
  middleware: RequestHandler;
  url: (baseUrl: string) => string;
};

/**
 * Protect one API process with an unguessable, in-memory capability.
 *
 * Loopback stays frictionless. A non-loopback listener receives a fresh
 * 256-bit capability on every start. The printed URL keeps it in the fragment,
 * which the browser stores per origin and sends as a Bearer token to APIs and
 * as a Socket.IO handshake query. HTTP query parameters never authenticate an
 * API request.
 */
export const accessControl = (required: boolean, suppliedToken?: string): AccessControl => {
  const token = required ? (suppliedToken || randomBytes(32).toString('base64url')) : null;

  const authorizeBearer = (request: IncomingMessage): boolean => {
    if (token === null) { return true; }
    return matches(tokenFromAuthorization(request), token);
  };

  const authorizeSocket = (request: IncomingMessage): boolean => {
    if (token === null) { return true; }
    return authorizeBearer(request) || matches(tokenFromSocketQuery(request), token);
  };

  const middleware: RequestHandler = (req, res, next) => {
    // The UI bundle contains no context data or privileged operation. It has
    // to load before it can take the fragment token and authenticate /api.
    // Express routes are case-insensitive by default, so the boundary has to
    // recognize the same alternate casing as app.use('/api', ...).
    if (!req.path.toLowerCase().startsWith('/api') || authorizeBearer(req)) { return next(); }

    res.setHeader('WWW-Authenticate', 'Bearer realm="ronsel"');
    return res.status(401).json({ error: 'Authentication required' });
  };

  const url = (baseUrl: string): string => {
    if (token === null) { return baseUrl; }

    const accessUrl = new URL(baseUrl);
    accessUrl.hash = new URLSearchParams({ [QUERY_PARAMETER]: token }).toString();
    return accessUrl.toString();
  };

  return { authorizeSocket, middleware, url };
};
