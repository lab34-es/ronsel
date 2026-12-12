import { once } from 'node:events';
import http from 'node:http';
import { io } from '../../src/helpers/io';

describe('Socket.IO origin checks', () => {
  const trusted = 'http://localhost:3457';
  const unrelated = 'https://unrelated.example';
  const server = http.createServer();
  const sockets = io(server, [trusted]);
  let endpoint: string;

  beforeAll(async () => {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') { throw new Error('Expected TCP address'); }
    endpoint = `http://127.0.0.1:${address.port}/socket.io/?EIO=4&transport=`;
  });

  afterAll(async () => {
    await sockets.close();
  });

  const upgrade = (origin: string, sid = '') => new Promise<number | undefined>((resolve, reject) => {
    const request = http.get(`${endpoint}websocket${sid ? `&sid=${sid}` : ''}`, {
      headers: {
        Origin: origin,
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ=='
      }
    });
    request.on('error', reject);
    request.on('response', response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('upgrade', (response, socket) => {
      socket.destroy();
      resolve(response.statusCode);
    });
  });

  test('accepts a configured WebSocket origin', async () => {
    await expect(upgrade(trusted)).resolves.toBe(101);
  });

  test.each([unrelated, 'null', 'http://localhost:3458'])('rejects WebSocket origin %s', async origin => {
    await expect(upgrade(origin)).resolves.toBe(400);
  });

  test('rejects cross-origin polling', async () => {
    const response = await fetch(endpoint + 'polling', { headers: { Origin: unrelated } });
    expect(response.status).toBe(400);
  });

  test('allows same-origin polling without Origin and checks the subsequent upgrade', async () => {
    const response = await fetch(endpoint + 'polling');
    expect(response.status).toBe(200);
    const { sid } = JSON.parse((await response.text()).slice(1));
    expect(sid).toBeTruthy();
    await expect(upgrade(unrelated, sid)).resolves.toBe(400);
    await expect(upgrade(trusted, sid)).resolves.toBe(101);
  });
});
