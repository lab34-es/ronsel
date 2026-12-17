jest.mock('yargs-parser', () => () => ({}));

import express from 'express';
import request from 'supertest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { agentAuthoringGuide, authoringGuide } from '../../src/helpers/authoringGuide';
import { autonomyFlags, sessionDirectory } from '../../src/helpers/agents';
import agents from '../../src/api/routes/agents';
import { useContext } from '../../src/helpers/paths';

const app = express().use(express.json()).use('/agents', agents);
const originalPath = process.env.PATH;
const nativeId = '12345678-1234-1234-1234-123456789abc';
let home: string;
let root: string;

beforeEach(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'ronsel-agents-')));
  root = path.join(home, 'project');
  await fs.mkdir(root);
  useContext(root);
  jest.spyOn(os, 'homedir').mockReturnValue(home);
  process.env.PATH = home;
});

afterEach(async () => {
  jest.restoreAllMocks();
  process.env.PATH = originalPath;
  await fs.rm(home, { recursive: true, force: true });
});

test('only suggests matching context files and skips links and git internals', async () => {
  await fs.mkdir(path.join(root, '.git'));
  await fs.writeFile(path.join(root, '.git', 'test'), '');
  await fs.symlink(home, path.join(root, 'test'));
  await fs.mkdir(path.join(root, 'flows'));
  await fs.writeFile(path.join(root, 'flows', 'Test case.md'), '');
  await request(app).get('/agents/files?q=test').expect(200, ['flows/Test case.md']);
});

test('rejects unknown agents and foreign native IDs', async () => {
  await request(app).get('/agents').expect(200, { installed: [], sessions: [] });
  await request(app).get('/agents/models/other').expect(400);
  await request(app).post('/agents').send({ provider: 'codex', message: 'hi', model: '--help' }).expect(400);
  await request(app).post('/agents').send({ provider: 'claude', message: 'hi', effort: 'ultra' }).expect(400);
  await request(app).post('/agents').send({ provider: 'other', message: 'hi' }).expect(400);
  await request(app).post('/agents').send({ id: nativeId, message: 'hi' }).expect(404);
  await request(app).post('/agents').send({ provider: 'codex', message: 'hi' }).expect(502);
});

test('maps each autonomy level to provider-specific permissions', async () => {
  expect(autonomyFlags('claude', 'default')).toEqual([]);
  expect(autonomyFlags('claude', 'plan')).toEqual(['--permission-mode', 'plan']);
  expect(autonomyFlags('claude', 'acceptEdits')).toEqual(['--permission-mode', 'acceptEdits']);
  expect(autonomyFlags('claude', 'auto')).toEqual(['--permission-mode', 'auto']);
  expect(autonomyFlags('codex', 'default')).toEqual(['--sandbox', 'workspace-write']);
  expect(autonomyFlags('codex', 'auto')).toEqual(['--approve-for-me']);
  for (const autonomy of ['edit', 'plan', 'danger-full-access', null]) {
    await request(app).post('/agents').send({ provider: 'codex', message: 'hi', autonomy }).expect(400);
  }
});

const cliTest = process.platform === 'win32' ? test.skip : test;
cliTest.each(['claude', 'codex'])('starts and resumes %s in the selected context', async provider => {
  await fs.writeFile(path.join(home, provider), `#!${process.execPath}
const args = process.argv.slice(2);
const message = require('fs').readFileSync(0, 'utf8');
const id = '${nativeId}';
const text = JSON.stringify({ cwd: process.cwd(), args, message });
if (args.includes('debug')) {
  console.log(JSON.stringify({ models: [
    { slug: 'test-model', display_name: 'Model', visibility: 'list', supported_reasoning_levels: [{ effort: 'high' }] },
    { slug: 'hidden', visibility: 'hide' }
  ] }));
} else if (args.includes('--input-format') && JSON.parse(message).request.subtype === 'initialize') {
  const models = [
    { value: 'default', supportedEffortLevels: ['high'] },
    { value: 'test-model', displayName: 'Model', supportedEffortLevels: ['high'] }
  ];
  console.log(JSON.stringify({ type: 'control_response', response: { response: { models } } }));
} else if (args.includes('-p')) {
  console.log(JSON.stringify({ session_id: id, result: text }));
} else {
  console.log(JSON.stringify({ type: 'thread.started', thread_id: id }));
  console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text } }));
}
`, { mode: 0o700 });
  await request(app).get('/agents/models/' + provider).expect(200, [
    { id: '', label: 'Default model', efforts: ['high'] },
    { id: 'test-model', label: 'Model', efforts: ['high'] }
  ]);
  const message = 'Read @"flows/Test case.md"';
  const first = await request(app).post('/agents')
    .send({ provider, message, model: 'test-model', effort: 'high' }).expect(200);
  expect(first.body.effort).toBe('high');
  const flag = provider === 'claude' ? ['--effort', 'high'] : ['-c', 'model_reasoning_effort=high'];
  expect(JSON.parse(first.body.messages[1].text).args).toEqual(expect.arrayContaining(flag));
  const { id, messages } = first.body;
  expect(first.body.model).toBe('test-model');
  expect(JSON.parse(messages[1].text).args).toEqual(expect.arrayContaining(['--model', 'test-model']));
  expect(id).not.toEqual(nativeId);
  expect(authoringGuide()).toContain('npx ronsel --validate');
  expect(agentAuthoringGuide()).not.toContain('npx ronsel');
  expect(agentAuthoringGuide()).toContain(process.execPath);
  expect(agentAuthoringGuide()).toContain(path.resolve(__dirname, '../../src/cli.ts'));
  expect(messages[0]).toEqual({ role: 'user', text: message });
  expect(JSON.parse(messages[1].text)).toMatchObject({
    cwd: root, message: `${agentAuthoringGuide()}\n---\n\nUser request:\n${message}`
  });
  expect(JSON.parse(messages[1].text).args).not.toContain(nativeId);
  expect(JSON.parse(messages[1].text).args).not.toContain('--allowedTools');
  const autonomy = provider === 'claude' ? 'edit' : 'read-only';
  const second = await request(app).post('/agents')
    .send({ id, message: 'continue', autonomy, model: 'changed-model', effort: 'low' }).expect(200);
  expect(JSON.parse(second.body.messages[3].text).message).toBe('continue');
  expect(second.body.effort).toBe('low');
  expect(JSON.parse(second.body.messages[3].text).args).toEqual(expect.arrayContaining([
    provider === 'claude' ? '--resume' : 'resume', nativeId
  ]));
  const args = JSON.parse(second.body.messages[3].text).args;
  expect(args).toEqual(expect.arrayContaining(['--model', 'changed-model']));
  expect(second.body.model).toBe('changed-model');
  expect(args).toContain(provider === 'claude' ? 'low' : 'model_reasoning_effort=low');
  if (provider === 'claude') {
    expect(args).toEqual(expect.arrayContaining(['--allowedTools', 'Edit(./**)']));
  } else {
    expect(args).not.toContain('--allowedTools');
    expect(args).toEqual(expect.arrayContaining(['--sandbox', 'read-only']));
  }
  await request(app).get('/agents/' + id).expect(200, second.body);
  // Resume a pre-guide session or one that received a previous revision.
  const file = path.join(sessionDirectory(root), id + '.json');
  const stored = JSON.parse(await fs.readFile(file, 'utf8'));
  expect(stored.instructionsVersion).toMatch(/^[a-f0-9]{64}$/);
  stored.instructionsVersion = provider === 'claude' ? undefined : 'outdated';
  await fs.writeFile(file, JSON.stringify(stored));
  const reset = await request(app).post('/agents').send({ id, message: 'reset', model: '', effort: '' }).expect(200);
  expect(JSON.parse(reset.body.messages[5].text).args).not.toContain('--model');
  expect(JSON.parse(reset.body.messages[5].text).message).toContain(agentAuthoringGuide());
  expect(reset.body.model).toBeUndefined();
  expect(reset.body.autonomy).toBeUndefined();
  expect(JSON.parse(reset.body.messages[5].text).args).not.toContain(provider === 'claude' ? '--allowedTools' : 'read-only');
  expect(reset.body.effort).toBeUndefined();
  expect(JSON.parse(reset.body.messages[5].text).args).not.toContain(flag[0]);
  const index = await request(app).get('/agents').expect(200);
  expect(index.body.installed).toEqual([provider]);
  expect(index.body.sessions).toEqual([expect.objectContaining({ id, title: message, provider })]);
  expect(await fs.readdir(root)).toEqual([]);
  useContext(home);
  await request(app).get('/agents/' + id).expect(404);
  await request(app).get('/agents').expect(200, { installed: [provider], sessions: [] });
});
