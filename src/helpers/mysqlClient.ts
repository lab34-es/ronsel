/**
 * MySQL from an application: fixtures going in, rows coming out.
 *
 * The sibling of `pgClient`, and meant to be recognised by whoever knows it:
 * a context, a statement, its values, and everything about the server read off
 * the application's environment. Where MySQL is not PostgreSQL, neither is
 * this:
 *
 *   - There is no `RETURNING`, so every result has one shape whatever the
 *     statement was: `rows` for what a read returned, `insertId` and
 *     `affectedRows` for what a write did.
 *   - `connection` and `transaction` keep one connection for several
 *     statements. `SET FOREIGN_KEY_CHECKS = 0` only means something to the
 *     statements that follow it on the same connection, and a transaction is
 *     a connection by definition.
 *   - Values come back the way they are stored, not the way a driver would
 *     rather have them. See "What a value comes back as" below.
 *
 * | Variable | What it is |
 * | --- | --- |
 * | `MYSQL_CONNECTION_STRING` | `mysql://user:password@host:3306/database`. Wins over the five below. |
 * | `MYSQL_HOST`, `MYSQL_PORT`, `MYSQL_USER`, `MYSQL_PASSWORD`, `MYSQL_DATABASE` | The same, one value at a time. `localhost` and `3306` when omitted. |
 * | `MYSQL_CONNECT_TIMEOUT` | Milliseconds to wait for the connection. `5000` when omitted. |
 * | `MYSQL_QUERY_TIMEOUT` | Milliseconds a statement may take. No limit when omitted. |
 * | `MYSQL_CHARSET` | The connection's character set. `utf8mb4` when omitted. |
 * | `MYSQL_SSL_ENABLED` | `true` to connect over TLS. |
 * | `MYSQL_SSL_REJECT_UNAUTHORIZED` | `false` to accept a certificate nobody signed. |
 * | `MYSQL_SSL_CA`, `MYSQL_SSL_CERT`, `MYSQL_SSL_KEY` | The TLS material: a path to a PEM file, or the PEM itself. |
 * | `MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL` | `true` to log in without TLS to a server that is not on this machine. See below. |
 * | `MYSQL_DATE_STRINGS` | `false` to get date and time columns as `Date`s instead of the stored text. |
 * | `MYSQL_TIMEZONE` | The zone a `Date` is written and read in: `Z`, `local` or an offset such as `+02:00`. `Z` when omitted. |
 * | `MYSQL_DECIMAL_NUMBERS` | `true` to get `DECIMAL` columns as numbers instead of the stored text. |
 *
 * None of these is a name `pgClient` reads, so one application can talk to
 * both databases out of one env file.
 *
 * ## What a value comes back as
 *
 * A result ends up in a `test:` block, an `$expr` assertion, the flow memory
 * and the HTML report, so it has to survive JSON and say what the table says:
 *
 * | Column | Comes back as |
 * | --- | --- |
 * | `DATE`, `DATETIME`, `TIMESTAMP`, `TIME` | The stored text: `2026-03-01 10:00:00`. No time zone is applied. |
 * | `YEAR`, `INT` and the smaller integers, `FLOAT`, `DOUBLE` | A number. |
 * | `TINYINT(1)` | A number, `0` or `1` -- it is an integer column, and can hold a 2. |
 * | `BIGINT` | A number, or the exact digits as text once it is past 2^53. |
 * | `DECIMAL` | The stored text, `"12.50"`: exact, scale included. So is `SUM()` of an integer column. |
 * | `JSON` | The parsed value. |
 * | `BIT` | A number (text past 2^53), so `BIT(1)` reads `0` or `1`. |
 * | `BINARY`, `VARBINARY`, `BLOB` | Lowercase hexadecimal text. |
 * | `CHAR`, `VARCHAR`, `TEXT`, `ENUM`, `SET` | Text. |
 * | `NULL` | `null`. |
 *
 * ## MySQL 8 and its default login
 *
 * MySQL 8 authenticates with `caching_sha2_password`. Without TLS, the first
 * login of an account needs the server's public key, and asking the server
 * for it over a network lets whoever sits in between hand back a key of their
 * own -- which is why the driver refuses to. A server on this machine has
 * nobody in between, so for `localhost` the key is simply asked for and a
 * stock `mysql:8` works with nothing but a host, a user and a password. For
 * any other host it takes TLS (`MYSQL_SSL_ENABLED`) or saying that the
 * network is trusted (`MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL`).
 *
 * ## Connections
 *
 * `query` opens a connection, runs its statement and closes it, as `pgClient`
 * does: no session setting, temporary table or forgotten transaction of one
 * step can change what the next one sees. Whatever needs several statements
 * to share a connection asks for one, with `connection` or `transaction`,
 * and that is also the way to run a batch of fixtures on a single connection.
 *
 * Every connection opened here is known to `closeAll`, which the runner calls
 * when a flow ends. A statement nobody waited for cannot keep `ronsel --file`
 * from exiting.
 */
import fs from 'fs';
import path from 'path';
import createDebug from 'debug';

import type { Connection, ConnectionOptions } from 'mysql2';

const debug = createDebug('ronsel:helpers:mysqlClient');

/** The driver, as its module exports it. */
export type MysqlLibrary = typeof import('mysql2');

/**
 * The driver, loaded the first time a flow talks to MySQL rather than every
 * time the tool starts -- most runs never go near one.
 */
export const library = (): MysqlLibrary => require('mysql2');

/** What a statement did, whatever kind of statement it was. */
export interface MysqlResult<Row = Record<string, any>> {
  /** What a read returned, as objects keyed by column name. Empty for a write. */
  rows: Row[];
  /** How many rows came back from a read, or were touched by a write. */
  rowCount: number;
  /**
   * How many rows a write inserted, updated or deleted; 0 for a read. An
   * `UPDATE` counts the rows it matched, whether or not it changed them.
   */
  affectedRows: number;
  /**
   * The `AUTO_INCREMENT` id an `INSERT` generated -- the first one, when it
   * inserted several rows. `null` when the statement generated none.
   */
  insertId: number | string | null;
}

/** A connection held for several statements. */
export interface MysqlConnection {
  /** Run a statement on this connection. */
  query<Row = Record<string, any>>(sql: string, values?: any[]): Promise<MysqlResult<Row>>;
  /**
   * Run `work` in a transaction on this connection: committed when it
   * returns, rolled back when it throws.
   */
  transaction<T>(work: (db: MysqlConnection) => Promise<T> | T): Promise<T>;
}

/** How long connecting may take before the step fails, when the env does not say. */
const CONNECT_TIMEOUT = 5000;

/** A server on this machine: nothing sits between it and us. */
const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|::1)$/i;

/** The connections that are open right now, for `closeAll`. */
const open = new Set<Connection>();

/** The connections that cannot be said goodbye to, only hung up on. */
const broken = new WeakSet<Connection>();

const isTrue = (value) => String(value ?? '').trim().toLowerCase() === 'true';

const milliseconds = (value, name) => {
  const parsed = parseInt(value, 10);

  if (Number.isNaN(parsed) || parsed < 0) {
    throw new Error(`${name} must be a number of milliseconds, not "${value}"`);
  }

  return parsed;
};

/**
 * A connection string, taken apart.
 *
 * It is parsed here rather than handed to the driver so that the password in
 * it can never ride out on an error: `new URL` puts the text it could not
 * parse on what it throws.
 */
const fromConnectionString = (connectionString: string): Record<string, any> => {
  const malformed = () => new Error(
    'MYSQL_CONNECTION_STRING is not a MySQL URL: expected mysql://user:password@host:3306/database'
  );

  let url: URL;
  try {
    url = new URL(connectionString);
  }
  catch {
    throw malformed();
  }

  if (url.protocol !== 'mysql:') { throw malformed(); }

  const options: Record<string, any> = {};

  try {
    const database = decodeURIComponent(url.pathname.slice(1));

    if (url.hostname) { options.host = decodeURIComponent(url.hostname.replace(/^\[|\]$/g, '')); }
    if (url.port) { options.port = parseInt(url.port, 10); }
    if (url.username) { options.user = decodeURIComponent(url.username); }
    if (url.password) { options.password = decodeURIComponent(url.password); }
    if (database) { options.database = database; }
  }
  catch {
    throw malformed();
  }

  // What follows the `?` is handed to the driver as it would read it itself
  for (const [key, value] of url.searchParams) {
    if (key in options) { continue; }

    try {
      options[key] = JSON.parse(value);
    }
    catch {
      options[key] = value;
    }
  }

  return options;
};

/** A certificate or a key: the PEM itself, or the file it is in. */
const pem = (value: string) => (value.includes('-----BEGIN') ? value : fs.readFileSync(value));

/**
 * What the driver gives for a column, turned into what a flow can assert on
 * and JSON can carry. Everything it already gets right is left to it.
 */
const typeCast = (field, next) => {
  if (field.type === 'BIT') {
    const bytes = field.buffer();
    if (bytes === null) { return null; }

    let value = 0n;
    for (const byte of bytes) { value = (value << 8n) | BigInt(byte); }

    return value <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(value) : value.toString();
  }

  const value = next();

  return Buffer.isBuffer(value) ? value.toString('hex') : value;
};

/**
 * How to reach the server, and how its values come back, out of an
 * application's environment.
 *
 * @param {Object} env - The parsed env file.
 * @returns {ConnectionOptions}
 */
export const connectionOptions = (env: Record<string, string> = {}): ConnectionOptions => {
  const options: Record<string, any> = {};

  if (env.MYSQL_CONNECTION_STRING) {
    Object.assign(options, fromConnectionString(env.MYSQL_CONNECTION_STRING));
  }
  else {
    if (env.MYSQL_HOST) { options.host = env.MYSQL_HOST; }
    if (env.MYSQL_PORT) { options.port = parseInt(env.MYSQL_PORT, 10); }
    if (env.MYSQL_USER) { options.user = env.MYSQL_USER; }
    if (env.MYSQL_PASSWORD) { options.password = env.MYSQL_PASSWORD; }
    if (env.MYSQL_DATABASE) { options.database = env.MYSQL_DATABASE; }
  }

  // A wrong host has to fail the step in seconds, not when the operating
  // system gives up on it
  if (env.MYSQL_CONNECT_TIMEOUT) {
    options.connectTimeout = milliseconds(env.MYSQL_CONNECT_TIMEOUT, 'MYSQL_CONNECT_TIMEOUT');
  }
  else if (options.connectTimeout === undefined) {
    options.connectTimeout = CONNECT_TIMEOUT;
  }

  if (env.MYSQL_CHARSET) { options.charset = env.MYSQL_CHARSET; }

  if (env.MYSQL_SSL_ENABLED === 'true') {
    const ssl: Record<string, any> = {};

    if (env.MYSQL_SSL_REJECT_UNAUTHORIZED === 'false') { ssl.rejectUnauthorized = false; }
    if (env.MYSQL_SSL_CA) { ssl.ca = pem(env.MYSQL_SSL_CA); }
    if (env.MYSQL_SSL_CERT) { ssl.cert = pem(env.MYSQL_SSL_CERT); }
    if (env.MYSQL_SSL_KEY) { ssl.key = pem(env.MYSQL_SSL_KEY); }

    options.ssl = ssl;
  }

  // See "MySQL 8 and its default login" at the top of this file
  if (env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL !== undefined && env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL !== '') {
    options.allowPublicKeyRetrieval = isTrue(env.MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL);
  }
  else if (options.allowPublicKeyRetrieval === undefined && LOOPBACK.test(options.host || 'localhost')) {
    options.allowPublicKeyRetrieval = true;
  }

  // How values come back is this helper's to decide, not the connection
  // string's: an application asserts on one documented mapping
  options.dateStrings = env.MYSQL_DATE_STRINGS !== 'false';
  options.timezone = env.MYSQL_TIMEZONE || options.timezone || 'Z';
  options.decimalNumbers = isTrue(env.MYSQL_DECIMAL_NUMBERS);
  options.supportBigNumbers = true;
  options.bigNumberStrings = false;
  options.typeCast = typeCast;
  options.rowsAsArray = false;
  options.nestTables = false;

  // One statement per call. `file` is the only thing that sends several, and
  // it takes no values for anybody to smuggle a second statement into
  options.multipleStatements = false;

  return options as ConnectionOptions;
};

/** The options, fit to print: nothing in it opens a database. */
const printable = (options: Record<string, any>) => ({
  ...options,
  ...(options.password ? { password: '[REDACTED]' } : {}),
  ...(options.ssl ? { ssl: Object.keys(options.ssl) } : {}),
  typeCast: undefined
});

/** Where a connection goes, for an error that has to say so. Never the credentials. */
const target = (options: Record<string, any>) => `${options.host || 'localhost'}:${options.port || 3306}`;

/**
 * An error, saying what the server said.
 *
 * The driver keeps the server's code (`ER_DUP_ENTRY`) beside the message
 * rather than in it, and the message is all a report prints. It is the same
 * error that comes back -- `code`, `errno`, `sqlState` and `sqlMessage` are
 * where an application would look for them.
 *
 * @param {*} error - What the driver threw.
 * @param {string} [where] - `host:port`, when the failure was reaching it.
 * @returns {*} The same error.
 */
const explain = (error, where?: string) => {
  if (!error || typeof error !== 'object') { return error; }

  const code = typeof error.code === 'string' ? error.code : '';
  let message = String(error.message || '');

  if (code === 'PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED') {
    message = `${code}: the server asks for a caching_sha2_password login, and without TLS that means ` +
      'fetching its public key over the network, where it can be swapped on the way. Set ' +
      'MYSQL_SSL_ENABLED=true to connect over TLS, or MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=true if the ' +
      'network between here and the server is trusted';
  }
  else if (code && !message.includes(code)) {
    message = `${code}: ${message}`;
  }

  if (where) { message = `Could not connect to MySQL at ${where}: ${message}`; }

  error.message = message;

  return error;
};

/** What the run log is told about a statement. */
interface Outcome {
  sql: string;
  rowCount?: number;
  statements?: number;
  error?: string;
  timing: number;
}

/** Tell the run log what a statement did, under the step that ran it. */
const report = (ctx, entry: Outcome) => {
  const reporter = ctx && ctx.reporter;

  if (reporter && typeof reporter.statement === 'function') {
    reporter.statement({ client: 'mysql', ...entry });
  }
};

/**
 * Close a connection without a word: the socket goes now, and whatever was
 * running on it is abandoned.
 */
const hangUp = (connection: Connection) => {
  open.delete(connection);

  try {
    connection.destroy();
    // `destroy` only half-closes: a server busy with a statement would keep
    // the socket, and with it the process, until the statement is done
    const stream = (connection as any).stream;
    if (stream && typeof stream.destroy === 'function') { stream.destroy(); }
  }
  catch (ex) {
    debug('Could not hang up: %s', ex.message);
  }
};

/** Close a connection the polite way, unless it is past that. */
const close = async (connection: Connection) => {
  if (broken.has(connection)) {
    hangUp(connection);
    return;
  }

  try {
    await connection.promise().end();
    debug('Database connection closed');
  }
  catch (ex) {
    debug('Could not close the connection: %s', ex.message);
    hangUp(connection);
  }
};

/**
 * Open a connection to the server the application's environment describes.
 *
 * @param {Object} ctx - The application context.
 * @param {Object} [overrides] - Driver options that win over the environment.
 * @returns {Promise<Connection>}
 */
const connect = async (ctx, overrides: Record<string, any> = {}): Promise<Connection> => {
  const options = { ...connectionOptions((ctx && ctx.env) || {}), ...overrides } as Record<string, any>;

  debug('Connecting: %O', printable(options));

  // The callback driver rather than its promise one: this way the connection
  // is in hand -- and in `open` -- before it has connected, so one that never
  // does can still be hung up on
  const connection = library().createConnection(options as ConnectionOptions);

  open.add(connection);

  // A connection that drops while nothing is running says so with an event,
  // and an event nobody listens to takes the process down
  connection.on('error', ex => {
    debug('Connection error: %s', ex.message);
    broken.add(connection);
  });

  // Out of `open` when the socket is gone, however that came about
  const stream = (connection as any).stream;
  if (stream && typeof stream.once === 'function') {
    stream.once('close', () => open.delete(connection));
  }

  try {
    await new Promise<void>((resolve, reject) => {
      connection.connect(ex => (ex ? reject(ex) : resolve()));
    });
  }
  catch (ex) {
    hangUp(connection);
    debug('Could not connect: %s', ex.message);
    throw explain(ex, target(options));
  }

  debug('Database connection established');

  return connection;
};

/** One statement's worth of what the driver returned, in the shape this helper promises. */
const shape = (result): MysqlResult => {
  if (Array.isArray(result)) {
    return { rows: result, rowCount: result.length, affectedRows: 0, insertId: null };
  }

  const affectedRows = Number(result && result.affectedRows) || 0;
  const id = result ? result.insertId : null;

  return {
    rows: [],
    rowCount: affectedRows,
    affectedRows,
    // The driver says 0 for "none": no AUTO_INCREMENT column ever generates it
    insertId: id === undefined || id === null || id === 0 || id === '0' ? null : id
  };
};

/**
 * The status the server closes a write with, as opposed to a row. A row is
 * whatever columns the statement selected, so it is told apart by the four
 * things every status has and no table is likely to.
 */
const isStatus = (entry) => Boolean(entry)
  && typeof entry === 'object'
  && !Array.isArray(entry)
  && ['fieldCount', 'affectedRows', 'insertId', 'serverStatus'].every(key => key in entry);

/**
 * Whether the driver returned several results at once, which is what a
 * procedure call and a file of statements do: a list of row sets and
 * statuses, where a plain read is a list of rows.
 */
const isSeveral = (result) => Array.isArray(result)
  && result.length > 0
  && result.every(entry => Array.isArray(entry) || isStatus(entry));

/**
 * What a single statement did. A procedure call is the one statement that
 * answers with several results: its first result set is the rows, and the
 * status that closes the call says what it wrote.
 */
const shapeStatement = (result): MysqlResult => {
  if (!isSeveral(result)) { return shape(result); }

  const sets = result.filter(entry => Array.isArray(entry));
  const status = shape(result.filter(entry => !Array.isArray(entry)).pop());
  const rows = sets[0] || [];

  return {
    rows,
    rowCount: sets.length ? rows.length : status.rowCount,
    affectedRows: status.affectedRows,
    insertId: status.insertId
  };
};

/** How long a statement may take, when the environment sets a limit. */
const queryTimeout = (ctx) => {
  const value = ctx && ctx.env && ctx.env.MYSQL_QUERY_TIMEOUT;

  return value ? milliseconds(value, 'MYSQL_QUERY_TIMEOUT') : undefined;
};

/**
 * Send something to the server, and tell the run log how it went.
 *
 * @param {Connection} connection - An open connection.
 * @param {Object} ctx - The application context.
 * @param {string} label - What the run log calls it: the statement, or the file.
 * @param {string} sql - What is sent.
 * @param {Array} [values] - The values of its placeholders.
 * @returns {Promise<*>} What the driver returned, untouched.
 */
const send = async (connection: Connection, ctx, label: string, sql: string, values?: any[]) => {
  const started = Date.now();
  const outcome = (entry) => report(ctx, { sql: label, timing: Date.now() - started, ...entry });

  debug('SQL: %s', label);
  if (values && values.length > 0) { debug('Values: %O', values); }

  try {
    const timeout = queryTimeout(ctx);
    const [result] = await connection.promise().query({ sql, values, ...(timeout ? { timeout } : {}) });

    // Rows, a status, or a list of either: `shape` is what makes sense of it
    return { result: result as any, outcome };
  }
  catch (ex) {
    // After a timeout the server is still at it, and after a fatal error
    // there is nobody left to say goodbye to
    if (ex && (ex.fatal || ex.code === 'PROTOCOL_SEQUENCE_TIMEOUT')) { broken.add(connection); }

    debug('Statement failed: %s', ex && ex.message);
    outcome({ error: (ex && (ex.code || ex.message)) || 'failed' });

    // The driver hangs the statement on its error with the values already
    // written into it, and an error is printed whole wherever it lands. The
    // values stay out of the run log, so they stay out of this too: what is
    // left is the statement as the application wrote it
    if (ex && typeof ex === 'object' && 'sql' in ex) { ex.sql = sql; }

    throw explain(ex);
  }
};

/** Run one statement on a connection that is already open. */
const run = async (connection: Connection, ctx, sql: string, values?: any[]): Promise<MysqlResult> => {
  const { result, outcome } = await send(connection, ctx, sql, sql, values);
  const shaped = shapeStatement(result);

  outcome({ rowCount: shaped.rowCount });

  return shaped;
};

/** A connection, as `connection` and `transaction` hand it to an application. */
const handle = (connection: Connection, ctx): MysqlConnection => {
  let inTransaction = false;

  const db: MysqlConnection = {
    query: (sql, values) => run(connection, ctx, sql, values) as Promise<MysqlResult<any>>,

    transaction: async (work) => {
      // START TRANSACTION commits the one that is open, quietly: asking for a
      // second one would undo the point of the first
      if (inTransaction) {
        throw new Error('A transaction is already open on this connection, and MySQL does not nest them: use SAVEPOINT');
      }

      inTransaction = true;

      try {
        await run(connection, ctx, 'START TRANSACTION');
        const result = await work(db);
        await run(connection, ctx, 'COMMIT');
        return result;
      }
      catch (ex) {
        // The reason the work failed is the one worth reporting, not that the
        // rollback of it could not be sent either
        await run(connection, ctx, 'ROLLBACK').catch(rollback => debug('Could not roll back: %s', rollback.message));
        throw ex;
      }
      finally {
        inTransaction = false;
      }
    }
  };

  return db;
};

/**
 * Run a statement, on a connection of its own.
 *
 *     const users = await mysqlClient.query(ctx, 'SELECT id, email FROM users WHERE email = ?', [email]);
 *     const added = await mysqlClient.query(ctx, 'INSERT INTO users (email) VALUES (?)', [email]);
 *     // users.rows[0].id, added.insertId
 *
 * The values are never part of the statement's text: each `?` takes the next
 * one, escaped. An array fills a list (`WHERE id IN (?)`), and an object fills
 * `INSERT INTO users SET ?`. A value for a `JSON` column is text like any
 * other: `JSON.stringify` it.
 *
 * @param {Object} ctx - The application context; the server is read off `ctx.env`.
 * @param {string} sql - One statement.
 * @param {Array} [values] - The values of its `?` placeholders, in order.
 * @returns {Promise<MysqlResult>}
 * @throws {Error} What the server said, starting with its code (`ER_DUP_ENTRY: ...`).
 */
export const query = async <Row = Record<string, any>>(ctx, sql: string, values?: any[]): Promise<MysqlResult<Row>> => {
  const raw = await connect(ctx);

  try {
    return await run(raw, ctx, sql, values) as MysqlResult<Row>;
  }
  finally {
    await close(raw);
  }
};

/**
 * Keep one connection for several statements.
 *
 *     await mysqlClient.connection(ctx, async (db) => {
 *       await db.query('SET FOREIGN_KEY_CHECKS = 0');
 *       await db.query('DELETE FROM orders');
 *       await db.query('DELETE FROM customers');
 *     });
 *
 * The connection closes when `work` is over, however it ended, and takes its
 * session settings with it. What `work` returns is what this returns.
 *
 * @param {Object} ctx - The application context.
 * @param {Function} work - Given the connection; may be async.
 * @returns {Promise<*>} Whatever `work` returned.
 */
export const connection = async <T>(ctx, work: (db: MysqlConnection) => Promise<T> | T): Promise<T> => {
  const raw = await connect(ctx);

  try {
    return await work(handle(raw, ctx));
  }
  finally {
    await close(raw);
  }
};

/**
 * Run several statements as one: all of them, or none.
 *
 *     const orderId = await mysqlClient.transaction(ctx, async (db) => {
 *       const order = await db.query('INSERT INTO orders (customer_id) VALUES (?)', [customerId]);
 *       await db.query('INSERT INTO order_lines (order_id, sku) VALUES (?, ?)', [order.insertId, sku]);
 *       return order.insertId;
 *     });
 *
 * Committed when `work` returns, rolled back when it throws -- and what it
 * threw is thrown on, so the step fails with the reason. MySQL commits on its
 * own before a statement that changes the schema (`CREATE`, `ALTER`,
 * `TRUNCATE`), so those are never rolled back.
 *
 * @param {Object} ctx - The application context.
 * @param {Function} work - Given the connection; may be async.
 * @returns {Promise<*>} Whatever `work` returned.
 */
export const transaction = <T>(ctx, work: (db: MysqlConnection) => Promise<T> | T): Promise<T> =>
  connection(ctx, db => db.transaction(work));

/**
 * Run a file of statements: a schema, a seed script, a dump.
 *
 *     await mysqlClient.file(ctx, 'fixtures/seed.sql');
 *
 * The file is sent to the server whole, which runs its statements in order
 * and stops at the first one that fails -- what ran before it stays done,
 * unless the file opens a transaction of its own. Sending several statements
 * at once is what drivers keep switched off, because a value that is glued
 * into the text can then bring a statement of its own. It is on for this call
 * alone, and this call takes a file and no values.
 *
 * `DELIMITER` is a command of the `mysql` program, not of the server: a file
 * that needs it (stored procedures, triggers) has to go through `query`, one
 * statement at a time.
 *
 * @param {Object} ctx - The application context.
 * @param {string} filePath - The file, relative to the application folder.
 * @returns {Promise<MysqlResult[]>} One result per statement, in order.
 */
export const file = async (ctx, filePath: string): Promise<MysqlResult[]> => {
  const absolute = path.isAbsolute(filePath) ? filePath : path.join((ctx && ctx.path) || process.cwd(), filePath);
  const sql = fs.readFileSync(absolute, 'utf8');

  const raw = await connect(ctx, { multipleStatements: true });

  try {
    const { result, outcome } = await send(raw, ctx, `file ${filePath}`, sql);
    const results: MysqlResult[] = isSeveral(result) ? result.map(shape) : [shape(result)];

    outcome({ statements: results.length });

    return results;
  }
  finally {
    await close(raw);
  }
};

/**
 * Hang up on every connection that is still open.
 *
 * The runner calls this when a flow ends, however it ended: a statement left
 * running by a step that did not wait for it would otherwise hold the process
 * until the server answered.
 *
 * @returns {number} How many connections were open.
 */
export const closeAll = (): number => {
  const connections = [...open];

  connections.forEach(hangUp);

  if (connections.length) { debug('Hung up on %d connection(s) the flow left open', connections.length); }

  return connections.length;
};
