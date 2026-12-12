import { createServer, type Server } from 'node:http';

import express from 'express';

import * as replacer from './replacer';

/** A mimic HTTP server, tracked so it can be reused and stopped. */
interface MimicServer {
  application: string;
  port: number;
  server: Server;
  /** Settled once it listens, or once it is known that it will not. */
  ready: Promise<Server>;
}

/**
 * Loopback only, like the UI: a mimic answers whoever calls it, with no
 * authentication, and what it is sent ends up in the run. A system under test
 * that is not on this machine -- in a container, say -- is a reason to listen
 * somewhere else, and then the mimic says so with `host`.
 */
const DEFAULT_HOST = '127.0.0.1';

/** Every mimic server the current run has opened. */
const servers: MimicServer[] = [];

const forget = (entry: MimicServer) => {
  const index = servers.indexOf(entry);
  if (index !== -1) { servers.splice(index, 1); }
};

/**
 * Open the HTTP server of a mimic, or hand back the one the same application
 * already has on that port in this run.
 *
 * @param {Object} mimicConfig - What the mimic was started with. Its `host`
 *   is the address to listen on: 127.0.0.1 unless it says otherwise
 * @param {number} port
 * @param {Function} cb - Express handler answering the requests
 * @returns {Promise<Server>} Rejected when the port cannot be listened on
 */
const start = (mimicConfig, port, cb): Promise<Server> => {
  const { application } = mimicConfig;

  // Found as soon as it was asked for, not once it listens: two mimics of one
  // step start at the same time, and the second must not fight for the port
  const existing = servers.find(s => s.application === application && s.port === port);

  if (existing) {
    return existing.ready;
  }

  // Create a new express server
  const app = express();

  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  app.use((req, res, next) => {
    mimicConfig.flow.reporter.mimicRequest(application, req.url, {
      method: req.method,
      headers: req.headers,
      body: req.body
    });

    // Add replacer to res. The mimic replaces express' own json(), so the
    // cast is needed to sidestep its overloaded Send<> signature.
    res.json = ((data) => {
      mimicConfig.flow.reporter.mimicResponse(application, req.url);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      // Mimics answer with either a JSON string (what mimicFiles.get returns)
      // or a plain object. `any` only understands strings, and the status line
      // has already been written by this point, so letting it throw would drop
      // the connection with no response at all.
      const response = typeof data === 'string'
        ? replacer.any(data, req.body)
        : replacer.json(data, req.body);
      mimicConfig.flow.reporter.mimicResponseBody(response);
      res.end(JSON.stringify(response));
    }) as typeof res.json;

    cb(req, res, next);
  });

  const server = createServer(app);

  const ready = new Promise<Server>((resolve, reject) => {
    // Left there once it listens: an error nobody handles ends the process
    server.on('error', reject);
    server.listen(port, mimicConfig.host || DEFAULT_HOST, () => resolve(server));
  });

  const entry: MimicServer = { application, port, server, ready };
  servers.push(entry);

  // One that could not listen is not there to be reused
  ready.catch(() => forget(entry));

  return ready;
};

/** Close one server, along with whatever is still connected to it. */
const close = async (entry: MimicServer): Promise<void> => {
  forget(entry);

  try {
    await entry.ready;
  }
  catch {
    // It never listened, and whoever started it was told
    return;
  }

  await new Promise<void>(resolve => {
    // The only error there is to get is that it was closed already
    entry.server.close(() => resolve());
    // close() waits for the requests in flight, and a mimic that never
    // answers -- a timeout being reproduced -- would have it wait forever
    entry.server.closeAllConnections();
  });
};

/**
 * Stop the servers of a mimicked application.
 *
 * @param {Object|string} target - The configuration it was started with, or
 *   the name of the application
 * @param {number} [port] - Only the one on this port
 */
const stop = async (target, port?: number): Promise<void> => {
  const application = typeof target === 'string' ? target : target?.application;

  await Promise.all(servers
    .filter(s => s.application === application && (port === undefined || s.port === port))
    .map(close));
};

/** Stop every mimic server. The runner calls it when a flow ends. */
const stopAll = async (): Promise<void> => {
  await Promise.all([...servers].map(close));
};

export { start, stop, stopAll };
