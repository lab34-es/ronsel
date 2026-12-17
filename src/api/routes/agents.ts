import express from 'express';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { contextRoot } from '../../helpers/paths';
import { autonomyFlags, executable, listModels, validEffort, validModel, listSessions, readSession, runTurn, saveSession, sessionDirectory, type Session } from '../../helpers/agents';

const router = express.Router();
const busy = new Set<string>();
const root = async () => fs.realpath(await contextRoot());
const providers = ['claude', 'codex'] as const;

router.get('/', async (_req, res) => {
  const installed: string[] = [];
  for (const provider of providers) {
    if (await executable(provider)) { installed.push(provider); }
  }
  res.json({ installed, sessions: await listSessions(sessionDirectory(await root())) });
});

router.get('/files', async (req, res) => {
  const base = await root();
  const query = String(req.query.q || '').toLowerCase();
  const folders = [''];
  const matches: string[] = [];
  for (const folder of folders) {
    if (res.destroyed) { return; }
    const entries = await fs.readdir(path.join(base, folder), { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (['.git', 'node_modules', '.DS_Store'].includes(entry.name)) { continue; }
      const relative = folder + entry.name;
      if (entry.isDirectory()) { folders.push(relative + '/'); }
      if (entry.isFile() && relative.toLowerCase().includes(query)) {
        matches.push(relative);
        if (matches.length === 30) { return res.json(matches); }
      }
    }
  }
  res.json(matches);
});

router.get('/models/:provider', async (req, res) => {
  const { provider } = req.params;
  if (provider !== 'claude' && provider !== 'codex') { return res.sendStatus(400); }
  try {
    res.json(await listModels(await root(), provider));
  } catch {
    res.status(502).json({ error: 'Could not load models from the CLI.' });
  }
});

router.get('/:id', async (req, res) => {
  const session = await readSession(sessionDirectory(await root()), req.params.id);
  if (!session) { return res.status(404).json({ error: 'Session not found.' }); }
  const { id, provider, model, effort, messages } = session;
  res.json({ id, provider, model, effort, messages });
});

router.post('/', async (req, res) => {
  if (!req.is('application/json')) { return res.sendStatus(415); }
  const { message, id, provider } = req.body;
  if (typeof message !== 'string' || !message.trim() || message.length > 32000) {
    return res.status(400).json({ error: 'Expected a message of up to 32,000 characters.' });
  }
  const cwd = await root();
  const dir = sessionDirectory(cwd);
  let session: Session;
  if (id !== undefined) {
    const existing = typeof id === 'string' && await readSession(dir, id);
    if (!existing) { return res.status(404).json({ error: 'Session not found.' }); }
    session = existing;
  } else {
    if (!providers.includes(provider)) { return res.sendStatus(400); }
    session = { id: randomUUID(), provider, updated: Date.now(), messages: [] };
  }

  const { model, effort } = req.body;
  if (model !== undefined) {
    if (model !== '' && !validModel(model)) { return res.status(400).json({ error: 'Invalid model ID.' }); }
    if (model !== session.model) { session.effort = undefined; }
    session.model = model || undefined;
  }
  if (effort !== undefined) {
    if (effort !== '' && !validEffort(session.provider, effort)) {
      return res.status(400).json({ error: 'Invalid thinking effort.' });
    }
    session.effort = effort || undefined;
  }

  const { autonomy = 'default' } = req.body;
  const flags = autonomyFlags(session.provider, autonomy);
  if (!flags) { return res.status(400).json({ error: 'Invalid autonomy level for this agent.' }); }

  if (busy.has(session.id)) { return res.status(409).json({ error: 'Agent is already working.' }); }
  busy.add(session.id);
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    await runTurn(cwd, session, message.trim(), controller.signal, flags);
    await saveSession(dir, session);
    res.json({ id: session.id, provider: session.provider, model: session.model, effort: session.effort,
      messages: session.messages });
  } catch (error) {
    res.status(502).json({ error: error.message });
  } finally {
    busy.delete(session.id);
  }
});

export default router;
