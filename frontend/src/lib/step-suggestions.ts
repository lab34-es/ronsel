import { isMap, parseDocument as parseYaml, stringify } from 'yaml';
import { fenceParts, isStepBlock, parseDocument, stepBody, stepEnabled } from './markdown-blocks';
import { parameterTemplate, requiredParameters, type Application, type Method, type Schema } from './step-commands';

export interface Catalog {
  applications: Application[];
  replacers: string[];
}

// Suggestions only insert text at the caret. Nothing in the draft is replaced.
export interface Suggestion {
  text: string;
  caret: number;
}

const scalar = (value: unknown) => stringify(value, { lineWidth: 0 }).trimEnd();
const implemented = (app?: Application) => app?.methods?.filter(method => method.implemented !== false) ?? [];

function memoryNames(previous: string[], applications: Application[]) {
  const keys = new Set<string>();
  for (const body of previous) {
    if (!stepEnabled(body)) continue;
    const doc = parseYaml(body, { logLevel: 'silent' });
    const app = applications.find(a => a.slug === doc.get('application'));
    const method = implemented(app).find(m => m.name === doc.get('method'));
    for (const entry of method?.docs?.memory ?? []) {
      if (entry.mode === 'write') keys.add(entry.key);
    }
    const memory = doc.get('memory', true);
    if (isMap(memory)) {
      for (const pair of memory.items) keys.add(String(pair.key));
    }
  }
  return [...keys].map(key => 'memory.' + key);
}

// The current line is often incomplete YAML. Walk up the indentation to
// identify its parents, then parse the rest to find siblings and selected names.
function parents(before: string, indent: number): string[] | null {
  const path: string[] = [];
  for (const line of before.split('\n').reverse()) {
    if (!indent) break;
    if (!line.trim() || line.trimStart().startsWith('#') || line.search(/\S/) >= indent) continue;
    const match = /^( *)([\w.-]+):\s*(?:#.*)?$/.exec(line);
    if (!match) return null;
    path.unshift(match[2]);
    indent = match[1].length;
  }
  return indent ? null : path;
}

function schemaAt(method: Method | undefined, path: string[]) {
  let schema: Schema | undefined = { properties: method?.parameters };
  for (const part of path) schema = schema?.properties?.[part];
  return schema;
}

function parameterKeys(method: Method | undefined, path: string[]) {
  const keys = new Set(method ? requiredParameters(method, path).keys() : []);
  const schema = schemaAt(method, path);
  for (const key of schema?.required ?? []) keys.add(key);
  for (const input of method?.docs?.input ?? []) {
    const parts = input.name.split('.');
    const key = parts[path.length];
    if (key && key !== '*' && path.every((p, i) => parts[i] === p)) keys.add(key);
  }
  for (const key of Object.keys(schema?.properties ?? {})) keys.add(key);
  return [...keys];
}

function outputKeys(method: Method | undefined, path: string[]) {
  let output = method?.docs?.output?.body;
  for (const key of path) {
    if (!output || typeof output !== 'object' || !Object.hasOwn(output, key)) return [];
    output = output[key];
  }
  return output && typeof output === 'object' && !Array.isArray(output) ? Object.keys(output) : [];
}

function sectionKeys(method: Method | undefined, path: string[]) {
  if (!path.length) return ['application', 'method', 'parameters', 'test', 'memory', 'description',
    'enabled', 'session', 'screenshot', 'video', 'gif', 'devtools', 'devtoolsPanel'];
  if (path[0] === 'parameters') return parameterKeys(method, path.slice(1));
  if (path.join('.') === 'test') return ['status', 'body', 'retry', 'latentApplications'];
  if (path.join('.') === 'test.retry') return ['times', 'delay'];
  if (path.join('.') === 'memory') return outputKeys(method, []);
  if (path[0] === 'test' && path[1] === 'body') return outputKeys(method, path.slice(2));
  return [];
}

// Document starts a new line at column zero, while Monaco may retain the
// previous indent. Try children, siblings, then outer sections in that order.
function keyIndents(before: string, indent: number, blank: boolean) {
  const levels = new Set<number>();
  if (blank) {
    const last = /(?:^|\n)( *)[\w.-]+:([^\n]*)\n$/.exec(before);
    if (last) {
      const depth = last[1].length;
      if (!last[2].split('#')[0].trim() && depth + 2 >= indent) levels.add(depth + 2);
      for (let i = depth; i >= indent; i -= 2) levels.add(i);
    }
  }
  levels.add(indent);
  return levels;
}

export function suggestStep(
  body: string, at: number, previous: string[], { applications, replacers }: Catalog, explicit = false
): Suggestion[] {
  const start = at ? body.lastIndexOf('\n', at - 1) + 1 : 0;
  const before = body.slice(0, start);
  const line = body.slice(start, at);
  const tail = body.slice(at);
  const rest = tail.split('\n', 1)[0];
  if (!/^["']?$/.test(rest) || (!explicit && !line.trim() && !before.trim())) return [];
  const input = line.trimStart();
  if (input.startsWith('#')) return [];
  const indent = line.length - input.length;
  const doc = parseYaml(before + tail.slice(rest.length), { logLevel: 'silent' });
  const app = applications.find(a => a.slug === doc.get('application'));
  const method = implemented(app).find(m => m.name === doc.get('method'));
  const results: Suggestion[] = [];
  const offer = (candidate: string, caret = candidate.length, padding = '') => {
    if (!candidate.startsWith(input) || candidate === input) return;
    if (candidate.includes('\n') && tail.trim()) return;
    const text = padding + candidate.slice(input.length);
    if (!results.some(item => item.text === text)) {
      results.push({ text, caret: padding.length + caret - input.length });
    }
  };

  const field = /^([\w.-]+):( *)(.*)$/.exec(input);
  if (!field) {
    if (rest) return [];
    for (const depth of keyIndents(before, indent, !input)) {
      const path = parents(before, depth);
      if (!path) continue;
      const padding = ' '.repeat(depth - indent);
      for (const key of sectionKeys(method, path)) {
        if (doc.hasIn([...path, key])) continue;
        const full = [...path, key];
        if (full[0] === 'parameters' && method && !tail.trim()) {
          const template = parameterTemplate(method, full.slice(1));
          if (template) {
            const extra = ' '.repeat(depth);
            const align = (text: string) => text.replaceAll('\n', '\n' + extra);
            offer(align(template.text), align(template.text.slice(0, template.caret)).length, padding);
            continue;
          }
        }
        let candidate = scalar(key) + ': ';
        if (full.join('.') === 'test.status' && method?.docs?.output?.status != null) {
          candidate += scalar(method.docs.output.status);
        }
        if (path[0] === 'memory' && /^[\w]+$/.test(key)) candidate += '"{{ body.' + key + ' }}"';
        offer(candidate, candidate.length, padding);
      }
    }
    if (explicit && !body.trim()) {
      for (const application of applications) {
        for (const candidate of implemented(application)) {
          const example = candidate.docs?.example?.trim();
          if (example?.startsWith('application:') && !example.includes('```')) offer(example);
        }
      }
    }
    return results;
  }

  const path = parents(before, indent);
  if (!path) return [];
  const [, key, spaces, value] = field;
  const prefix = key + ':' + (spaces || ' ');
  const quote = /^["']/.exec(value)?.[0] ?? '';
  if (rest && rest !== quote) return [];
  const complete = (name: string) => quote
    ? quote + (quote === '"' ? JSON.stringify(name).slice(1, -1) : name.replaceAll("'", "''")) + (rest ? '' : quote)
    : scalar(name);

  if (!path.length && key === 'application') {
    const recent = new Map(previous.map((step, index) => [/^application: +([\w.-]+)/m.exec(step)?.[1], index]));
    const sorted = [...applications].sort((a, b) => (recent.get(b.slug) ?? -1) - (recent.get(a.slug) ?? -1));
    for (const candidate of sorted) {
      if (implemented(candidate).length) offer(prefix + complete(candidate.slug));
    }
  } else if (!path.length && key === 'parameters' && method && !doc.has('parameters')) {
    const parameters = parameterTemplate(method);
    if (parameters && !value) {
      offer(parameters.text.replace('parameters:', 'parameters:' + spaces), parameters.caret + spaces.length);
    }
  } else if (!path.length && key === 'method' && app) {
    for (const candidate of implemented(app)) {
      const name = prefix + complete(candidate.name);
      if (!name.startsWith(input)) continue;
      if (!doc.has('parameters') && !tail.trim()) {
        const parameters = parameterTemplate(candidate);
        if (parameters) {
          offer(name + '\n' + parameters.text, name.length + 1 + parameters.caret);
          continue;
        }
      }
      offer(name);
    }
  } else {
    const full = [...path, key];
    const values: unknown[] = [];
    if (path[0] === 'parameters') {
      const parts = full.slice(1);
      const schema = schemaAt(method, parts);
      const param = method?.docs?.input?.find(item => item.name === parts.join('.'));
      values.push(schema?.default, ...schema?.enum ?? []);
      if (param?.default !== undefined) {
        values.push(param.type === 'string' ? param.default : parseYaml(param.default, { logLevel: 'silent' }).getIn([]));
      }
      if (schema?.type === 'boolean' || param?.type === 'boolean') values.push(true, false);
    }
    if (full.join('.') === 'test.status') values.push(method?.docs?.output?.status);
    if (!path.length && key === 'enabled') values.push(true, false);
    for (const option of values) {
      if (typeof option === 'string') offer(prefix + complete(option));
      else if (typeof option === 'number' || typeof option === 'boolean') offer(prefix + scalar(option));
    }

    if (explicit || value.includes('{{')) {
      const names = [...memoryNames(previous, applications), ...replacers];
      for (const name of names) {
        const gap = value.includes('{{') && !value.includes('{{ ') ? '' : ' ';
        offer(prefix + complete('{{' + gap + name + ' }}'));
      }
    }
  }
  return results;
}

// Monaco edits the whole file, while Document edits just the fence body.
export function suggestMarkdown(markdown: string, at: number, catalog: Catalog, explicit = false) {
  const { head, blocks } = parseDocument(markdown);
  let offset = head.length;
  const previous: string[] = [];
  for (const block of blocks) {
    if (isStepBlock(block)) {
      const parts = fenceParts(block.text)!;
      const cursor = at - offset - parts.open.length - 1;
      if (cursor >= 0 && cursor <= parts.body.length) {
        return suggestStep(parts.body, cursor, previous, catalog, explicit);
      }
      previous.push(stepBody(block.text));
    }
    offset += block.text.length + block.sep.length;
    if (offset > at) break;
  }
  return [];
}
