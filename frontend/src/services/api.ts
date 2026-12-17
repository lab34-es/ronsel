import axios from 'axios';
import { authorizationHeaders } from './auth';

const API_BASE_URL = import.meta.env.VITE_API_URL || '';

// Create axios instance with base configuration
const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  headers: {
    'Content-Type': 'application/json',
    ...authorizationHeaders,
  },
});

// Generating a flow means waiting for a model to write a whole document —
// and, when the first answer is not valid, for a second attempt.
const AI_TIMEOUT = 240000;

// A pull or a push waits on the network, and on whatever the remote asks of
// the credential helper before that.
const GIT_TIMEOUT = 120000;

// API methods
export const flowsApi = {
  list: () => api.get('/api/flows'),
  replacers: () => api.get<string[]>('/api/flows/replacers'),
  tree: () => api.get('/api/flows/tree'),
  parse: (value) => api.post('/api/flows/parse', { value }),
  createAI: (prompt) =>
    api.post('/api/flows/create/ai', { prompt }, { timeout: AI_TIMEOUT }),
  editAI: (prompt, content) =>
    api.post('/api/flows/edit/ai', { prompt, content }, { timeout: AI_TIMEOUT }),
  // { value, environment, path }
  start: (data) => api.post('/api/flows/start', data),
  // What a running step is asking the person for, and the answer to it
  pendingInputs: () => api.get('/api/flows/input'),
  answerInput: (id, value) => api.post('/api/flows/input', { id, value }),
  cancelInput: (id) => api.post('/api/flows/input', { id, cancel: true }),
  getUserFlow: (path) => api.get(`/api/flows/user?path=${encodeURIComponent(path)}`),
  createFolder: (path) => api.post('/api/flows/folder', { path }),
  saveFile: (path, content, overwrite = false) =>
    api.post('/api/flows/file', { path, content, overwrite }),
  remove: (path) => api.delete('/api/flows/file', { data: { path } }),
  rename: (from, to) => api.post('/api/flows/rename', { from, to }),
  // Rewrite a markdown flow's frontmatter, leaving its body untouched
  saveProperties: (path, properties) =>
    api.put('/api/flows/properties', { path, properties }),
};

// The saved views a folder of flows is rendered with: one views.yaml for the
// whole context, in the shape Obsidian Bases uses.
export const viewsApi = {
  get: () => api.get('/api/views'),
  save: (document) => api.put('/api/views', document),
  query: (folder, view) =>
    api.get('/api/views/query', { params: { folder: folder || '', view: view || undefined } }),
  // The conjunctions and operators the filter editor draws itself from, so it
  // can never offer one the backend does not implement
  operators: () => api.get('/api/views/operators'),
  // How many flows a candidate view would list, without saving it
  preview: (folder, view, document) =>
    api.post('/api/views/preview', { folder: folder || '', view, document }),
};

// Recorded executions: every run (flow page, folder "Run all", CLI) lands in
// the context's test-runs folder, and these read it back.
export const testRunsApi = {
  list: () => api.get('/api/test-runs'),
  get: (id) => api.get(`/api/test-runs/${encodeURIComponent(id)}`),
  getFlow: (id, path) =>
    api.get(`/api/test-runs/${encodeURIComponent(id)}/flow?path=${encodeURIComponent(path)}`),
  // Run every flow a folder view matches, as one test run
  start: ({ environment, folder, view, files }: {
    environment: string;
    folder?: string;
    view?: string;
    files?: string[];
  }) => api.post('/api/test-runs', { environment, folder, view, files }),
};

export const applicationsApi = {
  list: () => api.get('/api/applications'),
  create: (name) => api.post('/api/applications', { name }),
  get: (slug) => api.get(`/api/applications/${encodeURIComponent(slug)}`),
  listFiles: (slug) => api.get(`/api/applications/${encodeURIComponent(slug)}/files`),
  getFile: (slug, path) =>
    api.get(`/api/applications/${encodeURIComponent(slug)}/files/content?path=${encodeURIComponent(path)}`),
  saveFile: (slug, path, content) =>
    api.put(`/api/applications/${encodeURIComponent(slug)}/files/content`, { path, content }),
  createFile: (slug, path, content = '') =>
    api.post(`/api/applications/${encodeURIComponent(slug)}/files`, { path, content }),
  renameFile: (slug, from, to) =>
    api.post(`/api/applications/${encodeURIComponent(slug)}/files/rename`, { from, to }),
  deleteFile: (slug, path) =>
    api.delete(`/api/applications/${encodeURIComponent(slug)}/files/content?path=${encodeURIComponent(path)}`),
  rename: (slug, name) =>
    api.put(`/api/applications/${encodeURIComponent(slug)}/rename`, { name }),
  getEnvs: (slug) => api.get(`/api/applications/${encodeURIComponent(slug)}/envs`),
  updateEnvVariable: (slug, env, key, value) =>
    api.put(`/api/applications/${encodeURIComponent(slug)}/envs/${env}/${key}`, { value }),
  getRawEnv: (slug, env) => api.get(`/api/applications/${encodeURIComponent(slug)}/envs/${env}/raw`),
  updateRawEnv: (slug, env, content) =>
    api.put(`/api/applications/${encodeURIComponent(slug)}/envs/${env}/raw`, { content }),
};

// The context directory the app is working in, and the git repository it may
// live in. Pull/commit/push all act on that same folder.
export const contextApi = {
  get: () => api.get('/api/context'),
  pull: () => api.post('/api/context/git/pull', {}, { timeout: GIT_TIMEOUT }),
  commit: (message, paths) =>
    api.post('/api/context/git/commit', { message, paths }, { timeout: GIT_TIMEOUT }),
  push: () => api.post('/api/context/git/push', {}, { timeout: GIT_TIMEOUT }),
  branches: () => api.get('/api/context/git/branches'),
  checkout: (branch, options = {}) =>
    api.post('/api/context/git/checkout', { branch, ...options }, { timeout: GIT_TIMEOUT }),
  fetch: () => api.post('/api/context/git/fetch', {}, { timeout: GIT_TIMEOUT }),
  // One changed file against HEAD: { path, status, from, original, modified, binary }
  diff: (path) => api.get('/api/context/git/diff', { params: { path } }),
};

// The context directory as a folder: every file and directory in it, whatever
// it is for. Paths are relative to the context directory, forward slashes.
export const filesApi = {
  // What is directly inside each directory: { directories: { [path]: entries } }.
  // The explorer asks for every folder it has open in one go.
  list: (paths: string[] = ['']) => {
    const query = new URLSearchParams();
    paths.forEach((path) => query.append('path', path));
    return api.get(`/api/context/files?${query}`);
  },
  // { path, size, content, binary, tooLarge }
  read: (path: string) => api.get('/api/context/files/content', { params: { path } }),
  save: (path: string, content: string) => api.put('/api/context/files/content', { path, content }),
  // Fails with a 409 when the path is taken
  create: (path: string, type: 'file' | 'folder', content = '') =>
    api.post('/api/context/files', { path, type, content }),
  rename: (from: string, to: string) => api.post('/api/context/files/rename', { from, to }),
  // Answers with the path of the copy
  duplicate: (path: string) => api.post('/api/context/files/duplicate', { path }),
  remove: (path: string) => api.delete('/api/context/files', { params: { path } }),
};

export const environmentApi = {
  getAllPossible: () => api.get('/api/environment/all-possible'),
  // The env-files status: which .env files each application has, which are
  // missing, and which have a template to start from
  getStatus: () => api.get('/api/environment/status'),
  // What a flow needs before it can run on an environment: every application
  // it uses — and only those — has to have its env file for it. Ask with the
  // flow's markdown (value) or with the applications it uses.
  readiness: ({ environment, applications, value }: {
    environment: string;
    applications?: string[];
    value?: string;
  }) => api.post('/api/environment/readiness', { environment, applications, value }),
  createMissing: (options = {}) => api.post('/api/environment/create-missing', options),
  // Exchanging the values of the env files between developers. The tree is
  // names only; the values travel in the document the export answers with.
  variables: () => api.get('/api/environment/variables'),
  exportVariables: (selection: Array<{ application: string; environment: string; keys?: string[] }>) =>
    api.post('/api/environment/export', { selection }),
  // dryRun answers with the same report, having written nothing
  importVariables: (yaml: string, options: { dryRun?: boolean } = {}) =>
    api.post('/api/environment/import', { yaml, dryRun: Boolean(options.dryRun) }),
};

export const settingsApi = {
  getAI: () => api.get('/api/settings/ai'),
  saveAI: (settings) => api.put('/api/settings/ai', settings),
  testAI: (provider) =>
    api.post('/api/settings/ai/test', { provider }, { timeout: AI_TIMEOUT }),
  listAIModels: (provider) =>
    api.get(`/api/settings/ai/models/${encodeURIComponent(provider)}`),
};

export default api;
