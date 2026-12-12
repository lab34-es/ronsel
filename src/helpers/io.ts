import { Server } from 'socket.io';
import type { IncomingMessage } from 'node:http';

import * as net from './net';

/**
 * Build the socket.io server, restricted to the tool's own origins.
 *
 * The socket streams flow executions (requests, responses,
 * environment-derived data), so only the tool's own origins and callers
 * accepted by the shared access verifier may connect.
 *
 * Which origins those are is not knowable until the port has been chosen, so
 * they are passed in: see helpers/net.allowedOrigins, which the API calls
 * once it knows where it listens.
 *
 * @param {import('node:http').Server} server - The HTTP server to attach to
 * @param {string[]} [origins] - The allowed origins; the defaults when omitted
 * @param {Function} [authorize] - Whether an Engine.IO request is authenticated
 * @returns {Server} The socket.io server
 */
const io = (
  server,
  origins: string[] = net.allowedOrigins(),
  authorize: (request: IncomingMessage) => boolean = () => false
) => {
  const sockets = new Server(server, {
    cors: {
      origin: origins,
      methods: ['GET', 'POST']
    }
  });

  // CORS does not gate WebSockets. Engine middleware also runs on upgrades
  // of existing polling sessions, which skip the initial allowRequest hook.
  sockets.engine.use((request, _response, next) => {
    const { origin } = request.headers;
    // Same-origin polling and non-browser clients may omit Origin.
    if (origin !== undefined && !origins.includes(origin)) {
      return next(new Error('Origin not allowed'));
    }
    if (!authorize(request)) {
      return next(new Error('Authentication required'));
    }
    next();
  });

  return sockets;
};

export { io };
