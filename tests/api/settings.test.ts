// yargs-parser v22 is ESM-only; Node's require(esm) handles it at runtime,
// but jest's module system does not — mock it out.
jest.mock('yargs-parser', () => () => ({}));

// The settings live in the user's context folder: keep them in memory instead
jest.mock('../../src/helpers/config', () => {
  let stored = {};
  return {
    load: jest.fn(async () => stored),
    save: jest.fn(async (name, data) => { stored = data; return data; }),
    __set: (value) => { stored = value; },
    __get: () => stored
  };
});

// No settings route is allowed to reach the network on its own
jest.mock('axios', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn()
}));

import express from 'express';
import request from 'supertest';

import axios from 'axios';
import * as configHelper from '../../src/helpers/config';
import settings from '../../src/api/routes/settings';

const app = express();
app.use(express.json());
app.use('/api/settings', settings);

beforeEach(() => {
  (configHelper as any).__set({});
  (axios.get as jest.Mock).mockReset();
  (axios.post as jest.Mock).mockReset();
  (axios.put as jest.Mock).mockReset();
});

describe('GET /api/settings/ai', () => {
  test('never sends the API keys to the client', async () => {
    (configHelper as any).__set({
      provider: 'gemini',
      providers: { gemini: { model: 'gemini-2.5-flash', apiKey: 'super-secret' } }
    });

    const response = await request(app).get('/api/settings/ai').expect(200);

    expect(JSON.stringify(response.body)).not.toContain('super-secret');
    expect(response.body.providers.gemini.hasApiKey).toBe(true);
  });
});
