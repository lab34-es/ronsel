import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { constants, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentAuthoringGuide } from './authoringGuide';

export type Provider = 'claude' | 'codex';
export interface Session {
  id: string;
  provider: Provider;
  remoteId?: string;
  instructionsVersion?: string;
  model?: string;
  effort?: string;
  updated: number;
  messages: { role: 'user' | 'assistant'; text: string }[];
}

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

// Resolve before changing cwd. Never select an executable from a relative PATH entry.
export async function executable(provider: Provider) {
  const names = process.platform === 'win32' ? [provider + '.exe'] : [provider];
  const dirs = [...(process.env.PATH || '').split(path.delimiter), path.join(os.homedir(), '.local', 'bin')];
  for (const dir of dirs.filter(path.isAbsolute)) {
    for (const name of names) {
      const file = path.join(dir, name);
      try {
        await fs.access(file, constants.X_OK);
        if ((await fs.stat(file)).isFile()) { return file; }
      } catch { /* Try the next installation. */ }
    }
  }
}

export const sessionDirectory = (root: string) => path.join(os.homedir(), '.ronsel', 'agents',
  createHash('sha256').update(root).digest('hex'));

export async function readSession(dir: string, id: string): Promise<Session | undefined> {
  if (!uuid.test(id)) { return; }
  try {
    const session = JSON.parse(await fs.readFile(path.join(dir, id + '.json'), 'utf8'));
    if (session.id === id && ['claude', 'codex'].includes(session.provider)
      && (!session.remoteId || uuid.test(session.remoteId))) { return session; }
  } catch (error) {
    if (error.code !== 'ENOENT') { throw error; }
  }
}

export async function listSessions(dir: string) {
  const names = await fs.readdir(dir).catch(error => {
    if (error.code !== 'ENOENT') { throw error; }
    return [];
  });
  const result: (Pick<Session, 'id' | 'provider' | 'updated'> & { title?: string })[] = [];
  for (const name of names) {
    if (!name.endsWith('.json')) { continue; }
    const session = await readSession(dir, name.slice(0, -5));
    if (session) {
      const { id, provider, updated, messages } = session;
      result.push({ id, provider, updated, title: messages[0]?.text.slice(0, 100) });
    }
  }
  return result.sort((a, b) => b.updated - a.updated);
}

export async function saveSession(dir: string, session: Session) {
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const temp = path.join(dir, randomUUID() + '.tmp');
  try {
    await fs.writeFile(temp, JSON.stringify(session), { mode: 0o600, flag: 'wx' });
    await fs.rename(temp, path.join(dir, session.id + '.json'));
  } finally {
    await fs.rm(temp, { force: true });
  }
}

async function invoke(
  root: string, provider: Provider, args: string[], input: string, timeout: number, signal?: AbortSignal
) {
  const bin = await executable(provider);
  if (!bin) { throw new Error('Agent is no longer installed.'); }
  return new Promise<string>((resolve, reject) => {
    const child = execFile(bin, args, {
      cwd: root, signal, timeout, maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, PWD: root }
    }, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(error.killed ? 'Agent stopped or timed out.' :
          stderr.trim().slice(-500) || 'Agent failed. Check your CLI login and session.'));
      } else { resolve(stdout); }
    });
    child.stdin?.on('error', reject);
    child.stdin?.end(input);
  });
}

export const validModel = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,199}$/.test(value);

const levels: Record<Provider, string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'persistent']
};

export function validEffort(provider: Provider, value: unknown): value is string {
  return typeof value === 'string' && levels[provider].includes(value);
}

// Query the installed CLI without sending a user message or creating a chat.
export async function listModels(root: string, provider: Provider) {
  const models: { id: string; label: string; efforts: string[] }[] = [];
  let defaults: string[] = [];
  if (provider === 'codex') {
    const output = await invoke(root, provider, ['debug', 'models'], '', 10000);
    for (const item of JSON.parse(output).models) {
      if (item.visibility === 'list' && validModel(item.slug)) {
        const supported = item.supported_reasoning_levels ?? [];
        const efforts = levels.codex.filter(level => supported.some(option => option.effort === level));
        models.push({ id: item.slug, label: item.display_name || item.slug, efforts });
      }
    }
    // The user's configured default may differ from the first catalog entry.
    defaults = levels.codex.filter(level => models.every(model => model.efforts.includes(level)));
  } else {
    const init = { type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } };
    const output = await invoke(root, provider, [
      '-p', '--verbose', '--input-format', 'stream-json', '--output-format', 'stream-json',
      '--no-session-persistence', '--strict-mcp-config', '--disable-slash-commands'
    ], JSON.stringify(init) + '\n', 10000);
    for (const line of output.trim().split('\n')) {
      const event = JSON.parse(line);
      if (event.type !== 'control_response') { continue; }
      for (const item of event.response?.response?.models ?? []) {
        const efforts = levels.claude.filter(level => item.supportedEffortLevels?.includes(level));
        if (item.value === 'default') {
          defaults = efforts;
        } else if (validModel(item.value)) {
          models.push({ id: item.value, label: item.displayName || item.value, efforts });
        }
      }
    }
  }
  if (models.length) { models.unshift({ id: '', label: 'Default model', efforts: defaults }); }
  return models;
}

// These grants apply only to the current invocation. Never persist them with
// the transcript or pass through an arbitrary permission flag from the client.
const permissions = {
  claude: new Map<string, string[]>([
    ['plan', ['--permission-mode', 'plan']],
    ['default', []],
    ['edit', ['--allowedTools', 'Edit(./**)']],
    ['acceptEdits', ['--permission-mode', 'acceptEdits']],
    ['auto', ['--permission-mode', 'auto']]
  ]),
  codex: new Map<string, string[]>([
    ['read-only', ['--sandbox', 'read-only']],
    ['default', ['--sandbox', 'workspace-write']],
    ['auto', ['--approve-for-me']]
  ])
};

export function autonomyFlags(provider: Provider, level: unknown) {
  return typeof level === 'string' ? permissions[provider].get(level) : undefined;
}

export async function runTurn(
  root: string, session: Session, message: string, signal: AbortSignal, permissions: string[]
) {
  const { provider, remoteId } = session;
  const model = session.model ? ['--model', session.model] : [];
  const effort = session.effort;
  const args = provider === 'claude'
    ? ['-p', '--output-format', 'json', ...model, ...(effort ? ['--effort', effort] : []),
      ...permissions,
      ...(remoteId ? ['--resume', remoteId] : [])]
    : ['exec', ...permissions, ...(remoteId ? ['resume'] : []),
      '--json', ...model, ...(effort ? ['-c', 'model_reasoning_effort=' + effort] : []),
      '--skip-git-repo-check', ...(remoteId ? [remoteId] : []), '-'];

  // The provider retains the guide on resume. Keep it out of the visible chat.
  const guide = agentAuthoringGuide();
  const version = createHash('sha256').update(guide).digest('hex');
  const input = remoteId && session.instructionsVersion === version
    ? message
    : `${guide}\n---\n\nUser request:\n${message}`;
  const output = await invoke(root, provider, args, input, 600000, signal);

  let id = remoteId;
  let answer = '';
  if (provider === 'claude') {
    const result = JSON.parse(output);
    if (result.is_error) { throw new Error(result.result || 'Claude Code failed.'); }
    id = result.session_id;
    answer = result.result;
  } else {
    for (const line of output.trim().split('\n')) {
      const event = JSON.parse(line);
      if (event.type === 'thread.started') { id = event.thread_id; }
      if (event.type === 'turn.failed') { throw new Error(event.error?.message || 'Codex failed.'); }
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
        answer += (answer ? '\n\n' : '') + event.item.text;
      }
    }
  }
  if (!id || !uuid.test(id) || (remoteId && id !== remoteId) || !answer?.trim()) {
    throw new Error('Agent did not return a valid session and response.');
  }
  session.remoteId = id;
  session.instructionsVersion = version;
  session.updated = Date.now();
  session.messages.push({ role: 'user', text: message }, { role: 'assistant', text: answer });
}
