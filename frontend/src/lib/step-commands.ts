import { stringify } from 'yaml';
import type { SlashCommand } from './slash-commands';

export interface Schema {
  enum?: unknown[];
  default?: unknown;
  type?: string | string[];
  required?: string[];
  properties?: Record<string, Schema>;
}

export interface Method {
  name: string;
  implemented?: boolean;
  docs?: {
    input?: { name: string; required: boolean; type?: string | null; default?: string }[];
    memory?: { key: string; mode: string }[];
    output?: { status?: number | string; body?: unknown };
    example?: string;
  };
  parameters?: Record<string, Schema>;
}

export interface Application {
  slug: string;
  methods?: Method[];
}

type Fields = Map<string, Fields | [] | '' | null>;

function placeholder(type?: string | string[] | null): Fields | [] | '' | null {
  const name = (Array.isArray(type) ? type[0] : type)?.toLowerCase();
  if (name === 'object') return new Map();
  if (name === 'array' || name?.endsWith('[]')) return [];
  return name === 'string' ? '' : null;
}

// A required child only applies when its parent is present. A documented
// path can also make that parent present, even if the validator leaves it optional.
function addRequired(fields: Fields, schema: Schema) {
  for (const key of schema.required ?? []) {
    if (!fields.has(key)) fields.set(key, placeholder(schema.properties?.[key]?.type));
  }
  for (const [key, value] of fields) {
    const child = schema.properties?.[key];
    if (!child || (!(value instanceof Map) && !child.required?.length)) continue;
    const nested = value instanceof Map ? value : new Map();
    fields.set(key, nested);
    addRequired(nested, child);
  }
}

export function requiredParameters(method: Method, section: string[] = []): Fields {
  const parameters: Fields = new Map();
  for (const input of method.docs?.input ?? []) {
    if (!input.required) continue;
    const path = input.name.split('.');
    const key = path.pop()!;
    let fields = parameters;
    for (const part of path) {
      const current = fields.get(part);
      const nested = current instanceof Map ? current : new Map();
      fields.set(part, nested);
      fields = nested;
    }
    if (key !== '*' && !fields.has(key)) fields.set(key, placeholder(input.type));
  }
  for (const [group, schema] of Object.entries(method.parameters ?? {})) {
    const current = parameters.get(group);
    if (!(current instanceof Map) && !schema.required?.length) continue;
    const fields = current instanceof Map ? current : new Map();
    addRequired(fields, schema);
    parameters.set(group, fields);
  }

  let fields = parameters;
  for (const key of section) {
    const child = fields.get(key);
    if (!(child instanceof Map)) return new Map();
    fields = child;
  }
  return fields;
}

export function parameterTemplate(method: Method, path: string[] = []) {
  const fields = requiredParameters(method, path);
  if (!fields.size) return null;
  const name = path.at(-1) ?? 'parameters';
  const text = stringify({ [name]: fields }, { nullStr: '', lineWidth: 0 }).trimEnd();
  // Land inside the first empty value. Leave numbers and booleans blank
  // so inserting a step never invents a meaningful value for them.
  // Skip mapping keys followed by a more deeply indented line.
  const first = /^( +).*:(?: (""|\[\]|\{\}))?$(?!\n\1 )/m.exec(text);
  if (!first) return { text, caret: text.length };
  const end = first.index + first[0].length;
  if (first[2]) return { text, caret: end - 1 };
  return { text: text.slice(0, end) + ' ' + text.slice(end), caret: end + 1 };
}

function stepTemplate(application: string, method: Method) {
  const header = '```step\n' + stringify({ application, method: method.name }, { lineWidth: 0 }).trimEnd();
  const parameters = parameterTemplate(method);
  return {
    text: header + (parameters ? '\n' + parameters.text : '') + '\n```',
    caret: header.length + (parameters ? 1 + parameters.caret : 0),
  };
}

export function stepCommands(applications: Application[]): SlashCommand[] {
  return applications.flatMap(({ slug, methods }) => (methods ?? [])
    .filter((method) => method.implemented !== false)
    .map((method): SlashCommand => ({
      id: JSON.stringify([slug, method.name]),
      icon: 'play',
      label: method.name,
      hint: slug,
      group: 'Application methods',
      mode: 'block',
      template: () => stepTemplate(slug, method),
    })));
}
