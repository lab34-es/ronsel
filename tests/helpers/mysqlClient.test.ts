// The package's entry point reaches yargs-parser, an ES module jest cannot load
jest.mock('yargs-parser', () => () => ({}));

// A fake server: the driver's `createConnection` hands back a connection that
// records the options it was opened with and the statements it was sent, so
// the helper can be driven without a database. `server` is how a test makes
// it refuse the connection or answer a statement differently.
const connections: any[] = [];
const server: { connect?: () => any; answer?: (query: any, connection: any) => any; end?: () => any } = {};

jest.mock('mysql2', () => ({
  createConnection: jest.fn((options) => {
    const listeners: Record<string, (value?: any) => void> = {};
    const streamListeners: Record<string, () => void> = {};

    const promised = {
      query: jest.fn(async (query) => {
        connection.statements.push(query);
        // Awaited, so a test can make the server take its time -- or all of it
        const answer = await (server.answer ? server.answer(query, connection) : []);
        if (answer instanceof Error) { throw answer; }
        return [answer, undefined];
      }),
      end: jest.fn(async () => (server.end ? server.end() : undefined))
    };

    const connection: any = {
      options,
      statements: [],
      on: jest.fn((event, listener) => { listeners[event] = listener; return connection; }),
      emit: (event, value) => listeners[event] && listeners[event](value),
      connect: jest.fn(callback => callback(server.connect ? server.connect() : null)),
      destroy: jest.fn(),
      stream: {
        once: jest.fn((event, listener) => { streamListeners[event] = listener; }),
        destroy: jest.fn(),
        close: () => streamListeners.close && streamListeners.close()
      },
      promise: () => promised,
      promised
    };

    connections.push(connection);
    return connection;
  })
}));

import fs from 'fs';
import os from 'os';
import path from 'path';

import * as mysql from 'mysql2';
import * as mysqlClient from '../../src/helpers/mysqlClient';

const last = () => connections[connections.length - 1];
const sql = (connection = last()) => connection.statements.map(statement => statement.sql);

/** What the server closes a write with. */
const status = (extra: Record<string, any> = {}) => ({
  fieldCount: 0, affectedRows: 0, insertId: 0, info: '', serverStatus: 2, warningStatus: 0, ...extra
});

/** An error the way the driver raises it: the code beside the message. */
const serverError = (code: string, message: string, extra: Record<string, any> = {}) =>
  Object.assign(new Error(message), { code, ...extra });

const ctx = (env: Record<string, string> = {}, extra: Record<string, any> = {}) => ({ env, ...extra });

/** The options the helper opened its last connection with. */
const optionsFor = async (env: Record<string, string>) => {
  await mysqlClient.query(ctx(env), 'SELECT 1');
  return last().options;
};

beforeEach(() => {
  mysqlClient.closeAll();
  connections.length = 0;
  delete server.connect;
  delete server.answer;
  delete server.end;
});

describe('mysqlClient - the package', () => {
  test('is exported from the package, beside pgClient', () => {
    // Required here rather than imported: the entry point brings every
    // helper with it, playwright included
    const ronsel = require('../../src/index');

    expect(ronsel.mysqlClient).toBe(mysqlClient);
    expect(Object.keys(ronsel)).toEqual(expect.arrayContaining(['mysqlClient', 'pgClient']));
    expect(Object.keys(ronsel.mysqlClient).sort())
      .toEqual(['closeAll', 'connection', 'connectionOptions', 'file', 'library', 'query', 'transaction']);
  });
});

describe('mysqlClient - the connection', () => {
  test('the driver is the one the package ships', () => {
    expect(mysqlClient.library().createConnection).toBe(mysql.createConnection);
  });

  test('reads the server off the environment, one value at a time', async () => {
    const options = await optionsFor({
      MYSQL_HOST: 'db.example.com',
      MYSQL_PORT: '3307',
      MYSQL_USER: 'tester',
      MYSQL_PASSWORD: 'hunter2',
      MYSQL_DATABASE: 'shop'
    });

    expect(options).toEqual(expect.objectContaining({
      host: 'db.example.com',
      port: 3307,
      user: 'tester',
      password: 'hunter2',
      database: 'shop'
    }));
  });

  test('an empty environment leaves the server to the driver defaults', async () => {
    const options = await optionsFor({});

    ['host', 'port', 'user', 'password', 'database', 'ssl', 'charset'].forEach(key => {
      expect(options).not.toHaveProperty(key);
    });
  });

  test('a context with no environment at all is an empty one', async () => {
    await mysqlClient.query({}, 'SELECT 1');

    expect(last().options.connectTimeout).toBe(5000);
  });

  test('reads none of the variables pgClient reads', async () => {
    const options = await optionsFor({
      DATABASE_CONNECTION_STRING: 'postgresql://pg:pg@pg.example.com:5432/pg',
      PGHOST: 'pg.example.com',
      PGUSER: 'pg',
      PGPASSWORD: 'pg',
      PGDATABASE: 'pg'
    });

    expect(JSON.stringify(options)).not.toContain('pg');
  });

  test('a connection string is taken apart, and wins over the discrete values', async () => {
    const options = await optionsFor({
      MYSQL_CONNECTION_STRING: 'mysql://tester:p%40ss%2Fw%3Ard@db.example.com:3307/shop',
      MYSQL_HOST: 'ignored.example.com',
      MYSQL_USER: 'ignored',
      MYSQL_PASSWORD: 'ignored',
      MYSQL_DATABASE: 'ignored'
    });

    expect(options).toEqual(expect.objectContaining({
      host: 'db.example.com',
      port: 3307,
      user: 'tester',
      password: 'p@ss/w:rd',
      database: 'shop'
    }));
    expect(JSON.stringify(options)).not.toContain('ignored');
  });

  test('a connection string may leave everything but the host out', async () => {
    const options = await optionsFor({ MYSQL_CONNECTION_STRING: 'mysql://db.example.com' });

    expect(options.host).toBe('db.example.com');
    ['port', 'user', 'password', 'database'].forEach(key => expect(options).not.toHaveProperty(key));
  });

  test('an IPv6 host comes out of its brackets', async () => {
    const options = await optionsFor({ MYSQL_CONNECTION_STRING: 'mysql://tester@[::1]:3306/shop' });

    expect(options.host).toBe('::1');
  });

  test('what follows the ? of a connection string goes to the driver', async () => {
    const options = await optionsFor({
      MYSQL_CONNECTION_STRING: 'mysql://db.example.com/shop?charset=latin1&connectTimeout=1500&compress=true&host=elsewhere'
    });

    expect(options).toEqual(expect.objectContaining({ charset: 'latin1', connectTimeout: 1500, compress: true }));
    expect(options.host).toBe('db.example.com');
  });

  test.each([
    ['not a URL at all', 'tester:hunter2@db.example.com'],
    ['a port that is not one', 'mysql://tester:hunter2@db.example.com:port/shop'],
    ['another database', 'postgresql://tester:hunter2@db.example.com:5432/shop'],
    ['a broken escape', 'mysql://tester:hunter2%E0%A4%A@db.example.com/shop']
  ])('a connection string that is %s is refused without being quoted', async (_what, connectionString) => {
    const failure = await mysqlClient.query(ctx({ MYSQL_CONNECTION_STRING: connectionString }), 'SELECT 1')
      .catch(ex => ex);

    expect(failure.message).toBe(
      'MYSQL_CONNECTION_STRING is not a MySQL URL: expected mysql://user:password@host:3306/database'
    );
    expect(JSON.stringify([failure.message, failure.stack, { ...failure }])).not.toContain('hunter2');
    expect(connections).toHaveLength(0);
  });

  test('connecting gives up after five seconds unless told otherwise', async () => {
    expect((await optionsFor({})).connectTimeout).toBe(5000);
    expect((await optionsFor({ MYSQL_CONNECT_TIMEOUT: '800' })).connectTimeout).toBe(800);
  });

  test.each(['soon', '-1'])('a connect timeout of "%s" is refused', async (value) => {
    await expect(mysqlClient.query(ctx({ MYSQL_CONNECT_TIMEOUT: value }), 'SELECT 1')).rejects.toThrow(
      `MYSQL_CONNECT_TIMEOUT must be a number of milliseconds, not "${value}"`
    );
  });

  test('the character set is passed on', async () => {
    expect((await optionsFor({ MYSQL_CHARSET: 'latin1' })).charset).toBe('latin1');
  });
});

describe('mysqlClient - TLS', () => {
  test('is off unless asked for, whatever else is set', async () => {
    const options = await optionsFor({
      MYSQL_SSL_ENABLED: 'false',
      MYSQL_SSL_REJECT_UNAUTHORIZED: 'false',
      MYSQL_SSL_CA: '/path/to/ca.pem'
    });

    expect(options).not.toHaveProperty('ssl');
  });

  test('MYSQL_SSL_ENABLED turns it on, checking the certificate', async () => {
    expect((await optionsFor({ MYSQL_SSL_ENABLED: 'true' })).ssl).toEqual({});
  });

  test('a certificate nobody signed can be accepted', async () => {
    const options = await optionsFor({ MYSQL_SSL_ENABLED: 'true', MYSQL_SSL_REJECT_UNAUTHORIZED: 'false' });

    expect(options.ssl).toEqual({ rejectUnauthorized: false });
  });

  test('the TLS material is read from the files the environment names', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mysql-tls-'));
    ['ca', 'cert', 'key'].forEach(name => fs.writeFileSync(path.join(dir, `${name}.pem`), `the ${name}`));

    const options = await optionsFor({
      MYSQL_SSL_ENABLED: 'true',
      MYSQL_SSL_CA: path.join(dir, 'ca.pem'),
      MYSQL_SSL_CERT: path.join(dir, 'cert.pem'),
      MYSQL_SSL_KEY: path.join(dir, 'key.pem')
    });

    expect(String(options.ssl.ca)).toBe('the ca');
    expect(String(options.ssl.cert)).toBe('the cert');
    expect(String(options.ssl.key)).toBe('the key');

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('or taken as it is, when the environment holds the PEM itself', async () => {
    const inline = '-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----';
    const options = await optionsFor({ MYSQL_SSL_ENABLED: 'true', MYSQL_SSL_CA: inline });

    expect(options.ssl.ca).toBe(inline);
  });
});

describe('mysqlClient - the MySQL 8 login', () => {
  test.each([
    ['nothing', {}],
    ['localhost', { MYSQL_HOST: 'localhost' }],
    ['a loopback address', { MYSQL_HOST: '127.0.0.1' }],
    ['the IPv6 loopback', { MYSQL_HOST: '::1' }],
    ['a connection string to this machine', { MYSQL_CONNECTION_STRING: 'mysql://tester@LOCALHOST:3307/shop' }]
  ])('fetches the server key when the host is %s', async (_what, env) => {
    expect((await optionsFor(env as Record<string, string>)).allowPublicKeyRetrieval).toBe(true);
  });

  test.each([
    ['another machine', { MYSQL_HOST: 'db.example.com' }],
    ['an address on the network', { MYSQL_HOST: '10.0.0.7' }],
    ['a name that only starts like this machine', { MYSQL_HOST: 'localhost.example.com' }],
    ['a connection string to another machine', { MYSQL_CONNECTION_STRING: 'mysql://tester@db.example.com/shop' }]
  ])('leaves the driver to refuse when the host is %s', async (_what, env) => {
    expect(await optionsFor(env as Record<string, string>)).not.toHaveProperty('allowPublicKeyRetrieval');
  });

  test('the environment has the last word, either way', async () => {
    const trusted = await optionsFor({ MYSQL_HOST: 'db.example.com', MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'true' });
    const distrusted = await optionsFor({ MYSQL_HOST: 'localhost', MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: 'false' });

    expect(trusted.allowPublicKeyRetrieval).toBe(true);
    expect(distrusted.allowPublicKeyRetrieval).toBe(false);
  });

  test('an empty variable is one that was not set', async () => {
    const options = await optionsFor({ MYSQL_HOST: 'localhost', MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL: '' });

    expect(options.allowPublicKeyRetrieval).toBe(true);
  });

  test('a connection string that settles it is left alone', async () => {
    const options = await optionsFor({
      MYSQL_CONNECTION_STRING: 'mysql://tester@localhost/shop?allowPublicKeyRetrieval=false'
    });

    expect(options.allowPublicKeyRetrieval).toBe(false);
  });

  test('the refusal says which two variables get past it', async () => {
    server.connect = () => serverError('PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED', 'Set `allowPublicKeyRetrieval` to accept');

    const failure = await mysqlClient.query(ctx({ MYSQL_HOST: 'db.example.com' }), 'SELECT 1').catch(ex => ex);

    expect(failure.code).toBe('PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED');
    expect(failure.message).toContain('Could not connect to MySQL at db.example.com:3306: PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED');
    expect(failure.message).toContain('MYSQL_SSL_ENABLED=true');
    expect(failure.message).toContain('MYSQL_ALLOW_PUBLIC_KEY_RETRIEVAL=true');
    expect(failure.message).not.toContain('`allowPublicKeyRetrieval`');
  });
});

describe('mysqlClient - what a value comes back as', () => {
  const cast = async (env: Record<string, string> = {}) => (await optionsFor(env)).typeCast;
  const bit = (bytes: number[] | null) => ({ type: 'BIT', buffer: () => (bytes ? Buffer.from(bytes) : null) });
  const column = (type: string) => ({ type, buffer: () => { throw new Error('read twice'); } });

  test('dates are the stored text, and big numbers never lose a digit', async () => {
    expect(await optionsFor({})).toEqual(expect.objectContaining({
      dateStrings: true,
      timezone: 'Z',
      decimalNumbers: false,
      supportBigNumbers: true,
      bigNumberStrings: false,
      rowsAsArray: false,
      nestTables: false
    }));
  });

  test('Dates and numeric decimals are there for whoever asks', async () => {
    const options = await optionsFor({
      MYSQL_DATE_STRINGS: 'false',
      MYSQL_TIMEZONE: '+02:00',
      MYSQL_DECIMAL_NUMBERS: 'true'
    });

    expect(options).toEqual(expect.objectContaining({ dateStrings: false, timezone: '+02:00', decimalNumbers: true }));
  });

  test('a connection string cannot change the mapping, only the time zone', async () => {
    const options = await optionsFor({
      MYSQL_CONNECTION_STRING: 'mysql://localhost/shop?dateStrings=false&rowsAsArray=true&nestTables=true'
        + '&supportBigNumbers=false&bigNumberStrings=true&decimalNumbers=true&typeCast=false&timezone=local'
    });

    expect(options).toEqual(expect.objectContaining({
      dateStrings: true,
      timezone: 'local',
      decimalNumbers: false,
      supportBigNumbers: true,
      bigNumberStrings: false,
      rowsAsArray: false,
      nestTables: false
    }));
    expect(typeof options.typeCast).toBe('function');
  });

  test('BIT is a number', async () => {
    const typeCast = await cast();

    expect(typeCast(bit([0]), () => 'unused')).toBe(0);
    expect(typeCast(bit([1]), () => 'unused')).toBe(1);
    expect(typeCast(bit([0xa5]), () => 'unused')).toBe(165);
    expect(typeCast(bit([0x1f, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), () => 'unused')).toBe(Number.MAX_SAFE_INTEGER);
  });

  test('a BIT past 2^53 is its exact digits', async () => {
    const typeCast = await cast();

    expect(typeCast(bit([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), () => 'unused')).toBe('18446744073709551615');
  });

  test('a BIT that is NULL is null', async () => {
    expect((await cast())(bit(null), () => 'unused')).toBeNull();
  });

  test('binary columns are lowercase hexadecimal', async () => {
    const typeCast = await cast();

    expect(typeCast(column('BLOB'), () => Buffer.from('hello'))).toBe('68656c6c6f');
    expect(typeCast(column('STRING'), () => Buffer.from([0xde, 0xad, 0xbe, 0xef]))).toBe('deadbeef');
  });

  test('everything else is what the driver made of it', async () => {
    const typeCast = await cast();
    const document = { status: 'paid' };

    expect(typeCast(column('VAR_STRING'), () => 'text')).toBe('text');
    expect(typeCast(column('LONGLONG'), () => 42)).toBe(42);
    expect(typeCast(column('LONGLONG'), () => '9007199254740993')).toBe('9007199254740993');
    expect(typeCast(column('DATETIME'), () => '2026-03-01 10:00:00')).toBe('2026-03-01 10:00:00');
    expect(typeCast(column('JSON'), () => document)).toBe(document);
    expect(typeCast(column('BLOB'), () => null)).toBeNull();
  });
});

describe('mysqlClient.query', () => {
  test('a read returns its rows, and no id', async () => {
    const rows = [{ id: 1, email: 'ada@example.com' }, { id: 2, email: 'grace@example.com' }];
    server.answer = () => rows;

    const result = await mysqlClient.query(ctx(), 'SELECT id, email FROM users');

    expect(result).toEqual({ rows, rowCount: 2, affectedRows: 0, insertId: null });
  });

  test('a read that finds nothing is an empty result, not a missing one', async () => {
    expect(await mysqlClient.query(ctx(), 'SELECT 1 FROM users WHERE 1 = 0'))
      .toEqual({ rows: [], rowCount: 0, affectedRows: 0, insertId: null });
  });

  test('an INSERT returns the id it generated', async () => {
    server.answer = () => status({ affectedRows: 1, insertId: 41 });

    const result = await mysqlClient.query(ctx(), 'INSERT INTO users (email) VALUES (?)', ['ada@example.com']);

    expect(result).toEqual({ rows: [], rowCount: 1, affectedRows: 1, insertId: 41 });
  });

  test('an id past 2^53 arrives as the driver read it, digit for digit', async () => {
    server.answer = () => status({ affectedRows: 1, insertId: '9007199254740993' });

    expect((await mysqlClient.query(ctx(), 'INSERT INTO users () VALUES ()')).insertId).toBe('9007199254740993');
  });

  test.each([[0], ['0'], [undefined], [null]])('a write that generated no id says null, not %p', async (insertId) => {
    server.answer = () => status({ affectedRows: 3, insertId });

    const result = await mysqlClient.query(ctx(), 'UPDATE users SET active = 0');

    expect(result).toEqual({ rows: [], rowCount: 3, affectedRows: 3, insertId: null });
  });

  test('a row that happens to be an object of numbers is still a row', async () => {
    server.answer = () => [{ affectedRows: 1, insertId: 2 }];

    const result = await mysqlClient.query(ctx(), 'SELECT 1 AS affectedRows, 2 AS insertId');

    expect(result.rows).toEqual([{ affectedRows: 1, insertId: 2 }]);
    expect(result.insertId).toBeNull();
  });

  test('a procedure call gives its first result set, and what it wrote', async () => {
    server.answer = () => [[{ email: 'ada@example.com' }], [{ second: 2 }], status({ affectedRows: 4, insertId: 9 })];

    expect(await mysqlClient.query(ctx(), 'CALL recent_users()')).toEqual({
      rows: [{ email: 'ada@example.com' }],
      rowCount: 1,
      affectedRows: 4,
      insertId: 9
    });
  });

  test('a procedure call that returns no rows counts what it wrote', async () => {
    server.answer = () => [status({ affectedRows: 2 }), status({ affectedRows: 5 })];

    expect(await mysqlClient.query(ctx(), 'CALL archive_users()')).toEqual({
      rows: [],
      rowCount: 5,
      affectedRows: 5,
      insertId: null
    });
  });

  test('the values travel beside the statement, never inside it', async () => {
    await mysqlClient.query(ctx(), 'SELECT * FROM users WHERE email = ? AND id IN (?)', ['a\'b', [1, 2]]);

    expect(last().statements).toEqual([{
      sql: 'SELECT * FROM users WHERE email = ? AND id IN (?)',
      values: ['a\'b', [1, 2]]
    }]);
  });

  test('a statement with no values is sent with none', async () => {
    await mysqlClient.query(ctx(), 'SELECT 1');

    expect(last().statements).toEqual([{ sql: 'SELECT 1', values: undefined }]);
  });

  test('sends one statement at a time, whatever the connection string says', async () => {
    const options = await optionsFor({ MYSQL_CONNECTION_STRING: 'mysql://localhost/shop?multipleStatements=true' });

    expect(options.multipleStatements).toBe(false);
  });

  test('MYSQL_QUERY_TIMEOUT limits how long the statement may take', async () => {
    await mysqlClient.query(ctx({ MYSQL_QUERY_TIMEOUT: '1500' }), 'SELECT SLEEP(10)');

    expect(last().statements[0].timeout).toBe(1500);
  });

  test('a query timeout that is not a number fails the statement', async () => {
    await expect(mysqlClient.query(ctx({ MYSQL_QUERY_TIMEOUT: 'never' }), 'SELECT 1')).rejects.toThrow(
      'MYSQL_QUERY_TIMEOUT must be a number of milliseconds, not "never"'
    );
    expect(last().promised.end).toHaveBeenCalled();
  });

  test('opens a connection for the statement and closes it after', async () => {
    await mysqlClient.query(ctx(), 'SELECT 1');
    await mysqlClient.query(ctx(), 'SELECT 2');

    expect(connections).toHaveLength(2);
    connections.forEach(connection => {
      expect(connection.connect).toHaveBeenCalledTimes(1);
      expect(connection.statements).toHaveLength(1);
      expect(connection.promised.end).toHaveBeenCalledTimes(1);
      expect(connection.destroy).not.toHaveBeenCalled();
    });

    const [connected, queried, ended] = [last().connect, last().promised.query, last().promised.end]
      .map(mock => mock.mock.invocationCallOrder[0]);

    expect(connected).toBeLessThan(queried);
    expect(queried).toBeLessThan(ended);
  });
});

describe('mysqlClient.query - failures', () => {
  test('what the server refused reaches the step with its code in front', async () => {
    const refusal = serverError('ER_DUP_ENTRY', 'Duplicate entry \'ada@example.com\' for key \'users.email\'', {
      errno: 1062,
      sqlState: '23000',
      sqlMessage: 'Duplicate entry \'ada@example.com\' for key \'users.email\''
    });
    server.answer = () => refusal;

    const failure = await mysqlClient.query(ctx(), 'INSERT INTO users (email) VALUES (?)', ['ada@example.com'])
      .catch(ex => ex);

    expect(failure).toBe(refusal);
    expect(failure.message).toBe('ER_DUP_ENTRY: Duplicate entry \'ada@example.com\' for key \'users.email\'');
    expect(failure).toEqual(expect.objectContaining({ code: 'ER_DUP_ENTRY', errno: 1062, sqlState: '23000' }));
  });

  test('the statement on the error is the one that was written, without the values', async () => {
    // The driver puts the statement on its error with the values filled in,
    // and the runner prints a step's error whole
    server.answer = () => serverError('ER_DUP_ENTRY', 'Duplicate entry', {
      sql: 'INSERT INTO users (email, api_key) VALUES (\'ada@example.com\', \'k-secret-123\')'
    });

    const failure = await mysqlClient.query(
      ctx(), 'INSERT INTO users (email, api_key) VALUES (?, ?)', ['ada@example.com', 'k-secret-123']
    ).catch(ex => ex);

    expect(failure.sql).toBe('INSERT INTO users (email, api_key) VALUES (?, ?)');
    expect(JSON.stringify({ ...failure, message: failure.message })).not.toContain('k-secret-123');
  });

  test('an error that carried no statement is not given one', async () => {
    server.answer = () => serverError('ER_LOCK_DEADLOCK', 'Deadlock found');

    const failure = await mysqlClient.query(ctx(), 'UPDATE users SET name = ?', ['Ada']).catch(ex => ex);

    expect(failure).not.toHaveProperty('sql');
  });

  test('a message that already names its code is left as it is', async () => {
    server.connect = () => serverError('ECONNREFUSED', 'connect ECONNREFUSED 127.0.0.1:3306');

    await expect(mysqlClient.query(ctx(), 'SELECT 1')).rejects.toThrow(
      /^Could not connect to MySQL at localhost:3306: connect ECONNREFUSED 127\.0\.0\.1:3306$/
    );
  });

  test('an error with no code keeps its own words', async () => {
    server.answer = () => new Error('something else');

    await expect(mysqlClient.query(ctx(), 'SELECT 1')).rejects.toThrow(/^something else$/);
  });

  test('something thrown that is not an error is passed on untouched', async () => {
    server.answer = () => { throw 'a bare string'; };

    await expect(mysqlClient.query(ctx(), 'SELECT 1')).rejects.toBe('a bare string');
  });

  test('a server that cannot be reached says where it was looked for, and never with what', async () => {
    server.connect = () => serverError('ER_ACCESS_DENIED_ERROR', 'Access denied for user \'tester\'@\'10.0.0.9\' (using password: YES)');

    const failure = await mysqlClient.query(
      ctx({ MYSQL_HOST: 'db.example.com', MYSQL_PORT: '3307', MYSQL_USER: 'tester', MYSQL_PASSWORD: 'hunter2' }),
      'SELECT 1'
    ).catch(ex => ex);

    expect(failure.message).toBe(
      'Could not connect to MySQL at db.example.com:3307: ER_ACCESS_DENIED_ERROR: '
      + 'Access denied for user \'tester\'@\'10.0.0.9\' (using password: YES)'
    );
    expect(failure.code).toBe('ER_ACCESS_DENIED_ERROR');
    expect(JSON.stringify([failure.message, failure.stack, { ...failure }])).not.toContain('hunter2');
  });

  test('a connection that never opened is hung up on, and sent nothing', async () => {
    server.connect = () => serverError('ETIMEDOUT', 'connect ETIMEDOUT');

    await mysqlClient.query(ctx(), 'SELECT 1').catch(() => {});

    expect(last().statements).toHaveLength(0);
    expect(last().destroy).toHaveBeenCalled();
    expect(last().stream.destroy).toHaveBeenCalled();
    expect(last().promised.end).not.toHaveBeenCalled();
    expect(mysqlClient.closeAll()).toBe(0);
  });

  test('the connection is closed when the statement fails', async () => {
    server.answer = () => serverError('ER_NO_SUCH_TABLE', 'Table \'shop.nowhere\' doesn\'t exist');

    await mysqlClient.query(ctx(), 'SELECT * FROM nowhere').catch(() => {});

    expect(last().promised.end).toHaveBeenCalledTimes(1);
    expect(last().destroy).not.toHaveBeenCalled();
  });

  test('after a timeout the server is not waited for: the connection is hung up on', async () => {
    server.answer = () => serverError('PROTOCOL_SEQUENCE_TIMEOUT', 'Query inactivity timeout');

    await expect(mysqlClient.query(ctx({ MYSQL_QUERY_TIMEOUT: '50' }), 'SELECT SLEEP(10)'))
      .rejects.toThrow('PROTOCOL_SEQUENCE_TIMEOUT: Query inactivity timeout');

    expect(last().promised.end).not.toHaveBeenCalled();
    expect(last().destroy).toHaveBeenCalled();
    expect(last().stream.destroy).toHaveBeenCalled();
  });

  test('nor is a connection the server dropped said goodbye to', async () => {
    server.answer = () => serverError('PROTOCOL_CONNECTION_LOST', 'Connection lost: The server closed the connection.', { fatal: true });

    await mysqlClient.query(ctx(), 'SELECT 1').catch(() => {});

    expect(last().promised.end).not.toHaveBeenCalled();
    expect(last().destroy).toHaveBeenCalled();
  });

  test('a goodbye that fails is a hang-up, not a failed statement', async () => {
    server.end = () => { throw new Error('socket hang up'); };

    await expect(mysqlClient.query(ctx(), 'SELECT 1')).resolves.toEqual(expect.objectContaining({ rowCount: 0 }));
    expect(last().destroy).toHaveBeenCalled();
  });

  test('a hang-up that fails is not anybody\'s problem', async () => {
    server.connect = () => serverError('ETIMEDOUT', 'connect ETIMEDOUT');
    (mysql.createConnection as jest.Mock).mockImplementationOnce((options) => {
      const connection: any = {
        options,
        on: jest.fn(),
        connect: jest.fn(callback => callback(server.connect!())),
        destroy: jest.fn(() => { throw new Error('already gone'); })
      };
      return connection;
    });

    await expect(mysqlClient.query(ctx(), 'SELECT 1')).rejects.toThrow('connect ETIMEDOUT');
  });
});

describe('mysqlClient.connection', () => {
  test('several statements share one connection, closed when the work is over', async () => {
    server.answer = (query) => (query.sql.startsWith('DELETE') ? status({ affectedRows: 2 }) : status());

    const deleted = await mysqlClient.connection(ctx(), async (db) => {
      await db.query('SET FOREIGN_KEY_CHECKS = 0');
      const orders = await db.query('DELETE FROM orders');
      const customers = await db.query('DELETE FROM customers WHERE id > ?', [10]);
      return orders.affectedRows + customers.affectedRows;
    });

    expect(deleted).toBe(4);
    expect(connections).toHaveLength(1);
    expect(sql()).toEqual(['SET FOREIGN_KEY_CHECKS = 0', 'DELETE FROM orders', 'DELETE FROM customers WHERE id > ?']);
    expect(last().statements[2].values).toEqual([10]);
    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });

  test('work that is not async is work all the same', async () => {
    expect(await mysqlClient.connection(ctx(), () => 'done')).toBe('done');
    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });

  test('the connection is closed when the work throws, and what it threw is thrown on', async () => {
    const reason = new Error('the fixture changed its mind');

    await expect(mysqlClient.connection(ctx(), async (db) => {
      await db.query('SELECT 1');
      throw reason;
    })).rejects.toBe(reason);

    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });

  test('a statement that fails does not end the connection: the work decides', async () => {
    server.answer = (query) => (query.sql.includes('nowhere') ? serverError('ER_NO_SUCH_TABLE', 'no such table') : [{ ok: 1 }]);

    const result = await mysqlClient.connection(ctx(), async (db) => {
      await db.query('SELECT * FROM nowhere').catch(() => {});
      return db.query('SELECT 1 AS ok');
    });

    expect(result.rows).toEqual([{ ok: 1 }]);
    expect(connections).toHaveLength(1);
  });

  test('a connection that drops while nothing runs does not take the process with it', async () => {
    await mysqlClient.connection(ctx(), async () => {
      last().emit('error', serverError('PROTOCOL_CONNECTION_LOST', 'Connection lost'));
    });

    // Past saying goodbye to: it is hung up on instead
    expect(last().promised.end).not.toHaveBeenCalled();
    expect(last().destroy).toHaveBeenCalled();
  });
});

describe('mysqlClient.transaction', () => {
  test('commits when the work returns, and returns what it returned', async () => {
    server.answer = (query) => (query.sql.startsWith('INSERT') ? status({ affectedRows: 1, insertId: 7 }) : status());

    const orderId = await mysqlClient.transaction(ctx(), async (db) => {
      const order = await db.query('INSERT INTO orders (customer_id) VALUES (?)', [3]);
      await db.query('INSERT INTO order_lines (order_id, sku) VALUES (?, ?)', [order.insertId, 'A-1']);
      return order.insertId;
    });

    expect(orderId).toBe(7);
    expect(connections).toHaveLength(1);
    expect(sql()).toEqual([
      'START TRANSACTION',
      'INSERT INTO orders (customer_id) VALUES (?)',
      'INSERT INTO order_lines (order_id, sku) VALUES (?, ?)',
      'COMMIT'
    ]);
    expect(last().statements[2].values).toEqual([7, 'A-1']);
    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });

  test('rolls back when the work throws, and throws what it threw', async () => {
    const reason = new Error('the fixture changed its mind');

    await expect(mysqlClient.transaction(ctx(), async (db) => {
      await db.query('INSERT INTO users (email) VALUES (?)', ['ada@example.com']);
      throw reason;
    })).rejects.toBe(reason);

    expect(sql()).toEqual(['START TRANSACTION', 'INSERT INTO users (email) VALUES (?)', 'ROLLBACK']);
    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });

  test('rolls back when a statement of it is refused', async () => {
    server.answer = (query) => (query.sql.startsWith('INSERT') ? serverError('ER_DUP_ENTRY', 'Duplicate entry') : status());

    await expect(mysqlClient.transaction(ctx(), db => db.query('INSERT INTO users (email) VALUES (?)', ['ada@example.com'])))
      .rejects.toThrow('ER_DUP_ENTRY: Duplicate entry');

    expect(sql()).toEqual(['START TRANSACTION', 'INSERT INTO users (email) VALUES (?)', 'ROLLBACK']);
  });

  test('a rollback that cannot be sent does not hide why it was needed', async () => {
    server.answer = (query) => (query.sql === 'ROLLBACK' ? serverError('PROTOCOL_CONNECTION_LOST', 'gone', { fatal: true }) : status());

    await expect(mysqlClient.transaction(ctx(), async () => { throw new Error('the real reason'); }))
      .rejects.toThrow('the real reason');
  });

  test('a commit the server refuses fails the transaction', async () => {
    server.answer = (query) => (query.sql === 'COMMIT' ? serverError('ER_LOCK_DEADLOCK', 'Deadlock found') : status());

    await expect(mysqlClient.transaction(ctx(), async () => 'never returned'))
      .rejects.toThrow('ER_LOCK_DEADLOCK: Deadlock found');

    expect(sql()).toEqual(['START TRANSACTION', 'COMMIT', 'ROLLBACK']);
  });

  test('a transaction inside a transaction is refused rather than quietly committed', async () => {
    await expect(mysqlClient.transaction(ctx(), db => db.transaction(async () => 'inner')))
      .rejects.toThrow('MySQL does not nest them: use SAVEPOINT');

    expect(sql()).toEqual(['START TRANSACTION', 'ROLLBACK']);
  });

  test('one connection can hold several transactions, one after the other', async () => {
    await mysqlClient.connection(ctx(), async (db) => {
      await db.query('SET FOREIGN_KEY_CHECKS = 0');
      await db.transaction(inner => inner.query('DELETE FROM orders'));
      await db.transaction(inner => inner.query('DELETE FROM customers'));
    });

    expect(sql()).toEqual([
      'SET FOREIGN_KEY_CHECKS = 0',
      'START TRANSACTION', 'DELETE FROM orders', 'COMMIT',
      'START TRANSACTION', 'DELETE FROM customers', 'COMMIT'
    ]);
  });
});

describe('mysqlClient.file', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mysql-file-'));
    fs.writeFileSync(path.join(dir, 'seed.sql'), 'DELETE FROM users;\nINSERT INTO users (email) VALUES (\'a;b@example.com\');\n');
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('sends the file whole, from the application folder, with several statements allowed', async () => {
    server.answer = () => [status({ affectedRows: 3 }), status({ affectedRows: 1, insertId: 12 })];

    const results = await mysqlClient.file(ctx({}, { path: dir }), 'seed.sql');

    expect(last().options.multipleStatements).toBe(true);
    expect(last().statements).toEqual([{ sql: fs.readFileSync(path.join(dir, 'seed.sql'), 'utf8'), values: undefined }]);
    expect(results).toEqual([
      { rows: [], rowCount: 3, affectedRows: 3, insertId: null },
      { rows: [], rowCount: 1, affectedRows: 1, insertId: 12 }
    ]);
    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });

  test('a read in the middle of a file is a result like the others', async () => {
    server.answer = () => [status({ affectedRows: 1 }), [{ n: 2 }], status()];

    const results = await mysqlClient.file(ctx({}, { path: dir }), 'seed.sql');

    expect(results.map(result => result.rows)).toEqual([[], [{ n: 2 }], []]);
  });

  test('a file of one statement is still a list', async () => {
    server.answer = () => [{ email: 'ada@example.com' }];

    expect(await mysqlClient.file(ctx({}, { path: dir }), 'seed.sql'))
      .toEqual([{ rows: [{ email: 'ada@example.com' }], rowCount: 1, affectedRows: 0, insertId: null }]);

    server.answer = () => status({ affectedRows: 5 });

    expect(await mysqlClient.file(ctx({}, { path: dir }), 'seed.sql'))
      .toEqual([{ rows: [], rowCount: 5, affectedRows: 5, insertId: null }]);
  });

  test('an absolute path is taken as it is', async () => {
    await mysqlClient.file(ctx({}, { path: '/somewhere/else' }), path.join(dir, 'seed.sql'));

    expect(last().statements).toHaveLength(1);
  });

  test('with no application folder, the path is read from where the run started', async () => {
    const relative = path.relative(process.cwd(), path.join(dir, 'seed.sql'));

    await mysqlClient.file(ctx(), relative);

    expect(last().statements).toHaveLength(1);
  });

  test('a file that is not there fails before anything is connected', async () => {
    await expect(mysqlClient.file(ctx({}, { path: dir }), 'nope.sql')).rejects.toThrow('ENOENT');

    expect(connections).toHaveLength(0);
  });

  test('a statement the server refuses fails the file, and the connection is closed', async () => {
    server.answer = () => serverError('ER_NO_SUCH_TABLE', 'Table \'shop.users\' doesn\'t exist');

    await expect(mysqlClient.file(ctx({}, { path: dir }), 'seed.sql'))
      .rejects.toThrow('ER_NO_SUCH_TABLE: Table \'shop.users\' doesn\'t exist');

    expect(last().promised.end).toHaveBeenCalledTimes(1);
  });
});

describe('mysqlClient - the run log', () => {
  const reporting = () => {
    const statement = jest.fn();
    return { statement, context: ctx({}, { reporter: { statement } }) };
  };

  test('a statement is reported with its text, what it did and how long it took', async () => {
    const { statement, context } = reporting();
    server.answer = () => [{ id: 1 }, { id: 2 }];

    await mysqlClient.query(context, 'SELECT id FROM users WHERE email = ?', ['ada@example.com']);

    expect(statement).toHaveBeenCalledTimes(1);
    expect(statement).toHaveBeenCalledWith({
      client: 'mysql',
      sql: 'SELECT id FROM users WHERE email = ?',
      rowCount: 2,
      timing: expect.any(Number)
    });
  });

  test('its values are not', async () => {
    const { statement, context } = reporting();

    await mysqlClient.query(context, 'INSERT INTO users (token) VALUES (?)', ['a-very-secret-token']);

    expect(JSON.stringify(statement.mock.calls)).not.toContain('a-very-secret-token');
  });

  test('a refused statement is reported with the server code', async () => {
    const { statement, context } = reporting();
    server.answer = () => serverError('ER_DUP_ENTRY', 'Duplicate entry');

    await mysqlClient.query(context, 'INSERT INTO users (email) VALUES (?)', ['ada@example.com']).catch(() => {});

    expect(statement).toHaveBeenCalledWith(expect.objectContaining({ error: 'ER_DUP_ENTRY' }));
  });

  test.each([
    ['its message when it has no code', new Error('something else'), 'something else'],
    ['"failed" when it has neither', Object.assign(new Error(''), {}), 'failed']
  ])('a failure is reported with %s', async (_what, failure, reported) => {
    const { statement, context } = reporting();
    server.answer = () => failure;

    await mysqlClient.query(context, 'SELECT 1').catch(() => {});

    expect(statement).toHaveBeenCalledWith(expect.objectContaining({ error: reported }));
  });

  test('a transaction shows where it starts and how it ends', async () => {
    const { statement, context } = reporting();

    await mysqlClient.transaction(context, async () => { throw new Error('no'); }).catch(() => {});

    expect(statement.mock.calls.map(([entry]) => entry.sql)).toEqual(['START TRANSACTION', 'ROLLBACK']);
  });

  test('a file is reported by name, with how many statements it ran', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mysql-file-'));
    fs.writeFileSync(path.join(dir, 'seed.sql'), 'DELETE FROM users; DELETE FROM orders;');
    const { statement, context } = reporting();
    server.answer = () => [status(), status()];

    await mysqlClient.file({ ...context, path: dir }, 'seed.sql');

    expect(statement).toHaveBeenCalledWith({
      client: 'mysql',
      sql: 'file seed.sql',
      statements: 2,
      timing: expect.any(Number)
    });

    fs.rmSync(dir, { recursive: true, force: true });
  });

  test('a reporter that knows nothing of statements is left alone', async () => {
    await expect(mysqlClient.query(ctx({}, { reporter: {} }), 'SELECT 1')).resolves.toBeDefined();
    await expect(mysqlClient.query(undefined, 'SELECT 1')).resolves.toBeDefined();
  });
});

describe('mysqlClient.closeAll', () => {
  /** A statement the server never answers, on a connection of its own. */
  const neverAnswered = () => {
    server.answer = () => new Promise(() => {});
    void mysqlClient.query(ctx(), 'SELECT SLEEP(3600)');
    return new Promise(resolve => setImmediate(resolve));
  };

  test('hangs up on what a flow left running, so the process can leave', async () => {
    await neverAnswered();
    await neverAnswered();

    expect(mysqlClient.closeAll()).toBe(2);

    connections.forEach(connection => {
      expect(connection.destroy).toHaveBeenCalledTimes(1);
      // The driver only half-closes: the socket itself has to go
      expect(connection.stream.destroy).toHaveBeenCalledTimes(1);
      expect(connection.promised.end).not.toHaveBeenCalled();
    });
  });

  test('has nothing to do a second time', async () => {
    await neverAnswered();

    expect(mysqlClient.closeAll()).toBe(1);
    expect(mysqlClient.closeAll()).toBe(0);
  });

  test('a connection whose socket has closed is no longer its business', async () => {
    await mysqlClient.query(ctx(), 'SELECT 1');

    // Said goodbye to, but the server has not hung up yet
    last().stream.close();

    expect(mysqlClient.closeAll()).toBe(0);
    expect(last().destroy).not.toHaveBeenCalled();
  });

  test('a connection the server has yet to let go of is hung up on', async () => {
    await mysqlClient.query(ctx(), 'SELECT 1');

    expect(mysqlClient.closeAll()).toBe(1);
    expect(last().destroy).toHaveBeenCalledTimes(1);
  });
});
